import { h } from '../dom';
import { settings, saveSettings, DEFAULT_SETTINGS, KEY_LABELS, keyName, DEFAULT_KEYS } from '../../settings';
import { audio } from '../../audio/audio';
import type { App } from '../../main';

/** Settings screen: video, audio, controls/keybinds, crosshair, HUD, network. */
export function renderSettings(c: HTMLElement, app: App) {
  let tab = (renderSettings as any).tab ?? 'video';
  const rerender = () => { c.innerHTML = ''; renderSettings(c, app); };
  const save = () => { saveSettings(settings); audio.volumes = settings.volume; audio.applyVolumes(); app.renderer.applyQuality(); };
  const tabs = ['video', 'audio', 'controls', 'crosshair', 'hud', 'network'];
  c.append(h('div', { class: 'screen-title' }, 'SETTINGS'), h('div', { style: { display: 'flex', gap: '6px', marginBottom: '18px' } }, ...tabs.map((t) => h('button', { class: 'btn small' + (t === tab ? ' primary' : ''), style: t === tab ? { fontSize: '13px' } : {}, onclick: () => { (renderSettings as any).tab = t; rerender(); } }, t.toUpperCase()))));
  const grid = h('div', { class: 'options' }); c.append(h('div', { class: 'card' }, grid));
  const sel = (label: string, val: string, opts: [string, string][], on: (v: string) => void) => grid.append(h('label', {}, label, h('select', { onchange: (e: any) => { on(e.target.value); save(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l)))));
  const range = (label: string, val: number, min: number, max: number, step: number, on: (v: number) => void, fmt = (v: number) => v.toFixed(2)) => {
    const out = h('span', {}, fmt(val));
    grid.append(h('label', {}, h('span', {}, label, ' ', out), h('input', { type: 'range', min, max, step, value: val, oninput: (e: any) => { on(+e.target.value); out.textContent = fmt(+e.target.value); save(); } })));
  };
  const check = (label: string, val: boolean, on: (v: boolean) => void) => grid.append(h('label', {}, label, h('select', { onchange: (e: any) => { on(e.target.value === '1'); save(); } }, h('option', { value: '1', selected: val }, 'On'), h('option', { value: '0', selected: !val }, 'Off'))));
  if (tab === 'video') {
    sel('Resolution / render scale', String(settings.renderScale), [['0.5', '50%'], ['0.75', '75%'], ['1', '100% (native)'], ['1.25', '125%'], ['1.5', '150%']], (v) => (settings.renderScale = +v));
    sel('Display mode', settings.fullscreen ? 'full' : 'win', [['win', 'Windowed'], ['full', 'Fullscreen']], (v) => { settings.fullscreen = v === 'full'; if (settings.fullscreen) document.documentElement.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen(); });
    range('Brightness', settings.brightness ?? 1, 0.6, 1.5, 0.02, (v) => (settings.brightness = v), (v) => Math.round(v * 100) + '%');
    sel('Overall quality', settings.quality, [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], (v) => (settings.quality = v as any));
    sel('Texture quality', settings.textureQuality, [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], (v) => (settings.textureQuality = v as any));
    check('Shadows', settings.shadows, (v) => (settings.shadows = v));
    sel('Effects quality', settings.effectsQuality, [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], (v) => (settings.effectsQuality = v as any));
    check('VSync (browser-controlled)', settings.vsync, (v) => (settings.vsync = v));
    sel('FPS limit', String(settings.fpsLimit), [['0', 'Unlimited (display rate)'], ['30', '30'], ['60', '60'], ['120', '120'], ['144', '144']], (v) => (settings.fpsLimit = +v));
    range('Field of view', settings.fov, 70, 110, 1, (v) => (settings.fov = v), (v) => v.toFixed(0) + '°');
  } else if (tab === 'audio') {
    for (const k of ['master', 'sfx', 'music', 'voice', 'ambient'] as const) range(k[0].toUpperCase() + k.slice(1) + ' volume', settings.volume[k], 0, 1, 0.01, (v) => (settings.volume[k] = v), (v) => Math.round(v * 100) + '%');
    sel('Voice chat', settings.voiceMode, [['ptt', 'Push to talk'], ['open', 'Open mic'], ['off', 'Disabled']], (v) => (settings.voiceMode = v as any));
    check('Proximity voice (all-chat by distance)', settings.proximityVoice, (v) => (settings.proximityVoice = v));
    grid.append(h('button', { class: 'btn', onclick: () => { audio.ensure(); audio.play('gun_av47', { volume: 0.7 }); } }, 'Test sound'));
  } else if (tab === 'controls') {
    range('Mouse sensitivity', settings.sensitivity, 0.1, 8, 0.05, (v) => (settings.sensitivity = v));
    range('Zoom sensitivity ratio', settings.zoomSensitivity, 0.3, 2, 0.05, (v) => (settings.zoomSensitivity = v));
    check('Invert mouse Y', settings.invertY, (v) => (settings.invertY = v));
    const kb = h('div', { class: 'grid', style: { gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))', marginTop: '14px' } });
    for (const [action, label] of Object.entries(KEY_LABELS)) {
      const b = h('button', { class: 'btn small', style: { minWidth: '90px' } }, keyName(settings.keys[action]));
      b.addEventListener('click', () => {
        b.textContent = 'Press a key…';
        const on = (e: KeyboardEvent) => { e.preventDefault(); if (e.code !== 'Escape') { for (const [a, k] of Object.entries(settings.keys)) if (k === e.code && a !== action) settings.keys[a] = ''; settings.keys[action] = e.code; save(); } removeEventListener('keydown', on, true); rerender(); };
        addEventListener('keydown', on, true);
      });
      kb.append(h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', background: 'rgba(255,255,255,.03)', borderRadius: '4px' } }, h('span', {}, label), b));
    }
    c.append(h('div', { class: 'card', style: { marginTop: '14px' } }, h('h3', {}, 'KEY BINDINGS'), kb, h('button', { class: 'btn small', style: { marginTop: '10px' }, onclick: () => { settings.keys = { ...DEFAULT_KEYS }; save(); rerender(); } }, 'Reset to defaults')));
  } else if (tab === 'crosshair') {
    const ch = settings.crosshair;
    sel('Style', ch.style, [['classic', 'Classic'], ['dot', 'Dot'], ['cross-dot', 'Cross + dot'], ['circle', 'Circle']], (v) => (ch.style = v as any));
    sel('Color', ch.color, [['#4dff7a', 'Green'], ['#ffffff', 'White'], ['#ff4d4d', 'Red'], ['#4fc3f7', 'Cyan'], ['#ffe14d', 'Yellow'], ['#ff4dff', 'Magenta']], (v) => (ch.color = v));
    range('Length', ch.size, 1, 20, 1, (v) => (ch.size = v), (v) => String(v));
    range('Gap', ch.gap, -2, 12, 1, (v) => (ch.gap = v), (v) => String(v));
    range('Thickness', ch.thickness, 1, 5, 0.5, (v) => (ch.thickness = v), (v) => String(v));
    check('Outline', ch.outline, (v) => (ch.outline = v));
    check('Dynamic (shows movement/firing spread)', ch.dynamic, (v) => (ch.dynamic = v));
    const prev = h('canvas', { width: 160, height: 160, style: { background: 'linear-gradient(135deg,#6a7a8a,#c8b890)', borderRadius: '6px' } }) as HTMLCanvasElement;
    const g = prev.getContext('2d')!; const m = 80, gap = ch.gap, len = ch.size;
    const draw = () => { g.beginPath(); g.moveTo(m - gap - len, m); g.lineTo(m - gap, m); g.moveTo(m + gap, m); g.lineTo(m + gap + len, m); g.moveTo(m, m - gap - len); g.lineTo(m, m - gap); g.moveTo(m, m + gap); g.lineTo(m, m + gap + len); g.stroke(); };
    if (ch.style !== 'dot') { if (ch.outline) { g.strokeStyle = '#000'; g.lineWidth = ch.thickness + 2; draw(); } g.strokeStyle = ch.color; g.lineWidth = ch.thickness; draw(); }
    if (ch.style === 'dot' || ch.style === 'cross-dot') { g.fillStyle = ch.color; g.beginPath(); g.arc(m, m, Math.max(1.5, ch.thickness), 0, 7); g.fill(); }
    grid.append(h('label', {}, 'Preview', prev));
  } else if (tab === 'hud') {
    range('HUD scale', settings.hudScale, 0.7, 1.4, 0.05, (v) => (settings.hudScale = v));
    sel('HUD color', settings.hudColor, [['#e8edf2', 'White'], ['#ffd37a', 'Amber'], ['#9ad8ff', 'Ice'], ['#a8ffb8', 'Mint']], (v) => (settings.hudColor = v));
    range('Radar zoom', settings.minimapZoom, 0.5, 2, 0.05, (v) => (settings.minimapZoom = v));
    check('Rotating radar', settings.minimapRotate, (v) => (settings.minimapRotate = v));
    check('Show FPS', settings.showFps, (v) => (settings.showFps = v));
  } else if (tab === 'network') {
    check('Show network statistics (ping, loss, bandwidth)', settings.showNet, (v) => (settings.showNet = v));
    grid.append(h('div', { class: 'news' }, 'The server simulates at 64 ticks/s and sends snapshots at 32 Hz. Your inputs are predicted locally and reconciled with the server; other players are interpolated 100 ms in the past, and hits are lag-compensated on the server up to 200 ms.'));
  }
  c.append(h('div', { style: { marginTop: '14px' } }, h('button', { class: 'btn small danger', onclick: () => { Object.assign(settings, structuredClone(DEFAULT_SETTINGS)); save(); rerender(); } }, 'Restore all defaults')));
}
