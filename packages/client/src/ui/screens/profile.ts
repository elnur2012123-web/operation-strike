import { h } from '../dom';
import type { App } from '../../main';
export function renderProfile(c: HTMLElement, _app: App) { c.append(h('div', { class: 'screen-title' }, 'PROFILE'), h('div', { class: 'screen-sub' }, 'Requires the online backend (Phase 5).')); }
export function renderLeaderboards(c: HTMLElement, _app: App) { c.append(h('div', { class: 'screen-title' }, 'LEADERBOARDS'), h('div', { class: 'screen-sub' }, 'Requires the online backend (Phase 5).')); }
