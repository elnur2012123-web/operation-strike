import { BUY_MENU, GRENADES, MapDef, PF, RosterEntry, Snapshot, Team, WEAPONS, itemName, itemPrice, teamAllowed, TEAM_NAMES, EQUIPMENT, STEP } from '@os/shared';
import { settings, keyName } from '../settings';

const el = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fmtTime = (s: number) => s < 0 ? '∞' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const weaponLabel = (id: string) => WEAPONS[id]?.name ?? (GRENADES as any)[id]?.name ?? id;

/** In-game heads-up display (DOM overlay). */
export class Hud {
  root = el('div', 'hud');
  private hp = el('div', 'hud-box hud-health'); private ammo = el('div', 'hud-box hud-ammo'); private money = el('div', 'hud-money');
  private top = el('div', 'hud-top'); private feed = el('div', 'hud-feed'); private chatBox = el('div', 'hud-chat'); private center = el('div', 'hud-center');
  private banner = el('div', 'hud-banner'); private slots = el('div', 'hud-slots'); private progress = el('div', 'hud-progress'); private net = el('div', 'hud-net');
  private flashEl = el('div', 'hud-flash'); private dmgEl = el('div', 'hud-damage'); private scopeEl = el('div', 'hud-scope'); private hit = el('div', 'hud-hitmarker');
  private cross = el('canvas', 'hud-cross') as HTMLCanvasElement; private radar = el('canvas', 'hud-radar') as HTMLCanvasElement; private radarBase: HTMLCanvasElement | null = null;
  private spec = el('div', 'hud-spec'); private bombEl = el('div', 'hud-bomb'); private location = el('div', 'hud-location'); private teamBar = el('div', 'hud-teambar');
  buy = el('div', 'buymenu hidden'); scoreboard = el('div', 'scoreboard hidden'); chatInput = el('input', 'chat-input hidden') as HTMLInputElement;
  practice = el('div', 'practice-panel hidden'); radio = el('div', 'radio-menu hidden');
  private lastHtml = new Map<HTMLElement, string>();
  private map: MapDef | null = null;
  onBuy: (id: string) => void = () => {};
  onChat: (msg: string, team: boolean) => void = () => {};
  onRadio: (msg: string) => void = () => {};
  chatTeam = false;
  crossSpread = 0;

  constructor(parent: HTMLElement) {
    for (const e of [this.top, this.radar, this.location, this.teamBar, this.feed, this.chatBox, this.center, this.banner, this.hp, this.money, this.ammo, this.slots, this.progress, this.net, this.spec, this.bombEl, this.cross, this.hit, this.dmgEl, this.scopeEl, this.flashEl, this.buy, this.scoreboard, this.chatInput, this.practice, this.radio]) this.root.appendChild(e);
    parent.appendChild(this.root);
    this.root.style.setProperty('--hud-scale', String(settings.hudScale));
    this.root.style.setProperty('--hud-color', settings.hudColor);
    this.radar.width = this.radar.height = 230;
    this.chatInput.maxLength = 200;
    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { const v = this.chatInput.value.trim(); if (v) this.onChat(v, this.chatTeam); this.closeChat(); }
      if (e.key === 'Escape') this.closeChat();
    });
    this.drawCrosshair();
  }

  private set(e: HTMLElement, html: string) { if (this.lastHtml.get(e) !== html) { e.innerHTML = html; this.lastHtml.set(e, html); } }
  destroy() { this.root.remove(); }

  setMap(map: MapDef) { this.map = map; this.radarBase = renderRadarBase(map); }

  openChat(team: boolean) { this.chatTeam = team; this.chatInput.classList.remove('hidden'); this.chatInput.placeholder = team ? 'Team chat…' : 'All chat…'; this.chatInput.value = ''; setTimeout(() => this.chatInput.focus(), 0); }
  closeChat() { this.chatInput.classList.add('hidden'); this.chatInput.blur(); }
  get chatOpen() { return !this.chatInput.classList.contains('hidden'); }

  drawCrosshair() {
    const c = this.cross, ch = settings.crosshair; const s = 80; c.width = c.height = s; const g = c.getContext('2d')!; g.clearRect(0, 0, s, s);
    const mid = s / 2, gap = ch.gap + this.crossSpread, len = ch.size, th = ch.thickness;
    const draw = (fn: () => void) => { if (ch.outline) { g.strokeStyle = 'rgba(0,0,0,0.85)'; g.lineWidth = th + 2; g.fillStyle = 'rgba(0,0,0,0.85)'; fn(); } g.strokeStyle = ch.color; g.fillStyle = ch.color; g.lineWidth = th; fn(); };
    const lines = () => { g.beginPath(); g.moveTo(mid - gap - len, mid); g.lineTo(mid - gap, mid); g.moveTo(mid + gap, mid); g.lineTo(mid + gap + len, mid); g.moveTo(mid, mid - gap - len); g.lineTo(mid, mid - gap); g.moveTo(mid, mid + gap); g.lineTo(mid, mid + gap + len); g.stroke(); };
    if (ch.style === 'classic' || ch.style === 'cross-dot') draw(lines);
    if (ch.style === 'dot' || ch.style === 'cross-dot') draw(() => { g.beginPath(); g.arc(mid, mid, Math.max(1.5, th), 0, Math.PI * 2); g.fill(); });
    if (ch.style === 'circle') draw(() => { g.beginPath(); g.arc(mid, mid, gap + len / 2, 0, Math.PI * 2); g.stroke(); });
  }

  update(s: HudState) {
    const snap = s.snap, self = snap.self, me = s.me;
    const T = me?.team === Team.T;
    this.root.classList.toggle('team-t', T); this.root.classList.toggle('team-ct', !T);
    // health/armor
    if (self && me?.alive) {
      const hpCls = self.hp <= 25 ? 'low' : '';
      this.set(this.hp, `<div class="stat ${hpCls}"><svg viewBox="0 0 24 24"><path d="M10 3h4v7h7v4h-7v7h-4v-7H3v-4h7z"/></svg><b>${self.hp}</b></div><div class="stat"><svg viewBox="0 0 24 24"><path d="M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5z"/></svg><b>${self.ar}</b>${self.hm ? '<i class="helm">H</i>' : ''}</div>${self.kit ? '<div class="kit">KIT</div>' : ''}`);
      this.set(this.money, `<span>$</span>${self.money}${self.canBuy ? `<em>Press ${keyName(settings.keys.buy)} to buy</em>` : ''}`);
      const w = self.slot === 'primary' ? self.primary : self.slot === 'secondary' ? self.secondary : undefined;
      const wname = self.slot === 'grenade' ? weaponLabel(self.nades[self.nadeSel] ?? '') : self.slot === 'melee' ? 'Knife' : self.slot === 'bomb' ? 'Demolition Charge' : w ? weaponLabel(w[0]) : '';
      const lowAmmo = w && w[1] <= Math.ceil(WEAPONS[w[0]].mag * 0.2);
      this.set(this.ammo, `<div class="wname">${esc(wname)}${self.burst ? ' <i>BURST</i>' : ''}</div>${w ? `<div class="clip ${lowAmmo ? 'low' : ''}">${s.predClip ?? w[1]}<span>/ ${w[2]}</span></div>` : ''}${self.reload > 0 ? `<div class="reloadbar"><div style="width:${Math.round(self.reload * 100)}%"></div></div>` : ''}`);
      const slot = (n: number, label: string, active: boolean, has: boolean) => has ? `<div class="slot ${active ? 'on' : ''}"><kbd>${n}</kbd>${esc(label)}</div>` : '';
      this.set(this.slots, slot(1, self.primary ? weaponLabel(self.primary[0]) : '', self.slot === 'primary', !!self.primary) + slot(2, self.secondary ? weaponLabel(self.secondary[0]) : '', self.slot === 'secondary', !!self.secondary) + slot(3, 'Knife', self.slot === 'melee', true) +
        (self.nades.length ? `<div class="slot ${self.slot === 'grenade' ? 'on' : ''}"><kbd>4</kbd>${self.nades.map((g, i) => `<span class="nade nade-${g} ${self.slot === 'grenade' && i === self.nadeSel ? 'sel' : ''}" title="${weaponLabel(g)}"></span>`).join('')}</div>` : '') + slot(5, 'Charge', self.slot === 'bomb', !!self.bomb));
      this.hp.style.display = this.ammo.style.display = this.slots.style.display = '';
    } else { this.hp.style.display = this.ammo.style.display = this.slots.style.display = 'none'; this.set(this.money, ''); }
    // top bar
    const r = snap.round;
    const alive = (t: Team) => s.roster.filter((p) => p.team === t).map((p) => { const ps = snap.players.find((x) => x.id === p.id); const a = ps ? ps.a : (s.deadSet.has(p.id) ? 0 : 1); return `<i class="pip ${a ? '' : 'dead'}"></i>`; }).join('');
    const phaseLbl = r.phase === 'freeze' ? 'BUY TIME' : r.phase === 'planted' ? '' : r.phase === 'over' ? 'ROUND OVER' : r.phase === 'warmup' ? 'WARMUP' : '';
    const timer = r.phase === 'planted' ? '<span class="bombicon pulse">✹</span>' : fmtTime(r.timeLeft);
    const mode = s.mode;
    if (mode === 'deathmatch' || mode === 'practice') {
      const top3 = s.roster.slice().sort((a, b) => b.stats.sc - a.stats.sc).slice(0, 3);
      this.set(this.top, `<div class="tb-mode">${mode === 'practice' ? 'PRACTICE' : 'DEATHMATCH'}</div><div class="tb-timer">${timer}</div>${mode === 'deathmatch' ? `<div class="tb-dm">${top3.map((p, i) => `<span>${i + 1}. ${esc(p.name)} <b>${p.stats.sc}</b></span>`).join('')}</div>` : ''}`);
    } else {
      this.set(this.top, `<div class="tb-team ct"><div class="pips">${alive(Team.CT)}</div><b>${r.sCT}</b></div><div class="tb-mid"><div class="tb-timer ${r.timeLeft < 10 && r.phase === 'live' ? 'urgent' : ''}">${timer}</div><div class="tb-phase">${phaseLbl || `ROUND ${r.num}`}</div></div><div class="tb-team t"><b>${r.sT}</b><div class="pips">${alive(Team.T)}</div></div>`);
    }
    // bomb status
    const b = r.bomb;
    this.set(this.bombEl, b.s === 'planted' ? `<div class="bomb-planted">CHARGE PLANTED ${b.site ? 'AT ' + b.site : ''}<div class="bar"><div style="width:${Math.max(0, b.explodeIn / 40 * 100)}%"></div></div>${b.defuse > 0 ? `<div class="defusing">DEFUSING ${b.defuse.toFixed(1)}s</div>` : ''}</div>` : (T && b.s === 'dropped') ? '<div class="bomb-dropped">CHARGE DROPPED</div>' : '');
    // plant / defuse progress
    const prog = self ? (self.plant > 0 ? ['PLANTING', self.plant] : self.defuse > 0 ? ['DEFUSING', self.defuse] : null) : null;
    this.set(this.progress, prog ? `<div class="lbl">${prog[0]}</div><div class="bar"><div style="width:${Math.min(100, (prog[1] as number) * 100)}%"></div></div>` : '');
    // location
    this.set(this.location, s.location ? esc(s.location) : '');
    // spectating
    this.set(this.spec, s.spectating ? `<div>SPECTATING <b>${esc(s.spectating)}</b></div>` : (me && !me.alive && mode !== 'deathmatch' && mode !== 'practice') ? '<div>YOU ARE DEAD</div>' : (me && !me.alive) ? '<div>RESPAWNING…</div>' : '');
    // net
    if (settings.showNet || settings.showFps) this.set(this.net, `${settings.showFps ? `<span>${Math.round(s.fps)} FPS</span>` : ''}${settings.showNet ? `<span class="${s.rtt > 120 ? 'bad' : s.rtt > 70 ? 'warn' : ''}">${Math.round(s.rtt)} ms</span><span class="${s.loss > 0.03 ? 'bad' : ''}">${(s.loss * 100).toFixed(1)}% loss</span><span>${s.kbps.toFixed(0)} kbps</span>` : ''}${s.local ? '<span>LOCAL SERVER</span>' : ''}`);
    // flash
    if (self) { const [rem, dur] = self.flash; const a = rem > 0 ? Math.min(1, rem / Math.max(0.6, Math.min(dur, 2.2))) : 0; this.flashEl.style.opacity = String(a); }
    // scope
    this.scopeEl.classList.toggle('on', !!self && self.scope > 0 && !!s.scoped);
    this.cross.style.display = self && self.scope > 0 && s.scoped ? 'none' : (s.hideCross ? 'none' : '');
    if (settings.crosshair.dynamic) { const sp = Math.min(14, s.spread * 2.2); if (Math.abs(sp - this.crossSpread) > 0.4) { this.crossSpread = sp; this.drawCrosshair(); } }
    this.drawRadar(s);
    if (!this.scoreboard.classList.contains('hidden')) this.renderScoreboard(s);
  }

  private drawRadar(s: HudState) {
    const c = this.radar, g = c.getContext('2d')!, map = this.map; if (!map || !this.radarBase) return;
    const size = c.width; g.clearRect(0, 0, size, size);
    const me = s.camPos; const zoom = 2.2 * settings.minimapZoom; // px per meter
    g.save(); g.beginPath(); g.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = 'rgba(10,14,18,0.82)'; g.fillRect(0, 0, size, size);
    g.translate(size / 2, size / 2);
    if (settings.minimapRotate) g.rotate(s.camYaw);
    g.scale(zoom / RADAR_PPM, zoom / RADAR_PPM);
    g.translate(-me.x * RADAR_PPM, -me.z * RADAR_PPM);
    g.globalAlpha = 0.95; g.drawImage(this.radarBase, 0, 0); g.globalAlpha = 1;
    g.restore();
    const toScreen = (x: number, z: number) => { let dx = (x - me.x) * zoom, dz = (z - me.z) * zoom; if (settings.minimapRotate) { const cs = Math.cos(s.camYaw), sn = Math.sin(s.camYaw); const rx = dx * cs - dz * sn, rz = dx * sn + dz * cs; dx = rx; dz = rz; } return [size / 2 + dx, size / 2 + dz]; };
    // bombsite labels
    g.font = 'bold 16px Rajdhani'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const id of ['A', 'B'] as const) { const b = map.bombsites[id]; const [x, y] = toScreen((b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2); g.fillStyle = 'rgba(255,90,70,0.9)'; g.fillText(id, x, y); }
    for (const p of s.snap.players) {
      if (p.id === s.meId && !s.spectating) continue;
      const friendly = s.me && p.tm === s.me.team && s.mode !== 'deathmatch';
      const [x, y] = toScreen(p.p[0], p.p[2]);
      if (!p.a) { g.fillStyle = 'rgba(200,200,200,0.5)'; g.font = 'bold 11px Inter'; g.fillText('✕', x, y); continue; }
      g.fillStyle = friendly ? (p.f & PF.HAS_BOMB ? '#ffb02e' : '#4fc3f7') : '#ff4d4d';
      g.beginPath(); g.arc(x, y, 4.5, 0, Math.PI * 2); g.fill();
      if (friendly) { const a = -p.y + (settings.minimapRotate ? s.camYaw : 0) - Math.PI / 2; g.strokeStyle = g.fillStyle; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); g.stroke(); }
    }
    const bomb = s.snap.round.bomb;
    if (bomb.p) { const [x, y] = toScreen(bomb.p[0], bomb.p[2]); g.fillStyle = bomb.s === 'planted' ? (Math.floor(performance.now() / 300) % 2 ? '#ff2020' : '#ffb02e') : '#ffb02e'; g.fillRect(x - 4, y - 4, 8, 8); }
    // self arrow
    g.save(); g.translate(size / 2, size / 2); g.rotate(settings.minimapRotate ? 0 : -s.camYaw); g.fillStyle = '#fff'; g.beginPath(); g.moveTo(0, -8); g.lineTo(5, 6); g.lineTo(0, 3); g.lineTo(-5, 6); g.closePath(); g.fill(); g.restore();
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 2; g.beginPath(); g.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2); g.stroke();
  }

  killfeed(k: { killer: string; kTeam: Team; victim: string; vTeam: Team; assist?: string; weapon: string; hs: boolean; wb: boolean; smoke: boolean; fa: boolean; mine: boolean; noscope: boolean }) {
    const cls = (t: Team) => (t === Team.T ? 't' : 'ct');
    const row = el('div', 'kf ' + (k.mine ? 'mine' : ''), `${k.killer ? `<span class="${cls(k.kTeam)}">${esc(k.killer)}</span>` : ''}${k.assist ? ` <span class="assist">+ ${k.fa ? '⚡' : ''}${esc(k.assist)}</span>` : ''} <span class="w">${esc(weaponLabel(k.weapon))}</span>${k.noscope ? '<i>NOSCOPE</i>' : ''}${k.smoke ? '<i>SMOKE</i>' : ''}${k.wb ? '<i>WALL</i>' : ''}${k.hs ? '<i class="hs">HS</i>' : ''} <span class="${cls(k.vTeam)}">${esc(k.victim)}</span>`);
    this.feed.prepend(row); while (this.feed.children.length > 6) this.feed.lastChild?.remove();
    setTimeout(() => row.classList.add('fade'), 6000); setTimeout(() => row.remove(), 7000);
  }
  chat(name: string, team: Team, msg: string, teamOnly: boolean, radio = false) {
    const row = el('div', 'cm', `${teamOnly ? '<em>(TEAM)</em> ' : ''}${radio ? '<em>[RADIO]</em> ' : ''}<b class="${team === Team.T ? 't' : 'ct'}">${esc(name)}</b>: ${esc(msg)}`);
    this.chatBox.appendChild(row); while (this.chatBox.children.length > 8) this.chatBox.firstChild?.remove();
    setTimeout(() => row.classList.add('fade'), 9000); setTimeout(() => row.remove(), 10000);
  }
  centerMsg(text: string, ms = 2200) { if (!text) return; this.center.textContent = text; this.center.classList.add('on'); clearTimeout((this.center as any)._t); (this.center as any)._t = setTimeout(() => this.center.classList.remove('on'), ms); }
  showBanner(title: string, sub: string, cls: string, ms = 4000) {
    this.banner.className = 'hud-banner on ' + cls; this.banner.innerHTML = `<div class="t">${esc(title)}</div><div class="s">${esc(sub)}</div>`;
    clearTimeout((this.banner as any)._t); (this.banner as any)._t = setTimeout(() => this.banner.classList.remove('on'), ms);
  }
  damageFrom(angle: number, amount: number) {
    const d = el('div', 'dmg-ind'); d.style.transform = `rotate(${angle}rad) translateY(-140px)`; d.style.opacity = String(Math.min(1, 0.4 + amount / 60));
    this.dmgEl.appendChild(d); setTimeout(() => d.remove(), 900);
    this.root.classList.add('hurt'); setTimeout(() => this.root.classList.remove('hurt'), 150);
  }
  hitmarker(kill: boolean, head: boolean) { this.hit.className = 'hud-hitmarker on ' + (kill ? 'kill' : '') + (head ? ' head' : ''); clearTimeout((this.hit as any)._t); (this.hit as any)._t = setTimeout(() => (this.hit.className = 'hud-hitmarker'), 160); }
  moneyPopup(amount: number, reason: string) {
    const p = el('div', 'money-pop ' + (amount < 0 ? 'neg' : ''), `${amount > 0 ? '+' : '-'}$${Math.abs(amount)} <small>${esc(reason)}</small>`); this.money.appendChild(p); setTimeout(() => p.remove(), 2500);
  }

  // ------------------------------------------------------------------ buy menu
  toggleBuy(show: boolean, s?: HudState) { this.buy.classList.toggle('hidden', !show); if (show && s) this.renderBuy(s); }
  get buyOpen() { return !this.buy.classList.contains('hidden'); }
  renderBuy(s: HudState) {
    const self = s.snap.self; if (!self || !s.me) return;
    const team = s.me.team; const free = s.mode === 'practice' || s.mode === 'deathmatch';
    const owned = new Set([self.primary?.[0], self.secondary?.[0], ...self.nades]);
    let html = `<div class="buy-head"><h2>BUY MENU</h2><div class="buy-money">$${self.money}</div><div class="buy-hint">Click to purchase · ${keyName(settings.keys.buy)} / Esc to close</div></div><div class="buy-cols">`;
    for (const cat of BUY_MENU) {
      html += `<div class="buy-col"><h3>${cat.label}</h3>`;
      for (const id of cat.items) {
        const w = WEAPONS[id]; const g = (GRENADES as any)[id]; const teamReq = w?.team ?? g?.team ?? (id === 'defuser' ? 'CT' : 'any');
        if (!teamAllowed(teamReq, team)) continue;
        const price = itemPrice(id); const afford = free || self.money >= price;
        const stat = w ? `<div class="bstats"><span>DMG ${w.damage}${w.pellets ? '×' + w.pellets : ''}</span><span>RPM ${Math.round(60 / w.fireInterval)}</span><span>${w.mag}/${w.reserve}</span></div>` : '';
        html += `<button class="buy-item ${afford ? '' : 'poor'} ${owned.has(id) ? 'owned' : ''}" data-id="${id}"><div class="bn">${esc(itemName(id))}</div><div class="bp">$${price}</div>${stat}${w ? `<div class="barch">${esc(w.archetype)}</div>` : ''}</button>`;
      }
      html += '</div>';
    }
    html += '</div>';
    this.buy.innerHTML = html;
    this.buy.querySelectorAll<HTMLButtonElement>('.buy-item').forEach((b) => b.addEventListener('click', () => { this.onBuy(b.dataset.id!); }));
  }

  toggleScoreboard(show: boolean, s?: HudState) { this.scoreboard.classList.toggle('hidden', !show); if (show && s) this.renderScoreboard(s); }
  renderScoreboard(s: HudState) {
    const rows = (t: Team | null) => s.roster.filter((p) => t === null || p.team === t).sort((a, b) => b.stats.sc - a.stats.sc).map((p) => {
      const ps = s.snap.players.find((x) => x.id === p.id); const dead = ps ? !ps.a : s.deadSet.has(p.id);
      const hs = p.stats.k ? Math.round((p.stats.hs / p.stats.k) * 100) : 0; const rounds = Math.max(1, s.snap.round.num - 1);
      const money = ps && ps.mo >= 0 && s.me && p.team === s.me.team ? `$${ps.mo}` : '';
      return `<tr class="${p.id === s.meId ? 'me' : ''} ${dead ? 'dead' : ''}"><td class="nm">${p.bot ? '<i class="botTag">BOT</i>' : ''}${esc(p.name)}${p.connected ? '' : ' <em>(DC)</em>'}</td><td>${money}</td><td>${p.stats.k}</td><td>${p.stats.d}</td><td>${p.stats.a}</td><td>${Math.round(p.stats.dmg / rounds)}</td><td>${hs}%</td><td>${p.stats.mvp ? '★' + p.stats.mvp : ''}</td><td>${p.stats.sc}</td><td>${p.bot ? 'BOT' : p.ping}</td></tr>`;
    }).join('');
    const head = '<tr><th>Player</th><th>Money</th><th>K</th><th>D</th><th>A</th><th>ADR</th><th>HS%</th><th>MVP</th><th>Score</th><th>Ping</th></tr>';
    const r = s.snap.round;
    const history = s.roundHistory.map((h) => `<i class="rh ${h.winner === Team.T ? 't' : 'ct'}" title="${h.reason}">${h.reason === 'bomb_exploded' ? '✹' : h.reason === 'bomb_defused' ? '✂' : h.reason === 'time' ? '⏱' : '☠'}</i>`).join('');
    const body = s.mode === 'deathmatch' ? `<table>${head}${rows(null)}</table>` :
      `<div class="sb-team ct"><div class="sb-h"><b>${TEAM_NAMES[Team.CT]}</b><span>${r.sCT}</span></div><table>${head}${rows(Team.CT)}</table></div><div class="sb-history">${history}</div><div class="sb-team t"><div class="sb-h"><b>${TEAM_NAMES[Team.T]}</b><span>${r.sT}</span></div><table>${head}${rows(Team.T)}</table></div>`;
    this.set(this.scoreboard, `<div class="sb-title">${esc(s.mapName)} · ${s.mode.toUpperCase()}</div>${body}`);
  }

  renderPractice(onAction: (a: string, arg?: any) => void) {
    this.practice.innerHTML = `<h3>PRACTICE</h3>
      <button data-a="addBot" data-arg='{"team":2,"difficulty":3}'>+ Enemy bot</button><button data-a="addBot" data-arg='{"team":1,"difficulty":3}'>+ Friendly bot</button>
      <button data-a="kickBots">Kick all bots</button>
      <label>Bot behavior <select data-a="botBehavior"><option value="static">Static targets</option><option value="strafe">Strafing targets</option><option value="normal">Full AI</option></select></label>
      <label><input type="checkbox" data-a="infiniteAmmo" checked/> Infinite ammo</label>
      <button data-a="clearUtility">Clear smokes &amp; fires</button>
      <p class="hint">Grenade trajectory preview is shown while holding a grenade. Press P to hide this panel.</p>`;
    this.practice.querySelectorAll<HTMLElement>('[data-a]').forEach((e) => {
      const a = e.dataset.a!;
      if (e.tagName === 'BUTTON') e.addEventListener('click', () => onAction(a, e.dataset.arg ? JSON.parse(e.dataset.arg) : undefined));
      else e.addEventListener('change', () => onAction(a, (e as HTMLInputElement).type === 'checkbox' ? (e as HTMLInputElement).checked : (e as HTMLSelectElement).value));
    });
  }

  private voiceEl = el('div', 'hud-voice');
  voiceIndicator(names: string[], me: boolean) {
    if (!this.voiceEl.parentElement) this.root.appendChild(this.voiceEl);
    this.set(this.voiceEl, (me ? '<div class="me">🎙 You</div>' : '') + names.map((n) => `<div>🔊 ${n.replace(/[<>&]/g, '')}</div>`).join(''));
  }
  renderRadio(show: boolean) {
    this.radio.classList.toggle('hidden', !show);
    this.radio.innerHTML = '<h4>RADIO</h4>' + RADIO_MSGS.map((m, i) => `<div><kbd>${i + 1}</kbd>${m}</div>`).join('');
  }
}

export const RADIO_MSGS = ['Enemy spotted', 'Need backup', 'Go A', 'Go B', 'Rotate!', 'Hold this position', 'Fall back', 'Affirmative', 'Negative', 'Nice shot!'];

export interface HudState {
  snap: Snapshot; me?: { team: Team; alive: boolean }; meId: number; roster: RosterEntry[]; mode: string; mapName: string;
  fps: number; rtt: number; loss: number; kbps: number; local: boolean; spread: number; scoped: boolean; hideCross?: boolean;
  camPos: { x: number; y: number; z: number }; camYaw: number; location: string; spectating: string; deadSet: Set<number>; predClip?: number;
  roundHistory: { winner: Team; reason: string }[];
}

const RADAR_PPM = 4; // radar base resolution: pixels per meter
/** Pre-renders the static top-down radar image from the map's grid layers. */
export function renderRadarBase(map: MapDef): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = map.cols * map.cell * RADAR_PPM; c.height = map.rows * map.cell * RADAR_PPM;
  const g = c.getContext('2d')!; const cs = map.cell * RADAR_PPM;
  g.fillStyle = '#1b2026'; g.fillRect(0, 0, c.width, c.height);
  map.layers.forEach((layer, li) => {
    for (let r = 0; r < map.rows; r++) for (let col = 0; col < map.cols; col++) {
      const ch = layer.grid[r][col];
      if (ch === ' ' || ch === 'H') continue;
      const wall = ch === '#' || ch === 'M' || ch === 'N' || ch === 'O' || ch === '=';
      if (wall && li > 0) continue;
      let color = wall ? '#2b323a' : '#8a929c';
      if (ch >= '1' && ch <= '9') { const v = 140 + (+ch) * 8; color = `rgb(${v},${v + 4},${v + 10})`; }
      if (ch === '_' || ch === 'D') color = '#6a7480';
      if (ch === 'c' || ch === 'C' || ch === 'w' || ch === 'o' || ch === 'p') color = '#5a6068';
      if (li > 0 && !wall) { const v = 150 + li * 25; color = `rgba(${v},${v + 8},${v + 20},0.85)`; }
      g.fillStyle = color; g.fillRect(col * cs, r * cs, cs + 0.5, cs + 0.5);
    }
  });
  for (const id of ['A', 'B'] as const) { const b = map.bombsites[id]; g.fillStyle = 'rgba(255,70,50,0.22)'; g.fillRect(b.min.x * RADAR_PPM, b.min.z * RADAR_PPM, (b.max.x - b.min.x) * RADAR_PPM, (b.max.z - b.min.z) * RADAR_PPM); }
  g.font = `bold ${Math.round(RADAR_PPM * 2.2)}px Inter`; g.fillStyle = 'rgba(255,255,255,0.55)'; g.textAlign = 'center';
  for (const co of map.callouts) { if (/Bombsite/.test(co.name)) continue; g.fillText(co.name.toUpperCase(), (co.rect.min.x + co.rect.max.x) / 2 * RADAR_PPM, (co.rect.min.z + co.rect.max.z) / 2 * RADAR_PPM); }
  void STEP; void EQUIPMENT;
  return c;
}
