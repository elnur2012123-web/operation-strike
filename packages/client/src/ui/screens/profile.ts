import { h, esc, toast } from '../dom';
import { api, session } from '../../net/api';
import { ACHIEVEMENTS, RANK_COLORS, RANK_TIERS, getMap, tierIndex, xpForLevel, levelFromXp, CATALOG } from '@os/shared';
import { modeLabel } from '../../game/client';
import { reportDialog } from './social';
import type { App } from '../../main';

export function rankBadge(rating: number, games: number, size = 54): string {
  if (games < 5) return `<div class="rank-badge" style="--rk:#5c6773;width:${size}px;height:${size}px"><span>?</span></div>`;
  const i = tierIndex(rating); const stars = '★'.repeat(1 + (i % 3));
  return `<div class="rank-badge" title="${RANK_TIERS[i]}" style="--rk:${RANK_COLORS[i]};width:${size}px;height:${size}px"><span>${stars}</span></div>`;
}

/** Player profile: rank, stats, favorite weapons, badges, season rewards, match history. */
export async function renderProfile(c: HTMLElement, app: App, accountId?: string) {
  const id = accountId ?? session.user?.id;
  if (!id) { c.append(h('div', { class: 'screen-title' }, 'PROFILE'), h('div', { class: 'screen-sub' }, 'Sign in to track statistics, ranks and match history.'), h('button', { class: 'btn primary', onclick: () => app.showLogin() }, 'Sign In')); return; }
  const p: any = await api.get('/api/profile/' + id);
  const mine = id === session.user?.id; const s = p.stats; const lv = levelFromXp(p.user.xp);
  const head = h('div', { class: 'profile-head' });
  head.innerHTML = `<div class="avatar big">${esc(p.user.username[0].toUpperCase())}</div>
    <div class="ph-main"><h1>${esc(p.user.username)}</h1><div class="screen-sub">Level ${lv.level} · Member since ${new Date(p.user.createdAt).toLocaleDateString()}</div>
      <div class="xpbar" style="width:320px"><div style="width:${Math.round(lv.into / lv.need * 100)}%"></div></div><div style="font-size:11px;color:var(--muted)">${lv.into} / ${xpForLevel(lv.level)} XP to level ${lv.level + 1}</div>
      <div class="badges">${p.achievements.map((a: any) => { const d = ACHIEVEMENTS.find((x) => x.id === a.id); return d ? `<span class="badge" title="${esc(d.title)}: ${esc(d.desc)}">${d.badge}</span>` : ''; }).join('')}</div></div>
    <div class="ph-ranks">${p.season.ratings.map((r: any) => `<div class="ph-rank">${rankBadge(r.rating, r.games)}<div><b>${r.queue}</b><div>${esc(r.rank)}</div><small>${r.games >= 5 ? r.rating + ' SR · ' : ''}${r.wins}W ${r.losses}L</small></div></div>`).join('')}</div>`;
  if (!mine) head.append(h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
    h('button', { class: 'btn small', onclick: async () => { try { await api.post('/api/friends/request', { username: p.user.username }); toast('Friend request sent'); } catch (e: any) { toast(e.message, true); } } }, 'Add Friend'),
    h('button', { class: 'btn small', onclick: () => reportDialog(p.user.id, p.user.username) }, 'Report')));
  c.append(head);
  const stat = (label: string, v: string | number) => `<div class="stat-tile"><b>${v}</b><span>${label}</span></div>`;
  const tiles = h('div', { class: 'stat-tiles', html: stat('Matches', s.matches) + stat('Win rate', s.winRate + '%') + stat('K/D', s.kd) + stat('Kills', s.kills) + stat('Headshot %', s.hsPct + '%') + stat('ADR', s.adr) + stat('Accuracy', s.accuracy + '%') + stat('MVPs', s.mvps) + stat('Plants', s.plants) + stat('Defuses', s.defuses) });
  c.append(tiles);
  const grid = h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginTop: '16px' } }); c.append(grid);
  grid.append(h('div', { class: 'card', html: `<h3>FAVORITE WEAPONS</h3>${p.favoriteWeapons.length ? p.favoriteWeapons.map((w: any) => `<div class="fav-w"><span>${esc(w.name)}</span><div class="bar"><div style="width:${Math.round(w.kills / p.favoriteWeapons[0].kills * 100)}%"></div></div><b>${w.kills}</b></div>`).join('') : '<div class="screen-sub">Play some matches to see your favorite weapons.</div>'}` }));
  const season = h('div', { class: 'card' }); grid.append(season);
  season.innerHTML = `<h3>SEASON ${p.season.season.id} · ${esc(p.season.season.name.toUpperCase())}</h3><div class="screen-sub">${p.season.wins} wins this season · ends ${new Date(p.season.season.end).toLocaleDateString()}</div>`;
  for (const m of p.season.track) season.append(h('div', { class: 'track-row' + (m.unlocked ? ' on' : '') }, h('b', {}, `${m.wins} win${m.wins > 1 ? 's' : ''}`), h('span', {}, m.label),
    mine && m.unlocked && !m.claimed ? h('button', { class: 'btn small primary', onclick: async () => { try { await api.post('/api/progression/season/claim', { milestone: m.wins }); toast(`Claimed: ${m.label}`); app.showMenu('profile'); } catch (e: any) { toast(e.message, true); } } }, 'Claim') : h('i', {}, m.claimed ? '✔ Claimed' : m.unlocked ? '' : '🔒')));
  if (mine) {
    const ch = h('div', { class: 'card', style: { marginTop: '16px' } }, h('h3', {}, 'CHALLENGES & MISSIONS')); c.append(ch);
    api.get('/api/progression/challenges').then((r: any) => { for (const x of r.challenges) ch.append(h('div', { class: 'track-row' + (x.done ? ' on' : '') }, h('b', {}, x.kind === 'daily' ? 'DAILY' : 'WEEKLY'), h('span', {}, `${x.title} — ${x.progress}/${x.goal}`), h('i', {}, `+${x.xp} XP${x.reward ? ' + ' + x.reward : ''}${x.done ? ' ✔' : ''}`))); });
  }
  const hist = h('div', { class: 'card', style: { marginTop: '16px' } }, h('h3', {}, 'MATCH HISTORY'));
  if (!p.matches.length) hist.append(h('div', { class: 'screen-sub' }, 'No matches played yet.'));
  else hist.append(h('table', { class: 'hist', html: '<tr><th>Result</th><th>Map</th><th>Mode</th><th>Score</th><th>K / D / A</th><th>HS</th><th>Rating</th><th>XP</th><th>Date</th></tr>' + p.matches.map((m: any) => {
    const my = m.myTeam === 1 ? m.scoreT : m.scoreCT, their = m.myTeam === 1 ? m.scoreCT : m.scoreT;
    return `<tr class="${m.result}"><td><b>${m.result.toUpperCase()}</b></td><td>${esc(getMap(m.map).name)}</td><td>${modeLabel(m.mode)}${m.ranked ? ' ★' : ''}</td><td>${m.mode === 'deathmatch' ? '—' : `${my} : ${their}`}</td><td>${m.kills} / ${m.deaths} / ${m.assists}</td><td>${m.hs}</td><td>${m.ratingDelta === null ? '—' : (m.ratingDelta >= 0 ? '+' : '') + m.ratingDelta}</td><td>+${m.xp}</td><td>${new Date(m.endedAt).toLocaleString()}</td></tr>`;
  }).join('') }));
  c.append(hist);
  void CATALOG;
}

/** Leaderboards per season: 5v5 rating, 3v3 rating, account level. */
export async function renderLeaderboards(c: HTMLElement, app: App) {
  const kind = (renderLeaderboards as any).kind ?? '5v5';
  c.append(h('div', { class: 'screen-title' }, 'LEADERBOARDS'), h('div', { class: 'screen-sub' }, 'Season standings (players must finish placements to appear).'),
    h('div', { style: { display: 'flex', gap: '6px', marginBottom: '14px' } }, ...[['5v5', 'Competitive 5v5'], ['3v3', 'Competitive 3v3'], ['level', 'Account Level']].map(([k, l]) => h('button', { class: 'btn small' + (k === kind ? ' primary' : ''), onclick: () => { (renderLeaderboards as any).kind = k; app.showMenu('leaderboards'); } }, l))));
  if (!api.online) { c.append(h('div', { class: 'screen-sub' }, 'Leaderboards require the online services.')); return; }
  const r: any = await api.get('/api/leaderboards/' + kind);
  const tbl = h('table', { class: 'hist lb' });
  tbl.innerHTML = kind === 'level' ? '<tr><th>#</th><th>Player</th><th>Level</th><th>XP</th></tr>' + r.rows.map((x: any) => `<tr class="${x.accountId === session.user?.id ? 'me' : ''}" data-id="${x.accountId}"><td>${x.pos}</td><td>${esc(x.username)}</td><td>${x.level}</td><td>${x.xp}</td></tr>`).join('')
    : '<tr><th>#</th><th></th><th>Player</th><th>Rank</th><th>Rating</th><th>W</th><th>L</th><th>Win %</th></tr>' + r.rows.map((x: any) => `<tr class="${x.accountId === session.user?.id ? 'me' : ''}" data-id="${x.accountId}"><td>${x.pos}</td><td>${rankBadge(x.rating, x.games, 28)}</td><td>${esc(x.username)}</td><td>${esc(x.rank)}</td><td>${x.rating}</td><td>${x.wins}</td><td>${x.losses}</td><td>${Math.round(x.wins / Math.max(1, x.games) * 100)}%</td></tr>`).join('');
  if (!r.rows.length) c.append(h('div', { class: 'screen-sub' }, 'No ranked players yet this season — be the first!'));
  tbl.querySelectorAll<HTMLElement>('tr[data-id]').forEach((tr) => tr.addEventListener('click', () => app.viewProfile(tr.dataset.id!)));
  c.append(h('div', { class: 'card' }, tbl));
}
