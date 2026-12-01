/** Global simulation constants. Distances in meters, time in seconds. Values tuned to classic tactical-FPS feel. */
export const TICK_RATE = 64;
export const TICK_DT = 1 / TICK_RATE;
export const SNAPSHOT_RATE = 32;

export const PLAYER_RADIUS = 0.4;       // half-width of the player box (0.8m wide)
export const PLAYER_HEIGHT = 1.83;
export const PLAYER_CROUCH_HEIGHT = 1.37;
export const EYE_HEIGHT = 1.63;
export const EYE_HEIGHT_CROUCH = 1.17;
export const STEP_HEIGHT = 0.46;

export const GRAVITY = 20.32;           // 800 u/s^2
export const JUMP_VELOCITY = 7.67;      // ~1.45m apex
export const FRICTION = 5.2;
export const STOP_SPEED = 2.03;
export const ACCELERATE = 5.5;
export const AIR_ACCELERATE = 12;
export const AIR_WISH_CAP = 0.762;      // 30u/s air speed cap (enables strafe control, not bhop abuse)
export const WALK_FACTOR = 0.52;
export const CROUCH_FACTOR = 0.34;
export const CROUCH_SPEED = 8;          // crouch transition per second (1/0.125s)
export const MAX_VELOCITY = 35;
export const LANDING_SLOWDOWN = 0.6;    // fraction of speed kept on heavy landing
export const FALL_DAMAGE_SPEED = 13.2;  // m/s impact before fall damage starts

export const enum Team { None = 0, T = 1, CT = 2, Spectator = 3 }
export const TEAM_NAMES: Record<number, string> = { 0: 'Unassigned', 1: 'Insurgents', 2: 'Task Force', 3: 'Spectator' };
export const TEAM_SHORT: Record<number, string> = { 0: '-', 1: 'T', 2: 'CT', 3: 'SPEC' };
export const otherTeam = (t: Team): Team => (t === Team.T ? Team.CT : t === Team.CT ? Team.T : t);

/** Input button bitmask. */
export const BTN = {
  FORWARD: 1, BACK: 2, LEFT: 4, RIGHT: 8, JUMP: 16, CROUCH: 32, WALK: 64,
  ATTACK: 128, ATTACK2: 256, RELOAD: 512, USE: 1024, INSPECT: 2048,
} as const;

export const ECONOMY = {
  startMoney: 800, maxMoney: 16000, practiceMoney: 16000,
  winElimination: 3250, winBomb: 3500, winDefuse: 3500, winTime: 3250,
  lossBonus: [1400, 1900, 2400, 2900, 3400],
  plantBonus: 800, // added to each T when bomb planted but round lost (team loss bonus extra)
  planterReward: 300, defuserReward: 300,
  teamKillPenalty: -300,
};

export const BOMB = {
  plantTime: 3.2, timer: 40, defuseTime: 10, defuseTimeKit: 5,
  defuseRange: 1.6, damage: 500, radius: 22,
};

export const ROUND = { freezeTime: 12, buyTime: 20, roundTime: 115, endDelay: 6, warmup: 0, halftimeDelay: 10 };
