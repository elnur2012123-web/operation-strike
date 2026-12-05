/**
 * Headless bot-match balance report: plays full bot matches and counts round wins by side.
 * Usage: npx tsx scripts/balance.ts <mapId> [matches=3] [firstSeed=1] [difficulty=3]
 */
import { Bot, BOT_NAMES, MatchSim, Team, modePreset } from '../packages/shared/src/index';
import { resetMapStrategies, teamBrain } from '../packages/shared/src/ai/strategy';

const [mapId = 'oldquarter', nStr = '3', seedStr = '1', diffStr = '3'] = process.argv.slice(2);
const n = +nStr, seed0 = +seedStr, diff = +diffStr;
const tally = { T: 0, CT: 0 }; const reasons: Record<string, number> = {}; const plants = { A: 0, B: 0 }; const bySite: Record<string, { T: number; CT: number }> = { A: { T: 0, CT: 0 }, B: { T: 0, CT: 0 } };
for (let k = 0; k < n; k++) {
  resetMapStrategies(); // defender hold spots are re-rolled per process in the game; re-roll per match here
  const s = new MatchSim(modePreset('competitive', mapId, { seed: seed0 + k, overtime: false, botDifficulty: diff }));
  s.botFactory = (sim, p) => new Bot(sim, p); s.fillBots(BOT_NAMES); s.start();
  let guard = 0;
  while (s.phase !== 'ended' && guard++ < 64 * 60 * 120) {
    s.step();
    for (const e of s.takeEvents() as any[]) {
      if (e.e === 'bomb' && e.what === 'planted' && (e.site === 'A' || e.site === 'B')) plants[e.site as 'A' | 'B']++;
      if (e.e === 'round_end') bySite[teamBrain(s, Team.T).site][e.winner === Team.T ? 'T' : 'CT']++;
    }
  }
  for (const r of s.rounds) { tally[r.winner === Team.T ? 'T' : 'CT']++; reasons[r.reason] = (reasons[r.reason] ?? 0) + 1; }
}
console.log(JSON.stringify({ mapId, matches: n, seed0, ...tally, tPct: +(100 * tally.T / (tally.T + tally.CT)).toFixed(1), reasons, plants, tTargetSite: bySite }));
