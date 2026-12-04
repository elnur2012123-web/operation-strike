import { describe, expect, it } from 'vitest';
import { BOT_NAMES, Bot, MatchSim, SnapshotDecoder, SnapshotEncoder, Team, modePreset, type Snapshot } from '../packages/shared/src/index';

/** What a JSON client would have received: the reference the binary codec must reproduce exactly. */
const viaJson = (s: unknown) => JSON.parse(JSON.stringify(s));

function play(mode: 'competitive' | 'deathmatch', seconds: number, onSnap: (viewerId: number, s: Snapshot) => void) {
  const sim = new MatchSim(modePreset(mode, mode === 'deathmatch' ? 'bazaar' : 'sunscar', { seed: 11, freezeTime: 2, buyTime: 5 }));
  sim.botFactory = (s, p) => new Bot(s, p);
  const viewers = [sim.addPlayer('Watcher', { team: Team.CT, bot: true }).id];
  if (mode === 'deathmatch') for (let i = 0; i < 9; i++) sim.addPlayer(BOT_NAMES[i], { team: i % 2 ? Team.CT : Team.T, bot: true });
  else sim.fillBots(BOT_NAMES);
  viewers.push([...sim.players.values()].find((p) => p.team === Team.T)!.id);
  sim.start();
  for (let i = 0; i < seconds * 64; i++) {
    sim.step();
    if (sim.tick % 2) continue;
    const events = sim.takeEvents();
    for (const v of viewers) onSnap(v, sim.snapshot(v, events));
  }
}

describe('binary snapshot codec', () => {
  for (const mode of ['competitive', 'deathmatch'] as const) {
    it(`reproduces every ${mode} snapshot exactly and is far smaller than JSON`, () => {
      const enc = new Map<number, SnapshotEncoder>(), dec = new Map<number, SnapshotDecoder>();
      let json = 0, bin = 0, n = 0, phases = new Set<string>();
      play(mode, 75, (v, s) => {
        if (!enc.has(v)) { enc.set(v, new SnapshotEncoder()); dec.set(v, new SnapshotDecoder()); }
        const ref = JSON.stringify(s);
        const frame = enc.get(v)!.encode(s);
        // encoding must not touch the snapshot, and decoding must give what JSON would have
        expect(JSON.stringify(s)).toBe(ref);
        expect(JSON.stringify(dec.get(v)!.decode(frame))).toBe(ref);
        json += ref.length; bin += frame.length; n++; phases.add(s.round.phase);
      });
      expect(n).toBeGreaterThan(4000);
      if (mode === 'competitive') expect(phases.has('live')).toBe(true);
      // measured at about 4-5% of the JSON size; leave headroom so tuning the sim does not break this
      expect(bin / json).toBeLessThan(0.15);
    }, 120000);
  }

  const base = (): Snapshot => ({
    t: 'snap', tick: 100, time: 1.5,
    players: [
      { id: 1, tm: Team.T, a: 1, p: [1.25, 0, -3.5], y: 0.123, pi: -0.05, d: 0, w: 'av47', f: 0, h: 100, ar: 0, hm: 0, mo: 800, vx: 0, vz: 0 },
      { id: 2, tm: Team.CT, a: 1, p: [10, 0, 10], y: 3.141, pi: 0, d: 0, w: 'knife', f: 16, h: -1, ar: 0, hm: 0, mo: -1, vx: 0, vz: 0 },
    ],
    self: {
      seq: 7, mv: { p: [1.2512345678, 0, -3.49999], v: [0.1, 0, -6.35], g: 1, d: 0, j: 0, s: 0.0123456 },
      slot: 'primary', primary: ['av47', 30, 90], nades: ['flash'], nadeSel: 0, bomb: 0, hp: 100, ar: 0, hm: 0, kit: 0, money: 800,
      reload: 0, scope: 0, flash: [0, 0], recoil: [0, 0], plant: 0, defuse: 0, canBuy: 1, spec: -1, equip: 0.333333, burst: 0, nextAttack: 0,
    },
    round: { phase: 'live', timeLeft: 90.5, num: 1, sT: 0, sCT: 0, bomb: { s: 'none', site: '', explodeIn: 0, defuse: 0, carrier: -1 } },
    nades: [], smokes: [], fires: [], items: [[3, 'charge', 0, 0, 0]], events: [],
  });

  it('handles joins, leaves, optional fields, odd numbers and non-ASCII text', () => {
    const e = new SnapshotEncoder(), d = new SnapshotDecoder();
    const check = (s: Snapshot) => expect(viaJson(d.decode(e.encode(s)))).toEqual(viaJson(s));
    const s = base(); check(s);
    s.tick++; s.players[0].p = [1.26, 0, -3.51]; s.players.reverse(); check(s); // order follows the sender
    s.players.push({ ...s.players[0], id: 9, p: [-1e4, 2.5, 0.01] }); s.players.splice(0, 1); check(s); // join + leave
    s.self!.primary = undefined; s.self!.secondary = ['p9', 12, 24]; s.round.dmLeader = 4; s.round.bomb.p = [4, 0, 4]; check(s);
    s.self!.mv.v = [NaN, Infinity, -0]; s.players[0].y = -0.0001; s.time = 2 ** 40 + 0.5; check(s);
    s.self!.secondary = undefined; delete s.round.dmLeader; s.round.bomb.p = undefined; check(s);
    s.nades = [[-5, 'decoy', 1, 2, 3]]; s.smokes = [[6, 1, 2, 3, 4.123456, 17.5]]; s.items = []; check(s); // negative ids, off-grid radius
    s.events = [{ e: 'chat', p: 1, msg: 'gg ✌️ привет 中文', team: false }, { e: 'kill', k: 1, v: 2, a: -1, w: 'av47', hs: true, wb: false, fa: false, smoke: false, noscope: false }]; check(s);
    s.events = []; s.self = undefined; check(s);
  });

  it('does not alias live sim arrays in its baseline', () => {
    const e = new SnapshotEncoder(), d = new SnapshotDecoder();
    const s = base(); const nades = s.self!.nades; // the sim hands out its own grenades array
    d.decode(e.encode(s));
    nades.push('smoke'); // the sim mutates it before the next snapshot
    expect(d.decode(e.encode(s)).self!.nades).toEqual(['flash', 'smoke']);
  });

  it('gives the caller its own copy, so mutating a decoded snapshot cannot corrupt the next one', () => {
    const e = new SnapshotEncoder(), d = new SnapshotDecoder();
    const s = base(); const first = d.decode(e.encode(s));
    first.players[0].p[0] = 999; first.self!.nades.length = 0;
    s.tick++;
    const second = d.decode(e.encode(s));
    expect(second.players[0].p[0]).toBe(1.25); expect(second.self!.nades).toEqual(['flash']);
  });

  it('sends unchanged state in a few bytes and keyframes on schedule', () => {
    const e = new SnapshotEncoder({ keyframeInterval: 4 });
    const frames = Array.from({ length: 9 }, (_, i) => { const s = base(); s.tick += i * 2; return e.encode(s); });
    expect(frames.map((f) => f[1])).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(frames[1].length).toBeLessThan(16);
    expect(frames[0].length).toBeLessThan(JSON.stringify(base()).length / 2);
    // a decoder that joins late cannot use a delta, but recovers at the next keyframe
    const late = new SnapshotDecoder();
    expect(() => late.decode(frames[2])).toThrow(/baseline/);
    expect(late.decode(frames[4]).tick).toBe(108);
    expect(late.decode(frames[5]).tick).toBe(110);
  });

  it('rejects damaged frames and waits for a keyframe instead of guessing', () => {
    const e = new SnapshotEncoder({ keyframeInterval: 3 }), d = new SnapshotDecoder();
    const s = base(); const f0 = e.encode(s); s.tick = 102; s.players[0].p = [5, 5, 5]; const f1 = e.encode(s); s.tick = 104; const f2 = e.encode(s); s.tick = 106; const f3 = e.encode(s);
    d.decode(f0);
    expect(() => d.decode(f1.subarray(0, f1.length - 2))).toThrow();
    expect(() => d.decode(f2)).toThrow(/baseline/);
    expect(d.decode(f3).tick).toBe(106);
    expect(() => d.decode(new Uint8Array([0x7b, 0x22]))).toThrow(/frame type/);
  });
});
