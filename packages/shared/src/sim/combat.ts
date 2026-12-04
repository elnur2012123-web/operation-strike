import { BOMB, BTN, ECONOMY, Team } from '../constants';
import { DEG, Vec3, clamp, hash32, mulberry32, rayAabb, segmentSphereLength, vdist, viewDir } from '../math';
import { UserCmd, eyePos } from '../movement';
import { MATERIAL_INFO } from '../world';
import { GRENADES, GrenadeType, WEAPONS, WeaponDef } from '../weapons';
import { HITGROUP_MULT, HitGroup, hitboxes, playerBounds, rayObb } from './hitbox';
import type { MatchSim } from './match';
import { SimPlayer } from './types';

const NADE_GRAVITY = 8.13;
const SMOKE_RADIUS = 3.6, SMOKE_DURATION = 18;
const FIRE_RADIUS = 3.0, FIRE_DURATION = 7;
const HE_DAMAGE = 98, HE_RADIUS = 8.9;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Current weapon inaccuracy in degrees (cone radius). Shared by server hit logic and bot decision-making. */
export function inaccuracy(p: SimPlayer, def: WeaponDef): number {
  const sp = p.scope > 0 && def.scopedSpread ? def.scopedSpread : def.spread;
  const speed = Math.hypot(p.move.vel.x, p.move.vel.z);
  let a = Math.max(sp.base, p.move.ducking ? sp.crouch : sp.stand);
  const moveFrac = clamp((speed / def.speed - 0.34) / 0.66, 0, 1);
  a += sp.move * Math.pow(moveFrac, 1.15);
  if (!p.move.onGround) a += (def.id === 'ranger' && p.scope > 0 && Math.abs(p.move.vel.y) < 1.2) ? 0.1 : sp.jump;
  return a + p.fireInacc;
}

function switchSlot(sim: MatchSim, p: SimPlayer, cmd: UserCmd) {
  const s = cmd.slot;
  let target: SimPlayer['slot'] | null = null;
  if (s === 1 && p.primary) target = 'primary';
  else if (s === 2 && p.secondary) target = 'secondary';
  else if (s === 3) target = 'melee';
  else if (s === 4 && p.grenades.length) {
    target = 'grenade';
    if (cmd.sub !== undefined && cmd.sub >= 0) { const idx = p.grenades.findIndex((g, i) => i === cmd.sub); if (idx >= 0) p.grenadeSel = idx; }
    else if (p.slot === 'grenade') p.grenadeSel = (p.grenadeSel + 1) % p.grenades.length;
  } else if (s === 5 && p.hasBomb) target = 'bomb';
  else if (s === 6) target = p.lastSlot;
  if (!target || (target === p.slot && target !== 'grenade')) return;
  if (target === 'primary' && !p.primary || target === 'secondary' && !p.secondary || target === 'grenade' && !p.grenades.length || target === 'bomb' && !p.hasBomb) return;
  if (p.slot !== target) p.lastSlot = p.slot;
  p.slot = target;
  p.grenadeSel = clamp(p.grenadeSel, 0, Math.max(0, p.grenades.length - 1));
  p.reloadEnd = 0; p.shellReloading = false; p.scope = 0; p.burstLeft = 0; p.pinPulled = false; p.plantStart = 0;
  const def = target === 'grenade' ? null : sim.activeDef(p);
  p.equipEnd = sim.time + (def ? def.equipTime : 0.6);
  p.recoilIndex = 0;
}

/** Per-tick weapon logic: switching, reloading, firing, scoping, grenades, planting. */
export function processWeapon(sim: MatchSim, p: SimPlayer, cmd: UserCmd, dt: number) {
  if (cmd.slot) switchSlot(sim, p, cmd);
  const b = cmd.buttons, prev = p.prevButtons;
  const pressed = (bit: number) => (b & bit) !== 0 && (prev & bit) === 0;
  const def = sim.activeDef(p);
  const w = sim.activeWeapon(p);
  const t = sim.time;

  // recoil & inaccuracy recovery
  const firing = t - p.lastShot < def.fireInterval * 1.6;
  if (!firing) {
    const k = Math.min(1, dt * def.recoil.recovery);
    p.recoilPitch -= p.recoilPitch * k; p.recoilYaw -= p.recoilYaw * k;
    p.recoilIndex = Math.max(0, p.recoilIndex - dt * 14);
  }
  p.fireInacc *= Math.exp(-dt / Math.max(0.05, (p.scope && def.scopedSpread ? def.scopedSpread : def.spread).recover));

  // reload completion
  if (p.reloadEnd > 0 && t >= p.reloadEnd && w) {
    const d = WEAPONS[w.def];
    if (d.shellReload) {
      if (w.clip < d.mag && (w.reserve > 0 || sim.cfg.infiniteAmmo)) { w.clip++; if (!sim.cfg.infiniteAmmo) w.reserve--; }
      if (w.clip < d.mag && (w.reserve > 0 || sim.cfg.infiniteAmmo)) p.reloadEnd = t + d.reloadTime; else { p.reloadEnd = 0; p.shellReloading = false; }
    } else {
      const need = d.mag - w.clip; const take = sim.cfg.infiniteAmmo ? need : Math.min(need, w.reserve);
      w.clip += take; if (!sim.cfg.infiniteAmmo) w.reserve -= take; p.reloadEnd = 0;
    }
  }
  const startReload = () => {
    if (!w || p.reloadEnd > 0) return;
    const d = WEAPONS[w.def];
    if (w.clip >= d.mag || (w.reserve <= 0 && !sim.cfg.infiniteAmmo)) return;
    p.reloadEnd = t + d.reloadTime + (d.shellReload ? 0.35 : 0); p.shellReloading = !!d.shellReload; p.scope = 0; p.burstLeft = 0;
    sim.emit({ e: 'reload', p: p.id, w: w.def });
    sim.sound({ pos: { ...p.move.pos }, kind: 'reload', player: p.id, team: p.team, radius: 10 });
  };

  // ---------------- grenades
  if (p.slot === 'grenade') {
    const type = p.grenades[p.grenadeSel];
    if (!type) { sim.switchToBest(p); p.prevButtons = b; return; }
    if (t >= p.equipEnd) {
      if (!p.pinPulled && (b & (BTN.ATTACK | BTN.ATTACK2))) { p.pinPulled = true; }
      if (p.pinPulled) {
        if (b & BTN.ATTACK && b & BTN.ATTACK2) p.throwStrength = 0.6;
        else if (b & BTN.ATTACK) p.throwStrength = 1; else if (b & BTN.ATTACK2) p.throwStrength = 0.3;
        if (!(b & (BTN.ATTACK | BTN.ATTACK2))) { throwGrenade(sim, p, type, p.throwStrength); p.pinPulled = false; }
      }
    }
    p.prevButtons = b; return;
  }

  // ---------------- bomb planting
  if (p.slot === 'bomb') {
    if (b & BTN.ATTACK && p.hasBomb && t >= p.equipEnd) {
      const site = sim.siteAt(p.move.pos);
      if (!site || !p.move.onGround || sim.phase !== 'live') {
        if (pressed(BTN.ATTACK)) sim.emit({ e: 'msg', text: sim.phase !== 'live' ? 'You cannot plant now' : 'The charge must be planted at a bombsite', to: p.id });
      } else if (p.plantStart === 0) {
        p.plantStart = t; sim.emit({ e: 'bomb', what: 'plant_start', p: p.id, site });
        sim.sound({ pos: { ...p.move.pos }, kind: 'bomb', player: p.id, team: p.team, radius: 20 });
      } else if (t - p.plantStart >= BOMB.plantTime) sim.plantBomb(p, site);
    } else if (p.plantStart) { p.plantStart = 0; sim.emit({ e: 'bomb', what: 'plant_abort', p: p.id }); }
    p.prevButtons = b; return;
  }

  // ---------------- melee
  if (p.slot === 'melee') {
    if (t >= p.nextAttack && t >= p.equipEnd && (b & (BTN.ATTACK | BTN.ATTACK2))) {
      const heavy = (b & BTN.ATTACK2) !== 0 && !(b & BTN.ATTACK);
      meleeAttack(sim, p, heavy, cmd.interpTick);
      p.nextAttack = t + (heavy ? 1.0 : (t - p.lastShot < 0.5 ? 0.5 : 0.4));
      p.lastShot = t;
    }
    p.prevButtons = b; return;
  }

  if (!w) { p.prevButtons = b; return; }
  if (pressed(BTN.RELOAD)) startReload();

  // secondary action: scope / burst toggle
  if (pressed(BTN.ATTACK2) && t >= p.equipEnd) {
    if (def.scope && p.reloadEnd === 0) { p.scope = (p.scope + 1) % (def.scope.fovs.length + 1); p.nextAttack = Math.max(p.nextAttack, t + 0.1); }
    else if (def.burst) { p.burstMode = !p.burstMode; sim.emit({ e: 'msg', text: p.burstMode ? 'Switched to burst-fire mode' : 'Switched to semi-automatic', to: p.id }); }
  }

  // burst continuation
  if (p.burstLeft > 0 && t >= p.nextBurst && w.clip > 0) {
    fireShot(sim, p, def, cmd); p.burstLeft--; p.nextBurst = t + (def.burst?.interval ?? 0.06);
    p.prevButtons = b; return;
  }

  const wantFire = (b & BTN.ATTACK) !== 0 && (def.auto && !p.burstMode ? true : pressed(BTN.ATTACK));
  if (wantFire && t >= p.equipEnd && t >= p.nextAttack) {
    if (p.reloadEnd > 0 && p.shellReloading && w.clip > 0) { p.reloadEnd = 0; p.shellReloading = false; }
    if (p.reloadEnd === 0) {
      if (w.clip <= 0) { if (pressed(BTN.ATTACK)) { sim.emit({ e: 'msg', text: '', to: p.id }); startReload(); } }
      else {
        fireShot(sim, p, def, cmd);
        if (p.burstMode && def.burst) { p.burstLeft = def.burst.count - 1; p.nextBurst = t + def.burst.interval; p.nextAttack = t + def.fireInterval + def.burst.interval * def.burst.count + 0.15; }
        else p.nextAttack = t + def.fireInterval;
        if (def.category === 'sniper' && !def.auto) p.scope = 0; // bolt-action unscopes after firing
      }
    }
  }
  if (w.clip === 0 && p.reloadEnd === 0 && t >= p.nextAttack && (w.reserve > 0 || sim.cfg.infiniteAmmo) && !(b & BTN.ATTACK)) startReload();
  p.prevButtons = b;
}

function fireShot(sim: MatchSim, p: SimPlayer, def: WeaponDef, cmd: UserCmd) {
  const w = sim.activeWeapon(p)!;
  if (!sim.cfg.infiniteAmmo) w.clip--; else if (w.clip > 1) w.clip--;
  const spread = inaccuracy(p, def);
  const eye = eyePos(p.move);
  const pellets = def.pellets ?? 1;
  const hits: [number, number, number, number, number, number][] = [];
  const rng = mulberry32(hash32(p.id, cmd.seq, p.stats.shotsFired));
  let anyHit = false;
  const victimsHit = new Map<number, number>();
  for (let i = 0; i < pellets; i++) {
    const ang = rng() * Math.PI * 2, rad = rng() * spread * DEG;
    const pitch = p.pitch + p.recoilPitch * DEG + Math.sin(ang) * rad;
    const yaw = p.yaw + p.recoilYaw * DEG + Math.cos(ang) * rad;
    const res = traceBullet(sim, p, eye, viewDir(yaw, pitch), def, cmd.interpTick, victimsHit);
    hits.push(...res.impacts);
    anyHit ||= res.hitPlayer;
  }
  p.stats.shotsFired++; if (anyHit) p.stats.shotsHit++;
  // recoil kick from pattern
  const pat = def.recoil.pattern;
  const k = pat[Math.min(pat.length - 1, Math.floor(p.recoilIndex))] ?? [0, 0];
  p.recoilPitch += k[0]; p.recoilYaw += k[1];
  p.recoilIndex += 1;
  const sp = p.scope && def.scopedSpread ? def.scopedSpread : def.spread;
  p.fireInacc = Math.min(sp.fireMax, p.fireInacc + sp.fireAdd);
  p.lastShot = sim.time;
  sim.emit({ e: 'shot', p: p.id, w: def.id, o: [r2(eye.x), r2(eye.y), r2(eye.z)], hits, s: !!def.silenced });
  sim.sound({ pos: { ...p.move.pos }, kind: 'shot', player: p.id, team: p.team, radius: def.silenced ? 12 : 60 });
}

interface PlayerHit { t: number; p: SimPlayer; g: HitGroup }

/**
 * Lag-compensated hitscan: targets are rewound to the shooter's interpolation time, then the ray
 * is walked through world brushes (penetration) and player hitboxes in order of distance.
 */
export function traceBullet(sim: MatchSim, shooter: SimPlayer, origin: Vec3, dir: Vec3, def: WeaponDef, interpTick: number | undefined, victimsHit: Map<number, number>) {
  const range = def.range;
  const worldHits = sim.world.raycastAll(origin, dir, range);
  const pHits: PlayerHit[] = [];
  for (const o of sim.players.values()) {
    if (o === shooter || !o.alive) continue;
    const rw = sim.rewound(o, interpTick);
    if (!rw.alive) continue;
    if (!rayAabb(origin, dir, playerBounds(rw.pos, rw.duck), range)) continue;
    let best: PlayerHit | null = null;
    for (const hb of hitboxes(rw.pos, rw.duck, rw.yaw)) {
      const r = rayObb(origin, dir, hb.box, range);
      if (r && (!best || r[0] < best.t)) best = { t: r[0], p: o, g: hb.g };
    }
    if (best) pHits.push(best);
  }
  pHits.sort((a, b) => a.t - b.t);
  const impacts: [number, number, number, number, number, number][] = [];
  let damage = def.damage, power = def.penetration, wi = 0, pi = 0, wallbang = false, hitPlayer = false;
  const through = sim.smokes.length > 0;
  while (true) {
    const wh = worldHits[wi], ph = pHits[pi];
    if (!wh && !ph) { const e = { x: origin.x + dir.x * range, y: origin.y + dir.y * range, z: origin.z + dir.z * range }; impacts.push([r2(e.x), r2(e.y), r2(e.z), 0, 0, 0]); break; }
    if (ph && (!wh || ph.t < wh.t)) {
      pi++;
      const dist = ph.t;
      const dmg = damage * Math.pow(def.rangeMod, dist / 12.7);
      const smoked = through && smokeBlocks(sim, origin, { x: origin.x + dir.x * dist, y: origin.y + dir.y * dist, z: origin.z + dir.z * dist });
      const prev = victimsHit.get(ph.p.id) ?? 0; victimsHit.set(ph.p.id, prev + 1);
      applyDamage(sim, ph.p, shooter, dmg * HITGROUP_MULT[ph.g] * (ph.g === HitGroup.Head ? def.headMult / 4 : 1), def.armorPen, ph.g, def.id, { wallbang, smoke: smoked, origin });
      hitPlayer = true;
      const hp = { x: origin.x + dir.x * dist, y: origin.y + dir.y * dist, z: origin.z + dir.z * dist };
      impacts.push([r2(hp.x), r2(hp.y), r2(hp.z), 0, 0, -1]); // normal z=-1 marks flesh impact
      damage *= 0.6; power -= 0.5;
      if (power <= 0 || def.pellets) break;
      continue;
    }
    // world brush
    wi++;
    impacts.push([r2(wh.point.x), r2(wh.point.y), r2(wh.point.z), wh.normal.x, wh.normal.y, wh.normal.z + (wh.normal.z === 0 && wh.normal.x === 0 && wh.normal.y === 0 ? 0 : 0)]);
    const thickness = Math.min(wh.tExit, range) - wh.t;
    const mat = MATERIAL_INFO[wh.brush.mat];
    const maxThick = power * mat.penetration * 0.3;
    if (power <= 0 || thickness > maxThick || def.pellets) break;
    damage *= (1 - 0.55 * thickness / Math.max(maxThick, 0.01)) * 0.8; power -= 0.75 + thickness; wallbang = true;
    if (damage < 1) break;
    // skip overlapping brushes the ray is already inside
    while (worldHits[wi] && worldHits[wi].t < wh.tExit) wi++;
  }
  return { impacts, hitPlayer };
}

function meleeAttack(sim: MatchSim, p: SimPlayer, heavy: boolean, interpTick?: number) {
  const eye = eyePos(p.move);
  const range = heavy ? 1.6 : 1.9;
  let hitPlayer: { o: SimPlayer; t: number; g: HitGroup } | null = null;
  for (const off of [[0, 0], [6, 0], [-6, 0], [0, 5], [0, -5]]) {
    const dir = viewDir(p.yaw + off[0] * DEG, p.pitch + off[1] * DEG);
    const wh = sim.world.raycast(eye, dir, range);
    const maxT = wh ? wh.t : range;
    for (const o of sim.players.values()) {
      if (o === p || !o.alive) continue;
      const rw = sim.rewound(o, interpTick);
      for (const hb of hitboxes(rw.pos, rw.duck, rw.yaw)) {
        const r = rayObb(eye, dir, hb.box, maxT);
        if (r && (!hitPlayer || r[0] < hitPlayer.t)) hitPlayer = { o, t: r[0], g: hb.g };
      }
    }
    if (hitPlayer) break;
  }
  const hp = hitPlayer as { o: SimPlayer; t: number; g: HitGroup } | null;
  if (hp) {
    const o = hp.o;
    // backstab: attacker is behind the victim's facing direction
    const vf = viewDir(o.yaw, 0);
    const toAtt = { x: p.move.pos.x - o.move.pos.x, z: p.move.pos.z - o.move.pos.z }; const l = Math.hypot(toAtt.x, toAtt.z) || 1;
    const back = (vf.x * toAtt.x + vf.z * toAtt.z) / l < -0.4;
    const dmg = heavy ? (back ? 180 : 65) : (back ? 90 : (sim.time - p.lastShot < 0.5 ? 25 : 40));
    applyDamage(sim, o, p, dmg, WEAPONS.knife.armorPen, HitGroup.Chest, 'knife', {});
  }
  sim.emit({ e: 'melee', p: p.id, hit: !!hitPlayer, heavy });
}

export interface DamageOpts { wallbang?: boolean; smoke?: boolean; ignoreArmor?: boolean; ignoreFF?: boolean; noReward?: boolean; origin?: Vec3; utility?: boolean }

export function applyDamage(sim: MatchSim, victim: SimPlayer, attacker: SimPlayer, raw: number, armorPen: number, group: number, weapon: string, opts: DamageOpts) {
  if (!victim.alive || raw <= 0) return;
  if (sim.time < victim.spawnProtectUntil && attacker !== victim) return;
  const teammate = attacker !== victim && !sim.isEnemy(attacker, victim);
  if (teammate && !opts.ignoreFF) {
    if (!sim.cfg.friendlyFire || sim.phase === 'freeze') return;
    raw *= opts.utility ? 0.5 : 0.33;
  }
  let health = raw;
  const armored = !opts.ignoreArmor && victim.armor > 0 && (group === HitGroup.Head ? victim.helmet : group !== HitGroup.Legs);
  if (armored) {
    health = raw * armorPen;
    let armorDmg = (raw - health) * 0.5;
    if (armorDmg > victim.armor) { health += (armorDmg - victim.armor) * 2; armorDmg = victim.armor; }
    victim.armor = Math.max(0, Math.round(victim.armor - armorDmg));
    if (victim.armor === 0) victim.helmet = false;
  }
  const dmg = Math.max(1, Math.round(health));
  const dealt = Math.min(dmg, victim.health);
  victim.health -= dmg;
  victim.lastDamageTime = sim.time;
  if (attacker !== victim) {
    victim.lastAttacker = attacker.id;
    if (!teammate) {
      attacker.stats.damage += dealt;
      if (opts.utility) attacker.stats.utilDamage += dealt;
      attacker.damageDealt.set(victim.id, (attacker.damageDealt.get(victim.id) ?? 0) + dealt);
    }
  }
  const from = opts.origin ?? attacker.move.pos;
  sim.emit({ e: 'hurt', v: victim.id, a: attacker.id, dmg: dealt, hg: group, from: [r2(from.x), r2(from.y), r2(from.z)] });
  // aim punch (flinch) for the victim
  if (group !== 0) { victim.recoilPitch += Math.min(2.5, dmg * 0.04); }
  if (victim.health <= 0) killPlayer(sim, victim, attacker, weapon, { headshot: group === HitGroup.Head, wallbang: opts.wallbang, smoke: opts.smoke, noReward: opts.noReward });
}

export function killPlayer(sim: MatchSim, victim: SimPlayer, attacker: SimPlayer, weapon: string, o: { headshot?: boolean; wallbang?: boolean; smoke?: boolean; suicide?: boolean; noReward?: boolean }) {
  if (!victim.alive) return;
  victim.alive = false; victim.health = 0; victim.diedAt = sim.time; victim.deathPos = { ...victim.move.pos }; victim.killedBy = attacker.id;
  victim.stats.deaths++; victim.plantStart = 0; victim.pinPulled = false;
  if (victim.defuseStart) { victim.defuseStart = 0; sim.bomb.defuser = -1; }
  // drop loot
  sim.dropBomb(victim);
  if (sim.cfg.mode !== 'deathmatch') { if (victim.primary) sim.dropWeapon(victim, 'primary'); else if (victim.secondary) sim.dropWeapon(victim, 'secondary'); }
  victim.grenades = [];
  if (sim.cfg.mode !== 'practice') { victim.primary = undefined; victim.secondary = undefined; }
  victim.kit = false;
  const suicide = o.suicide || attacker === victim;
  const teamkill = !suicide && !sim.isEnemy(attacker, victim);
  if (!suicide) {
    if (teamkill) { attacker.stats.kills--; attacker.stats.score -= 2; sim.giveMoney(attacker, ECONOMY.teamKillPenalty, 'Team kill'); }
    else {
      attacker.stats.kills++; attacker.stats.roundKills++; attacker.stats.score += 2;
      if (o.headshot) attacker.stats.hsKills++;
      attacker.stats.weaponKills[weapon] = (attacker.stats.weaponKills[weapon] ?? 0) + 1;
      const reward = WEAPONS[weapon]?.killReward ?? (GRENADES as any)[weapon]?.killReward ?? 300;
      if (!o.noReward) sim.giveMoney(attacker, sim.cfg.mode === 'casual' ? Math.round(reward / 2) : reward, `Kill with ${WEAPONS[weapon]?.name ?? weapon}`);
      sim.roundKills.push({ killer: attacker.id, victim: victim.id, time: sim.time });
    }
  } else if (sim.isRoundMode) victim.stats.score -= 1;
  // assists: >40 damage from another enemy, or flash assist
  let assister = -1; let flashAssist = false;
  for (const p of sim.players.values()) {
    if (p === attacker || p === victim || !sim.isEnemy(p, victim)) continue;
    if ((p.damageDealt.get(victim.id) ?? 0) > 40) { assister = p.id; break; }
  }
  if (assister === -1 && (victim as any).flashedBy !== undefined && sim.time < victim.flashStart + victim.flashDur) {
    const fb = sim.players.get((victim as any).flashedBy);
    if (fb && fb !== attacker && sim.isEnemy(fb, victim)) { assister = fb.id; flashAssist = true; }
  }
  if (assister !== -1) { const a = sim.players.get(assister)!; a.stats.assists++; a.stats.score += 1; }
  sim.emit({ e: 'kill', k: attacker.id, v: victim.id, a: assister, w: weapon, hs: !!o.headshot, wb: !!o.wallbang, fa: flashAssist, smoke: !!o.smoke, noscope: WEAPONS[weapon]?.category === 'sniper' && attacker.scope === 0 });
  sim.bots.get(victim.id)?.onDeath();
  for (const b of sim.bots.values()) b.onKill(attacker.id, victim.id);
  sim.checkRoundEnd();
}

// ------------------------------------------------------------------------------------------ grenades
function throwGrenade(sim: MatchSim, p: SimPlayer, type: GrenadeType, strength: number) {
  const idx = p.grenades.indexOf(type);
  if (idx < 0) return;
  p.grenades.splice(idx, 1);
  let pitch = p.pitch;
  pitch = pitch + 10 * DEG * (1 - Math.abs(pitch) / (Math.PI / 2));
  const dir = viewDir(p.yaw, pitch);
  const speed = 17.1 * (0.3 + 0.7 * strength);
  const eye = eyePos(p.move);
  let start = { x: eye.x + dir.x * 0.3, y: eye.y - 0.05 + dir.y * 0.3, z: eye.z + dir.z * 0.3 };
  if (!sim.world.lineOfSight(eye, start)) start = { ...eye };
  sim.projectiles.push({ id: sim.nextId++, type, owner: p.id, team: p.team, pos: start, vel: { x: dir.x * speed + p.move.vel.x * 1.1, y: dir.y * speed + p.move.vel.y * 0.5, z: dir.z * speed + p.move.vel.z * 1.1 }, born: sim.time, resting: 0, bounces: 0, done: false });
  sim.emit({ e: 'throw', p: p.id, g: type });
  sim.bots.forEach((b) => b.onGrenadeThrown?.(p.id, type));
  p.grenadeSel = clamp(p.grenadeSel, 0, Math.max(0, p.grenades.length - 1));
  if (!p.grenades.length) sim.switchToBest(p);
  else p.equipEnd = sim.time + 0.6;
  p.nextAttack = sim.time + 0.5;
}

/** Predicts a grenade's path (used for practice-mode trajectory preview and bot utility planning). */
export function simulateGrenadePath(sim: MatchSim, start: Vec3, vel: Vec3, maxTime = 3): Vec3[] {
  const pts: Vec3[] = [{ ...start }]; const pos = { ...start }, v = { ...vel }; const dt = 1 / 64;
  for (let t = 0; t < maxTime; t += dt) {
    if (!stepNade(sim, pos, v, dt, null)) { pts.push({ ...pos }); if (Math.hypot(v.x, v.y, v.z) < 0.3) break; }
    if (Math.round(t / dt) % 3 === 0) pts.push({ ...pos });
  }
  return pts;
}

/** Moves a grenade one step with bounce response. Returns false on collision this step. */
function stepNade(sim: MatchSim, pos: Vec3, vel: Vec3, dt: number, onHit: ((n: Vec3, speed: number) => void) | null): boolean {
  vel.y -= NADE_GRAVITY * dt;
  const d = { x: vel.x * dt, y: vel.y * dt, z: vel.z * dt };
  const len = Math.hypot(d.x, d.y, d.z);
  if (len < 1e-6) return true;
  const dir = { x: d.x / len, y: d.y / len, z: d.z / len };
  const hit = sim.world.raycast(pos, dir, len + 0.06);
  if (!hit) { pos.x += d.x; pos.y += d.y; pos.z += d.z; return true; }
  const n = hit.normal;
  pos.x = hit.point.x + n.x * 0.06; pos.y = hit.point.y + n.y * 0.06; pos.z = hit.point.z + n.z * 0.06;
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  const vn = vel.x * n.x + vel.y * n.y + vel.z * n.z;
  vel.x -= 1.45 * vn * n.x; vel.y -= 1.45 * vn * n.y; vel.z -= 1.45 * vn * n.z;
  const fr = n.y > 0.7 ? 0.7 : 0.85; vel.x *= fr; vel.z *= fr; if (n.y > 0.7) vel.y *= 0.8;
  onHit?.(n, speed);
  return false;
}

export function updateProjectiles(sim: MatchSim, dt: number) {
  for (const n of sim.projectiles) {
    if (n.done) continue;
    const age = sim.time - n.born;
    if (n.resting === 0) {
      for (let s = 0; s < 2; s++) {
        stepNade(sim, n.pos, n.vel, dt / 2, (normal, speed) => {
          n.bounces++;
          if (speed > 2) sim.emit({ e: 'bounce', pos: [r2(n.pos.x), r2(n.pos.y), r2(n.pos.z)], g: n.type });
          if ((n.type === 'molotov' || n.type === 'incendiary') && normal.y > 0.7) detonate(sim, n);
          if (normal.y > 0.7 && Math.hypot(n.vel.x, n.vel.y, n.vel.z) < 0.6) { n.resting = sim.time; n.vel = { x: 0, y: 0, z: 0 }; }
        });
        if (n.done || n.resting) break;
      }
    }
    if (n.done) continue;
    const fuse = GRENADES[n.type].fuse;
    if ((n.type === 'he' || n.type === 'flash') && age >= fuse) detonate(sim, n);
    else if (n.type === 'smoke' && ((n.resting && sim.time - n.resting > 0.2 && age > 1.2) || age > 6)) detonate(sim, n);
    else if ((n.type === 'molotov' || n.type === 'incendiary') && age >= fuse) detonate(sim, n);
    else if (n.type === 'decoy' && (n.resting || age > 3)) {
      if (n.nextDecoy === undefined) { n.nextDecoy = sim.time + 0.5; const o = sim.players.get(n.owner); n.decoyWeapon = o?.primary?.def ?? o?.secondary?.def ?? 'vx9'; }
      if (sim.time >= n.nextDecoy) {
        n.nextDecoy = sim.time + 0.4 + sim.rng() * 1.6;
        const shots = 1 + Math.floor(sim.rng() * 4);
        for (let i = 0; i < shots; i++) sim.emit({ e: 'shot', p: -n.id, w: n.decoyWeapon!, o: [r2(n.pos.x), r2(n.pos.y + 0.1), r2(n.pos.z)], hits: [], s: false });
        sim.sound({ pos: { ...n.pos }, kind: 'shot', player: -1, team: n.team, radius: 55 });
      }
      if (age > 15) { detonate(sim, n); }
    }
  }
  sim.projectiles = sim.projectiles.filter((n) => !n.done);
  sim.smokes = sim.smokes.filter((s) => s.end > sim.time);
}

function detonate(sim: MatchSim, n: { id: number; type: GrenadeType; owner: number; team: Team; pos: Vec3; done: boolean }) {
  n.done = true;
  const owner = sim.players.get(n.owner);
  const pos = { ...n.pos };
  sim.emit({ e: 'detonate', g: n.type, pos: [r2(pos.x), r2(pos.y), r2(pos.z)], id: n.id });
  sim.sound({ pos, kind: 'nade', player: n.owner, team: n.team, radius: n.type === 'smoke' || n.type === 'decoy' ? 25 : 50 });
  if (n.type === 'he') {
    for (const p of sim.players.values()) {
      if (!p.alive) continue;
      const c = { x: p.move.pos.x, y: p.move.pos.y + 1.0, z: p.move.pos.z };
      const d = vdist(pos, c);
      if (d > HE_RADIUS) continue;
      if (!sim.world.lineOfSight({ x: pos.x, y: pos.y + 0.15, z: pos.z }, c)) continue;
      const dmg = HE_DAMAGE * Math.pow(1 - d / HE_RADIUS, 1.3);
      if (owner) applyDamage(sim, p, owner, dmg, 0.5, HitGroup.Chest, 'he', { utility: true, origin: pos });
    }
  } else if (n.type === 'flash') {
    for (const p of sim.players.values()) {
      if (!p.alive) continue;
      const eye = eyePos(p.move);
      const fp = { x: pos.x, y: pos.y + 0.1, z: pos.z };
      const d = vdist(eye, fp);
      if (d > 45 || !sim.world.lineOfSight(fp, eye) || smokeBlocks(sim, fp, eye)) continue;
      const vd = viewDir(p.yaw, p.pitch);
      const to = { x: (fp.x - eye.x) / d, y: (fp.y - eye.y) / d, z: (fp.z - eye.z) / d };
      const dot = vd.x * to.x + vd.y * to.y + vd.z * to.z;
      const facing = dot > 0.8 ? 1 : dot > 0.3 ? 0.75 : dot > -0.3 ? 0.45 : 0.18;
      const distF = clamp(1.15 - d / 32, 0.15, 1);
      const dur = 4.9 * facing * distF;
      if (dur < 0.35) continue;
      const remaining = Math.max(0, p.flashStart + p.flashDur - sim.time);
      if (dur > remaining) { p.flashStart = sim.time; p.flashDur = dur; }
      (p as any).flashedBy = n.owner;
      if (owner && sim.isEnemy(owner, p) && dur > 1.2) owner.stats.flashed++;
      sim.emit({ e: 'flashed', v: p.id, dur: r2(dur), a: n.owner });
      sim.bots.get(p.id)?.onFlashed(dur);
    }
  } else if (n.type === 'smoke') {
    sim.smokes.push({ id: n.id, pos: { x: pos.x, y: pos.y + 1.2, z: pos.z }, start: sim.time, end: sim.time + SMOKE_DURATION, radius: SMOKE_RADIUS });
    for (const f of sim.fires) if (vdist(f.pos, pos) < SMOKE_RADIUS + f.radius * 0.6) f.end = sim.time; // smoke extinguishes fire
    sim.fires = sim.fires.filter((f) => f.end > sim.time);
  } else if (n.type === 'molotov' || n.type === 'incendiary') {
    const down = sim.world.raycast(pos, { x: 0, y: -1, z: 0 }, 3.5);
    if (!down) return; // airburst too high: fizzles
    const fpos = { x: down.point.x, y: down.point.y + 0.02, z: down.point.z };
    if (sim.smokes.some((s) => vdist(s.pos, fpos) < s.radius + 0.5)) return; // extinguished by smoke
    sim.fires.push({ id: n.id, pos: fpos, start: sim.time, end: sim.time + FIRE_DURATION, radius: FIRE_RADIUS, owner: n.owner, team: n.team, nextDamage: sim.time });
  } else if (n.type === 'decoy') {
    for (const p of sim.players.values()) if (p.alive && vdist(p.move.pos, pos) < 1.5 && owner) applyDamage(sim, p, owner, 5, 1, 0, 'decoy', { utility: true, origin: pos });
  }
}

export function updateFires(sim: MatchSim, dt: number) {
  for (const f of sim.fires) {
    const age = sim.time - f.start;
    f.radius = Math.min(FIRE_RADIUS, 1.4 + age * 3);
    if (sim.time < f.nextDamage) continue;
    f.nextDamage = sim.time + 0.2;
    const owner = sim.players.get(f.owner);
    for (const p of sim.players.values()) {
      if (!p.alive) continue;
      if (Math.hypot(p.move.pos.x - f.pos.x, p.move.pos.z - f.pos.z) > f.radius || Math.abs(p.move.pos.y - f.pos.y) > 1.3) continue;
      if (owner) applyDamage(sim, p, owner, 7, 1, 0, f.team === Team.T ? 'molotov' : 'incendiary', { ignoreArmor: true, utility: true, origin: f.pos });
      else applyDamage(sim, p, p, 7, 1, 0, 'molotov', { ignoreArmor: true });
    }
  }
  sim.fires = sim.fires.filter((f) => f.end > sim.time);
}

/** True when a sight line passes through enough smoke to be opaque. */
export function smokeBlocks(sim: MatchSim, a: Vec3, b: Vec3): boolean {
  for (const s of sim.smokes) {
    const age = sim.time - s.start; const remaining = s.end - sim.time;
    const r = s.radius * Math.min(1, age / 1.2) * Math.min(1, remaining / 1.5 + 0.3);
    if (r > 0.5 && segmentSphereLength(a, b, s.pos, r) > 0.9) return true;
  }
  return false;
}
