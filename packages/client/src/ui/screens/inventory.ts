import { h } from '../dom';
import type { App } from '../../main';
export function renderInventory(c: HTMLElement, _app: App) { c.append(h('div', { class: 'screen-title' }, 'INVENTORY'), h('div', { class: 'screen-sub' }, 'Requires the online backend (Phase 6).')); }
export function renderCases(c: HTMLElement, _app: App) { c.append(h('div', { class: 'screen-title' }, 'CASES'), h('div', { class: 'screen-sub' }, 'Requires the online backend (Phase 6).')); }
