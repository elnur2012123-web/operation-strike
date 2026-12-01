import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MapDef, World, Brush, mapWorld } from '@os/shared';
import { fbm, rng } from './textures';

/**
 * Procedural set dressing derived from the map geometry (visual only, never collides):
 * facade windows/shutters, grime streaks, ground contact shadows, scattered debris & vegetation,
 * distant terrain or skyline, and a drifting cloud layer.
 */
type Face = { b: Brush; axis: 'x' | 'z'; side: 1 | -1; plane: number; a0: number; a1: number; y0: number; y1: number; nx: number; nz: number };

interface Style { frame: number; glassLit: number; shutters: number[]; sill: number; winW: number; winH: number; spacing: number; streak: number; scatter: ('rock' | 'grass' | 'trash' | 'plank' | 'leaf')[]; stains: boolean; hills: number | null; skyline: boolean }
const STYLES: Record<string, Style> = {
  sunscar: { frame: 0x5a3c22, glassLit: 0.15, shutters: [0x4a6a8a, 0x7a5030], sill: 0xc8b48a, winW: 0.9, winH: 1.25, spacing: 3.6, streak: 0x3a2a18, scatter: ['rock', 'rock', 'grass', 'trash'], stains: false, hills: 0xc8a878, skyline: false },
  bazaar: { frame: 0xf0ece4, glassLit: 0.2, shutters: [0x2e6e9a, 0x3a7a5a, 0x2a5a8a], sill: 0xe8e0d0, winW: 0.85, winH: 1.3, spacing: 3.0, streak: 0x4a3a28, scatter: ['rock', 'trash', 'leaf'], stains: false, hills: 0xc8b890, skyline: false },
  reactor: { frame: 0x50565c, glassLit: 0.3, shutters: [], sill: 0x7a7e82, winW: 1.8, winH: 0.9, spacing: 4.2, streak: 0x2a2a28, scatter: ['rock', 'trash', 'plank'], stains: true, hills: 0x7a8278, skyline: false },
  skyframe: { frame: 0x3a3e44, glassLit: 0.25, shutters: [], sill: 0x8a8a88, winW: 1.6, winH: 1.5, spacing: 3.2, streak: 0x262626, scatter: ['plank', 'rock', 'trash'], stains: true, hills: null, skyline: true },
  oldquarter: { frame: 0x4a3018, glassLit: 0.25, shutters: [0x3e5a2a, 0x6a3a22, 0x2a4a5a], sill: 0xd8ccb4, winW: 0.8, winH: 1.3, spacing: 3.2, streak: 0x3a3020, scatter: ['grass', 'grass', 'rock', 'leaf'], stains: false, hills: 0x6a7a4a, skyline: false },
};
const WALLISH = new Set(['sandstone', 'plaster', 'plaster_blue', 'plaster_ochre', 'plaster_white', 'concrete', 'concrete_dark', 'brick', 'stone', 'metal', 'metal_rust']);

function exposedFaces(map: MapDef, world: World): Face[] {
  const W = map.cols * map.cell, D = map.rows * map.cell; const out: Face[] = [];
  const open = (x: number, y: number, z: number) => x > 0.5 && z > 0.5 && x < W - 0.5 && z < D - 0.5 && world.boxFree({ min: { x: x - 0.2, y: y - 0.2, z: z - 0.2 }, max: { x: x + 0.2, y: y + 0.2, z: z + 0.2 } }) && world.groundHeight(x, z, y) > y - 9;
  for (const b of map.brushes) {
    if (b.noCollide || !WALLISH.has(b.mat) || b.max.y - Math.max(0, b.min.y) < 3) continue;
    for (const axis of ['x', 'z'] as const) for (const side of [1, -1] as const) {
      const plane = side > 0 ? b.max[axis] : b.min[axis]; const along = axis === 'x' ? 'z' : 'x';
      const f: Face = { b, axis, side, plane, a0: b.min[along], a1: b.max[along], y0: Math.max(0, b.min.y), y1: b.max.y, nx: axis === 'x' ? side : 0, nz: axis === 'z' ? side : 0 };
      if (f.a1 - f.a0 < 1.5) continue;
      out.push(f);
    }
  }
  // keep only faces with open air in front somewhere
  return out.filter((f) => { const mid = (f.a0 + f.a1) / 2; const y = Math.min(f.y1 - 0.5, f.y0 + 2.5); const p = pointOn(f, mid, y, 0.5); return open(p.x, p.y, p.z); }).map((f) => Object.assign(f, { open }));
}
function pointOn(f: Face, a: number, y: number, out: number): THREE.Vector3 {
  return f.axis === 'x' ? new THREE.Vector3(f.plane + f.side * out, y, a) : new THREE.Vector3(a, y, f.plane + f.side * out);
}
/** Matrix placing a local XY-plane object (facing +Z) onto a face at (a, y) pushed out by `out`. */
function faceMatrix(f: Face, a: number, y: number, out: number): THREE.Matrix4 {
  const p = pointOn(f, a, y, out); const rotY = Math.atan2(f.nx, f.nz);
  return new THREE.Matrix4().makeRotationY(rotY).setPosition(p);
}

function gradientTex(kind: 'streak' | 'contact' | 'stain' | 'grass' | 'cloud', seed = 1): THREE.CanvasTexture {
  const S = kind === 'cloud' ? 512 : 128; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!; const img = g.createImageData(S, S); const f = fbm(seed * 13 + 7, 5, kind === 'cloud' ? 4 : 3);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S; let a = 0; let lum = 0;
    if (kind === 'streak') { const col = f(u * 0.6, 0.1) * 1.4; a = Math.max(0, (1 - v) * col - 0.25) * Math.sin(u * Math.PI) * (0.6 + f(u * 3, v * 0.3) * 0.6); }
    else if (kind === 'contact') a = Math.pow(1 - v, 2.2) * (0.75 + f(u, v) * 0.4);
    else if (kind === 'stain') { const d = Math.hypot(u - 0.5, v - 0.5) * 2; a = Math.max(0, 1 - d - (f(u, v) - 0.5) * 0.9) * 0.9; lum = 10; }
    else if (kind === 'grass') { const blade = Math.abs(Math.sin(u * 40 + f(u, v) * 6)) > 0.75 && v > 0.15 + Math.abs(u - 0.5) * 0.8 * (1 - f(u * 2, 0) * 0.5); a = blade ? 1 : 0; lum = 120 + v * 90; }
    else { const n = f(u, v); a = Math.max(0, Math.min(1, (n - 0.56) * 3.0)) * Math.min(1, Math.min(v, 1 - v) * 6); lum = 255; }
    const i = (y * S + x) * 4; img.data[i] = lum; img.data[i + 1] = kind === 'grass' ? lum * 0.95 : lum; img.data[i + 2] = kind === 'grass' ? lum * 0.55 : lum; img.data[i + 3] = Math.min(255, a * 255);
  }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; if (kind === 'cloud') { t.wrapS = THREE.RepeatWrapping; } return t;
}

export function buildDressing(map: MapDef, quality: 'low' | 'medium' | 'high'): { group: THREE.Group; update: (t: number) => void } {
  const group = new THREE.Group(); group.name = 'dressing';
  const st = STYLES[map.id] ?? STYLES.sunscar; const r = rng(map.id.length * 7919 + 11);
  const world = mapWorld(map.id).world; const faces = exposedFaces(map, world) as (Face & { open: (x: number, y: number, z: number) => boolean })[];
  const geos = new Map<string, THREE.BufferGeometry[]>(); const mats = new Map<string, THREE.Material>();
  const put = (key: string, mat: () => THREE.Material, g: THREE.BufferGeometry, m: THREE.Matrix4) => { g.applyMatrix4(m); let l = geos.get(key); if (!l) { geos.set(key, (l = [])); mats.set(key, mat()); } l.push(g.index ? g.toNonIndexed() : g); };
  const std = (c: number, rough = 0.8, metal = 0) => () => new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });

  // ---------------- facade windows
  for (const f of faces) {
    const h = f.y1 - f.y0; const w = f.a1 - f.a0;
    if (w < 2.6) continue;
    const firstY = h >= 5.5 ? f.y0 + 3.5 : f.y0 + 2.4;
    const n = Math.floor((w - 0.8) / st.spacing); if (n < 1) continue;
    const start = f.a0 + (w - (n - 1) * st.spacing) / 2;
    for (let i = 0; i < n; i++) for (let y = firstY; y + st.winH / 2 + 0.5 < f.y1; y += 3.3) {
      const a = start + i * st.spacing + (r() - 0.5) * 0.3;
      if (r() < 0.18) continue;
      const p = pointOn(f, a, y, 0.6); if (!f.open(p.x, p.y, p.z)) continue;
      const lit = r() < st.glassLit;
      const ww = st.winW, wh = st.winH;
      put(lit ? 'glassLit' : 'glass', lit ? () => new THREE.MeshStandardMaterial({ color: 0x3a2a18, emissive: 0xffb466, emissiveIntensity: 1.4, roughness: 0.4 }) : () => new THREE.MeshPhysicalMaterial({ color: 0x1a2430, roughness: 0.08, metalness: 0.6, clearcoat: 1 }),
        new THREE.PlaneGeometry(ww, wh), faceMatrix(f, a, y, 0.012));
      const fm = 'frame'; const fr = std(st.frame, 0.7, map.id === 'skyframe' || map.id === 'reactor' ? 0.6 : 0);
      for (const [bw, bh, ox, oy] of [[ww + 0.16, 0.08, 0, wh / 2 + 0.04], [ww + 0.16, 0.08, 0, -wh / 2 - 0.04], [0.08, wh, -ww / 2 - 0.04, 0], [0.08, wh, ww / 2 + 0.04, 0], [0.04, wh, 0, 0]] as const) {
        if (bw === 0.04 && st.winW > 1.2) { /* mullion only on tall single windows */ }
        put(fm, fr, new THREE.BoxGeometry(bw, bh, 0.07), faceMatrix(f, a + 0, y, 0.035).multiply(new THREE.Matrix4().makeTranslation(ox, oy, 0)));
      }
      put('sill', std(st.sill, 0.85), new THREE.BoxGeometry(ww + 0.3, 0.07, 0.16), faceMatrix(f, a, y - wh / 2 - 0.1, 0.07));
      if (st.shutters.length && r() < 0.8) {
        const sc = st.shutters[Math.floor(r() * st.shutters.length)]; const open = r() < 0.7;
        for (const s of [-1, 1]) {
          const g = new THREE.BoxGeometry(ww / 2, wh + 0.06, 0.03);
          for (let k = 0; k < 6; k++) { /* louvers baked as shading via vertex colors would need attributes; keep flat */ }
          const m = open ? faceMatrix(f, a + s * (ww * 0.75 + 0.06), y, 0.05) : faceMatrix(f, a + s * ww / 4, y, 0.05);
          put('shut' + sc, std(sc, 0.75), g, m);
        }
      }
      if (map.id === 'oldquarter' || map.id === 'bazaar') if (r() < 0.25) put('flower', std(0x7a4020, 0.9), new THREE.BoxGeometry(ww, 0.18, 0.2), faceMatrix(f, a, y - wh / 2 - 0.04, 0.16));
    }
  }

  // ---------------- grime streaks under ledges and ground contact darkening
  const streakTex = gradientTex('streak', 3); const contactTex = gradientTex('contact', 5);
  const decal = (tex: THREE.Texture, color: number, opacity: number) => () => new THREE.MeshBasicMaterial({ map: tex, color, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, fog: true });
  for (const f of faces) {
    const w = f.a1 - f.a0; const ns = Math.floor(w / 1.6);
    for (let i = 0; i < ns; i++) {
      if (r() < 0.35) continue;
      const sw = 0.6 + r() * 1.6, sh = 1.2 + r() * Math.min(4, (f.y1 - f.y0) * 0.6); const a = f.a0 + (i + 0.5) * (w / ns) + (r() - 0.5);
      if (a - sw / 2 < f.a0 || a + sw / 2 > f.a1) continue;
      put('streak', decal(streakTex, st.streak, 0.55), new THREE.PlaneGeometry(sw, sh), faceMatrix(f, a, f.y1 - 0.42 - sh / 2, 0.006));
    }
    if (f.y0 <= 0.05) for (let a = f.a0; a < f.a1 - 0.3; a += 2) {
      const len = Math.min(2, f.a1 - a); const p = pointOn(f, a + len / 2, 0.3, 0.45);
      if (!f.open(p.x, 0.6, p.z) || Math.abs(world.groundHeight(p.x, p.z, 1)) > 0.05) continue;
      const g = new THREE.PlaneGeometry(len, 0.9); g.rotateX(-Math.PI / 2); g.translate(0, 0.012, 0.45);
      put('contact', decal(contactTex, 0x000000, 0.42), g, new THREE.Matrix4().makeRotationY(Math.atan2(f.nx, f.nz)).setPosition(pointOn(f, a + len / 2, 0, 0)));
    }
  }
  // oil / water stains on industrial floors
  if (st.stains) { const stain = gradientTex('stain', 9); const W = map.cols * map.cell, D = map.rows * map.cell; for (let i = 0; i < 60; i++) { const x = r() * W, z = r() * D; const gh = world.groundHeight(x, z, 20); if (gh < -0.5 || !world.boxFree({ min: { x: x - 0.5, y: gh + 0.05, z: z - 0.5 }, max: { x: x + 0.5, y: gh + 1, z: z + 0.5 } })) continue; const s = 0.8 + r() * 2.4; const g = new THREE.PlaneGeometry(s, s); g.rotateX(-Math.PI / 2); g.rotateY(r() * 6); put('stain', decal(stain, 0x101010, 0.5), g, new THREE.Matrix4().makeTranslation(x, gh + 0.01, z)); } }

  // ---------------- merge static meshes
  for (const [key, list] of geos) {
    if (!list.length) continue;
    const merged = mergeGeometries(list.map((g) => { if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)); return g; }), false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mats.get(key)!); mesh.name = 'dress_' + key;
    const transparent = (mats.get(key) as any).transparent; mesh.castShadow = !transparent && key !== 'glass' && key !== 'glassLit'; mesh.receiveShadow = !transparent; if (transparent) mesh.renderOrder = 1;
    group.add(mesh);
  }

  // ---------------- scattered debris & vegetation (instanced)
  if (quality !== 'low') {
    const kinds = st.scatter; const count = quality === 'high' ? 900 : 500;
    const rock = new THREE.DodecahedronGeometry(1, 0); const grassTex = gradientTex('grass', 4);
    const tuft = mergeGeometries([new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0).rotateY(Math.PI / 2), new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0).rotateY(Math.PI / 4)])!;
    const defs: Record<string, { geo: THREE.BufferGeometry; mat: THREE.Material; scale: [number, number]; flat?: boolean }> = {
      rock: { geo: rock, mat: new THREE.MeshStandardMaterial({ color: map.id === 'reactor' || map.id === 'skyframe' ? 0x6a6a66 : 0xa08c6c, roughness: 0.95, flatShading: true }), scale: [0.04, 0.13] },
      grass: { geo: tuft, mat: new THREE.MeshStandardMaterial({ map: grassTex, alphaTest: 0.5, side: THREE.DoubleSide, color: map.id === 'oldquarter' ? 0x7a8a4a : 0xb0a060, roughness: 1 }), scale: [0.25, 0.55] },
      trash: { geo: new THREE.PlaneGeometry(1, 0.7).rotateX(-Math.PI / 2), mat: new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 1, side: THREE.DoubleSide }), scale: [0.12, 0.25], flat: true },
      leaf: { geo: new THREE.CircleGeometry(1, 5).rotateX(-Math.PI / 2), mat: new THREE.MeshStandardMaterial({ color: 0x8a6a2a, roughness: 1, side: THREE.DoubleSide }), scale: [0.04, 0.07], flat: true },
      plank: { geo: new THREE.BoxGeometry(1, 0.05, 0.14), mat: new THREE.MeshStandardMaterial({ color: 0x8a6a44, roughness: 0.9 }), scale: [0.5, 1.4], flat: true },
    };
    const inst: Record<string, THREE.Matrix4[]> = {};
    const groundFaces = faces.filter((f) => f.y0 <= 0.05);
    for (let i = 0; i < count && groundFaces.length; i++) {
      const f = groundFaces[Math.floor(r() * groundFaces.length)]; const kind = kinds[Math.floor(r() * kinds.length)];
      const a = f.a0 + r() * (f.a1 - f.a0); const out = 0.15 + Math.pow(r(), 2) * 1.4; const p = pointOn(f, a, 0, out);
      const gh = world.groundHeight(p.x, p.z, 1.5); if (gh < -0.5 || Math.abs(gh) > 0.05 || !f.open(p.x, gh + 0.4, p.z)) continue;
      const d = defs[kind]; const s = d.scale[0] + r() * (d.scale[1] - d.scale[0]);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(p.x, gh + (d.flat ? 0.008 : kind === 'rock' ? s * 0.4 : 0), p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(kind === 'rock' ? r() * 3 : 0, r() * 6.28, 0)), new THREE.Vector3(s, kind === 'rock' ? s * 0.7 : s, s));
      (inst[kind] ??= []).push(m);
    }
    for (const [kind, ms] of Object.entries(inst)) {
      const d = defs[kind]; const im = new THREE.InstancedMesh(d.geo, d.mat, ms.length); ms.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = kind === 'rock' || kind === 'plank'; im.receiveShadow = true; im.name = 'scatter_' + kind; group.add(im);
    }
  }

  // ---------------- horizon: hills or skyline
  const W = map.cols * map.cell, D = map.rows * map.cell; const cx = W / 2, cz = D / 2;
  if (st.hills !== null) {
    const segs = 96; const f = fbm(map.id.length * 31, 4, 3); const pos: number[] = [];
    const ring = (rad: number, hMin: number, hMax: number, phase: number) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        const hh = (k: number) => hMin + Math.pow(f(((k % segs) / segs * 3 + phase) % 1, phase), 1.6) * (hMax - hMin) * 1.4 + (f(((k % segs) / segs * 9) % 1, phase + 0.3) - 0.5) * 18; const h0 = hh(i), h1 = hh(i + 1);
        const p = (a: number, r2: number, y: number) => [cx + Math.cos(a) * r2, y, cz + Math.sin(a) * r2];
        pos.push(...p(a0, rad, -2), ...p(a1, rad, -2), ...p(a1, rad + 60, h1), ...p(a0, rad, -2), ...p(a1, rad + 60, h1), ...p(a0, rad + 60, h0));
        pos.push(...p(a0, rad + 60, h0), ...p(a1, rad + 60, h1), ...p(a1, rad + 200, h1 * 0.4), ...p(a0, rad + 60, h0), ...p(a1, rad + 200, h1 * 0.4), ...p(a0, rad + 200, h0 * 0.4));
      }
    };
    ring(180, 25, 85, 0.1); ring(320, 50, 140, 0.55);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const hillCol = new THREE.Color(st.hills).lerp(new THREE.Color(map.theme.fog), 0.45);
    const hills = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: hillCol, roughness: 1, flatShading: true, side: THREE.DoubleSide })); hills.name = 'hills'; group.add(hills);
  }
  if (st.skyline) {
    const lit = new THREE.MeshStandardMaterial({ color: 0x6a7480, roughness: 0.6, metalness: 0.3, emissive: 0xffd8a0, emissiveIntensity: 0.0 });
    const bg: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 70; i++) { const a = r() * Math.PI * 2; const rad = 160 + r() * 260; const w = 14 + r() * 26, h = 30 + Math.pow(r(), 1.5) * 150; const g = new THREE.BoxGeometry(w, h, w * (0.7 + r() * 0.6)); g.translate(cx + Math.cos(a) * rad, h / 2 - 2, cz + Math.sin(a) * rad); bg.push(g); }
    const sk = new THREE.Mesh(mergeGeometries(bg)!, lit); sk.name = 'skyline'; group.add(sk);
  }

  // ---------------- clouds (drifting dome)
  const cloudTex = gradientTex('cloud', map.id.length);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, depthWrite: false, side: THREE.BackSide, fog: false, opacity: map.id === 'reactor' ? 0.7 : 0.55 }));
  dome.position.set(cx, -60, cz); dome.renderOrder = -1; dome.name = 'clouds'; group.add(dome);
  return { group, update: (t: number) => { cloudTex.offset.x = (t * 0.0015) % 1; } };
}
