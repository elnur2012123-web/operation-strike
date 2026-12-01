import { MapBuilder } from './builder';

/**
 * MAP 02 — BAZAAR. Original Mediterranean old-town layout.
 * T spawn SW, CT spawn NE. A (SE courtyard) via Spice Street, the covered Arcade, or Plaza→Passage/Garden.
 * B (NW plaza) via the covered Lofts, the Alley (from the Plaza), or the long Souk from CT. A raised Lookout overlooks the Plaza.
 */
export function buildBazaar() {
  const m = new MapBuilder('bazaar', 'Bazaar', 'Colorful harbor old town. Rooftop sightlines, a bustling souk and tight loft corridors.', 48, 48, {
    sky: 0x5ea6e6, skyHorizon: 0xf2e6cc, fog: 0xeadfc6, fogNear: 70, fogFar: 280,
    sunDir: { x: 0.35, y: 0.85, z: 0.4 }, sunColor: 0xfff4e0, sunIntensity: 3.2, hemiSky: 0xc8e0f8, hemiGround: 0xc8a878, hemiIntensity: 1.2, ambientSound: 'city',
  }, { H: 'plaster_ochre', '#': 'plaster', M: 'plaster_blue', N: 'plaster_white', '=': 'plaster_ochre', '.': 'cobble', ',': 'tile_floor', ';': 'stone', '^': 'stone', w: 'plaster_white', ceil: 'wood', lintel: 'plaster', c: 'crate' });
  m.roofs('tile_roof');
  // colorful blocks
  m.rect(10, 8, 17, 13, 'M').rect(30, 8, 37, 20, 'N').rect(18, 33, 27, 36, 'M').rect(11, 22, 17, 27, 'N').rect(36, 39, 45, 45, 'M').rect(2, 15, 3, 30, 'M');
  m.rect(15, 9, 37, 9, '=');
  m.border('H');

  // --- Spawns
  m.rect(2, 33, 9, 42, '.').spawn('T', 3, 34, 8, 41).callout('T Spawn', 2, 33, 9, 42);
  m.rect(38, 2, 45, 10, ';').spawn('CT', 39, 3, 44, 9).callout('CT Spawn', 38, 2, 45, 10);

  // --- A Site (SE courtyard)
  m.rect(30, 27, 43, 38, ',').site('A', 30, 27, 43, 38);
  m.rect(40, 27, 43, 30, '2').rect(39, 27, 39, 30, '1').callout('Planter', 39, 27, 43, 30, 0.9);
  m.cellAt(34, 31, 'C').cellAt(35, 31, 'c').cellAt(37, 35, 'c').cellAt(32, 36, 'o').rect(33, 28, 34, 28, 'w').cellAt(41, 35, 'C');
  m.rect(10, 37, 26, 39, '.').callout('Spice Street', 10, 37, 26, 39);
  m.rect(25, 33, 29, 39, '.').callout('Fountain Ramp', 25, 33, 29, 39);
  m.cellAt(27, 35, 'c').cellAt(20, 38, 'o');
  m.rect(10, 42, 34, 44, '_').callout('Arcade', 10, 42, 34, 44);
  m.rect(33, 39, 36, 41, '.').callout('Arcade Steps', 33, 39, 36, 41);
  m.stairs(33, 39, 36, 39, 'N', 1).cellAt(33, 39, '1');
  m.rect(30, 21, 34, 26, '.').callout('Garden', 30, 21, 34, 26);
  m.cellAt(31, 24, 'w').cellAt(32, 24, 'w');
  m.rect(40, 11, 43, 26, '.').callout('Harbor Walk', 40, 11, 43, 26);
  m.cellAt(42, 18, 'C');

  // --- Mid
  m.rect(10, 28, 17, 31, '.').callout('Upper Plaza', 10, 28, 17, 31);
  m.rect(18, 16, 27, 31, '.').callout('Plaza', 18, 16, 27, 31);
  m.cellAt(22, 24, 'C').cellAt(23, 24, 'c').cellAt(19, 19, 'c').rect(24, 28, 26, 28, 'w');
  m.rect(28, 22, 29, 24, '_').callout('Passage', 28, 22, 29, 24);
  // Window: raised room overlooking mid, connected to CT
  m.rect(26, 12, 29, 15, '_');
  m.rect(26, 15, 29, 15, '.');
  m.stairs(26, 12, 29, 14, 'N', 1).callout('Lookout', 26, 12, 29, 15, 1.3);
  m.rect(30, 11, 37, 12, '.').stairs(30, 11, 32, 12, 'W', 1).callout('Lookout Stairs', 30, 11, 37, 12);
  m.rect(26, 12, 29, 12, '3'); m.rect(30, 11, 30, 12, '3');
  m.rect(36, 10, 37, 10, '.');
  m.rect(8, 31, 10, 32, '.');

  // --- B Site (NW plaza)
  m.rect(4, 4, 14, 13, ',').site('B', 4, 4, 14, 13);
  m.rect(4, 4, 7, 6, '2').rect(8, 4, 8, 6, '1');
  m.cellAt(9, 9, 'C').cellAt(10, 9, 'c').cellAt(6, 11, 'c').cellAt(13, 6, 'o').rect(11, 12, 12, 12, 'w');
  m.rect(3, 22, 6, 32, '_').callout('Lofts', 3, 17, 10, 32);
  m.rect(3, 17, 10, 21, '_');
  m.rect(5, 14, 7, 16, 'D').callout('Loft Door', 5, 14, 7, 16);
  m.rect(11, 14, 17, 15, '.').callout('Alley', 11, 14, 17, 15);
  m.rect(18, 14, 18, 15, '.');
  m.rect(15, 4, 37, 7, '.').callout('Souk', 15, 4, 37, 7);
  m.rect(15, 4, 15, 7, '.');
  m.cellAt(20, 5, 'c').cellAt(24, 6, 'C').cellAt(28, 4, 'c').cellAt(32, 6, 'o').cellAt(17, 7, 'c');
  m.rect(38, 4, 38, 7, '.');

  // --- Decor
  const P = m.at.bind(m);
  const awn = [0xc0392b, 0x2e86c1, 0xf1c40f, 0x27ae60, 0x8e44ad, 0xe67e22];
  for (let i = 0; i < 6; i++) m.deco({ kind: 'awning', min: { x: (17 + i * 3.4) * 2, y: 2.8, z: 3.2 * 2 }, max: { x: (19.5 + i * 3.4) * 2, y: 3.1, z: 4.8 * 2 }, color: awn[i] });
  for (let i = 0; i < 4; i++) m.deco({ kind: 'awning', min: { x: (11 + i * 4) * 2, y: 2.8, z: 39.5 * 2 }, max: { x: (13.5 + i * 4) * 2, y: 3.1, z: 40.2 * 2 }, color: awn[(i + 2) % 6] });
  m.deco({ kind: 'label', text: 'A', pos: { x: 43.98 * 2, y: 3.5, z: 33 * 2 }, normal: '-x', size: 2.2, color: 0x1f4fa0 });
  m.deco({ kind: 'label', text: 'B', pos: { x: 4 * 2 + 0.02, y: 3.4, z: 9 * 2 }, normal: 'x', size: 2.2, color: 0x1f4fa0 });
  for (const [c, r, h] of [[44, 37, 6], [3, 13, 7], [29, 28, 6], [8, 33, 6], [36, 3, 7], [17, 31, 5]] as const) m.deco({ kind: 'tree', pos: P(c, r), h, type: 'cypress' });
  for (const [c, r] of [[22, 20], [41, 15], [6, 9], [35, 33], [14, 38], [33, 5]] as const) m.deco({ kind: 'lamp', pos: P(c, r, 4.6), color: 0xffe2b0, intensity: 5, range: 11 });
  for (const [c, r] of [[5, 25], [5, 19], [20, 43], [30, 43]] as const) m.deco({ kind: 'lamp', pos: P(c, r, 2.9), color: 0xffc080, intensity: 4, range: 8 });
  for (let i = 0; i < 8; i++) m.deco({ kind: 'window', pos: { x: (18.5 + i * 1.1) * 2, y: 4.6, z: 15.99 * 2 }, normal: '-z', w: 1.0, h: 1.3, lit: i % 3 === 0 });
  for (let i = 0; i < 6; i++) m.deco({ kind: 'window', pos: { x: 29.99 * 2, y: 4.2, z: (27.6 + i * 1.8) * 2 }, normal: '-x', w: 0.9, h: 1.2 });
  m.deco({ kind: 'banner', pos: { x: 23 * 2, y: 5, z: 32 * 2 - 0.05 }, normal: 'z', w: 2, h: 3, color: 0x2e86c1 });
  m.deco({ kind: 'cable', from: { x: 36, y: 6, z: 32 }, to: { x: 56, y: 6, z: 36 } });
  m.deco({ kind: 'cable', from: { x: 30, y: 6.5, z: 8 }, to: { x: 76, y: 6.5, z: 14 } });
  for (let i = 0; i < 12; i++) m.deco({ kind: 'skyline', pos: { x: 110 + (i % 3) * 8, y: 0, z: -10 + i * 10 }, w: 7, d: 8, h: 9 + (i * 5) % 8, color: [0xe8d8c0, 0x9fc3e0, 0xe0b070][i % 3] });
  m.cam({ x: 46, y: 10, z: 62 }, { x: 46, y: 1, z: 30 });
  m.cam({ x: 86, y: 3.2, z: 76 }, { x: 66, y: 1.5, z: 58 });
  m.cam({ x: 24, y: 8, z: 4 }, { x: 14, y: 1, z: 18 });
  return m.build();
}
