/** Persistent client settings (localStorage, synced to the account when logged in). */
export interface Settings {
  sensitivity: number; zoomSensitivity: number; invertY: boolean; fov: number;
  quality: 'low' | 'medium' | 'high'; shadows: boolean; renderScale: number; fpsLimit: number; vsync: boolean; fullscreen: boolean;
  textureQuality: 'low' | 'medium' | 'high'; effectsQuality: 'low' | 'medium' | 'high';
  volume: { master: number; sfx: number; music: number; voice: number; ambient: number };
  crosshair: { style: 'classic' | 'dot' | 'cross-dot' | 'circle'; color: string; size: number; gap: number; thickness: number; outline: boolean; dynamic: boolean };
  brightness: number;
  hudScale: number; hudColor: string; showFps: boolean; showNet: boolean; minimapZoom: number; minimapRotate: boolean;
  keys: Record<string, string>;
  voiceMode: 'ptt' | 'open' | 'off'; proximityVoice: boolean;
}

export const DEFAULT_KEYS: Record<string, string> = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD', jump: 'Space', crouch: 'ControlLeft', walk: 'ShiftLeft',
  reload: 'KeyR', use: 'KeyE', inspect: 'KeyF', drop: 'KeyG', buy: 'KeyB', scoreboard: 'Tab', chat: 'KeyY', teamchat: 'KeyU',
  slot1: 'Digit1', slot2: 'Digit2', slot3: 'Digit3', slot4: 'Digit4', slot5: 'Digit5', lastweapon: 'KeyQ', radio: 'KeyZ', voice: 'KeyV',
  he: 'Digit6', flash: 'Digit7', smoke: 'Digit8', molotov: 'Digit9', decoy: 'Digit0',
};
export const KEY_LABELS: Record<string, string> = {
  forward: 'Move Forward', back: 'Move Back', left: 'Strafe Left', right: 'Strafe Right', jump: 'Jump', crouch: 'Crouch', walk: 'Walk',
  reload: 'Reload', use: 'Use / Defuse', inspect: 'Inspect Weapon', drop: 'Drop Weapon', buy: 'Buy Menu', scoreboard: 'Scoreboard', chat: 'All Chat', teamchat: 'Team Chat',
  slot1: 'Primary', slot2: 'Secondary', slot3: 'Knife', slot4: 'Grenades', slot5: 'Charge', lastweapon: 'Last Weapon', radio: 'Radio Commands', voice: 'Push to Talk',
  he: 'Frag Grenade', flash: 'Flashbang', smoke: 'Smoke Grenade', molotov: 'Firebomb / Incendiary', decoy: 'Decoy',
};

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 2.0, zoomSensitivity: 1.0, invertY: false, fov: 90,
  quality: 'medium', shadows: true, renderScale: 1, fpsLimit: 0, vsync: true, fullscreen: false, textureQuality: 'high', effectsQuality: 'medium',
  volume: { master: 0.8, sfx: 1, music: 0.5, voice: 1, ambient: 0.6 },
  crosshair: { style: 'classic', color: '#4dff7a', size: 6, gap: 3, thickness: 2, outline: true, dynamic: true },
  brightness: 1, hudScale: 1, hudColor: '#e8edf2', showFps: true, showNet: true, minimapZoom: 1, minimapRotate: true,
  keys: { ...DEFAULT_KEYS }, voiceMode: 'ptt', proximityVoice: true,
};

const KEY = 'os.settings.v1';
export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY); if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const s = JSON.parse(raw);
    return { ...structuredClone(DEFAULT_SETTINGS), ...s, volume: { ...DEFAULT_SETTINGS.volume, ...s.volume }, crosshair: { ...DEFAULT_SETTINGS.crosshair, ...s.crosshair }, keys: { ...DEFAULT_KEYS, ...s.keys } };
  } catch { return structuredClone(DEFAULT_SETTINGS); }
}
export function saveSettings(s: Settings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ } }
export const settings: Settings = loadSettings();
export const keyName = (code: string) => code.replace(/^Key/, '').replace(/^Digit/, '').replace('ControlLeft', 'L-Ctrl').replace('ShiftLeft', 'L-Shift').replace('Space', 'Space');
