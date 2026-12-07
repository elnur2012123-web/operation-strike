/**
 * Headless bot behaviour report: how bots die and how fast they react.
 * Usage: npx tsx scripts/botstats.ts <mapId> [matches=2] [firstSeed=1] [difficulty=3]
 * Reports deaths by cause (enemy, self/suicide, fall, team kill), average time from first
 * sighting to the first shot, and average round length.
 */
import { Bot, BOT_NAMES, MatchSim, modePreset } from '../packages/shared/src/index';

const [mapId = 'oldquarter', nStr = '2', seedStr = '1', diffStr = '3'] = process.argv.slice(2);
const n = +nStr, seed0 = +seedStr, diff = +diffStr;
const deaths: Record<string, number> = {}; const selfBy: Record<string, number> = {};
let reactSum = 0, reactN = 0, roundLen = 0, rounds = 0;
for (let k = 0; k < n; k++) {
  const s = new MatchSim(modePreset('competitive', mapId, { seed: seed0 + k, overtime: false, botDifficulty: diff }));
  s.botFactory = (sim, p) => new Bot(sim, p); s.fillBots(BOT_NAMES); s.start();
  const seen = new Map<number, { id: number; at: number }>(); // bot -> first sight of current target
  let roundStart = 0, guard = 0;
  while (s.phase !== 'ended' && guard++ < 64 * 60 * 120) {
    s.step();
    for (const [id, b] of s.bots as Map<number, any>) {
      const tg = b.target;
      if (!tg) { seen.delete(id); continue; }
      const cur = seen.get(id);
      if (!cur || cur.id !== tg.id) seen.set(id, { id: tg.id, at: s.time });
    }
    for (const e of s.takeEvents() as any[]) {
      if (e.e === 'round_start' || e.e === 'live') roundStart = s.time;
      if (e.e === 'round_end') { roundLen += s.time - roundStart; rounds++; }
      if (e.e === 'shot' || e.e === 'fire') {
        const c = seen.get(e.p); if (c && c.at >= 0) { reactSum += s.time - c.at; reactN++; c.at = -1; }
      }
      if (e.e === 'kill') {
        const v = s.players.get(e.v), a = s.players.get(e.k);
        const cause = e.k === e.v ? (e.w === 'fall' ? 'fall' : 'self') : v && a && v.team === a.team ? 'team' : 'enemy';
        deaths[cause] = (deaths[cause] ?? 0) + 1;
        if (cause === 'self' || cause === 'team') selfBy[`${cause}:${e.w}`] = (selfBy[`${cause}:${e.w}`] ?? 0) + 1;
      }
    }
  }
}
console.log(JSON.stringify({ mapId, matches: n, diff, deaths, selfBy, avgReactMs: Math.round(1000 * reactSum / Math.max(1, reactN)), avgRoundS: +(roundLen / Math.max(1, rounds)).toFixed(1) }));
