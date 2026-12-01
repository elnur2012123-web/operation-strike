import { h, toast } from '../dom';
import { session, api } from '../../net/api';
import { audio } from '../../audio/audio';

/** Sign in / create account / continue offline as guest. */
export function renderLogin(done: () => void): HTMLElement {
  let mode: 'login' | 'register' = 'login';
  const user = h('input', { placeholder: 'Username', maxlength: 16, autocomplete: 'username' }) as HTMLInputElement;
  const pass = h('input', { placeholder: 'Password', type: 'password', maxlength: 128, autocomplete: 'current-password' }) as HTMLInputElement;
  const pass2 = h('input', { placeholder: 'Confirm password', type: 'password', maxlength: 128, autocomplete: 'new-password', style: { display: 'none' } }) as HTMLInputElement;
  const err = h('div', { style: { color: 'var(--bad)', minHeight: '18px', fontSize: '13px' } });
  const submit = h('button', { class: 'btn primary', style: { width: '100%' } }, 'Sign In') as HTMLButtonElement;
  const toggle = h('button', { class: 'btn small', style: { background: 'none', border: 'none', color: 'var(--accent)' } }, 'Create an account');
  const go = async () => {
    err.textContent = '';
    if (mode === 'register' && pass.value !== pass2.value) { err.textContent = 'Passwords do not match'; return; }
    submit.disabled = true; submit.textContent = 'Please wait…';
    try { await session.login(user.value.trim(), pass.value, mode === 'register'); audio.play('ui_confirm'); toast(`Welcome, ${session.user!.username}`); done(); }
    catch (e: any) { err.textContent = e.message; } finally { submit.disabled = false; submit.textContent = mode === 'login' ? 'Sign In' : 'Create Account'; }
  };
  submit.addEventListener('click', go);
  for (const i of [user, pass, pass2]) i.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') go(); });
  toggle.addEventListener('click', () => { mode = mode === 'login' ? 'register' : 'login'; pass2.style.display = mode === 'register' ? '' : 'none'; submit.textContent = mode === 'login' ? 'Sign In' : 'Create Account'; toggle.textContent = mode === 'login' ? 'Create an account' : 'I already have an account'; });
  const guestName = h('input', { placeholder: 'Guest name', value: session.guestName, maxlength: 16 }) as HTMLInputElement;
  const card = h('div', { class: 'card', style: { width: '380px', display: 'flex', flexDirection: 'column', gap: '10px', padding: '28px' } },
    h('div', { class: 'logo', style: { justifyContent: 'center', margin: '0 0 6px' }, html: '<i></i>OPERATION <span>STRIKE</span>' }),
    h('div', { class: 'screen-sub', style: { textAlign: 'center', margin: '0 0 8px' } }, api.online ? 'Sign in for ranked play, friends, inventory and progression.' : 'Online services are unreachable — you can still play offline.'),
    user, pass, pass2, err, submit, toggle,
    h('div', { style: { borderTop: '1px solid var(--line)', margin: '8px 0', paddingTop: '14px', display: 'flex', gap: '8px' } }, guestName,
      h('button', { class: 'btn', onclick: () => { session.playAsGuest(guestName.value.trim()); done(); } }, 'Play Offline')),
    h('div', { style: { fontSize: '11px', color: 'var(--dim)', textAlign: 'center' } }, 'Passwords are hashed with scrypt. No real-money purchases exist in this game.'));
  setTimeout(() => user.focus(), 50);
  return h('div', { class: 'menu', style: { display: 'grid', placeItems: 'center', gridTemplateRows: '1fr' } }, card);
}
