import { randomUUID } from 'node:crypto';
import { MAP_IDS, Queue, START_RATING, Team, modePreset } from '@os/shared';
import { HttpError } from '../http';
import type { Cache } from '../cache';
import type { Progression } from './progression';
import type { Social } from './social';
import type { GameManager } from '../game/manager';
import type { Inventory } from './inventory';
import type { Store } from '../store/types';
import type { Tickets } from '../auth';

interface Entry { id: string; queue: Queue; members: string[]; names: string[]; ratings: number[]; avg: number; maps: string[]; at: number }
const TEAM_SIZE: Record<Queue, number> = { '5v5': 5, '3v3': 3 };

/**
 * Skill-based matchmaking. Entries (solo or party) live in the shared cache so any API node can
 * enqueue; a single leader (cache lock) forms matches. The acceptable rating window widens with
 * wait time; teams are balanced by brute-force partitioning that keeps parties together.
 */
export class Matchmaker {
  constructor(private store: Store, private cache: Cache, private social: Social, private progression: Progression, private inventory: Inventory, private games: GameManager, private tickets: Tickets, private nodeId: string, private opts: { botFillSec: number }) {
    setInterval(() => this.tick().catch((e) => console.error('[mm]', e)), 1000);
  }
  private qkey = (q: Queue) => `mmq:${q}`;

  async enqueue(accountId: string, queue: unknown, maps: unknown) {
    if (queue !== '5v5' && queue !== '3v3') throw new HttpError(400, 'Invalid queue');
    if (this.games.roomOf(accountId)) throw new HttpError(409, 'You are already in a match — reconnect to it');
    const party = await this.social.partyOf(accountId);
    if (party && party.leader !== accountId) throw new HttpError(403, 'Only the party leader can start matchmaking');
    const members = party ? party.members : [accountId];
    if (members.length > TEAM_SIZE[queue]) throw new HttpError(400, `Party too large for ${queue}`);
    for (const m of members) if (await this.cache.get(`mmof:${m}`)) throw new HttpError(409, 'A party member is already searching');
    const accs = await this.store.getAccounts(members);
    const ratings = await Promise.all(members.map(async (m) => (await this.progression.rating(m, queue)).rating));
    // parties are rated slightly above their average to protect solo players
    const avg = ratings.reduce((a, b) => a + b, 0) / ratings.length + (members.length > 1 ? 25 * (members.length - 1) : 0);
    const mapList = Array.isArray(maps) ? maps.filter((m) => MAP_IDS().includes(m)) : [];
    const e: Entry = { id: randomUUID(), queue, members, names: members.map((m) => accs.find((a) => a.id === m)?.username ?? '?'), ratings, avg, maps: mapList.length ? mapList : MAP_IDS(), at: Date.now() };
    await this.cache.hset(this.qkey(queue), e.id, JSON.stringify(e));
    for (const m of members) { await this.cache.set(`mmof:${m}`, `${queue}:${e.id}`, 3600); this.social.notify(m, { t: 'queue', status: 'searching', queue, since: e.at }); this.social.setPresence(m, { status: 'in_queue', detail: queue }); }
    return { ok: true, entryId: e.id };
  }
  async leave(accountId: string) {
    const v = await this.cache.get(`mmof:${accountId}`); if (!v) return { ok: true };
    const [q, id] = v.split(':'); const raw = (await this.cache.hgetall(this.qkey(q as Queue)))[id];
    await this.cache.hdel(this.qkey(q as Queue), id);
    const members: string[] = raw ? JSON.parse(raw).members : [accountId];
    for (const m of members) { await this.cache.del(`mmof:${m}`); this.social.notify(m, { t: 'queue', status: 'idle' }); this.social.setPresence(m, { status: 'online' }); }
    return { ok: true };
  }
  async status(accountId: string) {
    const room = this.games.roomOf(accountId);
    if (room) return { status: 'in_match', roomId: room.id, ticket: this.tickets.sign({ roomId: room.id, accountId }, 300), map: room.opts.config.mapId, mode: room.opts.config.mode };
    const v = await this.cache.get(`mmof:${accountId}`); if (!v) return { status: 'idle' };
    const [q, id] = v.split(':'); const raw = (await this.cache.hgetall(this.qkey(q as Queue)))[id];
    return raw ? { status: 'searching', queue: q, since: JSON.parse(raw).at } : { status: 'idle' };
  }

  /** Window of acceptable average-rating difference after waiting `sec` seconds. */
  static window(sec: number) { return Math.min(1000, 150 + sec * 20); }

  async tick() {
    if (!(await this.cache.lock('mm:leader', this.nodeId, 5))) return;
    for (const queue of ['5v5', '3v3'] as Queue[]) {
      const all = Object.values(await this.cache.hgetall(this.qkey(queue))).map((v) => JSON.parse(v) as Entry).sort((a, b) => a.at - b.at);
      const used = new Set<string>();
      for (const anchor of all) {
        if (used.has(anchor.id)) continue;
        const need = TEAM_SIZE[queue] * 2; const wait = (Date.now() - anchor.at) / 1000;
        const group: Entry[] = [anchor]; let count = anchor.members.length;
        const cands = all.filter((e) => e !== anchor && !used.has(e.id) && e.maps.some((m) => anchor.maps.includes(m))).sort((a, b) => Math.abs(a.avg - anchor.avg) - Math.abs(b.avg - anchor.avg));
        for (const c of cands) {
          const w = Matchmaker.window(Math.min(wait, (Date.now() - c.at) / 1000) + 0);
          if (Math.abs(c.avg - anchor.avg) > Math.max(w, Matchmaker.window(wait))) continue;
          if (count + c.members.length > need) continue;
          group.push(c); count += c.members.length; if (count === need) break;
        }
        const fill = count < need && this.opts.botFillSec > 0 && wait >= this.opts.botFillSec;
        if (count === need || fill) { for (const g of group) used.add(g.id); await this.createMatch(queue, group, fill && count < need); }
      }
    }
  }

  /** Partitions entries into two teams (parties intact) minimizing the average-rating gap. */
  static balance(entries: Entry[], teamSize: number): [Entry[], Entry[]] {
    let best: [Entry[], Entry[]] = [entries, []]; let bestScore = Infinity;
    const n = entries.length;
    for (let mask = 0; mask < 1 << n; mask++) {
      const a: Entry[] = [], b: Entry[] = [];
      entries.forEach((e, i) => ((mask >> i) & 1 ? a : b).push(e));
      const ca = a.reduce((s, e) => s + e.members.length, 0), cb = b.reduce((s, e) => s + e.members.length, 0);
      if (ca > teamSize || cb > teamSize) continue;
      const avg = (t: Entry[]) => { const r = t.flatMap((e) => e.ratings); return r.length ? r.reduce((x, y) => x + y, 0) / r.length : START_RATING; };
      const score = Math.abs(avg(a) - avg(b)) + Math.abs(ca - cb) * 200;
      if (score < bestScore) { bestScore = score; best = [a, b]; }
    }
    return best;
  }

  private async createMatch(queue: Queue, group: Entry[], withBots: boolean) {
    for (const g of group) await this.cache.hdel(this.qkey(queue), g.id);
    const [a, b] = Matchmaker.balance(group, TEAM_SIZE[queue]);
    const maps = group.reduce((acc, e) => acc.filter((m) => e.maps.includes(m)), MAP_IDS()); const map = (maps.length ? maps : group[0].maps)[Math.floor(Math.random() * (maps.length || group[0].maps.length))];
    const ranked = !withBots;
    const roster: { accountId: string; name: string; team: Team; cosmetics: any }[] = [];
    for (const [team, entries] of [[Team.CT, a], [Team.T, b]] as const) for (const e of entries) for (let i = 0; i < e.members.length; i++) roster.push({ accountId: e.members[i], name: e.names[i], team, cosmetics: await this.inventory.cosmeticsFor(e.members[i], team === Team.T ? 'T' : 'CT') });
    const config = modePreset(queue === '3v3' ? 'wingman' : 'competitive', map, { botDifficulty: 4 });
    const room = this.games.create({ name: `${queue} Ranked`, config, publicListing: false, ranked, queue, roster });
    for (const r of roster) {
      await this.cache.del(`mmof:${r.accountId}`);
      this.social.notify(r.accountId, { t: 'match_found', roomId: room.id, ticket: this.tickets.sign({ roomId: room.id, accountId: r.accountId }, 300), map, queue, ranked, team: r.team });
      this.social.setPresence(r.accountId, { status: 'in_match', detail: `${queue} · ${map}` });
    }
    return room;
  }
}
