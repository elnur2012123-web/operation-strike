import { GameEvent, MatchConfig, RoundPhase } from './sim/types';
import { UserCmd } from './movement';
import { Team } from './constants';

/** Player flags in snapshots */
export const PF = { RELOADING: 1, SCOPED: 2, PLANTING: 4, DEFUSING: 8, BOT: 16, HAS_BOMB: 32, KIT: 64, FLASHED: 128, DISCONNECTED: 256, PIN: 512, WALKING: 1024 } as const;

export interface PlayerSnap {
  id: number; tm: Team; a: 0 | 1; p: [number, number, number]; y: number; pi: number; d: number; w: string; f: number;
  h: number; ar: number; hm: 0 | 1; mo: number; vx: number; vz: number;
}
export interface SelfSnap {
  seq: number; mv: { p: [number, number, number]; v: [number, number, number]; g: 0 | 1; d: number; j: 0 | 1; s: number };
  slot: string; primary?: [string, number, number]; secondary?: [string, number, number]; nades: string[]; nadeSel: number; bomb: 0 | 1;
  hp: number; ar: number; hm: 0 | 1; kit: 0 | 1; money: number; reload: number; scope: number; flash: [number, number];
  recoil: [number, number]; plant: number; defuse: number; canBuy: 0 | 1; spec: number; equip: number; burst: 0 | 1; nextAttack: number;
}
export interface RoundSnap {
  phase: RoundPhase; timeLeft: number; num: number; sT: number; sCT: number;
  bomb: { s: string; p?: [number, number, number]; site: string; explodeIn: number; defuse: number; carrier: number };
  dmLeader?: number;
}
export interface Snapshot {
  t: 'snap'; tick: number; time: number; players: PlayerSnap[]; self?: SelfSnap; round: RoundSnap;
  nades: [number, string, number, number, number][]; smokes: [number, number, number, number, number, number][]; // id,x,y,z,radius,remaining
  fires: [number, number, number, number, number][]; items: [number, string, number, number, number][];
  events: GameEvent[];
}
export interface RosterEntry { id: number; name: string; team: Team; bot: boolean; accountId?: string; cos: any; stats: { k: number; d: number; a: number; dmg: number; hs: number; mvp: number; sc: number }; ping: number; connected: boolean; rank?: string }
export interface Welcome { t: 'welcome'; you: number; config: MatchConfig; roster: RosterEntry[]; tickRate: number; serverTick: number; matchId: string }

export type ClientMsg =
  | { t: 'cmds'; cmds: UserCmd[] }
  | { t: 'buy'; item: string }
  | { t: 'drop' }
  | { t: 'team'; team: Team }
  | { t: 'chat'; msg: string; team: boolean }
  | { t: 'radio'; msg: string }
  | { t: 'ping'; ts: number }
  | { t: 'practice'; action: string; arg?: any }
  | { t: 'cosmetics'; cos: any };

export type ServerMsg =
  | Welcome | Snapshot
  | { t: 'roster'; roster: RosterEntry[] }
  | { t: 'pong'; ts: number; serverTime: number }
  | { t: 'result'; result: any }
  | { t: 'error'; msg: string }
  | { t: 'kicked'; reason: string };
