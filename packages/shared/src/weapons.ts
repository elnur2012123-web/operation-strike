import { Team } from './constants';
import { mulberry32 } from './math';

export type WeaponSlot = 'primary' | 'secondary' | 'melee' | 'grenade' | 'bomb';
export type WeaponCategory = 'pistol' | 'smg' | 'rifle' | 'sniper' | 'shotgun' | 'mg' | 'knife' | 'grenade' | 'bomb';
export type GrenadeType = 'he' | 'flash' | 'smoke' | 'molotov' | 'incendiary' | 'decoy';

const U = 0.0254; // classic units -> meters

export interface SpreadDef {
  base: number; stand: number; crouch: number; move: number; jump: number; fireAdd: number; fireMax: number; recover: number;
}
export interface WeaponDef {
  id: string; name: string; archetype: string; category: WeaponCategory; slot: WeaponSlot; team: 'T' | 'CT' | 'any';
  price: number; killReward: number;
  damage: number; armorPen: number; rangeMod: number; range: number; headMult: number;
  fireInterval: number; auto: boolean; mag: number; reserve: number; reloadTime: number; equipTime: number;
  /** shotgun shell-by-shell reload: reloadTime is per shell after `reloadStart` */
  shellReload?: boolean;
  speed: number; scopedSpeed?: number; pellets?: number; penetration: number;
  spread: SpreadDef; scopedSpread?: SpreadDef;
  recoil: { pattern: [number, number][]; recovery: number; viewFactor: number };
  scope?: { fovs: number[] };
  burst?: { count: number; interval: number };
  silenced?: boolean;
  sound: { pitch: number; body: number; crack: number; decay: number; loud: number };
  model: { len: number; barrel: number; height: number; stock: number; mag: 'straight' | 'curved' | 'drum' | 'top' | 'tube' | 'none'; scope: boolean; color: number; bullpup?: boolean; dual?: boolean };
}

/** Builds a deterministic, learnable spray pattern: vertical climb, then horizontal sway. Degrees per shot. */
function pattern(n: number, p: { up: number; climb: number; sway: number; freq: number; dir?: number; jitter?: number; seed: number; late?: number }): [number, number][] {
  const r = mulberry32(p.seed); const out: [number, number][] = []; const dir = p.dir ?? (r() < 0.5 ? -1 : 1);
  for (let i = 0; i < n; i++) {
    const climbing = i < p.climb;
    const v = climbing ? p.up * (0.75 + 0.5 * Math.min(1, i / 3)) : p.up * (p.late ?? 0.25);
    const h = climbing ? (r() - 0.5) * p.up * 0.35 : dir * p.sway * Math.sin(((i - p.climb) / p.freq) * Math.PI + 0.6);
    out.push([v, h + (r() - 0.5) * (p.jitter ?? 0.1)]);
  }
  return out;
}

const SP = {
  pistol: (o: Partial<SpreadDef> = {}): SpreadDef => ({ base: 0.12, stand: 0.25, crouch: 0.2, move: 2.4, jump: 5, fireAdd: 0.75, fireMax: 4, recover: 0.32, ...o }),
  smg: (o: Partial<SpreadDef> = {}): SpreadDef => ({ base: 0.18, stand: 0.4, crouch: 0.3, move: 1.6, jump: 6, fireAdd: 0.28, fireMax: 3.5, recover: 0.3, ...o }),
  rifle: (o: Partial<SpreadDef> = {}): SpreadDef => ({ base: 0.08, stand: 0.18, crouch: 0.12, move: 5.5, jump: 9, fireAdd: 0.32, fireMax: 3.2, recover: 0.38, ...o }),
  sniperUnscoped: (o: Partial<SpreadDef> = {}): SpreadDef => ({ base: 4.5, stand: 4.5, crouch: 4, move: 9, jump: 14, fireAdd: 0, fireMax: 0, recover: 0.3, ...o }),
  sniperScoped: (o: Partial<SpreadDef> = {}): SpreadDef => ({ base: 0.02, stand: 0.04, crouch: 0.02, move: 7.5, jump: 12, fireAdd: 0.6, fireMax: 3, recover: 0.6, ...o }),
  shotgun: (o: Partial<SpreadDef> = {}): SpreadDef => ({ base: 3.4, stand: 3.4, crouch: 3.2, move: 1.6, jump: 4, fireAdd: 0.2, fireMax: 1, recover: 0.4, ...o }),
  mg: (o: Partial<SpreadDef> = {}): SpreadDef => ({ base: 0.3, stand: 0.6, crouch: 0.45, move: 6, jump: 10, fireAdd: 0.22, fireMax: 4, recover: 0.5, ...o }),
};

type Def = Omit<WeaponDef, 'headMult' | 'range' | 'equipTime' | 'penetration' | 'recoil'> & Partial<Pick<WeaponDef, 'headMult' | 'range' | 'equipTime' | 'penetration'>> & { recoil: WeaponDef['recoil'] };
const W = (d: Def): WeaponDef => ({ headMult: 4, range: 200, equipTime: 1.0, penetration: 1, ...d });

export const WEAPONS: Record<string, WeaponDef> = Object.fromEntries([
  // ---------------- PISTOLS ----------------
  W({ id: 'vx9', name: 'VX-9', archetype: 'Polymer service pistol (T default). Burst mode on right-click.', category: 'pistol', slot: 'secondary', team: 'T', price: 200, killReward: 300,
    damage: 30, armorPen: 0.47, rangeMod: 0.85, fireInterval: 0.15, auto: false, mag: 20, reserve: 120, reloadTime: 2.2, equipTime: 0.9, speed: 240 * U, spread: SP.pistol({ move: 2.2 }),
    recoil: { pattern: pattern(20, { up: 1.3, climb: 6, sway: 0.4, freq: 4, seed: 11 }), recovery: 14, viewFactor: 0.5 }, burst: { count: 3, interval: 0.055 },
    sound: { pitch: 1.25, body: 0.35, crack: 0.8, decay: 0.12, loud: 0.8 }, model: { len: 0.19, barrel: 0.02, height: 0.13, stock: 0, mag: 'none', scope: false, color: 0x2a2a2a } }),
  W({ id: 'k45s', name: 'K45-S', archetype: 'Suppressed tactical pistol (CT default).', category: 'pistol', slot: 'secondary', team: 'CT', price: 200, killReward: 300,
    damage: 35, armorPen: 0.505, rangeMod: 0.91, fireInterval: 0.17, auto: false, mag: 12, reserve: 24, reloadTime: 2.2, equipTime: 0.9, speed: 240 * U, spread: SP.pistol({ base: 0.08, stand: 0.18 }), silenced: true,
    recoil: { pattern: pattern(12, { up: 1.6, climb: 5, sway: 0.4, freq: 4, seed: 12 }), recovery: 14, viewFactor: 0.5 },
    sound: { pitch: 1.0, body: 0.2, crack: 0.25, decay: 0.08, loud: 0.25 }, model: { len: 0.32, barrel: 0.03, height: 0.14, stock: 0, mag: 'none', scope: false, color: 0x1c1c1c } }),
  W({ id: 'p2k', name: 'P2 Sentinel', archetype: 'Steady duty pistol (CT alternative default).', category: 'pistol', slot: 'secondary', team: 'CT', price: 200, killReward: 300,
    damage: 35, armorPen: 0.505, rangeMod: 0.91, fireInterval: 0.17, auto: false, mag: 13, reserve: 52, reloadTime: 2.2, speed: 240 * U, spread: SP.pistol({ base: 0.1 }),
    recoil: { pattern: pattern(13, { up: 1.5, climb: 5, sway: 0.5, freq: 3, seed: 13 }), recovery: 14, viewFactor: 0.5 },
    sound: { pitch: 1.1, body: 0.4, crack: 0.8, decay: 0.13, loud: 0.85 }, model: { len: 0.2, barrel: 0.022, height: 0.14, stock: 0, mag: 'none', scope: false, color: 0x303236 } }),
  W({ id: 'hammer50', name: 'Hammer .50', archetype: 'Heavy magnum pistol. One-tap headshots, punishing on the move.', category: 'pistol', slot: 'secondary', team: 'any', price: 700, killReward: 300,
    damage: 63, armorPen: 0.932, rangeMod: 0.81, fireInterval: 0.225, auto: false, mag: 7, reserve: 35, reloadTime: 2.2, speed: 230 * U, penetration: 2, spread: SP.pistol({ base: 0.15, stand: 0.3, move: 5, jump: 9, fireAdd: 2.5, fireMax: 6, recover: 0.5 }),
    recoil: { pattern: pattern(7, { up: 3.6, climb: 7, sway: 0.8, freq: 3, seed: 14 }), recovery: 10, viewFactor: 0.6 },
    sound: { pitch: 0.7, body: 1.0, crack: 1.0, decay: 0.3, loud: 1.0 }, model: { len: 0.27, barrel: 0.03, height: 0.16, stock: 0, mag: 'none', scope: false, color: 0x8a8d90 } }),
  W({ id: 'twinhornets', name: 'Twin Hornets', archetype: 'Dual pistols. High volume of fire, weak at range.', category: 'pistol', slot: 'secondary', team: 'any', price: 300, killReward: 300,
    damage: 38, armorPen: 0.575, rangeMod: 0.79, fireInterval: 0.12, auto: false, mag: 30, reserve: 120, reloadTime: 3.8, speed: 240 * U, spread: SP.pistol({ base: 0.3, stand: 0.45, fireAdd: 0.6 }),
    recoil: { pattern: pattern(30, { up: 1.1, climb: 8, sway: 0.7, freq: 5, seed: 15 }), recovery: 12, viewFactor: 0.5 },
    sound: { pitch: 1.15, body: 0.4, crack: 0.8, decay: 0.12, loud: 0.85 }, model: { len: 0.19, barrel: 0.02, height: 0.13, stock: 0, mag: 'none', scope: false, color: 0x5a5d62, dual: true } }),
  W({ id: 'wasp57', name: 'Wasp 5.7', archetype: 'High-capacity armor-piercing pistol (CT).', category: 'pistol', slot: 'secondary', team: 'CT', price: 500, killReward: 300,
    damage: 32, armorPen: 0.911, rangeMod: 0.81, fireInterval: 0.15, auto: false, mag: 20, reserve: 100, reloadTime: 2.2, speed: 240 * U, spread: SP.pistol({ base: 0.12 }),
    recoil: { pattern: pattern(20, { up: 1.4, climb: 6, sway: 0.5, freq: 4, seed: 16 }), recovery: 13, viewFactor: 0.5 },
    sound: { pitch: 1.3, body: 0.3, crack: 0.9, decay: 0.1, loud: 0.8 }, model: { len: 0.21, barrel: 0.02, height: 0.14, stock: 0, mag: 'none', scope: false, color: 0x3c3a33 } }),
  W({ id: 'p25', name: 'P-25 Compact', archetype: 'Cheap armor-piercing compact pistol.', category: 'pistol', slot: 'secondary', team: 'any', price: 300, killReward: 300,
    damage: 38, armorPen: 0.64, rangeMod: 0.85, fireInterval: 0.15, auto: false, mag: 13, reserve: 26, reloadTime: 2.2, speed: 240 * U, spread: SP.pistol({ base: 0.14, fireAdd: 0.9 }),
    recoil: { pattern: pattern(13, { up: 1.8, climb: 5, sway: 0.5, freq: 3, seed: 17 }), recovery: 12, viewFactor: 0.5 },
    sound: { pitch: 1.05, body: 0.45, crack: 0.85, decay: 0.14, loud: 0.85 }, model: { len: 0.18, barrel: 0.022, height: 0.135, stock: 0, mag: 'none', scope: false, color: 0x262628 } }),
  W({ id: 'ironside', name: 'Ironside Revolver', archetype: 'Slow, devastating revolver. Precise first shot only.', category: 'pistol', slot: 'secondary', team: 'any', price: 600, killReward: 300,
    damage: 86, armorPen: 0.932, rangeMod: 0.94, fireInterval: 0.5, auto: false, mag: 8, reserve: 8, reloadTime: 2.3, speed: 220 * U, penetration: 2, spread: SP.pistol({ base: 0.1, stand: 0.15, move: 6, fireAdd: 3, fireMax: 7, recover: 0.6 }),
    recoil: { pattern: pattern(8, { up: 5, climb: 8, sway: 1, freq: 2, seed: 18 }), recovery: 8, viewFactor: 0.6 },
    sound: { pitch: 0.6, body: 1.1, crack: 1.0, decay: 0.35, loud: 1.0 }, model: { len: 0.3, barrel: 0.028, height: 0.15, stock: 0, mag: 'none', scope: false, color: 0x9a9690 } }),
  // ---------------- SMGs ----------------
  W({ id: 'mk5', name: 'MK-5', archetype: 'Classic 9mm submachine gun. Controllable and accurate.', category: 'smg', slot: 'primary', team: 'any', price: 1500, killReward: 600,
    damage: 27, armorPen: 0.625, rangeMod: 0.85, fireInterval: 0.075, auto: true, mag: 30, reserve: 120, reloadTime: 3.0, speed: 235 * U, spread: SP.smg({ base: 0.14 }),
    recoil: { pattern: pattern(30, { up: 0.6, climb: 10, sway: 0.45, freq: 6, seed: 21 }), recovery: 9, viewFactor: 0.5 },
    sound: { pitch: 1.2, body: 0.4, crack: 0.6, decay: 0.08, loud: 0.75 }, model: { len: 0.55, barrel: 0.025, height: 0.17, stock: 0.18, mag: 'curved', scope: false, color: 0x222222 } }),
  W({ id: 'mx7', name: 'MX-7', archetype: 'Compact PDW with fast handling.', category: 'smg', slot: 'primary', team: 'any', price: 1500, killReward: 600,
    damage: 29, armorPen: 0.625, rangeMod: 0.85, fireInterval: 0.08, auto: true, mag: 30, reserve: 120, reloadTime: 3.1, speed: 220 * U, spread: SP.smg(),
    recoil: { pattern: pattern(30, { up: 0.65, climb: 9, sway: 0.5, freq: 5, seed: 22 }), recovery: 9, viewFactor: 0.5 },
    sound: { pitch: 1.35, body: 0.3, crack: 0.65, decay: 0.07, loud: 0.75 }, model: { len: 0.45, barrel: 0.02, height: 0.19, stock: 0.12, mag: 'straight', scope: false, color: 0x2b2b26 } }),
  W({ id: 'stinger10', name: 'Stinger-10', archetype: 'Machine pistol with blistering fire rate (T). Great on the run.', category: 'smg', slot: 'primary', team: 'T', price: 1050, killReward: 600,
    damage: 29, armorPen: 0.575, rangeMod: 0.8, fireInterval: 0.075, auto: true, mag: 30, reserve: 100, reloadTime: 2.6, speed: 240 * U, spread: SP.smg({ base: 0.35, stand: 0.6, move: 1.0 }),
    recoil: { pattern: pattern(30, { up: 0.75, climb: 10, sway: 0.9, freq: 4, seed: 23 }), recovery: 10, viewFactor: 0.5 },
    sound: { pitch: 1.4, body: 0.3, crack: 0.7, decay: 0.06, loud: 0.8 }, model: { len: 0.32, barrel: 0.02, height: 0.18, stock: 0, mag: 'straight', scope: false, color: 0x1e1e1e } }),
  W({ id: 'umx45', name: 'UMX-45', archetype: 'Hard-hitting .45 SMG with heavier recoil.', category: 'smg', slot: 'primary', team: 'any', price: 1200, killReward: 600,
    damage: 35, armorPen: 0.65, rangeMod: 0.85, fireInterval: 0.09, auto: true, mag: 25, reserve: 100, reloadTime: 3.5, speed: 230 * U, spread: SP.smg({ fireAdd: 0.35 }),
    recoil: { pattern: pattern(25, { up: 0.85, climb: 8, sway: 0.6, freq: 5, seed: 24 }), recovery: 9, viewFactor: 0.5 },
    sound: { pitch: 0.95, body: 0.55, crack: 0.6, decay: 0.1, loud: 0.8 }, model: { len: 0.58, barrel: 0.028, height: 0.18, stock: 0.2, mag: 'straight', scope: false, color: 0x2e3029 } }),
  W({ id: 'hornet50', name: 'Hornet P-50', archetype: 'Bullpup PDW with a 50-round top magazine.', category: 'smg', slot: 'primary', team: 'any', price: 2350, killReward: 300,
    damage: 26, armorPen: 0.69, rangeMod: 0.86, fireInterval: 0.07, auto: true, mag: 50, reserve: 100, reloadTime: 3.3, speed: 230 * U, spread: SP.smg({ base: 0.16 }),
    recoil: { pattern: pattern(50, { up: 0.5, climb: 12, sway: 0.5, freq: 7, seed: 25 }), recovery: 9, viewFactor: 0.5 },
    sound: { pitch: 1.3, body: 0.35, crack: 0.6, decay: 0.07, loud: 0.75 }, model: { len: 0.5, barrel: 0.02, height: 0.2, stock: 0, mag: 'top', scope: false, color: 0x3a3a35, bullpup: true } }),
  W({ id: 'pocket9', name: 'Pocket-9', archetype: 'Compact CT machine pistol with high mobility.', category: 'smg', slot: 'primary', team: 'CT', price: 1250, killReward: 600,
    damage: 26, armorPen: 0.6, rangeMod: 0.87, fireInterval: 0.07, auto: true, mag: 30, reserve: 120, reloadTime: 2.1, speed: 240 * U, spread: SP.smg({ base: 0.25, move: 1.1 }),
    recoil: { pattern: pattern(30, { up: 0.65, climb: 9, sway: 0.7, freq: 5, seed: 26 }), recovery: 10, viewFactor: 0.5 },
    sound: { pitch: 1.45, body: 0.25, crack: 0.65, decay: 0.06, loud: 0.75 }, model: { len: 0.38, barrel: 0.02, height: 0.17, stock: 0.1, mag: 'straight', scope: false, color: 0x262626 } }),
  // ---------------- RIFLES ----------------
  W({ id: 'av47', name: 'AV-47', archetype: 'Rugged 7.62 assault rifle (T). One-tap headshot through helmets.', category: 'rifle', slot: 'primary', team: 'T', price: 2700, killReward: 300,
    damage: 36, armorPen: 0.775, rangeMod: 0.98, fireInterval: 0.1, auto: true, mag: 30, reserve: 90, reloadTime: 2.45, speed: 215 * U, penetration: 2, spread: SP.rifle({ base: 0.1, fireAdd: 0.36 }),
    recoil: { pattern: pattern(30, { up: 1.15, climb: 9, sway: 1.15, freq: 7, dir: -1, seed: 31 }), recovery: 8, viewFactor: 0.5 },
    sound: { pitch: 0.8, body: 0.9, crack: 1.0, decay: 0.18, loud: 1.0 }, model: { len: 0.88, barrel: 0.03, height: 0.2, stock: 0.26, mag: 'curved', scope: false, color: 0x6b4a2b } }),
  W({ id: 'cr4', name: 'CR-4 Carbine', archetype: 'Versatile 5.56 carbine (CT). Fast and stable.', category: 'rifle', slot: 'primary', team: 'CT', price: 3100, killReward: 300,
    damage: 33, armorPen: 0.7, rangeMod: 0.97, fireInterval: 0.09, auto: true, mag: 30, reserve: 90, reloadTime: 3.1, speed: 225 * U, penetration: 2, spread: SP.rifle(),
    recoil: { pattern: pattern(30, { up: 0.95, climb: 9, sway: 0.85, freq: 7, dir: 1, seed: 32 }), recovery: 8, viewFactor: 0.5 },
    sound: { pitch: 0.95, body: 0.7, crack: 1.0, decay: 0.15, loud: 0.95 }, model: { len: 0.84, barrel: 0.026, height: 0.2, stock: 0.24, mag: 'straight', scope: false, color: 0x2a2c2e } }),
  W({ id: 'cr4s', name: 'CR-4S Silenced', archetype: 'Suppressed carbine (CT). Quiet, accurate, smaller magazine.', category: 'rifle', slot: 'primary', team: 'CT', price: 2900, killReward: 300,
    damage: 38, armorPen: 0.7, rangeMod: 0.99, fireInterval: 0.1, auto: true, mag: 20, reserve: 80, reloadTime: 3.1, speed: 225 * U, penetration: 2, spread: SP.rifle({ base: 0.06, stand: 0.14 }), silenced: true,
    recoil: { pattern: pattern(20, { up: 0.85, climb: 8, sway: 0.6, freq: 6, dir: 1, seed: 33 }), recovery: 8, viewFactor: 0.5 },
    sound: { pitch: 1.0, body: 0.25, crack: 0.3, decay: 0.08, loud: 0.3 }, model: { len: 1.0, barrel: 0.035, height: 0.2, stock: 0.24, mag: 'straight', scope: false, color: 0x232527 } }),
  W({ id: 'augur', name: 'Augur SR', archetype: 'Scoped bullpup rifle (CT). Zoom on right-click.', category: 'rifle', slot: 'primary', team: 'CT', price: 3300, killReward: 300,
    damage: 28, armorPen: 0.9, rangeMod: 0.98, fireInterval: 0.09, auto: true, mag: 30, reserve: 90, reloadTime: 3.8, speed: 220 * U, scopedSpeed: 150 * U, penetration: 2, spread: SP.rifle(), scopedSpread: SP.rifle({ base: 0.03, stand: 0.06 }), scope: { fovs: [45] },
    recoil: { pattern: pattern(30, { up: 0.9, climb: 9, sway: 0.7, freq: 6, seed: 34 }), recovery: 8, viewFactor: 0.5 },
    sound: { pitch: 1.0, body: 0.6, crack: 0.95, decay: 0.14, loud: 0.95 }, model: { len: 0.72, barrel: 0.026, height: 0.22, stock: 0, mag: 'straight', scope: true, color: 0x4b5a3c, bullpup: true } }),
  W({ id: 'kestrel', name: 'Kestrel 55', archetype: 'Scoped assault rifle (T). Armor-piercing with zoom.', category: 'rifle', slot: 'primary', team: 'T', price: 3000, killReward: 300,
    damage: 30, armorPen: 1.0, rangeMod: 0.98, fireInterval: 0.09, auto: true, mag: 30, reserve: 90, reloadTime: 2.8, speed: 210 * U, scopedSpeed: 150 * U, penetration: 2, spread: SP.rifle(), scopedSpread: SP.rifle({ base: 0.03, stand: 0.06 }), scope: { fovs: [45] },
    recoil: { pattern: pattern(30, { up: 1.0, climb: 9, sway: 0.8, freq: 6, dir: -1, seed: 35 }), recovery: 8, viewFactor: 0.5 },
    sound: { pitch: 0.9, body: 0.7, crack: 0.95, decay: 0.15, loud: 0.95 }, model: { len: 0.86, barrel: 0.03, height: 0.21, stock: 0.25, mag: 'curved', scope: true, color: 0x55503f } }),
  W({ id: 'falcon', name: 'Falcon F1', archetype: 'Budget bullpup rifle (CT). Burst mode on right-click.', category: 'rifle', slot: 'primary', team: 'CT', price: 2050, killReward: 300,
    damage: 30, armorPen: 0.7, rangeMod: 0.96, fireInterval: 0.09, auto: true, mag: 25, reserve: 90, reloadTime: 3.3, speed: 220 * U, spread: SP.rifle({ base: 0.12, stand: 0.25 }), burst: { count: 3, interval: 0.06 },
    recoil: { pattern: pattern(25, { up: 0.9, climb: 8, sway: 0.9, freq: 5, seed: 36 }), recovery: 8, viewFactor: 0.5 },
    sound: { pitch: 1.05, body: 0.6, crack: 0.9, decay: 0.13, loud: 0.9 }, model: { len: 0.76, barrel: 0.024, height: 0.24, stock: 0, mag: 'straight', scope: false, color: 0x2d2f2a, bullpup: true } }),
  W({ id: 'gale', name: 'Gale AR', archetype: 'Budget battle rifle (T) with a 35-round magazine.', category: 'rifle', slot: 'primary', team: 'T', price: 1800, killReward: 300,
    damage: 30, armorPen: 0.775, rangeMod: 0.98, fireInterval: 0.09, auto: true, mag: 35, reserve: 90, reloadTime: 3.0, speed: 215 * U, spread: SP.rifle({ base: 0.14, stand: 0.28 }),
    recoil: { pattern: pattern(35, { up: 0.95, climb: 9, sway: 1.0, freq: 6, seed: 37 }), recovery: 8, viewFactor: 0.5 },
    sound: { pitch: 0.9, body: 0.75, crack: 0.9, decay: 0.15, loud: 0.95 }, model: { len: 0.86, barrel: 0.03, height: 0.2, stock: 0.25, mag: 'curved', scope: false, color: 0x5d5a4a } }),
  // ---------------- SNIPERS ----------------
  W({ id: 'longbow', name: 'Longbow AW', archetype: 'Bolt-action magnum sniper. One shot to the body kills.', category: 'sniper', slot: 'primary', team: 'any', price: 4750, killReward: 100,
    damage: 115, armorPen: 0.975, rangeMod: 0.99, fireInterval: 1.45, auto: false, mag: 5, reserve: 30, reloadTime: 3.7, equipTime: 1.2, speed: 200 * U, scopedSpeed: 100 * U, penetration: 3,
    spread: SP.sniperUnscoped(), scopedSpread: SP.sniperScoped(), scope: { fovs: [40, 10] },
    recoil: { pattern: pattern(5, { up: 4, climb: 5, sway: 0, freq: 1, seed: 41 }), recovery: 6, viewFactor: 0.7 },
    sound: { pitch: 0.55, body: 1.3, crack: 1.0, decay: 0.45, loud: 1.0 }, model: { len: 1.15, barrel: 0.03, height: 0.2, stock: 0.3, mag: 'straight', scope: true, color: 0x3f5a3a } }),
  W({ id: 'ranger', name: 'Ranger SSG', archetype: 'Lightweight scout sniper. Accurate while airborne at apex.', category: 'sniper', slot: 'primary', team: 'any', price: 1700, killReward: 300,
    damage: 88, armorPen: 0.85, rangeMod: 0.98, fireInterval: 1.25, auto: false, mag: 10, reserve: 90, reloadTime: 3.7, speed: 230 * U, scopedSpeed: 230 * U, penetration: 2,
    spread: SP.sniperUnscoped({ base: 2.5, stand: 2.5 }), scopedSpread: SP.sniperScoped({ jump: 4 }), scope: { fovs: [40, 15] },
    recoil: { pattern: pattern(10, { up: 2.5, climb: 10, sway: 0, freq: 1, seed: 42 }), recovery: 7, viewFactor: 0.7 },
    sound: { pitch: 0.75, body: 0.9, crack: 1.0, decay: 0.3, loud: 0.95 }, model: { len: 1.05, barrel: 0.025, height: 0.18, stock: 0.28, mag: 'straight', scope: true, color: 0x2a2a2a } }),
  W({ id: 'tyrant', name: 'Tyrant A-20', archetype: 'Semi-automatic marksman rifle (T).', category: 'sniper', slot: 'primary', team: 'T', price: 5000, killReward: 300,
    damage: 80, armorPen: 0.825, rangeMod: 0.98, fireInterval: 0.25, auto: true, mag: 20, reserve: 90, reloadTime: 4.7, speed: 215 * U, scopedSpeed: 120 * U, penetration: 2.5,
    spread: SP.sniperUnscoped({ base: 2.5 }), scopedSpread: SP.sniperScoped({ fireAdd: 0.5 }), scope: { fovs: [40, 15] },
    recoil: { pattern: pattern(20, { up: 1.8, climb: 20, sway: 0.3, freq: 3, seed: 43 }), recovery: 7, viewFactor: 0.6 },
    sound: { pitch: 0.7, body: 1.0, crack: 1.0, decay: 0.28, loud: 1.0 }, model: { len: 1.05, barrel: 0.03, height: 0.22, stock: 0.28, mag: 'straight', scope: true, color: 0x4a4436 } }),
  W({ id: 'warden', name: 'Warden S-20', archetype: 'Semi-automatic marksman rifle (CT).', category: 'sniper', slot: 'primary', team: 'CT', price: 5000, killReward: 300,
    damage: 80, armorPen: 0.825, rangeMod: 0.98, fireInterval: 0.25, auto: true, mag: 20, reserve: 90, reloadTime: 3.1, speed: 215 * U, scopedSpeed: 120 * U, penetration: 2.5,
    spread: SP.sniperUnscoped({ base: 2.5 }), scopedSpread: SP.sniperScoped({ fireAdd: 0.5 }), scope: { fovs: [40, 15] },
    recoil: { pattern: pattern(20, { up: 1.8, climb: 20, sway: 0.3, freq: 3, seed: 44 }), recovery: 7, viewFactor: 0.6 },
    sound: { pitch: 0.72, body: 1.0, crack: 1.0, decay: 0.28, loud: 1.0 }, model: { len: 1.0, barrel: 0.03, height: 0.22, stock: 0.26, mag: 'straight', scope: true, color: 0x22262a } }),
  // ---------------- SHOTGUNS ----------------
  W({ id: 'breacher', name: 'Breacher P12', archetype: 'Pump-action shotgun. Lethal up close.', category: 'shotgun', slot: 'primary', team: 'any', price: 1050, killReward: 900,
    damage: 26, pellets: 9, armorPen: 0.5, rangeMod: 0.7, range: 30, fireInterval: 0.88, auto: false, mag: 8, reserve: 32, reloadTime: 0.5, shellReload: true, speed: 220 * U, spread: SP.shotgun({ base: 3.2 }),
    recoil: { pattern: pattern(8, { up: 3.5, climb: 8, sway: 0.5, freq: 2, seed: 51 }), recovery: 8, viewFactor: 0.7 },
    sound: { pitch: 0.65, body: 1.2, crack: 0.8, decay: 0.3, loud: 1.0 }, model: { len: 0.95, barrel: 0.035, height: 0.18, stock: 0.25, mag: 'tube', scope: false, color: 0x3b2f24 } }),
  W({ id: 'riot', name: 'Riot XM', archetype: 'Semi-automatic combat shotgun.', category: 'shotgun', slot: 'primary', team: 'any', price: 2000, killReward: 900,
    damage: 20, pellets: 6, armorPen: 0.8, rangeMod: 0.7, range: 35, fireInterval: 0.35, auto: true, mag: 7, reserve: 32, reloadTime: 0.45, shellReload: true, speed: 215 * U, spread: SP.shotgun({ base: 2.6 }),
    recoil: { pattern: pattern(7, { up: 2.8, climb: 7, sway: 0.6, freq: 2, seed: 52 }), recovery: 8, viewFactor: 0.6 },
    sound: { pitch: 0.7, body: 1.1, crack: 0.8, decay: 0.25, loud: 1.0 }, model: { len: 0.98, barrel: 0.035, height: 0.2, stock: 0.25, mag: 'tube', scope: false, color: 0x262626 } }),
  W({ id: 'sawback', name: 'Sawback', archetype: 'Magazine-fed tactical shotgun (CT). Huge damage, tiny mag.', category: 'shotgun', slot: 'primary', team: 'CT', price: 1300, killReward: 900,
    damage: 30, pellets: 8, armorPen: 0.75, rangeMod: 0.45, range: 22, fireInterval: 0.85, auto: false, mag: 5, reserve: 32, reloadTime: 2.5, speed: 225 * U, spread: SP.shotgun({ base: 2.8 }),
    recoil: { pattern: pattern(5, { up: 4, climb: 5, sway: 0.5, freq: 2, seed: 53 }), recovery: 8, viewFactor: 0.7 },
    sound: { pitch: 0.6, body: 1.2, crack: 0.7, decay: 0.3, loud: 1.0 }, model: { len: 0.7, barrel: 0.04, height: 0.22, stock: 0.15, mag: 'straight', scope: false, color: 0x2c2c2c } }),
  // ---------------- MACHINE GUNS ----------------
  W({ id: 'bulwark', name: 'Bulwark HMG', archetype: 'Heavy machine gun. Recoil settles into a laser during sustained fire.', category: 'mg', slot: 'primary', team: 'any', price: 1700, killReward: 300,
    damage: 35, armorPen: 0.71, rangeMod: 0.97, fireInterval: 0.057, auto: true, mag: 150, reserve: 300, reloadTime: 5.7, speed: 150 * U, penetration: 2, spread: SP.mg({ fireAdd: 0.3, fireMax: 3, recover: 0.6 }),
    recoil: { pattern: pattern(150, { up: 1.0, climb: 10, sway: 0.5, freq: 12, seed: 61, late: 0.02 }), recovery: 7, viewFactor: 0.5 },
    sound: { pitch: 0.85, body: 0.9, crack: 0.9, decay: 0.12, loud: 1.0 }, model: { len: 1.0, barrel: 0.035, height: 0.24, stock: 0.25, mag: 'drum', scope: false, color: 0x333333 } }),
  W({ id: 'atlas', name: 'Atlas LMG', archetype: 'Belt-fed light machine gun.', category: 'mg', slot: 'primary', team: 'any', price: 5200, killReward: 300,
    damage: 32, armorPen: 0.8, rangeMod: 0.97, fireInterval: 0.08, auto: true, mag: 100, reserve: 200, reloadTime: 5.7, speed: 195 * U, penetration: 2, spread: SP.mg(),
    recoil: { pattern: pattern(100, { up: 0.9, climb: 12, sway: 0.8, freq: 9, seed: 62 }), recovery: 7, viewFactor: 0.5 },
    sound: { pitch: 0.9, body: 0.85, crack: 0.9, decay: 0.13, loud: 1.0 }, model: { len: 1.02, barrel: 0.032, height: 0.24, stock: 0.26, mag: 'drum', scope: false, color: 0x3a3d33 } }),
  // ---------------- MELEE (knife style is cosmetic only) ----------------
  W({ id: 'knife', name: 'Knife', archetype: 'Close-quarters blade. Primary slash, secondary heavy stab; backstabs are lethal.', category: 'knife', slot: 'melee', team: 'any', price: 0, killReward: 1500,
    damage: 40, armorPen: 0.85, rangeMod: 1, range: 1.9, headMult: 1, fireInterval: 0.4, auto: true, mag: 0, reserve: 0, reloadTime: 0, equipTime: 0.6, speed: 250 * U, penetration: 0, spread: SP.pistol({ base: 0, stand: 0, move: 0, jump: 0, fireAdd: 0 }),
    recoil: { pattern: [[0, 0]], recovery: 10, viewFactor: 0 },
    sound: { pitch: 1.5, body: 0.1, crack: 0.2, decay: 0.1, loud: 0.2 }, model: { len: 0.26, barrel: 0, height: 0.04, stock: 0, mag: 'none', scope: false, color: 0xaaaaaa } }),
  // ---------------- BOMB ----------------
  W({ id: 'charge', name: 'Demolition Charge', archetype: 'Plant at a bombsite. Hold fire while standing in a site.', category: 'bomb', slot: 'bomb', team: 'T', price: 0, killReward: 0,
    damage: 0, armorPen: 1, rangeMod: 1, fireInterval: 0.2, auto: true, mag: 0, reserve: 0, reloadTime: 0, speed: 250 * U, spread: SP.pistol(), recoil: { pattern: [[0, 0]], recovery: 10, viewFactor: 0 },
    sound: { pitch: 1, body: 0, crack: 0, decay: 0.1, loud: 0 }, model: { len: 0.25, barrel: 0, height: 0.1, stock: 0, mag: 'none', scope: false, color: 0x5b4a2a } }),
].map((w) => [w.id, w]));

export interface GrenadeDef { id: GrenadeType; name: string; price: number; team: 'T' | 'CT' | 'any'; max: number; fuse: number; killReward: number; color: number }
export const GRENADES: Record<GrenadeType, GrenadeDef> = {
  he: { id: 'he', name: 'Frag Grenade', price: 300, team: 'any', max: 1, fuse: 1.6, killReward: 300, color: 0x3d5a2a },
  flash: { id: 'flash', name: 'Flashbang', price: 200, team: 'any', max: 2, fuse: 1.6, killReward: 300, color: 0x8a8f96 },
  smoke: { id: 'smoke', name: 'Smoke Grenade', price: 300, team: 'any', max: 1, fuse: 1.4, killReward: 300, color: 0x6c7a8a },
  molotov: { id: 'molotov', name: 'Firebomb', price: 400, team: 'T', max: 1, fuse: 2.0, killReward: 300, color: 0x7a3d1a },
  incendiary: { id: 'incendiary', name: 'Incendiary', price: 500, team: 'CT', max: 1, fuse: 2.0, killReward: 300, color: 0x8a4a1a },
  decoy: { id: 'decoy', name: 'Decoy', price: 50, team: 'any', max: 1, fuse: 1.6, killReward: 300, color: 0x4a4a4a },
};
export const MAX_GRENADES = 4;
export const GRENADE_ORDER: GrenadeType[] = ['he', 'flash', 'smoke', 'molotov', 'incendiary', 'decoy'];

export const EQUIPMENT = {
  kevlar: { id: 'kevlar', name: 'Kevlar Vest', price: 650 },
  helmet: { id: 'helmet', name: 'Kevlar + Helmet', price: 1000 },
  defuser: { id: 'defuser', name: 'Defuse Kit', price: 400 },
};

export const teamAllowed = (team: 'T' | 'CT' | 'any', t: Team) => team === 'any' || (team === 'T' ? t === Team.T : t === Team.CT);

/** Buy-menu layout (category -> item ids). */
export const BUY_MENU: { label: string; items: string[] }[] = [
  { label: 'Pistols', items: ['vx9', 'k45s', 'p2k', 'p25', 'twinhornets', 'wasp57', 'hammer50', 'ironside'] },
  { label: 'SMGs', items: ['stinger10', 'pocket9', 'mk5', 'mx7', 'umx45', 'hornet50'] },
  { label: 'Rifles', items: ['gale', 'falcon', 'av47', 'cr4', 'cr4s', 'kestrel', 'augur'] },
  { label: 'Snipers', items: ['ranger', 'longbow', 'tyrant', 'warden'] },
  { label: 'Heavy', items: ['breacher', 'riot', 'sawback', 'bulwark', 'atlas'] },
  { label: 'Gear', items: ['kevlar', 'helmet', 'defuser'] },
  { label: 'Grenades', items: ['he', 'flash', 'smoke', 'molotov', 'incendiary', 'decoy'] },
];

export function itemPrice(id: string): number {
  if (WEAPONS[id]) return WEAPONS[id].price;
  if ((GRENADES as any)[id]) return (GRENADES as any)[id].price;
  if ((EQUIPMENT as any)[id]) return (EQUIPMENT as any)[id].price;
  return Infinity;
}
export function itemName(id: string): string {
  return WEAPONS[id]?.name ?? (GRENADES as any)[id]?.name ?? (EQUIPMENT as any)[id]?.name ?? id;
}
