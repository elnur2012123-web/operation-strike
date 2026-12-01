import * as THREE from 'three';
import {
  BTN, DEG, GRENADES, MapDef, MoveState, PlayerSnap, RosterEntry, ServerMsg, Snapshot, TICK_DT, Team, UserCmd, WEAPONS, World, eyeHeight, getMap,
  inaccuracy as _inacc, mapWorld, newMoveState, simulateGrenadePath, stepMovement, viewDir, wrapAngle, MatchConfig, TEAM_NAMES, PF, GameEvent, GRENADE_ORDER,
} from '@os/shared';
import { Renderer } from '../render/renderer';
import { buildPlayer, buildWeapon, posePlayer, PlayerModel } from '../render/models';
import { Hud, HudState, RADIO_MSGS, weaponLabel } from '../ui/hud';
import { Input } from './input';
import { Transport } from '../net/transport';
import { audio } from '../audio/audio';
import { settings } from '../settings';
import { cosmeticMaterial } from '../render/skins';
import { voice } from '../net/voice';
void _inacc;

interface InterpFrame { time: number; players: Map<number, PlayerSnap> }

/** Client-side game session: prediction, interpolation, presentation. Gameplay authority stays on the server. */
export class GameClient {
  hud: Hud; input: Input;
  me = -1; config!: MatchConfig; map!: MapDef; world!: World;
  roster = new Map<number, RosterEntry>();
  latest: Snapshot | null = null;
  private frames: InterpFrame[] = [];
  private timeOffset: number | null = null;
  private predicted: MoveState = newMoveState({ x: 0, y: 0, z: 0 });
  private prevPredPos = new THREE.Vector3(); private smoothErr = new THREE.Vector3();
  private pending: UserCmd[] = []; private outbox: UserCmd[] = []; private seq = 0; private acc = 0;
  private slotReq = 0; private subReq: number | undefined;
  private models = new Map<number, PlayerModel>();
  private nadeMeshes = new Map<number, THREE.Object3D>(); private itemMeshes = new Map<number, THREE.Object3D>(); private bombMesh: THREE.Object3D | null = null;
  private trajLine: THREE.Line | null = null;
  private localNext = 0; private predShots: number[] = []; private prevAttack = false;
  private recoil = { p: 0, y: 0, i: 0, last: -10 };
  private lastFrame = performance.now(); private running = true; private hudT = 0;
  private deadSet = new Set<number>(); private roundHistory: { winner: Team; reason: string }[] = [];
  private lastSlot = ''; private lastWeapon = ''; private lastReload = 0; private nextBeep = 0; private alive = false;
  private radioOpen = false; private showPractice = true;
  private scoreboardHeld = false; private pauseEl: HTMLElement;
  private deathCam: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  result: any = null; ended = false;

  constructor(private renderer: Renderer, private uiRoot: HTMLElement, private transport: Transport, private opts: { onExit: (result: any) => void; playerName: string }) {
    this.hud = new Hud(uiRoot);
    this.input = new Input(renderer.canvas);
    this.pauseEl = document.createElement('div'); this.pauseEl.className = 'pause-overlay'; uiRoot.appendChild(this.pauseEl);
    this.renderPause();
    transport.onMessage((m) => this.onMessage(m));
    transport.onClose((r) => { if (!this.ended) { this.hud.centerMsg('Disconnected: ' + r, 8000); setTimeout(() => this.exit(), 2500); } });
    this.hud.onBuy = (id) => { this.transport.send({ t: 'buy', item: id }); audio.play('ui_click'); setTimeout(() => this.latest && this.hud.renderBuy(this.hudState()), 120); };
    this.hud.onChat = (msg, team) => this.transport.send({ t: 'chat', msg, team });
    this.input.onAction = (a) => this.onAction(a);
    this.renderer.canvas.addEventListener('click', () => { if (!this.hud.buyOpen && !this.ended) this.input.lock(); });
    document.addEventListener('pointerlockchange', () => this.renderPause());
    addEventListener('keydown', this.onKeyDown);
    audio.ensure();
    requestAnimationFrame(this.frame);
  }

  private renderPause() {
    const locked = this.input.locked;
    this.input.enabled = !this.ended;
    if (locked || this.hud.buyOpen || this.hud.chatOpen || this.ended) { this.pauseEl.classList.remove('on'); return; }
    this.pauseEl.classList.add('on');
    this.pauseEl.innerHTML = `<div class="pause-card"><h2>PAUSED</h2><p>The match keeps running — the server never pauses.</p><button class="btn primary" data-a="resume">Resume</button><button class="btn" data-a="leave">Leave Match</button></div>`;
    this.pauseEl.querySelector('[data-a=resume]')!.addEventListener('click', (e) => { e.stopPropagation(); this.input.lock(); });
    this.pauseEl.querySelector('[data-a=leave]')!.addEventListener('click', (e) => { e.stopPropagation(); this.exit(); });
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.code === 'Escape' && this.hud.buyOpen) { this.hud.toggleBuy(false); this.input.lock(); }
    if (e.code === 'KeyP' && this.config?.mode === 'practice' && !this.hud.chatOpen) { this.showPractice = !this.showPractice; this.hud.practice.classList.toggle('hidden', !this.showPractice); }
  };

  private onAction(a: string) {
    if (this.hud.chatOpen) return;
    if (this.radioOpen && /^slot\d|^(he|flash|smoke|molotov|decoy)$/.test(a)) {
      const map: Record<string, number> = { slot1: 0, slot2: 1, slot3: 2, slot4: 3, slot5: 4, he: 5, flash: 6, smoke: 7, molotov: 8, decoy: 9 };
      const i = map[a]; if (i !== undefined) { this.transport.send({ t: 'radio', msg: RADIO_MSGS[i] }); this.radioOpen = false; this.hud.renderRadio(false); }
      return;
    }
    switch (a) {
      case 'slot1': this.slotReq = 1; break; case 'slot2': this.slotReq = 2; break; case 'slot3': this.slotReq = 3; break;
      case 'slot4': this.slotReq = 4; this.subReq = -1; break; case 'slot5': this.slotReq = 5; break; case 'lastweapon': this.slotReq = 6; break;
      case 'he': case 'flash': case 'smoke': case 'molotov': case 'decoy': {
        const nades = this.latest?.self?.nades ?? []; const want = a === 'molotov' ? nades.findIndex((n) => n === 'molotov' || n === 'incendiary') : nades.indexOf(a);
        if (want >= 0) { this.slotReq = 4; this.subReq = want; } break;
      }
      case 'drop': this.transport.send({ t: 'drop' }); break;
      case 'buy': if (this.latest?.self?.canBuy || this.config.buyAnywhere) { const open = !this.hud.buyOpen; this.hud.toggleBuy(open, this.hudState()); if (open) document.exitPointerLock(); else this.input.lock(); } else this.hud.centerMsg('You are not in a buy zone or buy time has expired'); break;
      case 'scoreboard': this.scoreboardHeld = true; this.hud.toggleScoreboard(true, this.hudState()); break;
      case 'scoreboard:up': this.scoreboardHeld = false; this.hud.toggleScoreboard(false); break;
      case 'chat': case 'teamchat': document.exitPointerLock(); this.hud.openChat(a === 'teamchat'); setTimeout(() => this.renderPause(), 0); this.hud.chatInput.addEventListener('blur', () => setTimeout(() => this.input.lock(), 50), { once: true }); break;
      case 'inspect': this.renderer.viewmodel.inspect(); audio.play('equip', { volume: 0.4 }); break;
      case 'radio': this.radioOpen = !this.radioOpen; this.hud.renderRadio(this.radioOpen); break;
      case 'voice': if (settings.voiceMode === 'ptt') voice.setTalking(true); break;
      case 'voice:up': if (settings.voiceMode === 'ptt') voice.setTalking(false); break;
    }
  }

  // ------------------------------------------------------------------ network
  private onMessage(m: ServerMsg) {
    switch (m.t) {
      case 'welcome':
        this.me = m.you; this.config = m.config; this.map = getMap(m.config.mapId); this.world = mapWorld(m.config.mapId).world;
        for (const r of m.roster) this.roster.set(r.id, r);
        this.renderer.loadMap(this.map); this.hud.setMap(this.map);
        this.renderer.viewmodel.knifeStyle = this.roster.get(this.me)?.cos?.knife ?? 'classic';
        this.renderer.viewmodel.setTeam(this.roster.get(this.me)?.team === Team.CT);
        this.renderer.viewmodel.setSkinResolver((id) => { const cos = this.roster.get(this.me)?.cos; const skin = id === 'knife' ? cos?.knifeSkin : cos?.skins?.[id]; return skin ? cosmeticMaterial(skin) : undefined; });
        audio.startAmbient(this.map.theme.ambientSound);
        if (this.config.mode === 'practice') { this.hud.renderPractice((a, arg) => this.transport.send({ t: 'practice', action: a, arg })); this.hud.practice.classList.remove('hidden'); this.transport.send({ t: 'practice', action: 'botBehavior', arg: 'static' }); }
        this.hud.showBanner(this.map.name.toUpperCase(), modeLabel(this.config.mode), 'neutral', 3500);
        this.startVoice();
        break;
      case 'roster': this.roster.clear(); for (const r of m.roster) this.roster.set(r.id, r); this.startVoice(); break;
      case 'snap': this.onSnapshot(m); break;
      case 'result': this.result = m.result; break;
      case 'error': this.hud.centerMsg(m.msg, 4000); break;
      case 'kicked': this.hud.centerMsg('Kicked: ' + m.reason, 6000); setTimeout(() => this.exit(), 3000); break;
    }
  }

  /** Voice with human teammates (remote matches only). */
  private startVoice() {
    if (this.transport.kind !== 'remote') return;
    const myTeam = this.roster.get(this.me)?.team;
    const mates = [...this.roster.values()].filter((r) => !r.bot && r.accountId && r.team === myTeam && r.id !== this.me);
    voice.start(mates.map((r) => r.accountId!), Object.fromEntries(mates.map((r) => [r.accountId!, r.name])));
  }

  private onSnapshot(s: Snapshot) {
    const now = performance.now() / 1000;
    const sample = s.time - now;
    if (this.timeOffset === null || Math.abs(sample - this.timeOffset) > 0.25) this.timeOffset = sample; else this.timeOffset += (sample - this.timeOffset) * 0.05;
    const frame: InterpFrame = { time: s.time, players: new Map(s.players.map((p) => [p.id, p])) };
    this.frames.push(frame); if (this.frames.length > 40) this.frames.shift();
    for (const p of s.players) { if (p.a) this.deadSet.delete(p.id); else this.deadSet.add(p.id); }
    const prevPhase = this.latest?.round.phase;
    this.latest = s;
    for (const e of s.events) this.onEvent(e, s);
    if (prevPhase === 'freeze' && s.round.phase === 'live' && this.hud.buyOpen && !this.config.buyAnywhere) { /* keep open until buy time ends */ }
    if (this.hud.buyOpen && s.self && !s.self.canBuy) { this.hud.toggleBuy(false); this.input.lock(); }
    // reconcile prediction
    const self = s.self;
    const meSnap = s.players.find((p) => p.id === this.me);
    const wasAlive = this.alive;
    this.alive = !!meSnap?.a;
    if (self && this.alive) {
      const before = this.predicted.pos;
      const mv = self.mv;
      const p = newMoveState({ x: mv.p[0], y: mv.p[1], z: mv.p[2] });
      p.vel = { x: mv.v[0], y: mv.v[1], z: mv.v[2] }; p.onGround = !!mv.g; p.duck = mv.d; p.ducking = mv.d > 0.5; p.jumpHeld = !!mv.j; p.stepAccum = mv.s;
      this.pending = this.pending.filter((c) => c.seq > self.seq);
      this.predShots = this.predShots.filter((q) => q > self.seq);
      for (const c of this.pending) this.predictStep(p, c, true);
      if (wasAlive) {
        const err = new THREE.Vector3(before.x - p.pos.x, before.y - p.pos.y, before.z - p.pos.z);
        if (err.length() < 2) this.smoothErr.add(err); else this.smoothErr.set(0, 0, 0);
      } else { this.smoothErr.set(0, 0, 0); this.input.yaw = meSnap!.y; this.input.pitch = 0; this.deathCam = null; this.recoil = { p: 0, y: 0, i: 0, last: -10 }; }
      this.predicted = p;
      // soft recoil correction when idle
      if (performance.now() / 1000 - this.recoil.last > 0.3) { this.recoil.p += (self.recoil[0] - this.recoil.p) * 0.3; this.recoil.y += (self.recoil[1] - this.recoil.y) * 0.3; }
      // weapon change / reload presentation
      const wid = this.activeWeaponId();
      if (wid !== this.lastWeapon) { this.renderer.viewmodel.equip(wid); this.lastWeapon = wid; audio.play('equip', { volume: 0.5 }); this.localNext = 0; }
      if (self.reload > 0 && this.lastReload === 0) {
        const def = WEAPONS[wid];
        if (def) { this.renderer.viewmodel.reload(def.shellReload ? 0.6 : def.reloadTime); audio.play('mag_out', { volume: 0.6 }); setTimeout(() => audio.play(def.shellReload ? 'mag_in' : 'mag_in', { volume: 0.6 }), def.shellReload ? 300 : def.reloadTime * 600); if (def.category === 'sniper') setTimeout(() => audio.play('bolt', { volume: 0.5 }), def.reloadTime * 900); }
      }
      this.lastReload = self.reload;
    }
    if (!this.alive) this.pending = [];
  }

  private activeWeaponId(): string {
    const self = this.latest?.self; if (!self) return 'knife';
    if (self.slot === 'primary' && self.primary) return self.primary[0];
    if (self.slot === 'secondary' && self.secondary) return self.secondary[0];
    if (self.slot === 'grenade') return self.nades[self.nadeSel] ?? 'knife';
    if (self.slot === 'bomb') return 'charge';
    return 'knife';
  }

  private playerName(id: number) { return this.roster.get(id)?.name ?? (id < 0 ? 'Decoy' : '?'); }
  private playerTeam(id: number) { return this.roster.get(id)?.team ?? Team.None; }

  private onEvent(e: GameEvent, s: Snapshot) {
    const fx = this.renderer.effects;
    const V = (a: [number, number, number]) => new THREE.Vector3(a[0], a[1], a[2]);
    switch (e.e) {
      case 'shot': {
        const mine = e.p === this.me;
        const origin = V(e.o);
        let muzzle = origin.clone();
        if (!mine) {
          const m = this.models.get(e.p);
          if (m) { const w = m.weaponSlot.children[0]; if (w) { const mz = new THREE.Vector3(); (w.userData.muzzle as THREE.Object3D | undefined)?.getWorldPosition(mz); if (mz.lengthSq()) muzzle = mz; } }
          const def = WEAPONS[e.w];
          if (def && (e.p > 0 || e.p < 0)) audio.gunshot(e.w, origin);
          if (e.hits.length) { const dir = V(e.hits[0] as any).sub(origin).normalize(); fx.muzzleFlash(muzzle, dir, e.s); }
          if (m) (m as any).fireT = 1;
        }
        for (const h of e.hits) {
          const end = new THREE.Vector3(h[0], h[1], h[2]);
          const from = mine ? this.renderer.viewmodel.muzzleWorld.lengthSq() ? this.firstPersonMuzzle() : origin : muzzle;
          if (Math.random() < (mine ? 0.35 : 0.6)) fx.tracer(from, end);
          if (h[5] === -1) fx.impact(end, new THREE.Vector3(0, 1, 0), 0, true);
          else if (h[3] || h[4] || h[5]) fx.impact(end, new THREE.Vector3(h[3], h[4], h[5]), 0xb8ab94);
        }
        break;
      }
      case 'kill': {
        this.deadSet.add(e.v);
        this.hud.killfeed({ killer: e.k === e.v ? '' : this.playerName(e.k), kTeam: this.playerTeam(e.k), victim: this.playerName(e.v), vTeam: this.playerTeam(e.v), assist: e.a >= 0 ? this.playerName(e.a) : undefined, weapon: e.w, hs: e.hs, wb: e.wb, smoke: e.smoke, fa: e.fa, mine: e.k === this.me || e.v === this.me, noscope: e.noscope });
        if (e.k === this.me && e.v !== this.me) { audio.play(e.hs ? 'headshot' : 'hit_body', { volume: 0.9 }); this.hud.hitmarker(true, e.hs); }
        if (e.v === this.me) {
          const km = s.players.find((p) => p.id === e.k);
          const pos = this.predicted.pos;
          this.deathCam = { pos: new THREE.Vector3(pos.x, pos.y + 0.4, pos.z), look: km ? new THREE.Vector3(km.p[0], km.p[1] + 1.5, km.p[2]) : new THREE.Vector3(pos.x, pos.y, pos.z - 5) };
          this.hud.centerMsg(e.k !== e.v ? `Killed by ${this.playerName(e.k)} (${weaponLabel(e.w)})${e.hs ? ' — headshot' : ''}` : 'You died', 3000);
          this.hud.toggleBuy(false);
        }
        break;
      }
      case 'hurt':
        if (e.v === this.me) {
          const dx = e.from[0] - this.predicted.pos.x, dz = e.from[2] - this.predicted.pos.z;
          const ang = Math.atan2(-dx, -dz) - this.input.yaw;
          this.hud.damageFrom(-ang, e.dmg); audio.play('hit_body', { volume: 0.5 });
        }
        if (e.a === this.me && e.v !== this.me) { this.hud.hitmarker(false, e.hg === 1); audio.play(e.hg === 1 ? 'headshot' : 'hit_body', { volume: e.hg === 1 ? 0.35 : 0.3, rate: 1.4 }); }
        break;
      case 'step': if (e.p !== this.me) audio.play(e.land ? 'land' : 'step_' + e.mat, { pos: { x: e.pos[0], y: e.pos[1], z: e.pos[2] }, volume: 1.4, refDistance: 2.5, maxDistance: 35 }); break;
      case 'reload': if (e.p !== this.me) { const m = s.players.find((p) => p.id === e.p); if (m) audio.play('mag_out', { pos: { x: m.p[0], y: m.p[1] + 1, z: m.p[2] }, volume: 0.6, refDistance: 1.5, maxDistance: 15 }); } break;
      case 'throw': if (e.p === this.me) { this.renderer.viewmodel.pinPulled(false); } audio.play('pin', { volume: e.p === this.me ? 0.5 : 0.3 }); break;
      case 'bounce': audio.play('bounce', { pos: { x: e.pos[0], y: e.pos[1], z: e.pos[2] }, volume: 0.6, refDistance: 2 }); break;
      case 'detonate': {
        const p = V(e.pos);
        if (e.g === 'he') { fx.explosion(p); audio.play('explosion', { pos: e.pos as any, volume: 2, refDistance: 8, maxDistance: 250 }); }
        if (e.g === 'flash') { fx.flashPop(p); audio.play('flashbang', { pos: { x: p.x, y: p.y, z: p.z }, volume: 1.6, refDistance: 6 }); }
        if (e.g === 'smoke') audio.play('smoke', { pos: { x: p.x, y: p.y, z: p.z }, volume: 1.2, refDistance: 4 });
        if (e.g === 'molotov' || e.g === 'incendiary') { audio.play('glass', { pos: { x: p.x, y: p.y, z: p.z }, volume: 1.2 }); audio.play('fire', { pos: { x: p.x, y: p.y, z: p.z }, volume: 0.9 }); }
        if (e.g === 'decoy') fx.explosion(p);
        break;
      }
      case 'flashed': if (e.v === this.me) audio.play('flashbang', { volume: 0.3, rate: 2 }); break;
      case 'bomb': {
        const tname = this.playerName(e.p);
        if (e.what === 'planted') { this.hud.showBanner('CHARGE PLANTED', `Bombsite ${e.site}`, 'warn', 3000); audio.play('plant_beep', { volume: 1 }); this.nextBeep = 0; }
        if (e.what === 'defused') this.hud.showBanner('CHARGE DEFUSED', tname, 'ct');
        if (e.what === 'exploded' && e.pos) { const p = V(e.pos); for (let i = 0; i < 3; i++) setTimeout(() => this.renderer.effects.explosion(p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, Math.random() * 3, (Math.random() - 0.5) * 6))), i * 120); audio.play('explosion', { volume: 2.5, rate: 0.6 }); }
        if (e.what === 'plant_start' && e.p !== this.me) audio.play('plant_beep', { volume: 0.4 });
        if (e.what === 'defuse_start') audio.play('defuse', { volume: 0.8 });
        if (e.what === 'pickup' && e.p === this.me) this.hud.centerMsg('You picked up the charge');
        break;
      }
      case 'round_start':
        audio.play('round_start', { volume: 0.7 }); this.renderer.effects.clear();
        if (this.config.mode !== 'deathmatch' && this.config.mode !== 'practice') this.hud.showBanner(`ROUND ${e.num}`, this.latest?.self?.canBuy ? `Press ${'B'} to open the buy menu` : '', 'neutral', 2500);
        this.lastWeapon = ''; break;
      case 'round_end': {
        if (e.reason !== 'dm_time') this.roundHistory.push({ winner: e.winner, reason: e.reason });
        const myTeam = this.playerTeam(this.me);
        const win = e.winner === myTeam;
        const reason: Record<string, string> = { elimination_t: 'All insurgents eliminated', elimination_ct: 'Task force eliminated', bomb_exploded: 'Target destroyed', bomb_defused: 'The charge has been defused', time: 'Time ran out — target saved', dm_time: 'Deathmatch complete' };
        const mvp = e.mvp >= 0 ? ` · MVP: ${this.playerName(e.mvp)}` : '';
        this.hud.showBanner(e.reason === 'dm_time' ? 'MATCH OVER' : `${TEAM_NAMES[e.winner].toUpperCase()} WIN`, (reason[e.reason] ?? '') + mvp, e.winner === Team.T ? 't' : 'ct', 5000);
        audio.play(win ? 'round_win' : 'round_lose', { volume: 0.7, bus: 'music' });
        break;
      }
      case 'halftime': this.hud.showBanner('HALFTIME', 'Teams are switching sides', 'neutral', 5000); this.roundHistory.push({ winner: Team.None, reason: 'half' }); break;
      case 'match_end': {
        const myTeam = this.playerTeam(this.me);
        const res = e.winner === Team.None ? 'DRAW' : (e.winner === myTeam ? 'VICTORY' : 'DEFEAT');
        setTimeout(() => this.hud.showBanner(this.config.mode === 'deathmatch' ? 'MATCH COMPLETE' : res, 'Returning to results…', res === 'VICTORY' ? 'ct' : 't', 6000), 1500);
        setTimeout(() => this.exit(), 8500);
        break;
      }
      case 'chat': this.hud.chat(this.playerName(e.p), this.playerTeam(e.p), e.msg, e.team); break;
      case 'radio': this.hud.chat(this.playerName(e.p), this.playerTeam(e.p), e.msg, true, true); audio.play('radio', { volume: 0.4 }); break;
      case 'msg': if (e.to === undefined || e.to === this.me) this.hud.centerMsg(e.text); break;
      case 'money': if (e.p === this.me) { this.hud.moneyPopup(e.amount, e.reason); if (e.amount > 0) audio.play('money', { volume: 0.25 }); } break;
      case 'melee': if (e.p !== this.me) { const m = s.players.find((p) => p.id === e.p); if (m) audio.play(e.hit ? 'knife_hit' : 'knife', { pos: { x: m.p[0], y: m.p[1] + 1, z: m.p[2] } }); } else if (e.hit) audio.play('knife_hit'); break;
      case 'pickup': if (e.p === this.me) audio.play('equip', { volume: 0.6 }); break;
    }
  }

  private firstPersonMuzzle(): THREE.Vector3 {
    // convert viewmodel muzzle (separate scene) into world space roughly in front of the camera
    const cam = this.renderer.camera; const dir = new THREE.Vector3(); cam.getWorldDirection(dir);
    const right = new THREE.Vector3().crossVectors(dir, cam.up).normalize();
    return cam.position.clone().addScaledVector(dir, 0.6).addScaledVector(right, 0.12).add(new THREE.Vector3(0, -0.1, 0));
  }

  // ------------------------------------------------------------------ prediction
  private locked(): boolean {
    const r = this.latest?.round; const self = this.latest?.self;
    return !!r && (r.phase === 'freeze' && this.config.mode !== 'practice' || r.phase === 'ended' || r.phase === 'halftime') || !!self && (self.plant > 0 || self.defuse > 0);
  }
  private predictStep(m: MoveState, cmd: UserCmd, replay = false) {
    const c = { ...cmd };
    if (this.locked()) c.buttons &= ~(BTN.FORWARD | BTN.BACK | BTN.LEFT | BTN.RIGHT | BTN.JUMP);
    const wid = this.activeWeaponId(); const def = WEAPONS[wid] ?? WEAPONS.knife;
    const scoped = (this.latest?.self?.scope ?? 0) > 0;
    if (this.world.dynamic.length) this.world.setTime(this.serverNow());
    stepMovement(this.world, m, c, scoped && def.scopedSpeed ? def.scopedSpeed : def.speed, TICK_DT);
    if (!replay && m.footstep) audio.play(m.landImpact > 6 ? 'land' : this.footMat(m), { volume: 0.35 });
  }
  private footMat(m: MoveState) {
    const hit = this.world.raycast({ x: m.pos.x, y: m.pos.y + 0.1, z: m.pos.z }, { x: 0, y: -1, z: 0 }, 0.5);
    const step: Record<string, string> = { sand: 'step_sand', dirt: 'step_sand', metal: 'step_metal', metal_rust: 'step_metal', metal_grate: 'step_metal', hazard: 'step_metal', scaffold: 'step_metal', wood: 'step_wood', crate: 'step_wood', grass: 'step_grass', tile_floor: 'step_tile', tile_roof: 'step_tile' };
    return step[hit?.brush.mat ?? ''] ?? 'step_stone';
  }

  private tick() {
    const uiBlock = this.hud.buyOpen || this.hud.chatOpen || !this.input.locked;
    let buttons = uiBlock ? 0 : this.input.buttons();
    if (this.input.wheel) { this.slotReq = this.input.wheel > 0 ? 6 : 6; this.input.wheel = 0; }
    const renderTime = this.renderTime();
    const cmd: UserCmd = { seq: ++this.seq, buttons, yaw: this.input.yaw, pitch: this.input.pitch, slot: this.slotReq, sub: this.subReq, interpTick: renderTime / TICK_DT };
    this.slotReq = 0; this.subReq = undefined;
    this.outbox.push(cmd);
    if (this.alive) { this.pending.push(cmd); this.predictStep(this.predicted, cmd); this.predictWeapon(cmd); }
    if (this.outbox.length) { this.transport.send({ t: 'cmds', cmds: this.outbox }); this.outbox = []; }
  }

  private predictWeapon(cmd: UserCmd) {
    const self = this.latest?.self; if (!self) return;
    const now = performance.now() / 1000;
    const wid = this.activeWeaponId(); const def = WEAPONS[wid];
    const attack = (cmd.buttons & BTN.ATTACK) !== 0; const edge = attack && !this.prevAttack; this.prevAttack = attack;
    const vm = this.renderer.viewmodel;
    // local recoil recovery
    if (def && now - this.recoil.last > def.fireInterval * 1.6) { const k = Math.min(1, TICK_DT * def.recoil.recovery); this.recoil.p -= this.recoil.p * k; this.recoil.y -= this.recoil.y * k; this.recoil.i = Math.max(0, this.recoil.i - TICK_DT * 14); }
    if (self.slot === 'grenade') { if ((cmd.buttons & (BTN.ATTACK | BTN.ATTACK2)) && self.equip <= 0) vm.pinPulled(true); return; }
    if (self.slot === 'melee') { if ((attack || cmd.buttons & BTN.ATTACK2) && now >= this.localNext) { const heavy = !attack; vm.slash(heavy); audio.play('knife', { volume: 0.6 }); this.localNext = now + (heavy ? 1 : 0.4); } return; }
    if (!def || self.slot === 'bomb') return;
    const w = self.slot === 'primary' ? self.primary : self.secondary; if (!w) return;
    const clip = w[1] - this.predShots.length;
    const want = attack && (def.auto && !self.burst ? true : edge);
    if (!want || now < this.localNext || self.reload > 0 || self.equip > 0.02) return;
    if (clip <= 0) { if (edge) audio.play('dry'); return; }
    this.localNext = now + (self.burst && def.burst ? def.fireInterval + def.burst.interval * def.burst.count + 0.15 : def.fireInterval);
    const shots = self.burst && def.burst ? def.burst.count : 1;
    for (let i = 0; i < shots; i++) setTimeout(() => this.localShotFx(def.id), i * (def.burst?.interval ?? 0) * 1000);
    this.predShots.push(cmd.seq);
  }
  private localShotFx(wid: string) {
    const def = WEAPONS[wid]; if (!def) return;
    const vm = this.renderer.viewmodel; vm.fire();
    audio.gunshot(wid, undefined, true);
    const cam = this.renderer.camera; const dir = new THREE.Vector3(); cam.getWorldDirection(dir);
    this.renderer.effects.muzzleFlash(this.firstPersonMuzzle(), dir, !!def.silenced);
    const right = new THREE.Vector3().crossVectors(dir, cam.up).normalize();
    if (def.category !== 'shotgun' || Math.random() < 0.5) this.renderer.effects.casing(this.firstPersonMuzzle().addScaledVector(dir, -0.4), right);
    const pat = def.recoil.pattern; const k = pat[Math.min(pat.length - 1, Math.floor(this.recoil.i))] ?? [0, 0];
    this.recoil.p += k[0]; this.recoil.y += k[1]; this.recoil.i += 1; this.recoil.last = performance.now() / 1000;
    if (def.category === 'sniper' && !def.auto) setTimeout(() => audio.play('bolt', { volume: 0.4 }), 350);
  }

  /** Best estimate of the current authoritative simulation time. */
  private serverNow(): number { return performance.now() / 1000 + (this.timeOffset ?? 0) + this.transport.stats.rtt / 2000; }
  private renderTime(): number { return performance.now() / 1000 + (this.timeOffset ?? 0) - 0.1; }

  private interpolated(): Map<number, PlayerSnap> {
    const t = this.renderTime(); const f = this.frames;
    const out = new Map<number, PlayerSnap>();
    if (!f.length) return out;
    let a = f[0], b = f[f.length - 1];
    for (let i = f.length - 1; i > 0; i--) if (f[i - 1].time <= t) { a = f[i - 1]; b = f[i]; break; }
    const k = b.time > a.time ? Math.max(0, Math.min(1.2, (t - a.time) / (b.time - a.time))) : 1;
    for (const [id, pb] of b.players) {
      const pa = a.players.get(id);
      if (!pa || pa.a !== pb.a) { out.set(id, pb); continue; }
      out.set(id, { ...pb, p: [pa.p[0] + (pb.p[0] - pa.p[0]) * k, pa.p[1] + (pb.p[1] - pa.p[1]) * k, pa.p[2] + (pb.p[2] - pa.p[2]) * k], y: pa.y + wrapAngle(pb.y - pa.y) * k, pi: pa.pi + (pb.pi - pa.pi) * k, d: pa.d + (pb.d - pa.d) * k });
    }
    return out;
  }

  // ------------------------------------------------------------------ frame
  private frame = (nowMs: number) => {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (nowMs - this.lastFrame) / 1000); this.lastFrame = nowMs;
    if (!this.latest || !this.map) { this.renderer.flythrough(dt); this.renderer.render(false); return; }
    if (settings.fpsLimit > 0 && dt < 1 / settings.fpsLimit - 0.002) return;
    this.acc += dt;
    let n = 0; while (this.acc >= TICK_DT && n++ < 8) { this.tick(); this.acc -= TICK_DT; }
    const s = this.latest; const self = s.self;
    const interp = this.interpolated();
    this.smoothErr.multiplyScalar(Math.max(0, 1 - dt * 12));
    // ---- camera
    const cam = this.renderer.camera;
    const wid = this.activeWeaponId(); const def = WEAPONS[wid];
    let specName = '';
    let camYaw = this.input.yaw;
    const showVm = this.alive;
    if (this.alive) {
      const p = this.predicted.pos;
      cam.position.set(p.x + this.smoothErr.x, p.y + eyeHeight(this.predicted) + this.smoothErr.y, p.z + this.smoothErr.z);
      const vf = def?.recoil.viewFactor ?? 0.5;
      cam.rotation.set(this.input.pitch + this.recoil.p * vf * DEG, this.input.yaw + this.recoil.y * vf * DEG, 0, 'YXZ');
    } else if (self && self.spec >= 0 && interp.get(self.spec)) {
      const sp = interp.get(self.spec)!; specName = this.playerName(sp.id);
      cam.position.set(sp.p[0], sp.p[1] + (1.63 - sp.d * 0.46), sp.p[2]); cam.rotation.set(sp.pi, sp.y, 0, 'YXZ'); camYaw = sp.y;
    } else if (this.deathCam) {
      const d = this.deathCam; cam.position.lerp(d.pos.clone().add(new THREE.Vector3(0, 2.2, 0)), Math.min(1, dt * 2)); cam.lookAt(d.look);
      camYaw = cam.rotation.y;
    }
    const scopeLvl = self?.scope ?? 0;
    const baseV = hfovToV(settings.fov, 4 / 3);
    const scopeFov = def?.scope && scopeLvl > 0 ? hfovToV(def.scope.fovs[scopeLvl - 1], 4 / 3) : baseV;
    cam.fov += (scopeFov - cam.fov) * Math.min(1, dt * 20); cam.updateProjectionMatrix();
    this.input.sensitivityScale = scopeLvl > 0 ? (scopeFov / baseV) * settings.zoomSensitivity : 1;
    // ---- viewmodel
    const vm = this.renderer.viewmodel;
    vm.visible = showVm;
    const speed = Math.hypot(this.predicted.vel.x, this.predicted.vel.z);
    vm.update(dt, { yaw: this.input.yaw, pitch: this.input.pitch, speed, onGround: this.predicted.onGround, scoped: scopeLvl > 0 && !!def?.scope, crouch: this.predicted.duck, aspect: cam.aspect, fov: cam.fov });
    // ---- other players
    this.syncPlayers(interp, dt, self?.spec ?? -1);
    this.syncWorldObjects(s, dt);
    this.renderer.updateElevators(this.serverNow());
    this.renderer.effects.syncSmokes(s.smokes, s.time);
    this.renderer.effects.syncFires(s.fires);
    this.renderer.effects.update(dt, s.time, cam);
    // ---- audio listener
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
    audio.setListener(cam.position, fwd);
    // bomb beeps
    const b = s.round.bomb;
    if (b.s === 'planted' && b.p) {
      const now = performance.now() / 1000;
      if (now >= this.nextBeep) { audio.play('beep', { pos: { x: b.p[0], y: b.p[1] + 0.2, z: b.p[2] }, volume: 1.2, refDistance: 6, maxDistance: 120 }); const left = Math.max(0, b.explodeIn); this.nextBeep = now + (left > 20 ? 1 : left > 10 ? 0.6 : left > 5 ? 0.35 : left > 2 ? 0.18 : 0.09); }
    }
    // ---- HUD
    this.hudT += dt;
    if (this.hudT > 1 / 30) {
      this.hudT = 0;
      const st = this.hudState(); st.camYaw = camYaw; st.spectating = specName;
      if (self && def && this.alive) { const w = self.slot === 'primary' ? self.primary : self.slot === 'secondary' ? self.secondary : undefined; if (w) st.predClip = Math.max(0, w[1] - this.predShots.length); }
      this.hud.update(st);
      if (voice.active) {
        for (const r of this.roster.values()) { if (!r.accountId || r.bot) continue; const m = this.models.get(r.id); const d = m ? m.root.position.distanceTo(cam.position) : 0; voice.setVolume(r.accountId, settings.proximityVoice ? Math.max(0.15, 1 - d / 45) : 1); }
        this.hud.voiceIndicator(voice.speaking(), voice.talking);
      }
    }
    this.updateTrajectory();
    this.renderer.render(showVm);
  };

  private hudState(): HudState {
    const s = this.latest!; const meSnap = s.players.find((p) => p.id === this.me);
    const team = this.roster.get(this.me)?.team ?? Team.CT;
    const def = WEAPONS[this.activeWeaponId()];
    const speed = Math.hypot(this.predicted.vel.x, this.predicted.vel.z);
    const spread = def && def.category !== 'knife' ? (Math.min(1, speed / def.speed) * (def.spread.move * 0.6) + (this.predicted.onGround ? 0 : 3) + Math.min(3, this.recoil.i * 0.25)) : 0;
    const loc = this.map.callouts.find((c) => { const p = this.predicted.pos; return p.x >= c.rect.min.x && p.x <= c.rect.max.x && p.z >= c.rect.min.z && p.z <= c.rect.max.z && p.y >= c.rect.min.y - 1 && p.y <= c.rect.max.y; })?.name ?? '';
    return {
      snap: s, me: { team, alive: !!meSnap?.a }, meId: this.me, roster: [...this.roster.values()], mode: this.config.mode, mapName: this.map.name,
      fps: this.renderer.fps, rtt: this.transport.stats.rtt, loss: this.transport.stats.loss, kbps: this.transport.stats.inKbps, local: this.transport.kind === 'local',
      spread, scoped: !!def?.scope, camPos: this.alive ? this.predicted.pos : this.renderer.camera.position, camYaw: this.input.yaw, location: loc, spectating: '', deadSet: this.deadSet,
      roundHistory: this.roundHistory, hideCross: def?.category === 'sniper',
    };
  }

  private syncPlayers(interp: Map<number, PlayerSnap>, dt: number, specId: number) {
    const seen = new Set<number>();
    for (const [id, ps] of interp) {
      if (id === this.me && this.alive) continue;
      seen.add(id);
      let m = this.models.get(id);
      if (!m || m.team !== ps.tm) {
        if (m) this.renderer.dynamic.remove(m.root);
        m = buildPlayer(ps.tm, this.roster.get(id)?.cos?.agent); this.models.set(id, m); this.renderer.dynamic.add(m.root);
        const friendly = ps.tm === this.roster.get(this.me)?.team && this.config.mode !== 'deathmatch';
        if (friendly) { m.nameTag = nameSprite(this.playerName(id)); m.nameTag.position.y = 2.15; m.root.add(m.nameTag); }
      }
      m.root.visible = id !== specId;
      m.root.position.set(ps.p[0], ps.p[1], ps.p[2]); m.root.rotation.y = ps.y;
      if (m.weaponId !== ps.w) {
        m.weaponSlot.clear();
        const cos = this.roster.get(id)?.cos; const skinId = ps.w === 'knife' ? cos?.knifeSkin : cos?.skins?.[ps.w];
        const wm = buildWeapon(ps.w, skinId ? cosmeticMaterial(skinId) : undefined, cos?.knife ?? 'classic');
        wm.root.userData.muzzle = wm.muzzle; m.weaponSlot.add(wm.root); m.weaponId = ps.w;
      }
      const fireT = ((m as any).fireT ?? 0); (m as any).fireT = Math.max(0, fireT - dt * 10);
      posePlayer(m, dt, ps.vx, ps.vz, ps.y, ps.d, ps.pi, !!ps.a, fireT);
      if (m.nameTag) m.nameTag.visible = !!ps.a;
    }
    for (const [id, m] of this.models) if (!seen.has(id)) { this.renderer.dynamic.remove(m.root); this.models.delete(id); }
  }

  private syncWorldObjects(s: Snapshot, dt: number) {
    const live = new Set<number>();
    for (const [id, type, x, y, z] of s.nades) {
      live.add(id); let m = this.nadeMeshes.get(id);
      if (!m) { m = buildWeapon(type).root; this.nadeMeshes.set(id, m); this.renderer.dynamic.add(m); m.position.set(x, y, z); }
      m.position.lerp(new THREE.Vector3(x, y, z), Math.min(1, dt * 20)); m.rotation.x += dt * 8;
    }
    for (const [id, m] of this.nadeMeshes) if (!live.has(id)) { this.renderer.dynamic.remove(m); this.nadeMeshes.delete(id); }
    const liveI = new Set<number>();
    for (const [id, w, x, y, z] of s.items) {
      liveI.add(id); let m = this.itemMeshes.get(id);
      if (!m) { m = buildWeapon(w).root; m.rotation.set(0, Math.random() * 6, Math.PI / 2); m.scale.setScalar(1); this.itemMeshes.set(id, m); this.renderer.dynamic.add(m); }
      m.position.set(x, y + 0.02, z);
    }
    for (const [id, m] of this.itemMeshes) if (!liveI.has(id)) { this.renderer.dynamic.remove(m); this.itemMeshes.delete(id); }
    const b = s.round.bomb;
    if (b.s === 'planted' && b.p) {
      if (!this.bombMesh) { this.bombMesh = buildWeapon('charge').root; const led = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2020 })); led.position.set(-0.06, 0.06, 0); led.name = 'led'; this.bombMesh.add(led); this.renderer.dynamic.add(this.bombMesh); }
      this.bombMesh.position.set(b.p[0], b.p[1] + 0.04, b.p[2]);
      const led = this.bombMesh.getObjectByName('led'); if (led) led.visible = Math.floor(performance.now() / 250) % 2 === 0;
    } else if (this.bombMesh) { this.renderer.dynamic.remove(this.bombMesh); this.bombMesh = null; }
  }

  /** Practice-mode grenade trajectory preview using the same physics as the server. */
  private updateTrajectory() {
    const self = this.latest?.self;
    const show = this.config.mode === 'practice' && this.alive && self?.slot === 'grenade';
    if (!show) { if (this.trajLine) { this.renderer.dynamic.remove(this.trajLine); this.trajLine = null; } return; }
    const strength = this.input.mouse.left && this.input.mouse.right ? 0.6 : this.input.mouse.right ? 0.3 : 1;
    let pitch = this.input.pitch; pitch = pitch + 10 * DEG * (1 - Math.abs(pitch) / (Math.PI / 2));
    const dir = viewDir(this.input.yaw, pitch); const sp = 17.1 * (0.3 + 0.7 * strength);
    const eye = { x: this.predicted.pos.x, y: this.predicted.pos.y + eyeHeight(this.predicted), z: this.predicted.pos.z };
    const start = { x: eye.x + dir.x * 0.3, y: eye.y - 0.05 + dir.y * 0.3, z: eye.z + dir.z * 0.3 };
    const v = this.predicted.vel;
    const pts = simulateGrenadePath({ world: this.world } as any, start, { x: dir.x * sp + v.x * 1.1, y: dir.y * sp + v.y * 0.5, z: dir.z * sp + v.z * 1.1 }, 3);
    const geo = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
    if (!this.trajLine) { this.trajLine = new THREE.Line(geo, new THREE.LineDashedMaterial({ color: 0x7dffb0, dashSize: 0.3, gapSize: 0.15 })); this.renderer.dynamic.add(this.trajLine); }
    else { this.trajLine.geometry.dispose(); this.trajLine.geometry = geo; }
    this.trajLine.computeLineDistances();
  }

  exit() {
    if (!this.running) return;
    this.running = false; this.ended = true;
    removeEventListener('keydown', this.onKeyDown);
    document.exitPointerLock();
    this.input.enabled = false;
    this.transport.close();
    voice.stop();
    audio.stopAmbient();
    for (const m of this.models.values()) this.renderer.dynamic.remove(m.root);
    this.renderer.dynamic.clear(); this.renderer.effects.clear();
    this.hud.destroy(); this.pauseEl.remove();
    this.opts.onExit(this.result ?? (this.latest ? { partial: true, roster: [...this.roster.values()], me: this.me, config: this.config, rounds: this.roundHistory } : null));
  }
}

function hfovToV(h: number, aspect: number) { return 2 * Math.atan(Math.tan((h * DEG) / 2) / aspect) / DEG; }
function nameSprite(name: string): THREE.Sprite {
  const c = document.createElement('canvas'); c.width = 256; c.height = 48; const g = c.getContext('2d')!;
  g.font = '600 26px Inter, Arial'; g.textAlign = 'center'; g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillText(name, 129, 33); g.fillStyle = '#8fd3ff'; g.fillText(name, 128, 32);
  const t = new THREE.CanvasTexture(c); const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true })); s.scale.set(1.2, 0.225, 1); s.renderOrder = 10; return s;
}
export const modeLabel = (m: string) => ({ competitive: 'Competitive 5v5', wingman: 'Competitive 3v3', casual: 'Casual', deathmatch: 'Deathmatch', practice: 'Practice', custom: 'Custom Match' } as Record<string, string>)[m] ?? m;
void GRENADES; void GRENADE_ORDER; void PF;
