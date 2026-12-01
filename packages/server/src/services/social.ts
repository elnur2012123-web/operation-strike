import { randomUUID, randomInt } from 'node:crypto';
import { HttpError } from '../http';
import type { Store } from '../store/types';
import type { Cache } from '../cache';
import { publicUser } from './accounts';

export interface Presence { status: 'online' | 'offline' | 'in_match' | 'in_queue' | 'in_party'; detail?: string; at: number }
export interface Party { id: string; code: string; leader: string; members: string[]; settings: { mode: string; maps: string[]; difficulty: number; team: 'T' | 'CT' }; createdAt: number }
const PARTY_MAX = 5;

/** Friends, blocks, reports, presence, parties and real-time notifications (via cache pub/sub). */
export class Social {
  constructor(private store: Store, private cache: Cache) {}
  notify(accountId: string, msg: any) { return this.cache.publish('notify', { to: accountId, msg }); }

  async setPresence(accountId: string, p: Omit<Presence, 'at'>) {
    await this.cache.set(`presence:${accountId}`, JSON.stringify({ ...p, at: Date.now() }), 90);
    for (const f of await this.friendIds(accountId)) this.notify(f, { t: 'presence', accountId, presence: p });
  }
  async presence(accountId: string): Promise<Presence> { const v = await this.cache.get(`presence:${accountId}`); return v ? JSON.parse(v) : { status: 'offline', at: 0 }; }
  private async friendIds(accountId: string) { return (await this.store.getFriendships(accountId)).filter((f) => f.status === 'accepted').map((f) => (f.a === accountId ? f.b : f.a)); }

  async friends(accountId: string) {
    const rows = await this.store.getFriendships(accountId);
    const ids = rows.map((f) => (f.a === accountId ? f.b : f.a));
    const accs = new Map((await this.store.getAccounts(ids)).map((a) => [a.id, a]));
    const blocks = await this.store.listBlocks(accountId);
    const list = await Promise.all(rows.map(async (f) => {
      const other = f.a === accountId ? f.b : f.a; const a = accs.get(other); if (!a) return null;
      return { ...publicUser(a), status: f.status, incoming: f.status === 'pending' && f.requestedBy !== accountId, presence: f.status === 'accepted' ? await this.presence(other) : null };
    }));
    const recent = await this.store.recentTeammates(accountId, 15);
    const blocked = (await this.store.getAccounts(blocks)).map(publicUser);
    return { friends: list.filter(Boolean), recent, blocked };
  }
  async request(accountId: string, username: unknown) {
    if (typeof username !== 'string') throw new HttpError(400, 'Invalid username');
    const target = await this.store.getAccountByName(username.toLowerCase()); if (!target) throw new HttpError(404, 'Player not found');
    if (target.id === accountId) throw new HttpError(400, 'You cannot add yourself');
    if ((await this.store.listBlocks(target.id)).includes(accountId)) throw new HttpError(403, 'This player is not accepting requests');
    const existing = (await this.store.getFriendships(accountId)).find((f) => f.a === target.id || f.b === target.id);
    if (existing?.status === 'accepted') throw new HttpError(409, 'Already friends');
    if (existing?.status === 'pending' && existing.requestedBy === target.id) return this.accept(accountId, target.id);
    await this.store.upsertFriendship({ a: accountId, b: target.id, status: 'pending', requestedBy: accountId, createdAt: Date.now() });
    const me = await this.store.getAccount(accountId);
    this.notify(target.id, { t: 'friend_request', from: publicUser(me!) });
    return { ok: true };
  }
  async accept(accountId: string, otherId: unknown) {
    const f = (await this.store.getFriendships(accountId)).find((x) => (x.a === otherId || x.b === otherId) && x.status === 'pending' && x.requestedBy !== accountId);
    if (!f) throw new HttpError(404, 'No pending request');
    await this.store.upsertFriendship({ ...f, status: 'accepted' });
    const me = await this.store.getAccount(accountId); this.notify(otherId as string, { t: 'friend_accepted', from: publicUser(me!) });
    return { ok: true };
  }
  async remove(accountId: string, otherId: unknown) { if (typeof otherId !== 'string') throw new HttpError(400, 'Invalid'); await this.store.deleteFriendship(accountId, otherId); this.notify(otherId, { t: 'friend_removed', id: accountId }); return { ok: true }; }
  async block(accountId: string, otherId: unknown, on: boolean) {
    if (typeof otherId !== 'string' || otherId === accountId || !(await this.store.getAccount(otherId))) throw new HttpError(400, 'Invalid player');
    await this.store.setBlock(accountId, otherId, on); if (on) await this.store.deleteFriendship(accountId, otherId); return { ok: true };
  }
  async report(accountId: string, body: any) {
    const reasons = ['cheating', 'griefing', 'abusive_chat', 'abusive_name', 'afk', 'other'];
    if (typeof body.accountId !== 'string' || !reasons.includes(body.reason)) throw new HttpError(400, 'Invalid report');
    if (body.accountId === accountId) throw new HttpError(400, 'Cannot report yourself');
    if ((await this.cache.incr(`reports:${accountId}:${new Date().toISOString().slice(0, 10)}`, 90000)) > 20) throw new HttpError(429, 'Report limit reached for today');
    await this.store.addReport({ id: randomUUID(), reporter: accountId, reported: body.accountId, matchId: typeof body.matchId === 'string' ? body.matchId.slice(0, 64) : null, reason: body.reason, details: String(body.details ?? '').slice(0, 500), createdAt: Date.now(), status: 'open' });
    return { ok: true };
  }

  // ------------------------------------------------------------------ parties (stored in cache: works across instances)
  private async loadParty(id: string): Promise<Party | null> { const v = await this.cache.get(`party:${id}`); return v ? JSON.parse(v) : null; }
  private async saveParty(p: Party) { await this.cache.set(`party:${p.id}`, JSON.stringify(p), 6 * 3600); await this.cache.set(`partycode:${p.code}`, p.id, 6 * 3600); for (const m of p.members) await this.cache.set(`partyof:${m}`, p.id, 6 * 3600); }
  async partyOf(accountId: string): Promise<Party | null> { const id = await this.cache.get(`partyof:${accountId}`); if (!id) return null; const p = await this.loadParty(id); return p && p.members.includes(accountId) ? p : null; }
  async partyView(p: Party | null) {
    if (!p) return null;
    const accs = await this.store.getAccounts(p.members);
    return { ...p, members: await Promise.all(p.members.map(async (m) => ({ ...publicUser(accs.find((a) => a.id === m)!), presence: await this.presence(m) }))) };
  }
  private async broadcastParty(p: Party, extra?: any) { const view = await this.partyView(p); for (const m of p.members) this.notify(m, { t: 'party', party: view, ...extra }); }
  async createParty(accountId: string) {
    const existing = await this.partyOf(accountId); if (existing) return this.partyView(existing);
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const code = Array.from({ length: 6 }, () => alphabet[randomInt(0, alphabet.length)]).join('');
    const p: Party = { id: randomUUID(), code, leader: accountId, members: [accountId], settings: { mode: 'competitive', maps: ['dustline'], difficulty: 3, team: 'CT' }, createdAt: Date.now() };
    await this.saveParty(p); return this.partyView(p);
  }
  async invite(accountId: string, friendId: unknown) {
    const p = (await this.partyOf(accountId)) ?? (await this.loadParty((await this.createParty(accountId))!.id))!;
    if (typeof friendId !== 'string' || !(await this.friendIds(accountId)).includes(friendId)) throw new HttpError(400, 'You can only invite friends');
    const me = await this.store.getAccount(accountId);
    this.notify(friendId, { t: 'party_invite', from: publicUser(me!), code: p.code, partyId: p.id });
    return { ok: true, code: p.code };
  }
  async join(accountId: string, code: unknown) {
    if (typeof code !== 'string') throw new HttpError(400, 'Invalid code');
    const id = await this.cache.get(`partycode:${code.toUpperCase().trim()}`); const p = id ? await this.loadParty(id) : null;
    if (!p) throw new HttpError(404, 'Party not found or expired');
    if (p.members.includes(accountId)) return this.partyView(p);
    if (p.members.length >= PARTY_MAX) throw new HttpError(409, 'Party is full');
    const old = await this.partyOf(accountId); if (old) await this.leave(accountId);
    p.members.push(accountId); await this.saveParty(p); await this.broadcastParty(p, { event: 'joined', who: accountId });
    return this.partyView(p);
  }
  async leave(accountId: string) {
    const p = await this.partyOf(accountId); if (!p) return { ok: true };
    p.members = p.members.filter((m) => m !== accountId); await this.cache.del(`partyof:${accountId}`);
    if (!p.members.length) { await this.cache.del(`party:${p.id}`); await this.cache.del(`partycode:${p.code}`); return { ok: true }; }
    if (p.leader === accountId) p.leader = p.members[0];
    await this.saveParty(p); await this.broadcastParty(p, { event: 'left', who: accountId }); this.notify(accountId, { t: 'party', party: null });
    return { ok: true };
  }
  async kick(accountId: string, target: unknown) {
    const p = await this.partyOf(accountId); if (!p || p.leader !== accountId) throw new HttpError(403, 'Only the party leader can kick');
    if (typeof target !== 'string' || !p.members.includes(target) || target === accountId) throw new HttpError(400, 'Invalid member');
    return this.leave(target);
  }
  async updateSettings(accountId: string, s: any) {
    const p = await this.partyOf(accountId); if (!p || p.leader !== accountId) throw new HttpError(403, 'Only the party leader can change settings');
    const modes = ['competitive', 'wingman', 'casual', 'deathmatch', 'custom'];
    if (s.mode && modes.includes(s.mode)) p.settings.mode = s.mode;
    if (Array.isArray(s.maps) && s.maps.length) p.settings.maps = s.maps.filter((m: unknown) => typeof m === 'string').slice(0, 5);
    if ([1, 2, 3, 4, 5].includes(s.difficulty)) p.settings.difficulty = s.difficulty;
    if (s.team === 'T' || s.team === 'CT') p.settings.team = s.team;
    await this.saveParty(p); await this.broadcastParty(p); return this.partyView(p);
  }
  async partyChat(accountId: string, msg: unknown) {
    const p = await this.partyOf(accountId); if (!p) throw new HttpError(400, 'Not in a party');
    if (typeof msg !== 'string' || !msg.trim()) throw new HttpError(400, 'Empty message');
    if ((await this.cache.incr(`pchat:${accountId}:${Math.floor(Date.now() / 10000)}`, 15)) > 10) throw new HttpError(429, 'Slow down');
    const me = await this.store.getAccount(accountId);
    for (const m of p.members) this.notify(m, { t: 'party_chat', from: me!.username, fromId: accountId, msg: msg.slice(0, 300), at: Date.now() });
    return { ok: true };
  }
  async partyMembers(p: Party) { return p.members; }
}
