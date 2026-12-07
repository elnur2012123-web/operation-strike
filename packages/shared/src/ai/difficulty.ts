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

/**
 * Tuned to stay within human limits: even the hardest level needs ~0.3 s to react to an
 * unexpected enemy (pro players measure 0.2–0.25 s for a simple visual stimulus, more to find and
 * flick to a target), turns at a speed a mouse hand can manage, and never sees or hears more than a
 * player would (field of view at most ~110°, hearing never above the real sound radius).
 */
export const PROFILES: Record<BotDifficulty, BotProfile> = {
  1: { reaction: 1.0, aimSpeed: 100, aimError: 9, trackDecay: 0.6, fov: 90, visionRange: 40, hearing: 0.35, sprayControl: 0, headshot: 0.03, utility: 0, coordination: 0.05, counterStrafe: false, strafe: false, walkWhenClose: false, fireTolerance: 3.5, rotateDelay: 12, buySmart: false },
  2: { reaction: 0.72, aimSpeed: 150, aimError: 6.5, trackDecay: 0.8, fov: 95, visionRange: 55, hearing: 0.55, sprayControl: 0.2, headshot: 0.08, utility: 0.2, coordination: 0.3, counterStrafe: false, strafe: false, walkWhenClose: false, fireTolerance: 2.5, rotateDelay: 8, buySmart: true },
  3: { reaction: 0.52, aimSpeed: 210, aimError: 4.6, trackDecay: 1.1, fov: 100, visionRange: 70, hearing: 0.75, sprayControl: 0.45, headshot: 0.18, utility: 0.5, coordination: 0.6, counterStrafe: true, strafe: true, walkWhenClose: false, fireTolerance: 1.9, rotateDelay: 5, buySmart: true },
  4: { reaction: 0.4, aimSpeed: 290, aimError: 3.2, trackDecay: 1.5, fov: 105, visionRange: 85, hearing: 0.9, sprayControl: 0.65, headshot: 0.32, utility: 0.8, coordination: 0.85, counterStrafe: true, strafe: true, walkWhenClose: true, fireTolerance: 1.5, rotateDelay: 3, buySmart: true },
  5: { reaction: 0.32, aimSpeed: 360, aimError: 2.4, trackDecay: 2.0, fov: 110, visionRange: 100, hearing: 1.0, sprayControl: 0.8, headshot: 0.45, utility: 1.0, coordination: 1.0, counterStrafe: true, strafe: true, walkWhenClose: true, fireTolerance: 1.25, rotateDelay: 1.5, buySmart: true },
};

/** Fastest a bot may ever react to a newly seen enemy, whatever the level or situation (seconds). */
export const MIN_REACTION = 0.2;

export const BOT_NAMES = ['Viper', 'Ghost', 'Nomad', 'Raven', 'Sable', 'Kestrel', 'Onyx', 'Drift', 'Havoc', 'Mako', 'Talon', 'Jinx', 'Rook', 'Wraith', 'Cobalt', 'Ember', 'Fang', 'Halo', 'Lynx', 'Quill', 'Rogue', 'Shade', 'Tundra', 'Vandal'];
