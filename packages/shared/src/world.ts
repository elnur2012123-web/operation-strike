import { AABB, Vec3, rayAabb } from './math';
import type { ElevatorDef } from './maps/builder';
import { elevatorY } from './maps/builder';

/** Surface materials drive footstep audio, bullet penetration and rendering. */
export type MaterialId =
  | 'sand' | 'sandstone' | 'plaster' | 'plaster_blue' | 'plaster_ochre' | 'plaster_white' | 'concrete' | 'concrete_dark'
  | 'metal' | 'metal_rust' | 'metal_grate' | 'wood' | 'crate' | 'brick' | 'cobble' | 'tile_roof' | 'asphalt'
  | 'grass' | 'tile_floor' | 'glass' | 'hazard' | 'stone' | 'dirt' | 'scaffold';

export const MATERIAL_INFO: Record<MaterialId, { penetration: number; step: 'sand' | 'stone' | 'metal' | 'wood' | 'grass' | 'tile' }> = {
  sand: { penetration: 0.3, step: 'sand' }, sandstone: { penetration: 0.45, step: 'stone' }, plaster: { penetration: 0.8, step: 'stone' },
  plaster_blue: { penetration: 0.8, step: 'stone' }, plaster_ochre: { penetration: 0.8, step: 'stone' }, plaster_white: { penetration: 0.8, step: 'stone' },
  concrete: { penetration: 0.35, step: 'stone' }, concrete_dark: { penetration: 0.35, step: 'stone' }, metal: { penetration: 0.55, step: 'metal' },
  metal_rust: { penetration: 0.6, step: 'metal' }, metal_grate: { penetration: 1, step: 'metal' }, wood: { penetration: 0.9, step: 'wood' },
  crate: { penetration: 0.9, step: 'wood' }, brick: { penetration: 0.4, step: 'stone' }, cobble: { penetration: 0.3, step: 'stone' },
  tile_roof: { penetration: 0.7, step: 'tile' }, asphalt: { penetration: 0.3, step: 'stone' }, grass: { penetration: 0.3, step: 'grass' },
  tile_floor: { penetration: 0.5, step: 'tile' }, glass: { penetration: 1, step: 'tile' }, hazard: { penetration: 0.55, step: 'metal' },
  stone: { penetration: 0.3, step: 'stone' }, dirt: { penetration: 0.3, step: 'sand' }, scaffold: { penetration: 1, step: 'metal' },
};

export interface Brush extends AABB { id: number; mat: MaterialId; /** visual-only brushes do not collide */ noCollide?: boolean; tag?: string }

export interface RayHit { t: number; tExit: number; brush: Brush; normal: Vec3; point: Vec3 }

const CELL = 4;

/** Static collision world: AABB brushes in a uniform XZ spatial hash. */
export class World {
  readonly brushes: Brush[];
  /** Moving platforms (elevators). Updated by setTime; checked in every query in addition to the static grid. */
  dynamic: (Brush & { elev: ElevatorDef })[] = [];
  private grid = new Map<number, Brush[]>();
  readonly bounds: AABB;
  private stamp = 0;
  private marks: Uint32Array;

  constructor(brushes: Brush[]) {
    this.brushes = brushes.filter((b) => !b.noCollide);
    this.marks = new Uint32Array(brushes.length + 1);
    const min = { x: Infinity, y: Infinity, z: Infinity }, max = { x: -Infinity, y: -Infinity, z: -Infinity };
    this.brushes.forEach((b, i) => {
      b.id = i;
      for (const ax of ['x', 'y', 'z'] as const) { min[ax] = Math.min(min[ax], b.min[ax]); max[ax] = Math.max(max[ax], b.max[ax]); }
      for (let cx = Math.floor(b.min.x / CELL); cx <= Math.floor(b.max.x / CELL); cx++)
        for (let cz = Math.floor(b.min.z / CELL); cz <= Math.floor(b.max.z / CELL); cz++) {
          const k = key(cx, cz); let arr = this.grid.get(k); if (!arr) this.grid.set(k, (arr = [])); arr.push(b);
        }
    });
    this.bounds = { min, max };
  }

  addElevators(defs: ElevatorDef[]) {
    for (const e of defs) this.dynamic.push({ id: 100000 + e.id, mat: 'metal_grate', elev: e, min: { x: e.x0, y: e.stops[0] - 0.25, z: e.z0 }, max: { x: e.x1, y: e.stops[0], z: e.z1 } });
  }
  setTime(t: number) { for (const d of this.dynamic) { const y = elevatorY(d.elev, t); d.min.y = y - 0.25; d.max.y = y; } }

  /** All brushes whose XZ footprint overlaps the box (deduplicated). */
  query(box: AABB, out: Brush[] = []): Brush[] {
    out.length = 0; const s = ++this.stamp;
    for (const b of this.dynamic) if (b.min.x < box.max.x && b.max.x > box.min.x && b.min.y < box.max.y && b.max.y > box.min.y && b.min.z < box.max.z && b.max.z > box.min.z) out.push(b);
    for (let cx = Math.floor(box.min.x / CELL); cx <= Math.floor(box.max.x / CELL); cx++)
      for (let cz = Math.floor(box.min.z / CELL); cz <= Math.floor(box.max.z / CELL); cz++) {
        const arr = this.grid.get(key(cx, cz)); if (!arr) continue;
        for (const b of arr) {
          if (this.marks[b.id] === s) continue; this.marks[b.id] = s;
          if (b.min.x < box.max.x && b.max.x > box.min.x && b.min.y < box.max.y && b.max.y > box.min.y && b.min.z < box.max.z && b.max.z > box.min.z) out.push(b);
        }
      }
    return out;
  }

  boxFree(box: AABB): boolean { return this.query(box, scratch).length === 0; }

  /** Nearest solid hit along a ray, or null. */
  raycast(o: Vec3, d: Vec3, maxDist: number): RayHit | null {
    let best: RayHit | null = null;
    for (const b of this.dynamic) { const r = rayAabb(o, d, b, maxDist); if (r && r[0] >= 0 && (!best || r[0] < best.t)) best = { t: r[0], tExit: r[1], brush: b, normal: { x: 0, y: 0, z: 0 }, point: { x: 0, y: 0, z: 0 } }; }
    this.traverse(o, d, maxDist, (b) => {
      const r = rayAabb(o, d, b, best ? best.t : maxDist);
      if (r && r[0] >= 0 && (!best || r[0] < best.t)) best = { t: r[0], tExit: r[1], brush: b, normal: { x: 0, y: 0, z: 0 }, point: { x: 0, y: 0, z: 0 } };
    });
    if (best) finishHit(best, o, d);
    return best;
  }

  /** Every brush crossed by the ray, sorted by entry distance (used for wall penetration). */
  raycastAll(o: Vec3, d: Vec3, maxDist: number): RayHit[] {
    const hits: RayHit[] = [];
    for (const b of this.dynamic) { const r = rayAabb(o, d, b, maxDist); if (r && r[1] > 0) hits.push({ t: Math.max(0, r[0]), tExit: r[1], brush: b, normal: { x: 0, y: 0, z: 0 }, point: { x: 0, y: 0, z: 0 } }); }
    this.traverse(o, d, maxDist, (b) => {
      const r = rayAabb(o, d, b, maxDist);
      if (r && r[1] > 0) hits.push({ t: Math.max(0, r[0]), tExit: r[1], brush: b, normal: { x: 0, y: 0, z: 0 }, point: { x: 0, y: 0, z: 0 } });
    });
    hits.sort((a, b) => a.t - b.t);
    for (const h of hits) finishHit(h, o, d);
    return hits;
  }

  lineOfSight(a: Vec3, b: Vec3): boolean {
    const d = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }; const len = Math.hypot(d.x, d.y, d.z);
    if (len < 1e-4) return true;
    d.x /= len; d.y /= len; d.z /= len;
    return this.raycast(a, d, len - 0.01) === null;
  }

  /** Highest walkable surface under (x,z) at or below y. */
  groundHeight(x: number, z: number, y: number, radius = 0.05): number {
    let best = -Infinity;
    for (const b of this.dynamic) if (x >= b.min.x - radius && x <= b.max.x + radius && z >= b.min.z - radius && z <= b.max.z + radius && b.max.y <= y + 0.01 && b.max.y > best) best = b.max.y;
    for (const b of this.query({ min: { x: x - radius, y: -1000, z: z - radius }, max: { x: x + radius, y: y + 0.01, z: z + radius } }, scratch2))
      if (b.max.y <= y + 0.01 && b.max.y > best) best = b.max.y;
    return best;
  }

  /** 2D DDA over hash cells, visiting candidate brushes once (callback may see duplicates filtered by stamp). */
  private traverse(o: Vec3, d: Vec3, maxDist: number, fn: (b: Brush) => void) {
    const s = ++this.stamp;
    const visit = (cx: number, cz: number) => {
      const arr = this.grid.get(key(cx, cz)); if (!arr) return;
      for (const b of arr) { if (this.marks[b.id] === s) continue; this.marks[b.id] = s; fn(b); }
    };
    let cx = Math.floor(o.x / CELL), cz = Math.floor(o.z / CELL);
    const ex = Math.floor((o.x + d.x * maxDist) / CELL), ez = Math.floor((o.z + d.z * maxDist) / CELL);
    const stepX = d.x > 0 ? 1 : -1, stepZ = d.z > 0 ? 1 : -1;
    const dl = Math.hypot(d.x, d.z);
    if (dl < 1e-9) { visit(cx, cz); return; }
    const tDX = Math.abs(CELL / d.x), tDZ = Math.abs(CELL / d.z);
    let tMX = d.x !== 0 ? ((d.x > 0 ? (cx + 1) * CELL - o.x : o.x - cx * CELL) / Math.abs(d.x)) : Infinity;
    let tMZ = d.z !== 0 ? ((d.z > 0 ? (cz + 1) * CELL - o.z : o.z - cz * CELL) / Math.abs(d.z)) : Infinity;
    for (let i = 0; i < 512; i++) {
      visit(cx, cz);
      if (cx === ex && cz === ez) break;
      if (tMX < tMZ) { if (tMX > maxDist) break; tMX += tDX; cx += stepX; } else { if (tMZ > maxDist) break; tMZ += tDZ; cz += stepZ; }
    }
  }
}

const scratch: Brush[] = []; const scratch2: Brush[] = [];
const key = (cx: number, cz: number) => ((cx + 4096) << 13) | (cz + 4096);

function finishHit(h: RayHit, o: Vec3, d: Vec3) {
  h.point = { x: o.x + d.x * h.t, y: o.y + d.y * h.t, z: o.z + d.z * h.t };
  const b = h.brush, p = h.point, eps = 1e-3;
  if (Math.abs(p.x - b.min.x) < eps) h.normal = { x: -1, y: 0, z: 0 };
  else if (Math.abs(p.x - b.max.x) < eps) h.normal = { x: 1, y: 0, z: 0 };
  else if (Math.abs(p.y - b.min.y) < eps) h.normal = { x: 0, y: -1, z: 0 };
  else if (Math.abs(p.y - b.max.y) < eps) h.normal = { x: 0, y: 1, z: 0 };
  else if (Math.abs(p.z - b.min.z) < eps) h.normal = { x: 0, y: 0, z: -1 };
  else h.normal = { x: 0, y: 0, z: 1 };
}
