import { h, esc, toast } from '../dom';
import { api, session } from '../../net/api';
import { socialClient } from '../../net/social';
import { audio } from '../../audio/audio';
import { MAP_IDS, getMap, BOT_DIFFICULTY_NAMES, rankLabel } from '@os/shared';
import type { App } from '../../main';

const presenceLabel = (p: any) => !p ? '' : p.status === 'in_match' ? `In match${p.detail ? ' · ' + p.detail : ''}` : p.status === 'in_queue' ? `Searching${p.detail ? ' · ' + p.detail : ''}` : p.status === 'online' ? 'Online' : 'Offline';
const presenceColor = (p: any) => (p?.status === 'offline' || !p ? 'var(--dim)' : p.status === 'online' ? 'var(--good)' : 'var(--accent)');

/** Always-on social layer: notifications, invites, match-found handling, party chat, reconnect banner. */
export class SocialPanel {
  party: any = null; chat: { from: string; msg: string }[] = []; queue: any = null; private el: HTMLElement;
  constructor(private app: App) {
    this.el = h('div', { class: 'social-dock' }); document.body.appendChild(this.el);
    socialClient.connect();
    socialClient.on('friend_request', (m) => { audio.play('ui_confirm'); toast(`${m.from.username} sent you a friend request`); if (app.screen === 'friends') app.showMenu('friends'); });
    socialClient.on('friend_accepted', (m) => toast(`${m.from.username} accepted your friend request`));
    socialClient.on('party_invite', (m) => this.invite(m));
    socialClient.on('party', (m) => { this.party = m.party; this.render(); if (app.screen === 'friends') app.showMenu('friends'); });
    socialClient.on('party_chat', (m) => { this.chat.push({ from: m.from, msg: m.msg }); if (this.chat.length > 50) this.chat.shift(); this.render(); audio.play('ui_hover'); });
    socialClient.on('queue', (m) => { this.queue = m.status === 'searching' ? m : null; this.render(); });
    socialClient.on('match_found', (m) => { this.queue = null; this.render(); audio.play('round_start'); toast(`Match found — ${getMap(m.map).name}${m.ranked ? ' (ranked)' : ''}`); if (!app.game) app.joinTicket(m.ticket); });
    socialClient.on('presence', () => { if (app.screen === 'friends') this.refreshFriendsSoft(); });
    api.get('/api/party').then((r: any) => { this.party = r.party; this.render(); }).catch(() => {});
    api.get('/api/matchmaking/status').then((r: any) => { if (r.status === 'in_match') this.reconnectBanner(r); if (r.status === 'searching') { this.queue = r; this.render(); } }).catch(() => {});
    setInterval(() => this.render(), 1000);
  }
  private refreshFriendsSoft() { clearTimeout((this as any)._t); (this as any)._t = setTimeout(() => { if (this.app.screen === 'friends' && !this.app.game) this.app.showMenu('friends'); }, 400); }
  private invite(m: any) {
    audio.play('ui_confirm');
    const t = h('div', { class: 'toast' }, `${m.from.username} invited you to their party `,
      h('button', { class: 'btn small', onclick: async () => { t.remove(); try { this.party = (await api.post('/api/party/join', { code: m.code })).party; this.render(); } catch (e: any) { toast(e.message, true); } } }, 'Join'),
      h('button', { class: 'btn small', onclick: () => t.remove() }, 'Ignore'));
    document.body.appendChild(t); setTimeout(() => t.remove(), 20000);
  }
  private reconnectBanner(st: any) {
    const t = h('div', { class: 'toast' }, `You have a match in progress (${getMap(st.map).name}). `, h('button', { class: 'btn small primary', onclick: () => { t.remove(); this.app.joinTicket(st.ticket); } }, 'Reconnect'));
    document.body.appendChild(t);
  }
  hidden = false;
  render() {
    if (this.app.game || this.hidden) { this.el.style.display = 'none'; return; }
    this.el.style.display = '';
    const q = this.queue ? `<div class="dock-queue"><div class="spinner"></div> Searching ${esc(this.queue.queue)} · ${Math.floor((Date.now() - this.queue.since) / 1000)}s <button class="btn small" id="dq-cancel">Cancel</button></div>` : '';
    if (!this.party) { this.el.innerHTML = q; this.el.querySelector('#dq-cancel')?.addEventListener('click', () => api.post('/api/matchmaking/leave', {})); return; }
    const leader = this.party.leader === session.user?.id;
    this.el.innerHTML = `${q}<div class="dock-party"><div class="dp-h"><b>PARTY</b><span>Code <code>${esc(this.party.code)}</code></span></div>
      ${this.party.members.map((m: any) => `<div class="dp-m"><i style="background:${presenceColor(m.presence)}"></i>${esc(m.username)}${m.id === this.party.leader ? ' ★' : ''}<small>Lv ${m.level}</small></div>`).join('')}
      <div class="dp-chat">${this.chat.slice(-6).map((c) => `<div><b>${esc(c.from)}:</b> ${esc(c.msg)}</div>`).join('')}</div>
      <input id="dp-in" placeholder="Party chat…" maxlength="300"/>
      <div class="dp-actions">${leader ? '<button class="btn small primary" id="dp-start">Play vs Bots</button>' : ''}<button class="btn small" id="dp-leave">Leave</button></div></div>`;
    const inp = this.el.querySelector('#dp-in') as HTMLInputElement;
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && inp.value.trim()) { socialClient.send({ t: 'party_chat', msg: inp.value.trim() }); inp.value = ''; } e.stopPropagation(); });
    this.el.querySelector('#dp-leave')!.addEventListener('click', async () => { await api.post('/api/party/leave', {}); this.party = null; this.render(); });
    this.el.querySelector('#dp-start')?.addEventListener('click', async () => { try { await api.post('/api/party/start', {}); } catch (e: any) { toast(e.message, true); } });
    this.el.querySelector('#dq-cancel')?.addEventListener('click', () => api.post('/api/matchmaking/leave', {}));
  }
}

/** Friends & party management screen. */
export function renderFriends(c: HTMLElement, app: App) {
  c.append(h('div', { class: 'screen-title' }, 'FRIENDS & PARTY'));
  if (!session.user) { c.append(h('div', { class: 'screen-sub' }, 'Sign in to add friends, form parties and play together.'), h('button', { class: 'btn primary', onclick: () => app.showLogin() }, 'Sign In')); return; }
  const grid = h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '18px' } }); c.append(h('div', { class: 'screen-sub' }, 'Invite friends to a party, then play against bots together or queue for matchmaking as a group.'), grid);
  const left = h('div', { class: 'card' }); const right = h('div', { class: 'card' }); grid.append(left, right);
  const addIn = h('input', { placeholder: 'Add friend by username', maxlength: 16 }) as HTMLInputElement;
  left.append(h('h3', {}, 'FRIENDS'), h('div', { style: { display: 'flex', gap: '8px', marginBottom: '12px' } }, addIn, h('button', { class: 'btn', onclick: async () => { try { await api.post('/api/friends/request', { username: addIn.value.trim() }); toast('Friend request sent'); addIn.value = ''; app.showMenu('friends'); } catch (e: any) { toast(e.message, true); } } }, 'Add')));
  const list = h('div', {}, 'Loading…'); left.append(list);
  api.get('/api/friends').then((r: any) => {
    list.innerHTML = '';
    const row = (f: any, actions: HTMLElement[]) => h('div', { class: 'friend-row' }, h('div', { class: 'avatar' }, f.username[0].toUpperCase()), h('div', { style: { flex: '1' } }, h('div', {}, f.username, h('small', { style: { color: 'var(--muted)', marginLeft: '6px' } }, `Lv ${f.level}`)), h('div', { style: { fontSize: '12px', color: presenceColor(f.presence) } }, f.status === 'pending' ? (f.incoming ? 'Wants to be your friend' : 'Request sent') : presenceLabel(f.presence))), ...actions);
    const incoming = r.friends.filter((f: any) => f.status === 'pending' && f.incoming), friends = r.friends.filter((f: any) => f.status === 'accepted'), sent = r.friends.filter((f: any) => f.status === 'pending' && !f.incoming);
    for (const f of incoming) list.append(row(f, [h('button', { class: 'btn small primary', onclick: async () => { await api.post('/api/friends/accept', { id: f.id }); app.showMenu('friends'); } }, 'Accept'), h('button', { class: 'btn small', onclick: async () => { await api.post('/api/friends/remove', { id: f.id }); app.showMenu('friends'); } }, 'Decline')]));
    for (const f of friends.sort((a: any, b: any) => (a.presence?.status === 'offline' ? 1 : 0) - (b.presence?.status === 'offline' ? 1 : 0))) list.append(row(f, [
      h('button', { class: 'btn small', onclick: async () => { try { await api.post('/api/party/invite', { id: f.id }); toast(`Invited ${f.username}`); } catch (e: any) { toast(e.message, true); } } }, 'Invite'),
      h('button', { class: 'btn small', onclick: () => app.viewProfile(f.id) }, 'Profile'),
      h('button', { class: 'btn small danger', title: 'Remove friend', onclick: async () => { if (confirm(`Remove ${f.username}?`)) { await api.post('/api/friends/remove', { id: f.id }); app.showMenu('friends'); } } }, '✕')]));
    for (const f of sent) list.append(row(f, [h('button', { class: 'btn small', onclick: async () => { await api.post('/api/friends/remove', { id: f.id }); app.showMenu('friends'); } }, 'Cancel')]));
    if (!r.friends.length) list.append(h('div', { class: 'screen-sub' }, 'No friends yet — add someone by username.'));
    if (r.recent.length) { list.append(h('h3', { style: { marginTop: '16px' } }, 'RECENTLY PLAYED WITH')); for (const p of r.recent) list.append(h('div', { class: 'friend-row' }, h('div', { style: { flex: '1' } }, p.name), h('button', { class: 'btn small', onclick: async () => { try { await api.post('/api/friends/request', { username: p.name }); toast('Request sent'); } catch (e: any) { toast(e.message, true); } } }, 'Add'), h('button', { class: 'btn small', onclick: () => reportDialog(p.accountId, p.name) }, 'Report'), h('button', { class: 'btn small danger', onclick: async () => { await api.post('/api/block', { id: p.accountId, on: true }); toast(`${p.name} blocked`); app.showMenu('friends'); } }, 'Block'))); }
    if (r.blocked.length) { list.append(h('h3', { style: { marginTop: '16px' } }, 'BLOCKED')); for (const p of r.blocked) list.append(h('div', { class: 'friend-row' }, h('div', { style: { flex: '1' } }, p.username), h('button', { class: 'btn small', onclick: async () => { await api.post('/api/block', { id: p.id, on: false }); app.showMenu('friends'); } }, 'Unblock'))); }
  }).catch((e) => (list.textContent = e.message));
  // party
  const sp = app.social; const party = sp?.party;
  right.append(h('h3', {}, 'PARTY'));
  if (!party) {
    const code = h('input', { placeholder: 'Invite code', maxlength: 6, style: { textTransform: 'uppercase' } }) as HTMLInputElement;
    right.append(h('div', { class: 'screen-sub' }, 'Create a party (up to 5 players) or join one with an invite code.'),
      h('div', { style: { display: 'flex', gap: '8px' } }, h('button', { class: 'btn primary', onclick: async () => { sp!.party = (await api.post('/api/party/create', {})).party; sp!.render(); app.showMenu('friends'); } }, 'Create Party'), code,
        h('button', { class: 'btn', onclick: async () => { try { sp!.party = (await api.post('/api/party/join', { code: code.value })).party; sp!.render(); app.showMenu('friends'); } catch (e: any) { toast(e.message, true); } } }, 'Join')));
    return;
  }
  const leader = party.leader === session.user.id; const s = party.settings;
  right.append(h('div', { style: { marginBottom: '10px' } }, 'Invite code: ', h('code', { style: { fontSize: '20px', color: 'var(--accent)' } }, party.code)));
  for (const m of party.members) right.append(h('div', { class: 'friend-row' }, h('div', { class: 'avatar' }, m.username[0].toUpperCase()), h('div', { style: { flex: '1' } }, m.username + (m.id === party.leader ? ' ★ Leader' : '')), leader && m.id !== party.leader ? h('button', { class: 'btn small', onclick: async () => { await api.post('/api/party/kick', { id: m.id }); } }, 'Kick') : null));
  const set = (k: string, v: any) => api.post('/api/party/settings', { [k]: v }).then((r: any) => { sp!.party = r.party; app.showMenu('friends'); }).catch((e: any) => toast(e.message, true));
  const opts = h('div', { class: 'options', style: { marginTop: '14px' } },
    h('label', {}, 'Mode', h('select', { disabled: !leader, onchange: (e: any) => set('mode', e.target.value) }, ...['competitive', 'wingman', 'casual', 'deathmatch', 'custom'].map((m) => h('option', { value: m, selected: s.mode === m }, m)))),
    h('label', {}, 'Map', h('select', { disabled: !leader, onchange: (e: any) => set('maps', [e.target.value]) }, ...MAP_IDS().map((m) => h('option', { value: m, selected: s.maps[0] === m }, getMap(m).name)))),
    h('label', {}, 'Bot difficulty', h('select', { disabled: !leader, onchange: (e: any) => set('difficulty', +e.target.value) }, ...[1, 2, 3, 4, 5].map((d) => h('option', { value: d, selected: s.difficulty === d }, BOT_DIFFICULTY_NAMES[d])))),
    h('label', {}, 'Side', h('select', { disabled: !leader, onchange: (e: any) => set('team', e.target.value) }, h('option', { value: 'CT', selected: s.team === 'CT' }, 'Task Force (CT)'), h('option', { value: 'T', selected: s.team === 'T' }, 'Insurgents (T)'))));
  right.append(opts, h('div', { style: { display: 'flex', gap: '8px', marginTop: '14px' } },
    leader ? h('button', { class: 'btn primary', onclick: async () => { try { await api.post('/api/party/start', {}); } catch (e: any) { toast(e.message, true); } } }, 'Play vs Bots Together') : h('div', { class: 'screen-sub' }, 'Waiting for the party leader…'),
    leader ? h('button', { class: 'btn', onclick: async () => { try { await api.post('/api/matchmaking/queue', { queue: s.mode === 'wingman' ? '3v3' : '5v5', maps: s.maps }); } catch (e: any) { toast(e.message, true); } } }, 'Queue Ranked') : null,
    h('button', { class: 'btn', onclick: async () => { await api.post('/api/party/leave', {}); sp!.party = null; sp!.render(); app.showMenu('friends'); } }, 'Leave')));
  void rankLabel;
}

export function reportDialog(accountId: string, name: string, matchId?: string) {
  const reason = h('select', {}, ...['cheating', 'griefing', 'abusive_chat', 'abusive_name', 'afk', 'other'].map((r) => h('option', { value: r }, r.replace('_', ' ')))) as HTMLSelectElement;
  const details = h('input', { placeholder: 'Details (optional)', maxlength: 500 }) as HTMLInputElement;
  const box = h('div', { class: 'pause-overlay on', style: { zIndex: '60' } }, h('div', { class: 'pause-card' }, h('h2', {}, `REPORT ${name.toUpperCase()}`), reason, details,
    h('button', { class: 'btn primary', onclick: async () => { try { await api.post('/api/report', { accountId, reason: reason.value, details: details.value, matchId }); toast('Report submitted. Thank you.'); box.remove(); } catch (e: any) { toast(e.message, true); } } }, 'Submit'),
    h('button', { class: 'btn', onclick: () => box.remove() }, 'Cancel')));
  document.body.appendChild(box);
}
