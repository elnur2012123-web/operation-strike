import { BotDifficulty } from '../sim/types';

/** Everything that differs between bot skill levels lives here. */
export interface BotProfile {
  reaction: number;      // seconds from first sight to first shot decision
  aimSpeed: number;      // max view turn rate deg/s
  aimError: number;      // initial angular error deg (decays while tracking)
  trackDecay: number;    // how fast error shrinks (1/s)
  fov: number;           // vision cone degrees
  visionRange: number;   // meters
  hearing: number;       // multiplier on sound radii
  sprayControl: number;  // 0..1 fraction of recoil compensated
  headshot: number;      // probability of aiming at head
  utility: number;       // 0..1 chance to use grenades in good situations
  coordination: number;  // 0..1 team play (waiting for teammates, splits, trades, callouts)
  counterStrafe: boolean; strafe: boolean; walkWhenClose: boolean;
  fireTolerance: number; // allowed aim error multiple before shooting
  rotateDelay: number;   // seconds before reacting to rotation calls
  buySmart: boolean;
}

export const PROFILES: Record<BotDifficulty, BotProfile> = {
  1: { reaction: 0.95, aimSpeed: 110, aimError: 9, trackDecay: 0.6, fov: 90, visionRange: 40, hearing: 0.35, sprayControl: 0, headshot: 0.03, utility: 0, coordination: 0.05, counterStrafe: false, strafe: false, walkWhenClose: false, fireTolerance: 3.5, rotateDelay: 12, buySmart: false },
  2: { reaction: 0.65, aimSpeed: 170, aimError: 6, trackDecay: 0.9, fov: 100, visionRange: 55, hearing: 0.55, sprayControl: 0.2, headshot: 0.1, utility: 0.2, coordination: 0.3, counterStrafe: false, strafe: false, walkWhenClose: false, fireTolerance: 2.5, rotateDelay: 8, buySmart: true },
  3: { reaction: 0.42, aimSpeed: 260, aimError: 3.8, trackDecay: 1.4, fov: 110, visionRange: 75, hearing: 0.8, sprayControl: 0.5, headshot: 0.25, utility: 0.5, coordination: 0.6, counterStrafe: true, strafe: true, walkWhenClose: false, fireTolerance: 1.8, rotateDelay: 5, buySmart: true },
  4: { reaction: 0.28, aimSpeed: 400, aimError: 2.2, trackDecay: 2.2, fov: 120, visionRange: 90, hearing: 1.0, sprayControl: 0.75, headshot: 0.45, utility: 0.8, coordination: 0.85, counterStrafe: true, strafe: true, walkWhenClose: true, fireTolerance: 1.4, rotateDelay: 3, buySmart: true },
  5: { reaction: 0.19, aimSpeed: 560, aimError: 1.3, trackDecay: 3.2, fov: 125, visionRange: 110, hearing: 1.15, sprayControl: 0.92, headshot: 0.62, utility: 1.0, coordination: 1.0, counterStrafe: true, strafe: true, walkWhenClose: true, fireTolerance: 1.15, rotateDelay: 1.5, buySmart: true },
};

export const BOT_NAMES = ['Viper', 'Ghost', 'Nomad', 'Raven', 'Sable', 'Kestrel', 'Onyx', 'Drift', 'Havoc', 'Mako', 'Talon', 'Jinx', 'Rook', 'Wraith', 'Cobalt', 'Ember', 'Fang', 'Halo', 'Lynx', 'Quill', 'Rogue', 'Shade', 'Tundra', 'Vandal'];
