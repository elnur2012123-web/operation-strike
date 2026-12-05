import { MapBuilder } from './builder';

/**
 * MAP 04 — SKYFRAME. Three-story high-rise under construction (floors at 0 m, 4.4 m, 8.8 m).
 * T spawn on the street; CT spawn on the open top floor. A on floor 2 (east), B on floor 3 (west).
 * Two stairwells per level, a working elevator (ground↔2↔3), and an open atrium with vertical sightlines.
 */
export function buildSkyframe() {
  const F = 4.4;
  const m = new MapBuilder('skyframe', 'Skyframe', 'High-rise construction site. Fight across three floors, through an open atrium and up a working elevator.', 40, 40, {
    sky: 0x7fa8d0, skyHorizon: 0xdcd6cc, fog: 0xcfcac2, fogNear: 60, fogFar: 300,
    sunDir: { x: 0.5, y: 0.75, z: -0.3 }, sunColor: 0xfff2dc, sunIntensity: 2.8, hemiSky: 0xbcd0e6, hemiGround: 0x7a7266, hemiIntensity: 1.1, ambientSound: 'highrise',
  }, { H: 'concrete_dark', '#': 'concrete', M: 'scaffold', N: 'concrete_dark', '=': 'concrete', '.': 'concrete', ',': 'tile_floor', ';': 'concrete_dark', '^': 'concrete', w: 'hazard', c: 'crate', C: 'metal_rust', o: 'metal_rust', p: 'concrete_dark', g: 'metal_grate', ceil: 'concrete', lintel: 'metal' }, 2, F);
  const L1 = m.addLayer(F, F, ' '), L2 = m.addLayer(F * 2, F, ' ');
  m.border('H');
  m.rect(0, 0, 39, 31, '#', L1).rect(0, 0, 39, 31, '#', L2);
  const shaft = (layer: number) => { m.rect(8, 24, 11, 27, '#', layer).rect(9, 25, 10, 26, ' ', layer).rect(9, 24, 10, 24, '.', layer); };

  // ---------------- ground floor
  m.rect(1, 32, 38, 38, '.').callout('Street', 1, 32, 38, 38);
  m.rect(2, 33, 12, 38, '.').spawn('T', 3, 34, 11, 37).callout('T Spawn', 2, 33, 12, 38);
  for (const [c, r] of [[16, 34], [17, 34], [25, 36], [33, 34], [34, 34], [21, 37]] as const) m.cellAt(c, r, 'C');
  m.rect(4, 20, 36, 30, ';').callout('Lobby', 4, 20, 36, 30);
  for (let c = 6; c <= 34; c += 5) for (const r of [22, 28]) m.cellAt(c, r, 'p');
  m.cellAt(18, 25, 'c').cellAt(19, 25, 'c').cellAt(27, 24, 'C').cellAt(30, 27, 'o');
  m.rect(8, 31, 10, 31, 'D').rect(18, 31, 21, 31, '.').rect(30, 31, 32, 31, 'D');
  m.rect(16, 12, 23, 19, ',').callout('Atrium', 16, 12, 23, 19);
  m.cellAt(19, 15, 'C').cellAt(20, 16, 'c');
  m.stairs(3, 10, 4, 18, 'N', 1).rect(3, 19, 4, 19, '.').callout('West Stairs', 3, 10, 4, 19);
  m.stairs(35, 10, 36, 18, 'N', 1).rect(35, 19, 36, 19, '.').callout('East Stairs', 35, 10, 36, 19);
  shaft(0); m.rect(9, 25, 10, 26, ' ').callout('Lift', 8, 24, 11, 27);

  // ---------------- floor 2 (base 4.4)
  m.rect(3, 2, 10, 9, '.', L1).callout('West Wing', 3, 2, 10, 9, F);
  m.rect(5, 10, 8, 19, '.', L1).callout('West Hall', 5, 10, 8, 19, F);
  m.rect(5, 20, 34, 29, '.', L1).callout('Offices', 5, 20, 34, 29, F);
  m.rect(14, 23, 14, 27, '=', L1).rect(24, 21, 24, 25, '=', L1).cellAt(19, 27, 'c', L1).cellAt(29, 22, 'C', L1).cellAt(31, 27, 'o', L1);
  m.rect(26, 4, 36, 12, ',', L1).site('A', 26, 4, 36, 12, F).callout('A Site', 26, 4, 36, 12, F);
  m.cellAt(29, 7, 'C', L1).cellAt(30, 7, 'c', L1).cellAt(33, 10, 'C', L1).cellAt(27, 11, 'o', L1).rect(31, 5, 32, 5, 'w', L1);
  m.rect(30, 13, 33, 19, '.', L1).callout('A Hall', 30, 13, 33, 19, F);
  m.rect(14, 10, 25, 21, '.', L1).rect(16, 12, 23, 19, ' ', L1);
  m.rect(15, 11, 24, 11, 'w', L1).rect(15, 20, 24, 20, 'w', L1).rect(15, 12, 15, 19, 'w', L1).rect(24, 12, 24, 19, 'w', L1).rect(19, 11, 20, 11, '.', L1).rect(19, 20, 20, 20, '.', L1);
  m.rect(9, 10, 13, 12, '.', L1);
  m.stairs(11, 2, 19, 3, 'E', 1, L1).callout('Upper Stairs W', 11, 2, 19, 3, F);
  m.stairs(26, 2, 34, 3, 'W', 1, L1).callout('Upper Stairs E', 26, 2, 34, 3, F);
  shaft(L1);
  m.stairs(26, 13, 27, 21, 'S', 1, L1).callout('CT Stairs', 26, 13, 27, 21, F);
  m.rect(25, 13, 25, 21, '#', L1).rect(28, 13, 29, 21, '#', L1);
  m.rect(3, 10, 4, 18, ' ', L1).rect(35, 10, 36, 18, ' ', L1);

  // ---------------- floor 3 (base 8.8, open roof)
  m.rect(20, 2, 25, 3, '.', L2).callout('Top Corridor', 20, 2, 25, 3, F * 2);
  m.rect(20, 4, 25, 10, '.', L2).callout('Roof Deck', 20, 4, 25, 10, F * 2);
  m.rect(4, 6, 19, 11, '.', L2).callout('Skybridge', 4, 6, 19, 11, F * 2);
  m.cellAt(9, 8, 'C', L2).cellAt(15, 9, 'c', L2);
  // attacker cover on the open top floor between the west stairs and B
  m.cellAt(21, 7, 'C', L2).cellAt(13, 7, 'C', L2).cellAt(17, 10, 'c', L2).cellAt(12, 10, 'c', L2);
  m.rect(3, 12, 13, 22, ',', L2).site('B', 3, 12, 13, 22, F * 2).callout('B Site', 3, 12, 13, 22, F * 2);
  m.cellAt(6, 15, 'C', L2).cellAt(7, 15, 'C', L2).cellAt(10, 19, 'c', L2).cellAt(4, 21, 'o', L2).rect(9, 13, 10, 13, 'w', L2);
  m.rect(14, 10, 25, 21, '.', L2).rect(16, 12, 23, 19, ' ', L2);
  m.rect(15, 11, 24, 11, 'w', L2).rect(15, 20, 24, 20, 'w', L2).rect(15, 12, 15, 19, 'w', L2).rect(24, 12, 24, 19, 'w', L2).rect(19, 20, 20, 20, '.', L2);
  m.rect(14, 14, 14, 18, '#', L2);
  m.rect(4, 23, 14, 26, '.', L2).callout('Lift Lobby', 4, 23, 14, 26, F * 2);
  m.rect(14, 21, 26, 24, '.', L2).callout('Upper Hall', 14, 21, 26, 24, F * 2);
  m.rect(26, 4, 36, 22, '.', L2).callout('CT Roof', 26, 4, 36, 22, F * 2);
  m.cellAt(29, 9, 'C', L2).cellAt(33, 15, 'C', L2).cellAt(28, 19, 'c', L2);
  m.rect(27, 23, 36, 29, ';', L2).spawn('CT', 28, 24, 35, 28, F * 2).callout('CT Spawn', 27, 23, 36, 29, F * 2);
  shaft(L2);
  m.rect(11, 2, 19, 3, ' ', L2).rect(26, 2, 34, 3, ' ', L2).rect(26, 13, 27, 21, ' ', L2);
  m.elevator(9, 25, 10, 26, [0, F, F * 2], 3, 3);

  // ---------------- decor
  m.deco({ kind: 'crane', pos: { x: 90, y: 0, z: 10 }, h: 34, yaw: 2.6 });
  m.deco({ kind: 'crane', pos: { x: -14, y: 0, z: 70 }, h: 28, yaw: 0.4 });
  for (let i = 0; i < 16; i++) m.deco({ kind: 'skyline', pos: { x: -40 + i * 12, y: 0, z: -40 - (i % 4) * 10 }, w: 10, d: 10, h: 25 + (i * 13) % 40, color: [0x8a96a4, 0xa8b0b8, 0x6c7884, 0xb8b0a4][i % 4], lit: true });
  for (let i = 0; i < 10; i++) m.deco({ kind: 'skyline', pos: { x: 120, y: 0, z: -20 + i * 12 }, w: 10, d: 10, h: 18 + (i * 11) % 30, color: [0x8a96a4, 0xa8b0b8][i % 2] });
  for (let i = 0; i < 8; i++) m.deco({ kind: 'pipe', from: { x: 4 + i * 9, y: 0, z: 63.6 }, to: { x: 4 + i * 9, y: 13.2, z: 63.6 }, r: 0.08, color: 0x3a6a9a });
  m.deco({ kind: 'pipe', from: { x: 2, y: 4.6, z: 63.6 }, to: { x: 76, y: 4.6, z: 63.6 }, r: 0.06, color: 0x3a6a9a });
  m.deco({ kind: 'pipe', from: { x: 2, y: 9.0, z: 63.6 }, to: { x: 76, y: 9.0, z: 63.6 }, r: 0.06, color: 0x3a6a9a });
  for (const [c, r, y] of [[20, 25, 3.7], [10, 22, 3.7], [30, 22, 3.7], [20, 25, F + 3.6], [31, 8, F + 3.6], [8, 5, F + 3.6], [19, 15, F * 2 + 3]] as const) m.deco({ kind: 'lamp', pos: m.at(c, r, y), color: 0xe8f0ff, intensity: 7, range: 13 });
  m.deco({ kind: 'banner', pos: { x: 40, y: 7, z: 63.5 }, normal: 'z', w: 14, h: 3, color: 0xd8b21c });
  m.deco({ kind: 'label', text: 'A', pos: { x: 36.98 * 2, y: F + 2.4, z: 8 * 2 }, normal: '-x', size: 2, color: 0xe03020 });
  m.deco({ kind: 'label', text: 'B', pos: { x: 3 * 2 + 0.02, y: F * 2 + 2.2, z: 17 * 2 }, normal: 'x', size: 2, color: 0xe03020 });
  m.deco({ kind: 'label', text: 'LIFT', pos: { x: 20, y: 3.2, z: 47.98 }, normal: '-z', size: 0.9, color: 0xf0f0f0 });
  m.cam({ x: 40, y: 4, z: 74 }, { x: 40, y: 6, z: 40 });
  m.cam({ x: 40, y: 16, z: 40 }, { x: 40, y: 0, z: 32 });
  m.cam({ x: 66, y: F + 1.8, z: 22 }, { x: 56, y: F + 1, z: 12 });
  return m.build();
}
