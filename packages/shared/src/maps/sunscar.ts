import { MapBuilder } from './builder';

/**
 * MAP 01 — SUNSCAR. Original desert-town layout.
 * T spawn south, CT spawn north. A (NE) reached via the Caravan Road (east) or the Ramparts from the Courtyard.
 * B (NW) reached via the covered Cisterns or the Bathhouse. The Aqueduct links Cisterns and Courtyard.
 */
export function buildSunscar() {
  const m = new MapBuilder('sunscar', 'Sunscar', 'Sun-bleached desert town. A long caravan road, a contested courtyard and claustrophobic cisterns.', 48, 48, {
    sky: 0x8fb8d8, skyHorizon: 0xe8d4b0, fog: 0xe3cfa8, fogNear: 60, fogFar: 260,
    sunDir: { x: -0.45, y: 0.8, z: -0.35 }, sunColor: 0xfff0d6, sunIntensity: 3.0, hemiSky: 0xbcd6ee, hemiGround: 0xb8956a, hemiIntensity: 1.1, ambientSound: 'desert',
  }, { H: 'sandstone', '#': 'sandstone', M: 'plaster_ochre', N: 'plaster_white', '.': 'sand', ',': 'stone', ';': 'cobble', '^': 'sandstone', w: 'sandstone', ceil: 'sandstone', lintel: 'sandstone' });

  // building blocks with alternate facades (painted before carving)
  m.rect(28, 14, 39, 30, 'M').rect(8, 18, 19, 26, 'N').rect(9, 29, 19, 39, 'M').rect(29, 8, 33, 10, 'N');
  m.border('H');

  // --- Spawns ---
  m.rect(19, 2, 28, 7, ';').spawn('CT', 20, 3, 27, 6).callout('CT Spawn', 19, 2, 28, 7);
  m.rect(17, 40, 30, 45, '.').spawn('T', 18, 41, 29, 44).callout('T Spawn', 17, 40, 30, 45);

  // --- A Site (NE) ---
  m.rect(34, 3, 45, 13, ',').site('A', 34, 3, 45, 13);
  m.rect(42, 3, 45, 5, '2').rect(41, 3, 41, 5, '1');              // raised back platform
  m.rect(29, 3, 33, 6, ';').callout('A Gate', 29, 3, 33, 6);
  m.cellAt(36, 8, 'C').cellAt(36, 9, 'C').cellAt(40, 7, 'c').cellAt(41, 10, 'c').rect(43, 10, 44, 10, 'w').cellAt(38, 12, 'o');

  // --- Ramparts (raised walkway from the Courtyard to A) ---
  m.rect(28, 11, 33, 12, '.');
  m.stairs(28, 11, 30, 12, 'E', 1).stairs(31, 11, 33, 12, 'W', 1).callout('Ramparts', 28, 11, 33, 12, 1.3);

  // --- Caravan Road ---
  m.rect(40, 14, 45, 30, '.').callout('Caravan Road', 40, 14, 45, 30);
  m.cellAt(44, 20, 'C').cellAt(41, 25, 'c').cellAt(45, 14, 'c');
  m.rect(42, 31, 43, 32, 'D').callout('Caravan Gate', 42, 31, 43, 32);
  m.rect(38, 33, 45, 43, '.').callout('Well Yard', 38, 33, 45, 43);
  m.cellAt(39, 35, 'C').cellAt(44, 38, 'c').cellAt(44, 39, 'c');
  m.rect(31, 41, 37, 43, '.');

  // --- Mid ---
  m.rect(23, 8, 24, 9, 'D').callout('Twin Doors', 23, 8, 24, 9);
  m.rect(20, 10, 27, 30, '.').callout('Courtyard', 20, 10, 27, 30);
  m.cellAt(23, 18, 'C').cellAt(24, 18, 'c').cellAt(21, 23, 'c').cellAt(26, 26, 'C').rect(21, 13, 22, 13, 'w');
  m.rect(22, 31, 25, 39, '.').callout('Market Steps', 22, 31, 25, 39);
  m.cellAt(22, 34, 'c');

  // --- B side ---
  m.rect(3, 3, 14, 13, ',').site('B', 3, 3, 14, 13);
  m.rect(3, 3, 5, 4, '2').rect(6, 3, 6, 4, '1');
  m.cellAt(8, 7, 'C').cellAt(8, 8, 'C').cellAt(9, 7, 'c').cellAt(5, 10, 'c').cellAt(12, 5, 'c').cellAt(12, 11, 'o').rect(5, 6, 6, 6, 'w');
  m.rect(14, 3, 18, 6, ';').rect(16, 3, 16, 3, '#').rect(16, 6, 16, 6, '#').rect(16, 4, 16, 5, 'D').callout('B Gate', 14, 3, 18, 6);
  m.rect(12, 14, 19, 16, '.').callout('Bathhouse', 12, 14, 19, 16);
  m.rect(12, 14, 12, 14, 'w');
  m.rect(4, 15, 8, 23, '.').callout('Cistern Exit', 4, 15, 8, 23);
  m.rect(5, 14, 7, 14, 'D');
  m.cellAt(7, 18, 'c');
  m.rect(4, 24, 7, 41, '_').callout('Cisterns', 4, 24, 7, 41);
  m.rect(8, 40, 16, 41, '_').callout('Cistern Stairs', 8, 40, 16, 41);
  m.rect(8, 27, 19, 28, '_').callout('Aqueduct', 8, 27, 19, 28);

  // --- Detail geometry & decor ---
  const P = m.at.bind(m);
  m.deco({ kind: 'label', text: 'A', pos: { x: 45.9 * 2, y: 3.2, z: 8 * 2 }, normal: '-x', size: 2.4, color: 0xb32020 });
  m.deco({ kind: 'label', text: 'B', pos: { x: 3 * 2 + 0.02, y: 3.2, z: 8 * 2 }, normal: 'x', size: 2.4, color: 0xb32020 });
  m.deco({ kind: 'label', text: 'SOUK', pos: { x: 24 * 2, y: 4.2, z: 10 * 2 + 0.02 }, normal: 'z', size: 1.2, color: 0x2a4a8a });
  for (const [c, r] of [[24, 12], [42, 22], [43, 36], [6, 20], [24, 30], [36, 6], [9, 9], [23, 4]] as const) m.deco({ kind: 'lamp', pos: P(c, r, 5.2), color: 0xffd9a0, intensity: 6, range: 12 });
  for (const [c, r] of [[6, 30], [6, 36], [12, 27], [5, 26]] as const) m.deco({ kind: 'lamp', pos: P(c, r, 3.0), color: 0xffb070, intensity: 4, range: 8 });
  m.deco({ kind: 'awning', min: { x: 40 * 2, y: 3.1, z: 30.6 * 2 }, max: { x: 46 * 2, y: 3.5, z: 31.4 * 2 }, color: 0x8a2a1a });
  m.deco({ kind: 'awning', min: { x: 19.6 * 2, y: 3.0, z: 13 * 2 }, max: { x: 20.6 * 2, y: 3.3, z: 18 * 2 }, color: 0x2a5a8a });
  m.deco({ kind: 'awning', min: { x: 27.4 * 2, y: 3.0, z: 20 * 2 }, max: { x: 28.4 * 2, y: 3.3, z: 26 * 2 }, color: 0xb89030 });
  for (const [c, r] of [[45, 42], [18, 44], [29, 44], [3, 12], [44, 4], [20, 3]] as const) m.deco({ kind: 'tree', pos: P(c, r), h: 7 + ((c * r) % 3), type: 'palm' });
  m.deco({ kind: 'cable', from: { x: 40, y: 6.5, z: 20 }, to: { x: 56, y: 6.5, z: 22 } });
  m.deco({ kind: 'cable', from: { x: 80, y: 6.5, z: 30 }, to: { x: 92, y: 6.5, z: 60 } });
  // arch over long doors
  m.box(41 * 2, 2.7, 31 * 2, 44 * 2, 3.4, 33 * 2, 'sandstone');
  // windows on facades
  for (let i = 0; i < 6; i++) m.deco({ kind: 'window', pos: { x: 27.99 * 2 + 2 * 0.01, y: 4.5, z: (15 + i * 2.5) * 2 }, normal: '-x', w: 1.2, h: 1.4 }); // facing mid
  for (let i = 0; i < 5; i++) m.deco({ kind: 'window', pos: { x: 40 * 2 - 0.01, y: 4.6, z: (16 + i * 3) * 2 }, normal: '-x', w: 1.0, h: 1.4, lit: i % 2 === 0 });
  // distant skyline (outside playable bounds)
  for (let i = 0; i < 14; i++) m.deco({ kind: 'skyline', pos: { x: -20 + i * 10, y: 0, z: -18 - (i % 3) * 6 }, w: 8, d: 8, h: 8 + (i * 7) % 9, color: 0xc9ab7e });
  for (let i = 0; i < 14; i++) m.deco({ kind: 'skyline', pos: { x: -20 + i * 10, y: 0, z: 118 + (i % 3) * 6 }, w: 8, d: 8, h: 7 + (i * 5) % 10, color: 0xc4a274 });

  m.cam({ x: 48, y: 9, z: 76 }, { x: 48, y: 2, z: 30 });
  m.cam({ x: 86, y: 2.6, z: 60 }, { x: 84, y: 1.8, z: 18 });
  m.cam({ x: 30, y: 8, z: 4 }, { x: 10, y: 1, z: 20 });
  return m.build();
}
