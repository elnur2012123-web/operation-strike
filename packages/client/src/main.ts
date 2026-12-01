import './styles.css';
import { MAP_IDS, getMap, modePreset, Team, GameMode, BotDifficulty, BOT_DIFFICULTY_NAMES, MatchConfig } from '@os/shared';
import { Renderer } from './render/renderer';
import { GameClient, modeLabel } from './game/client';
import { LocalTransport, Transport, WsTransport } from './net/transport';
import { audio } from './audio/audio';
import { settings } from './settings';
import { h, esc, toast } from './ui/dom';
import { api, session } from './net/api';
import { renderSettings } from './ui/screens/settings';
import { renderInventory, renderCases } from './ui/screens/inventory';
import { renderProfile, renderLeaderboards } from './ui/screens/profile';
import { renderFriends, SocialPanel } from './ui/screens/social';
import { renderLogin } from './ui/screens/login';

export type Screen = 'home' | 'play' | 'inventory' | 'cases' | 'profile' | 'leaderboards' | 'friends' | 'settings';

const TIPS = [
  'Counter-strafe: tap the opposite direction before shooting to stop instantly and fire accurately.',
  'Crouching reduces spread but makes you slower and an easier headshot target at close range.',
  'The first bullets of a spray are the most accurate. Learn each weapon\'s recoil pattern in Practice.',
  'Footsteps are directional — walk (Shift) to move silently.',
  'Smoke grenades extinguish firebombs and block both vision and bot perception.',
  'Flashbangs are strongest when you are looking directly at them. Turn away!',
  'Losing rounds in a row increases your loss bonus. Coordinate your economy with your team.',
  'A defuse kit halves the defuse time from 10 to 5 seconds.',
];

/** Top-level application: menus, matchmaking, launching sessions. */
export class App {
  renderer: Renderer;
  ui = document.getElementById('ui')!;
  screen: Screen = 'home';
  game: GameClient | null = null;
  menuEl: HTMLElement | null = null;
  private menuLoop = true;
  thumbs: Record<string, string> = {};
  play = { mode: 'competitive' as GameMode, maps: new Set<string>(['dustline']), difficulty: 3 as BotDifficulty, team: Team.CT as Team, online: false, rounds: 24, friendlyFire: true, password: '', practiceBots: 3 };
  social: SocialPanel | null = null;

  constructor() {
    this.renderer = new Renderer(document.getElementById('gl') as HTMLCanvasElement);
    audio.volumes = settings.volume;
    this.renderer.loadMap(getMap('dustline'));
    const noBg = new URLSearchParams(location.search).has('nobg'); // static menu background for low-end machines / automated tests
    let frames = 0;
    const loop = () => { if (this.menuLoop) { if (!noBg || frames++ < 2) { this.renderer.flythrough(1 / 60); this.renderer.render(false); } requestAnimationFrame(loop); } };
    requestAnimationFrame(loop);
    addEventListener('pointerdown', () => audio.ensure(), { once: true });
    this.boot();
  }

  async boot() {
    await session.restore();
    if (!session.user && api.online === null) await api.probe();
    if (api.online && !session.user && !session.guest) { this.showLogin(); return; }
    this.showMenu('home');
    if (session.user) this.social = new SocialPanel(this);
  }

  showLogin() {
    this.clearUi(); if (this.social) this.social.hidden = true;
    this.menuEl = renderLogin(() => { if (this.social) this.social.hidden = false; this.social = session.user ? (this.social ?? new SocialPanel(this)) : null; this.showMenu('home'); });
    this.ui.appendChild(this.menuEl);
  }

  private thumbBusy = false;
  /** Renders map thumbnails from each showcase camera — one map per frame so the UI stays responsive. */
  renderThumbs() {
    if (this.game || this.thumbBusy) return;
    const id = MAP_IDS().find((m) => !this.thumbs[m]); if (!id) return;
    this.thumbBusy = true;
    requestAnimationFrame(() => {
      const current = this.renderer.map; const cam = this.renderer.camera;
      const m = getMap(id); this.renderer.loadMap(m);
      const s = m.showcase[0]; cam.position.set(s.pos.x, s.pos.y, s.pos.z); cam.lookAt(s.look.x, s.look.y, s.look.z); cam.fov = 70; cam.updateProjectionMatrix();
      this.renderer.snapExposure(); this.renderer.render(false);
      try { this.thumbs[id] = this.renderer.canvas.toDataURL('image/jpeg', 0.7); } catch { /* not tainted */ }
      if (current && !this.game) this.renderer.loadMap(current);
      this.thumbBusy = false;
      const img = document.querySelector(`.mapcard[data-map="${id}"] .thumb`) as HTMLElement | null;
      if (img) img.outerHTML = `<img class="thumb" src="${this.thumbs[id]}" alt="">`;
      setTimeout(() => this.renderThumbs(), 50);
    });
  }

  clearUi() { this.menuEl?.remove(); this.menuEl = null; }

  showMenu(screen: Screen) {
    this.screen = screen;
    this.menuLoop = true;
    this.clearUi();
    const nav = (id: Screen, label: string) => h('button', { class: 'nav' + (screen === id ? ' on' : ''), onclick: () => { audio.play('ui_click'); this.showMenu(id); }, onmouseenter: () => audio.play('ui_hover') }, label);
    const user = session.user;
    const top = h('div', { class: 'topbar' },
      h('div', { class: 'logo', html: '<i></i>OPERATION <span>STRIKE</span>' }),
      nav('home', 'HOME'), nav('play', 'PLAY'), nav('inventory', 'INVENTORY'), nav('cases', 'CASES'), nav('profile', 'PROFILE'), nav('leaderboards', 'LEADERBOARDS'), nav('friends', 'FRIENDS'), nav('settings', 'SETTINGS'),
      h('div', { class: 'spacer' }),
      h('div', { class: 'userchip', onclick: () => this.showMenu('profile') },
        h('div', { class: 'avatar' }, (user?.username ?? session.guestName)[0].toUpperCase()),
        h('div', {}, h('div', {}, user?.username ?? session.guestName), h('div', { class: 'lvl' }, user ? `Level ${user.level} · ${api.online ? 'Online' : 'Offline'}` : 'Guest · Offline play'))));
    const content = h('div', { class: 'content' });
    this.menuEl = h('div', { class: 'menu' }, top, content);
    this.ui.appendChild(this.menuEl);
    const r: Record<Screen, () => void> = {
      home: () => this.renderHome(content), play: () => this.renderPlay(content), settings: () => renderSettings(content, this),
      inventory: () => renderInventory(content, this), cases: () => renderCases(content, this), profile: () => renderProfile(content, this),
      leaderboards: () => renderLeaderboards(content, this), friends: () => renderFriends(content, this),
    };
    r[screen]();
  }

  private renderHome(c: HTMLElement) {
    c.append(h('div', { class: 'home' },
      h('div', { class: 'hero' },
        h('h1', { html: 'OPERATION<br><b>STRIKE</b>' }),
        h('p', {}, 'Round-based tactical combat. Plant or defuse the charge, manage your economy, and outplay your opponents across five original battlegrounds.'),
        h('div', { class: 'cta' },
          h('button', { class: 'btn primary', onclick: () => this.showMenu('play') }, 'Play'),
          h('button', { class: 'btn', onclick: () => { this.play.mode = 'practice'; this.showMenu('play'); } }, 'Practice Range'),
          h('button', { class: 'btn', onclick: () => this.showMenu('inventory') }, 'Inventory'))),
      h('div', { class: 'side' },
        h('div', { class: 'card' }, h('h3', {}, 'SEASON 1 · FIRST STRIKE'), h('div', { class: 'news', html: '<b>Five maps. One objective.</b>Dustline, Mirage City, Nuclear Facility, Vertical and Inferno District are live in all modes.<br><br><b>Ranked 5v5 & 3v3</b>Separate ratings and leaderboards. Climb from Recruit to Legend.<br><br><b>Free rewards only</b>Every case key is earned through play — never sold.' })),
        h('div', { class: 'card' }, h('h3', {}, 'DAILY CHALLENGES'), h('div', { class: 'news', id: 'home-challenges', html: session.user ? 'Loading…' : 'Sign in to track daily challenges and weekly missions.' })))));
    if (session.user) api.get('/api/progression/challenges').then((r: any) => { const el = document.getElementById('home-challenges'); if (el) el.innerHTML = r.challenges.map((ch: any) => `<b>${esc(ch.title)}</b>${ch.progress}/${ch.goal} · +${ch.xp} XP${ch.done ? ' ✔' : ''}<br>`).join('<br>'); }).catch(() => {});
  }

  private renderPlay(c: HTMLElement) {
    const p = this.play;
    const modes: { id: GameMode | 'friends'; name: string; desc: string; tag?: string }[] = [
      { id: 'competitive', name: 'Competitive 5v5', desc: 'Classic bomb defusal. MR12, overtime, full economy. Ranked when played online.', tag: 'RANKED' },
      { id: 'wingman', name: 'Competitive 3v3', desc: 'Smaller tactical matches, first to 9 rounds. Separate 3v3 rating.', tag: 'RANKED' },
      { id: 'casual', name: 'Casual', desc: 'Relaxed bomb defusal with no friendly fire.' },
      { id: 'deathmatch', name: 'Deathmatch', desc: 'Instant respawns, free weapons, free-for-all scoreboard.' },
      { id: 'practice', name: 'Practice', desc: 'Unlimited ammo & money, recoil training, grenade trajectories, bot targets.' },
      { id: 'custom', name: 'Custom Match', desc: 'Your rules: round limits, bot difficulty, friendly fire, passwords.' },
      { id: 'friends', name: 'Play With Friends', desc: 'Form a party and play together against bots or queue up.', tag: 'PARTY' },
    ];
    c.append(h('div', { class: 'screen-title' }, 'PLAY'), h('div', { class: 'screen-sub' }, api.online ? 'Online services available — matchmaking, parties and ranked play are enabled.' : 'Offline mode — all modes are playable against bots on a local server.'));
    const modeGrid = h('div', { class: 'grid modes' });
    for (const m of modes) modeGrid.append(h('button', { class: 'mode' + (p.mode === m.id ? ' on' : ''), onclick: () => { if (m.id === 'friends') { this.showMenu('friends'); return; } p.mode = m.id as GameMode; audio.play('ui_click'); this.showMenu('play'); } },
      m.tag ? h('span', { class: 'pill tag' }, m.tag) : null, h('h3', {}, m.name), h('p', {}, m.desc)));
    c.append(modeGrid, h('h3', { style: { margin: '24px 0 10px' } }, 'MAPS'));
    const mapGrid = h('div', { class: 'grid maps' });
    for (const id of MAP_IDS()) {
      const m = getMap(id); const on = p.maps.has(id);
      mapGrid.append(h('button', { class: 'mapcard' + (on ? ' on' : ''), title: m.description, 'data-map': id, onclick: () => { if (p.mode === 'competitive' || p.mode === 'wingman') { if (on && p.maps.size > 1) p.maps.delete(id); else p.maps.add(id); } else { p.maps.clear(); p.maps.add(id); } audio.play('ui_click'); this.showMenu('play'); } },
        this.thumbs[id] ? h('img', { class: 'thumb', src: this.thumbs[id], alt: m.name }) : h('div', { class: 'thumb', style: { height: '100%', background: '#1a2028' } }), h('div', { class: 'mn' }, m.name), h('div', { class: 'chk' }, on ? '✓' : '')));
    }
    c.append(mapGrid);
    this.renderThumbs();
    // options
    const opts = h('div', { class: 'options', style: { marginTop: '22px' } });
    const diff = h('div', { class: 'diff' });
    for (let d = 1; d <= 5; d++) diff.append(h('button', { class: p.difficulty === d ? 'on' : '', onclick: () => { p.difficulty = d as BotDifficulty; this.showMenu('play'); } }, BOT_DIFFICULTY_NAMES[d]));
    opts.append(h('label', {}, 'Bot difficulty', diff));
    if (p.mode !== 'deathmatch') opts.append(h('label', {}, 'Team', h('select', { onchange: (e: any) => (p.team = +e.target.value) }, h('option', { value: Team.CT, selected: p.team === Team.CT }, 'Task Force (CT)'), h('option', { value: Team.T, selected: p.team === Team.T }, 'Insurgents (T)'))));
    if (p.mode === 'custom') {
      opts.append(h('label', {}, 'Max rounds', h('select', { onchange: (e: any) => (p.rounds = +e.target.value) }, ...[8, 12, 16, 24, 30].map((n) => h('option', { value: n, selected: p.rounds === n }, String(n))))));
      opts.append(h('label', {}, 'Friendly fire', h('select', { onchange: (e: any) => (p.friendlyFire = e.target.value === '1') }, h('option', { value: '1', selected: p.friendlyFire }, 'On'), h('option', { value: '0', selected: !p.friendlyFire }, 'Off'))));
      if (api.online) opts.append(h('label', {}, 'Room password (online)', h('input', { type: 'password', value: p.password, oninput: (e: any) => (p.password = e.target.value) })));
    }
    if (p.mode === 'practice') opts.append(h('label', {}, 'Target bots', h('select', { onchange: (e: any) => (p.practiceBots = +e.target.value) }, ...[0, 1, 3, 5, 8].map((n) => h('option', { value: n, selected: p.practiceBots === n }, String(n))))));
    c.append(h('h3', { style: { margin: '24px 0 10px' } }, 'OPTIONS'), opts);
    const ranked = (p.mode === 'competitive' || p.mode === 'wingman') && api.online && session.user;
    const status = h('div', { class: 'queue-status' });
    const bar = h('div', { class: 'playbar' },
      h('div', { class: 'sum', html: `<b>${modeLabel(p.mode)}</b> · ${[...p.maps].map((m) => getMap(m).name).join(', ')} · Bots: ${BOT_DIFFICULTY_NAMES[p.difficulty]}` }), status);
    if (ranked) bar.append(h('button', { class: 'btn primary', onclick: () => this.queueRanked(status) }, 'Find Match'));
    if (api.online && session.user && p.mode !== 'practice') bar.append(h('button', { class: 'btn', onclick: () => this.hostOnline() }, 'Host Online Server'));
    bar.append(h('button', { class: ranked ? 'btn' : 'btn primary', onclick: () => this.startLocal() }, ranked ? 'Play vs Bots (offline)' : 'Start'));
    c.append(bar);
    if (api.online) this.renderServerBrowser(c);
  }

  private async renderServerBrowser(c: HTMLElement) {
    const box = h('div', { class: 'card', style: { marginTop: '18px' } }, h('h3', {}, 'SERVER BROWSER'));
    c.insertBefore(box, c.querySelector('.playbar'));
    try {
      const { servers } = await api.get('/api/servers');
      if (!servers.length) { box.append(h('div', { class: 'screen-sub' }, 'No public servers right now. Host one with "Host Online Server".')); return; }
      const tbl = h('table', { class: 'hist', html: '<tr><th>Name</th><th>Mode</th><th>Map</th><th>Players</th><th>Round</th><th></th></tr>' });
      for (const s of servers) {
        const tr = h('tr', { html: `<td>${s.password ? '🔒 ' : ''}${esc(s.name)}</td><td>${modeLabel(s.mode)}</td><td>${esc(getMap(s.map).name)}</td><td>${s.players}/${s.max} (+${s.bots} bots)</td><td>${s.round}</td>` });
        tr.append(h('td', {}, h('button', { class: 'btn small', disabled: !session.user, onclick: () => { const pw = s.password ? prompt('Server password') ?? '' : undefined; this.joinServer(s.id, pw, this.play.team); } }, 'Join')));
        tbl.append(tr);
      }
      box.append(tbl);
    } catch (e: any) { box.append(h('div', { class: 'screen-sub' }, e.message)); }
  }

  private buildConfig(): MatchConfig {
    const p = this.play; const map = [...p.maps][Math.floor(Math.random() * p.maps.size)];
    const over: Partial<MatchConfig> = { botDifficulty: p.difficulty };
    if (p.mode === 'custom') { over.maxRounds = p.rounds; over.friendlyFire = p.friendlyFire; }
    return modePreset(p.mode, map, over);
  }

  async startLocal() {
    const cfg = this.buildConfig();
    const cos = await this.cosmeticsFor(this.play.team);
    const extraBots = this.play.mode === 'practice' ? Array.from({ length: this.play.practiceBots }, (_, i) => ({ team: i % 3 === 2 ? this.play.team : (this.play.team === Team.CT ? Team.T : Team.CT), difficulty: this.play.difficulty })) : [];
    this.launch(new LocalTransport({ config: cfg, playerName: session.user?.username ?? session.guestName, team: this.play.mode === 'deathmatch' ? undefined : this.play.team, cosmetics: cos, extraBots }), cfg);
  }

  async hostOnline() {
    try {
      const cfg = this.buildConfig();
      const r: any = await api.post('/api/servers', { config: cfg, password: this.play.password || undefined, name: `${session.user!.username}'s server` });
      this.joinServer(r.serverId, this.play.password || undefined);
    } catch (e: any) { toast(e.message, true); }
  }

  /** Join a dedicated server using a signed ticket (matchmaking, party, reconnection). */
  joinTicket(ticket: string) { this.launch(new WsTransport(api.wsUrl(`/ws/game?ticket=${encodeURIComponent(ticket)}`)), null); }
  viewProfile(id: string) { this.showMenu('profile'); const c = this.menuEl?.querySelector('.content') as HTMLElement; if (c) { c.innerHTML = ''; renderProfile(c, this, id); } }

  async joinServer(serverId: string, password?: string, team?: Team) {
    const t = await api.post('/api/servers/' + serverId + '/ticket', { password, team }).catch((e: any) => { toast(e.message, true); return null; }) as any;
    if (!t) return;
    const ws = new WsTransport(api.wsUrl(`/ws/game?ticket=${encodeURIComponent(t.ticket)}`));
    this.launch(ws, null);
  }

  async queueRanked(status: HTMLElement) {
    const queue = this.play.mode === 'wingman' ? '3v3' : '5v5';
    try {
      await api.post('/api/matchmaking/queue', { queue, maps: [...this.play.maps] });
      status.innerHTML = '<div class="spinner"></div><span>Searching for players…</span><button class="btn small">Cancel</button>';
      status.querySelector('button')!.addEventListener('click', async () => { await api.post('/api/matchmaking/leave', {}); status.innerHTML = ''; });
    } catch (e: any) { toast(e.message, true); }
  }

  async cosmeticsFor(team: Team): Promise<any> {
    if (!session.user || !api.online) return undefined;
    try { return (await api.get('/api/inventory/cosmetics?team=' + (team === Team.T ? 'T' : 'CT')) as any).cosmetics; } catch { return undefined; }
  }

  launch(transport: Transport, cfg: MatchConfig | null) {
    this.clearUi();
    const loading = h('div', { class: 'loading' }, h('div', { class: 'box' },
      h('h2', {}, cfg ? getMap(cfg.mapId).name.toUpperCase() : 'CONNECTING'), h('div', { class: 'screen-sub' }, cfg ? modeLabel(cfg.mode) : 'Joining dedicated server…'),
      h('div', { class: 'bar' }, h('div')), h('div', { class: 'tip' }, 'TIP: ' + TIPS[Math.floor(Math.random() * TIPS.length)])));
    this.ui.appendChild(loading);
    this.menuLoop = false;
    audio.ensure();
    let removed = false;
    transport.onMessage((m) => { if (m.t === 'welcome' && !removed) { removed = true; setTimeout(() => loading.remove(), 250); } });
    transport.onClose((r) => { if (!removed) { removed = true; loading.remove(); toast('Connection failed: ' + r, true); this.game = null; this.showMenu('play'); } });
    this.social?.render();
    this.game = new GameClient(this.renderer, this.ui, transport, {
      playerName: session.user?.username ?? session.guestName,
      onExit: (result) => { this.game = null; this.showResults(result); this.social?.render(); session.refresh().catch(() => {}); },
    });
    setTimeout(() => this.renderer.canvas.requestPointerLock?.(), 100);
  }

  showResults(result: any) {
    this.menuLoop = true;
    requestAnimationFrame(() => { const loop = () => { if (this.menuLoop && !this.game) { this.renderer.flythrough(1 / 60); this.renderer.render(false); requestAnimationFrame(loop); } }; loop(); });
    if (!result || result.partial) { this.showMenu('play'); return; }
    const myName = session.user?.username ?? session.guestName;
    const me = result.players.find((p: any) => !p.bot && (p.accountId === session.user?.id || p.name === myName));
    const won = me && result.winner === me.team; const draw = result.winner === 0;
    const rows = (team: number | null) => result.players.filter((p: any) => team === null || p.team === team).sort((a: any, b: any) => b.stats.score - a.stats.score).map((p: any) =>
      `<tr class="${p === me ? 'me' : ''}"><td>${p.bot ? '<i class="botTag">BOT</i>' : ''}${esc(p.name)}</td><td>${p.stats.kills}</td><td>${p.stats.deaths}</td><td>${p.stats.assists}</td><td>${Math.round(p.stats.damage / Math.max(1, result.roundsPlayed))}</td><td>${p.stats.kills ? Math.round(p.stats.hsKills / p.stats.kills * 100) : 0}%</td><td>${p.stats.mvps}</td><td>${p.stats.score}</td></tr>`).join('');
    const head = '<tr><th>Player</th><th>K</th><th>D</th><th>A</th><th>ADR</th><th>HS%</th><th>MVP</th><th>Score</th></tr>';
    const dm = result.mode === 'deathmatch';
    const el = h('div', { class: 'results' });
    el.innerHTML = `<h1 class="${dm ? '' : draw ? '' : won ? 'win' : 'loss'}">${dm ? 'MATCH COMPLETE' : draw ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT'}</h1>
      <div class="score">${esc(getMap(result.mapId).name)} · ${modeLabel(result.mode)}${dm ? '' : ` · ${result.score.CT} : ${result.score.T}`}</div>
      <div class="rewards" id="rewards">${result.rewards ? '' : '<div class="reward">Offline match<b>—</b>Sign in & play online to earn XP and rank</div>'}</div>
      ${dm ? `<table>${head}${rows(null)}</table>` : `<h3 style="color:var(--ct)">TASK FORCE</h3><table>${head}${rows(2)}</table><h3 style="color:var(--t)">INSURGENTS</h3><table>${head}${rows(1)}</table>`}
      <div style="text-align:center"><button class="btn primary" id="cont">Continue</button></div>`;
    if (result.rewards) {
      const rw = result.rewards; const r = el.querySelector('#rewards')!;
      r.innerHTML = `<div class="reward">XP EARNED<b>+${rw.xp}</b>Level ${rw.level}<div class="xpbar"><div style="width:${Math.round(rw.levelProgress * 100)}%"></div></div></div>` +
        (rw.rating ? `<div class="reward">${esc(rw.rating.queue)} RATING<b>${rw.rating.after} <small style="font-size:14px;color:${rw.rating.delta >= 0 ? 'var(--good)' : 'var(--bad)'}">${rw.rating.delta >= 0 ? '+' : ''}${rw.rating.delta}</small></b>${esc(rw.rating.rank)}</div>` : '') +
        (rw.drops?.length ? `<div class="reward">ITEM DROP<b>🎁</b>${rw.drops.map((d: any) => esc(d.name)).join(', ')}</div>` : '') +
        (rw.challenges?.length ? `<div class="reward">CHALLENGES<b>${rw.challenges.length}</b>${rw.challenges.map((c: string) => esc(c)).join('<br>')}</div>` : '');
    }
    el.querySelector('#cont')!.addEventListener('click', () => { el.remove(); this.showMenu('play'); });
    this.clearUi(); this.ui.appendChild(el); this.menuEl = el;
    audio.play(won ? 'round_win' : 'ui_confirm', { volume: 0.6 });
  }
}

(window as any).app = new App();
