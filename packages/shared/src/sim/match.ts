import { BOMB, BTN, ECONOMY, TICK_DT, TICK_RATE, Team, otherTeam } from '../constants';
import { AABB, Vec3, aabbContains, clamp, mulberry32, vdist, wrapAngle, yawPitchTo } from '../math';
import { MoveState, UserCmd, eyePos, newMoveState, stepMovement, fallDamage } from '../movement';
import { World, MATERIAL_INFO } from '../world';
import { MapDef, getMap } from '../maps';
import { NavGraph } from '../ai/nav';
import { EQUIPMENT, GRENADES, GrenadeType, MAX_GRENADES, WEAPONS, itemPrice, teamAllowed } from '../weapons';
import { PF, PlayerSnap, RosterEntry, SelfSnap, Snapshot } from '../protocol';
import {
  BombState, BotDifficulty, Cosmetics, Fire, GameEvent, GroundItem, MatchConfig, Projectile, RoundEndReason, RoundPhase, RoundRecord, SimPlayer, Smoke, WeaponInst, newStats,
} from './types';
import { processWeapon, updateProjectiles, updateFires, applyDamage, killPlayer, smokeBlocks } from './combat';
import type { BotController } from '../ai/bot';

export interface SoundCue { pos: Vec3; time: number; kind: 'shot' | 'step' | 'nade' | 'bomb' | 'reload' | 'land'; player: number; team: Team; radius: number }

const HISTORY_TICKS = TICK_RATE; // 1s of lag-compensation history

/** World/navigation cache shared by all matches on the same map (immutable after build). */
const worldCache = new Map<string, { world: World; nav?: NavGraph }>();
/** Static world + nav are cached per map; maps with elevators get a private World per caller (moving brushes). */
export function mapWorld(mapId: string): { map: MapDef; world: World; nav: () => NavGraph } {
  const map = getMap(mapId);
  let e = worldCache.get(mapId);
  if (!e) worldCache.set(mapId, (e = { world: new World(map.brushes) }));
  const entry = e;
  let world = entry.world;
  if (map.elevators.length) { world = new World(map.brushes); world.addElevators(map.elevators); }
  return { map, world, nav: () => (entry.nav ??= new NavGraph(entry.world)) };
}

/**
 * Authoritative match simulation. Runs identically on the dedicated server and in the browser
 * (Web Worker) for offline play. All gameplay decisions — movement, hits, damage, economy,
 * round outcomes — are made here. Clients only send UserCmds and purchase requests.
 */
export class MatchSim {
  readonly map: MapDef; readonly world: World; private navGetter: () => NavGraph;
  players = new Map<number, SimPlayer>();
  bots = new Map<number, BotController>();
  tick = 0; time = 0;
  phase: RoundPhase = 'warmup'; phaseEnd = 0; roundStartTime = 0; liveStartTime = 0; roundNum = 0;
  score: Record<number, number> = { [Team.T]: 0, [Team.CT]: 0 };
  lossStreak: Record<number, number> = { [Team.T]: 0, [Team.CT]: 0 };
  bomb: BombState = { state: 'none', carrier: -1, pos: { x: 0, y: 0, z: 0 }, site: '', plantedAt: 0, explodeAt: 0, defuser: -1, defuseEnd: 0 };
  projectiles: Projectile[] = []; smokes: Smoke[] = []; fires: Fire[] = []; items: GroundItem[] = [];
  events: GameEvent[] = []; sounds: SoundCue[] = [];
  rounds: RoundRecord[] = [];
  rng: () => number; nextId = 1; private nextPlayerId = 1;
  matchOver = false; winner: Team = Team.None; pendingHalftime = false; startedAt = Date.now();
  roundBombPlanted = false; roundKills: { killer: number; victim: number; time: number }[] = [];
  /** Factory used to attach AI to bot (or disconnected) players. Installed by the host. */
  botFactory?: (sim: MatchSim, p: SimPlayer) => BotController;
  onMatchEnd?: (sim: MatchSim) => void;

  constructor(public cfg: MatchConfig) {
    const mw = mapWorld(cfg.mapId);
    this.map = mw.map; this.world = mw.world; this.navGetter = mw.nav;
    this.rng = mulberry32(cfg.seed);
  }
  get nav(): NavGraph { return this.navGetter(); }
  get isRoundMode() { return this.cfg.mode !== 'deathmatch' && this.cfg.mode !== 'practice'; }
  get isFFA() { return this.cfg.mode === 'deathmatch'; }

  emit(e: GameEvent) { this.events.push(e); }
  takeEvents(): GameEvent[] { const e = this.events; this.events = []; return e; }
  sound(c: Omit<SoundCue, 'time'>) { this.sounds.push({ ...c, time: this.time }); }

  // ------------------------------------------------------------------ players
  addPlayer(name: string, opts: { team?: Team; bot?: boolean; accountId?: string; cosmetics?: Cosmetics; difficulty?: BotDifficulty } = {}): SimPlayer {
    const team = opts.team ?? this.autoTeam();
    const p: SimPlayer = {
      id: this.nextPlayerId++, name: name.slice(0, 24), team, startTeam: team, isBot: !!opts.bot, accountId: opts.accountId, connected: true,
      alive: false, health: 0, armor: 0, helmet: false, kit: false, money: this.cfg.infiniteMoney ? ECONOMY.practiceMoney : this.cfg.startMoney,
      move: newMoveState({ x: 0, y: 0, z: 0 }), yaw: 0, pitch: 0, grenades: [], hasBomb: false,
      slot: 'secondary', grenadeSel: 0, lastSlot: 'melee', nextAttack: 0, reloadEnd: 0, equipEnd: 0, shellReloading: false,
      recoilIndex: 0, recoilPitch: 0, recoilYaw: 0, fireInacc: 0, lastShot: -10, burstMode: false, burstLeft: 0, nextBurst: 0, scope: 0,
      prevButtons: 0, pinPulled: false, throwStrength: 1, throwAt: 0, plantStart: 0, defuseStart: 0, flashStart: 0, flashDur: 0,
      stats: newStats(), damageDealt: new Map(), lastDamageTime: 0, lastAttacker: -1, diedAt: -100,
      cmdQueue: [], lastCmd: { seq: 0, buttons: 0, yaw: 0, pitch: 0, slot: 0 }, lastSeq: 0,
      cosmetics: opts.cosmetics ?? { skins: {} }, history: [], spawnProtectUntil: 0, afkSince: 0, ping: 0, ac: { flags: 0, badAngles: 0, cmdOverflow: 0 }, botDifficulty: opts.difficulty,
    };
    this.players.set(p.id, p);
    if (p.isBot && this.botFactory) this.bots.set(p.id, this.botFactory(this, p));
    // late joiners: spawn immediately in respawn modes or during freeze time
    if (this.phase !== 'warmup' && (this.cfg.respawn || this.phase === 'freeze')) this.spawnPlayer(p);
    return p;
  }

  removePlayer(id: number) {
    const p = this.players.get(id); if (!p) return;
    if (p.alive) { this.dropBomb(p); this.dropWeapon(p, 'primary'); }
    this.players.delete(id); this.bots.delete(id);
    if (this.isRoundMode && this.phase === 'live') this.checkRoundEnd();
  }

  /** Disconnected humans in round modes are piloted by AI until they reconnect (keeps teams fair). */
  setConnected(id: number, connected: boolean) {
    const p = this.players.get(id); if (!p) return;
    p.connected = connected;
    if (!connected && !p.isBot && this.botFactory) this.bots.set(id, this.botFactory(this, p));
    if (connected && !p.isBot) { this.bots.delete(id); p.cmdQueue.length = 0; }
  }

  autoTeam(): Team {
    let t = 0, ct = 0;
    for (const p of this.players.values()) { if (p.team === Team.T) t++; else if (p.team === Team.CT) ct++; }
    return t <= ct ? Team.T : Team.CT;
  }

  changeTeam(id: number, team: Team) {
    const p = this.players.get(id); if (!p || p.team === team) return;
    if (team !== Team.Spectator && this.isRoundMode) {
      const count = [...this.players.values()].filter((o) => o.team === team).length;
      if (count >= this.cfg.teamSize) {
        // swap with a bot on that team if possible
        const bot = [...this.players.values()].find((o) => o.team === team && o.isBot);
        if (!bot) { this.emit({ e: 'msg', text: 'Team is full', to: id }); return; }
        this.removePlayer(bot.id);
      }
    }
    if (p.alive) { this.dropBomb(p); killPlayer(this, p, p, 'world', { suicide: true }); }
    p.team = team; p.startTeam = team;
    if (this.cfg.respawn || this.phase === 'freeze') this.spawnPlayer(p);
  }

  /** Fills teams with bots up to teamSize. */
  fillBots(names: string[]) {
    if (!this.cfg.fillBots) return;
    let i = 0;
    for (const team of [Team.T, Team.CT]) {
      while ([...this.players.values()].filter((p) => p.team === team).length < this.cfg.teamSize) {
        this.addPlayer(names[i++ % names.length] + (i > names.length ? ` ${Math.ceil(i / names.length)}` : ''), { team, bot: true });
      }
    }
  }

  queueCmds(id: number, cmds: UserCmd[]) {
    const p = this.players.get(id); if (!p || !Array.isArray(cmds)) return;
    for (const c of cmds) {
      if (!c || typeof c.seq !== 'number' || c.seq <= p.lastSeq || !Number.isFinite(c.yaw) || !Number.isFinite(c.pitch)) continue;
      // sanitize: never trust client ranges
      const cmd: UserCmd = { seq: c.seq | 0, buttons: (c.buttons | 0) & 0xfff, yaw: wrapAngle(c.yaw), pitch: clamp(c.pitch, -1.553, 1.553), slot: clamp(c.slot | 0, 0, 6), sub: c.sub === undefined ? undefined : clamp(c.sub | 0, -1, 5), interpTick: Number.isFinite(c.interpTick) ? c.interpTick : undefined };
      p.cmdQueue.push(cmd); p.lastSeq = cmd.seq;
    }
    // speed-hack protection: a client cannot bank more than ~8 ticks of input
    if (p.cmdQueue.length > 8) { p.ac.cmdOverflow += p.cmdQueue.length - 8; p.cmdQueue.splice(0, p.cmdQueue.length - 8); }
  }

  // ------------------------------------------------------------------ lifecycle
  start() {
    if (this.isRoundMode) this.startRound();
    else {
      this.phase = 'live'; this.roundNum = 1; this.liveStartTime = this.time;
      this.phaseEnd = this.cfg.mode === 'deathmatch' ? this.time + this.cfg.dmDuration : Infinity;
      for (const p of this.players.values()) if (p.team === Team.T || p.team === Team.CT) this.spawnPlayer(p);
      this.emit({ e: 'round_start', num: 1 });
    }
  }

  private spawnPoint(p: SimPlayer): Vec3 {
    if (this.isFFA || (this.cfg.respawn && this.phase === 'live')) {
      const pts = this.isFFA ? this.map.dmSpawns : (p.team === Team.T ? this.map.spawns.T : this.map.spawns.CT);
      // farthest-from-enemies among random candidates
      let best = pts[0], bestScore = -Infinity;
      for (let i = 0; i < 12; i++) {
        const c = pts[Math.floor(this.rng() * pts.length)];
        let minD = 999;
        for (const o of this.players.values()) if (o.alive && o !== p && this.isEnemy(o, p)) minD = Math.min(minD, vdist(o.move.pos, c));
        if (minD > bestScore) { bestScore = minD; best = c; }
      }
      return best;
    }
    const pts = p.team === Team.T ? this.map.spawns.T : this.map.spawns.CT;
    const teammates = [...this.players.values()].filter((o) => o.team === p.team).sort((a, b) => a.id - b.id);
    return pts[Math.max(0, teammates.indexOf(p)) % pts.length];
  }

  spawnPlayer(p: SimPlayer) {
    if (p.team !== Team.T && p.team !== Team.CT) return;
    const pos = this.spawnPoint(p);
    p.move = newMoveState(pos); p.move.onGround = true;
    p.alive = true; p.health = 100;
    // face the map center
    const c = { x: (this.world.bounds.min.x + this.world.bounds.max.x) / 2, y: pos.y, z: (this.world.bounds.min.z + this.world.bounds.max.z) / 2 };
    p.yaw = yawPitchTo(pos, c).yaw; p.pitch = 0;
    p.lastCmd = { ...p.lastCmd, buttons: 0, yaw: p.yaw, pitch: 0 };
    if (!p.secondary) p.secondary = this.newWeapon(p.team === Team.T ? 'vx9' : 'k45s', p);
    if (this.cfg.mode === 'deathmatch' || this.cfg.mode === 'practice') { p.armor = 100; p.helmet = true; }
    if (this.cfg.mode === 'deathmatch' && !p.primary) p.primary = this.newWeapon(p.team === Team.T ? 'av47' : 'cr4', p);
    p.slot = p.primary ? 'primary' : 'secondary'; p.equipEnd = this.time + 0.3; p.reloadEnd = 0; p.scope = 0;
    p.recoilIndex = 0; p.recoilPitch = 0; p.recoilYaw = 0; p.fireInacc = 0; p.flashDur = 0; p.plantStart = 0; p.defuseStart = 0; p.pinPulled = false;
    p.history.length = 0; p.diedAt = -100; p.killedBy = undefined;
    p.spawnProtectUntil = this.cfg.respawn ? this.time + 1.5 : 0;
    p.cmdQueue.length = 0;
    this.bots.get(p.id)?.onSpawn();
  }

  newWeapon(def: string, p?: SimPlayer): WeaponInst {
    const d = WEAPONS[def];
    return { def, clip: d.mag, reserve: d.reserve, skin: p?.cosmetics.skins[def] };
  }

  private startRound() {
    this.roundNum++;
    const firstOfHalf = this.isFirstRoundOfHalf();
    this.phase = 'freeze'; this.roundStartTime = this.time; this.phaseEnd = this.time + this.cfg.freezeTime;
    this.projectiles = []; this.smokes = []; this.fires = []; this.items = []; this.sounds = []; this.roundKills = [];
    this.roundBombPlanted = false;
    this.bomb = { state: 'none', carrier: -1, pos: { x: 0, y: 0, z: 0 }, site: '', plantedAt: 0, explodeAt: 0, defuser: -1, defuseEnd: 0 };
    for (const p of this.players.values()) {
      if (p.team !== Team.T && p.team !== Team.CT) continue;
      if (firstOfHalf || !p.alive) {
        p.primary = undefined; p.grenades = []; p.kit = false;
        if (firstOfHalf) { p.armor = 0; p.helmet = false; p.secondary = undefined; }
        if (!p.alive) { p.secondary = undefined; p.armor = 0; p.helmet = false; }
      }
      if (firstOfHalf) p.money = this.cfg.infiniteMoney ? ECONOMY.practiceMoney : this.halfStartMoney();
      // refill ammo for survivors
      for (const w of [p.primary, p.secondary]) if (w) { w.clip = WEAPONS[w.def].mag; w.reserve = WEAPONS[w.def].reserve; }
      p.damageDealt.clear(); p.stats.roundKills = 0; p.hasBomb = false;
      this.spawnPlayer(p);
    }
    if (this.cfg.objectives) {
      const ts = [...this.players.values()].filter((p) => p.team === Team.T && p.alive);
      if (ts.length) {
        const carrier = ts[Math.floor(this.rng() * ts.length)];
        carrier.hasBomb = true; this.bomb.state = 'carried'; this.bomb.carrier = carrier.id;
      }
    }
    this.emit({ e: 'round_start', num: this.roundNum });
    for (const b of this.bots.values()) b.onRoundStart();
  }

  private halfStartMoney() { return this.roundNum > this.cfg.maxRounds ? 10000 : this.cfg.startMoney; }
  private isFirstRoundOfHalf(): boolean {
    const r = this.roundNum, h = this.cfg.maxRounds / 2;
    if (r === 1 || r === h + 1) return true;
    if (r > this.cfg.maxRounds) return (r - this.cfg.maxRounds - 1) % 3 === 0;
    return false;
  }
  private isLastRoundOfHalf(): boolean {
    const r = this.roundNum, h = this.cfg.maxRounds / 2;
    if (r === h) return true;
    if (r > this.cfg.maxRounds) return (r - this.cfg.maxRounds) % 6 === 3;
    return false;
  }
  winsNeeded(): number {
    const r = Math.max(this.roundNum, 1), M = this.cfg.maxRounds;
    if (r <= M || !this.cfg.overtime) return M / 2 + 1;
    const k = Math.ceil((r - M) / 6);
    return M / 2 + 3 * (k - 1) + 4;
  }

  endRound(winner: Team, reason: RoundEndReason) {
    if (this.phase === 'over' || this.phase === 'ended') return;
    this.phase = 'over'; this.phaseEnd = this.time + 6;
    const loser = otherTeam(winner);
    this.score[winner]++;
    // ---- economy
    const winReward = reason === 'bomb_exploded' ? ECONOMY.winBomb : reason === 'bomb_defused' ? ECONOMY.winDefuse : reason === 'time' ? ECONOMY.winTime : ECONOMY.winElimination;
    const lossReward = ECONOMY.lossBonus[Math.min(this.lossStreak[loser], 4)];
    for (const p of this.players.values()) {
      if (p.team === winner) this.giveMoney(p, winReward, 'Round win');
      else if (p.team === loser) {
        if (reason === 'time' && p.team === Team.T && p.alive) continue; // Ts who save past time get nothing
        this.giveMoney(p, lossReward + (p.team === Team.T && this.roundBombPlanted ? ECONOMY.plantBonus : 0), 'Round loss bonus');
      }
    }
    this.lossStreak[loser] = Math.min(this.lossStreak[loser] + 1, 5);
    this.lossStreak[winner] = Math.max(this.lossStreak[winner] - 1, 0);
    // ---- MVP
    let mvp = -1;
    if (reason === 'bomb_defused') mvp = this.bomb.defuser;
    else {
      let best = -1;
      for (const p of this.players.values()) if (p.team === winner && p.stats.roundKills > best) { best = p.stats.roundKills; mvp = p.id; }
      if (reason === 'bomb_exploded' && best <= 1) {
        const planter = [...this.players.values()].find((p) => p.id === this.bomb.carrier); if (planter) mvp = planter.id;
      }
    }
    const mp = this.players.get(mvp); if (mp) mp.stats.mvps++;
    for (const p of this.players.values()) if (p.stats.roundKills >= 2) p.stats.multiKills[Math.min(p.stats.roundKills, 5) - 2]++;
    this.rounds.push({ num: this.roundNum, winner, reason, mvp });
    this.emit({ e: 'round_end', winner, reason, mvp, scoreT: this.score[Team.T], scoreCT: this.score[Team.CT] });
    for (const b of this.bots.values()) b.onRoundEnd(winner);

    const need = this.winsNeeded();
    const M = this.cfg.maxRounds;
    if (this.score[winner] >= need) this.finishMatch(winner);
    else if (this.roundNum >= M && !this.cfg.overtime && this.score[Team.T] === this.score[Team.CT] && this.score[Team.T] + this.score[Team.CT] >= M) this.finishMatch(Team.None);
    else if (this.isLastRoundOfHalf()) this.pendingHalftime = true;
  }

  private finishMatch(winner: Team) {
    this.matchOver = true; this.winner = winner;
    this.emit({ e: 'match_end', winner });
  }

  private swapSides() {
    for (const p of this.players.values()) { if (p.team === Team.T || p.team === Team.CT) { p.team = otherTeam(p.team); p.primary = undefined; p.secondary = undefined; p.grenades = []; p.armor = 0; p.helmet = false; p.kit = false; p.alive = false; } }
    const s = this.score[Team.T]; this.score[Team.T] = this.score[Team.CT]; this.score[Team.CT] = s;
    this.lossStreak = { [Team.T]: 0, [Team.CT]: 0 };
    this.emit({ e: 'halftime' });
  }

  giveMoney(p: SimPlayer, amount: number, reason: string) {
    if (this.cfg.infiniteMoney) { p.money = ECONOMY.practiceMoney; return; }
    const before = p.money;
    p.money = clamp(p.money + amount, 0, ECONOMY.maxMoney);
    if (p.money !== before) this.emit({ e: 'money', p: p.id, amount: p.money - before, reason });
  }

  isEnemy(a: SimPlayer, b: SimPlayer) { return this.isFFA ? a.id !== b.id : a.team !== b.team; }

  checkRoundEnd() {
    if (!this.isRoundMode || (this.phase !== 'live' && this.phase !== 'planted')) return;
    const aliveT = [...this.players.values()].some((p) => p.team === Team.T && p.alive);
    const aliveCT = [...this.players.values()].some((p) => p.team === Team.CT && p.alive);
    const hasT = [...this.players.values()].some((p) => p.team === Team.T);
    const hasCT = [...this.players.values()].some((p) => p.team === Team.CT);
    if (!hasT || !hasCT) return; // need both teams for round logic
    if (!aliveCT) this.endRound(Team.T, 'elimination_ct');
    else if (!aliveT && this.bomb.state !== 'planted') this.endRound(Team.CT, 'elimination_t');
  }

  // ------------------------------------------------------------------ buying
  canBuy(p: SimPlayer): boolean {
    if (!p.alive) return false;
    if (this.cfg.buyAnywhere) return true;
    if (this.phase !== 'freeze' && !(this.phase === 'live' && this.time - this.roundStartTime < this.cfg.freezeTime + this.cfg.buyTime)) return false;
    const zone = p.team === Team.T ? this.map.buyZones.T : this.map.buyZones.CT;
    return aabbContains(zone, p.move.pos);
  }

  /** Validates and applies a purchase. Returns an error string or null. */
  buy(id: number, item: string): string | null {
    const p = this.players.get(id); if (!p) return 'no player';
    if (!this.canBuy(p)) return 'Cannot buy now';
    const price = itemPrice(item); if (!Number.isFinite(price)) return 'Unknown item';
    let cost = price;
    const w = WEAPONS[item];
    if (w) {
      if (!teamAllowed(w.team, p.team)) return 'Not available for your team';
      if (w.slot !== 'primary' && w.slot !== 'secondary') return 'Not purchasable';
      if (p[w.slot]?.def === item) return 'Already owned';
    } else if (item in GRENADES) {
      const g = GRENADES[item as GrenadeType];
      if (!teamAllowed(g.team, p.team)) return 'Not available for your team';
      if (p.grenades.length >= MAX_GRENADES) return 'Grenade capacity full';
      if (p.grenades.filter((x) => x === item).length >= g.max) return 'Carrying maximum';
    } else if (item === 'kevlar') { if (p.armor >= 100) return 'Already armored'; }
    else if (item === 'helmet') { if (p.armor >= 100 && p.helmet) return 'Already armored'; if (p.armor >= 100) cost = 350; }
    else if (item === 'defuser') { if (p.team !== Team.CT) return 'CT only'; if (p.kit) return 'Already owned'; }
    if (!this.cfg.infiniteMoney && p.money < cost) return 'Insufficient funds';
    if (!this.cfg.infiniteMoney) p.money -= cost;
    if (w) {
      if (p[w.slot as 'primary' | 'secondary']) this.dropWeapon(p, w.slot as 'primary' | 'secondary');
      p[w.slot as 'primary' | 'secondary'] = this.newWeapon(item, p);
      p.slot = w.slot as 'primary' | 'secondary'; p.equipEnd = this.time + WEAPONS[item].equipTime; p.reloadEnd = 0; p.scope = 0;
    } else if (item in GRENADES) p.grenades.push(item as GrenadeType);
    else if (item === 'kevlar') p.armor = 100;
    else if (item === 'helmet') { p.armor = 100; p.helmet = true; }
    else if (item === 'defuser') p.kit = true;
    this.emit({ e: 'buy', p: p.id, item });
    return null;
  }

  dropWeapon(p: SimPlayer, slot: 'primary' | 'secondary') {
    const w = p[slot]; if (!w) return;
    p[slot] = undefined;
    const e = eyePos(p.move); const f = { x: -Math.sin(p.yaw), z: -Math.cos(p.yaw) };
    this.items.push({ id: this.nextId++, weapon: w, pos: { x: e.x + f.x * 0.4, y: e.y - 0.3, z: e.z + f.z * 0.4 }, vel: { x: f.x * 4 + p.move.vel.x, y: 2, z: f.z * 4 + p.move.vel.z }, droppedAt: this.time, droppedBy: p.id });
    if (p.slot === slot) this.switchToBest(p);
  }
  dropBomb(p: SimPlayer) {
    if (!p.hasBomb) return;
    p.hasBomb = false;
    const f = { x: -Math.sin(p.yaw), z: -Math.cos(p.yaw) };
    this.items.push({ id: this.nextId++, bomb: true, pos: { x: p.move.pos.x, y: p.move.pos.y + 1, z: p.move.pos.z }, vel: { x: f.x * 3, y: 1.5, z: f.z * 3 }, droppedAt: this.time, droppedBy: p.id });
    this.bomb.state = 'dropped'; this.bomb.carrier = -1;
    this.emit({ e: 'bomb', what: 'dropped', p: p.id, pos: [p.move.pos.x, p.move.pos.y, p.move.pos.z] });
    if (p.slot === 'bomb') this.switchToBest(p);
  }
  dropActive(id: number) {
    const p = this.players.get(id); if (!p || !p.alive) return;
    if (p.slot === 'bomb') this.dropBomb(p);
    else if (p.slot === 'primary' || p.slot === 'secondary') this.dropWeapon(p, p.slot);
  }
  switchToBest(p: SimPlayer) {
    p.slot = p.primary ? 'primary' : p.secondary ? 'secondary' : 'melee';
    p.equipEnd = this.time + 0.5; p.reloadEnd = 0; p.scope = 0;
  }

  // ------------------------------------------------------------------ main step
  step() {
    this.tick++; this.time = this.tick * TICK_DT;
    const dt = TICK_DT;
    if (this.world.dynamic.length) this.world.setTime(this.time);
    if (this.phase === 'warmup') return;

    // AI thinks first, producing commands
    for (const [id, bot] of this.bots) {
      const p = this.players.get(id); if (!p || !p.alive) continue;
      try { const cmd = bot.think(dt); p.cmdQueue.length = 0; p.cmdQueue.push(cmd); } catch (err) { /* AI failures must never crash the server */ }
    }

    const frozen = this.phase === 'freeze' || this.phase === 'ended' || this.phase === 'halftime';
    for (const p of this.players.values()) {
      if (!p.alive) { p.cmdQueue.length = 0; continue; }
      let cmd = p.cmdQueue.shift();
      if (!cmd) cmd = { ...p.lastCmd, buttons: p.lastCmd.buttons & (BTN.FORWARD | BTN.BACK | BTN.LEFT | BTN.RIGHT | BTN.WALK | BTN.CROUCH), slot: 0 };
      p.yaw = cmd.yaw; p.pitch = cmd.pitch;
      const moveCmd = { ...cmd };
      const locked = frozen || p.plantStart > 0 || p.defuseStart > 0;
      if (locked) moveCmd.buttons &= ~(BTN.FORWARD | BTN.BACK | BTN.LEFT | BTN.RIGHT | BTN.JUMP);
      const def = this.activeDef(p);
      const speed = p.scope > 0 && def.scopedSpeed ? def.scopedSpeed : def.speed;
      stepMovement(this.world, p.move, moveCmd, speed, dt);
      this.postMove(p);
      if (!p.alive) continue;
      if (!frozen || this.cfg.mode === 'practice') processWeapon(this, p, cmd, dt);
      else { p.prevButtons = cmd.buttons; if (cmd.slot) processWeapon(this, p, { ...cmd, buttons: 0 }, dt); }
      this.processUse(p, cmd);
      p.lastCmd = cmd;
    }
    // lag compensation history
    for (const p of this.players.values()) {
      p.history.push({ tick: this.tick, x: p.move.pos.x, y: p.move.pos.y, z: p.move.pos.z, duck: p.move.duck, yaw: p.yaw, alive: p.alive });
      if (p.history.length > HISTORY_TICKS) p.history.shift();
    }
    updateProjectiles(this, dt);
    updateFires(this, dt);
    this.updateItems(dt);
    this.updateBomb();
    this.updatePhase();
    // expire sounds for bot hearing
    if (this.tick % 32 === 0) this.sounds = this.sounds.filter((s) => this.time - s.time < 3);
  }

  activeDef(p: SimPlayer) {
    const w = p.slot === 'primary' ? p.primary : p.slot === 'secondary' ? p.secondary : undefined;
    if (w) return WEAPONS[w.def];
    if (p.slot === 'bomb') return WEAPONS.charge;
    return WEAPONS.knife;
  }
  activeWeapon(p: SimPlayer): WeaponInst | undefined { return p.slot === 'primary' ? p.primary : p.slot === 'secondary' ? p.secondary : undefined; }

  private postMove(p: SimPlayer) {
    const m: MoveState = p.move;
    if (m.footstep) {
      const below = this.world.raycast({ x: m.pos.x, y: m.pos.y + 0.1, z: m.pos.z }, { x: 0, y: -1, z: 0 }, 0.5);
      const mat = below ? MATERIAL_INFO[below.brush.mat].step : 'stone';
      this.emit({ e: 'step', p: p.id, pos: [r2(m.pos.x), r2(m.pos.y), r2(m.pos.z)], mat, land: m.landImpact > 6 || undefined });
      this.sound({ pos: { ...m.pos }, kind: 'step', player: p.id, team: p.team, radius: 22 });
    }
    if (m.landImpact > 0) {
      const dmg = fallDamage(m.landImpact);
      if (dmg > 0) applyDamage(this, p, p, dmg, 1, 0, 'fall', { ignoreArmor: true });
    }
    if (m.pos.y < -20 && p.alive) killPlayer(this, p, p, 'world', { suicide: true });
  }

  private processUse(p: SimPlayer, cmd: UserCmd) {
    const use = (cmd.buttons & BTN.USE) !== 0;
    // defuse
    if (p.team === Team.CT && this.bomb.state === 'planted') {
      const e = eyePos(p.move);
      const near = vdist(e, this.bomb.pos) < BOMB.defuseRange + 0.6 && Math.abs(p.move.pos.y - this.bomb.pos.y) < 1.5;
      if (use && near && p.move.onGround && (this.bomb.defuser === -1 || this.bomb.defuser === p.id)) {
        if (p.defuseStart === 0) {
          p.defuseStart = this.time; this.bomb.defuser = p.id;
          this.bomb.defuseEnd = this.time + (p.kit ? BOMB.defuseTimeKit : BOMB.defuseTime);
          this.emit({ e: 'bomb', what: 'defuse_start', p: p.id });
          this.sound({ pos: { ...this.bomb.pos }, kind: 'bomb', player: p.id, team: p.team, radius: 20 });
        } else if (this.time >= this.bomb.defuseEnd) {
          this.bomb.state = 'defused'; p.defuseStart = 0; p.stats.defuses++; p.stats.score += 2;
          this.giveMoney(p, ECONOMY.defuserReward, 'Bomb defused');
          this.emit({ e: 'bomb', what: 'defused', p: p.id });
          this.endRound(Team.CT, 'bomb_defused');
        }
        return;
      }
      if (p.defuseStart > 0) { p.defuseStart = 0; this.bomb.defuser = -1; this.emit({ e: 'bomb', what: 'defuse_abort', p: p.id }); }
    }
    // pick up weapon in view (swap)
    if (use && !(p.prevButtons & BTN.USE)) {
      const e = eyePos(p.move);
      let best: GroundItem | undefined, bd = 2.4;
      for (const it of this.items) { if (!it.weapon) continue; const d = vdist(e, it.pos); if (d < bd) { bd = d; best = it; } }
      if (best?.weapon) {
        const slot = WEAPONS[best.weapon.def].slot as 'primary' | 'secondary';
        if (p[slot]) this.dropWeapon(p, slot);
        p[slot] = best.weapon; this.items = this.items.filter((i) => i !== best);
        p.slot = slot; p.equipEnd = this.time + 0.6;
        this.emit({ e: 'pickup', p: p.id, w: best.weapon.def });
      }
    }
  }

  private updateItems(dt: number) {
    for (const it of this.items) {
      if (it.vel.x || it.vel.y || it.vel.z) {
        it.vel.y -= 20 * dt;
        const nx = it.pos.x + it.vel.x * dt, ny = it.pos.y + it.vel.y * dt, nz = it.pos.z + it.vel.z * dt;
        const ground = this.world.groundHeight(nx, nz, it.pos.y + 0.1, 0.1);
        if (!this.world.boxFree({ min: { x: nx - 0.1, y: Math.max(ny, ground) + 0.05, z: nz - 0.1 }, max: { x: nx + 0.1, y: Math.max(ny, ground) + 0.2, z: nz + 0.1 } })) { it.vel.x = 0; it.vel.z = 0; }
        else { it.pos.x = nx; it.pos.z = nz; }
        it.pos.y = ny;
        if (it.pos.y <= ground + 0.05) { it.pos.y = ground + 0.05; it.vel = { x: 0, y: 0, z: 0 }; }
      }
      if (it.bomb) { this.bomb.pos = { ...it.pos }; }
    }
    // auto pickup: walk over items into empty slots
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      for (const it of this.items) {
        if (this.time - it.droppedAt < (it.droppedBy === p.id ? 1.5 : 0.3)) continue;
        if (Math.hypot(it.pos.x - p.move.pos.x, it.pos.z - p.move.pos.z) > 0.9 || Math.abs(it.pos.y - p.move.pos.y - 0.3) > 1.2) continue;
        if (it.bomb) {
          if (p.team !== Team.T) continue;
          p.hasBomb = true; this.bomb.state = 'carried'; this.bomb.carrier = p.id; it.id = -1;
          this.emit({ e: 'bomb', what: 'pickup', p: p.id });
        } else if (it.weapon) {
          const slot = WEAPONS[it.weapon.def].slot as 'primary' | 'secondary';
          if (p[slot]) continue;
          p[slot] = it.weapon; it.id = -1;
          this.emit({ e: 'pickup', p: p.id, w: it.weapon.def });
        }
      }
    }
    this.items = this.items.filter((i) => i.id !== -1);
  }

  plantBomb(p: SimPlayer, site: 'A' | 'B') {
    p.hasBomb = false; p.plantStart = 0;
    const ground = this.world.groundHeight(p.move.pos.x, p.move.pos.z, p.move.pos.y + 0.1, 0.1);
    this.bomb = { state: 'planted', carrier: p.id, pos: { x: p.move.pos.x, y: Math.max(ground, p.move.pos.y - 0.5) + 0.02, z: p.move.pos.z }, site, plantedAt: this.time, explodeAt: this.time + BOMB.timer, defuser: -1, defuseEnd: 0 };
    this.roundBombPlanted = true; this.phase = 'planted';
    p.stats.plants++; p.stats.score += 2;
    this.giveMoney(p, ECONOMY.planterReward, 'Bomb planted');
    this.emit({ e: 'bomb', what: 'planted', p: p.id, site, pos: [this.bomb.pos.x, this.bomb.pos.y, this.bomb.pos.z] });
    this.sound({ pos: { ...this.bomb.pos }, kind: 'bomb', player: p.id, team: p.team, radius: 200 });
    this.switchToBest(p);
  }

  siteAt(pos: Vec3): 'A' | 'B' | '' {
    if (aabbContains(this.map.bombsites.A, pos)) return 'A';
    if (aabbContains(this.map.bombsites.B, pos)) return 'B';
    return '';
  }

  private updateBomb() {
    if (this.bomb.state !== 'planted') return;
    if (this.time >= this.bomb.explodeAt) {
      this.bomb.state = 'exploded';
      this.emit({ e: 'bomb', what: 'exploded', p: this.bomb.carrier, pos: [this.bomb.pos.x, this.bomb.pos.y, this.bomb.pos.z] });
      const sigma = BOMB.radius / 3;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const d = vdist(p.move.pos, this.bomb.pos);
        const dmg = BOMB.damage * Math.exp(-(d * d) / (2 * sigma * sigma));
        if (dmg >= 1) applyDamage(this, p, this.players.get(this.bomb.carrier) ?? p, dmg, 0.5, 0, 'charge', { ignoreFF: true, noReward: true });
      }
      const planter = this.players.get(this.bomb.carrier); if (planter) planter.stats.score += 2;
      this.endRound(Team.T, 'bomb_exploded');
    }
  }

  private updatePhase() {
    if (this.phase === 'freeze' && this.time >= this.phaseEnd) {
      this.phase = 'live'; this.liveStartTime = this.time; this.phaseEnd = this.time + this.cfg.roundTime;
      for (const b of this.bots.values()) b.onLive();
    } else if (this.phase === 'live') {
      if (this.isRoundMode && this.time >= this.phaseEnd) this.endRound(Team.CT, 'time');
      else if (this.cfg.mode === 'deathmatch' && this.time >= this.phaseEnd) {
        let best: SimPlayer | undefined;
        for (const p of this.players.values()) if (!best || p.stats.score > best.stats.score) best = p;
        this.phase = 'over'; this.phaseEnd = this.time + 8;
        this.emit({ e: 'round_end', winner: best?.team ?? Team.None, reason: 'dm_time', mvp: best?.id ?? -1, scoreT: 0, scoreCT: 0 });
        this.finishMatch(best?.team ?? Team.None);
      }
      if (this.isRoundMode) this.checkRoundEnd();
    } else if (this.phase === 'over' && this.time >= this.phaseEnd) {
      if (this.matchOver) { this.phase = 'ended'; this.onMatchEnd?.(this); return; }
      if (this.pendingHalftime) { this.pendingHalftime = false; this.swapSides(); }
      this.startRound();
    }
    // respawns (deathmatch / practice)
    if (this.cfg.respawn && this.phase === 'live') {
      for (const p of this.players.values())
        if (!p.alive && (p.team === Team.T || p.team === Team.CT) && this.time - p.diedAt >= this.cfg.respawnDelay) {
          if (this.cfg.mode === 'practice') { p.primary = p.primary; }
          this.spawnPlayer(p);
        }
    }
  }

  // ------------------------------------------------------------------ lag compensation
  /** Position of a player at a (fractional) past tick, clamped to 200ms of rewind. */
  rewound(p: SimPlayer, tick: number | undefined): { pos: Vec3; duck: number; yaw: number; alive: boolean } {
    if (tick === undefined || p.history.length === 0) return { pos: p.move.pos, duck: p.move.duck, yaw: p.yaw, alive: p.alive };
    const t = clamp(tick, this.tick - Math.round(0.2 * TICK_RATE), this.tick);
    const h = p.history;
    for (let i = h.length - 1; i > 0; i--) {
      if (h[i - 1].tick <= t) {
        const a = h[i - 1], b = h[i]; const f = b.tick === a.tick ? 0 : clamp((t - a.tick) / (b.tick - a.tick), 0, 1);
        return { pos: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f }, duck: a.duck + (b.duck - a.duck) * f, yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * f, alive: a.alive && p.alive };
      }
    }
    const o = h[0]; return { pos: { x: o.x, y: o.y, z: o.z }, duck: o.duck, yaw: o.yaw, alive: o.alive && p.alive };
  }

  // ------------------------------------------------------------------ networking views
  /**
   * Server-side visibility culling ("anti-wallhack"): enemy positions are only sent to a client
   * when the enemy is potentially visible or audible. Wallhacks cannot reveal what is never sent.
   */
  visibleTo(viewer: SimPlayer, target: SimPlayer): boolean {
    if (viewer === target || !this.isEnemy(viewer, target) || !target.alive) return true;
    const ve = eyePos(viewer.move);
    if (vdist(ve, target.move.pos) < 6) return true;
    if (this.time - target.lastShot < 1.2) return true;
    const lead = { x: target.move.vel.x * 0.15, z: target.move.vel.z * 0.15 };
    const h = target.move.duck > 0.5 ? 1.3 : 1.75;
    const pts = [h, h * 0.55, 0.25].flatMap((y) => [
      { x: target.move.pos.x, y: target.move.pos.y + y, z: target.move.pos.z },
      { x: target.move.pos.x + lead.x, y: target.move.pos.y + y, z: target.move.pos.z + lead.z },
    ]);
    const viewerLead = { x: ve.x + viewer.move.vel.x * 0.1, y: ve.y, z: ve.z + viewer.move.vel.z * 0.1 };
    for (const pt of pts) if (this.world.lineOfSight(ve, pt) || this.world.lineOfSight(viewerLead, pt)) return true;
    return false;
  }

  smokeBlocked(a: Vec3, b: Vec3) { return smokeBlocks(this, a, b); }

  snapshot(viewerId: number, events: GameEvent[]): Snapshot {
    const viewer = this.players.get(viewerId);
    // dead players view the world from the teammate they spectate (prevents ghosting with extra info)
    let specId = -1; let eyeOwner = viewer;
    if (viewer && !viewer.alive && !this.isFFA) {
      const mates = [...this.players.values()].filter((o) => o.team === viewer.team && o.alive);
      if (mates.length) { eyeOwner = mates[0]; specId = mates[0].id; }
    }
    const players: PlayerSnap[] = [];
    for (const p of this.players.values()) {
      if (p.team !== Team.T && p.team !== Team.CT) continue;
      const friendly = viewer && (!this.isEnemy(viewer, p) || viewer.team === Team.Spectator);
      if (viewer && eyeOwner && eyeOwner.alive && !this.visibleTo(eyeOwner, p)) continue;
      const def = this.activeDef(p);
      let f = 0;
      if (p.reloadEnd > this.time) f |= PF.RELOADING; if (p.scope) f |= PF.SCOPED; if (p.plantStart) f |= PF.PLANTING; if (p.defuseStart) f |= PF.DEFUSING;
      if (p.isBot) f |= PF.BOT; if (p.hasBomb && friendly) f |= PF.HAS_BOMB; if (p.kit) f |= PF.KIT;
      if (this.time < p.flashStart + p.flashDur) f |= PF.FLASHED; if (!p.connected) f |= PF.DISCONNECTED; if (p.pinPulled) f |= PF.PIN;
      if (p.lastCmd.buttons & BTN.WALK) f |= PF.WALKING;
      players.push({
        id: p.id, tm: p.team, a: p.alive ? 1 : 0, p: [r2(p.move.pos.x), r2(p.move.pos.y), r2(p.move.pos.z)], y: r3(p.yaw), pi: r3(p.pitch), d: r2(p.move.duck),
        w: p.slot === 'grenade' ? p.grenades[p.grenadeSel] ?? 'knife' : def.id, f,
        h: friendly || !p.alive ? p.health : -1, ar: friendly ? p.armor : 0, hm: friendly && p.helmet ? 1 : 0, mo: friendly ? p.money : -1,
        vx: r2(p.move.vel.x), vz: r2(p.move.vel.z),
      });
    }
    let self: SelfSnap | undefined;
    if (viewer) {
      const m = viewer.move;
      const w = this.activeWeapon(viewer);
      self = {
        seq: viewer.lastCmd.seq, mv: { p: [m.pos.x, m.pos.y, m.pos.z], v: [m.vel.x, m.vel.y, m.vel.z], g: m.onGround ? 1 : 0, d: m.duck, j: m.jumpHeld ? 1 : 0, s: m.stepAccum },
        slot: viewer.slot, primary: viewer.primary ? [viewer.primary.def, viewer.primary.clip, viewer.primary.reserve] : undefined,
        secondary: viewer.secondary ? [viewer.secondary.def, viewer.secondary.clip, viewer.secondary.reserve] : undefined,
        nades: viewer.grenades, nadeSel: viewer.grenadeSel, bomb: viewer.hasBomb ? 1 : 0, hp: viewer.health, ar: viewer.armor, hm: viewer.helmet ? 1 : 0, kit: viewer.kit ? 1 : 0,
        money: viewer.money, reload: viewer.reloadEnd > this.time && w ? 1 - (viewer.reloadEnd - this.time) / WEAPONS[w.def].reloadTime : 0, scope: viewer.scope,
        flash: [Math.max(0, viewer.flashStart + viewer.flashDur - this.time), viewer.flashDur], recoil: [r3(viewer.recoilPitch), r3(viewer.recoilYaw)],
        plant: viewer.plantStart ? (this.time - viewer.plantStart) / BOMB.plantTime : 0,
        defuse: viewer.defuseStart ? (this.time - viewer.defuseStart) / (this.bomb.defuseEnd - viewer.defuseStart) : 0,
        canBuy: this.canBuy(viewer) ? 1 : 0, spec: specId, equip: Math.max(0, viewer.equipEnd - this.time), burst: viewer.burstMode ? 1 : 0, nextAttack: Math.max(0, viewer.nextAttack - this.time),
      };
    }
    const b = this.bomb;
    const showBomb = b.state === 'planted' || b.state === 'exploded' || b.state === 'defused' || (viewer && viewer.team === Team.T) || viewer?.team === Team.Spectator;
    const evs = viewer ? events.filter((e) => this.eventVisible(e, viewer)) : events;
    return {
      t: 'snap', tick: this.tick, time: r3(this.time), players, self,
      round: {
        phase: this.phase, timeLeft: Number.isFinite(this.phaseEnd) ? Math.max(0, r2(this.phaseEnd - this.time)) : -1, num: this.roundNum,
        sT: this.score[Team.T], sCT: this.score[Team.CT],
        bomb: { s: showBomb ? b.state : (b.state === 'planted' ? 'planted' : 'none'), p: showBomb && b.state !== 'none' ? [r2(b.pos.x), r2(b.pos.y), r2(b.pos.z)] : undefined, site: b.site, explodeIn: b.state === 'planted' ? r2(b.explodeAt - this.time) : 0, defuse: b.defuser !== -1 && b.state === 'planted' ? r2(b.defuseEnd - this.time) : 0, carrier: showBomb ? b.carrier : -1 },
      },
      nades: this.projectiles.filter((n) => !n.done).map((n) => [n.id, n.type, r2(n.pos.x), r2(n.pos.y), r2(n.pos.z)]),
      smokes: this.smokes.map((s) => [s.id, r2(s.pos.x), r2(s.pos.y), r2(s.pos.z), s.radius, r2(s.end - this.time)]),
      fires: this.fires.map((f) => [f.id, r2(f.pos.x), r2(f.pos.y), r2(f.pos.z), r2(f.radius)]),
      items: this.items.map((i) => [i.id, i.bomb ? 'charge' : i.weapon!.def, r2(i.pos.x), r2(i.pos.y), r2(i.pos.z)]),
      events: evs,
    };
  }

  private eventVisible(e: GameEvent, viewer: SimPlayer): boolean {
    if (e.e === 'msg' && e.to !== undefined && e.to !== viewer.id) return false;
    if (e.e === 'chat' && e.team) { const s = this.players.get(e.p); return !!s && s.team === viewer.team; }
    if (e.e === 'radio') { const s = this.players.get(e.p); return !!s && s.team === viewer.team; }
    if (e.e === 'money' && e.p !== viewer.id) return false;
    if (e.e === 'buy') { const s = this.players.get(e.p); return !!s && s.team === viewer.team; }
    if (e.e === 'step') { const d = Math.hypot(e.pos[0] - viewer.move.pos.x, e.pos[2] - viewer.move.pos.z); return d < 30; }
    return true;
  }

  roster(): RosterEntry[] {
    return [...this.players.values()].map((p) => ({
      id: p.id, name: p.name, team: p.team, bot: p.isBot, accountId: p.accountId, cos: p.cosmetics, ping: p.ping, connected: p.connected,
      stats: { k: p.stats.kills, d: p.stats.deaths, a: p.stats.assists, dmg: p.stats.damage, hs: p.stats.hsKills, mvp: p.stats.mvps, sc: p.stats.score },
    }));
  }

  /** Authoritative result consumed by the backend (ranking, XP, history). */
  result() {
    return {
      mode: this.cfg.mode, mapId: this.cfg.mapId, rounds: this.rounds, winner: this.winner, score: { T: this.score[Team.T], CT: this.score[Team.CT] },
      durationSec: Math.round(this.time), roundsPlayed: this.rounds.length,
      players: [...this.players.values()].map((p) => ({ id: p.id, name: p.name, accountId: p.accountId, bot: p.isBot, team: p.team, startTeam: p.startTeam, stats: { ...p.stats, weaponKills: { ...p.stats.weaponKills } }, ac: p.ac })),
    };
  }
}

export const r2 = (v: number) => Math.round(v * 100) / 100;
export const r3 = (v: number) => Math.round(v * 1000) / 1000;
export type { AABB };
