import { Team } from '../constants';
import { Vec3 } from '../math';
import { MoveState, UserCmd } from '../movement';
import { GrenadeType } from '../weapons';

export type GameMode = 'competitive' | 'wingman' | 'casual' | 'deathmatch' | 'practice' | 'custom';
export type BotDifficulty = 1 | 2 | 3 | 4 | 5;
export const BOT_DIFFICULTY_NAMES = ['', 'Beginner', 'Easy', 'Normal', 'Hard', 'Expert'];

export interface MatchConfig {
  mode: GameMode; mapId: string; teamSize: number;
  maxRounds: number; overtime: boolean; friendlyFire: boolean;
  botDifficulty: BotDifficulty; fillBots: boolean;
  freezeTime: number; roundTime: number; buyTime: number; startMoney: number;
  infiniteAmmo: boolean; infiniteMoney: boolean; buyAnywhere: boolean; respawn: boolean; respawnDelay: number;
  dmDuration: number; objectives: boolean; botBehavior: 'normal' | 'static' | 'strafe';
  showImpacts: boolean; seed: number;
}

export function modePreset(mode: GameMode, mapId: string, over: Partial<MatchConfig> = {}): MatchConfig {
  const base: MatchConfig = {
    mode, mapId, teamSize: 5, maxRounds: 24, overtime: true, friendlyFire: true, botDifficulty: 3, fillBots: true,
    freezeTime: 12, roundTime: 115, buyTime: 20, startMoney: 800, infiniteAmmo: false, infiniteMoney: false, buyAnywhere: false,
    respawn: false, respawnDelay: 2, dmDuration: 600, objectives: true, botBehavior: 'normal', showImpacts: false, seed: (Math.random() * 2 ** 31) | 0,
  };
  const presets: Record<GameMode, Partial<MatchConfig>> = {
    competitive: {},
    wingman: { teamSize: 3, maxRounds: 16, freezeTime: 10, roundTime: 100 },
    casual: { maxRounds: 16, friendlyFire: false, overtime: false, freezeTime: 6, startMoney: 1000 },
    deathmatch: { teamSize: 8, friendlyFire: true, respawn: true, objectives: false, buyAnywhere: true, infiniteMoney: true, freezeTime: 3, dmDuration: 600 },
    practice: { teamSize: 5, friendlyFire: false, respawn: true, respawnDelay: 1, objectives: false, buyAnywhere: true, infiniteMoney: true, infiniteAmmo: true, freezeTime: 0, showImpacts: true, fillBots: false },
    custom: {},
  };
  return { ...base, ...presets[mode], ...over, mode, mapId };
}

export interface WeaponInst { def: string; clip: number; reserve: number; skin?: string }

export interface PlayerStats {
  kills: number; deaths: number; assists: number; damage: number; hsKills: number; mvps: number; score: number;
  utilDamage: number; flashed: number; roundKills: number; multiKills: [number, number, number, number]; plants: number; defuses: number;
  shotsFired: number; shotsHit: number; weaponKills: Record<string, number>;
}
export const newStats = (): PlayerStats => ({ kills: 0, deaths: 0, assists: 0, damage: 0, hsKills: 0, mvps: 0, score: 0, utilDamage: 0, flashed: 0, roundKills: 0, multiKills: [0, 0, 0, 0], plants: 0, defuses: 0, shotsFired: 0, shotsHit: 0, weaponKills: {} });

export type ActiveSlot = 'primary' | 'secondary' | 'melee' | 'grenade' | 'bomb';

/** Cosmetic loadout (validated server-side against inventory ownership). Purely visual. */
export interface Cosmetics { skins: Record<string, string>; knife?: string; knifeSkin?: string; charm?: string; stickers?: Record<string, string[]>; agent?: string }

export interface SimPlayer {
  id: number; name: string; team: Team; startTeam: Team; isBot: boolean; accountId?: string; connected: boolean;
  alive: boolean; health: number; armor: number; helmet: boolean; kit: boolean; money: number;
  move: MoveState; yaw: number; pitch: number;
  primary?: WeaponInst; secondary?: WeaponInst; grenades: GrenadeType[]; hasBomb: boolean;
  slot: ActiveSlot; grenadeSel: number; lastSlot: ActiveSlot;
  nextAttack: number; reloadEnd: number; equipEnd: number; shellReloading: boolean;
  recoilIndex: number; recoilPitch: number; recoilYaw: number; fireInacc: number; lastShot: number;
  burstMode: boolean; burstLeft: number; nextBurst: number; scope: number;
  prevButtons: number; pinPulled: boolean; throwStrength: number; throwAt: number;
  plantStart: number; defuseStart: number;
  flashStart: number; flashDur: number;
  stats: PlayerStats; damageDealt: Map<number, number>; // victim -> damage this round (assists)
  lastDamageTime: number; lastAttacker: number; diedAt: number; deathPos?: Vec3; killedBy?: number;
  cmdQueue: UserCmd[]; lastCmd: UserCmd; lastSeq: number;
  cosmetics: Cosmetics;
  history: { tick: number; x: number; y: number; z: number; duck: number; yaw: number; alive: boolean }[];
  spawnProtectUntil: number; afkSince: number;
  ping: number;
  botDifficulty?: BotDifficulty;
  /** anti-cheat bookkeeping */
  ac: { flags: number; badAngles: number; cmdOverflow: number };
}

export interface Projectile { id: number; type: GrenadeType; owner: number; team: Team; pos: Vec3; vel: Vec3; born: number; resting: number; bounces: number; done: boolean; nextDecoy?: number; decoyWeapon?: string }
export interface Smoke { id: number; pos: Vec3; start: number; end: number; radius: number }
export interface Fire { id: number; pos: Vec3; start: number; end: number; radius: number; owner: number; team: Team; nextDamage: number }
export interface GroundItem { id: number; weapon?: WeaponInst; bomb?: boolean; pos: Vec3; vel: Vec3; droppedAt: number; droppedBy: number }

export type RoundPhase = 'warmup' | 'freeze' | 'live' | 'planted' | 'over' | 'halftime' | 'ended';
export type RoundEndReason = 'elimination_t' | 'elimination_ct' | 'bomb_exploded' | 'bomb_defused' | 'time' | 'surrender' | 'dm_time';

export interface BombState {
  state: 'none' | 'carried' | 'dropped' | 'planted' | 'defused' | 'exploded';
  carrier: number; pos: Vec3; site: 'A' | 'B' | ''; plantedAt: number; explodeAt: number; defuser: number; defuseEnd: number;
}

export interface RoundRecord { num: number; winner: Team; reason: RoundEndReason; mvp: number }

export type GameEvent =
  | { e: 'shot'; p: number; w: string; o: [number, number, number]; hits: [number, number, number, number, number, number][]; s: boolean } // hits: end x,y,z, normal xyz
  | { e: 'kill'; k: number; v: number; a: number; w: string; hs: boolean; wb: boolean; fa: boolean; smoke: boolean; noscope: boolean }
  | { e: 'hurt'; v: number; a: number; dmg: number; hg: number; from: [number, number, number] }
  | { e: 'step'; p: number; pos: [number, number, number]; mat: string; land?: boolean }
  | { e: 'reload'; p: number; w: string }
  | { e: 'throw'; p: number; g: GrenadeType }
  | { e: 'bounce'; pos: [number, number, number]; g: GrenadeType }
  | { e: 'detonate'; g: GrenadeType; pos: [number, number, number]; id: number }
  | { e: 'flashed'; v: number; dur: number; a: number }
  | { e: 'bomb'; what: 'plant_start' | 'planted' | 'defuse_start' | 'defused' | 'exploded' | 'dropped' | 'pickup' | 'defuse_abort' | 'plant_abort'; p: number; site?: string; pos?: [number, number, number] }
  | { e: 'round_start'; num: number }
  | { e: 'round_end'; winner: Team; reason: RoundEndReason; mvp: number; scoreT: number; scoreCT: number }
  | { e: 'halftime' } | { e: 'match_end'; winner: Team }
  | { e: 'chat'; p: number; msg: string; team: boolean }
  | { e: 'radio'; p: number; msg: string }
  | { e: 'buy'; p: number; item: string }
  | { e: 'msg'; text: string; to?: number }
  | { e: 'melee'; p: number; hit: boolean; heavy: boolean }
  | { e: 'pickup'; p: number; w: string }
  | { e: 'money'; p: number; amount: number; reason: string };
