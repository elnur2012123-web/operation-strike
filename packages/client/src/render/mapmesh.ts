import * as THREE from 'three';
import type { Brush, MapDef, MaterialId, Decor } from '@os/shared';
import { materialScale, textTexture, worldMaterial } from './textures';

/**
 * Converts collision brushes into render meshes: one merged BufferGeometry per material with
 * world-projected UVs and vertex-color contact darkening (cheap baked-AO look).
 */
export function buildMapMeshes(map: MapDef, quality: { shadows: boolean }): THREE.Group {
  const group = new THREE.Group(); group.name = 'map';
  const byMat = new Map<MaterialId, Brush[]>();
  for (const b of map.brushes) { let l = byMat.get(b.mat); if (!l) byMat.set(b.mat, (l = [])); l.push(b); }
  const solids = map.brushes;
  for (const [mat, list] of byMat) {
    const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
    const s = 1 / materialScale(mat);
    for (const b of list) addBox(b, s, pos, nor, uv, col, idx, solids);
    if (!idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, worldMaterial(mat));
    mesh.castShadow = quality.shadows; mesh.receiveShadow = quality.shadows;
    mesh.name = `map_${mat}`;
    group.add(mesh);
  }
  group.add(buildTrim(map, quality.shadows));
  return group;
}

const TRIM_FOR: Partial<Record<MaterialId, MaterialId>> = {
  sandstone: 'stone', plaster: 'plaster_white', plaster_blue: 'plaster_white', plaster_ochre: 'stone', plaster_white: 'stone', brick: 'stone',
  concrete: 'concrete_dark', concrete_dark: 'concrete', stone: 'sandstone', metal: 'metal_rust', metal_rust: 'metal', scaffold: 'metal',
};
const BASE_FOR: Partial<Record<MaterialId, MaterialId>> = { sandstone: 'stone', plaster: 'stone', plaster_blue: 'stone', plaster_ochre: 'brick', plaster_white: 'stone', brick: 'stone', concrete: 'concrete_dark', stone: 'concrete_dark' };

/** Visual-only architectural detail: cornices on exposed wall tops and baseboards at ground contact. */
function buildTrim(map: MapDef, shadows: boolean): THREE.Group {
  const g = new THREE.Group(); g.name = 'trim';
  const byMat = new Map<MaterialId, Brush[]>();
  const push = (mat: MaterialId, b: Brush) => { let l = byMat.get(mat); if (!l) byMat.set(mat, (l = [])); l.push(b); };
  for (const b of map.brushes) {
    const h = b.max.y - Math.max(b.min.y, 0); const w = Math.min(b.max.x - b.min.x, b.max.z - b.min.z);
    if (b.noCollide || h < 2.6 || w < 0.5) continue;
    const tm = TRIM_FOR[b.mat]; if (!tm) continue;
    if (!occludedFace(b, 'y', 1, map.brushes) && b.max.y < 30) {
      const o = 0.12;
      push(tm, { id: -1, mat: tm, min: { x: b.min.x - o, y: b.max.y - 0.26, z: b.min.z - o }, max: { x: b.max.x + o, y: b.max.y + 0.05, z: b.max.z + o } });
      push(tm, { id: -1, mat: tm, min: { x: b.min.x - o * 0.45, y: b.max.y - 0.42, z: b.min.z - o * 0.45 }, max: { x: b.max.x + o * 0.45, y: b.max.y - 0.26, z: b.max.z + o * 0.45 } });
    }
    const bm = BASE_FOR[b.mat];
    if (bm && b.min.y <= 0.05 && b.max.y > 2) push(bm, { id: -1, mat: bm, min: { x: b.min.x - 0.035, y: -0.05, z: b.min.z - 0.035 }, max: { x: b.max.x + 0.035, y: 0.32, z: b.max.z + 0.035 } });
  }
  for (const [mat, list] of byMat) {
    const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
    for (const b of list) addBox(b, 1 / materialScale(mat), pos, nor, uv, col, idx, []);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col.map((v) => v * 0.92), 3)); geo.setIndex(idx);
    const m = new THREE.Mesh(geo, worldMaterial(mat)); m.castShadow = shadows; m.receiveShadow = shadows; g.add(m);
  }
  return g;
}

function occludedFace(b: Brush, axis: 'x' | 'y' | 'z', side: 1 | -1, solids: Brush[]): boolean {
  // cull a face when it lies flush against a larger solid brush that fully covers it
  const plane = side > 0 ? b.max[axis] : b.min[axis];
  const o = axis === 'x' ? ['y', 'z'] : axis === 'y' ? ['x', 'z'] : ['x', 'y'];
  for (const c of solids) {
    if (c === b || c.noCollide) continue;
    const touch = side > 0 ? Math.abs(c.min[axis] - plane) < 1e-3 : Math.abs(c.max[axis] - plane) < 1e-3;
    if (!touch) continue;
    const a0 = o[0] as 'x' | 'y' | 'z', a1 = o[1] as 'x' | 'y' | 'z';
    if (c.min[a0] <= b.min[a0] + 1e-3 && c.max[a0] >= b.max[a0] - 1e-3 && c.min[a1] <= b.min[a1] + 1e-3 && c.max[a1] >= b.max[a1] - 1e-3) return true;
  }
  return false;
}

function addBox(b: Brush, s: number, pos: number[], nor: number[], uv: number[], col: number[], idx: number[], solids: Brush[]) {
  const { min, max } = b;
  const faces: { n: [number, number, number]; v: [number, number, number][]; axis: 'x' | 'y' | 'z'; side: 1 | -1 }[] = [
    { n: [1, 0, 0], axis: 'x', side: 1, v: [[max.x, min.y, max.z], [max.x, min.y, min.z], [max.x, max.y, min.z], [max.x, max.y, max.z]] },
    { n: [-1, 0, 0], axis: 'x', side: -1, v: [[min.x, min.y, min.z], [min.x, min.y, max.z], [min.x, max.y, max.z], [min.x, max.y, min.z]] },
    { n: [0, 1, 0], axis: 'y', side: 1, v: [[min.x, max.y, max.z], [max.x, max.y, max.z], [max.x, max.y, min.z], [min.x, max.y, min.z]] },
    { n: [0, -1, 0], axis: 'y', side: -1, v: [[min.x, min.y, min.z], [max.x, min.y, min.z], [max.x, min.y, max.z], [min.x, min.y, max.z]] },
    { n: [0, 0, 1], axis: 'z', side: 1, v: [[min.x, min.y, max.z], [max.x, min.y, max.z], [max.x, max.y, max.z], [min.x, max.y, max.z]] },
    { n: [0, 0, -1], axis: 'z', side: -1, v: [[max.x, min.y, min.z], [min.x, min.y, min.z], [min.x, max.y, min.z], [max.x, max.y, min.z]] },
  ];
  // per-brush tint breaks up visible texture repetition (slight value + warmth variation)
  const hv = Math.abs(Math.sin(min.x * 12.9898 + min.z * 78.233 + max.y * 3.71) * 43758.5453) % 1;
  const hw = Math.abs(Math.sin(min.x * 93.989 + min.z * 17.13) * 24634.6345) % 1;
  const tv = 0.9 + hv * 0.14, tr = tv * (0.98 + hw * 0.05), tb = tv * (1.02 - hw * 0.05);
  for (const f of faces) {
    if (f.axis === 'y' && f.side === -1 && min.y < 1.5) continue; // underside near ground is never visible
    if (f.axis !== 'y' && max.y <= -0.55) continue;
    if (occludedFace(b, f.axis, f.side, solids)) continue;
    const base = pos.length / 3;
    for (const v of f.v) {
      // clip visible geometry below the ground plane slab
      const y = f.axis !== 'y' ? Math.max(v[1], Math.min(-0.05, max.y)) : v[1];
      pos.push(v[0], y, v[2]); nor.push(...f.n);
      if (f.axis === 'x') uv.push(v[2] * s, y * s); else if (f.axis === 'y') uv.push(v[0] * s, v[2] * s); else uv.push(v[0] * s, y * s);
      // contact darkening: wall bottoms darker, tall walls brighter towards the top
      let c = 1;
      if (f.axis !== 'y') c = 0.62 + 0.38 * Math.min(1, Math.max(0, (y - Math.max(min.y, 0)) / 2.2));
      else if (f.side === -1) c = 0.55;
      col.push(c * tr, c * tv, c * tb);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

/** Visual-only decorations: lamps, awnings, palms, pipes, labels, skyline silhouettes. */
export function buildDecor(map: MapDef, maxLights: number): { group: THREE.Group; lights: THREE.PointLight[] } {
  const group = new THREE.Group(); const lights: THREE.PointLight[] = [];
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff0d0, emissive: 0xffd9a0, emissiveIntensity: 3 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x3a3a3a, metalness: 0.7, roughness: 0.4 });
  for (const d of map.decor) {
    switch (d.kind) {
      case 'lamp': {
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), lampMat); bulb.position.set(d.pos.x, d.pos.y, d.pos.z); group.add(bulb);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.4, 0.06), metal); arm.position.set(d.pos.x, d.pos.y + 0.25, d.pos.z); group.add(arm);
        if (lights.length < maxLights) { const l = new THREE.PointLight(d.color ?? 0xffd9a0, d.intensity ?? 5, d.range ?? 10, 1.6); l.position.copy(bulb.position); group.add(l); lights.push(l); }
        break;
      }
      case 'awning': {
        const w = d.max.x - d.min.x, h = d.max.y - d.min.y, dd = d.max.z - d.min.z;
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), new THREE.MeshStandardMaterial({ color: d.color, roughness: 0.9, side: THREE.DoubleSide }));
        m.position.set((d.min.x + d.max.x) / 2, (d.min.y + d.max.y) / 2, (d.min.z + d.max.z) / 2); m.rotation.z = w < dd ? 0.12 : 0; m.rotation.x = w >= dd ? 0.12 : 0;
        m.castShadow = true; group.add(m); break;
      }
      case 'pipe': {
        const a = new THREE.Vector3(d.from.x, d.from.y, d.from.z), b = new THREE.Vector3(d.to.x, d.to.y, d.to.z);
        const len = a.distanceTo(b); const m = new THREE.Mesh(new THREE.CylinderGeometry(d.r, d.r, len, 12), new THREE.MeshStandardMaterial({ color: d.color ?? 0x8a8f94, metalness: 0.6, roughness: 0.45 }));
        m.position.copy(a.clone().add(b).multiplyScalar(0.5)); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); m.castShadow = true; group.add(m); break;
      }
      case 'label': {
        const t = textTexture(d.text, '#' + (d.color ?? 0xffffff).toString(16).padStart(6, '0'));
        const m = new THREE.Mesh(new THREE.PlaneGeometry(d.size * 2, d.size), new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
        m.position.set(d.pos.x, d.pos.y, d.pos.z);
        if (d.normal === 'x') m.rotation.y = Math.PI / 2; else if (d.normal === '-x') m.rotation.y = -Math.PI / 2; else if (d.normal === '-z') m.rotation.y = Math.PI; else if (d.normal === 'y') m.rotation.x = -Math.PI / 2;
        group.add(m); break;
      }
      case 'tree': group.add(makeTree(d)); break;
      case 'cable': {
        const pts: THREE.Vector3[] = []; for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector3(d.from.x + (d.to.x - d.from.x) * t, d.from.y + (d.to.y - d.from.y) * t - Math.sin(t * Math.PI) * 0.8, d.from.z + (d.to.z - d.from.z) * t)); }
        group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x111111 }))); break;
      }
      case 'window': {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.h), new THREE.MeshStandardMaterial({ color: d.lit ? 0xffd38a : 0x2a3440, emissive: d.lit ? 0xffb050 : 0x000000, emissiveIntensity: d.lit ? 0.8 : 0, roughness: 0.2, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -2 }));
        m.position.set(d.pos.x, d.pos.y, d.pos.z);
        if (d.normal === 'x') m.rotation.y = Math.PI / 2; else if (d.normal === '-x') m.rotation.y = -Math.PI / 2; else if (d.normal === '-z') m.rotation.y = Math.PI;
        const frame = new THREE.Mesh(new THREE.PlaneGeometry(d.w + 0.2, d.h + 0.2), new THREE.MeshStandardMaterial({ color: 0x4a3524, polygonOffset: true, polygonOffsetFactor: -1 }));
        frame.position.copy(m.position); frame.rotation.copy(m.rotation); group.add(frame, m); break;
      }
      case 'skyline': {
        const m = new THREE.Mesh(new THREE.BoxGeometry(d.w, d.h, d.d), new THREE.MeshStandardMaterial({ color: d.color, roughness: 1 }));
        m.position.set(d.pos.x, d.pos.y + d.h / 2, d.pos.z); group.add(m); break;
      }
      case 'cooling_tower': {
        const pts: THREE.Vector2[] = []; for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(new THREE.Vector2(d.r * (1 - 0.35 * Math.sin(t * Math.PI * 0.85)), t * d.h)); }
        const m = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), new THREE.MeshStandardMaterial({ color: 0xa8a6a0, roughness: 0.95, side: THREE.DoubleSide }));
        m.position.set(d.pos.x, d.pos.y, d.pos.z); group.add(m); break;
      }
      case 'crane': {
        const mat = new THREE.MeshStandardMaterial({ color: 0xd8a21c, roughness: 0.6, metalness: 0.4 });
        const mast = new THREE.Mesh(new THREE.BoxGeometry(1.2, d.h, 1.2), mat); mast.position.set(d.pos.x, d.pos.y + d.h / 2, d.pos.z);
        const jib = new THREE.Mesh(new THREE.BoxGeometry(32, 0.9, 0.9), mat); jib.position.set(d.pos.x + 10 * Math.cos(d.yaw), d.pos.y + d.h, d.pos.z + 10 * Math.sin(d.yaw)); jib.rotation.y = -d.yaw;
        group.add(mast, jib); break;
      }
      case 'banner': {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.h), new THREE.MeshStandardMaterial({ color: d.color, side: THREE.DoubleSide, roughness: 0.9 }));
        m.position.set(d.pos.x, d.pos.y, d.pos.z); if (d.normal === 'x' || d.normal === '-x') m.rotation.y = Math.PI / 2; group.add(m); break;
      }
    }
  }
  return { group, lights };
}

function makeTree(d: Extract<Decor, { kind: 'tree' }>): THREE.Object3D {
  const g = new THREE.Group(); g.position.set(d.pos.x, d.pos.y, d.pos.z);
  if (d.type === 'palm') {
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 1 });
    let y = 0; let x = 0;
    for (let i = 0; i < 8; i++) { const seg = new THREE.Mesh(new THREE.CylinderGeometry(0.16 - i * 0.008, 0.2 - i * 0.008, d.h / 8, 8), trunkMat); x += 0.06 * i * 0.3; seg.position.set(x, y + d.h / 16, 0); seg.rotation.z = -0.04 * i; seg.castShadow = true; g.add(seg); y += d.h / 8; }
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4f7a2e, roughness: 0.9, side: THREE.DoubleSide });
    for (let i = 0; i < 9; i++) {
      const leaf = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 3.2, 1, 4), leafMat);
      const pa = leaf.geometry.attributes.position as THREE.BufferAttribute; for (let k = 0; k < pa.count; k++) { const ly = pa.getY(k); pa.setZ(k, -((ly + 1.6) ** 2) * 0.12); }
      leaf.geometry.computeVertexNormals();
      leaf.position.set(x, y, 0); leaf.rotation.set(-1.1, (i / 9) * Math.PI * 2, 0, 'YXZ'); leaf.geometry.translate(0, 1.6, 0); leaf.castShadow = true; g.add(leaf);
    }
  } else {
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, d.h * 0.3, 8), new THREE.MeshStandardMaterial({ color: 0x5a4330 })); trunk.position.y = d.h * 0.15; g.add(trunk);
    const crown = new THREE.Mesh(d.type === 'cypress' ? new THREE.ConeGeometry(0.9, d.h * 0.85, 10) : new THREE.SphereGeometry(d.h * 0.32, 10, 8), new THREE.MeshStandardMaterial({ color: d.type === 'cypress' ? 0x2f4a24 : 0x6b7d45, roughness: 1 }));
    crown.position.y = d.type === 'cypress' ? d.h * 0.55 : d.h * 0.6; crown.castShadow = true; g.add(crown);
  }
  return g;
}

/** Sky dome with vertical gradient + sun glow. */
export function buildSky(top: number, horizon: number, sunDir: THREE.Vector3): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(top) }, horizon: { value: new THREE.Color(horizon) }, sun: { value: sunDir.clone().normalize() } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sun; varying vec3 vDir;
      void main(){ float h = clamp(vDir.y, 0.0, 1.0); vec3 c = mix(horizon, top, pow(h, 0.55)); if (vDir.y < 0.0) c = horizon * 0.85;
        float s = max(dot(normalize(vDir), sun), 0.0); c += vec3(1.0,0.9,0.7) * (pow(s, 600.0) * 4.0 + pow(s, 12.0) * 0.25);
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), mat); m.name = 'sky'; m.renderOrder = -1;
  return m;
}
