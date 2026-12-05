import { MapBuilder } from './builder';

/**
 * MAP 05 — OLD QUARTER. Original European hill-village layout.
 * T spawn SW, CT spawn NE. B (Chapel Square, NW) via the long Olive Lane or the Cloister/Scaffold Yard from Market Square.
 * A (Fountain Courtyard, E) via the covered Tenements or Garden Passage off Low Street, the Arch from Market Square, or the Archive (CT).
 */
export function buildOldQuarter() {
  const m = new MapBuilder('oldquarter', 'Old Quarter', 'Sun-drenched hill village. Olive lanes, cloisters and a chapel square under terracotta roofs.', 48, 48, {
    sky: 0x7aa6d8, skyHorizon: 0xf4d8b0, fog: 0xead2b0, fogNear: 55, fogFar: 240,
    sunDir: { x: -0.6, y: 0.55, z: 0.35 }, sunColor: 0xffe0b0, sunIntensity: 3.0, hemiSky: 0xc0d4ec, hemiGround: 0xa88a68, hemiIntensity: 1.1, ambientSound: 'village',
  }, { H: 'stone', '#': 'plaster_white', M: 'brick', N: 'plaster_ochre', '=': 'plaster_white', '.': 'cobble', ',': 'stone', ';': 'dirt', '^': 'stone', w: 'brick', ceil: 'wood', lintel: 'brick', c: 'crate', C: 'crate', o: 'wood', p: 'stone' });
  m.roofs('tile_roof');
  m.rect(16, 7, 23, 11, 'M').rect(27, 7, 35, 21, 'N').rect(2, 15, 9, 37, 'M').rect(16, 33, 27, 37, 'N').rect(32, 37, 45, 45, 'M').rect(29, 12, 36, 23, 'M');
  m.rect(17, 24, 17, 27, '=');
  m.border('H');

  // spawns
  m.rect(2, 38, 12, 45, ';').spawn('T', 3, 39, 11, 44).callout('T Spawn', 2, 38, 12, 45);
  m.rect(36, 2, 45, 13, '.').spawn('CT', 37, 6, 44, 11).callout('CT Spawn', 36, 2, 45, 13);
  // B — Church Square
  m.rect(4, 4, 15, 14, ',').site('B', 4, 4, 15, 14);
  m.rect(7, 4, 12, 5, '2').rect(7, 6, 12, 6, '1').callout('Chapel Steps', 7, 4, 12, 6, 0.9);
  m.cellAt(5, 9, 'C').cellAt(6, 9, 'c').cellAt(13, 8, 'C').cellAt(10, 12, 'c').cellAt(14, 13, 'o').rect(8, 10, 9, 10, 'w');
  // Vine Alley (T -> B)
  m.rect(13, 38, 15, 41, '.').callout('Lane Gate', 13, 38, 15, 41);
  m.rect(14, 24, 15, 37, '.').callout('Olive Lane', 14, 24, 15, 37);
  m.cellAt(15, 30, 'o');
  m.rect(10, 19, 15, 23, '.').callout('Lane Bend', 10, 19, 15, 23);
  m.cellAt(11, 21, 'c');
  m.rect(10, 15, 11, 18, '.').rect(10, 15, 11, 15, 'D').callout('Chapel Arch', 10, 15, 11, 18);
  // Mid — Market Square
  m.rect(18, 22, 28, 32, '.').callout('Market Square', 18, 22, 28, 32);
  m.cellAt(22, 26, 'C').cellAt(23, 26, 'c').cellAt(26, 30, 'c').cellAt(19, 29, 'o').rect(21, 31, 23, 31, 'w');
  m.rect(16, 30, 17, 30, 'D').callout('Market Lane', 16, 30, 17, 30);
  m.rect(16, 38, 30, 40, '.').callout('Low Street', 16, 38, 30, 40);
  m.cellAt(22, 39, 'c');
  // A — Fountain Courtyard
  m.rect(32, 24, 44, 35, ',').site('A', 32, 24, 44, 35);
  m.rect(37, 28, 38, 29, 'w').callout('Fountain', 37, 28, 38, 29);
  m.cellAt(34, 26, 'C').cellAt(42, 33, 'C').cellAt(43, 33, 'c').cellAt(41, 26, 'o').rect(33, 33, 34, 33, 'w');
  m.rect(40, 24, 44, 26, '2').rect(40, 27, 44, 27, '1').callout('Balcony', 40, 24, 44, 27, 0.9);
  m.rect(28, 36, 31, 40, '_').rect(29, 33, 30, 35, '_').rect(29, 30, 31, 32, '_').rect(28, 30, 28, 35, '#').callout('Tenements', 28, 30, 31, 40);
  m.rect(29, 24, 31, 27, 'D').callout('Arch', 29, 24, 31, 27);
  m.rect(38, 14, 42, 23, '_').callout('Archive', 38, 14, 42, 23);
  // Garden Passage: a second covered T approach into A from the east end of Low Street (splits the CT hold)
  m.rect(32, 38, 35, 39, '_').rect(34, 36, 35, 37, 'D').callout('Garden Passage', 32, 36, 35, 39);
  m.cellAt(36, 34, 'c');
  // narrow the Archive mouth so defenders leaving it cannot see straight down the site
  m.rect(38, 22, 40, 23, '#');
  // CT routes
  m.rect(16, 4, 35, 6, '.').callout('Ridge Road', 16, 4, 35, 6);
  m.cellAt(21, 5, 'c').cellAt(30, 4, 'o');
  m.rect(24, 7, 26, 21, '.').callout('Upper Street', 24, 7, 26, 21);
  m.rect(36, 10, 37, 12, '.').rect(32, 13, 37, 15, '.').callout('CT Cut', 32, 13, 37, 15);
  m.rect(31, 13, 31, 23, '.');
  m.rect(16, 12, 22, 14, ';').callout('Scaffold Yard', 16, 12, 22, 14);
  m.rect(19, 15, 22, 21, '.').callout('Cloister', 19, 15, 22, 21);
  m.cellAt(20, 13, 'C').cellAt(21, 18, 'c');
  // B defender help: narrower Chapel Arch and Cloister mouth, and crate stacks breaking the straight line from the Arch to the Chapel Steps
  m.cellAt(10, 9, 'C').cellAt(11, 9, 'C').cellAt(10, 12, 'C').rect(19, 21, 20, 21, '#');

  // decor
  const P = m.at.bind(m);
  for (const [c, r, t] of [[3, 3, 'cypress'], [16, 3, 'cypress'], [44, 23, 'olive'], [45, 36, 'cypress'], [12, 46, 'olive'], [28, 21, 'olive'], [35, 3, 'cypress'], [33, 23, 'cypress']] as const) m.deco({ kind: 'tree', pos: P(c, r), h: t === 'cypress' ? 8 : 5, type: t });
  for (const [c, r] of [[14, 33], [14, 27], [12, 20], [23, 24], [37, 31], [40, 15], [9, 8], [30, 5], [25, 14]] as const) m.deco({ kind: 'lamp', pos: P(c, r, 4.4), color: 0xffcf8a, intensity: 5, range: 10 });
  const awn = [0x8a2a1a, 0x2a5a2a, 0xa07a20, 0x5a2a6a];
  for (let i = 0; i < 4; i++) m.deco({ kind: 'awning', min: { x: (18.2 + i * 2.6) * 2, y: 2.9, z: 32.6 * 2 }, max: { x: (20.2 + i * 2.6) * 2, y: 3.2, z: 33.2 * 2 }, color: awn[i] });
  m.deco({ kind: 'label', text: 'A', pos: { x: 44.98 * 2, y: 3.4, z: 31 * 2 }, normal: '-x', size: 2, color: 0x2a2a2a });
  m.deco({ kind: 'label', text: 'B', pos: { x: 9.5 * 2, y: 4.2, z: 4 * 2 + 0.02 }, normal: 'z', size: 2, color: 0x2a2a2a });
  m.deco({ kind: 'banner', pos: { x: 23 * 2, y: 5.5, z: 21.99 * 2 }, normal: 'z', w: 3, h: 4, color: 0x8a1a1a });
  for (let i = 0; i < 6; i++) m.deco({ kind: 'window', pos: { x: (18.5 + i * 1.7) * 2, y: 4.8, z: 32.99 * 2 }, normal: 'z', w: 0.9, h: 1.3, lit: i % 2 === 0 });
  for (let i = 0; i < 5; i++) m.deco({ kind: 'window', pos: { x: 31.99 * 2, y: 4.4, z: (24.8 + i * 2.2) * 2 }, normal: '-x', w: 0.9, h: 1.2 });
  m.deco({ kind: 'cable', from: { x: 28, y: 6, z: 50 }, to: { x: 32, y: 6, z: 76 } });
  m.deco({ kind: 'cable', from: { x: 36, y: 6.4, z: 44 }, to: { x: 58, y: 6.4, z: 46 } });
  for (let i = 0; i < 10; i++) m.deco({ kind: 'skyline', pos: { x: -18, y: 0, z: -6 + i * 11 }, w: 8, d: 9, h: 7 + (i * 7) % 9, color: [0xe8dcc8, 0xb86a4a, 0xd8b890][i % 3] });
  m.cam({ x: 48, y: 9, z: 66 }, { x: 46, y: 1, z: 50 });
  m.cam({ x: 88, y: 2.8, z: 70 }, { x: 66, y: 1.5, z: 50 });
  m.cam({ x: 30, y: 8, z: 16 }, { x: 16, y: 1, z: 16 });
  return m.build();
}
