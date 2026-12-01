import { MapBuilder } from './builder';

/**
 * MAP 03 — REACTOR. Two-story reactor building: B (Lower Reactor) lies directly under A (Upper).
 * Routes: Atrium stairs (Control Hall) and the Loading Bay lead up to A; the Service Path (west) and bay doors lead to B;
 * CTs arrive via the exterior Gantry (A) or the Coolant Tunnel (B). Outdoor yard with containers.
 */
export function buildReactor() {
  const L = 4.4;
  const m = new MapBuilder('reactor', 'Reactor', 'Industrial reactor complex. Stacked bombsites, a steel gantry and a dangerous container yard.', 48, 48, {
    sky: 0x8a9aa8, skyHorizon: 0xc8ccd0, fog: 0xb8bcc0, fogNear: 50, fogFar: 230,
    sunDir: { x: -0.3, y: 0.7, z: 0.55 }, sunColor: 0xf0f2ff, sunIntensity: 2.4, hemiSky: 0xb8c4d0, hemiGround: 0x5a5e62, hemiIntensity: 1.1, ambientSound: 'industrial',
  }, { H: 'concrete_dark', '#': 'concrete', M: 'metal', N: 'concrete_dark', O: 'metal_rust', '=': 'metal', '.': 'asphalt', ',': 'tile_floor', ';': 'concrete', '^': 'metal', w: 'hazard', c: 'crate', C: 'metal_rust', o: 'metal_rust', g: 'metal_grate', ceil: 'concrete', lintel: 'metal' }, 2, L);
  const U = m.addLayer(L, L, ' ');
  m.border('H');

  // ---------------- outdoor yard (layer 0)
  m.rect(2, 35, 45, 45, '.').callout('Yard', 14, 35, 45, 45);
  m.rect(2, 38, 12, 45, '.').spawn('T', 3, 39, 11, 44).callout('T Spawn', 2, 38, 12, 45);
  m.rect(16, 37, 19, 40, 'O').rect(26, 41, 31, 43, 'O').rect(36, 36, 38, 39, 'O'); // warehouses
  for (const [c, r] of [[22, 37], [23, 37], [33, 40], [40, 42], [41, 42], [14, 43], [28, 37]] as const) m.cellAt(c, r, 'C');
  for (const [c, r] of [[24, 44], [35, 44], [43, 37], [20, 43]] as const) m.cellAt(c, r, 'o');
  m.rect(2, 33, 45, 34, '.');
  // Service path (west, outdoor) to B
  m.rect(5, 12, 9, 32, '.').callout('Service Path', 5, 12, 9, 32);
  m.cellAt(7, 20, 'C').cellAt(6, 26, 'o');
  // CT spawn (north-east outdoor)
  m.rect(32, 2, 46, 8, ';').spawn('CT', 34, 3, 44, 6).callout('CT Spawn', 32, 2, 46, 8);
  m.rect(41, 9, 46, 30, '.').callout('Perimeter', 41, 9, 46, 30);
  m.cellAt(43, 15, 'C').cellAt(44, 22, 'C').cellAt(42, 27, 'o');
  m.rect(41, 31, 46, 34, '.');

  // ---------------- reactor building (layer 0 = lower floor)
  // footprint already walls ('#'); carve rooms
  m.rect(16, 26, 26, 31, ',').callout('Atrium', 16, 26, 26, 31);
  m.rect(19, 32, 21, 32, 'D');                                        // lobby doors from yard
  m.rect(14, 26, 15, 27, 'D');
  m.rect(10, 26, 13, 27, '.');                                       // atrium west door to the service path
  m.stairs(16, 29, 24, 30, 'E', 1);                                  // Main stairs up to A
  m.rect(18, 13, 34, 21, ',').site('B', 18, 13, 34, 21).callout('Lower Reactor', 18, 13, 34, 21);
  m.cellAt(22, 16, 'C').cellAt(23, 16, 'C').cellAt(29, 18, 'C').cellAt(26, 14, 'o').cellAt(31, 15, 'c').rect(20, 19, 21, 19, 'w');
  m.rect(10, 16, 17, 17, 'D').callout('Service Door', 10, 16, 17, 17);   // Service path -> B west door
  m.rect(30, 23, 38, 31, ';').callout('Loading Bay', 30, 23, 38, 31);
  m.stairs(33, 23, 34, 31, 'N', 1);                                  // ramp up to Upper
  m.cellAt(31, 27, 'C').cellAt(37, 25, 'c').cellAt(36, 30, 'o');
  m.rect(31, 22, 32, 22, 'D');                                       // ramp room -> B door
  m.rect(36, 32, 37, 32, 'D');                                       // ramp room doors from yard
  m.rect(35, 13, 40, 15, '_').callout('Coolant Tunnel', 35, 13, 40, 15); // CT -> B
  // Gantry stairs (outdoor, along the building's north face, rising west from CT spawn)
  m.stairs(32, 9, 40, 10, 'W', 1);

  // ---------------- upper floor (layer 1, base 4.4)
  m.rect(14, 10, 40, 32, '#', U);
  m.rect(18, 12, 30, 22, ',', U).site('A', 18, 12, 30, 22, L).callout('Upper Reactor', 18, 12, 30, 22, L);
  m.rect(16, 23, 30, 28, '.', U).callout('Control Hall', 16, 23, 30, 28, L);
  m.rect(16, 29, 25, 30, ' ', U);                                    // stairwell opening above main stairs
  m.rect(25, 29, 27, 30, '.', U);
  m.rect(31, 16, 36, 22, '.', U).callout('Bay Landing', 31, 16, 36, 22, L);
  m.rect(33, 23, 34, 31, ' ', U);                                    // ramp opening
  m.rect(31, 23, 32, 23, '.', U);
  m.rect(19, 15, 20, 15, 'C', U).rect(26, 18, 27, 18, 'C', U).cellAt(23, 21, 'c', U).cellAt(28, 13, 'o', U).rect(22, 13, 24, 13, 'w', U);
  m.rect(18, 9, 31, 11, 'g', U).callout('Gantry', 18, 9, 31, 11, L);      // catwalk
  m.capWalls(0, U);
  // keep stair/ramp/heaven openings open after capping
  m.rect(16, 29, 24, 30, ' ', U).rect(33, 23, 34, 31, ' ', U).rect(32, 9, 40, 10, ' ', U);

  // ---------------- decor
  m.deco({ kind: 'cooling_tower', pos: { x: -30, y: 0, z: 40 }, r: 16, h: 48 });
  m.deco({ kind: 'cooling_tower', pos: { x: 120, y: 0, z: 110 }, r: 18, h: 55 });
  m.deco({ kind: 'cooling_tower', pos: { x: 40, y: 0, z: 130 }, r: 14, h: 42 });
  for (let i = 0; i < 6; i++) m.deco({ kind: 'pipe', from: { x: 28 + i * 6, y: 3.4, z: 69 }, to: { x: 28 + i * 6, y: 3.4, z: 92 }, r: 0.25, color: i % 2 ? 0xb8b020 : 0x8a8f94 });
  m.deco({ kind: 'pipe', from: { x: 4, y: 3.2, z: 68 }, to: { x: 90, y: 3.2, z: 68 }, r: 0.35, color: 0x5a7a9a });
  m.deco({ kind: 'pipe', from: { x: 38, y: 7.8, z: 26 }, to: { x: 66, y: 7.8, z: 26 }, r: 0.3, color: 0xd0d0d0 });
  for (const [c, r, y] of [[24, 17, 3.6], [30, 17, 3.6], [21, 28, 3.6], [34, 27, 3.6], [24, 17, 8.0], [20, 25, 8.0], [33, 19, 8.0]] as const) m.deco({ kind: 'lamp', pos: m.at(c, r, y), color: 0xd8e8ff, intensity: 7, range: 12 });
  for (const [c, r] of [[30, 40], [10, 36], [44, 12]] as const) m.deco({ kind: 'lamp', pos: m.at(c, r, 5), color: 0xffd8a0, intensity: 5, range: 12 });
  m.deco({ kind: 'label', text: 'A', pos: { x: 18 * 2 + 0.02, y: L + 2.6, z: 17 * 2 }, normal: 'x', size: 2, color: 0xe0c020 });
  m.deco({ kind: 'label', text: 'B', pos: { x: 18 * 2 + 0.02, y: 2.4, z: 17 * 2 }, normal: 'x', size: 2, color: 0xe0c020 });
  m.deco({ kind: 'label', text: 'REACTOR 2', pos: { x: 21 * 2, y: 3.4, z: 32.99 * 2 }, normal: 'z', size: 1.4, color: 0xe8e8e8 });
  m.deco({ kind: 'banner', pos: { x: 32 * 2, y: 6.6, z: 32.98 * 2 }, normal: 'z', w: 6, h: 1.2, color: 0xd8b21c });
  m.cam({ x: 60, y: 7, z: 86 }, { x: 40, y: 3, z: 66 });
  m.cam({ x: 46, y: L + 1.7, z: 52 }, { x: 46, y: L + 1, z: 30 });
  m.cam({ x: 50, y: 2, z: 36 }, { x: 40, y: 1.5, z: 30 });
  return m.build();
}
