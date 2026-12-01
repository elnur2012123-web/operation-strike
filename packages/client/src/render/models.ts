import * as THREE from 'three';
import { WEAPONS, GRENADES, Team } from '@os/shared';

const mats = new Map<string, THREE.Material>();
function mat(key: string, make: () => THREE.Material) { let m = mats.get(key); if (!m) mats.set(key, (m = make())); return m; }
const gunMetal = () => mat('gunmetal', () => new THREE.MeshStandardMaterial({ color: 0x3a3d42, metalness: 0.8, roughness: 0.35 }));
const darkPoly = () => mat('poly', () => new THREE.MeshStandardMaterial({ color: 0x232325, metalness: 0.15, roughness: 0.7 }));
const accent = (c: number) => mat('acc' + c, () => new THREE.MeshStandardMaterial({ color: c, metalness: 0.25, roughness: 0.6 }));
const glassMat = () => mat('scopeglass', () => new THREE.MeshStandardMaterial({ color: 0x223a55, metalness: 0.9, roughness: 0.05, emissive: 0x0a1a2a }));

function box(w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mesh.position.set(x, y, z); mesh.castShadow = true; return mesh;
}
function cyl(r: number, len: number, m: THREE.Material, x = 0, y = 0, z = 0, seg = 12): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), m); mesh.rotation.x = Math.PI / 2; mesh.position.set(x, y, z); mesh.castShadow = true; return mesh;
}

export interface WeaponModel { root: THREE.Group; muzzle: THREE.Object3D; mag?: THREE.Object3D; skinned: THREE.Mesh[]; ejection: THREE.Object3D; charm?: THREE.Object3D; stickers: THREE.Object3D[] }

/**
 * Builds a weapon model from its parametric description. Local space: grip at origin, barrel toward -Z.
 * `skin` replaces the finish of the main body parts (cosmetic only).
 */
export function buildWeapon(id: string, skin?: THREE.Material, knifeStyle = 'classic'): WeaponModel {
  const root = new THREE.Group(); root.name = 'weapon_' + id;
  const muzzle = new THREE.Object3D(); const ejection = new THREE.Object3D();
  const skinned: THREE.Mesh[] = [];
  const S = (m: THREE.Mesh) => { if (skin) { m.material = skin; } skinned.push(m); return m; };
  if ((GRENADES as any)[id]) {
    const g = (GRENADES as any)[id];
    const body = id === 'molotov' ? cyl(0.035, 0.16, mat('glass', () => new THREE.MeshStandardMaterial({ color: 0x5a7a3a, transparent: true, opacity: 0.8, roughness: 0.1 })), 0, 0.05, 0)
      : new THREE.Mesh(id === 'flash' || id === 'smoke' || id === 'decoy' ? new THREE.CylinderGeometry(0.032, 0.032, 0.12, 12) : new THREE.SphereGeometry(0.045, 12, 10), accent(g.color));
    if (id !== 'molotov') body.position.y = 0.05;
    root.add(body, box(0.02, 0.03, 0.03, gunMetal(), 0, 0.12, 0));
    if (id === 'molotov') root.add(box(0.015, 0.06, 0.015, accent(0xd9d2c0), 0, 0.16, 0));
    return { root, muzzle, skinned, ejection, stickers: [] };
  }
  if (id === 'charge') {
    root.add(box(0.22, 0.08, 0.14, accent(0x5b4a2a)), box(0.1, 0.04, 0.06, mat('lcd', () => new THREE.MeshStandardMaterial({ color: 0x113311, emissive: 0x22aa22, emissiveIntensity: 0.8 })), 0.03, 0.05, 0));
    for (let i = 0; i < 3; i++) root.add(cyl(0.015, 0.2, accent(0xb0302a), -0.06 + i * 0.03, -0.04, 0).rotateZ(Math.PI / 2));
    return { root, muzzle, skinned, ejection, stickers: [] };
  }
  if (id === 'knife') { buildKnife(root, knifeStyle, skin, skinned); return { root, muzzle, skinned, ejection, stickers: [] }; }
  const def = WEAPONS[id]; const md = def.model;
  const furniture = accent(md.color);
  if (def.category === 'pistol') {
    const mk = (ox: number) => {
      const g = new THREE.Group(); g.position.x = ox;
      g.add(S(box(0.03, 0.035, md.len, gunMetal(), 0, 0.045, -md.len / 2 + 0.03)));
      g.add(box(0.028, 0.03, md.len * 0.7, darkPoly(), 0, 0.015, -md.len * 0.3));
      const grip = box(0.028, 0.11, 0.045, furniture, 0, -0.04, 0.01); grip.rotation.x = 0.25; g.add(grip);
      g.add(box(0.008, 0.012, 0.01, gunMetal(), 0, 0.068, -md.len + 0.05));
      if (def.silenced) g.add(cyl(0.017, 0.12, darkPoly(), 0, 0.045, -md.len - 0.03));
      if (id === 'ironside') g.add(cyl(0.025, 0.05, gunMetal(), 0, 0.03, -0.05, 8));
      return g;
    };
    root.add(mk(0)); if (md.dual) root.add(mk(-0.22));
    muzzle.position.set(0, 0.045, -md.len - (def.silenced ? 0.09 : 0.02)); ejection.position.set(0.02, 0.06, -0.06);
  } else {
    const L = md.len, H = md.height;
    const recvLen = L * (md.bullpup ? 0.55 : 0.38);
    const recvZ = md.bullpup ? -L * 0.2 : -recvLen / 2 + 0.06;
    root.add(S(box(0.05, H * 0.5, recvLen, gunMetal(), 0, 0.03, recvZ)));
    const barrelLen = L * (md.bullpup ? 0.35 : 0.45);
    const barrelZ = recvZ - recvLen / 2 - barrelLen / 2;
    root.add(cyl(md.barrel / 2 + 0.004, barrelLen, gunMetal(), 0, 0.04, barrelZ));
    if (def.category !== 'sniper' || id === 'tyrant' || id === 'warden') root.add(S(box(0.055, H * 0.38, barrelLen * 0.6, furniture, 0, 0.03, recvZ - recvLen / 2 - barrelLen * 0.3)));
    else root.add(S(box(0.05, H * 0.32, barrelLen * 0.5, furniture, 0, 0.0, recvZ - recvLen / 2 - barrelLen * 0.25)));
    if (def.silenced) root.add(cyl(md.barrel / 2 + 0.012, 0.16, darkPoly(), 0, 0.04, barrelZ - barrelLen / 2 - 0.07));
    if (def.category === 'shotgun' && md.mag === 'tube') root.add(cyl(0.014, barrelLen * 0.85, gunMetal(), 0, 0.005, barrelZ));
    if (def.category === 'shotgun' && id !== 'sawback') root.add(box(0.055, 0.05, 0.14, furniture, 0, 0.0, barrelZ + 0.05));
    // stock
    if (md.stock > 0) { const st = S(box(0.045, H * 0.55, md.stock, furniture, 0, 0.0, recvZ + recvLen / 2 + md.stock / 2)); st.rotation.x = 0.06; root.add(st); }
    // grip
    const grip = box(0.035, 0.1, 0.045, darkPoly(), 0, -0.05, md.bullpup ? -L * 0.12 : 0.02); grip.rotation.x = 0.3; root.add(grip);
    // magazine
    let mag: THREE.Mesh | undefined;
    const magZ = md.bullpup ? recvZ + recvLen * 0.32 : recvZ - recvLen * 0.18;
    if (md.mag === 'curved') { mag = box(0.03, 0.15, 0.055, def.id === 'av47' ? accent(0x6b3a1b) : gunMetal(), 0, -0.07, magZ); mag.rotation.x = -0.35; }
    else if (md.mag === 'straight') mag = box(0.028, 0.12, 0.05, gunMetal(), 0, -0.055, magZ);
    else if (md.mag === 'drum') mag = cyl(0.07, 0.07, gunMetal(), 0, -0.06, magZ, 16), mag.rotation.set(0, 0, Math.PI / 2);
    else if (md.mag === 'top') mag = box(0.05, 0.035, recvLen * 0.7, mat('translucent', () => new THREE.MeshStandardMaterial({ color: 0x333328, transparent: true, opacity: 0.85 })), 0, 0.075, recvZ - 0.02);
    if (mag) root.add(mag);
    // optics
    if (md.scope) {
      const sc = cyl(0.022, 0.24, gunMetal(), 0, 0.1, recvZ - 0.02, 14); root.add(sc);
      root.add(cyl(0.03, 0.04, gunMetal(), 0, 0.1, recvZ - 0.14, 14), cyl(0.028, 0.03, gunMetal(), 0, 0.1, recvZ + 0.11, 14));
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.026, 14), glassMat()); lens.position.set(0, 0.1, recvZ - 0.161); lens.rotation.y = Math.PI; root.add(lens);
      root.add(box(0.012, 0.03, 0.02, gunMetal(), 0, 0.075, recvZ - 0.07), box(0.012, 0.03, 0.02, gunMetal(), 0, 0.075, recvZ + 0.05));
    } else {
      root.add(box(0.008, 0.022, 0.01, gunMetal(), 0, 0.075, barrelZ - barrelLen / 2 + 0.03));
      root.add(box(0.03, 0.015, 0.02, gunMetal(), 0, 0.065, recvZ + recvLen / 2 - 0.03));
    }
    if (id === 'atlas' || id === 'bulwark') { const bp = box(0.01, 0.12, 0.01, gunMetal(), 0.03, -0.04, barrelZ - barrelLen * 0.3); bp.rotation.z = 0.3; root.add(bp, box(0.01, 0.12, 0.01, gunMetal(), -0.03, -0.04, barrelZ - barrelLen * 0.3).rotateZ(-0.3)); }
    muzzle.position.set(0, 0.04, barrelZ - barrelLen / 2 - (def.silenced ? 0.16 : 0.02));
    ejection.position.set(0.03, 0.05, recvZ);
    const charm = new THREE.Object3D(); charm.position.set(0.03, 0.0, recvZ + recvLen / 2 - 0.02); root.add(charm);
    const stickers = [0, 1, 2, 3].map((i) => { const o = new THREE.Object3D(); o.position.set(0.0255, 0.03, recvZ - recvLen / 2 + 0.03 + i * (recvLen / 4.2)); o.rotation.y = Math.PI / 2; root.add(o); return o; });
    return { root, muzzle, mag, skinned, ejection, charm, stickers };
  }
  const charm = new THREE.Object3D(); charm.position.set(0.02, -0.06, 0.03); root.add(charm);
  root.add(muzzle, ejection);
  return { root, muzzle, skinned, ejection, charm, stickers: [] };
}

export const KNIFE_STYLES = ['classic', 'butterfly', 'karambit', 'tactical', 'bayonet', 'trench', 'flip', 'talon', 'cleaver'] as const;

function buildKnife(root: THREE.Group, style: string, skin: THREE.Material | undefined, skinned: THREE.Mesh[]) {
  const steel = skin ?? mat('steel', () => new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 0.95, roughness: 0.2 }));
  const handleM = accent(style === 'butterfly' ? 0x777777 : style === 'karambit' || style === 'talon' ? 0x222222 : 0x2a2520);
  const blade = (len: number, w: number, curve: number, hook = 0) => {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0); shape.quadraticCurveTo(-len * 0.5, w * 0.1 + curve, -len, w * 0.5 + hook); shape.quadraticCurveTo(-len * 0.6, w + curve * 0.3, 0, w); shape.lineTo(0, 0);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1 });
    g.rotateY(Math.PI / 2); g.translate(-0.003, 0, 0);
    const m = new THREE.Mesh(g, steel); m.castShadow = true; skinned.push(m); return m;
  };
  let b: THREE.Mesh;
  switch (style) {
    case 'karambit': case 'talon': b = blade(0.14, 0.03, -0.06, -0.04); b.position.set(0, 0.0, 0.0); b.rotation.x = -0.6; root.add(b); root.add(cyl(0.018, 0.02, handleM, 0, -0.01, 0.12, 16).rotateY(Math.PI / 2)); break;
    case 'butterfly': b = blade(0.15, 0.025, 0.004); root.add(b, box(0.014, 0.022, 0.12, handleM, 0.008, 0.01, 0.07), box(0.014, 0.022, 0.12, handleM, -0.008, 0.01, 0.07)); break;
    case 'bayonet': case 'trench': b = blade(style === 'trench' ? 0.2 : 0.22, 0.032, 0.01); root.add(b, box(0.06, 0.012, 0.012, gunMetal(), 0, 0.016, 0.005)); break;
    case 'flip': b = blade(0.12, 0.035, 0.02); root.add(b); break;
    case 'cleaver': b = blade(0.13, 0.06, 0.0); root.add(b); break;
    case 'tactical': b = blade(0.17, 0.034, -0.01); root.add(b, box(0.03, 0.01, 0.01, gunMetal(), 0, 0.015, 0.004)); break;
    default: b = blade(0.16, 0.03, 0.008); root.add(b);
  }
  if (style !== 'butterfly' && style !== 'karambit' && style !== 'talon') root.add(box(0.022, 0.03, 0.11, handleM, 0, 0.012, 0.065));
}

// ------------------------------------------------------------------------------------------ player model
export interface PlayerModel { root: THREE.Group; torso: THREE.Group; head: THREE.Mesh; legL: THREE.Group; legR: THREE.Group; armPivot: THREE.Group; weaponSlot: THREE.Group; weaponId: string; t: number; deathT: number; team: Team; nameTag?: THREE.Sprite }

export function buildPlayer(team: Team, agent?: string): PlayerModel {
  const T = team === Team.T;
  const palette = agentPalette(team, agent);
  const cloth = new THREE.MeshStandardMaterial({ color: palette.cloth, roughness: 0.92 });
  const vest = new THREE.MeshStandardMaterial({ color: palette.vest, roughness: 0.85 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xb08460, roughness: 0.8 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.8 });
  const root = new THREE.Group();
  const legL = new THREE.Group(), legR = new THREE.Group();
  for (const [g, x] of [[legL, -0.11], [legR, 0.11]] as const) {
    g.position.set(x, 0.86, 0);
    g.add(box(0.15, 0.45, 0.17, cloth, 0, -0.22, 0), box(0.14, 0.42, 0.15, cloth, 0, -0.63, 0.0), box(0.15, 0.1, 0.26, dark, 0, -0.83, -0.04));
    root.add(g);
  }
  const torso = new THREE.Group(); torso.position.y = 0.88; root.add(torso);
  torso.add(box(0.4, 0.55, 0.24, cloth, 0, 0.28, 0), box(0.44, 0.42, 0.3, vest, 0, 0.32, 0));
  if (T) torso.add(box(0.12, 0.12, 0.08, vest, -0.12, 0.2, -0.17), box(0.12, 0.12, 0.08, vest, 0.0, 0.2, -0.17)); else torso.add(box(0.36, 0.2, 0.06, vest, 0, 0.36, -0.17));
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 12), T ? cloth : skin); head.position.y = 0.72; head.castShadow = true; torso.add(head);
  if (T) { const band = box(0.2, 0.05, 0.12, dark, 0, 0.72, -0.07); torso.add(band); }
  else { const helm = new THREE.Mesh(new THREE.SphereGeometry(0.135, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), vest); helm.position.y = 0.74; torso.add(helm); torso.add(box(0.16, 0.05, 0.04, mat('visor', () => new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.8, roughness: 0.2 })), 0, 0.73, -0.11)); }
  const armPivot = new THREE.Group(); armPivot.position.set(0, 0.5, 0); torso.add(armPivot);
  armPivot.add(box(0.1, 0.1, 0.34, cloth, 0.2, -0.05, -0.12), box(0.1, 0.1, 0.36, cloth, -0.15, -0.06, -0.2));
  armPivot.add(box(0.08, 0.08, 0.08, palette.gloves ? new THREE.MeshStandardMaterial({ color: palette.gloves }) : dark, 0.12, -0.08, -0.3));
  const weaponSlot = new THREE.Group(); weaponSlot.position.set(0.08, -0.04, -0.3); weaponSlot.scale.setScalar(1.05); armPivot.add(weaponSlot);
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return { root, torso, head, legL, legR, armPivot, weaponSlot, weaponId: '', t: 0, deathT: 0, team };
}

function agentPalette(team: Team, agent?: string): { cloth: number; vest: number; gloves?: number } {
  const presets: Record<string, { cloth: number; vest: number; gloves?: number }> = {
    t_default: { cloth: 0x6b5a42, vest: 0x3d3a2e }, t_desert: { cloth: 0xa38b62, vest: 0x5d4d34 }, t_urban: { cloth: 0x3c3f45, vest: 0x22252a, gloves: 0x7a2020 },
    ct_default: { cloth: 0x2f3d52, vest: 0x1f2a38 }, ct_arctic: { cloth: 0xc8ccd2, vest: 0x5a6470 }, ct_jungle: { cloth: 0x3d4f33, vest: 0x2a3524 },
  };
  return presets[agent ?? ''] ?? (team === Team.T ? presets.t_default : presets.ct_default);
}

/** Animates a third-person player: leg swing by speed, crouch, pitch, death fall. */
export function posePlayer(m: PlayerModel, dt: number, speed: number, duck: number, pitch: number, alive: boolean, firing: number) {
  if (!alive) {
    m.deathT = Math.min(1, m.deathT + dt * 2.5);
    const e = 1 - (1 - m.deathT) ** 3;
    m.root.rotation.x = -e * Math.PI / 2 * 0.98; m.root.position.y -= 0; m.torso.position.y = 0.88 - e * 0.1;
    return;
  }
  m.deathT = 0; m.root.rotation.x = 0;
  m.t += dt * (2 + speed * 1.6);
  const swing = Math.min(1, speed / 5) * 0.65 * Math.sin(m.t);
  m.legL.rotation.x = swing; m.legR.rotation.x = -swing;
  const crouch = duck * 0.42;
  m.torso.position.y = 0.88 - crouch; m.legL.position.y = m.legR.position.y = 0.86 - crouch * 0.5;
  m.legL.rotation.x += duck * -0.9; m.legR.rotation.x += duck * -0.9;
  m.torso.rotation.y = Math.sin(m.t) * 0.04 * Math.min(1, speed / 5);
  m.armPivot.rotation.x = pitch * 0.85;
  m.head.rotation.x = pitch * 0.3;
  m.weaponSlot.position.z = -0.3 + firing * 0.04;
}
