import * as THREE from 'three';
import { radialSprite } from './textures';

interface Particle { sprite: THREE.Sprite; vel: THREE.Vector3; life: number; max: number; grow: number; fade: number; gravity: number }
interface Tracer { line: THREE.Line; life: number }
interface Casing { mesh: THREE.Mesh; vel: THREE.Vector3; spin: THREE.Vector3; life: number }
interface SmokeCloud { id: number; group: THREE.Group; puffs: { s: THREE.Sprite; base: THREE.Vector3; phase: number; size: number }[]; born: number; end: number; radius: number; center: THREE.Vector3 }
interface FireArea { id: number; group: THREE.Group; flames: { s: THREE.Sprite; phase: number; off: THREE.Vector3 }[]; light: THREE.PointLight; radius: number }

/** Pooled visual effects. Everything here is cosmetic; gameplay state comes from the server. */
export class Effects {
  group = new THREE.Group();
  private particles: Particle[] = [];
  private tracers: Tracer[] = [];
  private decals: THREE.Mesh[] = [];
  private casings: Casing[] = [];
  private smokes = new Map<number, SmokeCloud>();
  private fires = new Map<number, FireArea>();
  private flashLight = new THREE.PointLight(0xffc070, 0, 6, 2);
  private flashLife = 0;
  private puffTex = radialSprite('rgba(255,255,255,0.9)', 'rgba(255,255,255,0)', 64);
  private smokeTex = radialSprite('rgba(220,222,225,1)', 'rgba(200,202,205,0)', 128, true);
  private fireTex = radialSprite('rgba(255,230,140,1)', 'rgba(255,80,0,0)', 64);
  private flashTex = radialSprite('rgba(255,250,220,1)', 'rgba(255,180,60,0)', 64);
  private starTex = starSprite();
  private decalMat = new THREE.MeshBasicMaterial({ map: radialSprite('rgba(10,10,10,0.95)', 'rgba(20,20,20,0)', 32), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  private casingGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.022, 6);
  private casingMat = new THREE.MeshStandardMaterial({ color: 0xc9a040, metalness: 0.9, roughness: 0.3 });
  private tracerMat = new THREE.LineBasicMaterial({ color: 0xffe9a0, transparent: true, opacity: 0.7 });

  constructor(scene: THREE.Scene, private quality = 1) { scene.add(this.group); this.group.add(this.flashLight); }

  private spawn(pos: THREE.Vector3, vel: THREE.Vector3, color: number, size: number, life: number, opts: { grow?: number; fade?: number; gravity?: number; tex?: THREE.Texture; additive?: boolean } = {}) {
    if (this.particles.length > 400 * this.quality) return;
    const m = new THREE.SpriteMaterial({ map: opts.tex ?? this.puffTex, color, transparent: true, depthWrite: false, blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    const s = new THREE.Sprite(m); s.position.copy(pos); s.scale.setScalar(size); this.group.add(s);
    this.particles.push({ sprite: s, vel, life, max: life, grow: opts.grow ?? 1, fade: opts.fade ?? 1, gravity: opts.gravity ?? 0 });
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3) {
    const g = new THREE.BufferGeometry().setFromPoints([from, to]);
    const l = new THREE.Line(g, this.tracerMat.clone()); this.group.add(l); this.tracers.push({ line: l, life: 0.06 });
  }

  impact(p: THREE.Vector3, n: THREE.Vector3, color = 0xb9a888, flesh = false) {
    if (flesh) { for (let i = 0; i < 6; i++) this.spawn(p.clone(), rand3(1.5).add(new THREE.Vector3(0, 0.6, 0)), 0x8a0f0f, 0.12, 0.35, { grow: 2.5, gravity: 4 }); return; }
    for (let i = 0; i < 5; i++) this.spawn(p.clone().addScaledVector(n, 0.03), n.clone().multiplyScalar(1.2).add(rand3(0.8)), color, 0.09, 0.5, { grow: 3, gravity: 1.5 });
    this.spawn(p.clone().addScaledVector(n, 0.02), n.clone().multiplyScalar(0.3), 0xffd080, 0.05, 0.06, { additive: true, tex: this.flashTex });
    // decal
    const d = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.07), this.decalMat);
    d.position.copy(p).addScaledVector(n, 0.004); d.lookAt(p.clone().add(n)); this.group.add(d); this.decals.push(d);
    if (this.decals.length > 120) { const o = this.decals.shift()!; this.group.remove(o); o.geometry.dispose(); }
  }

  muzzleFlash(p: THREE.Vector3, dir: THREE.Vector3, silenced: boolean) {
    if (!silenced) {
      this.spawn(p.clone(), dir.clone().multiplyScalar(2), 0xffd890, 0.32, 0.05, { additive: true, tex: this.starTex, grow: 1.3 });
      this.spawn(p.clone(), dir.clone().multiplyScalar(2), 0xffcf6a, 0.22, 0.045, { additive: true, tex: this.flashTex, grow: 1.5 });
      this.spawn(p.clone().addScaledVector(dir, 0.08), dir.clone().multiplyScalar(3), 0xffe7a0, 0.14, 0.035, { additive: true, tex: this.flashTex });
      this.flashLight.position.copy(p); this.flashLight.intensity = 6; this.flashLife = 0.05;
    }
    this.spawn(p.clone(), dir.clone().multiplyScalar(0.6).add(new THREE.Vector3(0, 0.3, 0)), 0x9a9a9a, 0.06, 0.4, { grow: 4, fade: 0.4 });
  }

  casing(p: THREE.Vector3, right: THREE.Vector3) {
    if (this.casings.length > 40) { const c = this.casings.shift()!; this.group.remove(c.mesh); }
    const m = new THREE.Mesh(this.casingGeo, this.casingMat); m.position.copy(p); this.group.add(m);
    this.casings.push({ mesh: m, vel: right.clone().multiplyScalar(2 + Math.random()).add(new THREE.Vector3(0, 1.8 + Math.random(), 0)), spin: rand3(20), life: 1.2 });
  }

  explosion(p: THREE.Vector3) {
    for (let i = 0; i < 14; i++) this.spawn(p.clone(), rand3(5), 0xffa040, 0.6, 0.35, { additive: true, tex: this.flashTex, grow: 4 });
    for (let i = 0; i < 18; i++) this.spawn(p.clone(), rand3(3).add(new THREE.Vector3(0, 2, 0)), 0x3a3632, 0.8, 1.8, { grow: 5, fade: 0.7, gravity: -0.4 });
    for (let i = 0; i < 16; i++) this.spawn(p.clone(), rand3(9).add(new THREE.Vector3(0, 4, 0)), 0x5a4a3a, 0.06, 1.0, { gravity: 12 });
    this.flashLight.position.copy(p); this.flashLight.intensity = 60; this.flashLight.distance = 20; this.flashLife = 0.2;
  }
  flashPop(p: THREE.Vector3) { this.spawn(p.clone(), new THREE.Vector3(), 0xffffff, 2.5, 0.25, { additive: true, tex: this.flashTex, grow: 3 }); this.flashLight.position.copy(p); this.flashLight.intensity = 80; this.flashLight.distance = 25; this.flashLife = 0.12; }

  /** Smoke is rendered as dozens of large layered sprites so it genuinely blocks vision. */
  syncSmokes(list: [number, number, number, number, number, number][], now: number) {
    const live = new Set<number>();
    for (const [id, x, y, z, radius, remaining] of list) {
      live.add(id);
      let s = this.smokes.get(id);
      if (!s) {
        const group = new THREE.Group(); const puffs: SmokeCloud['puffs'] = [];
        const count = Math.round(34 * Math.max(0.6, this.quality));
        for (let i = 0; i < count; i++) {
          const m = new THREE.SpriteMaterial({ map: this.smokeTex, color: new THREE.Color().setHSL(0.6, 0.03, 0.62 + Math.random() * 0.12), transparent: true, depthWrite: false, opacity: 0 });
          const sp = new THREE.Sprite(m);
          const dir = rand3(1).normalize(); const r = Math.cbrt(Math.random()) * radius * 0.75;
          const base = new THREE.Vector3(dir.x * r, Math.abs(dir.y) * r * 0.55 - 0.6, dir.z * r);
          sp.position.copy(base); group.add(sp); puffs.push({ s: sp, base, phase: Math.random() * 6.28, size: 2.2 + Math.random() * 1.6 });
        }
        group.position.set(x, y, z); this.group.add(group);
        s = { id, group, puffs, born: now, end: now + remaining, radius, center: new THREE.Vector3(x, y, z) };
        this.smokes.set(id, s);
      }
      s.end = now + remaining;
    }
    for (const [id, s] of this.smokes) if (!live.has(id)) { this.group.remove(s.group); this.smokes.delete(id); }
  }
  syncFires(list: [number, number, number, number, number][]) {
    const live = new Set<number>();
    for (const [id, x, y, z, r] of list) {
      live.add(id);
      let f = this.fires.get(id);
      if (!f) {
        const group = new THREE.Group(); group.position.set(x, y, z);
        const flames: FireArea['flames'] = [];
        for (let i = 0; i < 26; i++) {
          const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.fireTex, color: 0xffa040, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
          const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random());
          flames.push({ s: sp, phase: Math.random() * 6, off: new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d) }); group.add(sp);
        }
        const light = new THREE.PointLight(0xff7a2a, 8, 9, 1.5); light.position.y = 0.6; group.add(light);
        this.group.add(group); f = { id, group, flames, light, radius: r }; this.fires.set(id, f);
      }
      f.radius = r;
    }
    for (const [id, f] of this.fires) if (!live.has(id)) { this.group.remove(f.group); this.fires.delete(id); }
  }

  update(dt: number, now: number, camera: THREE.Camera) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]; p.life -= dt;
      if (p.life <= 0) { this.group.remove(p.sprite); (p.sprite.material as THREE.Material).dispose(); this.particles.splice(i, 1); continue; }
      p.vel.y -= p.gravity * dt; p.sprite.position.addScaledVector(p.vel, dt); p.vel.multiplyScalar(1 - dt * 2);
      const k = p.life / p.max; p.sprite.scale.multiplyScalar(1 + (p.grow - 1) * dt / p.max);
      (p.sprite.material as THREE.SpriteMaterial).opacity = Math.min(1, k * p.fade * 2);
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) { const t = this.tracers[i]; t.life -= dt; (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 0.06) * 0.7; if (t.life <= 0) { this.group.remove(t.line); t.line.geometry.dispose(); this.tracers.splice(i, 1); } }
    for (const c of this.casings) { if (c.life <= 0) continue; c.life -= dt; c.vel.y -= 12 * dt; c.mesh.position.addScaledVector(c.vel, dt); c.mesh.rotation.x += c.spin.x * dt; c.mesh.rotation.z += c.spin.z * dt; }
    if (this.flashLife > 0) { this.flashLife -= dt; if (this.flashLife <= 0) { this.flashLight.intensity = 0; this.flashLight.distance = 6; } }
    for (const s of this.smokes.values()) {
      const age = now - s.born, rem = s.end - now;
      const grow = Math.min(1, age / 1.4), fade = Math.min(1, Math.max(0, rem / 2));
      for (const pf of s.puffs) {
        pf.s.position.set(pf.base.x * (0.4 + 0.6 * grow) + Math.sin(now * 0.3 + pf.phase) * 0.15, pf.base.y * grow + Math.sin(now * 0.2 + pf.phase) * 0.1, pf.base.z * (0.4 + 0.6 * grow));
        pf.s.scale.setScalar(pf.size * (0.5 + 0.5 * grow));
        (pf.s.material as THREE.SpriteMaterial).opacity = 0.85 * fade * Math.min(1, age * 2);
      }
    }
    for (const f of this.fires.values()) {
      for (const fl of f.flames) {
        const ph = (now * 2.2 + fl.phase) % 1;
        fl.s.position.set(fl.off.x * f.radius, ph * 1.1, fl.off.z * f.radius);
        fl.s.scale.setScalar(0.9 * (1 - ph) + 0.3);
        (fl.s.material as THREE.SpriteMaterial).opacity = (1 - ph) * 0.9;
      }
      f.light.intensity = 6 + Math.sin(now * 23) * 1.5 + Math.sin(now * 7) * 1.5;
    }
    void camera;
  }

  /** Approximate smoke density between two points — used to hide name tags behind smoke. */
  smokeBetween(a: THREE.Vector3, b: THREE.Vector3): boolean {
    const ab = b.clone().sub(a); const len = ab.length(); ab.normalize();
    for (const s of this.smokes.values()) {
      const m = a.clone().sub(s.center); const bq = m.dot(ab), cq = m.lengthSq() - (s.radius * 0.9) ** 2; const disc = bq * bq - cq;
      if (disc > 0) { const t = -bq - Math.sqrt(disc); if (t < len) return true; }
    }
    return false;
  }

  clear() {
    for (const s of this.smokes.values()) this.group.remove(s.group); this.smokes.clear();
    for (const f of this.fires.values()) this.group.remove(f.group); this.fires.clear();
    for (const d of this.decals) this.group.remove(d); this.decals = [];
  }
}

function starSprite(): THREE.CanvasTexture {
  const S = 128; const c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d')!;
  g.translate(S / 2, S / 2); g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 7; i++) { g.rotate((Math.PI * 2) / 7 + Math.random() * 0.3); const len = S * (0.3 + Math.random() * 0.2); const gr = g.createLinearGradient(0, 0, len, 0); gr.addColorStop(0, 'rgba(255,240,200,1)'); gr.addColorStop(1, 'rgba(255,150,40,0)'); g.fillStyle = gr; g.beginPath(); g.moveTo(0, -4); g.lineTo(len, 0); g.lineTo(0, 4); g.fill(); }
  const rg = g.createRadialGradient(0, 0, 0, 0, 0, S * 0.22); rg.addColorStop(0, 'rgba(255,255,240,1)'); rg.addColorStop(1, 'rgba(255,170,60,0)'); g.fillStyle = rg; g.fillRect(-S / 2, -S / 2, S, S);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function rand3(s: number) { return new THREE.Vector3((Math.random() - 0.5) * 2 * s, (Math.random() - 0.5) * 2 * s, (Math.random() - 0.5) * 2 * s); }
