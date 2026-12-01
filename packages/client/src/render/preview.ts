import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CATALOG, parseVisualKey } from '@os/shared';
import { buildWeapon } from './models';
import { cosmeticMaterial, stickerCanvas, charmMesh } from './skins';

/** Standalone 3D item inspection viewer (own WebGL context) with drag-to-rotate. */
export class ItemPreview {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(32, 1, 0.01, 20);
  private root = new THREE.Group(); private raf = 0; private rotY = 0.6; private rotX = 0.15; private drag: { x: number; y: number } | null = null; private auto = true;
  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace; this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const pm = new THREE.PMREMGenerator(this.renderer); this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    const key = new THREE.DirectionalLight(0xffffff, 2); key.position.set(1, 2, 2); this.scene.add(key, new THREE.AmbientLight(0xffffff, 0.4), this.root);
    canvas.addEventListener('pointerdown', (e) => { this.drag = { x: e.clientX, y: e.clientY }; this.auto = false; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => { if (!this.drag) return; this.rotY += (e.clientX - this.drag.x) * 0.01; this.rotX = Math.max(-1, Math.min(1, this.rotX + (e.clientY - this.drag.y) * 0.01)); this.drag = { x: e.clientX, y: e.clientY }; });
    canvas.addEventListener('pointerup', () => (this.drag = null));
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.camera.position.multiplyScalar(e.deltaY > 0 ? 1.08 : 0.93); }, { passive: false });
    const loop = () => { this.raf = requestAnimationFrame(loop); this.frame(); }; loop();
  }
  /** Shows an inventory item (visual key) or a catalog def id. */
  show(key: string) {
    this.root.clear(); this.auto = true;
    const v = parseVisualKey(key); const def: any = CATALOG[v.defId]; if (!def) return;
    let obj: THREE.Object3D; let size = 0.6;
    if (def.kind === 'skin' || def.kind === 'knife') {
      const wm = buildWeapon(def.kind === 'knife' ? 'knife' : def.weapon, cosmeticMaterial(key), def.kind === 'knife' ? def.style : 'classic');
      obj = wm.root;
      v.stickers.forEach((sid, i) => { if (!sid || !wm.stickers[i] || !CATALOG[sid]) return; const tex = new THREE.CanvasTexture(stickerCanvas(CATALOG[sid] as any)); tex.colorSpace = THREE.SRGBColorSpace; const m = new THREE.Mesh(new THREE.PlaneGeometry(0.035, 0.035), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.4, polygonOffset: true, polygonOffsetFactor: -2 })); wm.stickers[i].add(m); });
      if (v.charm && wm.charm && CATALOG[v.charm]) wm.charm.add(charmMesh(CATALOG[v.charm] as any));
      const box = new THREE.Box3().setFromObject(obj); size = box.getSize(new THREE.Vector3()).length();
      obj.position.sub(box.getCenter(new THREE.Vector3()));
      obj.rotation.y = Math.PI / 2;
    } else if (def.kind === 'charm') { obj = charmMesh(def); obj.scale.setScalar(6); size = 0.5; }
    else if (def.kind === 'sticker') { const tex = new THREE.CanvasTexture(stickerCanvas(def, 256)); tex.colorSpace = THREE.SRGBColorSpace; obj = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4), new THREE.MeshStandardMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, metalness: def.variant === 'foil' ? 0.8 : 0.1, roughness: 0.3 })); size = 0.6; (obj as any).userData.sticker = def; }
    else { const mat = new THREE.MeshStandardMaterial({ color: def.color ?? '#888', metalness: 0.5, roughness: 0.4 }); obj = new THREE.Group(); const body = new THREE.Mesh(def.kind === 'pack' ? new THREE.BoxGeometry(0.3, 0.4, 0.04) : new THREE.BoxGeometry(0.5, 0.3, 0.25), mat); obj.add(body); if (def.kind === 'case') { const lid = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.04, 0.27), new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.8 })); lid.position.y = 0.17; obj.add(lid); } size = 0.7; }
    this.root.add(obj);
    this.camera.position.set(0, 0, size * 1.9 + 0.1); this.camera.lookAt(0, 0, 0);
  }
  private frame() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight; if (!w || !h) return;
    if (this.canvas.width !== w * devicePixelRatio) { this.renderer.setSize(w, h, false); this.renderer.setPixelRatio(devicePixelRatio); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
    if (this.auto) this.rotY += 0.006;
    this.root.rotation.set(this.rotX, this.rotY, 0);
    const t = performance.now() / 1000; this.root.traverse((o) => { if (o.userData.animated) o.rotation.z = Math.sin(t * 4) * 0.4; if (o.userData.sticker?.variant === 'animated' || o.userData.sticker?.variant === 'holo') { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial; m.map!.image = stickerCanvas(o.userData.sticker, 256, t); m.map!.needsUpdate = true; } });
    this.renderer.render(this.scene, this.camera);
  }
  dispose() { cancelAnimationFrame(this.raf); this.renderer.dispose(); this.renderer.forceContextLoss(); }
}
