/** Minimal allocation-light vector math shared by client, server and bots. Y is up, units are meters. */
export interface Vec3 { x: number; y: number; z: number }

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const vcopy = (a: Vec3): Vec3 => ({ x: a.x, y: a.y, z: a.z });
export const vset = (o: Vec3, a: Vec3): Vec3 => { o.x = a.x; o.y = a.y; o.z = a.z; return o; };
export const vadd = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const vsub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const vscale = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const vmad = (a: Vec3, b: Vec3, s: number): Vec3 => ({ x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s });
export const vdot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const vlen = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const vlen2d = (a: Vec3): number => Math.hypot(a.x, a.z);
export const vdist = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const vdist2d = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);
export const vnorm = (a: Vec3): Vec3 => { const l = vlen(a) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
export const vlerp = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t });

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const DEG = Math.PI / 180;

/** Normalizes an angle (radians) into (-PI, PI]. */
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

/**
 * View convention: yaw rotates around +Y, yaw=0 looks toward -Z (Three.js camera default).
 * Pitch positive looks up.
 */
export function viewDir(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return { x: -Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
}
export function yawPitchTo(from: Vec3, to: Vec3): { yaw: number; pitch: number } {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  return { yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

/** Deterministic PRNG (mulberry32). Used so client prediction and server agree on spread. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash32(...nums: number[]): number {
  let h = 2166136261 >>> 0;
  for (const n of nums) { h ^= n >>> 0; h = Math.imul(h, 16777619) >>> 0; h ^= h >>> 13; }
  return h >>> 0;
}
export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

export interface AABB { min: Vec3; max: Vec3 }
export const aabbContains = (b: AABB, p: Vec3) =>
  p.x >= b.min.x && p.x <= b.max.x && p.y >= b.min.y && p.y <= b.max.y && p.z >= b.min.z && p.z <= b.max.z;
export const aabbOverlap = (a: AABB, b: AABB) =>
  a.min.x < b.max.x && a.max.x > b.min.x && a.min.y < b.max.y && a.max.y > b.min.y && a.min.z < b.max.z && a.max.z > b.min.z;

/** Ray/AABB slab test. Returns [tEnter, tExit] or null. dir need not be normalized. */
export function rayAabb(o: Vec3, d: Vec3, b: AABB, tMax = Infinity): [number, number] | null {
  let t0 = 0, t1 = tMax;
  const axes: ('x' | 'y' | 'z')[] = ['x', 'y', 'z'];
  for (const ax of axes) {
    const inv = 1 / d[ax];
    let tn = (b.min[ax] - o[ax]) * inv, tf = (b.max[ax] - o[ax]) * inv;
    if (Number.isNaN(tn) || Number.isNaN(tf)) { if (o[ax] < b.min[ax] || o[ax] > b.max[ax]) return null; continue; }
    if (tn > tf) { const t = tn; tn = tf; tf = t; }
    if (tn > t0) t0 = tn;
    if (tf < t1) t1 = tf;
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

/** Length of the segment a→b that lies inside sphere (c, r). Used for smoke occlusion. */
export function segmentSphereLength(a: Vec3, b: Vec3, c: Vec3, r: number): number {
  const d = vsub(b, a); const len = vlen(d); if (len < 1e-6) return 0;
  const u = vscale(d, 1 / len); const m = vsub(a, c);
  const bq = vdot(m, u), cq = vdot(m, m) - r * r; const disc = bq * bq - cq;
  if (disc <= 0) return 0;
  const s = Math.sqrt(disc);
  const t0 = clamp(-bq - s, 0, len), t1 = clamp(-bq + s, 0, len);
  return Math.max(0, t1 - t0);
}
