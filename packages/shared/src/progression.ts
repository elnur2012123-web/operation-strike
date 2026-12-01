import { hashString, mulberry32 } from './math';

/** XP, levels, challenges, achievements and seasonal reward tracks. All rewards are free and earned by playing. */
export const xpForLevel = (level: number) => 800 + 200 * level; // XP needed to go from `level` to `level+1`
export function levelFromXp(totalXp: number): { level: number; into: number; need: number } {
  let level = 1, xp = totalXp;
  while (xp >= xpForLevel(level) && level < 500) { xp -= xpForLevel(level); level++; }
  return { level, into: xp, need: xpForLevel(level) };
}
/** Free level-up rewards: a key every level, a case every 5 levels, a sticker pack every 3 levels. */
export function levelRewards(level: number): string[] {
  const r = ['key'];
  if (level % 5 === 0) r.push(['case_genesis', 'case_neon', 'case_frontier', 'case_arctic'][(level / 5) % 4]);
  if (level % 3 === 0) r.push('pack_community');
  return r;
}

export interface MatchStatsForXp { kills: number; assists: number; mvps: number; won: boolean; draw: boolean; rounds: number; mode: string; score: number; plants: number; defuses: number }
export function matchXp(s: MatchStatsForXp): number {
  if (s.mode === 'deathmatch') return Math.min(600, 50 + s.score * 2);
  return Math.round(80 + s.rounds * 6 + s.kills * 12 + s.assists * 5 + s.mvps * 25 + s.plants * 15 + s.defuses * 20 + (s.won ? 150 : s.draw ? 60 : 0));
}

export type ChallengeStat = 'kills' | 'hsKills' | 'wins' | 'matches' | 'plants' | 'defuses' | 'damage' | 'utilDamage' | 'mvps' | 'assists' | 'flashed' | 'knifeKills' | 'pistolKills' | 'sniperKills' | 'map';
export interface ChallengeDef { id: string; title: string; stat: ChallengeStat; goal: number; xp: number; reward?: string; map?: string }
const DAILY_POOL: ChallengeDef[] = [
  { id: 'd_kills', title: 'Get 25 kills', stat: 'kills', goal: 25, xp: 400 }, { id: 'd_hs', title: 'Get 10 headshot kills', stat: 'hsKills', goal: 10, xp: 450 },
  { id: 'd_win', title: 'Win 2 matches', stat: 'wins', goal: 2, xp: 500 }, { id: 'd_play', title: 'Play 3 matches', stat: 'matches', goal: 3, xp: 350 },
  { id: 'd_plant', title: 'Plant the charge 3 times', stat: 'plants', goal: 3, xp: 400 }, { id: 'd_defuse', title: 'Defuse the charge twice', stat: 'defuses', goal: 2, xp: 450 },
  { id: 'd_dmg', title: 'Deal 3,000 damage', stat: 'damage', goal: 3000, xp: 400 }, { id: 'd_util', title: 'Deal 200 utility damage', stat: 'utilDamage', goal: 200, xp: 400 },
  { id: 'd_mvp', title: 'Earn 4 MVP awards', stat: 'mvps', goal: 4, xp: 450 }, { id: 'd_assist', title: 'Get 10 assists', stat: 'assists', goal: 10, xp: 350 },
  { id: 'd_flash', title: 'Blind 8 enemies', stat: 'flashed', goal: 8, xp: 400 }, { id: 'd_pistol', title: 'Get 8 pistol kills', stat: 'pistolKills', goal: 8, xp: 400 },
];
const WEEKLY_POOL: ChallengeDef[] = [
  { id: 'w_kills', title: 'Get 200 kills', stat: 'kills', goal: 200, xp: 2500, reward: 'key' }, { id: 'w_win', title: 'Win 10 matches', stat: 'wins', goal: 10, xp: 3000, reward: 'key' },
  { id: 'w_knife', title: 'Get 3 knife kills', stat: 'knifeKills', goal: 3, xp: 2000, reward: 'pack_seasonal' }, { id: 'w_sniper', title: 'Get 30 sniper kills', stat: 'sniperKills', goal: 30, xp: 2500, reward: 'key' },
  { id: 'w_defuse', title: 'Defuse the charge 8 times', stat: 'defuses', goal: 8, xp: 2500, reward: 'pack_community' }, { id: 'w_mvp', title: 'Earn 20 MVP awards', stat: 'mvps', goal: 20, xp: 2500, reward: 'key' },
  { id: 'w_maps', title: 'Play 5 matches on Nuclear Facility', stat: 'map', map: 'nuclear', goal: 5, xp: 2000, reward: 'pack_community' }, { id: 'w_vert', title: 'Play 5 matches on Vertical', stat: 'map', map: 'vertical', goal: 5, xp: 2000, reward: 'pack_community' },
];

export const dayKey = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export function weekKey(ms: number) { const d = new Date(ms); const day = (d.getUTCDay() + 6) % 7; const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)); return 'W' + mon.toISOString().slice(0, 10); }
function pick<T>(pool: T[], n: number, seed: string): T[] { const r = mulberry32(hashString(seed)); return pool.slice().sort(() => r() - 0.5).slice(0, n); }
/** Same challenges for every player on a given day/week (deterministic from date). */
export function dailyChallenges(ms: number) { return pick(DAILY_POOL, 3, 'daily' + dayKey(ms)).map((c) => ({ ...c, period: dayKey(ms) })); }
export function weeklyChallenges(ms: number) { return pick(WEEKLY_POOL, 3, 'weekly' + weekKey(ms)).map((c) => ({ ...c, period: weekKey(ms) })); }

export interface AchievementDef { id: string; title: string; desc: string; badge: string }
export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_blood', title: 'First Blood', desc: 'Get your first kill', badge: '🩸' }, { id: 'first_win', title: 'Victor', desc: 'Win your first match', badge: '🏆' },
  { id: 'kills_100', title: 'Centurion', desc: 'Reach 100 total kills', badge: '💯' }, { id: 'kills_1000', title: 'Veteran', desc: 'Reach 1,000 total kills', badge: '🎖️' },
  { id: 'ace', title: 'Ace', desc: 'Kill the entire enemy team in one round', badge: '♠️' }, { id: 'hs_match', title: 'Sharpshooter', desc: '10 headshot kills in one match', badge: '🎯' },
  { id: 'defuser', title: 'Bomb Squad', desc: 'Defuse the charge 10 times', badge: '✂️' }, { id: 'planter', title: 'Demolition Expert', desc: 'Plant the charge 25 times', badge: '💣' },
  { id: 'knife', title: 'Cold Steel', desc: 'Get a knife kill', badge: '🔪' }, { id: 'mvp_25', title: 'Most Valuable', desc: 'Earn 25 MVP awards', badge: '⭐' },
  { id: 'level_10', title: 'Rising Operator', desc: 'Reach level 10', badge: '🔟' }, { id: 'ranked', title: 'Ranked Up', desc: 'Complete ranked placements', badge: '🛡️' },
];

/** Seasonal reward track: milestones by matches won in the current season. */
export const SEASON_TRACK = [
  { wins: 1, reward: 'pack_seasonal', label: 'Seasonal Sticker Pack' }, { wins: 5, reward: 'key', label: 'Ops Key' },
  { wins: 10, reward: 'charm_frost_star', label: 'Frost Star Charm' }, { wins: 25, reward: 'case_arctic', label: 'Arctic Ops Case + Key' },
  { wins: 50, reward: 'st_winter_ops', label: 'Winter Ops Holo Sticker' }, { wins: 100, reward: 'charm_holo_prism', label: 'Holo Prism Charm (Covert)' },
];
