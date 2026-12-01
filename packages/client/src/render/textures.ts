import * as THREE from 'three';
import type { MaterialId } from '@os/shared';
import { settings } from '../settings';

/** Procedural texture generation (no external assets). Value-noise + pattern layers on canvases. */
const SIZE = settings.textureQuality === 'high' ? 512 : settings.textureQuality === 'medium' ? 384 : 256;

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Tileable value noise at a given cell count. */
function noiseField(cells: number, seed: number): (x: number, y: number) => number {
  const r = rng(seed); const g = Array.from({ length: cells * cells }, () => r());
  const at = (i: number, j: number) => g[((j % cells + cells) % cells) * cells + ((i % cells + cells) % cells)];
  return (x, y) => {
    const fx = x * cells, fy = y * cells; const i = Math.floor(fx), j = Math.floor(fy); const u = fx - i, v = fy - j;
    const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    return (at(i, j) * (1 - su) + at(i + 1, j) * su) * (1 - sv) + (at(i, j + 1) * (1 - su) + at(i + 1, j + 1) * su) * sv;
  };
}
function fbm(seed: number, octaves = 4, base = 4) {
  const fs = Array.from({ length: octaves }, (_, i) => noiseField(base << i, seed + i * 101));
  return (x: number, y: number) => { let s = 0, a = 0.5, n = 0; for (const f of fs) { s += f(x, y) * a; n += a; a *= 0.5; } return s / n; };
}

type Painter = (ctx: CanvasRenderingContext2D, img: ImageData, rough: ImageData) => void;
const hex = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

function makeCanvas(paint: Painter): { map: HTMLCanvasElement; rough: HTMLCanvasElement; normal: HTMLCanvasElement } {
  const c = document.createElement('canvas'); c.width = c.height = SIZE;
  const r = document.createElement('canvas'); r.width = r.height = SIZE;
  const n = document.createElement('canvas'); n.width = n.height = SIZE;
  const ctx = c.getContext('2d')!, rctx = r.getContext('2d')!, nctx = n.getContext('2d')!;
  const img = ctx.createImageData(SIZE, SIZE), rough = rctx.createImageData(SIZE, SIZE);
  paint(ctx, img, rough);
  ctx.putImageData(img, 0, 0); rctx.putImageData(rough, 0, 0);
  nctx.putImageData(normalFromHeight(img), 0, 0);
  return { map: c, rough: r, normal: n };
}

/** Tangent-space normal map from the albedo's luminance (Sobel, wrap-around so it tiles). */
function normalFromHeight(img: ImageData): ImageData {
  const S = img.width, d = img.data, hgt = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) hgt[i] = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) / 255;
  const out = new ImageData(S, S); const o = out.data; const at = (x: number, y: number) => hgt[((y + S) % S) * S + ((x + S) % S)];
  const k = 2.2 * (S / 256);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
    const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
    let nx = -dx * k, ny = dy * k, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * S + x) * 4; o[i] = (nx * 0.5 + 0.5) * 255; o[i + 1] = (ny * 0.5 + 0.5) * 255; o[i + 2] = (nz * 0.5 + 0.5) * 255; o[i + 3] = 255;
  }
  return out;
}

/** Fills base color with fbm variation and optional pattern function returning a darkening amount (0..1). */
function surface(color: number, variation: number, seed: number, pattern?: (x: number, y: number, n: number) => number, roughBase = 0.85, grainAmt = 0.06): Painter {
  return (_ctx, img, rough) => {
    const [r, g, b] = hex(color); const n = fbm(seed, 5, 3); const grain = noiseField(128, seed + 7);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const u = x / SIZE, v = y / SIZE; const nv = n(u, v); const gr = grain(u, v);
      let k = 1 + (nv - 0.5) * variation + (gr - 0.5) * grainAmt;
      const pd = pattern ? pattern(u, v, nv) : 0; k *= 1 - pd;
      const i = (y * SIZE + x) * 4;
      img.data[i] = Math.min(255, r * k); img.data[i + 1] = Math.min(255, g * k); img.data[i + 2] = Math.min(255, b * k); img.data[i + 3] = 255;
      const rv = Math.min(255, Math.max(0, (roughBase + (nv - 0.5) * 0.2 + pd * 0.1) * 255));
      rough.data[i] = rough.data[i + 1] = rough.data[i + 2] = rv; rough.data[i + 3] = 255;
    }
  };
}

const bricks = (rows: number, cols: number, mortar = 0.06, depth = 0.35) => (u: number, v: number, n: number) => {
  const row = Math.floor(v * rows); const off = row % 2 ? 0.5 / cols : 0;
  const fu = ((u + off) * cols) % 1, fv = (v * rows) % 1;
  const edge = Math.min(fu, 1 - fu) * cols < mortar * cols * 0.5 / cols * cols || Math.min(fv, 1 - fv) < mortar;
  const stoneVar = (Math.sin(Math.floor((u + off) * cols) * 12.9898 + row * 78.233) * 43758.5453) % 1;
  return edge ? depth : Math.abs(stoneVar) * 0.12 + n * 0.05;
};
const tiles = (n: number, line = 0.04, depth = 0.3) => (u: number, v: number) => { const fu = (u * n) % 1, fv = (v * n) % 1; return Math.min(fu, 1 - fu) < line || Math.min(fv, 1 - fv) < line ? depth : 0; };
const planks = (n: number) => (u: number, v: number, nz: number) => { const fv = (v * n) % 1; const grainLine = Math.sin((u * 40 + Math.floor(v * n) * 3.1 + nz * 6) * 3) * 0.05; return (Math.min(fv, 1 - fv) < 0.04 ? 0.4 : 0) + grainLine + 0.05; };
const panels = (n: number) => (u: number, v: number) => { const fu = (u * n) % 1, fv = (v * n) % 1; const rivet = Math.hypot(fu - 0.08, fv - 0.08) < 0.025 || Math.hypot(fu - 0.92, fv - 0.92) < 0.025 ? -0.25 : 0; return (Math.min(fu, 1 - fu) < 0.015 || Math.min(fv, 1 - fv) < 0.015 ? 0.35 : 0) + rivet; };
/** Tileable Worley (cellular) stones: dark mortar where the two nearest feature points are equidistant. */
function worleyStones(n: number, mortar: number) {
  const r = rng(n * 977); const pts: [number, number, number][] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pts.push([(i + 0.15 + r() * 0.7) / n, (j + 0.15 + r() * 0.7) / n, r()]);
  return (u: number, v: number) => {
    let d1 = 9, d2 = 9, shade = 0;
    const ci = Math.floor(u * n), cj = Math.floor(v * n);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ii = (ci + di + n) % n, jj = (cj + dj + n) % n; const p = pts[jj * n + ii];
      const px = p[0] + Math.floor((ci + di) / n) * 1 + (ci + di < 0 ? 0 : 0), py = p[1] + Math.floor((cj + dj) / n);
      const d = Math.hypot(u - px, v - py);
      if (d < d1) { d2 = d1; d1 = d; shade = p[2]; } else if (d < d2) d2 = d;
    }
    return (d2 - d1) * n < mortar * n * 0.6 ? 0.4 : 0.08 + shade * 0.22 + (d1 * n) * 0.1;
  };
}
const stripes = (u: number, v: number) => (((u + v) * 6) % 1 < 0.5 ? 0 : 0.85);
const grate = (u: number, v: number) => { const fu = (u * 16) % 1, fv = (v * 16) % 1; return fu < 0.2 || fv < 0.2 ? 0 : 0.75; };

const DEFS: Record<MaterialId, { paint: Painter; scale: number; metal?: number; color?: number }> = {
  sand: { paint: surface(0xd9bd8c, 0.35, 11, (u, v, n) => Math.max(0, Math.sin((u * 3 + n * 2) * 6.28) * 0.04), 0.95, 0.12), scale: 4 },
  sandstone: { paint: surface(0xcfae7c, 0.3, 12, bricks(6, 3, 0.05, 0.28), 0.9), scale: 3 },
  plaster: { paint: surface(0xd8c7a6, 0.25, 13, (u, v, n) => (n > 0.68 ? 0.18 : 0), 0.92), scale: 3 },
  plaster_blue: { paint: surface(0x6f9cc0, 0.28, 14, (u, v, n) => (n > 0.7 ? 0.25 : 0), 0.9), scale: 3 },
  plaster_ochre: { paint: surface(0xd59a52, 0.3, 15, (u, v, n) => (n > 0.7 ? 0.2 : 0), 0.9), scale: 3 },
  plaster_white: { paint: surface(0xe9e4d8, 0.18, 16, (u, v, n) => (n > 0.72 ? 0.15 : 0), 0.9), scale: 3 },
  concrete: { paint: surface(0x9a9a96, 0.3, 17, tiles(2, 0.008, 0.15), 0.9), scale: 4 },
  concrete_dark: { paint: surface(0x5d605f, 0.3, 18, tiles(2, 0.008, 0.15), 0.88), scale: 4 },
  metal: { paint: surface(0x7c8288, 0.15, 19, panels(2), 0.45), scale: 2, metal: 0.7 },
  metal_rust: { paint: surface(0x7a5038, 0.5, 20, (u, v, n) => (n > 0.6 ? -0.2 : 0.1), 0.75), scale: 2, metal: 0.4 },
  metal_grate: { paint: surface(0x6a6e70, 0.2, 21, grate, 0.5), scale: 1, metal: 0.6 },
  wood: { paint: surface(0x8a6440, 0.25, 22, planks(6), 0.8), scale: 2 },
  crate: { paint: surface(0x9b7a4c, 0.2, 23, (u, v, n) => { const b = Math.min(u, 1 - u, v, 1 - v) < 0.07 ? 0.25 : 0; const d = Math.abs(u - v) < 0.05 || Math.abs(u + v - 1) < 0.05 ? 0.2 : 0; return b + d + planks(5)(u, v, n) * 0.5; }, 0.85), scale: 1.6 },
  brick: { paint: surface(0x9c5a3f, 0.25, 24, bricks(10, 4, 0.06, 0.45), 0.9), scale: 2.5 },
  cobble: { paint: surface(0x7d7568, 0.25, 25, worleyStones(9, 0.05), 0.9), scale: 3 },
  tile_roof: { paint: surface(0xa5492e, 0.25, 26, (u, v) => { const fv = (v * 8) % 1; const fu = ((u + (Math.floor(v * 8) % 2) * 0.083) * 6) % 1; return fv > 0.85 ? 0.35 : Math.abs(fu - 0.5) > 0.45 ? 0.25 : fv * 0.15; }, 0.85), scale: 1.1 },
  asphalt: { paint: surface(0x3c3d40, 0.25, 27, undefined, 0.95, 0.2), scale: 4 },
  grass: { paint: surface(0x5d7a3a, 0.45, 28, undefined, 0.95, 0.25), scale: 3 },
  tile_floor: { paint: surface(0xc9c2b2, 0.12, 29, tiles(4, 0.025, 0.3), 0.5), scale: 2 },
  glass: { paint: surface(0x7fa6b8, 0.1, 30, undefined, 0.15), scale: 2, metal: 0.2 },
  hazard: { paint: surface(0xd8b21c, 0.15, 31, stripes, 0.7), scale: 1 },
  stone: { paint: surface(0xb9a888, 0.3, 32, tiles(3, 0.02, 0.25), 0.9), scale: 3 },
  dirt: { paint: surface(0x7d6347, 0.45, 33, undefined, 0.98, 0.2), scale: 4 },
  scaffold: { paint: surface(0x46617d, 0.15, 34, panels(1), 0.5), scale: 1, metal: 0.6 },
};

const NORMAL_STRENGTH: Partial<Record<MaterialId, number>> = { brick: 1.5, cobble: 1.2, sandstone: 1.4, stone: 1.3, tile_roof: 1.5, crate: 1.2, wood: 1.1, sand: 0.7, dirt: 1.0, concrete: 0.8, concrete_dark: 0.8, metal: 0.6, metal_rust: 1.0, plaster: 0.7, plaster_blue: 0.7, plaster_ochre: 0.7, plaster_white: 0.6, tile_floor: 1.0, metal_grate: 1.4, asphalt: 0.8 };
const cache = new Map<string, THREE.MeshStandardMaterial>();
export function worldMaterial(id: MaterialId, anisotropy = 4): THREE.MeshStandardMaterial {
  let m = cache.get(id);
  if (m) return m;
  const d = DEFS[id] ?? DEFS.concrete;
  const { map, rough, normal } = makeCanvas(d.paint);
  const tex = new THREE.CanvasTexture(map); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = Math.max(anisotropy, 8);
  const rtex = new THREE.CanvasTexture(rough); rtex.wrapS = rtex.wrapT = THREE.RepeatWrapping;
  const ntex = new THREE.CanvasTexture(normal); ntex.wrapS = ntex.wrapT = THREE.RepeatWrapping; ntex.anisotropy = 8;
  const bump = NORMAL_STRENGTH[id] ?? 1;
  m = new THREE.MeshStandardMaterial({ map: tex, roughnessMap: rtex, normalMap: ntex, normalScale: new THREE.Vector2(bump, bump), roughness: 1, metalness: d.metal ?? 0, vertexColors: true });
  if (id === 'glass') { m.transparent = true; m.opacity = 0.45; }
  m.userData.scale = d.scale;
  cache.set(id, m);
  return m;
}
export const materialScale = (id: MaterialId) => DEFS[id]?.scale ?? 3;

/** Soft round sprite for smoke/fire/particles. */
export function radialSprite(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)', size = 128, noisy = false): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = size; const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2); g.addColorStop(0, inner); g.addColorStop(1, outer);
  ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  if (noisy) {
    const img = ctx.getImageData(0, 0, size, size); const n = fbm(5, 4, 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const i = (y * size + x) * 4; img.data[i + 3] *= 0.55 + n(x / size, y / size) * 0.9; }
    ctx.putImageData(img, 0, 0);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Text decal (site letters, signs). */
export function textTexture(text: string, color: string, bg = 'rgba(0,0,0,0)', font = 'bold 200px Rajdhani, Arial'): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256; const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 512, 256); ctx.font = font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = color; ctx.globalAlpha = 0.9; ctx.fillText(text, 256, 136);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export { fbm, noiseField, rng };
