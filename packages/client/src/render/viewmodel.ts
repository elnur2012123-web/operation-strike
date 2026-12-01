import * as THREE from 'three';
import { WEAPONS } from '@os/shared';
import { WeaponModel, buildWeapon } from './models';

type Anim = 'idle' | 'equip' | 'fire' | 'reload' | 'inspect' | 'slash' | 'stab' | 'pin' | 'throw' | 'plant';

/**
 * First-person weapon rendered in its own scene/camera pass (never clips into walls).
 * All animations are procedural: equip, fire kick, reload (mag drop), inspect, knife, grenades, bob & sway.
 */
export class ViewModel {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, 1, 0.01, 10);
  private holder = new THREE.Group();
  private arms = new THREE.Group();
  model: WeaponModel | null = null;
  weaponId = '';
  private anim: Anim = 'idle'; private animT = 0; private animDur = 0;
  private kick = 0; private bobT = 0; private swayX = 0; private swayY = 0; private lastYaw = 0; private lastPitch = 0;
  private skinFor: (id: string) => THREE.Material | undefined = () => undefined;
  knifeStyle = 'classic';
  visible = true;
  fovOffset = 0;

  constructor() {
    this.scene.add(new THREE.HemisphereLight(0xdde8ff, 0x5a4a3a, 1.6));
    const key = new THREE.DirectionalLight(0xfff1dd, 2.2); key.position.set(1, 2, 1); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9ab8ff, 0.8); rim.position.set(-2, 1, -1); this.scene.add(rim);
    this.scene.add(this.holder); this.holder.add(this.arms);
  }

  setSkinResolver(fn: (id: string) => THREE.Material | undefined) { this.skinFor = fn; }
  setLighting(sky: number, ground: number, intensity: number) {
    const h = this.scene.children.find((c) => (c as THREE.HemisphereLight).isHemisphereLight) as THREE.HemisphereLight;
    h.color.set(sky); h.groundColor.set(ground); h.intensity = intensity * 1.3;
  }

  /** Switches the held weapon (plays the equip animation). */
  equip(id: string, force = false) {
    if (id === this.weaponId && !force) return;
    this.weaponId = id;
    if (this.model) this.arms.remove(this.model.root);
    this.arms.clear();
    this.model = buildWeapon(id, this.skinFor(id), this.knifeStyle);
    const def = WEAPONS[id];
    const g = this.model.root;
    g.traverse((o) => { o.castShadow = false; });
    this.arms.add(g);
    // gloved hands
    const glove = new THREE.MeshStandardMaterial({ color: 0x2a2722, roughness: 0.85 });
    const sleeve = new THREE.MeshStandardMaterial({ color: 0x3d4652, roughness: 0.9 });
    const hand = (x: number, y: number, z: number, rx = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.09), glove); m.position.set(x, y, z); m.rotation.x = rx; this.arms.add(m); const s = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.35, 8), sleeve); s.rotation.x = Math.PI / 2 + 0.2; s.position.set(x + (x > 0 ? 0.03 : -0.05), y - 0.05, z + 0.2); this.arms.add(s); };
    if (def?.category === 'pistol' || id === 'knife' || !def) { hand(0, -0.04, 0.02, 0.3); if (def?.model.dual) hand(-0.22, -0.04, 0.02, 0.3); else if (id !== 'knife' && def) hand(-0.025, -0.05, 0.0, 0.3); }
    else { hand(0, -0.05, 0.02, 0.3); hand(-0.02, -0.02, -def.model.len * 0.42, 0); }
    // placement per category
    const cat = def?.category ?? 'grenade';
    const pose: Record<string, [number, number, number]> = { pistol: [0.14, -0.15, -0.32], knife: [0.16, -0.17, -0.3], rifle: [0.12, -0.13, -0.2], smg: [0.12, -0.13, -0.24], sniper: [0.13, -0.14, -0.18], shotgun: [0.12, -0.14, -0.2], mg: [0.13, -0.16, -0.2], grenade: [0.15, -0.17, -0.3], bomb: [0.1, -0.2, -0.32] };
    const p = pose[cat] ?? pose.rifle; this.holder.position.set(p[0] * 1.05, p[1] * 1.0, p[2] - 0.12); this.holder.scale.setScalar(0.8);
    if (def?.model.dual) this.holder.position.x = 0.11;
    this.play('equip', def?.equipTime ?? 0.6);
  }

  play(a: Anim, dur: number) { this.anim = a; this.animT = 0; this.animDur = Math.max(0.05, dur); }
  fire() { this.kick = Math.min(1.4, this.kick + 1); if (this.anim === 'inspect') this.anim = 'idle'; }
  reload(dur: number) { this.play('reload', dur); }
  inspect() { if (this.anim === 'idle') this.play('inspect', this.weaponId === 'knife' ? 2.6 : 3.2); }
  slash(heavy: boolean) { this.play(heavy ? 'stab' : 'slash', heavy ? 0.9 : 0.4); }
  get muzzleWorld(): THREE.Vector3 { const v = new THREE.Vector3(); this.model?.muzzle.getWorldPosition(v); return v; }

  update(dt: number, opts: { yaw: number; pitch: number; speed: number; onGround: boolean; scoped: boolean; crouch: number; aspect: number; fov: number }) {
    this.camera.aspect = opts.aspect; this.camera.fov = 62 + this.fovOffset; this.camera.updateProjectionMatrix();
    this.animT += dt;
    const t = this.animT, k = Math.min(1, t / this.animDur);
    // mouse sway
    const dyaw = opts.yaw - this.lastYaw, dpitch = opts.pitch - this.lastPitch; this.lastYaw = opts.yaw; this.lastPitch = opts.pitch;
    this.swayX += (Math.max(-0.05, Math.min(0.05, dyaw * 0.6)) - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (Math.max(-0.05, Math.min(0.05, dpitch * 0.6)) - this.swayY) * Math.min(1, dt * 10);
    // bob
    if (opts.onGround) this.bobT += dt * opts.speed * 1.9;
    const bobAmp = Math.min(1, opts.speed / 6) * (opts.onGround ? 1 : 0.2);
    this.kick = Math.max(0, this.kick - dt * 9);
    const a = this.arms; a.position.set(0, 0, 0); a.rotation.set(0, 0, 0);
    a.position.x += Math.sin(this.bobT) * 0.012 * bobAmp + this.swayX * 0.4;
    a.position.y += -Math.abs(Math.cos(this.bobT)) * 0.012 * bobAmp - this.swayY * 0.3 + Math.sin(performance.now() / 900) * 0.002;
    a.rotation.y = this.swayX * 0.8; a.rotation.x = this.swayY * 0.5;
    // fire kick
    const def = WEAPONS[this.weaponId];
    const heavy = def ? Math.min(2, def.damage / 35) : 1;
    a.position.z += this.kick * 0.03 * heavy; a.rotation.x += this.kick * 0.06 * heavy;
    switch (this.anim) {
      case 'equip': { const e = 1 - (1 - k) ** 3; a.position.y -= (1 - e) * 0.25; a.rotation.x -= (1 - e) * 0.9; break; }
      case 'reload': {
        const dip = Math.sin(Math.min(1, k) * Math.PI);
        a.rotation.z = dip * 0.5; a.rotation.x += dip * 0.25; a.position.y -= dip * 0.05;
        const mag = this.model?.mag;
        if (mag) { if (!mag.userData.base) mag.userData.base = mag.position.clone(); const b = mag.userData.base as THREE.Vector3; const off = k < 0.25 ? k / 0.25 : k < 0.55 ? 1 : k < 0.75 ? 1 - (k - 0.55) / 0.2 : 0; mag.position.set(b.x, b.y - off * 0.25, b.z); mag.visible = !(k > 0.3 && k < 0.5); }
        break;
      }
      case 'inspect': {
        const s = Math.sin(k * Math.PI);
        if (this.weaponId === 'knife') { a.rotation.z = Math.sin(k * Math.PI * 2) * 1.2 * s; a.rotation.y += s * 0.9; a.position.x -= s * 0.05; }
        else { a.rotation.y += s * 0.9; a.rotation.z = s * 0.35; a.position.x -= s * 0.06; a.position.y += s * 0.02; }
        break;
      }
      case 'slash': { const s = Math.sin(k * Math.PI); a.rotation.y += s * 1.1; a.rotation.z = -s * 0.6; a.position.x -= s * 0.1; break; }
      case 'stab': { const s = Math.sin(Math.min(1, k * 1.5) * Math.PI); a.position.z -= s * 0.16; a.rotation.x -= s * 0.3; break; }
      case 'pin': { a.position.y -= 0.03; a.rotation.z = 0.2; break; }
      case 'throw': { const s = Math.sin(k * Math.PI); a.position.z -= s * 0.2; a.position.y += s * 0.1; a.rotation.x -= s * 0.8; break; }
    }
    if (k >= 1 && this.anim !== 'idle' && this.anim !== 'pin') { this.anim = 'idle'; if (this.model?.mag) this.model.mag.visible = true; }
    this.holder.visible = this.visible && !opts.scoped;
    this.holder.position.y += 0; this.arms.position.y -= opts.crouch * 0.01;
  }
  pinPulled(on: boolean) { if (on && this.anim !== 'pin') this.play('pin', 10); if (!on && this.anim === 'pin') this.play('throw', 0.35); }
}
