import { BOMB, BTN, EYE_HEIGHT, Team, TICK_DT } from '../constants';
import { DEG, Vec3, clamp, hashString, vdist, viewDir, wrapAngle, yawPitchTo } from '../math';
import { UserCmd, eyePos } from '../movement';
import { GRENADES, GrenadeType, WEAPONS } from '../weapons';
import type { MatchSim } from '../sim/match';
import type { SimPlayer } from '../sim/types';
import { inaccuracy, simulateGrenadePath } from '../sim/combat';
import { BotProfile, MIN_REACTION, PROFILES } from './difficulty';
import { Action, BTNode, Condition, Selector, Sequence, Status } from './bt';
import { HoldSpot, MapStrategy, SiteId, TeamBrain, mapStrategy, teamBrain } from './strategy';

export interface BotController {
  think(dt: number): UserCmd;
  onSpawn(): void; onRoundStart(): void; onLive(): void; onRoundEnd(winner: Team): void;
  onDeath(): void; onKill(killer: number, victim: number): void; onFlashed(dur: number): void;
  onGrenadeThrown?(player: number, type: GrenadeType): void;
}

interface Target { id: number; acquireAt: number; lastSeen: number; pos: Vec3; head: boolean }
interface ThrowPlan { type: GrenadeType; yaw: number; pitch: number; strength: number; holdUntil: number; started: boolean; expires: number }

/**
 * Bot brain: perception (vision cone + LOS + smoke + flash, hearing), a behavior tree for decisions,
 * team-level coordination through TeamBrain, and a human-like aim model (reaction time, turn rate,
 * decaying error, recoil compensation). Bots only use information a player could legitimately have.
 */
export class Bot implements BotController {
  prof: BotProfile; seq = 0;
  aimYaw = 0; aimPitch = 0; errYaw = 0; errPitch = 0;
  target: Target | null = null;
  path: Vec3[] | null = null; pathIdx = 0; goal: Vec3 | null = null; repathAt = 0; stuckSince = 0; lastPos: Vec3 = { x: 0, y: 0, z: 0 }; lastProgress = 0;
  buttons = 0; slotReq = 0; subReq: number | undefined;
  lookAt: Vec3 | null = null; alertUntil = 0;
  hold: HoldSpot | null = null; bought = false; nextPerceive = 0; lastHear = 0;
  strafeDir = 1; nextStrafe = 0; burstShots = 0; burstPauseUntil = 0; crouchSpray = false; attackToggle = false;
  throwPlan: ThrowPlan | null = null; nextUtilityCheck = 0; usedUtilThisRound = 0;
  seed: number; private tree: BTNode<Bot>; private strat?: MapStrategy;
  stage: 'setup' | 'staging' | 'execute' | 'post' = 'setup';

  constructor(public sim: MatchSim, public p: SimPlayer) {
    this.prof = PROFILES[p.botDifficulty ?? sim.cfg.botDifficulty];
    this.seed = hashString(p.name) ^ p.id;
    this.tree = this.buildTree();
  }

  get level(): number { return this.p.botDifficulty ?? this.sim.cfg.botDifficulty; }
  get brain(): TeamBrain { return teamBrain(this.sim, this.p.team); }
  get strategy(): MapStrategy { return (this.strat ??= mapStrategy(this.sim.map, this.sim.world, this.sim.nav)); }
  private rand() { return this.sim.rng(); }

  // ------------------------------------------------------------------ lifecycle hooks
  onSpawn() { this.aimYaw = this.p.yaw; this.aimPitch = 0; this.target = null; this.path = null; this.goal = null; this.hold = null; this.throwPlan = null; this.bought = false; this.stage = 'setup'; this.usedUtilThisRound = 0; }
  onRoundStart() {
    const b = this.brain;
    if (b.round !== this.sim.roundNum) b.reset(this.sim, this.strategy, this.prof.coordination);
    this.onSpawn();
  }
  onLive() { }
  onRoundEnd() { this.throwPlan = null; }
  onDeath() { this.target = null; }
  onKill(killer: number, victim: number) {
    if (this.target?.id === victim) this.target = null;
    const v = this.sim.players.get(victim);
    // teammates reporting where they died gives team intel ("trade" information)
    if (v && v.team === this.p.team && v.lastAttacker >= 0) {
      const a = this.sim.players.get(v.lastAttacker);
      if (a && this.rand() < this.prof.coordination) this.brain.report(a.id, a.move.pos, this.sim.time, false);
    }
  }
  onFlashed(_dur: number) { this.burstShots = 0; }

  // ------------------------------------------------------------------ main
  think(dt: number): UserCmd {
    const p = this.p, sim = this.sim;
    this.buttons = 0; this.slotReq = 0; this.subReq = undefined; this.lookAt = null;
    if (!this.bought && sim.canBuy(p) && sim.cfg.mode !== 'practice') { this.doBuy(); this.bought = true; }
    const beh = sim.cfg.botBehavior;
    if (sim.cfg.mode === 'practice' && beh !== 'normal') return this.practiceBehavior(beh);
    if (sim.time >= this.nextPerceive) { this.perceive(); this.nextPerceive = sim.time + 0.05 + (5 - (p.botDifficulty ?? sim.cfg.botDifficulty)) * 0.015; }
    this.tree.tick(this);
    this.updateAim(dt);
    this.checkStuck();
    return { seq: ++this.seq, buttons: this.buttons, yaw: this.aimYaw, pitch: this.aimPitch, slot: this.slotReq, sub: this.subReq, interpTick: sim.tick };
  }

  private practiceBehavior(beh: 'static' | 'strafe'): UserCmd {
    const human = [...this.sim.players.values()].find((o) => !o.isBot && o.alive);
    if (human) { const a = yawPitchTo(eyePos(this.p.move), eyePos(human.move)); this.aimYaw = a.yaw; this.aimPitch = a.pitch; }
    if (beh === 'strafe') { if (this.sim.time > this.nextStrafe) { this.strafeDir *= -1; this.nextStrafe = this.sim.time + 0.6 + this.rand() * 0.9; } this.buttons |= this.strafeDir > 0 ? BTN.LEFT : BTN.RIGHT; }
    return { seq: ++this.seq, buttons: this.buttons, yaw: this.aimYaw, pitch: this.aimPitch, slot: 0 };
  }

  // ------------------------------------------------------------------ perception
  private perceive() {
    const p = this.p, sim = this.sim, t = sim.time;
    const blind = t < p.flashStart + p.flashDur - 0.5;
    const eye = eyePos(p.move);
    const fwd = viewDir(this.aimYaw, this.aimPitch);
    let best: { o: SimPlayer; d: number } | null = null;
    if (!blind) for (const o of sim.players.values()) {
      if (!o.alive || !sim.isEnemy(p, o)) continue;
      const d = vdist(p.move.pos, o.move.pos);
      if (d > this.prof.visionRange) continue;
      const head = { x: o.move.pos.x, y: o.move.pos.y + (o.move.duck > 0.5 ? 1.2 : 1.66), z: o.move.pos.z };
      const chest = { x: o.move.pos.x, y: o.move.pos.y + 1.1, z: o.move.pos.z };
      const to = { x: (chest.x - eye.x) / d, y: (chest.y - eye.y) / d, z: (chest.z - eye.z) / d };
      const ang = Math.acos(clamp(fwd.x * to.x + fwd.y * to.y + fwd.z * to.z, -1, 1)) / DEG;
      const tracking = this.target?.id === o.id;
      // a target already being tracked can be followed a little past the cone edge (the bot is turning
      // toward it), but never behind the bot: no awareness a player wouldn't have
      if (ang > this.prof.fov / 2 + (tracking ? 25 : 0) && d > 2.5) continue;
      const vis = (sim.world.lineOfSight(eye, head) || sim.world.lineOfSight(eye, chest)) && !sim.smokeBlocked(eye, chest);
      if (!vis) continue;
      this.brain.report(o.id, o.move.pos, t, true);
      if (!best || d < best.d) best = { o, d };
    }
    if (best) {
      const o = best.o;
      if (!this.target || this.target.id !== o.id && (t - this.target.lastSeen > 0.3 || best.d < vdist(p.move.pos, this.target.pos) * 0.6)) {
        const expected = this.lookAt && vdist(this.lookAt, o.move.pos) < 6;
        const ang = this.angleTo(eyePos(o.move));
        const react = Math.max(MIN_REACTION, this.prof.reaction * (expected ? 0.8 : 1) * (0.85 + this.rand() * 0.5) * (1 + Math.min(1, ang / 90) * 0.6));
        this.target = { id: o.id, acquireAt: t + react, lastSeen: t, pos: { ...o.move.pos }, head: this.rand() < this.prof.headshot };
        const err = this.prof.aimError * (0.6 + this.rand() * 0.8) * (1 + Math.min(1.5, Math.hypot(o.move.vel.x, o.move.vel.z) / 4));
        const a = this.rand() * Math.PI * 2; this.errYaw = Math.cos(a) * err * DEG; this.errPitch = Math.sin(a) * err * 0.6 * DEG;
        this.crouchSpray = this.prof.counterStrafe && this.rand() < 0.3 && best.d > 12;
        this.radioSpot(o);
      } else if (this.target.id === o.id) {
        // the enemy reappeared after breaking line of sight: a human needs a moment to re-acquire
        const gap = t - this.target.lastSeen;
        if (gap > 0.35) {
          this.target.acquireAt = Math.max(this.target.acquireAt, t + Math.max(MIN_REACTION * 0.75, this.prof.reaction * 0.55 * (0.85 + this.rand() * 0.4)));
          const err = this.prof.aimError * 0.6 * (0.6 + this.rand() * 0.8);
          const a = this.rand() * Math.PI * 2; this.errYaw += Math.cos(a) * err * DEG; this.errPitch += Math.sin(a) * err * 0.6 * DEG;
        }
        this.target.lastSeen = t; this.target.pos = { ...o.move.pos };
      }
    }
    if (this.target && (t - this.target.lastSeen > 1.4 || !sim.players.get(this.target.id)?.alive)) this.target = null;
    // hands aren't perfectly steady: a little aim wander that never fully settles
    if (this.target) { const j = this.prof.aimError * 0.07 * DEG; this.errYaw += (this.rand() - 0.5) * j; this.errPitch += (this.rand() - 0.5) * j * 0.6; }

    // hearing
    for (const s of sim.sounds) {
      if (s.time <= this.lastHear || s.player === p.id) continue;
      const src = sim.players.get(s.player);
      if (src && !sim.isEnemy(p, src)) continue;
      if (s.player === -1 && s.team === p.team) continue;
      const d = vdist(s.pos, p.move.pos);
      if (d > s.radius * Math.min(1, this.prof.hearing)) continue;
      if (src) this.brain.report(src.id, s.pos, s.time, false);
      if (!this.target) { this.alertUntil = t + 2.5; this.heardPos = { ...s.pos }; }
    }
    this.lastHear = t;
  }
  heardPos: Vec3 | null = null;

  private radioSpot(o: SimPlayer) {
    const b = this.brain, t = this.sim.time;
    if (t - b.lastRadio < 4 || this.rand() > this.prof.coordination) return;
    b.lastRadio = t;
    const where = this.calloutAt(o.move.pos);
    this.sim.emit({ e: 'radio', p: this.p.id, msg: where ? `Enemy spotted at ${where}` : 'Enemy spotted' });
    // CT rotation logic: enough contact at a site triggers a rotate call
    if (this.p.team === Team.CT) {
      for (const sid of ['A', 'B'] as SiteId[]) {
        const s = this.strategy.sites[sid];
        const near = b.freshIntel(t, 6).filter((i) => vdist(i.pos, s.center) < 22).length;
        if (near >= 2 && b.rotateTo !== sid) { b.rotateTo = sid; b.rotateAt = t; this.sim.emit({ e: 'radio', p: this.p.id, msg: `Multiple enemies ${sid} — rotate ${sid}!` }); }
      }
    }
  }
  calloutAt(pos: Vec3): string | null {
    for (const c of this.sim.map.callouts) if (pos.x >= c.rect.min.x && pos.x <= c.rect.max.x && pos.z >= c.rect.min.z && pos.z <= c.rect.max.z && pos.y >= c.rect.min.y && pos.y <= c.rect.max.y) return c.name;
    return null;
  }
  private angleTo(pt: Vec3): number {
    const a = yawPitchTo(eyePos(this.p.move), pt);
    return Math.hypot(wrapAngle(a.yaw - this.aimYaw), a.pitch - this.aimPitch) / DEG;
  }

  // ------------------------------------------------------------------ behavior tree
  private buildTree(): BTNode<Bot> {
    return Selector<Bot>('root',
      Sequence('escape', Condition('inDanger', (b) => b.dangerEscape()), Action('flee', (b) => b.flee())),
      Sequence('throw', Condition('hasPlan', (b) => !!b.throwPlan), Action('executeThrow', (b) => b.executeThrow())),
      Sequence('combat', Condition('hasTarget', (b) => !!b.target), Action('engage', (b) => b.engage())),
      Sequence('blind', Condition('isBlind', (b) => b.sim.time < b.p.flashStart + b.p.flashDur - 0.6), Action('blindRetreat', (b) => b.blindRetreat())),
      Sequence('defuse', Condition('shouldDefuse', (b) => b.p.team === Team.CT && b.sim.bomb.state === 'planted' && !b.sim.isFFA), Action('defuse', (b) => b.defuse())),
      Sequence('plant', Condition('carrying', (b) => b.p.hasBomb && b.sim.phase === 'live'), Action('plant', (b) => b.plant())),
      Sequence('getBomb', Condition('bombDropped', (b) => b.p.team === Team.T && b.sim.bomb.state === 'dropped' && b.closestToBomb()), Action('fetchBomb', (b) => b.moveTo(b.sim.bomb.pos))),
      Sequence('utility', Condition('mayUseUtility', (b) => b.considerUtility()), Action('noop', () => 'running')),
      Sequence('investigate', Condition('alerted', (b) => b.sim.time < b.alertUntil && !!b.heardPos), Action('checkNoise', (b) => b.investigate())),
      Action('strategy', (b) => b.strategyAction()),
    );
  }

  // ---- combat
  engage(): Status {
    const p = this.p, sim = this.sim, t = sim.time, tg = this.target!;
    const o = sim.players.get(tg.id);
    if (!o || !o.alive) { this.target = null; return 'failure'; }
    const visibleNow = t - tg.lastSeen < 0.12;
    const aimH = tg.head ? (o.move.duck > 0.5 ? 1.25 : 1.68) : 1.15;
    // humans track a moving target slightly behind where it is now
    const lag = visibleNow ? Math.min(0.12, this.prof.reaction * 0.25) : 0;
    const aimPt = visibleNow ? { x: o.move.pos.x - o.move.vel.x * lag, y: o.move.pos.y + aimH, z: o.move.pos.z - o.move.vel.z * lag } : { x: tg.pos.x, y: tg.pos.y + aimH, z: tg.pos.z };
    this.lookAt = aimPt;
    const d = vdist(p.move.pos, o.move.pos);
    // abort objectives under fire
    // weapon choice
    if (p.slot === 'grenade' || p.slot === 'bomb') this.slotReq = p.primary ? 1 : 2;
    const w = sim.activeWeapon(p);
    if (w && w.clip === 0) { if (w.reserve > 0 && d > 10) this.buttons |= BTN.RELOAD; else if (p.slot === 'primary' && p.secondary?.clip) this.slotReq = 2; else if (!w.reserve) this.slotReq = p.secondary?.clip ? 2 : 3; }
    else if (p.slot === 'melee' && (p.primary?.clip || p.secondary?.clip) && d > 2) this.slotReq = p.primary?.clip ? 1 : 2;
    else if (p.slot === 'secondary' && p.primary && p.primary.clip > 0 && t > p.equipEnd + 0.4) this.slotReq = 1;
    const def = sim.activeDef(p);
    if (def.category === 'knife') { this.moveToward(o.move.pos); }
    if (!visibleNow) {
      // pre-aim last known position, approach carefully if aggressive
      if (t - tg.lastSeen > 0.5 && this.prof.coordination > 0.5 && p.health > 50) this.moveTo(tg.pos, true);
      return 'running';
    }
    // scope with snipers
    if (def.scope && p.scope === 0 && d > 7 && t > p.equipEnd && !(p.prevButtons & BTN.ATTACK2)) this.buttons |= BTN.ATTACK2;
    // can we shoot?
    const trueAng = this.angleTo(aimPt);
    const targetAng = Math.atan(0.32 / Math.max(d, 0.5)) / DEG;
    const ready = t >= tg.acquireAt && t >= p.equipEnd && w?.clip !== 0;
    const speed = Math.hypot(p.move.vel.x, p.move.vel.z);
    const acc = inaccuracy(p, def);
    const longRange = d > 22 && def.category !== 'smg';
    const needStill = def.category === 'sniper' || longRange || (this.prof.counterStrafe && d > 8);
    if (ready && trueAng < targetAng * this.prof.fireTolerance + 0.4 && t >= this.burstPauseUntil) {
      if (needStill && speed > def.speed * 0.36 && def.category !== 'knife') { this.counterStrafe(); }
      else if (!(def.category === 'sniper' && def.scope && p.scope === 0 && d > 7) && acc < Math.max(6, targetAng * 6) * (def.category === 'shotgun' ? 3 : 1)) {
        this.fire(def.auto);
        this.burstShots++;
        const maxBurst = d > 28 ? 2 : d > 16 ? 4 + this.level : 30;
        if (this.burstShots >= maxBurst && def.auto) { this.burstShots = 0; this.burstPauseUntil = t + 0.25 + 0.05 * (6 - this.level); }
      }
      if (this.crouchSpray && def.category !== 'sniper') this.buttons |= BTN.CROUCH;
    } else {
      this.burstShots = Math.max(0, this.burstShots - 1);
      if (this.prof.strafe && def.category !== 'sniper' && def.category !== 'knife') this.strafe();
    }
    if (def.category === 'shotgun' && d > 9 || def.category === 'smg' && d > 20) this.moveToward(o.move.pos);
    return 'running';
  }

  private fire(auto: boolean) {
    if (this.teammateInLine()) return; // never shoot through a teammate
    if (auto) this.buttons |= BTN.ATTACK;
    else { this.attackToggle = !this.attackToggle; if (this.attackToggle) this.buttons |= BTN.ATTACK; }
  }
  /** True when a living teammate stands in (or right next to) the current line of fire. */
  teammateInLine(range = 60): boolean {
    const p = this.p, eye = eyePos(p.move), dir = viewDir(this.aimYaw, this.aimPitch);
    const tg = this.target ? this.sim.players.get(this.target.id) : undefined;
    // rifles and snipers penetrate: a teammate just behind the enemy counts too
    const limit = tg ? Math.min(range, vdist(p.move.pos, tg.move.pos) + (this.sim.activeDef(p).category === 'sniper' ? 12 : 3)) : range;
    for (const o of this.sim.players.values()) {
      if (o === p || !o.alive || this.sim.isEnemy(p, o)) continue;
      for (const h of [0.5, 1.1, 1.6]) {
        const c = { x: o.move.pos.x - eye.x, y: o.move.pos.y + h - eye.y, z: o.move.pos.z - eye.z };
        const along = c.x * dir.x + c.y * dir.y + c.z * dir.z;
        if (along < 0 || along > limit) continue;
        const off = Math.hypot(c.x - dir.x * along, c.y - dir.y * along, c.z - dir.z * along);
        if (off < 0.55 + along * 0.012) return true;
      }
    }
    return false;
  }

  private counterStrafe() {
    const v = this.p.move.vel; const sy = Math.sin(this.aimYaw), cy = Math.cos(this.aimYaw);
    const f = v.x * -sy + v.z * -cy, s = v.x * cy + v.z * -sy;
    if (f > 1) this.buttons |= BTN.BACK; else if (f < -1) this.buttons |= BTN.FORWARD;
    if (s > 1) this.buttons |= BTN.LEFT; else if (s < -1) this.buttons |= BTN.RIGHT;
  }
  private strafe() {
    if (this.sim.time > this.nextStrafe) { this.strafeDir *= -1; this.nextStrafe = this.sim.time + 0.25 + this.rand() * 0.45; }
    this.buttons |= this.strafeDir > 0 ? BTN.RIGHT : BTN.LEFT;
  }

  // ---- self-preservation: get out of fire and out of the bomb's blast before it goes off
  private fleeFrom: Vec3 | null = null; private fleeTo: Vec3 | null = null;
  dangerEscape(): boolean {
    const p = this.p, sim = this.sim;
    this.fleeFrom = null; this.fleeTo = null;
    if (sim.phase !== 'live' && sim.phase !== 'planted') return false;
    // standing in a burning molotov/incendiary
    for (const f of sim.fires) {
      if (Math.hypot(p.move.pos.x - f.pos.x, p.move.pos.z - f.pos.z) < f.radius + 0.6 && Math.abs(p.move.pos.y - f.pos.y) < 1.5) {
        const dx = p.move.pos.x - f.pos.x, dz = p.move.pos.z - f.pos.z, l = Math.hypot(dx, dz) || 1;
        const r = f.radius + 2.5;
        this.fleeFrom = f.pos; this.fleeTo = { x: f.pos.x + dx / l * r, y: p.move.pos.y, z: f.pos.z + dz / l * r };
        return true;
      }
    }
    const bomb = sim.bomb;
    if (bomb.state !== 'planted') return false;
    const d = vdist(p.move.pos, bomb.pos), timeLeft = bomb.explodeAt - sim.time;
    if (d > BOMB_SAFE_RADIUS) return false;
    if (p.team === Team.CT && !sim.isFFA) {
      if (p.defuseStart > 0) return false; // committed: the defuse logic decides
      const need = p.kit ? BOMB.defuseTimeKit : BOMB.defuseTime;
      const mate = bomb.defuser !== -1 && bomb.defuser !== p.id ? sim.players.get(bomb.defuser) : undefined;
      const mateFinishes = mate && mate.defuseStart > 0 && mate.defuseStart + (mate.kit ? BOMB.defuseTimeKit : BOMB.defuseTime) < bomb.explodeAt - 0.1;
      if (mateFinishes) return false;
      if (timeLeft > need + d / 5 + 0.3) return false; // can still make it to the bomb and defuse
    }
    // run for it once the remaining time is close to what it takes to get clear
    if (timeLeft > (BOMB_SAFE_RADIUS - d) / 3.5 + 3.5) return false;
    this.fleeFrom = bomb.pos;
    if (this.bombRefuge?.round !== sim.roundNum) this.bombRefuge = { round: sim.roundNum, pos: this.pickRefuge(bomb.pos) };
    this.fleeTo = this.bombRefuge.pos;
    return true;
  }

  private bombRefuge: { round: number; pos: Vec3 } | null = null;
  /** Nearest reachable spot outside the blast whose route doesn't run back past the bomb. */
  private pickRefuge(bomb: Vec3): Vec3 {
    const sim = this.sim, here = this.p.move.pos, d0 = vdist(here, bomb);
    const cands = [...sim.map.dmSpawns, ...sim.map.spawns.T, ...sim.map.spawns.CT].filter((c) => vdist(c, bomb) > BOMB_SAFE_RADIUS + 2);
    cands.sort((a, b) => vdist(a, here) - vdist(b, here));
    let best: { pos: Vec3; len: number } | null = null;
    for (const c of cands.slice(0, 24)) {
      const path = sim.nav.findPath(here, c);
      if (!path) continue;
      let len = 0, closest = Infinity;
      for (let i = 1; i < path.length; i++) { len += vdist(path[i - 1], path[i]); closest = Math.min(closest, vdist(path[i], bomb)); }
      if (closest < Math.min(d0, 6) - 1.5) len += 200; // route doubles back through the blast centre
      if (!best || len < best.len) best = { pos: c, len };
    }
    return best?.pos ?? (this.p.team === Team.T ? this.strategy.tSpawn : this.strategy.ctSpawn);
  }

  flee(): Status {
    const p = this.p;
    const away = this.fleeTo!;
    this.moveTo(away);
    const moveBtns = this.buttons & (BTN.FORWARD | BTN.BACK | BTN.LEFT | BTN.RIGHT);
    if (this.target) {
      // keep shooting at a visible enemy while backing out, but keep running
      this.engage();
      this.buttons = (this.buttons & ~(BTN.FORWARD | BTN.BACK | BTN.LEFT | BTN.RIGHT | BTN.WALK | BTN.CROUCH)) | moveBtns;
    }
    return 'running';
  }

  blindRetreat(): Status {
    // back away from where we were looking and spray at the last known threat if close
    this.buttons |= BTN.BACK;
    const thr = this.brain.freshIntel(this.sim.time, 2)[0];
    if (thr && vdist(thr.pos, this.p.move.pos) < 12) { this.lookAt = { ...thr.pos, y: thr.pos.y + 1.2 }; if (this.rand() < 0.5) this.fire(true); }
    return 'running';
  }

  investigate(): Status {
    const hp = this.heardPos!;
    this.lookAt = { x: hp.x, y: hp.y + EYE_HEIGHT, z: hp.z };
    // aggressive bots push sounds; defenders hold their position and just look
    if (this.p.team === Team.T && this.stage !== 'post' || this.sim.isFFA) this.moveTo(hp, this.prof.walkWhenClose);
    return 'running';
  }

  // ---- objectives
  closestToBomb(): boolean {
    let best: SimPlayer | null = null, bd = Infinity;
    for (const o of this.sim.players.values()) if (o.alive && o.team === Team.T) { const d = vdist(o.move.pos, this.sim.bomb.pos); if (d < bd) { bd = d; best = o; } }
    return best === this.p;
  }

  plant(): Status {
    const sim = this.sim, b = this.brain, site = this.strategy.sites[b.site];
    const inSite = sim.siteAt(this.p.move.pos) === b.site;
    if (!inSite || (!b.execute && this.prof.coordination > 0.4 && sim.time < b.executeAt && this.stage !== 'execute')) return this.strategyAction();
    const spot = site.plantSpots[(this.seed >>> 3) % site.plantSpots.length];
    if (vdist(this.p.move.pos, spot) > 1.2 && sim.siteAt(spot) && this.p.plantStart === 0) { this.moveTo(spot); return 'running'; }
    if (this.p.slot !== 'bomb') { this.slotReq = 5; return 'running'; }
    this.buttons |= BTN.ATTACK;
    if (this.p.plantStart === 0) this.radio(`Planting the charge at ${b.site}`);
    const t = this.brain.freshIntel(sim.time, 3)[0]; if (t) this.lookAt = { ...t.pos, y: t.pos.y + 1.4 };
    return 'running';
  }

  defuse(): Status {
    const sim = this.sim, bomb = sim.bomb;
    const d = vdist(eyePos(this.p.move), bomb.pos);
    const timeLeft = bomb.explodeAt - sim.time;
    const need = this.p.kit ? 5 : 10;
    // a defuser already working? cover them
    const other = bomb.defuser !== -1 && bomb.defuser !== this.p.id;
    if (timeLeft < need - 0.2 && this.p.defuseStart === 0) { const s = this.strategy.ctSpawn; this.moveTo(s); return 'running'; } // save, too late
    // coordinated retake: regroup with teammates before pushing onto the site when time allows
    if (!other && this.p.defuseStart === 0 && this.prof.coordination > 0.5 && timeLeft > need + 14 && d > 16) {
      const mates = [...sim.players.values()].filter((o) => o !== this.p && o.alive && o.team === Team.CT);
      const near = mates.filter((o) => vdist(o.move.pos, this.p.move.pos) < 14).length;
      if (mates.length && near < Math.min(2, mates.length)) {
        const path = this.path && this.goal && vdist(this.goal, bomb.pos) < 2 ? this.path : sim.nav.findPath(this.p.move.pos, bomb.pos, this.seed, 0.1);
        if (path) {
          let acc = 0, stage = path[path.length - 1];
          for (let i = path.length - 1; i > 0; i--) { acc += vdist(path[i], path[i - 1]); if (acc > 18) { stage = path[i - 1]; break; } }
          if (this.moveTo(stage, false, 1.5) === 'success') { this.lookAt = { ...bomb.pos, y: bomb.pos.y + 1.2 }; }
          return 'running';
        }
      }
    }
    if (other) { const h = this.strategy.sites[bomb.site as SiteId]?.postPlant[0]; this.lookAt = h ? h.pos : null; this.moveTo(bomb.pos); if (d < 6) this.goal = null; return 'running'; }
    if (d > 1.7) { this.moveTo(bomb.pos); return 'running'; }
    this.lookAt = { ...bomb.pos };
    this.buttons |= BTN.USE | (this.p.kit ? 0 : 0);
    if (this.p.defuseStart === 0) this.radio(this.p.kit ? 'Defusing with kit, cover me!' : 'Defusing, cover me!');
    return 'running';
  }

  private radio(msg: string) {
    if (this.rand() < this.prof.coordination) { const b = this.brain; if (this.sim.time - b.lastRadio > 1.5) { b.lastRadio = this.sim.time; this.sim.emit({ e: 'radio', p: this.p.id, msg }); } }
  }

  // ---- strategy (no immediate threat)
  strategyAction(): Status {
    const sim = this.sim, p = this.p, b = this.brain, t = sim.time;
    if (sim.phase === 'freeze') { this.lookAround(); return 'running'; }
    const aw = sim.activeWeapon(p);
    if (aw && aw.clip < WEAPONS[aw.def].mag * 0.45 && aw.reserve > 0 && p.reloadEnd === 0 && t - p.lastShot > 1.5) this.buttons |= BTN.RELOAD;
    if (sim.isFFA || !sim.cfg.objectives) return this.roam();
    if (p.slot !== 'primary' && p.primary && p.slot !== 'grenade') this.slotReq = 1;
    const strat = this.strategy;
    if (p.team === Team.T) {
      if (sim.bomb.state === 'planted') {
        this.stage = 'post';
        const site = strat.sites[sim.bomb.site as SiteId];
        const spots = site?.postPlant.length ? site.postPlant : [{ pos: sim.bomb.pos, look: sim.bomb.pos, entry: -1 }];
        const spot = spots[(this.seed >>> 2) % spots.length];
        if (this.moveTo(spot.pos, false, 1.0) === 'success') { this.lookAt = { ...spot.look, y: spot.look.y + 1 }; this.holdIdle(); }
        return 'running';
      }
      const site = strat.sites[b.site];
      const route = site.routes[b.routeOf.get(p.id) ?? 0] ?? site.routes[0];
      const timeLeft = sim.phaseEnd - t;
      b.execute ||= t >= b.executeAt || timeLeft < 50 || b.freshIntel(t, 3).some((i) => vdist(i.pos, site.center) < 18 && i.seen);
      if (this.stage === 'setup' || this.stage === 'staging') {
        if (!b.execute && this.prof.coordination > 0.25) {
          this.stage = 'staging';
          if (this.moveTo(route.staging, false, 1.5) === 'success') { this.lookAt = { ...route.entry, y: route.entry.y + 1.5 }; this.holdIdle(); }
          return 'running';
        }
        this.stage = 'execute';
        if (this.prof.coordination > 0.6 && b.lastRadio < t - 3) this.radio(`Execute ${b.site}! Go go go!`);
      }
      // execute: push through the entry onto the site, clearing hold spots
      const hold = site.holds[(this.seed >>> 4) % site.holds.length];
      if (vdist(p.move.pos, route.entry) > 4 && sim.siteAt(p.move.pos) !== b.site) { this.moveTo(route.entry); this.lookAt = { ...site.center, y: site.center.y + 1.5 }; }
      else { if (this.moveTo(hold.pos, false, 1) === 'success') { this.lookAt = { ...route.entry, y: route.entry.y + 1.5 }; this.holdIdle(); } }
      return 'running';
    }
    // ---------------- CT
    if (sim.bomb.state === 'planted') return 'failure';
    let siteId: SiteId = b.ctAssign.get(p.id) ?? 'A';
    if (b.rotateTo && b.rotateTo !== siteId && t - b.rotateAt > this.prof.rotateDelay * (0.7 + this.rand() * 0.6)) {
      if (!this.hold || this.hold === null || this.rand() < 0.02 + this.prof.coordination * 0.05) { b.ctAssign.set(p.id, b.rotateTo); siteId = b.rotateTo; this.hold = null; this.radio(`Rotating to ${siteId}`); }
    }
    const site = strat.sites[siteId];
    if (!this.hold || !site.holds.includes(this.hold)) {
      const taken = new Set([...sim.players.values()].filter((o) => o !== p && o.team === Team.CT).map((o) => (sim.bots.get(o.id) as Bot | undefined)?.hold));
      this.hold = site.holds.find((h) => !taken.has(h)) ?? site.holds[0];
    }
    if (this.moveTo(this.hold.pos, false, 0.8) === 'success') { this.lookAt = this.hold.look; this.holdIdle(); }
    return 'running';
  }

  private roam(): Status {
    if (!this.goal || vdist(this.p.move.pos, this.goal) < 2 || this.sim.time > this.repathAt + 12) {
      const pts = this.sim.map.dmSpawns;
      this.goal = { ...pts[Math.floor(this.rand() * pts.length)] }; this.path = null;
    }
    this.moveTo(this.goal);
    return 'running';
  }

  private holdIdle() {
    // small idle motions: occasionally re-check angle, crouch-peek for hard bots
    if (this.p.slot === 'melee' && (this.p.primary || this.p.secondary)) this.slotReq = this.p.primary ? 1 : 2;
  }
  private lookAround() {
    const t = this.sim.time + this.seed % 100;
    this.lookAt = { x: this.p.move.pos.x - Math.sin(this.aimYaw + Math.sin(t * 0.7) * 0.02) * 10, y: this.p.move.pos.y + 1.6, z: this.p.move.pos.z - Math.cos(this.aimYaw + Math.sin(t * 0.7) * 0.02) * 10 };
  }

  // ---- utility usage
  considerUtility(): boolean {
    const sim = this.sim, p = this.p, t = sim.time, b = this.brain;
    if (!p.grenades.length || t < this.nextUtilityCheck || sim.phase !== 'live' || this.prof.utility <= 0 || sim.isFFA) return false;
    this.nextUtilityCheck = t + 1 + this.rand();
    if (this.rand() > this.prof.utility || this.usedUtilThisRound >= 2 + Math.round(this.prof.utility * 2)) return false;
    const strat = this.strategy;
    let type: GrenadeType | null = null, target: Vec3 | null = null;
    const has = (g: GrenadeType) => p.grenades.includes(g);
    if (p.team === Team.T && !sim.isFFA) {
      const site = strat.sites[b.site];
      if (sim.bomb.state === 'planted' && sim.bomb.defuser !== -1 && (has('molotov') || has('he'))) { type = has('molotov') ? 'molotov' : 'he'; target = sim.bomb.pos; }
      else if (this.stage === 'staging' && b.execute || this.stage === 'execute' && vdist(p.move.pos, site.center) < 35 && sim.siteAt(p.move.pos) !== b.site) {
        const hold = site.holds[(this.seed >>> 1) % site.holds.length];
        if (has('smoke')) { type = 'smoke'; target = hold.pos; }
        else if (has('flash')) { type = 'flash'; target = { x: site.center.x, y: site.center.y + 3, z: site.center.z }; }
        else if (has('molotov')) { type = 'molotov'; target = hold.pos; }
        else if (has('he')) { const i = b.freshIntel(t, 4)[0]; if (i) { type = 'he'; target = i.pos; } }
      }
    } else if (p.team === Team.CT && this.hold) {
      const intel = b.freshIntel(t, 4).filter((i) => vdist(i.pos, this.hold!.look) < 10);
      if (intel.length) {
        const tgt = intel[0].pos;
        type = has('incendiary') ? 'incendiary' : has('he') ? 'he' : has('smoke') && intel.length >= 2 ? 'smoke' : has('flash') ? 'flash' : null;
        target = tgt;
      }
    }
    if (!type || !target) return false;
    if (!this.safeToThrow(type, target)) return false;
    const plan = this.solveThrow(type, target);
    if (!plan) return false;
    this.throwPlan = plan; this.usedUtilThisRound++;
    return true;
  }

  /** Damaging utility must land well away from the thrower and every teammate. */
  private safeToThrow(type: GrenadeType, at: Vec3): boolean {
    const r = type === 'he' ? 9.5 : type === 'molotov' || type === 'incendiary' ? 5 : 0;
    if (!r) return true;
    for (const o of this.sim.players.values()) {
      if (!o.alive || (o !== this.p && this.sim.isEnemy(this.p, o))) continue;
      if (vdist(o.move.pos, at) < r) return false;
    }
    return true;
  }

  /** Searches throw angles with the real grenade physics to land utility near a target. */
  private solveThrow(type: GrenadeType, target: Vec3): ThrowPlan | null {
    const p = this.p, eye = eyePos(p.move);
    const base = yawPitchTo(eye, target);
    let best: { pitch: number; strength: number; d: number; end?: Vec3 } | null = null;
    for (const strength of [1, 0.6]) for (let pd = -12; pd <= 60; pd += 6) {
      let pitch = pd * DEG; const tp = pitch + 10 * DEG * (1 - Math.abs(pitch) / (Math.PI / 2));
      const dir = viewDir(base.yaw, tp); const sp = 17.1 * (0.3 + 0.7 * strength);
      const start = { x: eye.x + dir.x * 0.3, y: eye.y - 0.05 + dir.y * 0.3, z: eye.z + dir.z * 0.3 };
      const path = simulateGrenadePath(this.sim, start, { x: dir.x * sp, y: dir.y * sp, z: dir.z * sp }, type === 'flash' || type === 'he' ? GRENADES[type].fuse : 3);
      const end = path[path.length - 1];
      const d = type === 'flash' ? Math.abs(vdist(end, target) - 0) : vdist(end, target);
      if (!best || d < best.d) best = { pitch, strength, d, end };
    }
    if (!best || best.d > (type === 'flash' ? 8 : 4)) return null;
    if (best.end && !this.safeToThrow(type, best.end)) return null;
    return { type, yaw: base.yaw, pitch: best.pitch, strength: best.strength, holdUntil: 0, started: false, expires: this.sim.time + 4 };
  }

  executeThrow(): Status {
    const pl = this.throwPlan!, p = this.p, t = this.sim.time;
    if (t > pl.expires || !p.grenades.includes(pl.type)) { this.throwPlan = null; return 'failure'; }
    const idx = p.grenades.indexOf(pl.type);
    if (p.slot !== 'grenade' || p.grenades[p.grenadeSel] !== pl.type) { this.slotReq = 4; this.subReq = idx; this.aimDirect(pl.yaw, pl.pitch); return 'running'; }
    this.aimDirect(pl.yaw, pl.pitch);
    const aimed = Math.abs(wrapAngle(this.aimYaw - pl.yaw)) < 0.01 && Math.abs(this.aimPitch - pl.pitch) < 0.01;
    if (t < p.equipEnd || !aimed) return 'running';
    if (!pl.started) { pl.started = true; pl.holdUntil = t + 0.15; }
    if (t < pl.holdUntil) { this.buttons |= pl.strength >= 1 ? BTN.ATTACK : BTN.ATTACK | BTN.ATTACK2; return 'running'; }
    // release -> throw happens in sim; done
    this.radio(pl.type === 'smoke' ? 'Smoke out!' : pl.type === 'flash' ? 'Flashbang out!' : pl.type === 'he' ? 'Frag out!' : 'Fire in the hole!');
    this.throwPlan = null;
    return 'success';
  }
  private aimTarget: { yaw: number; pitch: number } | null = null;
  private aimDirect(yaw: number, pitch: number) { this.aimTarget = { yaw, pitch }; }

  // ------------------------------------------------------------------ movement
  moveTo(goal: Vec3, walk = false, arrive = 0.7): Status {
    const sim = this.sim, p = this.p;
    if (Math.hypot(goal.x - p.move.pos.x, goal.z - p.move.pos.z) < arrive && Math.abs(goal.y - p.move.pos.y) < 1.5) { this.path = null; return 'success'; }
    if (!this.goal || vdist(this.goal, goal) > 1.5 || !this.path || sim.time > this.repathAt) {
      this.goal = { ...goal };
      this.path = sim.nav.findPath(p.move.pos, goal, this.seed, 0.25);
      this.pathIdx = 1; this.repathAt = sim.time + 4 + this.rand() * 2;
      if (!this.path) { this.moveToward(goal); return 'running'; }
    }
    const path = this.path;
    while (this.pathIdx < path.length - 1 && Math.hypot(path[this.pathIdx].x - p.move.pos.x, path[this.pathIdx].z - p.move.pos.z) < 0.6) this.pathIdx++;
    const wp = path[Math.min(this.pathIdx, path.length - 1)];
    this.moveToward(wp);
    // sneak when enemies may be close
    if (walk || (this.prof.walkWhenClose && this.brain.freshIntel(sim.time, 4).some((i) => vdist(i.pos, p.move.pos) < 14))) this.buttons |= BTN.WALK;
    if (!this.lookAt) { const ahead = path[Math.min(this.pathIdx + 1, path.length - 1)]; this.lookAt = { x: ahead.x, y: ahead.y + EYE_HEIGHT, z: ahead.z }; if (vdist(ahead, p.move.pos) < 1.5) this.lookAt = { x: wp.x, y: wp.y + EYE_HEIGHT, z: wp.z }; }
    return 'running';
  }

  moveToward(pt: Vec3) {
    const dx = pt.x - this.p.move.pos.x, dz = pt.z - this.p.move.pos.z; const l = Math.hypot(dx, dz);
    if (l < 0.05) return;
    const sy = Math.sin(this.aimYaw), cy = Math.cos(this.aimYaw);
    const f = (dx * -sy + dz * -cy) / l, s = (dx * cy + dz * -sy) / l;
    if (f > 0.38) this.buttons |= BTN.FORWARD; else if (f < -0.38) this.buttons |= BTN.BACK;
    if (s > 0.38) this.buttons |= BTN.RIGHT; else if (s < -0.38) this.buttons |= BTN.LEFT;
  }

  private checkStuck() {
    const p = this.p, t = this.sim.time;
    const moving = (this.buttons & (BTN.FORWARD | BTN.BACK | BTN.LEFT | BTN.RIGHT)) !== 0;
    if (!moving || vdist(p.move.pos, this.lastPos) > 0.5) { this.lastPos = { ...p.move.pos }; this.lastProgress = t; return; }
    if (t - this.lastProgress > 1.2) {
      this.buttons |= BTN.JUMP; this.path = null; this.repathAt = 0; this.seed = (this.seed * 1103515245 + 12345) >>> 0;
      if (t - this.lastProgress > 2.5) { this.buttons = (this.buttons & ~(BTN.FORWARD)) | BTN.BACK | (this.strafeDir > 0 ? BTN.LEFT : BTN.RIGHT); this.lastProgress = t; this.strafeDir *= -1; }
    }
  }

  // ------------------------------------------------------------------ aim
  private updateAim(dt: number) {
    const p = this.p, def = this.sim.activeDef(p);
    let wantYaw = this.aimYaw, wantPitch = this.aimPitch;
    if (this.aimTarget) { wantYaw = this.aimTarget.yaw; wantPitch = this.aimTarget.pitch; this.aimTarget = null; this.aimYaw = turn(this.aimYaw, wantYaw, this.prof.aimSpeed * 1.5 * DEG * dt); this.aimPitch = turnLin(this.aimPitch, wantPitch, this.prof.aimSpeed * DEG * dt); return; }
    if (this.lookAt) { const a = yawPitchTo(eyePos(p.move), this.lookAt); wantYaw = a.yaw; wantPitch = a.pitch; }
    if (this.target && this.lookAt) {
      // decaying aim error + recoil compensation
      const k = Math.exp(-this.prof.trackDecay * dt * 1.5);
      this.errYaw *= k; this.errPitch *= k;
      wantYaw += this.errYaw; wantPitch += this.errPitch;
      wantPitch -= p.recoilPitch * this.prof.sprayControl * DEG;
      wantYaw -= p.recoilYaw * this.prof.sprayControl * DEG;
    }
    const maxStep = this.prof.aimSpeed * DEG * dt * (this.target ? 1 : 0.6);
    // ease-out: slow down near the target like a human flick
    const dy = wrapAngle(wantYaw - this.aimYaw), dp = wantPitch - this.aimPitch;
    const dist = Math.hypot(dy, dp);
    // never faster than the profile's turn rate (no instant snaps), easing to ~30% speed for the final adjustment
    const step = Math.min(dist, maxStep * Math.max(0.3, Math.min(1, dist / (12 * DEG))));
    if (dist > 1e-5) { this.aimYaw = wrapAngle(this.aimYaw + dy / dist * step); this.aimPitch = clamp(this.aimPitch + dp / dist * step, -1.5, 1.5); }
    void def;
  }

  // ------------------------------------------------------------------ economy
  doBuy() {
    const sim = this.sim, p = this.p, b = this.brain;
    if (b.round !== sim.roundNum) b.reset(sim, this.strategy, this.prof.coordination);
    const T = p.team === Team.T;
    const buy = (id: string) => sim.buy(p.id, id) === null;
    const nades = () => {
      const order: GrenadeType[] = T ? ['smoke', 'flash', 'molotov', 'he', 'flash'] : ['smoke', 'flash', 'incendiary', 'he', 'flash'];
      for (const g of order) if (p.money >= 300 + (T ? 0 : 400)) buy(g);
    };
    if (!this.prof.buySmart) {
      const opts = ['mk5', 'umx45', 'breacher', 'gale', 'falcon', 'stinger10', 'pocket9', 'ranger', 'hammer50'];
      for (let i = 0; i < 4; i++) { const w = opts[Math.floor(this.rand() * opts.length)]; if ((WEAPONS[w].price ?? 0) <= p.money && buy(w)) break; }
      if (p.money >= 650) buy('kevlar');
      return;
    }
    switch (b.buy) {
      case 'pistol':
        if (this.rand() < 0.55) buy('kevlar');
        else { buy(T ? 'p25' : 'p25'); buy('flash'); }
        if (!T && p.money >= 400 && this.rand() < 0.3) buy('defuser');
        break;
      case 'eco':
        if (p.money > 2000 && this.rand() < 0.3) buy(this.rand() < 0.5 ? 'hammer50' : 'p25');
        break;
      case 'force':
        buy(p.money >= 3000 ? 'helmet' : 'kevlar');
        for (const w of T ? ['gale', 'stinger10', 'ranger', 'umx45'] : ['falcon', 'pocket9', 'ranger', 'umx45']) if (buy(w)) break;
        if (p.money > 300) buy('flash');
        break;
      case 'full':
        buy('helmet');
        if (b.awper === p.id) buy('longbow');
        if (!p.primary) for (const w of T ? ['av47', 'kestrel', 'gale'] : [this.rand() < 0.5 ? 'cr4' : 'cr4s', 'augur', 'falcon']) if (buy(w)) break;
        if (!T) buy('defuser');
        nades();
        break;
    }
    if (p.primary) p.slot = 'primary';
  }
}

/** Distance from the bomb at which the blast does no damage (gaussian falloff, damage below 1). */
const BOMB_SAFE_RADIUS = (BOMB.radius / 3) * Math.sqrt(2 * Math.log(BOMB.damage)) + 1;

function turn(cur: number, want: number, max: number) { const d = wrapAngle(want - cur); return wrapAngle(cur + clamp(d, -max, max)); }
function turnLin(cur: number, want: number, max: number) { return cur + clamp(want - cur, -max, max); }
export { TICK_DT };
