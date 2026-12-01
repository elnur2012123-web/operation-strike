import * as THREE from 'three';
import { MapDef, elevatorY } from '@os/shared';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { buildDressing } from './dressing';
import { buildDecor, buildMapMeshes } from './mapmesh';
import { Effects } from './effects';
import { ViewModel } from './viewmodel';
import { settings } from '../settings';

/**
 * Owns the WebGL renderer, the world scene and the post-processing chain:
 * world → GTAO (ambient occlusion) → first-person viewmodel → bloom → tone mapping → FXAA.
 */
export class Renderer {
  gl: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(74, 1, 0.05, 1500);
  viewmodel = new ViewModel();
  effects: Effects;
  map: MapDef | null = null;
  private mapGroup: THREE.Group | null = null;
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  private sky = new Sky();
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  dynamic = new THREE.Group();
  private elevators: THREE.Object3D[] = [];
  private flyT = 0;
  private composer!: EffectComposer; private worldPass!: RenderPass; private vmPass!: RenderPass;
  private gtao: GTAOPass | null = null; private bloom!: UnrealBloomPass; private fxaa!: ShaderPass; private grade!: ShaderPass; private smaa: SMAAPass | null = null;
  private dressingUpdate: ((t: number) => void) | null = null; private gradeTint = new THREE.Vector3(1, 1, 1);
  frameMs = 16; fps = 60; private frames = 0; private fpsT = performance.now();

  constructor(public canvas: HTMLCanvasElement) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping; this.gl.toneMappingExposure = 1.0;
    this.gl.shadowMap.enabled = settings.shadows; this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.add(this.sun, this.sun.target, this.hemi, this.dynamic);
    this.sky.scale.setScalar(1000); this.scene.add(this.sky);
    this.pmrem = new THREE.PMREMGenerator(this.gl);
    this.effects = new Effects(this.scene, settings.effectsQuality === 'low' ? 0.5 : settings.effectsQuality === 'high' ? 1.3 : 1);
    this.buildComposer();
    this.resize(); addEventListener('resize', () => this.resize());
  }

  private buildComposer() {
    const size = this.gl.getDrawingBufferSize(new THREE.Vector2());
    this.composer = new EffectComposer(this.gl);
    this.worldPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.worldPass);
    if (settings.quality !== 'low') {
      this.gtao = new GTAOPass(this.scene, this.camera, size.x, size.y);
      this.gtao.output = GTAOPass.OUTPUT.Default;
      this.gtao.blendIntensity = settings.quality === 'high' ? 1.0 : 0.85;
      this.gtao.updateGtaoMaterial({ radius: 0.9, distanceExponent: 1.6, thickness: 2, scale: 1.2, samples: settings.quality === 'high' ? 16 : 8 });
      this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: settings.quality === 'high' ? 16 : 8 });
      this.composer.addPass(this.gtao);
    } else this.gtao = null;
    this.vmPass = new RenderPass(this.viewmodel.scene, this.viewmodel.camera);
    this.vmPass.clear = false; this.vmPass.clearDepth = true;
    this.composer.addPass(this.vmPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.32, 0.5, 0.92);
    this.bloom.enabled = settings.quality !== 'low';
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GRADE_SHADER); this.grade.uniforms.tint.value = this.gradeTint;
    this.grade.uniforms.saturation.value = 1.1; this.grade.uniforms.contrast.value = 1.12; this.grade.uniforms.vignette.value = settings.quality === 'low' ? 0 : 0.55;
    this.composer.addPass(this.grade);
    this.fxaa = new ShaderPass(FXAAShader);
    if (settings.quality === 'high') { this.smaa = new SMAAPass(size.x, size.y); this.composer.addPass(this.smaa); this.fxaa.enabled = false; } else this.smaa = null;
    this.composer.addPass(this.fxaa);
  }

  applyQuality() {
    this.applyBrightness();
    const pr = Math.min(devicePixelRatio, settings.quality === 'high' ? 2 : 1.25) * settings.renderScale * (settings.quality === 'low' ? 0.8 : 1);
    this.gl.setPixelRatio(pr);
    this.gl.shadowMap.enabled = settings.shadows && settings.quality !== 'low';
    this.sun.castShadow = this.gl.shadowMap.enabled;
    const size = settings.quality === 'high' ? 4096 : 2048;
    if (this.sun.shadow.mapSize.x !== size) { this.sun.shadow.mapSize.set(size, size); this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null; }
    this.composer?.dispose(); this.buildComposer();
    this.resize();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.gl.setSize(w, h, false); this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const pr = this.gl.getPixelRatio();
    this.composer?.setPixelRatio(pr); this.composer?.setSize(w, h);
    this.fxaa?.material.uniforms['resolution'].value.set(1 / (w * pr), 1 / (h * pr));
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
    const dressing = buildDressing(map, settings.quality); g.add(dressing.group); this.dressingUpdate = dressing.update;
    const tints: Record<string, [number, number, number]> = { sunscar: [1.04, 1.0, 0.93], bazaar: [1.02, 1.0, 0.97], reactor: [0.96, 1.0, 1.04], skyframe: [0.98, 1.0, 1.03], oldquarter: [1.05, 1.0, 0.92] };
    this.gradeTint.set(...(tints[map.id] ?? [1, 1, 1]));
    const sunDir = new THREE.Vector3(th.sunDir.x, th.sunDir.y, th.sunDir.z).normalize();
    // physically based sky + image-based lighting captured from it
    const u = this.sky.material.uniforms;
    const haze = new THREE.Color(th.fog); const hazy = (haze.r + haze.g + haze.b) / 3 < 0.8;
    u['turbidity'].value = hazy ? 3 : 1.4; u['rayleigh'].value = th.ambientSound === 'industrial' ? 2.4 : 3.4;
    u['mieCoefficient'].value = 0.003; u['mieDirectionalG'].value = 0.85; u['sunPosition'].value.copy(sunDir);
    const envScene = new THREE.Scene(); const skyCopy = new Sky(); skyCopy.scale.setScalar(1000); (skyCopy.material as THREE.ShaderMaterial).uniforms = u; envScene.add(skyCopy);
    this.envRT?.dispose(); this.envRT = this.pmrem.fromScene(envScene, 0.02);
    this.scene.environment = this.envRT.texture; (this.scene as any).environmentIntensity = 0.42;
    this.scene.background = null;
    // haze takes the fog hue but stays below scene brightness so distance reads as depth, not glare
    const fogCol = new THREE.Color(th.fog).multiplyScalar(0.78);
    this.scene.fog = new THREE.FogExp2(fogCol, 0.45 / th.fogFar);
    this.hemi.color.set(th.hemiSky); this.hemi.groundColor.set(th.hemiGround); this.hemi.intensity = th.hemiIntensity * 0.4;
    const W = map.cols * map.cell, D = map.rows * map.cell; const center = new THREE.Vector3(W / 2, 0, D / 2);
    this.sun.color.set(th.sunColor); this.sun.intensity = th.sunIntensity * 1.1;
    this.sun.position.copy(center).addScaledVector(sunDir, 150); this.sun.target.position.copy(center);
    const ext = Math.max(W, D) * 0.75;
    Object.assign(this.sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 10, far: 400 });
    this.sun.shadow.camera.updateProjectionMatrix(); this.sun.shadow.bias = -0.0003; this.sun.shadow.normalBias = 0.025; this.sun.shadow.radius = 3;
    this.baseExposure = MAP_EXPOSURE[map.id] ?? 0.7; this.gl.toneMappingExposure = this.baseExposure; this.lumT = 0;
    this.viewmodel.setLighting(th.hemiSky, th.hemiGround, th.hemiIntensity, this.envRT.texture, sunDir, th.sunColor);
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

  private baseExposure = 0.7;
  // ---- automatic exposure (eye adaptation): measure log-average scene luminance on a tiny HDR target
  private lumRT = new THREE.WebGLRenderTarget(48, 27, { type: THREE.HalfFloatType, depthBuffer: true });
  private lumBuf = new Uint16Array(48 * 27 * 4);
  private lumT = 0; private targetExposure = 0.7; private lastFrameT = performance.now();
  /** Scene "key": linear luminance the log-average is mapped to. Brightness setting scales it. */
  private get key() { return 0.175 * Math.max(0.5, Math.min(1.6, settings.brightness ?? 1)); }
  private measureExposure(): number {
    const prevTarget = this.gl.getRenderTarget(); const vmVis = this.dynamic.visible;
    this.gl.setRenderTarget(this.lumRT); this.gl.clear(); this.gl.render(this.scene, this.camera); this.gl.setRenderTarget(prevTarget); this.dynamic.visible = vmVis;
    this.gl.readRenderTargetPixels(this.lumRT, 0, 0, 48, 27, this.lumBuf);
    let sum = 0, n = 0; const h = THREE.DataUtils.fromHalfFloat;
    for (let i = 0; i < this.lumBuf.length; i += 4) { const L = 0.2126 * h(this.lumBuf[i]) + 0.7152 * h(this.lumBuf[i + 1]) + 0.0722 * h(this.lumBuf[i + 2]); if (!Number.isFinite(L)) continue; sum += Math.log(0.0005 + L); n++; }
    const avg = n ? Math.exp(sum / n) : 0.18;
    return Math.max(0.18, Math.min(2.4, this.key / avg));
  }
  /** Immediately adapt (used for thumbnails and after loading a map). */
  snapExposure() { this.targetExposure = this.measureExposure(); this.gl.toneMappingExposure = this.targetExposure; }
  applyBrightness() { this.lumT = 0; }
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
    this.vmPass.enabled = withViewmodel;
    this.dressingUpdate?.(performance.now() / 1000);
    const now = performance.now(); const dt = Math.min(0.25, (now - this.lastFrameT) / 1000); this.lastFrameT = now;
    if (now - this.lumT > 350) { this.lumT = now; this.targetExposure = this.measureExposure(); }
    const cur = this.gl.toneMappingExposure; const k = 1 - Math.exp(-dt * (this.targetExposure > cur ? 1.6 : 3.0)); // adapt faster to bright light, like the eye
    this.gl.toneMappingExposure = cur + (this.targetExposure - cur) * k;
    this.composer.render();
    this.frameMs = performance.now() - t0;
    this.frames++; const t1 = performance.now(); if (t1 - this.fpsT > 500) { this.fps = (this.frames * 1000) / (t1 - this.fpsT); this.frames = 0; this.fpsT = t1; }
  }
}

/** Exposure calibrated per map so average screen luminance lands in a balanced mid range. */
const MAP_EXPOSURE: Record<string, number> = { sunscar: 0.6, bazaar: 0.6, reactor: 0.68, skyframe: 0.82, oldquarter: 0.66 };

const GRADE_SHADER = {
  uniforms: { tDiffuse: { value: null }, tint: { value: new THREE.Vector3(1, 1, 1) }, saturation: { value: 1 }, contrast: { value: 1 }, vignette: { value: 0.5 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 tint; uniform float saturation; uniform float contrast; uniform float vignette; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec3 col = c.rgb; float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, saturation); col = (col - 0.5) * contrast + 0.5; col *= tint;
      vec2 d = vUv - 0.5; col *= 1.0 - dot(d, d) * vignette; gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a); }`,
};
