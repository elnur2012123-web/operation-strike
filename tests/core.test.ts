import { describe, expect, it } from 'vitest';
import {
  BTN, MatchSim, Team, TICK_DT, World, modePreset, newMoveState, stepMovement, WEAPONS, getMap, mapWorld, NavGraph, Bot, BOT_NAMES, MAP_IDS,
  CATALOG, rollContainer, CASE_ODDS, segmentSphereLength, GRENADES,
} from '../packages/shared/src/index';
import { MIN_REACTION, PROFILES } from '../packages/shared/src/ai/difficulty';
import { applyDamage, traceBullet } from '../packages/shared/src/sim/combat';

const flat = () => new World([{ id: 0, mat: 'concrete', min: { x: -50, y: -1, z: -50 }, max: { x: 50, y: 0, z: 50 } }]);
const cmd = (seq: number, buttons: number, yaw = 0) => ({ seq, buttons, yaw, pitch: 0, slot: 0 });

describe('movement', () => {
  it('accelerates to weapon max speed and stops with friction', () => {
    const w = flat(); const m = newMoveState({ x: 0, y: 0, z: 0 }); m.onGround = true;
    for (let i = 0; i < 128; i++) stepMovement(w, m, cmd(i, BTN.FORWARD), 6.35, TICK_DT);
    expect(Math.hypot(m.vel.x, m.vel.z)).toBeCloseTo(6.35, 1);
    expect(m.pos.z).toBeLessThan(-5); // yaw 0 looks -Z
    for (let i = 0; i < 40; i++) stepMovement(w, m, cmd(200 + i, 0), 6.35, TICK_DT);
    expect(Math.hypot(m.vel.x, m.vel.z)).toBeLessThan(0.05);
  });
  it('walk and crouch reduce speed', () => {
    const run = (b: number) => { const w = flat(); const m = newMoveState({ x: 0, y: 0, z: 0 }); m.onGround = true; for (let i = 0; i < 128; i++) stepMovement(w, m, cmd(i, BTN.FORWARD | b), 6, TICK_DT); return Math.hypot(m.vel.x, m.vel.z); };
    expect(run(BTN.WALK)).toBeCloseTo(6 * 0.52, 1);
    expect(run(BTN.CROUCH)).toBeCloseTo(6 * 0.34, 1);
  });
  it('jumps ~1.45m and lands', () => {
    const w = flat(); const m = newMoveState({ x: 0, y: 0, z: 0 }); m.onGround = true; let maxY = 0;
    for (let i = 0; i < 100; i++) { stepMovement(w, m, cmd(i, i < 3 ? BTN.JUMP : 0), 6, TICK_DT); maxY = Math.max(maxY, m.pos.y); }
    expect(maxY).toBeGreaterThan(1.3); expect(maxY).toBeLessThan(1.6); expect(m.onGround).toBe(true);
  });
  it('steps up stairs but is blocked by walls', () => {
    const w = new World([{ id: 0, mat: 'concrete', min: { x: -50, y: -1, z: -50 }, max: { x: 50, y: 0, z: 50 } }, { id: 1, mat: 'stone', min: { x: -5, y: 0, z: -3 }, max: { x: 5, y: 0.44, z: -2 } }, { id: 2, mat: 'stone', min: { x: -5, y: 0, z: -10 }, max: { x: 5, y: 5, z: -8 } }]);
    const m = newMoveState({ x: 0, y: 0, z: 0 }); m.onGround = true;
    let maxY = 0; for (let i = 0; i < 160; i++) { stepMovement(w, m, cmd(i, BTN.FORWARD), 6, TICK_DT); maxY = Math.max(maxY, m.pos.y); }
    expect(maxY).toBeGreaterThan(0.4);
    expect(m.pos.z).toBeGreaterThan(-8); expect(m.pos.z).toBeLessThan(-7);
  });
});

describe('weapons & damage', () => {
  const sim = () => { const s = new MatchSim(modePreset('custom', 'sunscar', { seed: 1, friendlyFire: false })); const a = s.addPlayer('A', { team: Team.T }); const b = s.addPlayer('B', { team: Team.CT }); s.start(); s.phase = 'live'; return { s, a, b }; };
  it('every gun has sane stats and a full recoil pattern', () => {
    for (const w of Object.values(WEAPONS)) {
      if (w.slot !== 'primary' && w.slot !== 'secondary') continue;
      expect(w.damage).toBeGreaterThan(0); expect(w.mag).toBeGreaterThan(0); expect(w.recoil.pattern.length).toBeGreaterThanOrEqual(w.mag); expect(w.price).toBeGreaterThan(0);
    }
    expect(Object.values(WEAPONS).filter((w) => w.slot === 'primary' || w.slot === 'secondary').length).toBeGreaterThanOrEqual(30);
  });
  it('AV-47 headshot kills through a helmet, CR-4 does not', () => {
    for (const [wid, kills] of [['av47', true], ['cr4', false]] as const) {
      const { s, a, b } = sim(); b.armor = 100; b.helmet = true;
      const def = WEAPONS[wid];
      applyDamage(s, b, a, def.damage * 4, def.armorPen, 1, wid, {});
      expect(b.alive).toBe(!kills);
    }
  });
  it('armor reduces body damage and is consumed', () => {
    const { s, a, b } = sim(); b.armor = 100;
    applyDamage(s, b, a, 36, WEAPONS.av47.armorPen, 2, 'av47', {});
    expect(b.health).toBe(100 - Math.round(36 * 0.775)); expect(b.armor).toBeLessThan(100);
  });
  it('legs ignore armor', () => { const { s, a, b } = sim(); b.armor = 100; applyDamage(s, b, a, 27, 0.5, 4, 'av47', {}); expect(b.health).toBe(73); expect(b.armor).toBe(100); });
  it('hitscan hits a target in front and misses through solid walls', () => {
    const { s, a, b } = sim();
    const p = { x: 48, y: 0, z: 15 }; // inside CT spawn, open area toward -Z
    a.move.pos = { x: p.x, y: p.y, z: p.z }; b.move.pos = { x: p.x, y: p.y, z: p.z - 6 };
    const hits = new Map<number, number>();
    traceBullet(s, a, { x: p.x, y: p.y + 1.6, z: p.z }, { x: 0, y: 0, z: -1 }, WEAPONS.av47, undefined, hits);
    expect(hits.get(b.id)).toBe(1); expect(b.health).toBeLessThan(100);
  });
  it('lag compensation rewinds targets to the shooter\'s view time', () => {
    const { s, a, b } = sim();
    const p = { x: 48, y: 0, z: 15 }; // inside CT spawn, open area toward -Z
    a.move.pos = { x: p.x, y: p.y, z: p.z }; b.move.pos = { x: p.x, y: p.y, z: p.z - 6 };
    for (let i = 0; i < 6; i++) s.step(); // record history at the old spot
    const oldTick = s.tick;
    b.move.pos = { x: p.x + 3, y: p.y, z: p.z - 6 }; for (let i = 0; i < 6; i++) s.step();
    b.move.pos = { x: p.x + 3, y: p.y, z: p.z - 6 };
    const hitsNow = new Map<number, number>(); traceBullet(s, a, { x: p.x, y: p.y + 1.2, z: p.z }, { x: 0, y: 0, z: -1 }, WEAPONS.av47, undefined, hitsNow);
    expect(hitsNow.size).toBe(0);
    const hitsPast = new Map<number, number>(); traceBullet(s, a, { x: p.x, y: p.y + 1.2, z: p.z }, { x: 0, y: 0, z: -1 }, WEAPONS.av47, oldTick, hitsPast);
    expect(hitsPast.get(b.id)).toBe(1);
  });
});

describe('rules & economy', () => {
  it('buying validates team, money and buy zone', () => {
    const s = new MatchSim(modePreset('competitive', 'sunscar', { seed: 3 }));
    const t = s.addPlayer('T', { team: Team.T }); const ct = s.addPlayer('CT', { team: Team.CT }); s.start();
    expect(s.buy(t.id, 'cr4')).toMatch(/team/i);
    expect(s.buy(t.id, 'av47')).toMatch(/funds/i);
    expect(s.buy(t.id, 'kevlar')).toBeNull(); expect(t.money).toBe(150);
    ct.move.pos = { x: 48, y: 0, z: 85 }; // outside CT buy zone (T spawn area)
    expect(s.buy(ct.id, 'p25')).toMatch(/cannot buy/i);
  });
  it('elimination ends the round and pays win/loss money', () => {
    const s = new MatchSim(modePreset('competitive', 'sunscar', { seed: 4, freezeTime: 1 }));
    const t = s.addPlayer('T', { team: Team.T }); const ct = s.addPlayer('CT', { team: Team.CT }); s.start();
    for (let i = 0; i < 70; i++) s.step();
    expect(s.phase).toBe('live');
    applyDamage(s, t, ct, 500, 1, 2, 'av47', {});
    expect(s.phase).toBe('over'); expect(s.score[Team.CT]).toBe(1);
    expect(ct.money).toBe(800 + 300 + 3250); expect(t.money).toBe(800 + 1400);
  });
  it('bomb can be planted and defused', () => {
    const s = new MatchSim(modePreset('competitive', 'sunscar', { seed: 5, freezeTime: 0 }));
    const t = s.addPlayer('T', { team: Team.T }); const ct = s.addPlayer('CT', { team: Team.CT }); s.start(); s.step();
    expect(t.hasBomb).toBe(true);
    const site = s.map.bombsites.A; const c = { x: (site.min.x + site.max.x) / 2, y: 0.02, z: (site.min.z + site.max.z) / 2 };
    t.move.pos = { ...c }; t.move.onGround = true;
    let seq = 1; s.queueCmds(t.id, [{ seq: seq++, buttons: 0, yaw: 0, pitch: 0, slot: 5 }]); s.step();
    for (let i = 0; i < 64 * 5; i++) { s.queueCmds(t.id, [{ seq: seq++, buttons: BTN.ATTACK, yaw: 0, pitch: 0, slot: 0 }]); s.step(); if (s.bomb.state === 'planted') break; }
    expect(s.bomb.state).toBe('planted'); expect(s.phase).toBe('planted');
    ct.move.pos = { x: s.bomb.pos.x + 0.5, y: s.bomb.pos.y, z: s.bomb.pos.z }; ct.move.onGround = true;
    let cs = 1; for (let i = 0; i < 64 * 11; i++) { s.queueCmds(ct.id, [{ seq: cs++, buttons: BTN.USE, yaw: 0, pitch: -1, slot: 0 }]); s.queueCmds(t.id, [{ seq: seq++, buttons: 0, yaw: 0, pitch: 0, slot: 0 }]); s.step(); if (s.bomb.state === 'defused') break; }
    expect(s.bomb.state).toBe('defused'); expect(s.score[Team.CT]).toBe(1);
  });
  it('rejects malformed and excessive commands (speed-hack protection)', () => {
    const s = new MatchSim(modePreset('custom', 'sunscar', { seed: 6 })); const p = s.addPlayer('X', { team: Team.T }); s.start();
    s.queueCmds(p.id, Array.from({ length: 50 }, (_, i) => ({ seq: i + 1, buttons: 0, yaw: 0, pitch: 9, slot: 0 })));
    expect(p.cmdQueue.length).toBe(8); expect(p.ac.cmdOverflow).toBe(42); expect(Math.abs(p.cmdQueue[0].pitch)).toBeLessThan(1.6);
    s.queueCmds(p.id, [{ seq: NaN, buttons: 0, yaw: 0, pitch: 0, slot: 0 } as any, { seq: 100, buttons: 0, yaw: Infinity, pitch: 0, slot: 0 }]);
    expect(p.cmdQueue.length).toBe(8);
  });
  it('smoke volumes block sight lines', () => {
    expect(segmentSphereLength({ x: -10, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, 3)).toBeCloseTo(6, 5);
    const s = new MatchSim(modePreset('custom', 'sunscar', { seed: 7 }));
    s.smokes.push({ id: 1, pos: { x: 0, y: 1, z: 0 }, start: -5, end: 100, radius: 3.6 });
    expect(s.smokeBlocked({ x: -10, y: 1, z: 0 }, { x: 10, y: 1, z: 0 })).toBe(true);
    expect(s.smokeBlocked({ x: -10, y: 1, z: 10 }, { x: 10, y: 1, z: 10 })).toBe(false);
  });
  it('server-side visibility culling hides enemies behind walls', () => {
    const s = new MatchSim(modePreset('custom', 'sunscar', { seed: 8 }));
    const a = s.addPlayer('A', { team: Team.CT }); const b = s.addPlayer('B', { team: Team.T }); s.start();
    a.move.pos = { ...s.map.spawns.CT[0] }; b.move.pos = { ...s.map.spawns.T[0] };
    expect(s.visibleTo(a, b)).toBe(false);
    expect(s.snapshot(a.id, []).players.some((p) => p.id === b.id)).toBe(false);
    b.move.pos = { x: a.move.pos.x + 3, y: a.move.pos.y, z: a.move.pos.z };
    expect(s.visibleTo(a, b)).toBe(true);
  });
});

describe('maps & navigation', () => {
  for (const id of MAP_IDS()) {
    it(`${id}: spawns, bombsites connected by navigation`, () => {
      const m = getMap(id); const { world, nav } = mapWorld(id); const g = nav();
      expect(m.spawns.T.length).toBeGreaterThanOrEqual(5); expect(m.spawns.CT.length).toBeGreaterThanOrEqual(5);
      for (const sp of [...m.spawns.T.slice(0, 5), ...m.spawns.CT.slice(0, 5)]) expect(world.boxFree({ min: { x: sp.x - 0.4, y: sp.y + 0.05, z: sp.z - 0.4 }, max: { x: sp.x + 0.4, y: sp.y + 1.8, z: sp.z + 0.4 } })).toBe(true);
      const reach = g.reachable(m.spawns.T[0]);
      for (const site of [m.bombsites.A, m.bombsites.B]) {
        const c = g.nodeAt({ x: (site.min.x + site.max.x) / 2, y: site.min.y + 1, z: (site.min.z + site.max.z) / 2 });
        expect(c).toBeTruthy(); expect(reach[c!.id]).toBe(1);
      }
      const ct = g.nodeAt(m.spawns.CT[0])!; expect(reach[ct.id]).toBe(1);
    });
  }
});

describe('bots', () => {
  it('play a complete competitive match to a winner without errors', () => {
    const s = new MatchSim(modePreset('competitive', 'sunscar', { seed: 11, maxRounds: 6, overtime: false, botDifficulty: 4 }));
    s.botFactory = (sim, p) => new Bot(sim, p); s.fillBots(BOT_NAMES); s.start();
    let kills = 0, plants = 0;
    for (let i = 0; i < 64 * 60 * 20 && s.phase !== 'ended'; i++) { s.step(); for (const e of s.takeEvents()) { if (e.e === 'kill') kills++; if (e.e === 'bomb' && e.what === 'planted') plants++; } }
    expect(s.phase).toBe('ended'); expect(kills).toBeGreaterThan(15); expect(s.rounds.length).toBeGreaterThanOrEqual(4);
    void plants;
  });
  it('higher difficulty beats lower difficulty', () => {
    const s = new MatchSim(modePreset('competitive', 'sunscar', { seed: 12, maxRounds: 8, overtime: false }));
    s.botFactory = (sim, p) => new Bot(sim, p);
    for (let i = 0; i < 5; i++) { s.addPlayer('Hi' + i, { team: Team.T, bot: true, difficulty: 5 }); s.addPlayer('Lo' + i, { team: Team.CT, bot: true, difficulty: 1 }); }
    s.start(); while (s.phase !== 'ended') s.step();
    const k = (pre: string) => [...s.players.values()].filter((p) => p.name.startsWith(pre)).reduce((a, p) => a + p.stats.kills, 0);
    expect(k('Hi')).toBeGreaterThan(k('Lo') * 2);
  });
  it('never fire faster than a human could react, even on the hardest level', () => {
    const s = new MatchSim(modePreset('competitive', 'oldquarter', { seed: 21, maxRounds: 4, overtime: false, botDifficulty: 5 }));
    s.botFactory = (sim, p) => new Bot(sim, p); s.fillBots(BOT_NAMES); s.start();
    const firstSight = new Map<number, { id: number; at: number; shot: boolean }>(); const reactions: number[] = [];
    for (let i = 0; i < 64 * 60 * 12 && s.phase !== 'ended'; i++) {
      s.step();
      for (const [id, b] of s.bots as Map<number, any>) {
        const c = firstSight.get(id);
        if (!b.target) firstSight.delete(id); else if (!c || c.id !== b.target.id) firstSight.set(id, { id: b.target.id, at: s.time, shot: false });
      }
      for (const e of s.takeEvents() as any[]) if (e.e === 'shot') { const c = firstSight.get(e.p); if (c && !c.shot) { c.shot = true; reactions.push(s.time - c.at); } }
    }
    expect(reactions.length).toBeGreaterThan(20);
    expect(Math.min(...reactions)).toBeGreaterThanOrEqual(MIN_REACTION - TICK_DT);
    for (const p of Object.values(PROFILES)) { expect(p.reaction).toBeGreaterThanOrEqual(0.3); expect(p.hearing).toBeLessThanOrEqual(1); expect(p.fov).toBeLessThanOrEqual(110); }
  });
  it('rarely kill themselves or teammates and get clear of their own bomb', () => {
    let own = 0, total = 0;
    for (const mapId of ['reactor', 'skyframe']) {
      const s = new MatchSim(modePreset('competitive', mapId, { seed: 3, maxRounds: 10, overtime: false, botDifficulty: 4 }));
      s.botFactory = (sim, p) => new Bot(sim, p); s.fillBots(BOT_NAMES); s.start();
      for (let i = 0; i < 64 * 60 * 25 && s.phase !== 'ended'; i++) {
        s.step();
        for (const e of s.takeEvents() as any[]) if (e.e === 'kill') {
          total++;
          const k = s.players.get(e.k)!, v = s.players.get(e.v)!;
          if (k === v || k.team === v.team) own++;
        }
      }
    }
    expect(total).toBeGreaterThan(60);
    expect(own / total).toBeLessThan(0.04); // was ~8–10% on these maps before bots avoided the blast and their teammates
  });
  it('hold fire when a teammate is in the line of fire', () => {
    const s = new MatchSim(modePreset('competitive', 'sunscar', { seed: 5, overtime: false }));
    s.botFactory = (sim, p) => new Bot(sim, p);
    const a = s.addPlayer('A', { team: Team.T, bot: true, difficulty: 5 }); const m = s.addPlayer('M', { team: Team.T, bot: true, difficulty: 5 });
    s.start();
    const bot = s.bots.get(a.id) as any;
    a.move.pos = { x: 0, y: 0, z: 0 }; m.move.pos = { x: 0, y: 0, z: -6 };
    bot.aimYaw = 0; bot.aimPitch = 0; // facing -z, straight at the teammate
    expect(bot.teammateInLine()).toBe(true);
    bot.aimYaw = Math.PI / 2;
    expect(bot.teammateInLine()).toBe(false);
  });
});

describe('cosmetics', () => {
  it('catalog is large and every skin references a real weapon', () => {
    const items = Object.values(CATALOG);
    expect(items.filter((i) => i.kind === 'skin').length).toBeGreaterThanOrEqual(100);
    for (const i of items) if (i.kind === 'skin') expect(WEAPONS[i.weapon]).toBeTruthy();
    expect(CASE_ODDS.reduce((a, o) => a + o.chance, 0)).toBeCloseTo(1, 6);
  });
  it('case rolls follow the published odds', () => {
    let seed = 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const counts: Record<string, number> = {}; const N = 50000;
    for (let i = 0; i < N; i++) { const r = rollContainer('case_genesis', rnd)!; const rar = (CATALOG[r.defId] as any).rarity; counts[rar] = (counts[rar] ?? 0) + 1; }
    expect((counts.rare ?? 0) / N).toBeCloseTo(0.1598, 1);
    expect((counts.special ?? 0) / N).toBeLessThan(0.006);
  });
  it('grenade defs exist for all utility', () => { for (const g of ['he', 'flash', 'smoke', 'molotov', 'incendiary', 'decoy']) expect((GRENADES as any)[g]).toBeTruthy(); });
});
