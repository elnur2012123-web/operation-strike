import * as THREE from 'three';
import { CATALOG, FinishStyle, parseVisualKey, CharmDef, StickerDef } from '@os/shared';
import { fbm, noiseField, rng } from './textures';

const SIZE = 256;
const cache = new Map<string, THREE.MeshStandardMaterial>();

const hexRgb = (h: string) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);

/** Paints a finish pattern. Seed shifts/rotates the pattern; wear adds scratches and edge wear. */
export function paintFinish(finish: FinishStyle | 'vanilla', colors: [string, string, string], seed: number, wear: number, size = SIZE): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d')!;
  const img = g.createImageData(size, size); const d = img.data;
  const [c0, c1, c2] = colors.map(hexRgb);
  const n = fbm(seed + 3, 5, 3), n2 = noiseField(6, seed + 9), cells = noiseField(12, seed + 17);
  const ox = (seed % 97) / 97, oy = (seed % 61) / 61;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x / size + ox) % 1, v = (y / size + oy) % 1; const nv = n(u, v);
    let col: number[];
    switch (finish) {
      case 'dragon': { const scale = Math.abs(Math.sin(u * 40 + Math.sin(v * 12) * 3) * Math.sin(v * 40 + Math.cos(u * 9) * 3)); const body = Math.sin((u * 2 + nv) * Math.PI * 2 + v * 6) > 0.2; col = body ? mix(c1, c2, scale) : mix(c0, c1, nv * 0.6); break; }
      case 'neon': { const l1 = Math.abs(Math.sin((u + v * 0.5) * 18 + nv * 4)) < 0.08, l2 = Math.abs(Math.sin((u * 0.6 - v) * 14 + nv * 3)) < 0.06; col = l1 ? c1 : l2 ? c2 : mix(c0, [0, 0, 0], 0.3 - nv * 0.2); break; }
      case 'carbon': { const w = ((Math.floor(u * 32) + Math.floor(v * 32)) % 2) ? Math.sin(u * 32 * Math.PI) ** 2 : Math.sin(v * 32 * Math.PI) ** 2; col = mix(c0, c2, w * 0.6); if (c2[0] > 150 && Math.abs(v - 0.5) < 0.02) col = c2; break; }
      case 'marble': { const vein = Math.abs(Math.sin((u * 3 + nv * 5) * Math.PI)); col = vein < 0.06 ? c2 : mix(c0, c1, nv); break; }
      case 'gold': { const sh = 0.5 + 0.5 * Math.sin((u * 1.5 + v) * Math.PI * 2 + nv * 2); col = mix(c0, mix(c1, c2, sh), 0.85); break; }
      case 'crimson': { const web = Math.min(Math.abs(Math.sin(Math.atan2(v - 0.5, u - 0.5) * 8)), Math.abs(Math.sin(Math.hypot(u - 0.5, v - 0.5) * 50))); col = web < 0.08 ? c2 : mix(c0, c1, nv); break; }
      case 'ice': { const cr = cells(u, v); col = Math.abs(cr - 0.5) < 0.03 ? [255, 255, 255] : mix(c0, c1, nv * 1.2 - 0.2); if (nv > 0.7) col = mix(col, c2, 0.5); break; }
      case 'cyber': { const gx = (u * 16) % 1, gy = (v * 16) % 1; const tr = (gx < 0.06 && n2(u, v) > 0.5) || (gy < 0.06 && n2(v, u) > 0.5); col = tr ? (n2(u * 2, v * 2) > 0.5 ? c1 : c2) : mix(c0, c1, Math.max(0, v - 0.6)); break; }
      case 'camo': { const a = n(u * 1.3, v * 1.3); col = a < 0.42 ? c2 : a < 0.55 ? c0 : c1; break; }
      case 'holo': { const h = (u + v + nv) % 1; col = h < 0.33 ? mix(c0, c1, h * 3) : h < 0.66 ? mix(c1, c2, (h - 0.33) * 3) : mix(c2, c0, (h - 0.66) * 3); break; }
      case 'tiger': { const s = Math.sin((u * 10 + nv * 3) * Math.PI); col = s > 0.55 ? c1 : mix(c0, c2, nv * 0.6); break; }
      case 'circuit': { const gx = (u * 12) % 1, gy = (v * 12) % 1; const pad = Math.hypot(gx - 0.5, gy - 0.5) < 0.12 && cells(u, v) > 0.6; const trace = (Math.abs(gx - 0.5) < 0.05 && n2(u, v) > 0.45) || (Math.abs(gy - 0.5) < 0.05 && n2(v, u) > 0.45); col = pad ? c2 : trace ? c1 : c0; break; }
      case 'galaxy': { const st = noiseField(128, seed)(u, v) > 0.985; col = st ? [255, 255, 255] : mix(c0, mix(c1, c2, n2(u, v)), Math.pow(nv, 1.5)); break; }
      case 'sakura': { const pet = cells(u * 1.5, v * 1.5) > 0.72; col = pet ? c2 : mix(c0, c1, nv * 0.8); break; }
      case 'urban': { const a = Math.floor(u * 8 + nv * 2) + Math.floor(v * 8 + nv * 2); col = a % 3 === 0 ? c0 : a % 3 === 1 ? c1 : c2; break; }
      case 'desert': { const a = n(u * 1.6, v * 0.8); col = a < 0.45 ? c1 : a < 0.6 ? c0 : c2; break; }
      case 'lava': { const cr = Math.abs(cells(u, v) - 0.5); col = cr < 0.05 ? mix(c2, c1, cr * 20) : mix(c0, [30, 10, 5], nv); break; }
      case 'toxic': { const drip = Math.sin(u * 30) * 0.1 + v; col = (drip + nv * 0.5) % 0.3 < 0.06 ? c1 : mix(c0, c2, nv * 0.4); break; }
      case 'ocean': { const w = Math.sin((u * 6 + Math.sin(v * 8 + nv * 4)) * Math.PI); col = mix(c0, c1, (w + 1) / 2); if (w > 0.85) col = c2; break; }
      case 'damascus': { const w = Math.sin((v * 20 + Math.sin(u * 6 + nv * 8) * 2) * Math.PI); col = mix(c0, c2, (w + 1) / 2 * 0.8 + 0.1); break; }
      case 'fade': { const t = Math.min(1, Math.max(0, u + (seed % 100) / 400)); col = t < 0.5 ? mix(c0, c1, t * 2) : mix(c1, c2, (t - 0.5) * 2); break; }
      case 'stripes': { const s = (u * 4 + v * 0.0) % 1; col = s < 0.15 ? c1 : s < 0.2 ? c2 : c0; break; }
      case 'hex': { const hx = u * 14, hy = v * 14 * 1.15; const qx = hx - Math.floor(hx), qy = hy - Math.floor(hy); const edge = Math.min(qx, 1 - qx, qy, 1 - qy) < 0.07; col = edge ? c1 : mix(c0, c2, cells(Math.floor(hx) / 14, Math.floor(hy) / 14) * 0.5); break; }
      case 'vanilla': col = mix(c1, c0, nv * 0.6); break;
      default: col = mix(c0, c1, nv * 0.5);
    }
    // wear: scratches + paint loss revealing metal
    const scratch = wear > 0.07 && Math.abs(Math.sin((u * 220 + v * 37) * (1 + nv))) > 1 - wear * 0.12 && n2(u * 3, v * 3) > 0.55;
    const loss = wear > 0.15 && nv > 1.05 - wear * 0.55;
    if (scratch || loss) col = mix(col, [150, 152, 155], scratch ? 0.7 : 0.85);
    const i = (y * size + x) * 4; d[i] = col[0]; d[i + 1] = col[1]; d[i + 2] = col[2]; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

/** Material for a cosmetic visual key ("defId|wear|seed|stickers|charm") or bare def id. */
export function cosmeticMaterial(key: string): THREE.MeshStandardMaterial | undefined {
  let m = cache.get(key); if (m) return m;
  const v = parseVisualKey(key); const def = CATALOG[v.defId] as any;
  if (!def || (def.kind !== 'skin' && def.kind !== 'knife')) return undefined;
  const canvas = paintFinish(def.finish, def.colors, v.seed, v.wear);
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(5, 5);
  const metallic = ['gold', 'damascus', 'fade', 'holo', 'vanilla', 'ice'].includes(def.finish);
  m = new THREE.MeshStandardMaterial({ map: tex, metalness: metallic ? 0.85 : 0.35, roughness: metallic ? 0.25 : 0.5 - (1 - v.wear) * 0.15, emissive: def.finish === 'neon' || def.finish === 'cyber' ? new THREE.Color(def.colors[1]) : new THREE.Color(0), emissiveIntensity: def.finish === 'neon' || def.finish === 'cyber' ? 0.25 : 0, emissiveMap: def.finish === 'neon' || def.finish === 'cyber' ? tex : null });
  // box geometry uvs are 0..1 per face; triplanar-ish repeat via texture transform is enough here
  m.userData.key = key;
  cache.set(key, m);
  return m;
}

/** 2D preview image for item cards (weapon silhouette is drawn by the inventory). */
const swatches = new Map<string, string>();
export function finishSwatch(defId: string, wear = 0.05, seed = 1, size = 128): string {
  const def = CATALOG[defId] as any; if (!def?.finish) return '';
  const key = `${defId}|${wear.toFixed(2)}|${seed}|${size}`;
  let url = swatches.get(key);
  if (!url) { url = paintFinish(def.finish, def.colors, seed, wear, size).toDataURL(); swatches.set(key, url); }
  return url;
}

export function stickerCanvas(def: StickerDef, size = 128, t = 0): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d')!;
  const r = rng(def.text.length * 31);
  g.save(); g.translate(size / 2, size / 2);
  g.beginPath(); g.arc(0, 0, size * 0.46, 0, Math.PI * 2); g.fillStyle = def.bg; g.fill();
  if (def.variant === 'holo' || def.variant === 'animated') {
    const gr = g.createLinearGradient(-size / 2, -size / 2, size / 2, size / 2); const h = (t * 120) % 360;
    gr.addColorStop(0, `hsla(${h},90%,65%,0.6)`); gr.addColorStop(0.5, `hsla(${(h + 120) % 360},90%,65%,0.6)`); gr.addColorStop(1, `hsla(${(h + 240) % 360},90%,65%,0.6)`);
    g.fillStyle = gr; g.fill();
  }
  if (def.variant === 'foil') { const gr = g.createLinearGradient(-size / 2, 0, size / 2, 0); gr.addColorStop(0, '#8a6a20'); gr.addColorStop(0.5, '#fff2b0'); gr.addColorStop(1, '#8a6a20'); g.fillStyle = gr; g.globalAlpha = 0.55; g.fill(); g.globalAlpha = 1; }
  g.lineWidth = size * 0.04; g.strokeStyle = def.color; g.stroke();
  g.font = `bold ${Math.round(size * (def.text.length > 2 ? 0.26 : 0.36))}px Rajdhani, Arial`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = def.color; g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 4;
  if (def.variant === 'animated') g.rotate(Math.sin(t * 3) * 0.15);
  g.fillText(def.text, 0, size * 0.03);
  g.restore(); void r;
  return c;
}

export function charmMesh(def: CharmDef): THREE.Object3D {
  const mat = new THREE.MeshStandardMaterial({ color: def.color, metalness: 0.5, roughness: 0.3, emissive: def.animated ? new THREE.Color(def.color) : new THREE.Color(0), emissiveIntensity: def.animated ? 0.3 : 0 });
  const s = 0.018;
  const geo: Record<CharmDef['shape'], () => THREE.BufferGeometry> = {
    sphere: () => new THREE.SphereGeometry(s, 12, 10), cube: () => new THREE.BoxGeometry(s * 1.6, s * 1.6, s * 1.6), star: () => new THREE.OctahedronGeometry(s * 1.3),
    skull: () => new THREE.SphereGeometry(s * 1.1, 8, 6), heart: () => new THREE.TorusGeometry(s * 0.8, s * 0.4, 6, 12), duck: () => new THREE.CapsuleGeometry(s * 0.8, s, 4, 8),
    grenade: () => new THREE.SphereGeometry(s, 8, 8), diamond: () => new THREE.OctahedronGeometry(s * 1.4, 0), ring: () => new THREE.TorusGeometry(s, s * 0.25, 8, 16),
  };
  const g = new THREE.Group();
  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.03, 4), new THREE.MeshStandardMaterial({ color: 0xaaaaaa, metalness: 1 })); chain.position.y = -0.015; g.add(chain);
  const body = new THREE.Mesh(geo[def.shape](), mat); body.position.y = -0.035; g.add(body);
  g.userData.animated = def.animated;
  return g;
}
