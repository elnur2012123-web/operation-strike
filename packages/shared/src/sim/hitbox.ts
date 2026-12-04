import { AABB, Vec3 } from '../math';
import { EYE_HEIGHT, EYE_HEIGHT_CROUCH, PLAYER_CROUCH_HEIGHT, PLAYER_HEIGHT } from '../constants';

export const enum HitGroup { Head = 1, Chest = 2, Stomach = 3, Legs = 4, Arms = 5 }
export const HITGROUP_MULT: Record<number, number> = { 1: 4, 2: 1, 3: 1.25, 4: 0.75, 5: 1 };

/**
 * Box rotated around +Y by `yaw` (same convention as viewDir: yaw 0 faces -Z).
 * `c` is the world-space center, `h` the half extents in the box's local frame
 * (x = shoulder width, y = height, z = chest depth).
 */
export interface OBB { c: Vec3; h: Vec3; yaw: number }

/** Player hitboxes derived from feet position, crouch amount and body yaw. */
export function hitboxes(pos: Vec3, duck: number, yaw = 0): { g: HitGroup; box: OBB }[] {
  const h = PLAYER_HEIGHT + (PLAYER_CROUCH_HEIGHT - PLAYER_HEIGHT) * duck;
  const eye = EYE_HEIGHT + (EYE_HEIGHT_CROUCH - EYE_HEIGHT) * duck;
  // Every box is centered on the player's vertical axis, so rotating about it only turns the box.
  const b = (hw: number, y0: number, y1: number, hd = hw): OBB => ({ c: { x: pos.x, y: pos.y + (y0 + y1) / 2, z: pos.z }, h: { x: hw, y: (y1 - y0) / 2, z: hd }, yaw });
  return [
    { g: HitGroup.Head, box: b(0.13, eye - 0.12, h + 0.02) },
    { g: HitGroup.Chest, box: b(0.24, h * 0.56, eye - 0.12, 0.17) },
    { g: HitGroup.Arms, box: b(0.33, h * 0.42, eye - 0.2, 0.1) },
    { g: HitGroup.Stomach, box: b(0.21, h * 0.42, h * 0.56, 0.16) },
    { g: HitGroup.Legs, box: b(0.2, 0, h * 0.42, 0.14) },
  ];
}

/**
 * Ray/OBB test: the ray is rotated into the box's local frame, then slab-tested.
 * Rotation preserves length, so the returned [tEnter, tExit] are in world units like rayAabb.
 */
export function rayObb(o: Vec3, d: Vec3, b: OBB, tMax = Infinity): [number, number] | null {
  const cs = Math.cos(b.yaw), sn = Math.sin(b.yaw);
  // inverse of rotY(yaw): x' = x cos - z sin, z' = x sin + z cos
  const ox = o.x - b.c.x, oy = o.y - b.c.y, oz = o.z - b.c.z;
  const lo = [ox * cs - oz * sn, oy, ox * sn + oz * cs];
  const ld = [d.x * cs - d.z * sn, d.y, d.x * sn + d.z * cs];
  const he = [b.h.x, b.h.y, b.h.z];
  let t0 = 0, t1 = tMax;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(ld[i]) < 1e-12) { if (lo[i] < -he[i] || lo[i] > he[i]) return null; continue; }
    const inv = 1 / ld[i];
    let tn = (-he[i] - lo[i]) * inv, tf = (he[i] - lo[i]) * inv;
    if (tn > tf) { const t = tn; tn = tf; tf = t; }
    if (tn > t0) t0 = tn;
    if (tf < t1) t1 = tf;
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

/** Coarse yaw-independent bounding box for early rejection; contains every rotated hitbox. */
export function playerBounds(pos: Vec3, duck: number): AABB {
  const h = PLAYER_HEIGHT + (PLAYER_CROUCH_HEIGHT - PLAYER_HEIGHT) * duck;
  return { min: { x: pos.x - 0.35, y: pos.y, z: pos.z - 0.35 }, max: { x: pos.x + 0.35, y: pos.y + h + 0.03, z: pos.z + 0.35 } };
}
