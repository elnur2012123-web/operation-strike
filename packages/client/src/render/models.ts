import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { WEAPONS, GRENADES, Team } from '@os/shared';
import { fbm, noiseField } from './textures';

// ------------------------------------------------------------------------------------------ materials
const matCache = new Map<string, THREE.Material>();
const M = (key: string, make: () => THREE.Material) => { let m = matCache.get(key); if (!m) matCache.set(key, (m = make())); return m; };

/** Small tileable detail texture (albedo variation + normal) used by all gun/gear materials. */
function detailTex(seed: number, kind: 'metal' | 'poly' | 'wood' | 'cloth' | 'knit'): { map: THREE.Texture; normal: THREE.Texture } {
  const S = 128; const c = document.createElement('canvas'); c.width = c.height = S; const n = document.createElement('canvas'); n.width = n.height = S;
  const g = c.getContext('2d')!, gn = n.getContext('2d')!; const img = g.createImageData(S, S), nimg = gn.createImageData(S, S);
  const f = fbm(seed, 4, 4), grain = noiseField(64, seed + 3); const h = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S; let val: number;
    if (kind === 'wood') val = 0.55 + 0.25 * Math.sin((v * 2 + f(u, v) * 1.5) * Math.PI * 10) + grain(u * 0.2, v) * 0.15;
    else if (kind === 'cloth') val = 0.55 + ((x + y) % 4 < 2 ? 0.08 : -0.08) + f(u, v) * 0.3;
    else if (kind === 'knit') val = 0.5 + Math.sin(x * 1.6) * 0.15 * Math.sin(y * 0.8) + f(u, v) * 0.2;
    else if (kind === 'poly') val = 0.5 + grain(u, v) * 0.25 + f(u, v) * 0.15;
    else val = 0.5 + (grain(u * 4, v * 0.25) - 0.5) * 0.35 + f(u, v) * 0.2;
    h[y * S + x] = val; const i = (y * S + x) * 4; const k = 200 + (val - 0.5) * 90;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = Math.max(0, Math.min(255, k)); img.data[i + 3] = 255;
  }
  const at = (x: number, y: number) => h[((y + S) % S) * S + ((x + S) % S)];
  const str = kind === 'metal' ? 1.2 : kind === 'wood' ? 1.0 : 3;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * str, dy = (at(x, y + 1) - at(x, y - 1)) * str; const l = Math.hypot(dx, dy, 1); const i = (y * S + x) * 4;
    nimg.data[i] = (-dx / l * 0.5 + 0.5) * 255; nimg.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; nimg.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; nimg.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); gn.putImageData(nimg, 0, 0);
  const map = new THREE.CanvasTexture(c), normal = new THREE.CanvasTexture(n);
  for (const t of [map, normal]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(8, 8); }
  map.colorSpace = THREE.SRGBColorSpace;
  return { map, normal };
}
const tex = new Map<string, { map: THREE.Texture; normal: THREE.Texture }>();
const T = (kind: 'metal' | 'poly' | 'wood' | 'cloth' | 'knit') => { let t = tex.get(kind); if (!t) tex.set(kind, (t = detailTex(kind.length * 17, kind))); return t; };
const std = (color: number, metal: number, rough: number, kind: 'metal' | 'poly' | 'wood' | 'cloth' | 'knit', ns = 0.5) => { const t = T(kind); return new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough, map: t.map, normalMap: t.normal, normalScale: new THREE.Vector2(ns, ns) }); };
const steel = () => M('steel', () => std(0x2e3135, 0.82, 0.42, 'metal', 0.35));
const darkSteel = () => M('darksteel', () => std(0x1d1f22, 0.75, 0.5, 'metal', 0.4));
const bore = () => M('bore', () => new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.9 }));
const polymer = (c = 0x1e1f21) => M('poly' + c, () => std(c, 0.05, 0.7, 'poly', 0.6));
const wood = (c = 0x7a4522) => M('wood' + c, () => std(c, 0.0, 0.5, 'wood', 0.3));
const brass = () => M('brass', () => new THREE.MeshStandardMaterial({ color: 0xc9a040, metalness: 1, roughness: 0.3 }));
const glass = () => M('glass', () => new THREE.MeshPhysicalMaterial({ color: 0x1a3550, metalness: 0.2, roughness: 0.02, clearcoat: 1, emissive: 0x081420 }));
const rubber = () => M('rubber', () => std(0x141414, 0, 0.9, 'poly', 0.8));

// ------------------------------------------------------------------------------------------ geometry helpers
type Pt = [number, number];
/** Arc points (for rounded profiles). */
const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = 6): Pt[] => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * (i / n); return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as Pt; });
/**
 * Extrudes a side-profile polygon (u = forward toward the muzzle, v = up) into a beveled solid,
 * oriented with the muzzle toward -Z and centred on X.
 */
function prof(pts: Pt[], width: number, mat: THREE.Material, bevel = 0.0035, holes: Pt[][] = []): THREE.Mesh {
  const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]); for (const p of pts.slice(1)) s.lineTo(p[0], p[1]); s.closePath();
  for (const hp of holes) { const p = new THREE.Path(); p.moveTo(hp[0][0], hp[0][1]); for (const q of hp.slice(1)) p.lineTo(q[0], q[1]); p.closePath(); s.holes.push(p); }
  const w = Math.max(0.001, width - bevel * 2);
  const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4 });
  g.rotateY(Math.PI / 2); g.translate(-w / 2, 0, 0);
  const m = new THREE.Mesh(g, mat); m.castShadow = true; return m;
}
const rrect = (u0: number, v0: number, u1: number, v1: number, r: number): Pt[] => [...arc(u1 - r, v0 + r, r, -Math.PI / 2, 0, 3), ...arc(u1 - r, v1 - r, r, 0, Math.PI / 2, 3), ...arc(u0 + r, v1 - r, r, Math.PI / 2, Math.PI, 3), ...arc(u0 + r, v0 + r, r, Math.PI, Math.PI * 1.5, 3)];
/** Cylinder along the gun axis from u0 to u1 at height v. */
function tube(r0: number, r1: number, u0: number, u1: number, v: number, mat: THREE.Material, x = 0, seg = 16): THREE.Mesh {
  const g = new THREE.CylinderGeometry(r1, r0, Math.abs(u1 - u0), seg); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat); m.position.set(x, v, -(u0 + u1) / 2); m.castShadow = true; return m;
}
function rbox(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, r = 0.004): THREE.Mesh {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.2, h / 2.2, d / 2.2)), mat); m.position.set(x, y, z); m.castShadow = true; return m;
}
/** Picatinny rail with cross-slots. */
function rail(u0: number, u1: number, v: number, g: THREE.Group, x = 0, side = false) {
  const len = u1 - u0; const base = rbox(side ? 0.008 : 0.022, side ? 0.022 : 0.008, len, darkSteel(), x, v, -(u0 + u1) / 2, 0.002); g.add(base);
  const n = Math.floor(len / 0.01);
  for (let i = 0; i < n; i++) { const t = rbox(side ? 0.004 : 0.024, side ? 0.024 : 0.004, 0.0055, darkSteel(), x + (side ? Math.sign(x) * 0.005 : 0), v + (side ? 0 : 0.005), -(u0 + 0.005 + i * 0.01), 0.001); g.add(t); }
}
const anchor = (g: THREE.Object3D, name: string, u: number, v: number, x = 0) => { const o = new THREE.Object3D(); o.name = name; o.position.set(x, v, -u); g.add(o); return o; };

export interface WeaponModel { root: THREE.Group; muzzle: THREE.Object3D; mag?: THREE.Object3D; skinned: THREE.Mesh[]; ejection: THREE.Object3D; charm?: THREE.Object3D; stickers: THREE.Object3D[]; gripR: THREE.Object3D; gripL: THREE.Object3D }

const WOODEN = new Set(['av47', 'gale', 'breacher']);
const modelCache = new Map<string, THREE.Group>();

/**
 * Builds (or clones from cache) a detailed weapon model. Local space: pistol grip near the origin,
 * muzzle toward -Z. `skin` replaces the finish on body parts (purely cosmetic).
 */
export function buildWeapon(id: string, skin?: THREE.Material, knifeStyle = 'classic'): WeaponModel {
  const key = `${id}|${(skin as any)?.userData?.key ?? (skin ? skin.uuid : '')}|${id === 'knife' ? knifeStyle : ''}`;
  let proto = modelCache.get(key);
  if (!proto) { proto = buildFresh(id, skin, knifeStyle); modelCache.set(key, proto); if (modelCache.size > 120) modelCache.delete(modelCache.keys().next().value!); }
  const root = proto.clone(true);
  const get = (n: string) => root.getObjectByName(n) ?? root;
  const stickers = [0, 1, 2, 3].map((i) => root.getObjectByName('sticker' + i)).filter(Boolean) as THREE.Object3D[];
  const skinned: THREE.Mesh[] = []; root.traverse((o) => { if (o.userData.skinned) skinned.push(o as THREE.Mesh); });
  const wm: WeaponModel = { root, muzzle: get('muzzle'), ejection: get('ejection'), gripR: get('gripR'), gripL: get('gripL'), mag: root.getObjectByName('mag') ?? undefined, charm: root.getObjectByName('charm') ?? undefined, stickers, skinned };
  root.userData.muzzle = wm.muzzle; root.userData.gripR = wm.gripR; root.userData.gripL = wm.gripL;
  return wm;
}

function buildFresh(id: string, skin: THREE.Material | undefined, knifeStyle: string): THREE.Group {
  const g = new THREE.Group(); g.name = 'weapon_' + id;
  const S = <T extends THREE.Mesh>(m: T): T => { if (skin) m.material = skin; m.userData.skinned = true; return m; };
  if ((GRENADES as any)[id]) { buildGrenade(g, id); return g; }
  if (id === 'charge') { buildCharge(g); return g; }
  if (id === 'knife') { buildKnife(g, knifeStyle, skin); return g; }
  const def = WEAPONS[id]; const md = def.model;
  const furn = WOODEN.has(id) ? wood(id === 'breacher' ? 0x5a3418 : 0x7a4522) : md.color === 0x2a2a2a || md.color === 0x222222 || md.color < 0x303030 ? polymer() : polymer(new THREE.Color(md.color).multiplyScalar(0.85).getHex());
  if (def.category === 'pistol') { buildPistol(g, id, md.dual ? 0 : 0, furn, S); if (md.dual) { const g2 = new THREE.Group(); buildPistol(g2, id, 0, furn, S); g2.position.x = -0.2; g2.traverse((o) => { if (o.name) o.name += '_2'; }); g.add(g2); } return g; }
  buildLongGun(g, id, furn, S);
  return g;
}

function buildPistol(g: THREE.Group, id: string, _x: number, furn: THREE.Material, S: (m: THREE.Mesh) => THREE.Mesh) {
  const def = WEAPONS[id]; const L = def.model.len; const heavy = id === 'hammer50';
  if (id === 'ironside') {
    // revolver: frame, fluted cylinder, barrel with top rib, hammer, wooden grip
    g.add(S(prof([[-0.04, 0.01], [-0.04, 0.05], [0.02, 0.06], [0.05, 0.06], [0.05, 0.01], [0.03, -0.01], [0.0, -0.01]], 0.026, steel())));
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.055, 6), steel()); cyl.rotation.x = Math.PI / 2; cyl.position.set(0, 0.035, -0.025); g.add(cyl);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; const f = tube(0.004, 0.004, 0.0, 0.05, 0.035 + Math.sin(a) * 0.024, darkSteel(), Math.cos(a) * 0.024, 6); g.add(f); }
    g.add(S(tube(0.011, 0.011, 0.05, L, 0.045, steel())), rbox(0.008, 0.01, L - 0.05, steel(), 0, 0.058, -(0.05 + L) / 2, 0.003), tube(0.007, 0.007, L - 0.001, L + 0.001, 0.045, bore()));
    g.add(rbox(0.006, 0.02, 0.015, steel(), 0, 0.065, 0.045, 0.002));
    const grip = prof([[-0.035, 0.01], [-0.005, 0.01], [-0.02, -0.08], [-0.06, -0.085], [-0.06, -0.06]], 0.032, wood(0x5a3a1e), 0.006); g.add(grip);
    g.add(prof([[0.0, -0.01], [0.035, -0.01], [0.03, -0.035], [0.005, -0.035]], 0.008, steel(), 0.002, [[[0.008, -0.014], [0.028, -0.014], [0.024, -0.03], [0.01, -0.03]]]));
    anchor(g, 'muzzle', L + 0.01, 0.045); anchor(g, 'gripR', -0.03, -0.035); anchor(g, 'gripL', -0.02, -0.045, -0.015); anchor(g, 'ejection', 0.0, 0.04, 0.02); anchor(g, 'charm', -0.05, -0.08, 0.02);
    return;
  }
  const sh = heavy ? 0.042 : 0.032, top = 0.055, slideBot = top - sh, w = heavy ? 0.032 : 0.026;
  // slide with front chamfer and rear serrations
  const slide = S(prof([[-0.035, slideBot], [-0.035, top - 0.004], [-0.03, top], [L - 0.04, top], [L - 0.025, top - 0.008], [L - 0.025, slideBot]], w, steel(), 0.003));
  g.add(slide);
  for (let i = 0; i < 7; i++) for (const sx of [-1, 1]) g.add(rbox(0.002, sh * 0.7, 0.002, darkSteel(), sx * (w / 2 + 0.0002), slideBot + sh * 0.5, 0.025 - i * 0.005, 0.0005));
  if (heavy) for (let i = 0; i < 3; i++) g.add(rbox(w + 0.002, 0.006, 0.012, darkSteel(), 0, top - 0.008, -(L * 0.55 + i * 0.022), 0.002));
  // barrel & muzzle
  g.add(tube(0.008, 0.008, L - 0.03, L - 0.022, slideBot + sh * 0.55, steel()), tube(0.0055, 0.0055, L - 0.0225, L - 0.021, slideBot + sh * 0.55, bore()));
  if (def.silenced) g.add(S(tube(0.016, 0.016, L - 0.02, L + 0.13, slideBot + sh * 0.55, polymer(0x161616), 0, 20)));
  // frame with dust cover, rail and trigger guard (hole)
  const fb = slideBot;
  g.add(prof([[-0.03, fb], [L - 0.03, fb], [L - 0.03, fb - 0.016], [0.07, fb - 0.018], [0.068, fb - 0.045], [0.06, fb - 0.052], [0.012, fb - 0.05], [0.0, fb - 0.03], [-0.03, fb - 0.012]], w - 0.004, furn, 0.003,
    [[[0.016, fb - 0.024], [0.056, fb - 0.024], [0.058, fb - 0.04], [0.05, fb - 0.045], [0.022, fb - 0.044], [0.016, fb - 0.036]]]));
  for (let i = 0; i < 3; i++) g.add(rbox(w - 0.002, 0.003, 0.004, darkSteel(), 0, fb - 0.018, -(L * 0.6 + i * 0.008), 0.001));
  g.add(rbox(0.004, 0.016, 0.004, darkSteel(), 0, fb - 0.032, -0.028, 0.0015)); // trigger
  // grip with texture plates and magazine baseplate
  const grip = prof([[-0.032, fb - 0.012], [0.004, fb - 0.03], [-0.012, fb - 0.12], [-0.052, fb - 0.118], [-0.048, fb - 0.04]], w + 0.002, furn, 0.005);
  g.add(grip);
  g.add(rbox(w + 0.004, 0.008, 0.042, darkSteel(), 0, fb - 0.122, 0.03, 0.002));
  // sights
  g.add(rbox(0.004, 0.006, 0.006, darkSteel(), 0, top + 0.003, -(L - 0.05), 0.001), rbox(0.006, 0.007, 0.006, darkSteel(), -0.005, top + 0.0035, 0.022, 0.001), rbox(0.006, 0.007, 0.006, darkSteel(), 0.005, top + 0.0035, 0.022, 0.001));
  g.add(rbox(0.002, 0.004, 0.003, M('dot', () => new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x88ff88, emissiveIntensity: 0.6 })), 0, top + 0.007, -(L - 0.05), 0.0005));
  g.add(rbox(0.008, 0.006, 0.014, darkSteel(), w / 2, top - 0.012, -0.01, 0.002)); // ejection port detail
  anchor(g, 'muzzle', def.silenced ? L + 0.14 : L - 0.02, slideBot + sh * 0.55); anchor(g, 'gripR', -0.02, fb - 0.06); anchor(g, 'gripL', -0.012, fb - 0.075, -0.018);
  anchor(g, 'ejection', 0.03, top - 0.01, 0.015); anchor(g, 'charm', -0.045, fb - 0.11, 0.015);
}

function buildLongGun(g: THREE.Group, id: string, furn: THREE.Material, S: (m: THREE.Mesh) => THREE.Mesh) {
  const def = WEAPONS[id]; const md = def.model; const cat = def.category;
  const bull = !!md.bullpup; const L = md.len; const W = 0.044;
  const stockLen = bull ? 0 : md.stock; const muzzleU = L - stockLen - 0.08;
  const recRear = bull ? -0.3 : -0.08, recFront = bull ? 0.16 : cat === 'smg' ? 0.16 : cat === 'shotgun' ? 0.18 : 0.22;
  const recTop = 0.065, recBot = -0.012, boreV = 0.038;
  const ak = id === 'av47' || id === 'gale' || id === 'kestrel';
  // ---------------- receiver (upper + lower with magwell)
  const magU = bull ? -0.16 : 0.085;
  g.add(S(prof([[recRear, recBot + 0.01], [recRear, recTop - 0.01], [recRear + 0.015, recTop], [recFront, recTop], [recFront + 0.01, recTop - 0.012], [recFront + 0.01, recBot + 0.006], [magU + 0.045, recBot], [magU + 0.04, recBot - 0.03], [magU - 0.03, recBot - 0.03], [magU - 0.035, recBot], [recRear + 0.02, recBot - 0.004]], W, ak ? steel() : darkSteel(), 0.004)));
  if (ak) g.add(rbox(W * 0.7, 0.018, recFront - recRear - 0.04, steel(), 0, recTop + 0.004, -(recRear + recFront) / 2 + 0.01, 0.006)); // AK dust cover
  else if (cat !== 'shotgun') rail(recRear + 0.02, recFront, recTop + 0.005, g);
  g.add(rbox(0.004, 0.02, 0.06, bore(), W / 2 + 0.001, recTop - 0.022, -(recFront - 0.07), 0.002)); // ejection port
  g.add(rbox(0.012, 0.01, 0.018, darkSteel(), W / 2 + 0.008, recTop - 0.02, -(recFront - 0.035), 0.003)); // charging handle
  // pistol grip & trigger guard
  const gu = bull ? 0.02 : 0.0;
  g.add(prof([[gu - 0.03, recBot], [gu + 0.004, recBot], [gu - 0.012, recBot - 0.105], [gu - 0.05, recBot - 0.1], [gu - 0.036, recBot - 0.01]], 0.032, polymer(), 0.006));
  g.add(prof([[gu + 0.0, recBot], [gu + 0.075, recBot], [gu + 0.07, recBot - 0.034], [gu + 0.004, recBot - 0.034]], 0.008, darkSteel(), 0.002, [[[gu + 0.01, recBot - 0.006], [gu + 0.065, recBot - 0.006], [gu + 0.062, recBot - 0.026], [gu + 0.012, recBot - 0.026]]]));
  g.add(rbox(0.004, 0.018, 0.004, darkSteel(), 0, recBot - 0.012, -(gu + 0.03), 0.0015));
  // ---------------- magazine
  const mag = new THREE.Group(); mag.name = 'mag';
  if (md.mag === 'curved') { const c = ak ? 0.06 : 0.025; mag.add(S(prof([[magU - 0.028, 0], [magU + 0.028, 0], [magU + 0.03 + c, -0.16], [magU - 0.025 + c * 1.1, -0.165]], 0.026, ak ? M('akmag', () => std(0x5a3220, 0.1, 0.55, 'poly', 0.5)) : darkSteel(), 0.004))); for (let i = 0; i < 4; i++) mag.add(rbox(0.028, 0.004, 0.058, darkSteel(), 0, -0.03 - i * 0.034, -(magU + c * (0.2 + i * 0.2)), 0.001)); }
  else if (md.mag === 'straight') mag.add(S(prof([[magU - 0.026, 0], [magU + 0.026, 0], [magU + 0.028, cat === 'smg' ? -0.13 : cat === 'sniper' ? -0.07 : -0.11], [magU - 0.024, cat === 'smg' ? -0.13 : cat === 'sniper' ? -0.07 : -0.11]], 0.024, darkSteel(), 0.004)));
  else if (md.mag === 'drum') { const d = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.07, 24), darkSteel()); d.rotation.z = Math.PI / 2; d.position.set(0, -0.08, -magU); mag.add(d, rbox(0.072, 0.04, 0.05, darkSteel(), 0, -0.01, -magU, 0.006)); }
  else if (md.mag === 'top') mag.add(S(rbox(0.05, 0.03, recFront - recRear - 0.04, M('topmag', () => new THREE.MeshPhysicalMaterial({ color: 0x3a3a30, roughness: 0.25, transmission: 0.2, metalness: 0 })), 0, recTop + 0.02 - recBot, -(recRear + recFront) / 2, 0.01)));
  mag.position.y = md.mag === 'top' ? 0 : recBot - 0.0;
  if (md.mag !== 'tube' && md.mag !== 'none') g.add(mag);
  // ---------------- handguard / forend
  const hgU0 = recFront + 0.005; const hgLen = cat === 'sniper' ? (muzzleU - hgU0) * 0.55 : cat === 'shotgun' ? 0.2 : bull ? 0.12 : (muzzleU - hgU0) * (cat === 'smg' ? 0.55 : 0.58);
  const hgU1 = hgU0 + hgLen;
  if (ak) {
    g.add(S(prof([[hgU0, boreV - 0.02], [hgU0, boreV + 0.012], [hgU1, boreV + 0.008], [hgU1, boreV - 0.022], [hgU1 - 0.02, boreV - 0.035], [hgU0 + 0.01, boreV - 0.04]], 0.05, furn, 0.008)));
    g.add(tube(0.011, 0.011, hgU0, hgU1 + 0.03, boreV + 0.026, steel()), S(prof([[hgU0, boreV + 0.016], [hgU1, boreV + 0.016], [hgU1, boreV + 0.036], [hgU0, boreV + 0.036]], 0.032, furn, 0.006)));
  } else if (cat === 'shotgun') {
    g.add(tube(0.012, 0.012, recFront, muzzleU - 0.02, boreV - 0.03, darkSteel())); // magazine tube
    const pump = new THREE.Group(); for (let i = 0; i < 8; i++) pump.add(tube(0.025, 0.025, recFront + 0.06 + i * 0.022, recFront + 0.075 + i * 0.022, boreV - 0.028, furn, 0, 14)); pump.add(tube(0.022, 0.022, recFront + 0.05, recFront + 0.24, boreV - 0.028, furn)); g.add(pump);
  } else if (cat === 'sniper' && !def.auto) {
    g.add(S(prof([[recRear - 0.02, recBot - 0.02], [hgU1, boreV - 0.01], [hgU1, boreV - 0.032], [hgU0, boreV - 0.05], [recRear, recBot - 0.04]], 0.05, furn, 0.008)));
  } else {
    const hg = S(prof(rrect(hgU0, boreV - 0.028, hgU1, boreV + 0.026, 0.012), 0.05, furn, 0.004)); g.add(hg);
    rail(hgU0 + 0.01, hgU1, boreV + 0.032, g);
    for (let i = 0; i < Math.floor(hgLen / 0.04); i++) for (const sx of [-1, 1]) g.add(rbox(0.004, 0.012, 0.022, bore(), sx * 0.0255, boreV - 0.004, -(hgU0 + 0.03 + i * 0.04), 0.004));
  }
  // ---------------- barrel, front sight, muzzle device
  const br = cat === 'mg' ? 0.013 : cat === 'sniper' ? 0.011 : 0.0095;
  g.add(tube(br, br, hgU0, muzzleU, boreV, steel()));
  if (cat === 'sniper') for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; g.add(tube(0.002, 0.002, hgU1 + 0.01, muzzleU - 0.03, boreV + Math.sin(a) * br, darkSteel(), Math.cos(a) * br, 4)); }
  if (!md.scope && cat !== 'shotgun') {
    if (ak) g.add(rbox(0.012, 0.04, 0.02, steel(), 0, boreV + 0.015, -(muzzleU - 0.05), 0.003), rbox(0.003, 0.014, 0.003, steel(), 0, boreV + 0.04, -(muzzleU - 0.05), 0.001));
    else g.add(prof([[muzzleU - 0.1, boreV], [muzzleU - 0.07, boreV], [muzzleU - 0.08, boreV + 0.06], [muzzleU - 0.092, boreV + 0.06]], 0.012, darkSteel(), 0.002), rbox(0.02, 0.025, 0.02, darkSteel(), 0, recTop + 0.022, -(recRear + 0.04), 0.004));
  }
  if (cat === 'shotgun') g.add(rbox(0.005, 0.006, 0.005, M('bead', () => new THREE.MeshStandardMaterial({ color: 0xf0f0f0, metalness: 1 })), 0, boreV + br + 0.003, -(muzzleU - 0.01), 0.002));
  let muzzleEnd = muzzleU;
  if (def.silenced) { g.add(S(tube(0.02, 0.02, muzzleU - 0.02, muzzleU + 0.17, boreV, polymer(0x151515), 0, 24))); muzzleEnd = muzzleU + 0.17; }
  else if (ak) { g.add(tube(0.012, 0.012, muzzleU, muzzleU + 0.045, boreV, steel())); g.add(rbox(0.026, 0.006, 0.03, bore(), 0, boreV + 0.008, -(muzzleU + 0.022), 0.002)); muzzleEnd = muzzleU + 0.045; }
  else if (cat !== 'shotgun') { g.add(tube(0.0125, 0.0125, muzzleU, muzzleU + 0.05, boreV, darkSteel(), 0, 12)); for (let i = 0; i < 4; i++) g.add(rbox(0.003, 0.026, 0.03, bore(), Math.cos(i * 1.57) * 0.012, boreV + Math.sin(i * 1.57) * 0.012, -(muzzleU + 0.03), 0.001)); muzzleEnd = muzzleU + 0.05; }
  g.add(tube(br * 0.6, br * 0.6, muzzleEnd - 0.001, muzzleEnd + 0.0005, boreV, bore()));
  // ---------------- stock
  if (!bull && stockLen > 0) {
    if (ak || cat === 'shotgun' || (cat === 'sniper' && !def.auto)) {
      const thumb = cat === 'sniper' && !def.auto;
      g.add(S(prof([[recRear + 0.005, recTop - 0.012], [recRear - stockLen * 0.35, recTop - 0.018], [recRear - stockLen, recTop - 0.005], [recRear - stockLen - 0.012, recTop - 0.012], [recRear - stockLen - 0.012, -0.1], [recRear - stockLen + 0.03, -0.11], [recRear - stockLen * 0.45, -0.03], [recRear + 0.005, recBot]], 0.04, furn, 0.008, thumb ? [[[recRear - stockLen * 0.3, recBot - 0.005], [recRear - stockLen * 0.12, recBot - 0.01], [recRear - stockLen * 0.18, -0.06], [recRear - stockLen * 0.36, -0.055]]] : [])));
      g.add(rbox(0.042, 0.1, 0.014, rubber(), 0, -0.05, -(recRear - stockLen - 0.01), 0.004));
    } else {
      g.add(tube(0.014, 0.014, recRear - stockLen * 0.85, recRear, 0.035, darkSteel()));
      g.add(S(prof([[recRear - stockLen * 0.45, 0.055], [recRear - stockLen, 0.06], [recRear - stockLen - 0.01, 0.05], [recRear - stockLen - 0.01, -0.07], [recRear - stockLen + 0.03, -0.075], [recRear - stockLen * 0.6, 0.0], [recRear - stockLen * 0.45, 0.02]], 0.042, furn, 0.006)));
    }
  } else if (bull) g.add(rbox(0.05, 0.13, 0.02, rubber(), 0, 0.0, -(recRear - 0.005), 0.006));
  // ---------------- optics
  if (md.scope) {
    const sv = recTop + 0.05; const su = (recRear + recFront) / 2;
    const pts: THREE.Vector2[] = [[0.0, -0.17], [0.024, -0.17], [0.024, -0.13], [0.017, -0.09], [0.017, 0.07], [0.028, 0.12], [0.028, 0.16], [0.0, 0.16]].map(([r, y]) => new THREE.Vector2(r, y));
    const lat = new THREE.LatheGeometry(pts, 28); lat.rotateX(Math.PI / 2); const sc = new THREE.Mesh(lat, darkSteel()); sc.position.set(0, sv, -su); sc.castShadow = true; g.add(sc);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.026, 24), glass()); lens.position.set(0, sv, -su - 0.161); lens.rotation.y = Math.PI; g.add(lens);
    const lens2 = new THREE.Mesh(new THREE.CircleGeometry(0.022, 24), glass()); lens2.position.set(0, sv, -su + 0.171); g.add(lens2);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.02, 14), darkSteel()); turret.position.set(0, sv + 0.026, -su); g.add(turret);
    const wind = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.02, 14), darkSteel()); wind.rotation.z = Math.PI / 2; wind.position.set(0.026, sv, -su); g.add(wind);
    for (const du of [-0.05, 0.05]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.005, 6, 16), darkSteel()); ring.position.set(0, sv, -(su + du)); g.add(ring, rbox(0.02, sv - recTop - 0.012, 0.012, darkSteel(), 0, (sv + recTop) / 2, -(su + du), 0.002)); }
  } else if (!ak && cat !== 'shotgun' && cat !== 'mg' && id !== 'stinger10') {
    // compact red-dot on flat-tops
    const rd = rbox(0.026, 0.028, 0.04, darkSteel(), 0, recTop + 0.026, -(recRear + 0.12), 0.006); g.add(rd);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.018, 0.016), M('rdglass', () => new THREE.MeshPhysicalMaterial({ color: 0x334455, transparent: true, opacity: 0.35, roughness: 0, emissive: 0x110000 }))); win.position.set(0, recTop + 0.03, -(recRear + 0.141)); win.rotation.y = Math.PI; g.add(win);
  }
  // ---------------- category extras
  if (cat === 'sniper' && !def.auto) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.045, 8), steel()); arm.position.set(0.027, recTop - 0.025, -(recRear + 0.04)); arm.rotation.z = Math.PI / 2.8;
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.01, 10, 8), steel()); knob.position.set(0.045, recTop - 0.035, -(recRear + 0.04)); g.add(arm, knob);
  }
  if (cat === 'mg') { g.add(rbox(0.024, 0.035, 0.12, darkSteel(), 0, recTop + 0.03, -(recFront - 0.06), 0.01)); for (const sx of [-1, 1]) { const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.2, 8), darkSteel()); leg.position.set(sx * 0.03, boreV - 0.09, -(muzzleU - 0.15)); leg.rotation.set(-0.5, 0, sx * 0.25); g.add(leg); } }
  if (cat === 'smg' && id === 'mk5') g.add(rbox(0.02, 0.03, 0.05, darkSteel(), 0, recTop + 0.015, -(recRear + 0.04), 0.008));
  // ---------------- anchors
  anchor(g, 'muzzle', muzzleEnd + 0.01, boreV); anchor(g, 'gripR', gu - 0.024, recBot - 0.05);
  anchor(g, 'gripL', cat === 'shotgun' ? recFront + 0.14 : bull ? hgU0 + 0.05 : (hgU0 + hgU1) / 2, (cat === 'shotgun' ? boreV - 0.05 : boreV - 0.035), -0.008);
  anchor(g, 'ejection', recFront - 0.07, recTop - 0.02, W / 2 + 0.01); anchor(g, 'charm', recRear + 0.02, recBot - 0.02, W / 2 + 0.006);
  for (let i = 0; i < 4; i++) { const o = anchor(g, 'sticker' + i, recRear + 0.04 + i * ((recFront - recRear - 0.06) / 4), (recTop + recBot) / 2 + 0.01, W / 2 + 0.0045); o.rotation.y = Math.PI / 2; }
}

function buildKnife(g: THREE.Group, style: string, skin?: THREE.Material) {
  const blade = skin ?? M('blade', () => new THREE.MeshPhysicalMaterial({ color: 0xc8ccd0, metalness: 1, roughness: 0.16, clearcoat: 0.6 }));
  const handle = style === 'butterfly' ? steel() : style === 'karambit' || style === 'talon' ? polymer(0x1a1a1a) : M('handle_' + style, () => std(style === 'classic' ? 0x2a2520 : style === 'bayonet' || style === 'trench' ? 0x3a2a1a : 0x222222, 0.1, 0.7, 'poly', 1.2));
  const bm = (pts: Pt[]) => { const m = prof(pts, 0.006, blade, 0.0018); m.userData.skinned = true; return m; };
  let len = 0.17;
  switch (style) {
    case 'karambit': case 'talon': { g.add(bm([...arc(0.02, -0.06, 0.09, Math.PI * 0.52, Math.PI * 0.1, 10), ...arc(0.02, -0.06, 0.065, Math.PI * 0.12, Math.PI * 0.55, 10).reverse()])); const ring = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.006, 8, 20), handle); ring.position.set(0, -0.01, 0.12); ring.rotation.y = Math.PI / 2; g.add(ring); g.add(prof([[-0.12, -0.012], [0.0, 0.0], [0.0, 0.025], [-0.1, 0.01]], 0.02, handle, 0.005)); len = 0.12; break; }
    case 'butterfly': g.add(bm([[0, 0.0], [0.15, 0.002], [0.17, 0.014], [0.13, 0.024], [0, 0.022]])); for (const sx of [-0.008, 0.008]) { const h = prof([[-0.12, -0.002], [0, -0.002], [0, 0.012], [-0.12, 0.012]], 0.007, handle, 0.002); h.position.x = sx; g.add(h); } break;
    case 'bayonet': case 'trench': g.add(bm([[0, 0.0], [0.2, 0.006], [0.23, 0.02], [0.19, 0.032], [0, 0.03]]), rbox(0.022, 0.05, 0.008, steel(), 0, 0.012, 0.002, 0.002)); for (let i = 0; i < 4; i++) g.add(tube(0.016 - (i % 2) * 0.002, 0.016 - (i % 2) * 0.002, -0.02 - i * 0.025, -0.045 - i * 0.025, 0.015, handle, 0, 12)); len = 0.22; break;
    case 'flip': g.add(bm([[0, 0.0], [0.12, 0.0], [0.13, 0.02], [0.08, 0.036], [0, 0.03]])); g.add(prof([[-0.11, 0.0], [0, 0.0], [0, 0.03], [-0.11, 0.025]], 0.018, handle, 0.004)); len = 0.13; break;
    case 'cleaver': g.add(bm([[0, -0.01], [0.13, -0.012], [0.135, 0.05], [0, 0.045]])); g.add(prof([[-0.11, 0.0], [0, 0.002], [0, 0.03], [-0.11, 0.026]], 0.02, handle, 0.005)); break;
    case 'tactical': g.add(bm([[0, 0.0], [0.13, 0.0], [0.18, 0.016], [0.15, 0.03], [0.1, 0.034], [0, 0.03]])); g.add(rbox(0.03, 0.006, 0.01, steel(), 0, 0.016, 0.003, 0.002)); g.add(prof([[-0.12, -0.002], [0, 0.0], [0, 0.032], [-0.12, 0.03]], 0.022, handle, 0.006)); len = 0.18; break;
    default: g.add(bm([[0, 0.0], [0.13, 0.002], [0.165, 0.016], [0.12, 0.03], [0, 0.028]])); g.add(rbox(0.026, 0.044, 0.008, steel(), 0, 0.014, 0.004, 0.002)); g.add(prof([[-0.11, -0.002], [0, 0.0], [0, 0.03], [-0.11, 0.032]], 0.022, handle, 0.007)); len = 0.165;
  }
  if (style !== 'butterfly' && style !== 'karambit' && style !== 'talon' && style !== 'cleaver') g.add(rbox(0.003, 0.004, len * 0.6, darkSteel(), 0.0032, 0.016, -len * 0.4, 0.001)); // fuller groove
  anchor(g, 'muzzle', len, 0.015); anchor(g, 'gripR', -0.05, 0.012); anchor(g, 'gripL', -0.05, -0.1, -0.12); anchor(g, 'ejection', 0, 0); anchor(g, 'charm', -0.11, 0.0, 0.012);
}

function buildGrenade(g: THREE.Group, id: string) {
  const c = new THREE.Color((GRENADES as any)[id].color).getHex();
  const body = M('nade' + id, () => std(c, 0.25, 0.6, 'poly', 0.8));
  const spoon = () => { const s = prof([[-0.012, 0.075], [0.004, 0.08], [0.012, 0.0], [0.006, -0.02]], 0.014, darkSteel(), 0.002); s.position.x = 0.0; g.add(s); const ring = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0018, 6, 16), steel()); ring.position.set(0.018, 0.085, 0); ring.rotation.y = Math.PI / 2; g.add(ring); };
  if (id === 'he') { const pts = Array.from({ length: 13 }, (_, i) => { const t = i / 12; return new THREE.Vector2(Math.sin(t * Math.PI) * 0.038 + (i % 2 ? 0.002 : 0) + 0.001, t * 0.085); }); g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 16), body)); g.add(tube(0.012, 0.012, -0.012, 0.012, 0.09, darkSteel()).rotateX(Math.PI / 2)); spoon(); }
  else if (id === 'molotov') { const pts = [[0, 0], [0.034, 0.002], [0.036, 0.09], [0.014, 0.12], [0.011, 0.16], [0, 0.16]].map(([r, y]) => new THREE.Vector2(r, y)); g.add(new THREE.Mesh(new THREE.LatheGeometry(pts, 20), M('bottle', () => new THREE.MeshPhysicalMaterial({ color: 0x4a6a30, roughness: 0.05, transmission: 0.5, thickness: 0.01 })))); g.add(rbox(0.02, 0.06, 0.016, M('rag', () => std(0xd8d0b8, 0, 1, 'cloth', 1)), 0.004, 0.175, 0, 0.006)); }
  else { const h = id === 'decoy' ? 0.1 : 0.12; g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, h, 20), body).translateY(h / 2)); for (const y of [0.015, h - 0.015]) g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.008, 20), darkSteel()).translateY(y)); if (id === 'flash') for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.006, 8), bore()).translateX(Math.cos(a) * 0.029).translateY(h * 0.5).translateZ(Math.sin(a) * 0.029).rotateZ(Math.PI / 2)); } g.add(tube(0.012, 0.012, -0.01, 0.01, h + 0.008, darkSteel()).rotateX(Math.PI / 2)); spoon(); }
  g.traverse((o) => { o.castShadow = true; });
  anchor(g, 'muzzle', 0.05, 0.05); anchor(g, 'gripR', 0, 0.04); anchor(g, 'gripL', 0.02, 0.02, -0.05); anchor(g, 'ejection', 0, 0);
}

function buildCharge(g: THREE.Group) {
  const brick = M('c4', () => std(0xc8b890, 0, 0.9, 'cloth', 0.6)); const tape = M('tape', () => std(0x2a2a2a, 0, 0.6, 'poly', 0.4));
  for (let i = 0; i < 3; i++) g.add(rbox(0.07, 0.045, 0.16, brick, -0.075 + i * 0.075, 0.023, 0, 0.006));
  for (const z of [-0.05, 0.05]) g.add(rbox(0.235, 0.05, 0.02, tape, 0, 0.024, z, 0.004));
  g.add(rbox(0.11, 0.025, 0.08, polymer(0x262626), 0, 0.058, 0, 0.004));
  g.add(rbox(0.06, 0.004, 0.022, M('lcd', () => new THREE.MeshStandardMaterial({ color: 0x113311, emissive: 0x33ff55, emissiveIntensity: 0.9 })), 0, 0.071, -0.02, 0.001));
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) g.add(rbox(0.012, 0.004, 0.01, polymer(0x555555), -0.025 + c * 0.017, 0.071, 0.008 + r * 0.012, 0.002));
  const wireM = [0xb0302a, 0x2a50b0, 0xd8b020];
  for (let i = 0; i < 3; i++) { const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.05 + i * 0.01, 0.06, 0.04), new THREE.Vector3(-0.08 + i * 0.02, 0.09, 0.07), new THREE.Vector3(-0.09 + i * 0.03, 0.05, 0.085)]); g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.003, 6), M('wire' + i, () => new THREE.MeshStandardMaterial({ color: wireM[i], roughness: 0.5 })))); }
  g.traverse((o) => { o.castShadow = true; });
  anchor(g, 'muzzle', 0.1, 0.05); anchor(g, 'gripR', -0.05, 0.03, 0.08); anchor(g, 'gripL', 0.05, 0.03, -0.1); anchor(g, 'ejection', 0, 0);
}

export const KNIFE_STYLES = ['classic', 'butterfly', 'karambit', 'tactical', 'bayonet', 'trench', 'flip', 'talon', 'cleaver'] as const;

// ------------------------------------------------------------------------------------------ soldiers
/** Two-bone IK: returns the joint (elbow/knee) position for root A, target B, bone lengths a/b and a bend pole direction. */
export function ik2(A: THREE.Vector3, B: THREE.Vector3, a: number, b: number, pole: THREE.Vector3): { joint: THREE.Vector3; end: THREE.Vector3 } {
  const d = B.clone().sub(A); let len = d.length(); const maxL = a + b - 1e-4; let end = B.clone();
  if (len > maxL) { d.multiplyScalar(maxL / len); len = maxL; end = A.clone().add(d); }
  len = Math.max(len, Math.abs(a - b) + 1e-3);
  const dir = d.clone().normalize();
  const x = (a * a - b * b + len * len) / (2 * len); const h = Math.sqrt(Math.max(0, a * a - x * x));
  const perp = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir))).normalize();
  return { joint: A.clone().addScaledVector(dir, x).addScaledVector(perp, h), end };
}
const Y = new THREE.Vector3(0, 1, 0);
/** Places a Y-aligned limb mesh so it spans from `from` to `to`. */
export function placeLimb(m: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) {
  const d = from.clone().sub(to); const l = d.length();
  m.position.copy(from).add(to).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(Y, d.normalize()); m.scale.set(1, l / (m.userData.len ?? l), 1);
}
const limb = (rTop: number, rBot: number, len: number, mat: THREE.Material) => { const g = new THREE.CylinderGeometry(rTop, rBot, len, 12, 1); const cap1 = new THREE.SphereGeometry(rTop, 12, 8); const m = new THREE.Mesh(g, mat); const s = new THREE.Mesh(cap1, mat); s.position.y = len / 2; m.add(s); m.castShadow = true; s.castShadow = true; m.userData.len = len; return m; };

export interface PlayerModel {
  root: THREE.Group; pelvis: THREE.Group; spine: THREE.Group; head: THREE.Group; aim: THREE.Group; weaponSlot: THREE.Group;
  legs: { thigh: THREE.Mesh; shin: THREE.Mesh; knee: THREE.Mesh; boot: THREE.Mesh; side: number }[];
  arms: { upper: THREE.Mesh; fore: THREE.Mesh; hand: THREE.Mesh; side: number }[];
  weaponId: string; t: number; deathT: number; team: Team; nameTag?: THREE.Sprite; moveDir: THREE.Vector2;
}

function camoMat(key: string, a: number, b: number, c: number) {
  return M('camo' + key, () => {
    const S = 128; const cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d')!; const img = g.createImageData(S, S); const f = fbm(key.length * 7 + a % 97, 4, 3);
    const ca = new THREE.Color(a), cb = new THREE.Color(b), cc = new THREE.Color(c);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const v = f(x / S, y / S); const col = v < 0.42 ? cc : v < 0.56 ? ca : cb; const i = (y * S + x) * 4; img.data[i] = col.r * 255; img.data[i + 1] = col.g * 255; img.data[i + 2] = col.b * 255; img.data[i + 3] = 255; }
    g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3.5, 3.5);
    const cl = T('cloth'); return new THREE.MeshStandardMaterial({ map: t, normalMap: cl.normal, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.92 });
  });
}

/** Builds a rigged-by-IK soldier. Feet at origin, facing -Z. */
export function buildPlayer(team: Team, agent?: string): PlayerModel {
  const ct = team === Team.CT;
  const p = AGENT[agent ?? ''] ?? (ct ? AGENT.ct_default : AGENT.t_default);
  const uniform = camoMat(agent ?? (ct ? 'ctu' : 'tu'), p.camo[0], p.camo[1], p.camo[2]);
  const gear = M('gear' + p.gear, () => std(p.gear, 0, 0.85, 'cloth', 1.0));
  const gear2 = M('gear2' + p.gear, () => std(new THREE.Color(p.gear).multiplyScalar(0.75).getHex(), 0, 0.85, 'cloth', 1.0));
  const glove = M('glove' + p.glove, () => std(p.glove, 0, 0.8, 'poly', 0.8));
  const bootM = M('boot' + p.boot, () => std(p.boot, 0, 0.75, 'poly', 0.9));
  const skinM = M('skin', () => new THREE.MeshStandardMaterial({ color: 0x8c6448, roughness: 0.6 }));
  const knit = M('knit' + p.head, () => std(p.head, 0, 0.95, 'knit', 1.2));
  const root = new THREE.Group();
  const pelvis = new THREE.Group(); pelvis.position.y = 0.95; root.add(pelvis);
  pelvis.add(rbox(0.32, 0.2, 0.21, uniform, 0, 0, 0, 0.06));
  pelvis.add(rbox(0.36, 0.05, 0.24, gear2, 0, 0.07, 0, 0.015)); // belt
  for (const [x, z] of [[0.15, -0.06], [-0.15, -0.04], [0.17, 0.06]]) pelvis.add(rbox(0.05, 0.09, 0.07, gear, x, 0.03, z, 0.015));
  const spine = new THREE.Group(); spine.position.y = 0.09; pelvis.add(spine);
  spine.add(rbox(0.36, 0.3, 0.21, uniform, 0, 0.13, 0, 0.08)); // abdomen
  spine.add(rbox(0.42, 0.3, 0.24, uniform, 0, 0.36, 0, 0.1)); // chest
  // plate carrier / chest rig with magazine pouches
  spine.add(rbox(0.38, 0.33, 0.3, gear, 0, 0.3, 0, 0.04));
  for (let i = 0; i < 3; i++) spine.add(rbox(0.085, 0.12, 0.06, gear2, -0.11 + i * 0.11, 0.24, -0.17, 0.015));
  spine.add(rbox(0.08, 0.09, 0.05, gear2, 0.1, 0.39, -0.165, 0.015), rbox(0.06, 0.13, 0.05, gear2, 0.2, 0.26, 0.05, 0.015));
  for (const sx of [-1, 1]) spine.add(rbox(0.06, 0.03, 0.27, gear2, sx * 0.13, 0.47, 0, 0.01)); // shoulder straps
  if (ct) { spine.add(rbox(0.28, 0.32, 0.12, gear2, 0, 0.32, 0.2, 0.03)); const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.35), darkSteel()); ant.position.set(0.1, 0.6, 0.2); spine.add(ant); spine.add(rbox(0.035, 0.08, 0.035, polymer(), 0.1, 0.48, 0.2, 0.01)); }
  else { spine.add(rbox(0.3, 0.38, 0.16, M('pack', () => std(0x4a4a3a, 0, 0.9, 'cloth', 1)), 0, 0.3, 0.22, 0.05)); spine.add(rbox(0.26, 0.08, 0.14, gear2, 0, 0.12, 0.23, 0.03)); }
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.058, 0.09, 12), ct ? skinM : knit); neck.position.y = 0.55; spine.add(neck);
  const head = new THREE.Group(); head.position.y = 0.62; spine.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 16), ct ? skinM : knit); skull.scale.set(0.92, 1.08, 1.02); skull.position.y = 0.06; skull.castShadow = true; head.add(skull);
  if (ct) {
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.122, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), M('helm' + p.helm, () => std(p.helm, 0.1, 0.7, 'poly', 0.8))); helm.position.y = 0.075; helm.scale.set(1, 0.95, 1.06); helm.castShadow = true; head.add(helm);
    head.add(rbox(0.05, 0.035, 0.03, darkSteel(), 0, 0.14, -0.115, 0.008)); // NVG mount
    for (const sx of [-1, 1]) { head.add(rbox(0.012, 0.035, 0.1, darkSteel(), sx * 0.118, 0.085, -0.005, 0.004)); const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.035, 16), polymer(0x2a2c2a)); ear.rotation.z = Math.PI / 2; ear.position.set(sx * 0.105, 0.045, 0.0); head.add(ear); }
    head.add(rbox(0.16, 0.04, 0.03, M('goggle', () => new THREE.MeshPhysicalMaterial({ color: 0x223344, roughness: 0.05, metalness: 0.4, clearcoat: 1 })), 0, 0.075, -0.098, 0.015));
    head.add(rbox(0.13, 0.05, 0.04, M('mask', () => std(0x2a2a28, 0, 0.9, 'knit', 1)), 0, 0.005, -0.085, 0.02));
  } else {
    head.add(rbox(0.12, 0.03, 0.02, skinM, 0, 0.075, -0.098, 0.012)); // eye slit
    for (const sx of [-0.03, 0.03]) head.add(new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 6), M('eye', () => new THREE.MeshStandardMaterial({ color: 0x1a1208, roughness: 0.2 }))).translateX(sx).translateY(0.077).translateZ(-0.104));
    const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.032, 10, 20), M('scarf' + p.camo[0], () => std(new THREE.Color(p.camo[0]).lerp(new THREE.Color(0xd8c8a0), 0.4).getHex(), 0, 1, 'cloth', 1.3))); scarf.rotation.x = Math.PI / 2; scarf.position.y = -0.03; head.add(scarf);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.108, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.45), knit); cap.position.y = 0.075; head.add(cap);
  }
  const aim = new THREE.Group(); aim.position.set(0.0, 0.42, 0); spine.add(aim);
  const weaponSlot = new THREE.Group(); weaponSlot.position.set(0.09, -0.06, -0.22); aim.add(weaponSlot);
  // legs (placed every frame by IK, in root space)
  const legs = [-1, 1].map((side) => {
    const thigh = limb(0.088, 0.066, 0.44, uniform), shin = limb(0.064, 0.05, 0.43, uniform);
    const knee = rbox(0.11, 0.12, 0.07, gear2, 0, 0, 0, 0.025);
    const boot = new THREE.Group() as unknown as THREE.Mesh; (boot as any).add(rbox(0.11, 0.1, 0.27, bootM, 0, 0.0, -0.045, 0.03), rbox(0.12, 0.025, 0.29, rubber(), 0, -0.055, -0.045, 0.008));
    root.add(thigh, shin, knee, boot);
    return { thigh, shin, knee, boot, side };
  });
  const arms = [-1, 1].map((side) => {
    const upper = limb(0.058, 0.048, 0.29, uniform), fore = limb(0.05, 0.042, 0.27, uniform);
    const hand = new THREE.Group() as unknown as THREE.Mesh; (hand as any).add(rbox(0.07, 0.085, 0.04, glove, 0, -0.03, 0, 0.018), rbox(0.025, 0.045, 0.025, glove, side * 0.04, -0.01, -0.01, 0.01));
    spine.add(upper, fore, hand);
    return { upper, fore, hand, side };
  });
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { root, pelvis, spine, head, aim, weaponSlot, legs, arms, weaponId: '', t: 0, deathT: 0, team, moveDir: new THREE.Vector2() };
}

const AGENT: Record<string, { camo: [number, number, number]; gear: number; glove: number; boot: number; head: number; helm: number }> = {
  t_default: { camo: [0x6b5a42, 0x8a7656, 0x4a3e2c], gear: 0x4e5038, glove: 0x2a241c, boot: 0x3a2c1e, head: 0x2a2a28, helm: 0 },
  t_desert: { camo: [0xb09670, 0xc8b088, 0x8a7050], gear: 0x8a7656, glove: 0x6a5a40, boot: 0x6a5232, head: 0x7a6a50, helm: 0 },
  t_urban: { camo: [0x3c3f45, 0x55585e, 0x25272b], gear: 0x222428, glove: 0x7a2020, boot: 0x1a1a1a, head: 0x1a1a1c, helm: 0 },
  ct_default: { camo: [0x46505a, 0x5a646c, 0x343c44], gear: 0x2e3a2c, glove: 0x1e1e1e, boot: 0x2a241e, head: 0, helm: 0x3c4232 },
  ct_arctic: { camo: [0xc8ccd2, 0xe0e4e8, 0x9aa2aa], gear: 0x6a727a, glove: 0x3a3e42, boot: 0x2a2a2a, head: 0, helm: 0xc8ccd0 },
  ct_jungle: { camo: [0x3d4f33, 0x56683e, 0x2a3524], gear: 0x4a5236, glove: 0x2a2a22, boot: 0x2e261c, head: 0, helm: 0x4a5236 },
};

const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
/** Animates a soldier: IK legs with a velocity-driven gait, IK arms holding the weapon, pitch aim, crouch, death fall. */
export function posePlayer(m: PlayerModel, dt: number, vx: number, vz: number, yaw: number, duck: number, pitch: number, alive: boolean, firing: number) {
  const speed = Math.hypot(vx, vz);
  // movement direction in model space (model faces -Z)
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const lx = vx * c - vz * s, lz = vx * s + vz * c;
  if (speed > 0.2) m.moveDir.set(lx / speed, lz / speed); else m.moveDir.multiplyScalar(0.9);
  if (!alive) {
    m.deathT = Math.min(1, m.deathT + dt * 2.2); const e = 1 - (1 - m.deathT) ** 3;
    m.root.rotation.x = e * 1.45; m.root.position.y += 0; m.pelvis.position.y = 0.95 - e * 0.55; m.spine.rotation.x = e * 0.3;
  } else { m.deathT = 0; m.root.rotation.x = 0; }
  const moving = alive ? Math.min(1, speed / 3) : 0;
  m.t += dt * (alive ? 1.2 + speed * 1.55 : 0);
  const bob = Math.abs(Math.sin(m.t)) * 0.035 * moving;
  if (alive) m.pelvis.position.y = 0.95 - duck * 0.36 + bob - 0.02 * moving;
  m.spine.rotation.x = alive ? -pitch * 0.35 + 0.08 * moving + duck * 0.18 : m.spine.rotation.x;
  m.spine.rotation.y = Math.sin(m.t) * 0.06 * moving;
  m.head.rotation.x = -pitch * 0.35;
  m.aim.rotation.x = pitch * 0.68 + (alive ? 0 : -0.6);
  m.weaponSlot.position.z = -0.22 + firing * 0.035;
  m.root.updateMatrixWorld(true);
  // ---- legs (root space)
  const stride = 0.32 * moving, lift = 0.13 * moving;
  for (const L of m.legs) {
    const ph = m.t + (L.side < 0 ? 0 : Math.PI);
    const sw = Math.sin(ph), up = Math.max(0, Math.cos(ph));
    const hip = tmpA.set(L.side * 0.1, 0, 0).applyMatrix4(m.pelvis.matrix).setY(m.pelvis.position.y - 0.06);
    if (!alive) hip.set(L.side * 0.1, m.pelvis.position.y - 0.06, 0);
    const foot = new THREE.Vector3(L.side * (0.12 + duck * 0.05) + m.moveDir.x * sw * stride, 0.085 + up * lift, m.moveDir.y * sw * stride + duck * 0.12);
    const r = ik2(hip.clone(), foot, 0.44, 0.43, new THREE.Vector3(L.side * 0.08, 0, -1));
    placeLimb(L.thigh, hip, r.joint); placeLimb(L.shin, r.joint, r.end);
    L.knee.position.copy(r.joint).add(new THREE.Vector3(0, 0, -0.045)); L.knee.quaternion.copy(L.shin.quaternion);
    L.boot.position.copy(r.end); L.boot.rotation.set(-(up * lift * 2.5) * (sw > 0 ? 1 : 0.3), 0, 0);
  }
  // ---- arms (spine space): IK to the weapon grips
  const w = m.weaponSlot.children[0];
  for (const A of m.arms) {
    const shoulder = tmpB.set(A.side * 0.2, 0.47, -0.01).clone();
    let target: THREE.Vector3;
    const grip = w?.userData[A.side > 0 ? 'gripR' : 'gripL'] as THREE.Object3D | undefined;
    if (grip && alive) { grip.getWorldPosition(tmpA); target = m.spine.worldToLocal(tmpA.clone()); }
    else target = new THREE.Vector3(A.side * 0.24, 0.0, -0.05);
    const r = ik2(shoulder, target, 0.29, 0.27, new THREE.Vector3(A.side * 0.9, -0.6, 0.3));
    placeLimb(A.upper, shoulder, r.joint); placeLimb(A.fore, r.joint, r.end);
    A.hand.position.copy(r.end); A.hand.quaternion.copy(A.fore.quaternion);
  }
}
