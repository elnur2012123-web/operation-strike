import { h } from '../dom';
export function renderLogin(done: () => void) { return h('div', { class: 'menu' }, h('button', { class: 'btn', onclick: done }, 'Continue')); }
