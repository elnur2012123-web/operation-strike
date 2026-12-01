import type { InventoryItem } from '@os/shared';

export interface Account { id: string; username: string; usernameLower: string; passHash: string; createdAt: number; xp: number; level: number; banned: boolean; badges: string[]; settings: any; lastSeen: number }
export interface RatingRow { accountId: string; queue: string; season: number; rating: number; wins: number; losses: number; draws: number; games: number; peak: number }
export interface FriendshipRow { a: string; b: string; status: 'pending' | 'accepted'; requestedBy: string; createdAt: number }
export interface ReportRow { id: string; reporter: string; reported: string; matchId: string | null; reason: string; details: string; createdAt: number; status: string }
export interface MatchRow { id: string; mode: string; map: string; queue: string | null; ranked: boolean; startedAt: number; endedAt: number; scoreT: number; scoreCT: number; winner: number; rounds: any; server: string }
export interface MatchPlayerRow { matchId: string; accountId: string; name: string; team: number; startTeam: number; result: 'win' | 'loss' | 'draw'; stats: any; ratingBefore: number | null; ratingAfter: number | null; xp: number }
export interface ChallengeRow { accountId: string; challengeId: string; period: string; progress: number; done: boolean }
export interface Totals { matches: number; wins: number; losses: number; draws: number; kills: number; deaths: number; assists: number; hsKills: number; damage: number; mvps: number; rounds: number; plants: number; defuses: number; shotsFired: number; shotsHit: number; weaponKills: Record<string, number> }

/** Persistence boundary. Implemented by PostgresStore (production) and MemoryStore (dev/tests). */
export interface Store {
  readonly kind: 'postgres' | 'memory';
  init(): Promise<void>;
  close(): Promise<void>;
  // accounts & sessions
  createAccount(a: Account): Promise<void>;
  getAccount(id: string): Promise<Account | null>;
  getAccountByName(lower: string): Promise<Account | null>;
  updateAccount(id: string, patch: Partial<Pick<Account, 'xp' | 'level' | 'badges' | 'settings' | 'lastSeen' | 'banned'>>): Promise<void>;
  searchAccounts(prefix: string, limit: number): Promise<Account[]>;
  getAccounts(ids: string[]): Promise<Account[]>;
  createSession(tokenHash: string, accountId: string, expiresAt: number): Promise<void>;
  getSession(tokenHash: string): Promise<string | null>;
  deleteSession(tokenHash: string): Promise<void>;
  // ratings
  getRating(accountId: string, queue: string, season: number): Promise<RatingRow | null>;
  upsertRating(r: RatingRow): Promise<void>;
  topRatings(queue: string, season: number, limit: number, minGames: number): Promise<(RatingRow & { username: string; level: number })[]>;
  topLevels(limit: number): Promise<Account[]>;
  // inventory
  listItems(accountId: string): Promise<InventoryItem[]>;
  getItem(id: string): Promise<(InventoryItem & { accountId: string }) | null>;
  addItems(accountId: string, items: InventoryItem[]): Promise<void>;
  updateItem(id: string, patch: Partial<Pick<InventoryItem, 'favorite' | 'stickers' | 'charm' | 'nameTag' | 'killCounter'>>): Promise<void>;
  /** Atomically deletes `consume` (must all belong to the account) and inserts `grant`. Returns false if any consumed item is missing. */
  exchangeItems(accountId: string, consume: string[], grant: InventoryItem[]): Promise<boolean>;
  getLoadout(accountId: string): Promise<{ team: string; slot: string; itemId: string }[]>;
  setLoadout(accountId: string, team: string, slot: string, itemId: string | null): Promise<void>;
  // social
  getFriendships(accountId: string): Promise<FriendshipRow[]>;
  upsertFriendship(f: FriendshipRow): Promise<void>;
  deleteFriendship(a: string, b: string): Promise<void>;
  listBlocks(accountId: string): Promise<string[]>;
  setBlock(blocker: string, blocked: string, on: boolean): Promise<void>;
  addReport(r: ReportRow): Promise<void>;
  listReports(limit: number): Promise<ReportRow[]>;
  // matches & progression
  saveMatch(m: MatchRow, players: MatchPlayerRow[]): Promise<void>;
  listMatches(accountId: string, limit: number): Promise<(MatchRow & { me: MatchPlayerRow })[]>;
  getMatch(id: string): Promise<{ match: MatchRow; players: MatchPlayerRow[] } | null>;
  recentTeammates(accountId: string, limit: number): Promise<{ accountId: string; name: string; at: number }[]>;
  totals(accountId: string): Promise<Totals>;
  seasonWins(accountId: string, since: number): Promise<number>;
  getChallenges(accountId: string, periods: string[]): Promise<ChallengeRow[]>;
  upsertChallenge(r: ChallengeRow): Promise<void>;
  listAchievements(accountId: string): Promise<{ id: string; at: number }[]>;
  addAchievement(accountId: string, id: string, at: number): Promise<boolean>;
  getClaims(accountId: string, season: number): Promise<number[]>;
  addClaim(accountId: string, season: number, milestone: number): Promise<boolean>;
  addLog(matchId: string, kind: string, data: any): Promise<void>;
}

export const emptyTotals = (): Totals => ({ matches: 0, wins: 0, losses: 0, draws: 0, kills: 0, deaths: 0, assists: 0, hsKills: 0, damage: 0, mvps: 0, rounds: 0, plants: 0, defuses: 0, shotsFired: 0, shotsHit: 0, weaponKills: {} });
export function addTotals(t: Totals, result: string, s: any, rounds: number) {
  t.matches++; if (result === 'win') t.wins++; else if (result === 'loss') t.losses++; else t.draws++;
  t.kills += s.kills ?? 0; t.deaths += s.deaths ?? 0; t.assists += s.assists ?? 0; t.hsKills += s.hsKills ?? 0; t.damage += s.damage ?? 0; t.mvps += s.mvps ?? 0;
  t.plants += s.plants ?? 0; t.defuses += s.defuses ?? 0; t.shotsFired += s.shotsFired ?? 0; t.shotsHit += s.shotsHit ?? 0; t.rounds += rounds;
  for (const [w, k] of Object.entries(s.weaponKills ?? {})) t.weaponKills[w] = (t.weaponKills[w] ?? 0) + (k as number);
}
