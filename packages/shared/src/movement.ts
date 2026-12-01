import {
  ACCELERATE, AIR_ACCELERATE, AIR_WISH_CAP, BTN, CROUCH_FACTOR, CROUCH_SPEED, EYE_HEIGHT, EYE_HEIGHT_CROUCH, FALL_DAMAGE_SPEED,
  FRICTION, GRAVITY, JUMP_VELOCITY, MAX_VELOCITY, PLAYER_CROUCH_HEIGHT, PLAYER_HEIGHT, PLAYER_RADIUS, STEP_HEIGHT, STOP_SPEED, WALK_FACTOR,
} from './constants';
import { AABB, Vec3, lerp } from './math';
import { World } from './world';

/** Per-tick player input. Produced by the client (or bot brain), consumed by the authoritative simulation. */
export interface UserCmd {
  seq: number;
  buttons: number;
  yaw: number;
  pitch: number;
  /** Weapon slot requested this tick (0 = no change). 1 primary 2 secondary 3 melee 4 grenade cycle 5 bomb */
  slot: number;
  /** Specific grenade selection when slot === 4 (index into grenade list, -1 = cycle). */
  sub?: number;
  /** Client interpolation time (server tick, fractional) — used for lag compensation. */
  interpTick?: number;
}

export interface MoveState {
  pos: Vec3;      // feet position (box bottom center)
  vel: Vec3;
  onGround: boolean;
  duck: number;   // 0 standing .. 1 fully crouched
  ducking: boolean;
  jumpHeld: boolean;
  landImpact: number; // m/s of the last landing (for fall damage / effects)
  stepAccum: number;  // distance accumulator for footsteps
  footstep: boolean;  // set true on the tick a loud footstep is produced
}

export const newMoveState = (pos: Vec3): MoveState => ({ pos: { ...pos }, vel: { x: 0, y: 0, z: 0 }, onGround: false, duck: 0, ducking: false, jumpHeld: false, landImpact: 0, stepAccum: 0, footstep: false });
export const cloneMove = (m: MoveState): MoveState => ({ ...m, pos: { ...m.pos }, vel: { ...m.vel } });

export const playerHeight = (m: MoveState) => lerp(PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, m.duck);
export const eyeHeight = (m: MoveState) => lerp(EYE_HEIGHT, EYE_HEIGHT_CROUCH, m.duck);
export const eyePos = (m: MoveState): Vec3 => ({ x: m.pos.x, y: m.pos.y + eyeHeight(m), z: m.pos.z });
export function playerBox(pos: Vec3, h: number, r = PLAYER_RADIUS): AABB {
  return { min: { x: pos.x - r, y: pos.y, z: pos.z - r }, max: { x: pos.x + r, y: pos.y + h, z: pos.z + r } };
}

const tmp: any[] = [];

/** Moves the box along one axis and resolves penetration. Returns true if blocked. */
function moveAxis(world: World, m: MoveState, h: number, axis: 'x' | 'y' | 'z', delta: number): boolean {
  if (delta === 0) return false;
  m.pos[axis] += delta;
  const box = playerBox(m.pos, h);
  const hits = world.query(box, tmp);
  if (hits.length === 0) return false;
  for (const b of hits) {
    if (delta > 0) m.pos[axis] = Math.min(m.pos[axis], b.min[axis] - (axis === 'y' ? h : PLAYER_RADIUS) - 1e-4);
    else m.pos[axis] = Math.max(m.pos[axis], b.max[axis] + (axis === 'y' ? 0 : PLAYER_RADIUS) + 1e-4);
  }
  return true;
}

function tryHorizontal(world: World, m: MoveState, h: number, dx: number, dz: number): { bx: boolean; bz: boolean } {
  const bx = moveAxis(world, m, h, 'x', dx);
  const bz = moveAxis(world, m, h, 'z', dz);
  return { bx, bz };
}

/**
 * Deterministic classic-FPS movement step: ground friction + acceleration, air strafing, crouch, walk,
 * jump, gravity, step-up for stairs. Identical code runs for client prediction and server authority.
 */
export function stepMovement(world: World, m: MoveState, cmd: UserCmd, maxSpeed: number, dt: number) {
  const b = cmd.buttons;
  m.footstep = false;
  m.landImpact = 0;
  // resolve vertical overlap with moving platforms / slight penetrations: lift onto the surface
  {
    const hits = world.query(playerBox(m.pos, playerHeight(m)), tmp);
    for (const b of hits) {
      const dyn = (b as any).elev !== undefined;
      if ((b.max.y - m.pos.y > 0 && b.max.y - m.pos.y < STEP_HEIGHT) || dyn) { m.pos.y = b.max.y + 1e-4; if (m.vel.y < 0) m.vel.y = 0; m.onGround = true; }
    }
  }

  // --- Crouch (check headroom before standing up) ---
  const wantDuck = (b & BTN.CROUCH) !== 0;
  if (wantDuck) m.duck = Math.min(1, m.duck + CROUCH_SPEED * dt);
  else if (m.duck > 0) {
    const next = Math.max(0, m.duck - CROUCH_SPEED * dt);
    if (world.boxFree(playerBox(m.pos, lerp(PLAYER_HEIGHT, PLAYER_CROUCH_HEIGHT, next)))) m.duck = next;
  }
  m.ducking = m.duck > 0.5;
  const h = playerHeight(m);

  // --- Wish direction from yaw (yaw=0 looks -Z) ---
  let fwd = 0, side = 0;
  if (b & BTN.FORWARD) fwd += 1; if (b & BTN.BACK) fwd -= 1;
  if (b & BTN.RIGHT) side += 1; if (b & BTN.LEFT) side -= 1;
  const sy = Math.sin(cmd.yaw), cy = Math.cos(cmd.yaw);
  let wx = -sy * fwd + cy * side, wz = -cy * fwd - sy * side;
  const wl = Math.hypot(wx, wz);
  if (wl > 0) { wx /= wl; wz /= wl; }
  let wishSpeed = wl > 0 ? maxSpeed : 0;
  if (m.ducking && m.onGround) wishSpeed *= CROUCH_FACTOR;
  else if (b & BTN.WALK) wishSpeed *= WALK_FACTOR;

  // --- Jump ---
  const jumpPressed = (b & BTN.JUMP) !== 0;
  if (m.onGround && jumpPressed && !m.jumpHeld) {
    m.vel.y = JUMP_VELOCITY;
    m.onGround = false;
    m.footstep = true;
  }
  m.jumpHeld = jumpPressed;

  if (m.onGround) {
    // friction
    const speed = Math.hypot(m.vel.x, m.vel.z);
    if (speed > 0.001) {
      const control = speed < STOP_SPEED ? STOP_SPEED : speed;
      const drop = control * FRICTION * dt;
      const ns = Math.max(0, speed - drop) / speed;
      m.vel.x *= ns; m.vel.z *= ns;
    } else { m.vel.x = 0; m.vel.z = 0; }
    accelerate(m, wx, wz, wishSpeed, ACCELERATE, dt);
  } else {
    accelerate(m, wx, wz, Math.min(wishSpeed, AIR_WISH_CAP), AIR_ACCELERATE, dt, wishSpeed);
    m.vel.y -= GRAVITY * dt;
  }
  // clamp
  m.vel.y = Math.max(-MAX_VELOCITY, Math.min(MAX_VELOCITY, m.vel.y));

  // --- Horizontal move with step-up ---
  const dx = m.vel.x * dt, dz = m.vel.z * dt;
  const start = { ...m.pos };
  const r = tryHorizontal(world, m, h, dx, dz);
  if ((r.bx || r.bz) && m.onGround) {
    const blocked = { ...m.pos };
    // retry from start lifted by step height
    m.pos = { ...start };
    const up = !moveAxis(world, m, h, 'y', STEP_HEIGHT);
    if (up) {
      const r2 = tryHorizontal(world, m, h, dx, dz);
      moveAxis(world, m, h, 'y', -STEP_HEIGHT - 0.01);
      const gained = Math.hypot(m.pos.x - start.x, m.pos.z - start.z) - Math.hypot(blocked.x - start.x, blocked.z - start.z);
      if (gained > 1e-4) { if (r2.bx) m.vel.x = 0; if (r2.bz) m.vel.z = 0; }
      else { m.pos = blocked; if (r.bx) m.vel.x = 0; if (r.bz) m.vel.z = 0; }
    } else { m.pos = blocked; if (r.bx) m.vel.x = 0; if (r.bz) m.vel.z = 0; }
  } else { if (r.bx) m.vel.x = 0; if (r.bz) m.vel.z = 0; }

  // --- Vertical ---
  const fallingSpeed = -m.vel.y;
  if (m.onGround) {
    // stick to ground when walking down stairs
    const before = m.pos.y;
    const hitDown = moveAxis(world, m, h, 'y', -STEP_HEIGHT - 0.02);
    if (!hitDown) { m.pos.y = before; m.onGround = false; }
    else m.vel.y = 0;
  } else {
    const blocked = moveAxis(world, m, h, 'y', m.vel.y * dt);
    if (blocked) {
      if (m.vel.y < 0) {
        m.onGround = true;
        m.landImpact = fallingSpeed;
        if (fallingSpeed > 6) { m.footstep = true; const keep = fallingSpeed > 9 ? 0.6 : 0.85; m.vel.x *= keep; m.vel.z *= keep; }
      }
      m.vel.y = 0;
    }
  }

  // Footsteps: running (not walking/crouching) above ~ 60% knife speed produces audible steps
  const hs = Math.hypot(m.vel.x, m.vel.z);
  if (m.onGround) {
    m.stepAccum += hs * dt;
    if (m.stepAccum > 2.1) { m.stepAccum = 0; if (hs > 3.4 && !(b & BTN.WALK) && !m.ducking) m.footstep = true; }
  }
}

function accelerate(m: MoveState, wx: number, wz: number, wishSpeed: number, accel: number, dt: number, rawWish = wishSpeed) {
  if (wishSpeed <= 0) return;
  const current = m.vel.x * wx + m.vel.z * wz;
  const add = wishSpeed - current;
  if (add <= 0) return;
  let acc = accel * dt * rawWish;
  if (acc > add) acc = add;
  m.vel.x += acc * wx; m.vel.z += acc * wz;
}

export const fallDamage = (impact: number) => (impact > FALL_DAMAGE_SPEED ? Math.round((impact - FALL_DAMAGE_SPEED) * 9) : 0);
