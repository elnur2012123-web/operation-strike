import { WEAPONS } from '@os/shared';

type Vec = { x: number; y: number; z: number };

/**
 * Procedural audio engine: every sound is synthesized at runtime into AudioBuffers (no copyrighted
 * samples). Positional sounds use HRTF panning so footsteps and gunfire are directional.
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode; private sfx!: GainNode; private music!: GainNode; private voice!: GainNode; private ambient!: GainNode;
  private buffers = new Map<string, AudioBuffer>();
  private ambientSrc: AudioBufferSourceNode | null = null;
  volumes = { master: 0.8, sfx: 1, music: 0.5, voice: 1, ambient: 0.6 };

  ensure() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx;
    this.master = c.createGain(); this.master.connect(c.destination);
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4; comp.connect(this.master);
    this.sfx = c.createGain(); this.sfx.connect(comp);
    this.music = c.createGain(); this.music.connect(this.master);
    this.voice = c.createGain(); this.voice.connect(this.master);
    this.ambient = c.createGain(); this.ambient.connect(this.master);
    this.applyVolumes();
  }
  applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = this.volumes.master; this.sfx.gain.value = this.volumes.sfx; this.music.gain.value = this.volumes.music;
    this.voice.gain.value = this.volumes.voice; this.ambient.gain.value = this.volumes.ambient * 0.5;
  }
  get voiceOut(): GainNode | null { return this.ctx ? this.voice : null; }

  setListener(pos: Vec, fwd: Vec) {
    const c = this.ctx; if (!c) return; const l = c.listener;
    if (l.positionX) { l.positionX.value = pos.x; l.positionY.value = pos.y; l.positionZ.value = pos.z; l.forwardX.value = fwd.x; l.forwardY.value = fwd.y; l.forwardZ.value = fwd.z; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; }
    else { (l as any).setPosition(pos.x, pos.y, pos.z); (l as any).setOrientation(fwd.x, fwd.y, fwd.z, 0, 1, 0); }
  }

  // ------------------------------------------------------------------ synthesis
  private synth(key: string, dur: number, fn: (t: number, i: number, sr: number, state: any) => number): AudioBuffer | null {
    const c = this.ctx; if (!c) return null;
    let b = this.buffers.get(key); if (b) return b;
    const sr = c.sampleRate; const n = Math.max(1, Math.floor(dur * sr));
    b = c.createBuffer(1, n, sr); const d = b.getChannelData(0); const state: any = { lp: 0, lp2: 0, hp: 0, prev: 0 };
    let peak = 0;
    for (let i = 0; i < n; i++) { d[i] = fn(i / sr, i, sr, state); peak = Math.max(peak, Math.abs(d[i])); }
    if (peak > 0) for (let i = 0; i < n; i++) d[i] /= peak * 1.05;
    this.buffers.set(key, b); return b;
  }

  private gunBuffer(id: string): AudioBuffer | null {
    const w = WEAPONS[id]; if (!w) return null;
    const s = w.sound; const silenced = !!w.silenced;
    return this.synth('gun_' + id, 0.08 + s.decay * 2.2, (t, i, sr, st) => {
      const noise = Math.random() * 2 - 1;
      const crackEnv = Math.exp(-t * (silenced ? 120 : 60 / s.pitch));
      const bodyEnv = Math.exp(-t / (s.decay * 0.6));
      const tailEnv = Math.exp(-t / (s.decay * 1.6)) * (silenced ? 0.15 : 0.5);
      const a = silenced ? 0.12 : 0.35 / s.pitch; st.lp += a * (noise - st.lp);
      const b2 = 0.02 / s.pitch; st.lp2 += b2 * (noise - st.lp2);
      const thump = Math.sin(2 * Math.PI * (55 / s.pitch) * t * (1 + 2 * Math.exp(-t * 30))) * bodyEnv * s.body;
      return (noise * crackEnv * s.crack * (silenced ? 0.3 : 1) + st.lp * bodyEnv * 1.4 + st.lp2 * tailEnv * 6 + thump * 1.2) * (t < 0.002 ? t / 0.002 : 1);
    });
  }

  private named(key: string): AudioBuffer | null {
    switch (key) {
      case 'step_sand': return this.synth(key, 0.12, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.25 * (n - st.lp); return st.lp * Math.exp(-t * 40) * (1 - Math.exp(-t * 400)); });
      case 'step_stone': return this.synth(key, 0.1, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.5 * (n - st.lp); return (st.lp * 0.7 + Math.sin(t * 2 * Math.PI * 180) * 0.3) * Math.exp(-t * 60); });
      case 'step_metal': return this.synth(key, 0.3, (t) => { const n = Math.random() * 2 - 1; return (n * Math.exp(-t * 80) * 0.5 + (Math.sin(t * 2 * Math.PI * 420) + Math.sin(t * 2 * Math.PI * 1130) * 0.6 + Math.sin(t * 2 * Math.PI * 2210) * 0.3) * Math.exp(-t * 14)); });
      case 'step_wood': return this.synth(key, 0.15, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.2 * (n - st.lp); return (st.lp * 1.5 + Math.sin(t * 2 * Math.PI * 140) * 0.6) * Math.exp(-t * 35); });
      case 'step_grass': return this.synth(key, 0.14, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.35 * (n - st.lp); return (n - st.lp) * Math.exp(-t * 30) * 0.8; });
      case 'step_tile': return this.synth(key, 0.1, (t) => { const n = Math.random() * 2 - 1; return (n * 0.6 + Math.sin(t * 2 * Math.PI * 900) * 0.4) * Math.exp(-t * 70); });
      case 'land': return this.synth(key, 0.25, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.08 * (n - st.lp); return (st.lp * 3 + Math.sin(t * 2 * Math.PI * 70) * Math.exp(-t * 20)) * Math.exp(-t * 18); });
      case 'click': return this.synth(key, 0.05, (t) => (Math.random() * 2 - 1) * Math.exp(-t * 300) + Math.sin(t * 2 * Math.PI * 2500) * Math.exp(-t * 200) * 0.5);
      case 'mag_out': return this.synth(key, 0.18, (t) => (Math.random() * 2 - 1) * Math.exp(-t * 90) * 0.6 + Math.sin(t * 2 * Math.PI * 800) * Math.exp(-t * 40) * 0.4);
      case 'mag_in': return this.synth(key, 0.2, (t) => (Math.random() * 2 - 1) * Math.exp(-((t - 0.02) ** 2) * 8000) + Math.sin(t * 2 * Math.PI * 600) * Math.exp(-t * 30) * 0.5);
      case 'bolt': return this.synth(key, 0.3, (t) => (Math.random() * 2 - 1) * (Math.exp(-t * 80) + Math.exp(-((t - 0.15) ** 2) * 9000)) + Math.sin(t * 2 * Math.PI * 1200) * Math.exp(-((t - 0.15) ** 2) * 3000) * 0.6);
      case 'dry': return this.synth(key, 0.06, (t) => Math.sin(t * 2 * Math.PI * 3000) * Math.exp(-t * 250));
      case 'equip': return this.synth(key, 0.25, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.3 * (n - st.lp); return st.lp * Math.exp(-((t - 0.05) ** 2) * 600) + Math.sin(t * 2 * Math.PI * 1500) * Math.exp(-((t - 0.12) ** 2) * 6000) * 0.4; });
      case 'knife': return this.synth(key, 0.22, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.hp = n - st.prev; st.prev = n; return st.hp * Math.sin(Math.PI * t / 0.22) * 0.8; });
      case 'knife_hit': return this.synth(key, 0.2, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.1 * (n - st.lp); return st.lp * 3 * Math.exp(-t * 25); });
      case 'hit_body': return this.synth(key, 0.12, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.15 * (n - st.lp); return st.lp * 2 * Math.exp(-t * 40); });
      case 'headshot': return this.synth(key, 0.35, (t) => (Math.sin(t * 2 * Math.PI * 1800) * 0.6 + Math.sin(t * 2 * Math.PI * 2700) * 0.4) * Math.exp(-t * 12) + (Math.random() * 2 - 1) * Math.exp(-t * 200));
      case 'explosion': return this.synth(key, 2.2, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.03 * (n - st.lp); st.lp2 += 0.2 * (n - st.lp2); return st.lp * 6 * Math.exp(-t * 1.8) + st.lp2 * Math.exp(-t * 9) + Math.sin(2 * Math.PI * 40 * t) * Math.exp(-t * 3) * 0.8; });
      case 'flashbang': return this.synth(key, 1.0, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.4 * (n - st.lp); return st.lp * Math.exp(-t * 14) * 2 + Math.sin(2 * Math.PI * 3200 * t) * Math.exp(-t * 3) * 0.15; });
      case 'smoke': return this.synth(key, 2.5, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.hp = n - st.prev * 0.9; st.prev = n; return st.hp * Math.min(1, t * 8) * Math.exp(-t * 1.2) * 0.6; });
      case 'glass': return this.synth(key, 0.6, (t) => { let s = 0; for (let k = 0; k < 6; k++) s += Math.sin(2 * Math.PI * (2000 + k * 731) * t) * Math.exp(-t * (8 + k * 3)); return s * 0.3 + (Math.random() * 2 - 1) * Math.exp(-t * 30); });
      case 'fire': return this.synth(key, 2.0, (t, i, sr, st) => { const n = Math.random() * 2 - 1; st.lp += 0.05 * (n - st.lp); return st.lp * 4 + (Math.random() < 0.002 ? (Math.random() * 2 - 1) * 2 : 0); });
      case 'bounce': return this.synth(key, 0.12, (t) => (Math.sin(2 * Math.PI * 700 * t) + Math.sin(2 * Math.PI * 1650 * t) * 0.5) * Math.exp(-t * 45));
      case 'pin': return this.synth(key, 0.15, (t) => Math.sin(2 * Math.PI * 2200 * t) * Math.exp(-t * 30) + (Math.random() * 2 - 1) * Math.exp(-t * 120) * 0.5);
      case 'beep': return this.synth(key, 0.12, (t) => Math.sin(2 * Math.PI * 1950 * t) * (t < 0.1 ? 1 : 0) * 0.8);
      case 'plant_beep': return this.synth(key, 0.08, (t) => Math.sin(2 * Math.PI * 1400 * t) * 0.6);
      case 'defuse': return this.synth(key, 0.4, (t) => (Math.random() * 2 - 1) * 0.3 * Math.exp(-t * 10) + Math.sin(2 * Math.PI * 300 * t) * Math.exp(-t * 15));
      case 'ui_hover': return this.synth(key, 0.05, (t) => Math.sin(2 * Math.PI * 1800 * t) * Math.exp(-t * 90) * 0.3);
      case 'ui_click': return this.synth(key, 0.08, (t) => (Math.sin(2 * Math.PI * 900 * t) + Math.sin(2 * Math.PI * 1350 * t)) * Math.exp(-t * 60) * 0.4);
      case 'ui_confirm': return this.synth(key, 0.35, (t) => [523, 659, 784].reduce((s, f, k) => s + Math.sin(2 * Math.PI * f * t) * (t > k * 0.07 ? Math.exp(-(t - k * 0.07) * 9) : 0), 0) * 0.3);
      case 'round_start': return this.synth(key, 1.2, (t) => [392, 523, 659].reduce((s, f, k) => s + Math.sin(2 * Math.PI * f * t) * Math.sin(2 * Math.PI * f * 2.01 * t) * 0.5 * (t > k * 0.15 ? Math.exp(-(t - k * 0.15) * 3) : 0), 0) * 0.35);
      case 'round_win': return this.synth(key, 2.0, (t) => [523, 659, 784, 1046].reduce((s, f, k) => s + Math.sin(2 * Math.PI * f * t) * (t > k * 0.12 ? Math.exp(-(t - k * 0.12) * 1.6) : 0), 0) * 0.25);
      case 'round_lose': return this.synth(key, 2.0, (t) => [440, 392, 349, 262].reduce((s, f, k) => s + Math.sin(2 * Math.PI * f * t) * (t > k * 0.15 ? Math.exp(-(t - k * 0.15) * 1.8) : 0), 0) * 0.25);
      case 'radio': return this.synth(key, 0.12, (t) => (Math.random() * 2 - 1) * 0.3 * Math.exp(-t * 20) + Math.sin(2 * Math.PI * 1200 * t) * 0.2 * (t < 0.05 ? 1 : 0));
      case 'case_tick': return this.synth(key, 0.04, (t) => Math.sin(2 * Math.PI * 2600 * t) * Math.exp(-t * 160));
      case 'case_reveal': return this.synth(key, 1.6, (t) => [523, 784, 1046, 1568].reduce((s, f, k) => s + Math.sin(2 * Math.PI * f * t) * Math.exp(-t * (1.5 + k)), 0) * 0.3);
      case 'money': return this.synth(key, 0.2, (t) => Math.sin(2 * Math.PI * (1300 + t * 3000) * t) * Math.exp(-t * 18) * 0.4);
    }
    return null;
  }

  // ------------------------------------------------------------------ playback
  play(key: string, opts: { pos?: Vec; volume?: number; rate?: number; refDistance?: number; maxDistance?: number; bus?: 'sfx' | 'music' } = {}) {
    const c = this.ctx; if (!c) return;
    const buf = key.startsWith('gun_') ? this.gunBuffer(key.slice(4)) : this.named(key);
    if (!buf) return;
    const src = c.createBufferSource(); src.buffer = buf; src.playbackRate.value = (opts.rate ?? 1) * (0.96 + Math.random() * 0.08);
    const g = c.createGain(); g.gain.value = opts.volume ?? 1;
    src.connect(g);
    if (opts.pos) {
      const p = c.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = opts.refDistance ?? 3; p.maxDistance = opts.maxDistance ?? 120; p.rolloffFactor = 1.2;
      if (p.positionX) { p.positionX.value = opts.pos.x; p.positionY.value = opts.pos.y; p.positionZ.value = opts.pos.z; } else (p as any).setPosition(opts.pos.x, opts.pos.y, opts.pos.z);
      g.connect(p); p.connect(opts.bus === 'music' ? this.music : this.sfx);
    } else g.connect(opts.bus === 'music' ? this.music : this.sfx);
    src.start();
  }

  gunshot(weapon: string, pos?: Vec, local = false) {
    const w = WEAPONS[weapon]; if (!w) return;
    this.play('gun_' + weapon, { pos: local ? undefined : pos, volume: local ? 0.55 * w.sound.loud : 1.4 * w.sound.loud, refDistance: w.silenced ? 2 : 6, maxDistance: w.silenced ? 40 : 200 });
  }

  startAmbient(kind: string) {
    const c = this.ctx; if (!c) return;
    this.stopAmbient();
    const seed: Record<string, [number, number, number]> = { desert: [0.012, 0, 0.004], city: [0.04, 120, 0.002], industrial: [0.02, 60, 0.0005], highrise: [0.008, 0, 0.003], village: [0.015, 0, 0.006] };
    const [wind, hum, birds] = seed[kind] ?? seed.desert;
    const buf = this.synth('amb_' + kind, 8, (t, i, sr, st) => {
      const n = Math.random() * 2 - 1; st.lp += wind * (n - st.lp); st.lp2 += 0.0008 * ((Math.random() * 2 - 1) - st.lp2);
      const gust = 0.6 + 0.4 * Math.sin(t * 0.8) * Math.sin(t * 0.33);
      let s = st.lp * 8 * gust;
      if (hum) s += Math.sin(2 * Math.PI * hum * t) * 0.08 + Math.sin(2 * Math.PI * hum * 2 * t) * 0.04;
      if (birds && (Math.floor(t * 3) * 7919) % 13 === 0) { const ph = (t * 3) % 1; if (ph < 0.15) s += Math.sin(2 * Math.PI * (2800 + 900 * Math.sin(ph * 60)) * t) * 0.15 * Math.sin(ph / 0.15 * Math.PI); }
      return s;
    });
    if (!buf) return;
    const src = c.createBufferSource(); src.buffer = buf; src.loop = true; src.connect(this.ambient); src.start();
    this.ambientSrc = src;
  }
  stopAmbient() { try { this.ambientSrc?.stop(); } catch { /* already stopped */ } this.ambientSrc = null; }
}

export const audio = new AudioEngine();
