import { PLAYER_HEIGHT, PLAYER_RADIUS, STEP_HEIGHT } from '../constants';
import { Vec3, vdist } from '../math';
import { World } from '../world';
import { ElevatorDef, elevatorCycle, elevatorTrip } from '../maps/builder';

export interface NavNode { id: number; x: number; y: number; z: number; ix: number; iz: number; edges: number[]; cost: number[]; elev?: number; stop?: number }
/** A path waypoint. `elev`/`stop` mark a point at the center of an elevator platform at that stop. */
export type NavPoint = Vec3 & { elev?: number; stop?: number };

const RES = 1;          // meters per nav cell
const CLEAR_R = 0.32;   // clearance radius used for nav sampling
const MAX_DROP = 3.2;
/** Speed (m/s) used to turn elevator wait/ride time into path cost. */
const ELEV_COST_SPEED = 5.5;
/** Extra cost (m) of a ride: bots only take the lift when it is clearly faster, since it splits them from the team. */
const ELEV_PENALTY = 25;

/**
 * Navigation graph auto-generated from collision geometry: every 1m column is probed for standable
 * surfaces (supports multiple floors); neighbours are linked when the height delta is steppable,
 * with one-way drop-down links. A* + line-of-walk string pulling produce smooth bot paths.
 */
export class NavGraph {
  nodes: NavNode[] = [];
  private columns = new Map<number, number[]>();
  readonly ox: number; readonly oz: number; readonly nx: number; readonly nz: number;

  /** Shaft nodes per elevator, indexed by stop. */
  elevNodes: number[][] = [];

  constructor(private world: World, readonly elevators: ElevatorDef[] = []) {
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
    for (const e of elevators) this.linkElevator(e);
  }

  /**
   * Elevators: one virtual node per stop at the shaft center (shafts have no static floor, so they have no
   * sampled nodes). Each stop node links to the landing nodes in front of the shaft door at that floor, and
   * every pair of stops is linked with a cost equal to the expected wait plus ride time, in walking meters.
   */
  private linkElevator(e: ElevatorDef) {
    const cx = (e.x0 + e.x1) / 2, cz = (e.z0 + e.z1) / 2, cyc = elevatorCycle(e);
    const ids = e.stops.map((y, k) => {
      const node: NavNode = { id: this.nodes.length, x: cx, y, z: cz, ix: Math.floor((cx - this.ox) / RES), iz: Math.floor((cz - this.oz) / RES), edges: [], cost: [], elev: e.id, stop: k };
      this.nodes.push(node); return node.id;
    });
    this.elevNodes[e.id] = ids;
    const link = (a: NavNode, b: NavNode, c: number) => { a.edges.push(b.id); a.cost.push(c); };
    e.stops.forEach((y, k) => {
      const en = this.nodes[ids[k]];
      for (const n of this.nodes) {
        if (n.elev !== undefined || Math.abs(n.y - y) > 0.3) continue;
        const ddx = Math.max(e.x0 - n.x, 0, n.x - e.x1), ddz = Math.max(e.z0 - n.z, 0, n.z - e.z1);
        if (ddx + ddz === 0 || Math.hypot(ddx, ddz) > 1.3) continue;
        // the step from the landing onto the platform edge must be clear (rules out nodes behind shaft walls)
        const px = Math.min(Math.max(n.x, e.x0 + 0.3), e.x1 - 0.3), pz = Math.min(Math.max(n.z, e.z0 + 0.3), e.z1 - 0.3);
        const mx = (n.x + px) / 2, mz = (n.z + pz) / 2;
        if (!this.world.boxFree({ min: { x: mx - 0.25, y: y + 0.05, z: mz - 0.25 }, max: { x: mx + 0.25, y: y + PLAYER_HEIGHT - 0.05, z: mz + 0.25 } })) continue;
        const d = Math.hypot(n.x - cx, n.z - cz);
        link(n, en, d); link(en, n, d);
      }
      e.stops.forEach((_, j) => {
        if (j === k) return;
        const legs = Math.abs(j - k), ride = legs * e.travel + (legs - 1) * e.wait;
        link(en, this.nodes[ids[j]], (cyc / 2 + ride) * ELEV_COST_SPEED + ELEV_PENALTY);
      });
    });
  }

  /** The elevator whose shaft footprint contains p, if any. */
  elevatorAt(p: Vec3, margin = 0): ElevatorDef | null {
    for (const e of this.elevators) if (p.x >= e.x0 - margin && p.x <= e.x1 + margin && p.z >= e.z0 - margin && p.z <= e.z1 + margin) return e;
    return null;
  }

  private hasNear(ix: number, iz: number, y1: number, y2: number): boolean {
    const l = this.columns.get(iz * this.nx + ix); if (!l) return false;
    return l.some((id) => { const y = this.nodes[id].y; return y >= Math.min(y1, y2) - STEP_HEIGHT && y <= Math.max(y1, y2) + STEP_HEIGHT; });
  }

  nodeAt(p: Vec3, maxSearch = 4): NavNode | null {
    const el = this.elevatorAt(p);
    if (el && this.elevNodes[el.id]) {
      let best = this.elevNodes[el.id][0];
      for (const id of this.elevNodes[el.id]) if (Math.abs(this.nodes[id].y - p.y) < Math.abs(this.nodes[best].y - p.y)) best = id;
      return this.nodes[best];
    }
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

  /**
   * A* search. `noise` (0..1) adds deterministic per-node cost jitter so different bots take different lines.
   * With `time` (match seconds), elevator rides are costed from the actual schedule: the planner estimates
   * when the bot reaches the door and how long it will wait and ride from then, instead of an average.
   */
  findPath(from: Vec3, to: Vec3, noiseSeed = 0, noise = 0, avoid?: (n: NavNode) => number, time?: number): NavPoint[] | null {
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
        if (time !== undefined && n.elev !== undefined && this.nodes[o].elev === n.elev)
          c = elevatorTrip(this.elevators[n.elev], time + gScore[cur] / ELEV_COST_SPEED, n.stop!, this.nodes[o].stop!) * ELEV_COST_SPEED + ELEV_PENALTY;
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
  walkable(a: Vec3, b: Vec3, clearance = false): boolean {
    const d = Math.hypot(b.x - a.x, b.z - a.z); const steps = Math.ceil(d / 0.4);
    let y = a.y;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
      const ix = Math.floor((x - this.ox) / RES), iz = Math.floor((z - this.oz) / RES);
      const l = this.columns.get(iz * this.nx + ix); if (!l) return false;
      let ok = false;
      for (const id of l) { const ny = this.nodes[id].y; if (ny <= y + STEP_HEIGHT && ny >= y - STEP_HEIGHT) { y = ny; ok = true; break; } }
      if (!ok) return false;
      // optional full player-width clearance, so smoothed lines don't clip wall corners (nodes only sample 0.32 m)
      const r = PLAYER_RADIUS + 0.02;
      if (clearance && !this.world.boxFree({ min: { x: x - r, y: y + STEP_HEIGHT + 0.02, z: z - r }, max: { x: x + r, y: y + PLAYER_HEIGHT - 0.1, z: z + r } })) return false;
    }
    // must arrive at the destination's floor (prevents shortcuts underneath upper floors)
    return Math.abs(y - b.y) <= STEP_HEIGHT;
  }

  private smooth(nodes: NavNode[]): NavPoint[] {
    const pt = (n: NavNode): NavPoint => (n.elev !== undefined ? { x: n.x, y: n.y, z: n.z, elev: n.elev, stop: n.stop } : { x: n.x, y: n.y, z: n.z });
    if (nodes.length <= 2) return nodes.map(pt);
    const out: NavPoint[] = [pt(nodes[0])];
    // lift paths are timed against the schedule, so they must not snag on corners on the way to the door
    const lift = nodes.some((n) => n.elev !== undefined);
    let i = 0;
    while (i < nodes.length - 1) {
      let j = Math.min(nodes.length - 1, i + 24);
      // never smooth across an elevator: its nodes (and the landings next to them) stay as waypoints
      for (let k = i + 1; k < j; k++) if (nodes[k].elev !== undefined) { j = k; break; }
      while (j > i + 1 && (nodes[i].elev !== undefined || !this.walkable(nodes[i], nodes[j], lift))) j--;
      out.push(pt(nodes[j]));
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
