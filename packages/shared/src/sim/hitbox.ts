import { AABB, Vec3 } from '../math';
import { EYE_HEIGHT, EYE_HEIGHT_CROUCH, PLAYER_CROUCH_HEIGHT, PLAYER_HEIGHT } from '../constants';

export const enum HitGroup { Head = 1, Chest = 2, Stomach = 3, Legs = 4, Arms = 5 }
export const HITGROUP_MULT: Record<number, number> = { 1: 4, 2: 1, 3: 1.25, 4: 0.75, 5: 1 };

/** Player hitboxes (axis-aligned) derived from feet position and crouch amount. */
export function hitboxes(pos: Vec3, duck: number): { g: HitGroup; box: AABB }[] {
  const h = PLAYER_HEIGHT + (PLAYER_CROUCH_HEIGHT - PLAYER_HEIGHT) * duck;
  const eye = EYE_HEIGHT + (EYE_HEIGHT_CROUCH - EYE_HEIGHT) * duck;
  const b = (hw: number, y0: number, y1: number, hd = hw): AABB => ({ min: { x: pos.x - hw, y: pos.y + y0, z: pos.z - hd }, max: { x: pos.x + hw, y: pos.y + y1, z: pos.z + hd } });
  return [
    { g: HitGroup.Head, box: b(0.13, eye - 0.12, h + 0.02) },
    { g: HitGroup.Chest, box: b(0.24, h * 0.56, eye - 0.12, 0.17) },
    { g: HitGroup.Arms, box: b(0.33, h * 0.42, eye - 0.2, 0.1) },
    { g: HitGroup.Stomach, box: b(0.21, h * 0.42, h * 0.56, 0.16) },
    { g: HitGroup.Legs, box: b(0.2, 0, h * 0.42, 0.14) },
  ];
}
/** Coarse bounding box for early rejection. */
export function playerBounds(pos: Vec3, duck: number): AABB {
  const h = PLAYER_HEIGHT + (PLAYER_CROUCH_HEIGHT - PLAYER_HEIGHT) * duck;
  return { min: { x: pos.x - 0.35, y: pos.y, z: pos.z - 0.35 }, max: { x: pos.x + 0.35, y: pos.y + h + 0.03, z: pos.z + 0.35 } };
}
