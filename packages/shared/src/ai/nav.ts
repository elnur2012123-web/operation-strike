import { PLAYER_HEIGHT, STEP_HEIGHT } from '../constants';
import { Vec3, vdist } from '../math';
import { World } from '../world';

export interface NavNode { id: number; x: number; y: number; z: number; ix: number; iz: number; edges: number[]; cost: number[] }

const RES = 1;          // meters per nav cell
const CLEAR_R = 0.32;   // clearance radius used for nav sampling
const MAX_DROP = 3.2;

/**
 * Navigation graph auto-generated from collision geometry: every 1m column is probed for standable
 * surfaces (supports multiple floors); neighbours are linked when the height delta is steppable,
 * with one-way drop-down links. A* + line-of-walk string pulling produce smooth bot paths.
 */
export class NavGraph {
  nodes: NavNode[] = [];
  private columns = new Map<number, number[]>();
  readonly ox: number; readonly oz: number; readonly nx: number; readonly nz: number;

  constructor(private world: World) {
    const b = world.bounds;
    this.ox = Math.floor(b.min.x); this.oz = Math.floor(b.min.z);
    this.nx = Math.ceil((b.max.x - this.ox) / RES); this.nz = Math.ceil((b.max.z - this.oz) / RES);
    const tmp: any[] = [];
    for (let iz = 0; iz < this.nz; iz++)
      for (let ix = 0; ix < this.nx; ix++) {
        const x = this.ox + (ix + 0.5) * RES, z = this.oz + (iz + 0.5) * RES;
        const tops = new Set<number>();
        for (const br of world.query({ min: { x: x - 0.01, y: -100, z: z - 0.01 }, max: { x: x + 0.01, y: 1000, z: z + 0.01 } }, tmp)) tops.add(Math.round(br.max.y * 1000) / 1000);
        const list: number[] = [];
        for (const y of [...tops].sort((a, b) => a - b)) {
          const box = { min: { x: x - CLEAR_R, y: y + 0.02, z: z - CLEAR_R }, max: { x: x + CLEAR_R, y: y + PLAYER_HEIGHT, z: z + CLEAR_R } };
          if (y < -0.5 || !world.boxFree(box)) continue;
          // must be supported under the full clearance footprint center (avoid ledge-edge nodes)
          const node: NavNode = { id: this.nodes.length, x, y, z, ix, iz, edges: [], cost: [] };
          this.nodes.push(node); list.push(node.id);
        }
        if (list.length) this.columns.set(iz * this.nx + ix, list);
      }
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    for (const n of this.nodes)
      for (const [dx, dz] of dirs) {
        const others = this.columns.get((n.iz + dz) * this.nx + (n.ix + dx));
        if (!others || n.ix + dx < 0 || n.ix + dx >= this.nx) continue;
        for (const oid of others) {
          const o = this.nodes[oid]; const dy = o.y - n.y;
          if (dy > STEP_HEIGHT + 0.01 || dy < -MAX_DROP) continue;
          if (dx !== 0 && dz !== 0) { // no corner cutting
            if (!this.hasNear(n.ix + dx, n.iz, n.y, o.y) || !this.hasNear(n.ix, n.iz + dz, n.y, o.y)) continue;
          }
          // headroom check along the link midpoint
          const mx = (n.x + o.x) / 2, mz = (n.z + o.z) / 2, my = Math.max(n.y, o.y);
          if (!world.boxFree({ min: { x: mx - 0.25, y: my + 0.05, z: mz - 0.25 }, max: { x: mx + 0.25, y: my + PLAYER_HEIGHT - 0.05, z: mz + 0.25 } })) continue;
          n.edges.push(oid); n.cost.push(Math.hypot(dx, dz) * RES + (dy < -STEP_HEIGHT ? 1.5 : 0));
        }
      }
  }

  private hasNear(ix: number, iz: number, y1: number, y2: number): boolean {
    const l = this.columns.get(iz * this.nx + ix); if (!l) return false;
    return l.some((id) => { const y = this.nodes[id].y; return y >= Math.min(y1, y2) - STEP_HEIGHT && y <= Math.max(y1, y2) + STEP_HEIGHT; });
  }

  nodeAt(p: Vec3, maxSearch = 4): NavNode | null {
    const ix0 = Math.floor((p.x - this.ox) / RES), iz0 = Math.floor((p.z - this.oz) / RES);
    let best: NavNode | null = null, bestD = Infinity;
    for (let r = 0; r <= maxSearch; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const l = this.columns.get((iz0 + dz) * this.nx + ix0 + dx); if (!l) continue;
        for (const id of l) {
          const n = this.nodes[id]; if (n.y > p.y + 0.6) continue;
          const d = Math.hypot(n.x - p.x, n.z - p.z) + Math.abs(n.y - p.y) * 2;
          if (d < bestD) { bestD = d; best = n; }
        }
      }
      if (best) return best;
    }
    return best;
  }

  /** A* search. `noise` (0..1) adds deterministic per-node cost jitter so different bots take different lines. */
  findPath(from: Vec3, to: Vec3, noiseSeed = 0, noise = 0, avoid?: (n: NavNode) => number): Vec3[] | null {
    const s = this.nodeAt(from), g = this.nodeAt(to);
    if (!s || !g) return null;
    const N = this.nodes.length;
    const gScore = new Float64Array(N).fill(Infinity), came = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const heap = new MinHeap();
    gScore[s.id] = 0; heap.push(s.id, vdist(s, g));
    let found = false, iter = 0;
    while (heap.size && iter++ < 60000) {
      const cur = heap.pop();
      if (cur === g.id) { found = true; break; }
      if (closed[cur]) continue; closed[cur] = 1;
      const n = this.nodes[cur];
      for (let i = 0; i < n.edges.length; i++) {
        const o = n.edges[i];
        if (closed[o]) continue;
        let c = n.cost[i];
        if (noise > 0) c *= 1 + noise * (((Math.imul(o + 1, 2654435761) ^ noiseSeed) >>> 0) % 1000) / 1000;
        if (avoid) c += avoid(this.nodes[o]);
        const ng = gScore[cur] + c;
        if (ng < gScore[o]) { gScore[o] = ng; came[o] = cur; heap.push(o, ng + vdist(this.nodes[o], g)); }
      }
    }
    if (!found) return null;
    const ids: number[] = [];
    for (let c = g.id; c !== -1; c = came[c]) ids.push(c);
    ids.reverse();
    return this.smooth(ids.map((id) => this.nodes[id]));
  }

  pathLength(path: Vec3[]): number { let l = 0; for (let i = 1; i < path.length; i++) l += vdist(path[i - 1], path[i]); return l; }

  /** True if a bot can walk straight from a to b (every sample has a nav node at a continuous height). */
  walkable(a: Vec3, b: Vec3): boolean {
    const d = Math.hypot(b.x - a.x, b.z - a.z); const steps = Math.ceil(d / 0.4);
    let y = a.y;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const ix = Math.floor((x - this.ox) / RES), iz = Math.floor((z - this.oz) / RES);
      const l = this.columns.get(iz * this.nx + ix); if (!l) return false;
      let ok = false;
      for (const id of l) { const ny = this.nodes[id].y; if (ny <= y + STEP_HEIGHT && ny >= y - STEP_HEIGHT) { y = ny; ok = true; break; } }
      if (!ok) return false;
    }
    // must arrive at the destination's floor (prevents shortcuts underneath upper floors)
    return Math.abs(y - b.y) <= STEP_HEIGHT;
  }

  private smooth(nodes: NavNode[]): Vec3[] {
    if (nodes.length <= 2) return nodes.map((n) => ({ x: n.x, y: n.y, z: n.z }));
    const out: Vec3[] = [{ x: nodes[0].x, y: nodes[0].y, z: nodes[0].z }];
    let i = 0;
    while (i < nodes.length - 1) {
      let j = Math.min(nodes.length - 1, i + 24);
      while (j > i + 1 && !this.walkable(nodes[i], nodes[j])) j--;
      out.push({ x: nodes[j].x, y: nodes[j].y, z: nodes[j].z });
      i = j;
    }
    return out;
  }

  /** Connected component labelling (used by tests and spawn validation). */
  reachable(from: Vec3): Uint8Array {
    const s = this.nodeAt(from); const seen = new Uint8Array(this.nodes.length);
    if (!s) return seen;
    const stack = [s.id]; seen[s.id] = 1;
    while (stack.length) { const n = this.nodes[stack.pop()!]; for (const e of n.edges) if (!seen[e]) { seen[e] = 1; stack.push(e); } }
    return seen;
  }

  randomNodeIn(min: Vec3, max: Vec3, rnd: () => number): NavNode | null {
    const cands = this.nodes.filter((n) => n.x >= min.x && n.x <= max.x && n.z >= min.z && n.z <= max.z && n.y >= min.y && n.y <= max.y);
    return cands.length ? cands[Math.floor(rnd() * cands.length)] : null;
  }
}

class MinHeap {
  private ids: number[] = []; private pr: number[] = [];
  get size() { return this.ids.length; }
  push(id: number, p: number) {
    const ids = this.ids, pr = this.pr; let i = ids.length; ids.push(id); pr.push(p);
    while (i > 0) { const par = (i - 1) >> 1; if (pr[par] <= p) break; ids[i] = ids[par]; pr[i] = pr[par]; i = par; }
    ids[i] = id; pr[i] = p;
  }
  pop(): number {
    const ids = this.ids, pr = this.pr; const top = ids[0]; const lid = ids.pop()!, lp = pr.pop()!;
    if (ids.length) {
      let i = 0; const n = ids.length;
      while (true) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && pr[c + 1] < pr[c]) c++; if (pr[c] >= lp) break; ids[i] = ids[c]; pr[i] = pr[c]; i = c; }
      ids[i] = lid; pr[i] = lp;
    }
    return top;
  }
}
