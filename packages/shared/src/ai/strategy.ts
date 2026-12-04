import { Team } from '../constants';
import { AABB, Vec3, vdist } from '../math';
import type { MatchSim } from '../sim/match';
import { NavGraph, NavPoint } from './nav';
import { World } from '../world';
import { MapDef } from '../maps';

export type SiteId = 'A' | 'B';
export interface HoldSpot { pos: Vec3; look: Vec3; entry: number }
/** `lift`: the route rides an elevator; `viaPos` is then the boarding point (platform center at the start stop). */
export interface Route { via: string; viaPos: Vec3; length: number; path: Vec3[]; entry: Vec3; staging: Vec3; lift?: { elev: number; from: number; to: number } }
export interface SiteInfo { id: SiteId; box: AABB; center: Vec3; routes: Route[]; holds: HoldSpot[]; plantSpots: Vec3[]; postPlant: HoldSpot[] }
export interface MapStrategy { sites: Record<SiteId, SiteInfo>; tSpawn: Vec3; ctSpawn: Vec3 }

const cache = new Map<string, MapStrategy>();
/** Drops cached map analyses so the next match re-rolls hold spots (used by the balance script). */
export function resetMapStrategies() { cache.clear(); }
const center = (b: AABB): Vec3 => ({ x: (b.min.x + b.max.x) / 2, y: b.min.y + 0.5, z: (b.min.z + b.max.z) / 2 });
const inBox = (p: Vec3, b: AABB, m = 0) => p.x >= b.min.x - m && p.x <= b.max.x + m && p.z >= b.min.z - m && p.z <= b.max.z + m && p.y >= b.min.y - 1 && p.y <= b.max.y + 1;

/**
 * Offline tactical analysis of a map (computed once, cached): attack routes per site via named
 * callouts, entry points, defensive hold spots with cover and sight to entries, plant spots.
 */
export function mapStrategy(map: MapDef, world: World, nav: NavGraph): MapStrategy {
  const hit = cache.get(map.id); if (hit) return hit;
  const tSpawn = map.spawns.T[0], ctSpawn = map.spawns.CT[0];
  const sites = {} as Record<SiteId, SiteInfo>;
  for (const id of ['A', 'B'] as SiteId[]) {
    const box = map.bombsites[id];
    const c = nav.nodeAt(center(box)) ?? center(box);
    const siteCenter = { x: c.x, y: c.y, z: c.z };
    const direct = nav.findPath(tSpawn, siteCenter);
    if (!direct) throw new Error(`${map.id}: site ${id} unreachable from T spawn`);
    const directLen = nav.pathLength(direct);
    const routes: Route[] = [];
    const addRoute = (via: string, viaPos: Vec3, path: Vec3[], lift?: Route['lift']) => {
      // entry: first path point inside the (expanded) site; staging: a point ~10m before entry
      let ei = path.findIndex((p) => inBox(p, box, 3)); if (ei < 0) ei = path.length - 1;
      const entry = path[ei];
      let si = ei; let acc = 0;
      while (si > 0 && acc < 11) { acc += vdist(path[si], path[si - 1]); si--; }
      // lift routes stage at the door before boarding; never stage on a platform (it leaves)
      if (lift) si = Math.max(0, path.findIndex((p) => (p as NavPoint).elev !== undefined) - 1);
      while (si > 0 && (path[si] as NavPoint).elev !== undefined) si--;
      routes.push({ via, viaPos, length: nav.pathLength(path), path, entry, staging: path[si], lift });
    };
    addRoute('direct', siteCenter, direct);
    for (const co of map.callouts) {
      if (/Spawn|Bombsite/.test(co.name)) continue;
      const vp = nav.nodeAt(center(co.rect)); if (!vp || vp.elev !== undefined) continue;
      if (vdist(vp, siteCenter) < 8) continue;
      const a = nav.findPath(tSpawn, vp), b = nav.findPath(vp, siteCenter);
      if (!a || !b) continue;
      const len = nav.pathLength(a) + nav.pathLength(b);
      if (len > directLen * 1.45) continue;
      const path = a.concat(b.slice(1));
      // skip if its entry is the same as an existing route's entry (same approach)
      let ei = path.findIndex((p) => inBox(p, box, 3)); if (ei < 0) ei = path.length - 1;
      if (routes.some((r) => vdist(r.entry, path[ei]) < 6)) continue;
      addRoute(co.name, { x: vp.x, y: vp.y, z: vp.z }, path);
    }
    // lift routes: walk to the elevator's lowest stop, ride to the stop on the site's floor, walk onto the site
    for (const e of map.elevators) {
      const ids = nav.elevNodes[e.id]; if (!ids) continue;
      let to = 0; e.stops.forEach((y, k) => { if (Math.abs(y - siteCenter.y) < Math.abs(e.stops[to] - siteCenter.y)) to = k; });
      if (to === 0 || Math.abs(e.stops[to] - siteCenter.y) > 1) continue;
      const bottom = nav.nodes[ids[0]], top = nav.nodes[ids[to]];
      const a = nav.findPath(tSpawn, bottom), b = nav.findPath(top, siteCenter);
      if (!a || !b || a[a.length - 1].elev !== e.id) continue;
      const path: Vec3[] = [...a, { x: top.x, y: top.y, z: top.z, elev: e.id, stop: to } as NavPoint, ...b.slice(1)];
      // only worth a dedicated attacker when the ride is a real shortcut (it splits the team)
      if (nav.pathLength(path) > directLen * 0.75) continue;
      addRoute('Lift', { x: bottom.x, y: bottom.y, z: bottom.z }, path, { elev: e.id, from: 0, to });
    }
    // the CT-side approach is also an "entry" defenders don't need to watch; ignore
    // hold spots: nodes near the site with cover and sight to at least one T entry
    const cands = nav.nodes.filter((n) => inBox(n, box, 5) && n.y < box.max.y);
    const holds: (HoldSpot & { score: number })[] = [];
    for (const n of cands) {
      let cover = 0;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!world.boxFree({ min: { x: n.x + dx * 0.9 - 0.2, y: n.y + 0.3, z: n.z + dz * 0.9 - 0.2 }, max: { x: n.x + dx * 0.9 + 0.2, y: n.y + 1.0, z: n.z + dz * 0.9 + 0.2 } })) cover++;
      if (cover === 0) continue;
      routes.forEach((r, ri) => {
        const d = vdist(n, r.entry);
        if (d < 7 || d > 32) return;
        if (!world.lineOfSight({ x: n.x, y: n.y + 1.6, z: n.z }, { x: r.entry.x, y: r.entry.y + 1.2, z: r.entry.z })) return;
        holds.push({ pos: { x: n.x, y: n.y, z: n.z }, look: { x: r.entry.x, y: r.entry.y + 1.5, z: r.entry.z }, entry: ri, score: cover + (d > 10 && d < 22 ? 2 : 0) + Math.random() });
      });
    }
    holds.sort((a, b) => b.score - a.score);
    const picked: HoldSpot[] = [];
    for (const h of holds) { if (picked.every((p) => vdist(p.pos, h.pos) > 3)) picked.push(h); if (picked.length >= 10) break; }
    if (!picked.length) picked.push({ pos: siteCenter, look: routes[0].entry, entry: 0 });
    const plantSpots = nav.nodes.filter((n) => inBox(n, box, -0.6) && n.y < box.max.y - 1).filter((_, i) => i % 7 === 0).map((n) => ({ x: n.x, y: n.y, z: n.z }));
    // post-plant: spots near site with sight to the site center
    const postPlant: HoldSpot[] = [];
    for (const n of nav.nodes) {
      if (!inBox(n, box, 12) || inBox(n, box, -1)) continue;
      const d = vdist(n, siteCenter); if (d < 8 || d > 22) continue;
      if (postPlant.length > 12) break;
      if (postPlant.some((p) => vdist(p.pos, n) < 4)) continue;
      if (world.lineOfSight({ x: n.x, y: n.y + 1.6, z: n.z }, { x: siteCenter.x, y: siteCenter.y + 0.6, z: siteCenter.z })) postPlant.push({ pos: { x: n.x, y: n.y, z: n.z }, look: siteCenter, entry: -1 });
    }
    sites[id] = { id, box, center: siteCenter, routes, holds: picked, plantSpots: plantSpots.length ? plantSpots : [siteCenter], postPlant };
  }
  const s = { sites, tSpawn, ctSpawn };
  cache.set(map.id, s);
  return s;
}

export interface Intel { pos: Vec3; time: number; seen: boolean }

/** Shared per-team, per-round coordination state ("the team's IGL"). */
export class TeamBrain {
  round = -1;
  site: SiteId = 'A';
  buy: 'pistol' | 'eco' | 'force' | 'full' = 'pistol';
  execute = false; executeAt = 0;
  routeOf = new Map<number, number>();
  ctAssign = new Map<number, SiteId>();
  intel = new Map<number, Intel>();
  lastRadio = 0;
  rotateTo: SiteId | null = null; rotateAt = 0;
  bombSpotted: Vec3 | null = null;
  awper = -1;

  constructor(public team: Team) {}

  reset(sim: MatchSim, strat: MapStrategy, coordination: number) {
    this.round = sim.roundNum; this.intel.clear(); this.routeOf.clear(); this.ctAssign.clear();
    this.execute = false; this.rotateTo = null; this.bombSpotted = null;
    const members = [...sim.players.values()].filter((p) => p.team === this.team);
    const avgMoney = members.reduce((s, p) => s + p.money, 0) / Math.max(1, members.length);
    const pistol = sim.rounds.length === 0 || sim.roundNum === sim.cfg.maxRounds / 2 + 1;
    const lastRound = Math.max(sim.score[Team.T], sim.score[Team.CT]) === sim.winsNeeded() - 1;
    this.buy = pistol ? 'pistol' : avgMoney >= 4100 ? 'full' : (avgMoney >= 2600 || lastRound || sim.lossStreak[this.team] >= 3) ? 'force' : 'eco';
    this.site = sim.rng() < 0.5 ? 'A' : 'B';
    const routes = strat.sites[this.site].routes;
    // split the team across routes when coordinated; otherwise everyone picks independently
    members.forEach((m, i) => this.routeOf.set(m.id, coordination > 0.4 ? i % routes.length : Math.floor(sim.rng() * routes.length)));
    this.executeAt = sim.time + sim.cfg.freezeTime + 22 + sim.rng() * 30;
    // CT setup: split defenders between sites
    const order = members.slice().sort(() => sim.rng() - 0.5);
    order.forEach((m, i) => this.ctAssign.set(m.id, i % 2 === 0 ? 'A' : 'B'));
    const rich = members.filter((m) => m.money >= 5700);
    this.awper = this.buy === 'full' && rich.length ? rich[Math.floor(sim.rng() * rich.length)].id : -1;
  }

  report(id: number, pos: Vec3, time: number, seen: boolean) { this.intel.set(id, { pos: { ...pos }, time, seen }); }
  freshIntel(time: number, maxAge = 5): Intel[] { return [...this.intel.values()].filter((i) => time - i.time < maxAge); }
}

const brains = new WeakMap<MatchSim, Record<number, TeamBrain>>();
export function teamBrain(sim: MatchSim, team: Team): TeamBrain {
  let b = brains.get(sim);
  if (!b) brains.set(sim, (b = { [Team.T]: new TeamBrain(Team.T), [Team.CT]: new TeamBrain(Team.CT) }));
  return b[team] ?? (b[team] = new TeamBrain(team));
}
