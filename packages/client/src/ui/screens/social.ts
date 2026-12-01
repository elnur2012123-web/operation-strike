import { h } from '../dom';
import type { App } from '../../main';
export class SocialPanel { constructor(_app: App) {} }
export function renderFriends(c: HTMLElement, _app: App) { c.append(h('div', { class: 'screen-title' }, 'FRIENDS'), h('div', { class: 'screen-sub' }, 'Requires the online backend (Phase 5).')); }
