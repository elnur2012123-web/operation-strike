import type { InventoryItem } from '@os/shared';
import { Account, ChallengeRow, FriendshipRow, MatchPlayerRow, MatchRow, RatingRow, ReportRow, Store, Totals, addTotals, emptyTotals } from './types';

/** In-memory store for development and tests. Same semantics as PostgresStore; data is lost on restart. */
export class MemoryStore implements Store {
  readonly kind = 'memory';
  accounts = new Map<string, Account>(); sessions = new Map<string, { accountId: string; exp: number }>();
  ratings = new Map<string, RatingRow>(); items = new Map<string, InventoryItem & { accountId: string }>();
  loadouts = new Map<string, Map<string, string>>(); friendships = new Map<string, FriendshipRow>(); blocks = new Set<string>();
  reports: ReportRow[] = []; matches = new Map<string, MatchRow>(); matchPlayers: MatchPlayerRow[] = [];
  challenges = new Map<string, ChallengeRow>(); achievements = new Map<string, number>(); claims = new Set<string>(); logs: any[] = [];
  async init() {} async close() {}
  async createAccount(a: Account) { if ([...this.accounts.values()].some((x) => x.usernameLower === a.usernameLower)) throw new Error('duplicate'); this.accounts.set(a.id, { ...a }); }
  async getAccount(id: string) { const a = this.accounts.get(id); return a ? { ...a } : null; }
  async getAccountByName(lower: string) { const a = [...this.accounts.values()].find((x) => x.usernameLower === lower); return a ? { ...a } : null; }
  async updateAccount(id: string, patch: any) { const a = this.accounts.get(id); if (a) Object.assign(a, patch); }
  async searchAccounts(prefix: string, limit: number) { return [...this.accounts.values()].filter((a) => a.usernameLower.startsWith(prefix)).slice(0, limit); }
  async getAccounts(ids: string[]) { return ids.map((i) => this.accounts.get(i)).filter(Boolean) as Account[]; }
  async createSession(h: string, accountId: string, exp: number) { this.sessions.set(h, { accountId, exp }); }
  async getSession(h: string) { const s = this.sessions.get(h); return s && s.exp > Date.now() ? s.accountId : null; }
  async deleteSession(h: string) { this.sessions.delete(h); }
  private rk = (a: string, q: string, s: number) => `${a}|${q}|${s}`;
  async getRating(a: string, q: string, s: number) { const r = this.ratings.get(this.rk(a, q, s)); return r ? { ...r } : null; }
  async upsertRating(r: RatingRow) { this.ratings.set(this.rk(r.accountId, r.queue, r.season), { ...r }); }
  async topRatings(q: string, s: number, limit: number, minGames: number) {
    return [...this.ratings.values()].filter((r) => r.queue === q && r.season === s && r.games >= minGames).sort((a, b) => b.rating - a.rating).slice(0, limit)
      .map((r) => ({ ...r, username: this.accounts.get(r.accountId)?.username ?? '?', level: this.accounts.get(r.accountId)?.level ?? 1 }));
  }
  async topLevels(limit: number) { return [...this.accounts.values()].sort((a, b) => b.xp - a.xp).slice(0, limit); }
  async listItems(a: string) { return [...this.items.values()].filter((i) => i.accountId === a).map(({ accountId, ...i }) => ({ ...i, stickers: [...i.stickers] })); }
  async getItem(id: string) { const i = this.items.get(id); return i ? { ...i, stickers: [...i.stickers] } : null; }
  async addItems(a: string, items: InventoryItem[]) { for (const i of items) this.items.set(i.id, { ...i, accountId: a }); }
  async updateItem(id: string, patch: any) { const i = this.items.get(id); if (i) Object.assign(i, patch); }
  async exchangeItems(a: string, consume: string[], grant: InventoryItem[]) {
    if (!consume.every((id) => this.items.get(id)?.accountId === a) || new Set(consume).size !== consume.length) return false;
    for (const id of consume) { this.items.delete(id); for (const lo of this.loadouts.values()) for (const [k, v] of lo) if (v === id) lo.delete(k); }
    await this.addItems(a, grant); return true;
  }
  async getLoadout(a: string) { return [...(this.loadouts.get(a) ?? new Map()).entries()].map(([k, itemId]) => { const [team, slot] = k.split('|'); return { team, slot, itemId }; }); }
  async setLoadout(a: string, team: string, slot: string, itemId: string | null) { let m = this.loadouts.get(a); if (!m) this.loadouts.set(a, (m = new Map())); if (itemId) m.set(`${team}|${slot}`, itemId); else m.delete(`${team}|${slot}`); }
  private fk = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  async getFriendships(a: string) { return [...this.friendships.values()].filter((f) => f.a === a || f.b === a); }
  async upsertFriendship(f: FriendshipRow) { const [a, b] = f.a < f.b ? [f.a, f.b] : [f.b, f.a]; this.friendships.set(this.fk(a, b), { ...f, a, b }); }
  async deleteFriendship(a: string, b: string) { this.friendships.delete(this.fk(a, b)); }
  async listBlocks(a: string) { return [...this.blocks].filter((k) => k.startsWith(a + '|')).map((k) => k.split('|')[1]); }
  async setBlock(a: string, b: string, on: boolean) { if (on) this.blocks.add(`${a}|${b}`); else this.blocks.delete(`${a}|${b}`); }
  async addReport(r: ReportRow) { this.reports.push(r); }
  async listReports(limit: number) { return this.reports.slice(-limit).reverse(); }
  async saveMatch(m: MatchRow, players: MatchPlayerRow[]) { this.matches.set(m.id, m); this.matchPlayers.push(...players); }
  async listMatches(a: string, limit: number) { return this.matchPlayers.filter((p) => p.accountId === a).map((me) => ({ ...this.matches.get(me.matchId)!, me })).sort((x, y) => y.endedAt - x.endedAt).slice(0, limit); }
  async getMatch(id: string) { const m = this.matches.get(id); return m ? { match: m, players: this.matchPlayers.filter((p) => p.matchId === id) } : null; }
  async recentTeammates(a: string, limit: number) {
    const mine = this.matchPlayers.filter((p) => p.accountId === a).map((p) => p.matchId); const out = new Map<string, { accountId: string; name: string; at: number }>();
    for (const p of this.matchPlayers) if (p.accountId !== a && mine.includes(p.matchId)) { const at = this.matches.get(p.matchId)!.endedAt; const o = out.get(p.accountId); if (!o || o.at < at) out.set(p.accountId, { accountId: p.accountId, name: p.name, at }); }
    return [...out.values()].sort((x, y) => y.at - x.at).slice(0, limit);
  }
  async totals(a: string): Promise<Totals> { const t = emptyTotals(); for (const p of this.matchPlayers) if (p.accountId === a) addTotals(t, p.result, p.stats, this.matches.get(p.matchId)?.rounds?.length ?? 0); return t; }
  async seasonWins(a: string, since: number) { return this.matchPlayers.filter((p) => p.accountId === a && p.result === 'win' && (this.matches.get(p.matchId)?.endedAt ?? 0) >= since).length; }
  async getChallenges(a: string, periods: string[]) { return [...this.challenges.values()].filter((c) => c.accountId === a && periods.includes(c.period)); }
  async upsertChallenge(r: ChallengeRow) { this.challenges.set(`${r.accountId}|${r.challengeId}|${r.period}`, { ...r }); }
  async listAchievements(a: string) { return [...this.achievements.entries()].filter(([k]) => k.startsWith(a + '|')).map(([k, at]) => ({ id: k.split('|')[1], at })); }
  async addAchievement(a: string, id: string, at: number) { const k = `${a}|${id}`; if (this.achievements.has(k)) return false; this.achievements.set(k, at); return true; }
  async getClaims(a: string, season: number) { return [...this.claims].filter((k) => k.startsWith(`${a}|${season}|`)).map((k) => +k.split('|')[2]); }
  async addClaim(a: string, season: number, m: number) { const k = `${a}|${season}|${m}`; if (this.claims.has(k)) return false; this.claims.add(k); return true; }
  async addLog(matchId: string, kind: string, data: any) { this.logs.push({ matchId, kind, data, at: Date.now() }); if (this.logs.length > 5000) this.logs.shift(); }
}
