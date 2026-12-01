import { randomUUID } from 'node:crypto';
import {
  ACHIEVEMENTS, PLACEMENT_MATCHES, QUEUES, Queue, SEASON_TRACK, START_RATING, Team, WEAPONS, dailyChallenges, itemDef, matchXp, rankLabel, ratingDelta, seasonAt, weeklyChallenges,
} from '@os/shared';
import { HttpError } from '../http';
import type { MatchPlayerRow, RatingRow, Store } from '../store/types';
import type { Accounts } from './accounts';
import type { Inventory } from './inventory';
import type { Cache } from '../cache';

export interface MatchMeta { matchId: string; queue: Queue | null; ranked: boolean; startedAt: number; server: string }
export interface PlayerRewards { xp: number; level: number; levelProgress: number; levelsGained: number[]; rating?: { queue: string; before: number; after: number; delta: number; rank: string }; drops: { defId: string; name: string }[]; challenges: string[]; achievements: string[] }

/** Converts authoritative match results into ratings, XP, challenges, achievements, drops and history. */
export class Progression {
  constructor(private store: Store, private accounts: Accounts, private inventory: Inventory, private cache: Cache) {}

  async rating(accountId: string, queue: string, season = seasonAt(Date.now()).id): Promise<RatingRow> {
    return (await this.store.getRating(accountId, queue, season)) ?? { accountId, queue, season, rating: START_RATING, wins: 0, losses: 0, draws: 0, games: 0, peak: START_RATING };
  }

  async recordMatch(result: any, meta: MatchMeta): Promise<Map<string, PlayerRewards>> {
    const now = Date.now(); const season = seasonAt(now);
    const humans = result.players.filter((p: any) => p.accountId && !p.bot);
    const out = new Map<string, PlayerRewards>();
    if (!humans.length) return out;
    const outcome = (p: any): 'win' | 'loss' | 'draw' => result.winner === Team.None ? 'draw' : (result.mode === 'deathmatch' ? (result.players.slice().sort((a: any, b: any) => b.stats.score - a.stats.score)[0] === p ? 'win' : 'loss') : p.team === result.winner ? 'win' : 'loss');
    // ---- ratings (ranked only, humans only; computed from pre-match ratings)
    const before = new Map<string, RatingRow>();
    if (meta.ranked && meta.queue) for (const p of humans) before.set(p.accountId, await this.rating(p.accountId, meta.queue, season.id));
    const teamAvg = (team: number) => { const r = humans.filter((p: any) => p.team === team).map((p: any) => before.get(p.accountId)?.rating ?? START_RATING); return r.length ? r.reduce((a: number, b: number) => a + b, 0) / r.length : START_RATING; };
    const margin = Math.abs(result.score.T - result.score.CT) / Math.max(1, result.roundsPlayed);
    const rows: MatchPlayerRow[] = [];
    for (const p of humans) {
      const res = outcome(p); const s = p.stats;
      const r: PlayerRewards = { xp: 0, level: 1, levelProgress: 0, levelsGained: [], drops: [], challenges: [], achievements: [] };
      let rb: number | null = null, ra: number | null = null;
      if (meta.ranked && meta.queue) {
        const row = before.get(p.accountId)!; const mates = result.players.filter((o: any) => o.team === p.team);
        const avgScore = mates.reduce((a: number, o: any) => a + o.stats.score, 0) / Math.max(1, mates.length);
        const perf = avgScore > 0 ? (s.score - avgScore) / (avgScore * 2) : 0;
        const d = ratingDelta(teamAvg(p.team), teamAvg(p.team === Team.T ? Team.CT : Team.T), res === 'win' ? 1 : res === 'draw' ? 0.5 : 0, row.games, perf, margin);
        rb = row.rating; ra = Math.max(0, row.rating + d);
        const nr: RatingRow = { ...row, rating: ra, games: row.games + 1, wins: row.wins + (res === 'win' ? 1 : 0), losses: row.losses + (res === 'loss' ? 1 : 0), draws: row.draws + (res === 'draw' ? 1 : 0), peak: Math.max(row.peak, ra) };
        await this.store.upsertRating(nr);
        r.rating = { queue: meta.queue, before: Math.round(rb), after: Math.round(ra), delta: Math.round(ra - rb), rank: rankLabel(ra, nr.games) };
        if (nr.games === PLACEMENT_MATCHES) r.achievements.push(...await this.unlock(p.accountId, ['ranked']));
      }
      // ---- XP & level rewards
      const xp = matchXp({ kills: s.kills, assists: s.assists, mvps: s.mvps, won: res === 'win', draw: res === 'draw', rounds: result.roundsPlayed, mode: result.mode, score: s.score, plants: s.plants, defuses: s.defuses });
      r.xp = xp;
      rows.push({ matchId: meta.matchId, accountId: p.accountId, name: p.name, team: p.team, startTeam: p.startTeam, result: res, stats: s, ratingBefore: rb, ratingAfter: ra, xp });
      out.set(p.accountId, r);
    }
    await this.store.saveMatch({ id: meta.matchId, mode: result.mode, map: result.mapId, queue: meta.queue, ranked: meta.ranked, startedAt: meta.startedAt, endedAt: now, scoreT: result.score.T, scoreCT: result.score.CT, winner: result.winner, rounds: result.rounds, server: meta.server }, rows);
    // ---- per-player post processing
    for (const row of rows) {
      const r = out.get(row.accountId)!; const s = row.stats;
      const { completed, bonusXp, rewards } = await this.progressChallenges(row.accountId, s, row.result === 'win', result.mapId, now);
      r.challenges = completed;
      const lv = await this.accounts.addXp(row.accountId, r.xp + bonusXp); r.xp += bonusXp;
      r.level = lv.level; r.levelProgress = lv.progress; r.levelsGained = lv.levelsGained;
      const grants = [...rewards];
      for (const l of lv.levelsGained) grants.push(...this.inventory.levelUpRewards(l));
      // capped random drop (max 3 per week, free)
      const wk = `drops:${row.accountId}:${Math.floor(now / (7 * 86400000))}`;
      const drop = this.inventory.rollMatchDrop();
      if (drop && (await this.cache.incr(wk, 8 * 86400)) <= 3) grants.push(drop);
      if (grants.length) { const items = await this.inventory.grant(row.accountId, grants, 'reward'); r.drops = items.map((i) => ({ defId: i.defId, name: itemDef(i.defId)!.name })); }
      r.achievements.push(...await this.checkAchievements(row.accountId, s, row.result, lv.level));
    }
    return out;
  }

  private async progressChallenges(accountId: string, s: any, won: boolean, mapId: string, now: number) {
    const list = [...dailyChallenges(now), ...weeklyChallenges(now)];
    const rows = await this.store.getChallenges(accountId, [...new Set(list.map((c) => c.period))]);
    const completed: string[] = []; const rewards: string[] = []; let bonusXp = 0;
    const wk = (cat: string) => Object.entries(s.weaponKills ?? {}).filter(([w]) => w === 'knife' ? cat === 'knife' : WEAPONS[w]?.category === cat).reduce((a, [, k]) => a + (k as number), 0);
    const val: Record<string, number> = { kills: s.kills, hsKills: s.hsKills, wins: won ? 1 : 0, matches: 1, plants: s.plants, defuses: s.defuses, damage: s.damage, utilDamage: s.utilDamage, mvps: s.mvps, assists: s.assists, flashed: s.flashed, knifeKills: wk('knife'), pistolKills: wk('pistol'), sniperKills: wk('sniper') };
    for (const c of list) {
      const row = rows.find((r) => r.challengeId === c.id && r.period === c.period) ?? { accountId, challengeId: c.id, period: c.period, progress: 0, done: false };
      if (row.done) continue;
      const add = c.stat === 'map' ? (c.map === mapId ? 1 : 0) : (val[c.stat] ?? 0);
      if (!add) continue;
      row.progress = Math.min(c.goal, row.progress + add);
      if (row.progress >= c.goal) { row.done = true; completed.push(c.title); bonusXp += c.xp; if (c.reward) rewards.push(c.reward); }
      await this.store.upsertChallenge(row);
    }
    return { completed, bonusXp, rewards };
  }

  async challenges(accountId: string) {
    const now = Date.now(); const list = [...dailyChallenges(now).map((c) => ({ ...c, kind: 'daily' })), ...weeklyChallenges(now).map((c) => ({ ...c, kind: 'weekly' }))];
    const rows = await this.store.getChallenges(accountId, [...new Set(list.map((c) => c.period))]);
    return list.map((c) => { const r = rows.find((x) => x.challengeId === c.id && x.period === c.period); return { id: c.id, kind: c.kind, title: c.title, goal: c.goal, xp: c.xp, reward: c.reward ? itemDef(c.reward)?.name : null, progress: r?.progress ?? 0, done: r?.done ?? false }; });
  }

  private async unlock(accountId: string, ids: string[]) {
    const got: string[] = [];
    for (const id of ids) if (await this.store.addAchievement(accountId, id, Date.now())) {
      const a = ACHIEVEMENTS.find((x) => x.id === id)!; got.push(a.title);
      const acc = await this.store.getAccount(accountId); if (acc && !acc.badges.includes(id)) await this.store.updateAccount(accountId, { badges: [...acc.badges, id] });
    }
    return got;
  }
  private async checkAchievements(accountId: string, s: any, result: string, level: number) {
    const t = await this.store.totals(accountId); const ids: string[] = [];
    if (t.kills >= 1) ids.push('first_blood'); if (t.wins >= 1) ids.push('first_win'); if (t.kills >= 100) ids.push('kills_100'); if (t.kills >= 1000) ids.push('kills_1000');
    if (s.multiKills?.[3] > 0) ids.push('ace'); if (s.hsKills >= 10) ids.push('hs_match'); if (t.defuses >= 10) ids.push('defuser'); if (t.plants >= 25) ids.push('planter');
    if ((t.weaponKills.knife ?? 0) > 0) ids.push('knife'); if (t.mvps >= 25) ids.push('mvp_25'); if (level >= 10) ids.push('level_10');
    void result; return this.unlock(accountId, ids);
  }

  async season(accountId: string) {
    const s = seasonAt(Date.now()); const wins = await this.store.seasonWins(accountId, s.start); const claimed = await this.store.getClaims(accountId, s.id);
    const ratings = await Promise.all(QUEUES.map(async (q) => { const r = await this.rating(accountId, q, s.id); return { queue: q, rating: Math.round(r.rating), games: r.games, wins: r.wins, losses: r.losses, peak: Math.round(r.peak), rank: rankLabel(r.rating, r.games) }; }));
    return { season: s, wins, ratings, track: SEASON_TRACK.map((m) => ({ ...m, unlocked: wins >= m.wins, claimed: claimed.includes(m.wins) })) };
  }
  async claimSeason(accountId: string, milestone: unknown) {
    const s = seasonAt(Date.now()); const m = SEASON_TRACK.find((x) => x.wins === milestone); if (!m) throw new HttpError(400, 'Unknown milestone');
    if ((await this.store.seasonWins(accountId, s.start)) < m.wins) throw new HttpError(400, 'Milestone not reached yet');
    if (!(await this.store.addClaim(accountId, s.id, m.wins))) throw new HttpError(409, 'Already claimed');
    const grants = [m.reward]; if (m.reward.startsWith('case_')) grants.push('key');
    return { items: await this.inventory.grant(accountId, grants, `season${s.id}`) };
  }

  async leaderboard(kind: string, season = seasonAt(Date.now()).id) {
    const key = `lb:${kind}:${season}`; const hit = await this.cache.get(key); if (hit) return JSON.parse(hit);
    let rows: any[];
    if (kind === 'level') rows = (await this.store.topLevels(100)).map((a, i) => ({ pos: i + 1, accountId: a.id, username: a.username, level: a.level, xp: a.xp }));
    else {
      const q = kind === '3v3' ? '3v3' : '5v5';
      rows = (await this.store.topRatings(q, season, 100, PLACEMENT_MATCHES)).map((r, i) => ({ pos: i + 1, accountId: r.accountId, username: r.username, level: r.level, rating: Math.round(r.rating), rank: rankLabel(r.rating, r.games), wins: r.wins, losses: r.losses, games: r.games }));
    }
    await this.cache.set(key, JSON.stringify(rows), 15);
    return rows;
  }

  async profile(accountId: string) {
    const a = await this.store.getAccount(accountId); if (!a) throw new HttpError(404, 'Player not found');
    const [t, matches, ach, season] = await Promise.all([this.store.totals(accountId), this.store.listMatches(accountId, 20), this.store.listAchievements(accountId), this.season(accountId)]);
    const fav = Object.entries(t.weaponKills).filter(([w]) => w !== 'world').sort((x, y) => y[1] - x[1]).slice(0, 5).map(([w, k]) => ({ weapon: w, name: WEAPONS[w]?.name ?? w, kills: k }));
    return {
      user: { id: a.id, username: a.username, level: a.level, xp: a.xp, createdAt: a.createdAt, badges: a.badges },
      stats: { ...t, kd: t.deaths ? +(t.kills / t.deaths).toFixed(2) : t.kills, hsPct: t.kills ? Math.round((t.hsKills / t.kills) * 100) : 0, winRate: t.matches ? Math.round((t.wins / t.matches) * 100) : 0, adr: t.rounds ? Math.round(t.damage / t.rounds) : 0, accuracy: t.shotsFired ? Math.round((t.shotsHit / t.shotsFired) * 100) : 0 },
      favoriteWeapons: fav, achievements: ach, season,
      matches: matches.map((m) => ({ id: m.id, mode: m.mode, map: m.map, ranked: m.ranked, queue: m.queue, endedAt: m.endedAt, score: m.me.startTeam === m.me.team ? [m.scoreT, m.scoreCT] : [m.scoreCT, m.scoreT], myTeam: m.me.team, scoreT: m.scoreT, scoreCT: m.scoreCT, result: m.me.result, kills: m.me.stats.kills, deaths: m.me.stats.deaths, assists: m.me.stats.assists, hs: m.me.stats.hsKills, ratingDelta: m.me.ratingAfter != null && m.me.ratingBefore != null ? Math.round(m.me.ratingAfter - m.me.ratingBefore) : null, xp: m.me.xp })),
    };
  }
  async logMatch(matchId: string, kind: string, data: any) { await this.store.addLog(matchId, kind, data); }
  newMatchId() { return randomUUID(); }
}
