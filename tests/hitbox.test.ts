import { describe, expect, it } from 'vitest';
import { MatchSim, Team, WEAPONS, modePreset, mulberry32, rayAabb } from '../packages/shared/src/index';
import { hitboxes, playerBounds, rayObb } from '../packages/shared/src/sim/hitbox';
import { traceBullet } from '../packages/shared/src/sim/combat';

const ORIGIN = { x: 0, y: 0, z: 0 };
const CHEST_Y = 1.2; // inside both the chest and arms boxes when standing
/** Any hitbox hit for a ray along -Z at lateral offset x, chest height. */
const hitsAt = (x: number, yaw: number) => hitboxes(ORIGIN, 0, yaw).some((hb) => rayObb({ x, y: CHEST_Y, z: 5 }, { x: 0, y: 0, z: -1 }, hb.box, 10));

describe('oriented hitboxes', () => {
  it('match the old axis-aligned boxes at yaw 0', () => {
    const rnd = mulberry32(7);
    for (let i = 0; i < 500; i++) {
      const o = { x: (rnd() - 0.5) * 6, y: rnd() * 2.5, z: (rnd() - 0.5) * 6 };
      const target = { x: (rnd() - 0.5) * 0.8, y: rnd() * 1.9, z: (rnd() - 0.5) * 0.8 };
      const d = { x: target.x - o.x, y: target.y - o.y, z: target.z - o.z };
      for (const hb of hitboxes(ORIGIN, rnd(), 0)) {
        const { c, h } = hb.box;
        const aabb = { min: { x: c.x - h.x, y: c.y - h.y, z: c.z - h.z }, max: { x: c.x + h.x, y: c.y + h.y, z: c.z + h.z } };
        const a = rayAabb(o, d, aabb, 10), b = rayObb(o, d, hb.box, 10);
        expect(!!b).toBe(!!a);
        if (a && b) { expect(b[0]).toBeCloseTo(a[0], 9); expect(b[1]).toBeCloseTo(a[1], 9); }
      }
    }
  });

  it('turn with the player: a shot past the shoulder hits a facing player but not a sideways one', () => {
    // Arms box is 0.33 wide and 0.1 deep. Facing the shooter, x=0.31 clips the arm;
    // rotated 45° its silhouette is ~0.304 wide, and side-on only 0.17 (chest depth).
    expect(hitsAt(0.31, 0)).toBe(true);
    expect(hitsAt(0.31, Math.PI / 4)).toBe(false);
    expect(hitsAt(0.31, Math.PI / 2)).toBe(false);
    expect(hitsAt(0.16, Math.PI / 2)).toBe(true);
  });

  it('miss a diagonal shot through the empty corner of the old axis-aligned box', () => {
    // Player turned 45°, shot along their own facing axis from in front. The rotated arm box
    // reaches 0.33 m out along the shoulder line, so 0.32 m hits and 0.34 m misses.
    const yaw = Math.PI / 4;
    const fwd = { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) }; // body forward
    const right = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
    const shot = (side: number) => {
      const o = { x: right.x * side - fwd.x * 5, y: CHEST_Y, z: right.z * side - fwd.z * 5 };
      return hitboxes(ORIGIN, 0, yaw).some((hb) => rayObb(o, fwd, hb.box, 10));
    };
    expect(shot(0.32)).toBe(true);
    expect(shot(0.34)).toBe(false);
    // the same diagonal ray at side 0.4 passes through the old axis-aligned arm box's corner region
    const o = { x: right.x * 0.4 - fwd.x * 5, y: CHEST_Y, z: right.z * 0.4 - fwd.z * 5 };
    const oldArms = { min: { x: -0.33, y: 0.77, z: -0.33 }, max: { x: 0.33, y: 1.43, z: 0.33 } };
    expect(rayAabb(o, fwd, oldArms, 10)).not.toBeNull();
    expect(shot(0.4)).toBe(false);
  });

  it('are symmetric front to back', () => {
    for (const x of [0.05, 0.2, 0.31, 0.34]) expect(hitsAt(x, Math.PI / 3)).toBe(hitsAt(x, Math.PI / 3 + Math.PI));
  });

  it('report entry distance in world units', () => {
    const [hb] = hitboxes(ORIGIN, 0, 1.1); // head, half-width 0.13
    const r = rayObb({ x: 0, y: hb.box.c.y, z: 5 }, { x: 0, y: 0, z: -1 }, hb.box, 10)!;
    expect(r[0]).toBeGreaterThan(5 - 0.13 * Math.SQRT2 - 1e-9);
    expect(r[0]).toBeLessThan(5 - 0.13 + 1e-9);
  });

  it('always stay inside the coarse player bounds', () => {
    for (const duck of [0, 0.5, 1]) {
      const pos = { x: 3, y: 1, z: -2 }; const b = playerBounds(pos, duck);
      for (let k = 0; k < 64; k++) {
        const yaw = (k / 64) * Math.PI * 2; const cs = Math.cos(yaw), sn = Math.sin(yaw);
        for (const hb of hitboxes(pos, duck, yaw)) {
          const { c, h } = hb.box;
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const sy of [-1, 1]) {
            const lx = sx * h.x, lz = sz * h.z;
            const p = { x: c.x + lx * cs + lz * sn, y: c.y + sy * h.y, z: c.z - lx * sn + lz * cs };
            expect(p.x).toBeGreaterThanOrEqual(b.min.x); expect(p.x).toBeLessThanOrEqual(b.max.x);
            expect(p.y).toBeGreaterThanOrEqual(b.min.y); expect(p.y).toBeLessThanOrEqual(b.max.y);
            expect(p.z).toBeGreaterThanOrEqual(b.min.z); expect(p.z).toBeLessThanOrEqual(b.max.z);
          }
        }
      }
    }
  });
});

describe('oriented hitboxes in the match sim', () => {
  const setup = () => {
    const s = new MatchSim(modePreset('custom', 'sunscar', { seed: 1, friendlyFire: false }));
    const a = s.addPlayer('A', { team: Team.T }); const b = s.addPlayer('B', { team: Team.CT });
    s.start(); s.phase = 'live';
    const p = { x: 48, y: 0, z: 15 }; // inside CT spawn, open area toward -Z
    a.move.pos = { ...p }; b.move.pos = { x: p.x, y: p.y, z: p.z - 6 };
    const shoot = (tick?: number) => { const hits = new Map<number, number>(); traceBullet(s, a, { x: p.x + 0.31, y: p.y + CHEST_Y, z: p.z }, { x: 0, y: 0, z: -1 }, WEAPONS.av47, tick, hits); return hits.get(b.id) ?? 0; };
    return { s, b, shoot };
  };

  it('a bullet past the shoulder hits a facing target and misses a sideways one', () => {
    const facing = setup(); facing.b.yaw = 0; expect(facing.shoot()).toBe(1);
    const side = setup(); side.b.yaw = Math.PI / 2; expect(side.shoot()).toBe(0);
  });

  it('lag compensation rewinds yaw as well as position', () => {
    const { s, b, shoot } = setup();
    b.yaw = 0; for (let i = 0; i < 6; i++) s.step();
    const oldTick = s.tick;
    b.yaw = Math.PI / 2; for (let i = 0; i < 6; i++) s.step();
    b.yaw = Math.PI / 2;
    expect(shoot(undefined)).toBe(0);
    expect(shoot(oldTick)).toBe(1);
  });

  it('interpolates rewound yaw the short way across ±π', () => {
    const { s, b } = setup();
    b.history.length = 0;
    b.history.push({ tick: s.tick - 2, x: 0, y: 0, z: 0, duck: 0, yaw: 3.1, alive: true });
    b.history.push({ tick: s.tick, x: 0, y: 0, z: 0, duck: 0, yaw: -3.1, alive: true });
    const mid = s.rewound(b, s.tick - 1).yaw;
    expect(Math.abs(Math.cos(mid) - Math.cos(Math.PI))).toBeLessThan(1e-3);
  });
});
