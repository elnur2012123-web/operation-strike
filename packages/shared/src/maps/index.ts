import { MapDef } from './builder';
import { buildDustline } from './dustline';

export * from './builder';

type MapFactory = () => MapDef;
const FACTORIES: Record<string, MapFactory> = {
  dustline: buildDustline,
};
const cache = new Map<string, MapDef>();

export const MAP_IDS = () => Object.keys(FACTORIES);
export function registerMap(id: string, f: MapFactory) { FACTORIES[id] = f; }
export function getMap(id: string): MapDef {
  let m = cache.get(id);
  if (!m) { const f = FACTORIES[id]; if (!f) throw new Error(`Unknown map: ${id}`); m = f(); cache.set(id, m); }
  return m;
}
