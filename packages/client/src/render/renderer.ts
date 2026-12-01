import * as THREE from 'three';
import { MapDef, elevatorY } from '@os/shared';
import { buildDecor, buildMapMeshes, buildSky } from './mapmesh';
import { Effects } from './effects';
import { ViewModel } from './viewmodel';
import { settings } from '../settings';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/** Owns the WebGL renderer, the world scene, and the first-person overlay pass. */
export class Renderer {
  gl: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(74, 1, 0.05, 1200);
  viewmodel = new ViewModel();
  effects: Effects;
  map: MapDef | null = null;
  private mapGroup: THREE.Group | null = null;
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  dynamic = new THREE.Group();
  private elevators: THREE.Object3D[] = [];
  private flyT = 0;
  frameMs = 16; fps = 60; private frames = 0; private fpsT = performance.now();

  constructor(public canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: settings.quality !== 'low', powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping; this.gl.toneMappingExposure = 1.0;
    this.gl.shadowMap.enabled = settings.shadows; this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.autoClear = false;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.dynamic);
    this.effects = new Effects(this.scene, settings.effectsQuality === 'low' ? 0.5 : settings.effectsQuality === 'high' ? 1.3 : 1);
    // image-based lighting for PBR reflections (procedural room environment, no external HDRI)
    const pmrem = new THREE.PMREMGenerator(this.gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.viewmodel.scene.environment = env; (this.viewmodel.scene as any).environmentIntensity = 0.7;
    this.scene.environment = env; (this.scene as any).environmentIntensity = 0.25;
    this.resize(); addEventListener('resize', () => this.resize());
  }

  applyQuality() {
    const pr = Math.min(devicePixelRatio, settings.quality === 'high' ? 2 : 1) * settings.renderScale * (settings.quality === 'low' ? 0.75 : 1);
    this.gl.setPixelRatio(pr);
    this.gl.shadowMap.enabled = settings.shadows && settings.quality !== 'low';
    this.sun.castShadow = this.gl.shadowMap.enabled;
    const size = settings.quality === 'high' ? 4096 : 2048;
    if (this.sun.shadow.mapSize.x !== size) { this.sun.shadow.mapSize.set(size, size); this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null; }
    this.resize();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.gl.setSize(w, h, false); this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  loadMap(map: MapDef) {
    if (this.map?.id === map.id && this.mapGroup) return;
    if (this.mapGroup) { this.scene.remove(this.mapGroup); this.mapGroup.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); }
    this.effects.clear();
    this.map = map;
    const th = map.theme;
    const g = new THREE.Group();
    g.add(buildMapMeshes(map, { shadows: settings.shadows }));
    const decor = buildDecor(map, settings.quality === 'low' ? 2 : settings.quality === 'medium' ? 6 : 12);
    g.add(decor.group);
    const sunDir = new THREE.Vector3(th.sunDir.x, th.sunDir.y, th.sunDir.z).normalize();
    g.add(buildSky(th.sky, th.skyHorizon, sunDir));
    this.scene.fog = new THREE.Fog(th.fog, th.fogNear, th.fogFar);
    this.scene.background = new THREE.Color(th.skyHorizon);
    this.hemi.color.set(th.hemiSky); this.hemi.groundColor.set(th.hemiGround); this.hemi.intensity = th.hemiIntensity;
    const W = map.cols * map.cell, D = map.rows * map.cell; const center = new THREE.Vector3(W / 2, 0, D / 2);
    this.sun.color.set(th.sunColor); this.sun.intensity = th.sunIntensity;
    this.sun.position.copy(center).addScaledVector(sunDir, 150); this.sun.target.position.copy(center);
    const ext = Math.max(W, D) * 0.75;
    Object.assign(this.sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 10, far: 400 });
    this.sun.shadow.camera.updateProjectionMatrix(); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    this.viewmodel.setLighting(th.hemiSky, th.hemiGround, th.hemiIntensity);
    // elevator platforms (animated from match time)
    this.elevators = map.elevators.map((e) => {
      const grp = new THREE.Group();
      const plat = new THREE.Mesh(new THREE.BoxGeometry(e.x1 - e.x0, 0.25, e.z1 - e.z0), new THREE.MeshStandardMaterial({ color: 0x6a6e72, metalness: 0.7, roughness: 0.4 }));
      plat.position.set((e.x0 + e.x1) / 2, -0.125, (e.z0 + e.z1) / 2); plat.castShadow = plat.receiveShadow = true; grp.add(plat);
      const rail = new THREE.MeshStandardMaterial({ color: 0xd8b21c, metalness: 0.5, roughness: 0.5 });
      for (const [x, z] of [[e.x0, e.z0], [e.x1, e.z0], [e.x0, e.z1], [e.x1, e.z1]]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.1, 0.08), rail); r.position.set(x, 0.55, z); grp.add(r); }
      const light = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.3), new THREE.MeshBasicMaterial({ color: 0x40ff60 })); light.position.set((e.x0 + e.x1) / 2, 1.1, e.z0); grp.add(light);
      grp.userData.elev = e; g.add(grp); return grp;
    });
    this.mapGroup = g; this.scene.add(g);
    this.applyQuality();
    this.gl.shadowMap.needsUpdate = true;
  }

  updateElevators(t: number) { for (const o of this.elevators) o.position.y = elevatorY(o.userData.elev, t); }

  /** Slow cinematic camera through the map's showcase points (menu background). */
  flythrough(dt: number) {
    if (!this.map?.showcase.length) return;
    this.flyT += dt * 0.035;
    const pts = this.map.showcase; const n = pts.length; const i = Math.floor(this.flyT) % n; const f = this.flyT % 1; const j = (i + 1) % n;
    const s = f * f * (3 - 2 * f);
    const a = pts[i], b = pts[j];
    this.camera.position.set(a.pos.x + (b.pos.x - a.pos.x) * s, a.pos.y + (b.pos.y - a.pos.y) * s, a.pos.z + (b.pos.z - a.pos.z) * s);
    this.camera.lookAt(a.look.x + (b.look.x - a.look.x) * s, a.look.y + (b.look.y - a.look.y) * s, a.look.z + (b.look.z - a.look.z) * s);
    this.camera.fov = 70; this.camera.updateProjectionMatrix();
  }

  render(withViewmodel: boolean) {
    const t0 = performance.now();
    this.gl.clear();
    this.gl.render(this.scene, this.camera);
    if (withViewmodel) { this.gl.clearDepth(); this.gl.render(this.viewmodel.scene, this.viewmodel.camera); }
    this.frameMs = performance.now() - t0;
    this.frames++; const now = performance.now(); if (now - this.fpsT > 500) { this.fps = (this.frames * 1000) / (now - this.fpsT); this.frames = 0; this.fpsT = now; }
  }
}
