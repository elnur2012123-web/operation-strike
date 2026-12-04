import { AABB, Vec3 } from '../math';
import { Brush, MaterialId } from '../world';

/** Decorative, non-colliding visual elements interpreted by the client renderer. */
export type Decor =
  | { kind: 'lamp'; pos: Vec3; color?: number; intensity?: number; range?: number }
  | { kind: 'awning'; min: Vec3; max: Vec3; color: number }
  | { kind: 'pipe'; from: Vec3; to: Vec3; r: number; color?: number }
  | { kind: 'label'; text: string; pos: Vec3; normal: 'x' | '-x' | 'z' | '-z' | 'y'; size: number; color?: number }
  | { kind: 'tree'; pos: Vec3; h: number; type: 'palm' | 'cypress' | 'olive' }
  | { kind: 'cable'; from: Vec3; to: Vec3 }
  | { kind: 'window'; pos: Vec3; normal: 'x' | '-x' | 'z' | '-z'; w: number; h: number; lit?: boolean }
  | { kind: 'skyline'; pos: Vec3; w: number; d: number; h: number; color: number; lit?: boolean }
  | { kind: 'crane'; pos: Vec3; h: number; yaw: number }
  | { kind: 'cooling_tower'; pos: Vec3; r: number; h: number }
  | { kind: 'banner'; pos: Vec3; normal: 'x' | '-x' | 'z' | '-z'; w: number; h: number; color: number };

export interface MapTheme {
  sky: number; skyHorizon: number; fog: number; fogNear: number; fogFar: number;
  sunDir: Vec3; sunColor: number; sunIntensity: number; hemiSky: number; hemiGround: number; hemiIntensity: number;
  ambientSound: 'desert' | 'city' | 'industrial' | 'highrise' | 'village';
}
export interface Callout { name: string; rect: AABB }
export interface Layer { base: number; wallH: number; grid: string[][] }

/** Moving platform cycling between floor heights. Position is a pure function of match time (deterministic). */
export interface ElevatorDef { id: number; x0: number; z0: number; x1: number; z1: number; stops: number[]; travel: number; wait: number }
export function elevatorY(e: ElevatorDef, t: number): number {
  const n = e.stops.length; const legs = (n - 1) * 2; const leg = e.travel + e.wait; const cyc = legs * leg;
  let tt = ((t % cyc) + cyc) % cyc; const i = Math.floor(tt / leg); tt -= i * leg;
  const seq = (k: number) => (k < n ? k : 2 * (n - 1) - k);
  const a = e.stops[seq(i)], b = e.stops[seq((i + 1) % legs)];
  if (tt < e.wait) return a;
  const f = (tt - e.wait) / e.travel; const sm = f * f * (3 - 2 * f);
  return a + (b - a) * sm;
}

/**
 * Seconds from time t until a passenger who boards at stop `from` (only while the platform is parked there
 * with at least `board` seconds left) is parked at stop `to`. Exact for the deterministic schedule.
 */
export function elevatorTrip(e: ElevatorDef, t: number, from: number, to: number, board = 1.0): number {
  const cyc = elevatorCycle(e), dt = 0.1;
  let tt = t;
  for (; tt < t + cyc; tt += dt) { const s = elevatorState(e, tt); if (s.stop === from && s.waitLeft > board) break; }
  tt += 0.6; // step on
  for (const end = tt + cyc; tt < end; tt += dt) { const s = elevatorState(e, tt); if (s.stop === to) break; }
  return tt - t;
}

/** Full cycle length of an elevator in seconds. */
export function elevatorCycle(e: ElevatorDef): number { return (e.stops.length - 1) * 2 * (e.travel + e.wait); }

/**
 * Elevator state at time t: platform height, the stop index it is parked at (-1 while moving) and how
 * many seconds it stays parked there. Used by bots to decide when to board and when to step off.
 */
export function elevatorState(e: ElevatorDef, t: number): { y: number; stop: number; waitLeft: number } {
  const n = e.stops.length; const legs = (n - 1) * 2; const leg = e.travel + e.wait; const cyc = legs * leg;
  let tt = ((t % cyc) + cyc) % cyc; const i = Math.floor(tt / leg); tt -= i * leg;
  const stop = i < n ? i : 2 * (n - 1) - i;
  if (tt < e.wait) return { y: e.stops[stop], stop, waitLeft: e.wait - tt };
  return { y: elevatorY(e, t), stop: -1, waitLeft: 0 };
}

export interface MapDef {
  id: string; name: string; description: string; theme: MapTheme;
  cell: number; cols: number; rows: number; layers: Layer[]; palette: Record<string, MaterialId>;
  brushes: Brush[]; decor: Decor[];
  spawns: { T: Vec3[]; CT: Vec3[] };
  bombsites: { A: AABB; B: AABB };
  buyZones: { T: AABB; CT: AABB };
  callouts: Callout[];
  dmSpawns: Vec3[];
  elevators: ElevatorDef[];
  /** Camera path for menu background flythrough */
  showcase: { pos: Vec3; look: Vec3 }[];
}

export const STEP = 0.44; // digit height unit (below max step height so digit ramps are walkable)

const NOMERGE = new Set(['c', 'C', 'o', 'p']);

/** Paint-style map authoring DSL. Grid cells are `cell` meters. Column = +X, row = +Z. */
export class MapBuilder {
  layers: Layer[] = [];
  brushes: Brush[] = [];
  decor: Decor[] = [];
  callouts: Callout[] = [];
  sites: Partial<Record<'A' | 'B', AABB>> = {};
  spawnRects: Partial<Record<'T' | 'CT', [number, number, number, number, number]>> = {};
  palette: Record<string, MaterialId>;
  showcase: { pos: Vec3; look: Vec3 }[] = [];
  elevators: ElevatorDef[] = [];
  roofMat: MaterialId | null = null;

  constructor(public id: string, public name: string, public description: string, public cols: number, public rows: number,
    public theme: MapTheme, palette: Partial<Record<string, MaterialId>>, public cell = 2, wallH = 7) {
    this.palette = { H: 'sandstone', '#': 'sandstone', M: 'plaster', N: 'plaster_white', O: 'concrete', '=': 'sandstone', '.': 'sand', ',': 'stone', ';': 'cobble', '^': 'stone', w: 'sandstone', c: 'crate', C: 'crate', o: 'metal_rust', p: 'stone', g: 'metal_grate', ceil: 'sandstone', lintel: 'wood', ...palette } as Record<string, MaterialId>;
    this.addLayer(0, wallH, '#');
  }

  addLayer(base: number, wallH: number, fill = ' '): number {
    this.layers.push({ base, wallH, grid: Array.from({ length: this.rows }, () => Array.from({ length: this.cols }, () => fill)) });
    return this.layers.length - 1;
  }

  /** Paints an inclusive rectangle of cells. */
  rect(c0: number, r0: number, c1: number, r1: number, ch: string, layer = 0): this {
    const g = this.layers[layer].grid;
    for (let r = Math.max(0, Math.min(r0, r1)); r <= Math.min(this.rows - 1, Math.max(r0, r1)); r++)
      for (let c = Math.max(0, Math.min(c0, c1)); c <= Math.min(this.cols - 1, Math.max(c0, c1)); c++) g[r][c] = ch;
    return this;
  }
  cellAt(c: number, r: number, ch: string, layer = 0): this { return this.rect(c, r, c, r, ch, layer); }
  /** Staircase of digit cells rising along a direction. */
  stairs(c0: number, r0: number, c1: number, r1: number, dir: 'N' | 'S' | 'E' | 'W', from: number, layer = 0): this {
    const horiz = dir === 'E' || dir === 'W';
    const n = horiz ? Math.abs(c1 - c0) + 1 : Math.abs(r1 - r0) + 1;
    for (let i = 0; i < n; i++) {
      const h = String(Math.min(9, from + i));
      if (dir === 'E') this.rect(c0 + i, r0, c0 + i, r1, h, layer);
      if (dir === 'W') this.rect(c1 - i, r0, c1 - i, r1, h, layer);
      if (dir === 'S') this.rect(c0, r0 + i, c1, r0 + i, h, layer);
      if (dir === 'N') this.rect(c0, r1 - i, c1, r1 - i, h, layer);
    }
    return this;
  }
  border(ch = 'H'): this { this.rect(0, 0, this.cols - 1, 0, ch).rect(0, this.rows - 1, this.cols - 1, this.rows - 1, ch).rect(0, 0, 0, this.rows - 1, ch).rect(this.cols - 1, 0, this.cols - 1, this.rows - 1, ch); return this; }

  cellRect(c0: number, r0: number, c1: number, r1: number, y0: number, y1: number): AABB {
    const s = this.cell;
    return { min: { x: Math.min(c0, c1) * s, y: y0, z: Math.min(r0, r1) * s }, max: { x: (Math.max(c0, c1) + 1) * s, y: y1, z: (Math.max(r0, r1) + 1) * s } };
  }
  site(id: 'A' | 'B', c0: number, r0: number, c1: number, r1: number, y = 0): this { this.sites[id] = this.cellRect(c0, r0, c1, r1, y - 0.5, y + 3); this.callout(`Bombsite ${id}`, c0, r0, c1, r1, y); return this; }
  spawn(team: 'T' | 'CT', c0: number, r0: number, c1: number, r1: number, y = 0): this { this.spawnRects[team] = [c0, r0, c1, r1, y]; return this; }
  callout(name: string, c0: number, r0: number, c1: number, r1: number, y = 0): this { this.callouts.push({ name, rect: this.cellRect(c0, r0, c1, r1, y - 1, y + 4) }); return this; }
  /** Raw brush in meters (detail geometry). */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, mat: MaterialId, opts: { noCollide?: boolean; tag?: string } = {}): this {
    this.brushes.push({ id: 0, mat, min: { x: Math.min(x0, x1), y: Math.min(y0, y1), z: Math.min(z0, z1) }, max: { x: Math.max(x0, x1), y: Math.max(y0, y1), z: Math.max(z0, z1) }, ...opts });
    return this;
  }
  /** Box placed on a grid cell (center), meters size. */
  prop(c: number, r: number, w: number, h: number, d: number, y: number, mat: MaterialId, ox = 0, oz = 0): this {
    const cx = (c + 0.5) * this.cell + ox, cz = (r + 0.5) * this.cell + oz;
    return this.box(cx - w / 2, y, cz - d / 2, cx + w / 2, y + h, cz + d / 2, mat);
  }
  deco(d: Decor): this { this.decor.push(d); return this; }
  /** Fills cells of `to` above walls of `from` so building roofs are not walkable. */
  capWalls(from: number, to: number): this {
    const a = this.layers[from].grid, b = this.layers[to].grid;
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) if ('#MNH'.includes(a[r][c]) && b[r][c] === ' ') b[r][c] = '#';
    return this;
  }
  /** Elevator shaft (grid cells), stops in meters. */
  elevator(c0: number, r0: number, c1: number, r1: number, stops: number[], travel = 3, wait = 3): this {
    const s = this.cell; this.elevators.push({ id: this.elevators.length, x0: c0 * s + 0.05, z0: r0 * s + 0.05, x1: (c1 + 1) * s - 0.05, z1: (r1 + 1) * s - 0.05, stops, travel, wait }); return this;
  }
  roofs(mat: MaterialId): this { this.roofMat = mat; return this; }
  cam(pos: Vec3, look: Vec3): this { this.showcase.push({ pos, look }); return this; }
  /** Center of a cell in meters. */
  at(c: number, r: number, y = 0): Vec3 { return { x: (c + 0.5) * this.cell, y, z: (r + 0.5) * this.cell }; }

  build(): MapDef {
    const brushes: Brush[] = [];
    const s = this.cell, P = this.palette;
    const W = this.cols * s, D = this.rows * s;
    // bedrock under everything
    brushes.push({ id: 0, mat: P['.'], min: { x: -4, y: -3, z: -4 }, max: { x: W + 4, y: -0.6, z: D + 4 } });

    this.layers.forEach((layer, li) => {
      const g = layer.grid, base = layer.base, floorBottom = li === 0 ? -1 : base - 0.35;
      const seen = layer.grid.map((row) => row.map(() => false));
      const add = (c0: number, r0: number, c1: number, r1: number, y0: number, y1: number, mat: MaterialId, inset = 0) => {
        if (y1 - y0 <= 0) return;
        brushes.push({ id: 0, mat, min: { x: c0 * s + inset, y: y0, z: r0 * s + inset }, max: { x: (c1 + 1) * s - inset, y: y1, z: (r1 + 1) * s - inset } });
      };
      for (let r = 0; r < this.rows; r++)
        for (let c = 0; c < this.cols; c++) {
          if (seen[r][c]) continue;
          const ch = g[r][c];
          if (ch === ' ') { seen[r][c] = true; continue; }
          // greedy rectangle
          let c1 = c, r1 = r;
          if (!NOMERGE.has(ch)) {
            while (c1 + 1 < this.cols && !seen[r][c1 + 1] && g[r][c1 + 1] === ch) c1++;
            outer: while (r1 + 1 < this.rows) {
              for (let cc = c; cc <= c1; cc++) if (seen[r1 + 1][cc] || g[r1 + 1][cc] !== ch) break outer;
              r1++;
            }
          }
          for (let rr = r; rr <= r1; rr++) for (let cc = c; cc <= c1; cc++) seen[rr][cc] = true;
          const floorMat = (k: string) => P[k] ?? P['.'];
          const top = base + layer.wallH;
          switch (ch) {
            case 'H': add(c, r, c1, r1, floorBottom, base + layer.wallH * 1.7, P.H); break;
            case '#': case 'M': case 'N': add(c, r, c1, r1, floorBottom, top, P[ch]); if (this.roofMat && li === this.layers.length - 1 && (c1 - c + 1) * (r1 - r + 1) >= 2) add(c, r, c1, r1, top, top + 0.3, this.roofMat, -0.15); break;
            case 'O': add(c, r, c1, r1, floorBottom, base + 4.2, P.O); break;
            case '=': add(c, r, c1, r1, floorBottom, base + 3.2, P['=']); if (this.roofMat) add(c, r, c1, r1, base + 3.2, base + 3.5, this.roofMat, -0.15); break;
            case '.': case ',': case ';': add(c, r, c1, r1, floorBottom, base, floorMat(ch)); break;
            case 'g': add(c, r, c1, r1, base - 0.12, base, P.g); break;
            case '_': add(c, r, c1, r1, floorBottom, base, floorMat('.')); add(c, r, c1, r1, base + 3.2, top, P.ceil); break;
            case 'D': add(c, r, c1, r1, floorBottom, base, floorMat('.')); add(c, r, c1, r1, base + 2.7, top, P.lintel); break;
            case 'w': add(c, r, c1, r1, floorBottom, base, floorMat('.')); add(c, r, c1, r1, base, base + 1.05, P.w, 0.35); break;
            case 'c': add(c, r, c1, r1, floorBottom, base, floorMat('.')); add(c, r, c1, r1, base, base + 1.0, P.c, 0.2); break;
            case 'C': add(c, r, c1, r1, floorBottom, base, floorMat('.')); add(c, r, c1, r1, base, base + 1.0, P.c, 0.1); add(c, r, c1, r1, base + 1.0, base + 2.05, P.c, 0.3); break;
            case 'o': add(c, r, c1, r1, floorBottom, base, floorMat('.')); add(c, r, c1, r1, base, base + 1.15, P.o, 0.62); break;
            case 'p': add(c, r, c1, r1, floorBottom, base, floorMat('.')); add(c, r, c1, r1, base, top, P.p, 0.6); break;
            default:
              if (ch >= '1' && ch <= '9') add(c, r, c1, r1, floorBottom, base + (+ch) * STEP, P['^']);
              else add(c, r, c1, r1, floorBottom, base, floorMat('.'));
          }
        }
    });
    brushes.push(...this.brushes);
    brushes.forEach((b, i) => (b.id = i));
    // showcase (menu) cameras must never start inside geometry: lift them above any brush they sit in
    for (const c of this.showcase) for (let k = 0; k < 4; k++) {
      const hit = brushes.find((b) => c.pos.x > b.min.x - 0.6 && c.pos.x < b.max.x + 0.6 && c.pos.z > b.min.z - 0.6 && c.pos.z < b.max.z + 0.6 && c.pos.y > b.min.y && c.pos.y < b.max.y + 1.2);
      if (!hit) break; c.pos = { ...c.pos, y: hit.max.y + 1.6 };
    }

    const spawnPoints = (team: 'T' | 'CT'): Vec3[] => {
      const r = this.spawnRects[team]; if (!r) throw new Error(`${this.id}: missing ${team} spawn`);
      const [c0, r0, c1, r1, y] = r; const pts: Vec3[] = [];
      for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) pts.push(this.at(cc, rr, y + 0.02));
      // interleave so the first N spawns are spread out
      return pts.filter((_, i) => i % 2 === 0).concat(pts.filter((_, i) => i % 2 === 1));
    };
    const T = spawnPoints('T'), CT = spawnPoints('CT');
    const grow = (b: AABB, m: number): AABB => ({ min: { x: b.min.x - m, y: b.min.y - 2, z: b.min.z - m }, max: { x: b.max.x + m, y: b.max.y + 4, z: b.max.z + m } });
    const sr = (t: 'T' | 'CT') => { const [c0, r0, c1, r1, y] = this.spawnRects[t]!; return this.cellRect(c0, r0, c1, r1, y, y + 3); };
    if (!this.sites.A || !this.sites.B) throw new Error(`${this.id}: missing bombsite`);

    // deathmatch spawns: walkable ground cells spaced out
    const dm: Vec3[] = [];
    this.layers.forEach((layer) => {
      for (let r = 2; r < this.rows - 2; r += 3) for (let c = 2; c < this.cols - 2; c += 3) {
        const ch = layer.grid[r][c];
        if (ch === '.' || ch === ',' || ch === ';' || ch === 'g') dm.push(this.at(c, r, layer.base + 0.02));
      }
    });

    return {
      id: this.id, name: this.name, description: this.description, theme: this.theme, cell: s, cols: this.cols, rows: this.rows,
      layers: this.layers, palette: P, brushes, decor: this.decor,
      spawns: { T, CT }, bombsites: { A: this.sites.A, B: this.sites.B }, buyZones: { T: grow(sr('T'), 6), CT: grow(sr('CT'), 6) },
      callouts: this.callouts, dmSpawns: dm, showcase: this.showcase, elevators: this.elevators,
    };
  }
}
