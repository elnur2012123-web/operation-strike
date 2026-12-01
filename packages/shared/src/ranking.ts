/** Competitive rating (Elo-style, team-averaged) and rank tiers. Shared so clients display ranks identically. */
export type Queue = '5v5' | '3v3';
export const QUEUES: Queue[] = ['5v5', '3v3'];
export const START_RATING = 1000;
export const PLACEMENT_MATCHES = 5;

export const RANK_TIERS = [
  'Recruit I', 'Recruit II', 'Recruit III', 'Private I', 'Private II', 'Private III', 'Corporal I', 'Corporal II', 'Sergeant I',
  'Sergeant II', 'Staff Sergeant', 'Lieutenant', 'Captain', 'Major', 'Colonel', 'Brigadier', 'General', 'Legend',
];
export const RANK_COLORS = ['#8a8f96', '#8a8f96', '#8a8f96', '#6fa86f', '#6fa86f', '#6fa86f', '#5aa0d8', '#5aa0d8', '#7a6ad8', '#7a6ad8', '#a05ad8', '#d85aa0', '#d8705a', '#d8a05a', '#e8c040', '#f0d870', '#ff9040', '#ff4040'];
export const tierIndex = (rating: number) => Math.max(0, Math.min(RANK_TIERS.length - 1, Math.floor((rating - 600) / 75) + 1));
export const tierFloor = (i: number) => (i <= 0 ? -Infinity : 600 + (i - 1) * 75);

export function rankLabel(rating: number, games: number): string {
  if (games < PLACEMENT_MATCHES) return `Unranked (${games}/${PLACEMENT_MATCHES} placements)`;
  return RANK_TIERS[tierIndex(rating)];
}

/**
 * Team-based rating update. `teamAvg`/`oppAvg` are average ratings, `result` 1 win / 0.5 draw / 0 loss,
 * `perf` is the player's individual performance relative to team average in [-1, 1] (bounded small influence),
 * `margin` the round-difference ratio in [0, 1].
 */
export function ratingDelta(teamAvg: number, oppAvg: number, result: number, games: number, perf: number, margin: number): number {
  const expected = 1 / (1 + Math.pow(10, (oppAvg - teamAvg) / 400));
  const k = games < PLACEMENT_MATCHES ? 60 : games < 20 ? 36 : 26;
  const base = k * (result - expected) * (1 + 0.4 * Math.max(0, Math.min(1, margin)));
  const p = Math.max(-1, Math.min(1, perf));
  // performance nudges the gain/loss by at most ±20%; never flips the sign of the result
  const adj = base >= 0 ? base * (1 + 0.2 * p) : base * (1 - 0.2 * p);
  return Math.round(adj);
}

/** Seasons last three months starting 2026-10-01 (Season 1). */
const SEASON_EPOCH = Date.UTC(2026, 9, 1);
export function seasonAt(ms: number): { id: number; start: number; end: number; name: string } {
  const d = new Date(ms); const months = (d.getUTCFullYear() - 2026) * 12 + d.getUTCMonth() - 9;
  const id = Math.max(1, Math.floor(months / 3) + 1);
  const start = Date.UTC(2026, 9 + (id - 1) * 3, 1), end = Date.UTC(2026, 9 + id * 3, 1);
  const names = ['First Strike', 'Iron Dawn', 'Red Horizon', 'Cold Front', 'Wildfire', 'Overdrive'];
  return { id, start: Math.max(start, SEASON_EPOCH), end, name: names[(id - 1) % names.length] };
}
