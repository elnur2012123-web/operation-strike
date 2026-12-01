import pg from 'pg';
import type { InventoryItem } from '@os/shared';
import { Account, ChallengeRow, FriendshipRow, MatchPlayerRow, MatchRow, RatingRow, ReportRow, Store, Totals, addTotals, emptyTotals } from './types';

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS schema_migrations (version int PRIMARY KEY, applied_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY, username text NOT NULL, username_lower text NOT NULL UNIQUE, pass_hash text NOT NULL,
  created_at bigint NOT NULL, xp int NOT NULL DEFAULT 0, level int NOT NULL DEFAULT 1, banned boolean NOT NULL DEFAULT false,
  badges jsonb NOT NULL DEFAULT '[]', settings jsonb NOT NULL DEFAULT '{}', last_seen bigint NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (token_hash text PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires_at bigint NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);
CREATE TABLE IF NOT EXISTS ratings (account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, queue text NOT NULL, season int NOT NULL,
  rating real NOT NULL, wins int NOT NULL, losses int NOT NULL, draws int NOT NULL, games int NOT NULL, peak real NOT NULL, PRIMARY KEY (account_id, queue, season));
CREATE INDEX IF NOT EXISTS ratings_lb ON ratings(queue, season, rating DESC);
CREATE TABLE IF NOT EXISTS inventory_items (id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, def_id text NOT NULL,
  wear real NOT NULL, seed int NOT NULL, kill_counter int, stickers jsonb NOT NULL DEFAULT '[]', charm text, name_tag text, favorite boolean NOT NULL DEFAULT false,
  acquired_at bigint NOT NULL, source text NOT NULL);
CREATE INDEX IF NOT EXISTS inventory_account ON inventory_items(account_id);
CREATE TABLE IF NOT EXISTS loadouts (account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, team text NOT NULL, slot text NOT NULL,
  item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE, PRIMARY KEY (account_id, team, slot));
CREATE TABLE IF NOT EXISTS friendships (a uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, b uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status text NOT NULL, requested_by uuid NOT NULL, created_at bigint NOT NULL, PRIMARY KEY (a, b), CHECK (a < b));
CREATE TABLE IF NOT EXISTS blocks (blocker uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, blocked uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, PRIMARY KEY (blocker, blocked));
CREATE TABLE IF NOT EXISTS reports (id uuid PRIMARY KEY, reporter uuid NOT NULL, reported uuid NOT NULL, match_id text, reason text NOT NULL, details text NOT NULL, created_at bigint NOT NULL, status text NOT NULL);
CREATE TABLE IF NOT EXISTS matches (id uuid PRIMARY KEY, mode text NOT NULL, map text NOT NULL, queue text, ranked boolean NOT NULL, started_at bigint NOT NULL, ended_at bigint NOT NULL,
  score_t int NOT NULL, score_ct int NOT NULL, winner int NOT NULL, rounds jsonb NOT NULL, server text NOT NULL);
CREATE TABLE IF NOT EXISTS match_players (match_id uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE, account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name text NOT NULL, team int NOT NULL, start_team int NOT NULL, result text NOT NULL, stats jsonb NOT NULL, rating_before real, rating_after real, xp int NOT NULL, PRIMARY KEY (match_id, account_id));
CREATE INDEX IF NOT EXISTS match_players_account ON match_players(account_id);
CREATE TABLE IF NOT EXISTS challenge_progress (account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, challenge_id text NOT NULL, period text NOT NULL,
  progress int NOT NULL, done boolean NOT NULL, PRIMARY KEY (account_id, challenge_id, period));
CREATE TABLE IF NOT EXISTS achievements (account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, achievement_id text NOT NULL, unlocked_at bigint NOT NULL, PRIMARY KEY (account_id, achievement_id));
CREATE TABLE IF NOT EXISTS season_claims (account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, season int NOT NULL, milestone int NOT NULL, PRIMARY KEY (account_id, season, milestone));
CREATE TABLE IF NOT EXISTS match_logs (id bigserial PRIMARY KEY, match_id text NOT NULL, at bigint NOT NULL, kind text NOT NULL, data jsonb NOT NULL);
`;
const MIGRATIONS: [number, string][] = [[1, SCHEMA_V1]];

const acc = (r: any): Account => ({ id: r.id, username: r.username, usernameLower: r.username_lower, passHash: r.pass_hash, createdAt: +r.created_at, xp: r.xp, level: r.level, banned: r.banned, badges: r.badges, settings: r.settings, lastSeen: +r.last_seen });
const item = (r: any): InventoryItem & { accountId: string } => ({ id: r.id, accountId: r.account_id, defId: r.def_id, wear: r.wear, seed: r.seed, killCounter: r.kill_counter, stickers: r.stickers, charm: r.charm, nameTag: r.name_tag, favorite: r.favorite, acquiredAt: +r.acquired_at, source: r.source });
const rating = (r: any): RatingRow => ({ accountId: r.account_id, queue: r.queue, season: r.season, rating: r.rating, wins: r.wins, losses: r.losses, draws: r.draws, games: r.games, peak: r.peak });
const match = (r: any): MatchRow => ({ id: r.id, mode: r.mode, map: r.map, queue: r.queue, ranked: r.ranked, startedAt: +r.started_at, endedAt: +r.ended_at, scoreT: r.score_t, scoreCT: r.score_ct, winner: r.winner, rounds: r.rounds, server: r.server });
const mplayer = (r: any): MatchPlayerRow => ({ matchId: r.match_id, accountId: r.account_id, name: r.name, team: r.team, startTeam: r.start_team, result: r.result, stats: r.stats, ratingBefore: r.rating_before, ratingAfter: r.rating_after, xp: r.xp });

/** PostgreSQL store. All queries are parameterized; multi-row changes run in transactions. */
export class PostgresStore implements Store {
  readonly kind = 'postgres';
  pool: pg.Pool;
  constructor(url: string) { this.pool = new pg.Pool({ connectionString: url, max: 20 }); }
  private q(text: string, params: any[] = []) { return this.pool.query(text, params); }
  async tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  }
  async init() {
    await this.q('CREATE TABLE IF NOT EXISTS schema_migrations (version int PRIMARY KEY, applied_at bigint NOT NULL)');
    const done = new Set((await this.q('SELECT version FROM schema_migrations')).rows.map((r) => r.version));
    for (const [v, sql] of MIGRATIONS) if (!done.has(v)) await this.tx(async (c) => { await c.query(sql); await c.query('INSERT INTO schema_migrations VALUES ($1,$2)', [v, Date.now()]); });
  }
  async close() { await this.pool.end(); }
  async createAccount(a: Account) { await this.q('INSERT INTO accounts (id,username,username_lower,pass_hash,created_at,xp,level,banned,badges,settings,last_seen) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [a.id, a.username, a.usernameLower, a.passHash, a.createdAt, a.xp, a.level, a.banned, JSON.stringify(a.badges), JSON.stringify(a.settings), a.lastSeen]); }
  async getAccount(id: string) { const r = await this.q('SELECT * FROM accounts WHERE id=$1', [id]); return r.rows[0] ? acc(r.rows[0]) : null; }
  async getAccountByName(lower: string) { const r = await this.q('SELECT * FROM accounts WHERE username_lower=$1', [lower]); return r.rows[0] ? acc(r.rows[0]) : null; }
  async updateAccount(id: string, p: any) {
    const cols: Record<string, string> = { xp: 'xp', level: 'level', badges: 'badges', settings: 'settings', lastSeen: 'last_seen', banned: 'banned' };
    const sets: string[] = [], vals: any[] = [];
    for (const [k, v] of Object.entries(p)) { if (!cols[k]) continue; vals.push(typeof v === 'object' ? JSON.stringify(v) : v); sets.push(`${cols[k]}=$${vals.length}`); }
    if (sets.length) { vals.push(id); await this.q(`UPDATE accounts SET ${sets.join(',')} WHERE id=$${vals.length}`, vals); }
  }
  async searchAccounts(prefix: string, limit: number) { const r = await this.q("SELECT * FROM accounts WHERE username_lower LIKE $1 || '%' ORDER BY username_lower LIMIT $2", [prefix.replace(/[%_\\]/g, ''), limit]); return r.rows.map(acc); }
  async getAccounts(ids: string[]) { if (!ids.length) return []; const r = await this.q('SELECT * FROM accounts WHERE id = ANY($1::uuid[])', [ids]); return r.rows.map(acc); }
  async createSession(h: string, a: string, exp: number) { await this.q('INSERT INTO sessions VALUES ($1,$2,$3)', [h, a, exp]); }
  async getSession(h: string) { const r = await this.q('SELECT account_id FROM sessions WHERE token_hash=$1 AND expires_at>$2', [h, Date.now()]); return r.rows[0]?.account_id ?? null; }
  async deleteSession(h: string) { await this.q('DELETE FROM sessions WHERE token_hash=$1', [h]); }
  async getRating(a: string, q: string, s: number) { const r = await this.q('SELECT * FROM ratings WHERE account_id=$1 AND queue=$2 AND season=$3', [a, q, s]); return r.rows[0] ? rating(r.rows[0]) : null; }
  async upsertRating(x: RatingRow) { await this.q('INSERT INTO ratings VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (account_id,queue,season) DO UPDATE SET rating=$4,wins=$5,losses=$6,draws=$7,games=$8,peak=$9', [x.accountId, x.queue, x.season, x.rating, x.wins, x.losses, x.draws, x.games, x.peak]); }
  async topRatings(q: string, s: number, limit: number, minGames: number) {
    const r = await this.q('SELECT r.*, a.username, a.level FROM ratings r JOIN accounts a ON a.id=r.account_id WHERE r.queue=$1 AND r.season=$2 AND r.games>=$3 AND NOT a.banned ORDER BY r.rating DESC LIMIT $4', [q, s, minGames, limit]);
    return r.rows.map((x) => ({ ...rating(x), username: x.username, level: x.level }));
  }
  async topLevels(limit: number) { const r = await this.q('SELECT * FROM accounts WHERE NOT banned ORDER BY xp DESC LIMIT $1', [limit]); return r.rows.map(acc); }
  async listItems(a: string) { const r = await this.q('SELECT * FROM inventory_items WHERE account_id=$1 ORDER BY acquired_at DESC', [a]); return r.rows.map((x) => { const { accountId, ...i } = item(x); return i; }); }
  async getItem(id: string) { const r = await this.q('SELECT * FROM inventory_items WHERE id=$1', [id]); return r.rows[0] ? item(r.rows[0]) : null; }
  private async insertItems(c: pg.PoolClient | pg.Pool, a: string, items: InventoryItem[]) {
    for (const i of items) await c.query('INSERT INTO inventory_items VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [i.id, a, i.defId, i.wear, i.seed, i.killCounter, JSON.stringify(i.stickers), i.charm, i.nameTag, i.favorite, i.acquiredAt, i.source]);
  }
  async addItems(a: string, items: InventoryItem[]) { await this.tx((c) => this.insertItems(c, a, items)); }
  async updateItem(id: string, p: any) {
    const cols: Record<string, string> = { favorite: 'favorite', stickers: 'stickers', charm: 'charm', nameTag: 'name_tag', killCounter: 'kill_counter' };
    const sets: string[] = [], vals: any[] = [];
    for (const [k, v] of Object.entries(p)) { if (!cols[k]) continue; vals.push(k === 'stickers' ? JSON.stringify(v) : v); sets.push(`${cols[k]}=$${vals.length}`); }
    if (sets.length) { vals.push(id); await this.q(`UPDATE inventory_items SET ${sets.join(',')} WHERE id=$${vals.length}`, vals); }
  }
  async exchangeItems(a: string, consume: string[], grant: InventoryItem[]) {
    return this.tx(async (c) => {
      if (consume.length) {
        const r = await c.query('DELETE FROM inventory_items WHERE account_id=$1 AND id = ANY($2::uuid[]) RETURNING id', [a, consume]);
        if (r.rowCount !== new Set(consume).size) throw Object.assign(new Error('missing items'), { code: 'MISSING' });
      }
      await this.insertItems(c, a, grant);
      return true;
    }).catch((e) => { if (e.code === 'MISSING') return false; throw e; });
  }
  async getLoadout(a: string) { const r = await this.q('SELECT team, slot, item_id FROM loadouts WHERE account_id=$1', [a]); return r.rows.map((x) => ({ team: x.team, slot: x.slot, itemId: x.item_id })); }
  async setLoadout(a: string, team: string, slot: string, itemId: string | null) {
    if (itemId) await this.q('INSERT INTO loadouts VALUES ($1,$2,$3,$4) ON CONFLICT (account_id,team,slot) DO UPDATE SET item_id=$4', [a, team, slot, itemId]);
    else await this.q('DELETE FROM loadouts WHERE account_id=$1 AND team=$2 AND slot=$3', [a, team, slot]);
  }
  async getFriendships(a: string) { const r = await this.q('SELECT * FROM friendships WHERE a=$1 OR b=$1', [a]); return r.rows.map((x) => ({ a: x.a, b: x.b, status: x.status, requestedBy: x.requested_by, createdAt: +x.created_at })); }
  async upsertFriendship(f: FriendshipRow) { const [a, b] = f.a < f.b ? [f.a, f.b] : [f.b, f.a]; await this.q('INSERT INTO friendships VALUES ($1,$2,$3,$4,$5) ON CONFLICT (a,b) DO UPDATE SET status=$3, requested_by=$4', [a, b, f.status, f.requestedBy, f.createdAt]); }
  async deleteFriendship(x: string, y: string) { const [a, b] = x < y ? [x, y] : [y, x]; await this.q('DELETE FROM friendships WHERE a=$1 AND b=$2', [a, b]); }
  async listBlocks(a: string) { return (await this.q('SELECT blocked FROM blocks WHERE blocker=$1', [a])).rows.map((r) => r.blocked); }
  async setBlock(a: string, b: string, on: boolean) { if (on) await this.q('INSERT INTO blocks VALUES ($1,$2) ON CONFLICT DO NOTHING', [a, b]); else await this.q('DELETE FROM blocks WHERE blocker=$1 AND blocked=$2', [a, b]); }
  async addReport(r: ReportRow) { await this.q('INSERT INTO reports VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [r.id, r.reporter, r.reported, r.matchId, r.reason, r.details, r.createdAt, r.status]); }
  async listReports(limit: number) { return (await this.q('SELECT * FROM reports ORDER BY created_at DESC LIMIT $1', [limit])).rows.map((r) => ({ id: r.id, reporter: r.reporter, reported: r.reported, matchId: r.match_id, reason: r.reason, details: r.details, createdAt: +r.created_at, status: r.status })); }
  async saveMatch(m: MatchRow, players: MatchPlayerRow[]) {
    await this.tx(async (c) => {
      await c.query('INSERT INTO matches VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [m.id, m.mode, m.map, m.queue, m.ranked, m.startedAt, m.endedAt, m.scoreT, m.scoreCT, m.winner, JSON.stringify(m.rounds), m.server]);
      for (const p of players) await c.query('INSERT INTO match_players VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)', [p.matchId, p.accountId, p.name, p.team, p.startTeam, p.result, JSON.stringify(p.stats), p.ratingBefore, p.ratingAfter, p.xp]);
    });
  }
  async listMatches(a: string, limit: number) {
    const r = await this.q('SELECT m.*, mp.match_id, mp.account_id, mp.name, mp.team, mp.start_team, mp.result, mp.stats, mp.rating_before, mp.rating_after, mp.xp FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.account_id=$1 ORDER BY m.ended_at DESC LIMIT $2', [a, limit]);
    return r.rows.map((x) => ({ ...match(x), me: mplayer(x) }));
  }
  async getMatch(id: string) {
    const m = await this.q('SELECT * FROM matches WHERE id=$1', [id]); if (!m.rows[0]) return null;
    const p = await this.q('SELECT * FROM match_players WHERE match_id=$1', [id]);
    return { match: match(m.rows[0]), players: p.rows.map(mplayer) };
  }
  async recentTeammates(a: string, limit: number) {
    const r = await this.q('SELECT o.account_id, o.name, max(m.ended_at) AS at FROM match_players me JOIN match_players o ON o.match_id=me.match_id AND o.account_id<>me.account_id JOIN matches m ON m.id=me.match_id WHERE me.account_id=$1 GROUP BY o.account_id, o.name ORDER BY at DESC LIMIT $2', [a, limit]);
    return r.rows.map((x) => ({ accountId: x.account_id, name: x.name, at: +x.at }));
  }
  async totals(a: string): Promise<Totals> {
    const r = await this.q('SELECT mp.result, mp.stats, jsonb_array_length(m.rounds) AS rounds FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.account_id=$1', [a]);
    const t = emptyTotals(); for (const x of r.rows) addTotals(t, x.result, x.stats, x.rounds); return t;
  }
  async seasonWins(a: string, since: number) { const r = await this.q("SELECT count(*)::int AS n FROM match_players mp JOIN matches m ON m.id=mp.match_id WHERE mp.account_id=$1 AND mp.result='win' AND m.ended_at>=$2", [a, since]); return r.rows[0].n; }
  async getChallenges(a: string, periods: string[]) { const r = await this.q('SELECT * FROM challenge_progress WHERE account_id=$1 AND period = ANY($2)', [a, periods]); return r.rows.map((x) => ({ accountId: x.account_id, challengeId: x.challenge_id, period: x.period, progress: x.progress, done: x.done })); }
  async upsertChallenge(c: ChallengeRow) { await this.q('INSERT INTO challenge_progress VALUES ($1,$2,$3,$4,$5) ON CONFLICT (account_id,challenge_id,period) DO UPDATE SET progress=$4, done=$5', [c.accountId, c.challengeId, c.period, c.progress, c.done]); }
  async listAchievements(a: string) { return (await this.q('SELECT achievement_id, unlocked_at FROM achievements WHERE account_id=$1', [a])).rows.map((r) => ({ id: r.achievement_id, at: +r.unlocked_at })); }
  async addAchievement(a: string, id: string, at: number) { const r = await this.q('INSERT INTO achievements VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [a, id, at]); return r.rowCount === 1; }
  async getClaims(a: string, s: number) { return (await this.q('SELECT milestone FROM season_claims WHERE account_id=$1 AND season=$2', [a, s])).rows.map((r) => r.milestone); }
  async addClaim(a: string, s: number, m: number) { const r = await this.q('INSERT INTO season_claims VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [a, s, m]); return r.rowCount === 1; }
  async addLog(matchId: string, kind: string, data: any) { await this.q('INSERT INTO match_logs (match_id, at, kind, data) VALUES ($1,$2,$3,$4)', [matchId, Date.now(), kind, JSON.stringify(data)]); }
}
