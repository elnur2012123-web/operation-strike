import { h, esc, toast } from '../dom';
import { api, session } from '../../net/api';
import { CATALOG, RARITY_INFO, RARITIES, CASE_ODDS, PACK_ODDS, WEAPONS, wearName, visualKey, InventoryItem, Rarity, ItemDef } from '@os/shared';
import { finishSwatch, stickerCanvas } from '../../render/skins';
import { ItemPreview } from '../../render/preview';
import { audio } from '../../audio/audio';
import type { App } from '../../main';

let preview: ItemPreview | null = null;
const state = { filter: 'all', search: '', sort: 'newest', favOnly: false };
const KIND_LABEL: Record<string, string> = { skin: 'Weapon Skin', knife: 'Knife', charm: 'Charm', sticker: 'Sticker', case: 'Case', pack: 'Sticker Pack', agent: 'Agent', key: 'Key' };

export function itemTitle(it: InventoryItem): string { const d: any = CATALOG[it.defId]; if (!d) return it.defId; return d.kind === 'skin' ? `${WEAPONS[d.weapon]?.name} | ${d.name}` : d.name; }
function thumb(it: { defId: string; wear?: number; seed?: number }): string {
  const d: any = CATALOG[it.defId];
  if (d?.kind === 'skin' || (d?.kind === 'knife' && d.finish !== 'vanilla')) return finishSwatch(it.defId, it.wear ?? 0.05, it.seed ?? 1, 96);
  if (d?.kind === 'sticker') return stickerCanvas(d, 96).toDataURL();
  return '';
}
function card(it: InventoryItem, equipped: string[], onClick: () => void): HTMLElement {
  const d: any = CATALOG[it.defId]; const r = RARITY_INFO[(d?.rarity ?? 'common') as Rarity];
  const img = thumb(it);
  const icon = d?.kind === 'case' ? '🧰' : d?.kind === 'pack' ? '🎴' : d?.kind === 'key' ? '🔑' : d?.kind === 'charm' ? '🧿' : d?.kind === 'agent' ? '🪖' : d?.kind === 'knife' ? '🗡️' : '';
  return h('button', { class: 'item-card', style: { '--rc': r.color } as any, onclick: onClick },
    h('div', { class: 'ic-img', style: img ? { backgroundImage: `url(${img})` } : {} }, img ? '' : icon, d?.kind === 'skin' ? h('div', { class: 'ic-gun' }, WEAPONS[d.weapon]?.name ?? '') : null),
    h('div', { class: 'ic-name' }, d?.kind === 'skin' ? d.name : (d?.name ?? it.defId)), h('div', { class: 'ic-sub' }, KIND_LABEL[d?.kind] ?? '', (d?.kind === 'skin' || d?.kind === 'knife') ? ' · ' + wearName(it.wear) : ''),
    it.favorite ? h('i', { class: 'ic-fav' }, '★') : null, equipped.length ? h('i', { class: 'ic-eq' }, equipped.join(' ')) : null, it.killCounter !== null ? h('i', { class: 'ic-kc' }, 'KC') : null);
}

/** Inventory: filtering, sorting, search, favorites, inspect, loadouts, stickers & charms. */
export async function renderInventory(c: HTMLElement, app: App) {
  c.append(h('div', { class: 'screen-title' }, 'INVENTORY'));
  if (!session.user) { c.append(h('div', { class: 'screen-sub' }, 'Sign in to collect skins, knives, charms, stickers and cases. Everything is cosmetic and earned for free.'), h('button', { class: 'btn primary', onclick: () => app.showLogin() }, 'Sign In')); return; }
  const data: { items: InventoryItem[]; loadout: { team: string; slot: string; itemId: string }[] } = await api.get('/api/inventory');
  const eqMap = new Map<string, string[]>(); for (const l of data.loadout) eqMap.set(l.itemId, [...(eqMap.get(l.itemId) ?? []), l.team]);
  const bar = h('div', { class: 'inv-bar' });
  const filters = ['loadout', 'all', 'skin', 'knife', 'charm', 'sticker', 'case', 'pack', 'key', 'agent'];
  for (const f of filters) bar.append(h('button', { class: 'btn small' + (state.filter === f ? ' primary' : ''), style: state.filter === f ? { fontSize: '12px' } : {}, onclick: () => { state.filter = f; app.showMenu('inventory'); } }, f === 'all' ? 'All' : f === 'loadout' ? 'Loadout' : KIND_LABEL[f] + 's'));
  if (state.filter === 'loadout') { c.append(bar); renderLoadout(c, data, app); return; }
  const search = h('input', { placeholder: 'Search…', value: state.search, oninput: (e: any) => { state.search = e.target.value; draw(); } }) as HTMLInputElement;
  bar.append(search, h('select', { onchange: (e: any) => { state.sort = e.target.value; draw(); } }, ...[['newest', 'Newest'], ['rarity', 'Rarity'], ['name', 'Name'], ['type', 'Type']].map(([v, l]) => h('option', { value: v, selected: state.sort === v }, l))),
    h('button', { class: 'btn small' + (state.favOnly ? ' primary' : ''), onclick: () => { state.favOnly = !state.favOnly; app.showMenu('inventory'); } }, '★ Favorites'));
  const grid = h('div', { class: 'inv-grid' });
  c.append(h('div', { class: 'screen-sub' }, `${data.items.length} items · Click an item to inspect, equip or customize.`), bar, grid);
  const draw = () => {
    grid.innerHTML = '';
    let items = data.items.filter((i) => (state.filter === 'all' || CATALOG[i.defId]?.kind === state.filter) && (!state.favOnly || i.favorite) && itemTitle(i).toLowerCase().includes(state.search.toLowerCase()));
    const ri = (i: InventoryItem) => RARITIES.indexOf(((CATALOG[i.defId] as any)?.rarity ?? 'common') as Rarity);
    items.sort((a, b) => state.sort === 'rarity' ? ri(b) - ri(a) : state.sort === 'name' ? itemTitle(a).localeCompare(itemTitle(b)) : state.sort === 'type' ? (CATALOG[a.defId]?.kind ?? '').localeCompare(CATALOG[b.defId]?.kind ?? '') : b.acquiredAt - a.acquiredAt);
    if (!items.length) grid.append(h('div', { class: 'screen-sub' }, 'Nothing here yet. Play matches, level up and complete missions to earn items.'));
    for (const it of items) grid.append(card(it, eqMap.get(it.id) ?? [], () => inspect(it, data, app)));
  };
  draw();
}

/** Loadout screen: every weapon slot per side with its equipped finish. */
function renderLoadout(c: HTMLElement, data: { items: InventoryItem[]; loadout: { team: string; slot: string; itemId: string }[] }, app: App) {
  const byId = new Map(data.items.map((i) => [i.id, i]));
  const cols = h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '18px' } }); c.append(cols);
  for (const team of ['CT', 'T'] as const) {
    const col = h('div', { class: 'card' }, h('h3', { style: { color: team === 'CT' ? 'var(--ct)' : 'var(--t)' } }, team === 'CT' ? 'TASK FORCE LOADOUT' : 'INSURGENT LOADOUT'));
    const groups: [string, string[]][] = [['Melee & Agent', ['knife', 'agent']], ...BUY_GROUPS.map(([label, ids]) => [label, ids.filter((id) => WEAPONS[id].team === 'any' || WEAPONS[id].team === team)] as [string, string[]])];
    for (const [label, slots] of groups) {
      col.append(h('div', { class: 'lo-group' }, label));
      const row = h('div', { class: 'lo-row' });
      for (const slot of slots) {
        const eq = data.loadout.find((l) => l.team === team && l.slot === slot); const it = eq ? byId.get(eq.itemId) : undefined;
        const owned = data.items.filter((i) => { const d: any = CATALOG[i.defId]; return d && ((d.kind === 'skin' && d.weapon === slot) || (d.kind === 'knife' && slot === 'knife') || (d.kind === 'agent' && slot === 'agent' && d.team === team)); });
        const img = it ? thumb(it) : '';
        const name = slot === 'knife' ? 'Knife' : slot === 'agent' ? 'Agent' : WEAPONS[slot].name;
        row.append(h('button', { class: 'lo-slot' + (it ? ' on' : ''), style: img ? { backgroundImage: `linear-gradient(0deg, rgba(0,0,0,.75), transparent 60%), url(${img})` } : {}, title: owned.length ? `${owned.length} owned finish(es)` : 'No finishes owned yet', disabled: !owned.length,
          onclick: () => pickFrom(owned, `${name} — ${team}`, async (sel) => { await api.post('/api/inventory/equip', { team, slot, itemId: sel.id }); audio.play('ui_confirm'); app.showMenu('inventory'); }) },
          h('b', {}, name), h('small', {}, it ? itemTitle(it).split('|').pop()!.trim() : owned.length ? 'Default — click to choose' : 'Default'), it?.stickers.some(Boolean) ? h('i', {}, '◆'.repeat(it.stickers.filter(Boolean).length)) : null));
      }
      col.append(row);
    }
    cols.append(col);
  }
}
const BUY_GROUPS: [string, string[]][] = [['Pistols', ['vx9', 'k45s', 'p2k', 'p25', 'twinhornets', 'wasp57', 'hammer50', 'ironside']], ['SMGs', ['stinger10', 'pocket9', 'mk5', 'mx7', 'umx45', 'hornet50']], ['Rifles', ['gale', 'falcon', 'av47', 'cr4', 'cr4s', 'kestrel', 'augur']], ['Snipers', ['ranger', 'longbow', 'tyrant', 'warden']], ['Heavy', ['breacher', 'riot', 'sawback', 'bulwark', 'atlas']]];

function inspect(it: InventoryItem, data: { items: InventoryItem[]; loadout: any[] }, app: App) {
  const d: any = CATALOG[it.defId]; const r = RARITY_INFO[(d?.rarity ?? 'common') as Rarity];
  const canvas = h('canvas', { class: 'inspect-canvas' }) as HTMLCanvasElement;
  const act = h('div', { class: 'inspect-actions' });
  const modal = h('div', { class: 'inspect-modal' }, h('div', { class: 'inspect-card', style: { '--rc': r.color } as any },
    h('div', { class: 'inspect-left' }, canvas, h('div', { class: 'screen-sub', style: { textAlign: 'center', margin: '4px 0 0' } }, 'Drag to rotate · scroll to zoom')),
    h('div', { class: 'inspect-right' },
      h('div', { class: 'pill', style: { background: r.color, color: '#000' } }, r.name.toUpperCase()),
      h('h2', { style: { fontSize: '30px', margin: '8px 0 2px' } }, itemTitle(it) + (it.nameTag ? ` "${it.nameTag}"` : '')),
      h('div', { class: 'screen-sub' }, KIND_LABEL[d?.kind] ?? '', d?.collection ? ` · ${d.collection} collection` : ''),
      (d?.kind === 'skin' || d?.kind === 'knife') ? h('div', { class: 'wearbar' }, h('div', { class: 'wb-track' }, h('i', { style: { left: `${it.wear * 100}%` } })), h('div', {}, `${wearName(it.wear)} · Float ${it.wear.toFixed(4)} · Pattern #${it.seed}${it.killCounter !== null ? ` · Kill Counter: ${it.killCounter}` : ''}`)) : null,
      d?.kind === 'skin' ? h('div', { class: 'sticker-slots' }, ...it.stickers.map((s, i) => h('div', { class: 'ss', title: s ? CATALOG[s]?.name : 'Empty sticker slot' }, s ? h('img', { src: stickerCanvas(CATALOG[s] as any, 64).toDataURL() }) : '+', s ? h('button', { class: 'btn small', onclick: async () => { await api.post('/api/inventory/scrape', { weaponId: it.id, slot: i }); close(); app.showMenu('inventory'); } }, 'Scrape') : null))) : null,
      d?.kind === 'skin' && it.charm ? h('div', { class: 'screen-sub' }, `Charm: ${CATALOG[it.charm]?.name}`) : null,
      h('div', { class: 'news', style: { margin: '10px 0' } }, describe(d)),
      act)));
  const close = () => { preview?.dispose(); preview = null; modal.remove(); };
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.body.appendChild(modal);
  preview = new ItemPreview(canvas); preview.show(visualKey(it));
  const btn = (label: string, fn: () => Promise<any> | void, primary = false) => act.append(h('button', { class: 'btn small' + (primary ? ' primary' : ''), onclick: async () => { try { await fn(); } catch (e: any) { toast(e.message, true); } } }, label));
  const equipped = data.loadout.filter((l) => l.itemId === it.id).map((l) => l.team);
  if (d?.kind === 'skin' || d?.kind === 'knife' || d?.kind === 'agent') {
    const slot = d.kind === 'skin' ? d.weapon : d.kind;
    const teams = d.kind === 'agent' ? [d.team] : ['T', 'CT'];
    for (const t of teams) btn(equipped.includes(t) ? `Unequip ${t}` : `Equip ${t}`, async () => { await api.post('/api/inventory/equip', { team: t, slot, itemId: equipped.includes(t) ? null : it.id }); audio.play('ui_confirm'); close(); app.showMenu('inventory'); }, !equipped.includes(t));
    if (d.kind !== 'agent' && !equipped.length) btn('Equip Both', async () => { await api.post('/api/inventory/equip', { team: 'both', slot, itemId: it.id }); audio.play('ui_confirm'); close(); app.showMenu('inventory'); }, true);
  }
  if (d?.kind === 'skin') {
    const stickers = data.items.filter((i) => CATALOG[i.defId]?.kind === 'sticker'); const charms = data.items.filter((i) => CATALOG[i.defId]?.kind === 'charm');
    if (stickers.length) btn('Apply Sticker', () => pickFrom(stickers, 'Choose a sticker', async (s) => { const slot = it.stickers.findIndex((x) => !x); await api.post('/api/inventory/sticker', { weaponId: it.id, stickerId: s.id, slot: slot < 0 ? 0 : slot }); close(); app.showMenu('inventory'); }));
    if (charms.length) btn('Attach Charm', () => pickFrom(charms, 'Choose a charm', async (ch) => { await api.post('/api/inventory/charm', { weaponId: it.id, charmId: ch.id }); close(); app.showMenu('inventory'); }));
    if (it.charm) btn('Detach Charm', async () => { await api.post('/api/inventory/charm', { weaponId: it.id, charmId: null }); close(); app.showMenu('inventory'); });
  }
  if (d?.kind === 'skin' || d?.kind === 'knife') btn('Name Tag', async () => { const n = prompt('Name tag (1-20 characters, empty to remove)', it.nameTag ?? ''); if (n === null) return; await api.post('/api/inventory/nametag', { itemId: it.id, name: n.trim() || null }); close(); app.showMenu('inventory'); });
  if (d?.kind === 'case' || d?.kind === 'pack') btn(d.kind === 'case' ? 'Open (uses 1 key)' : 'Open Pack', () => { close(); openContainer(it, data.items, app); }, true);
  btn(it.favorite ? '★ Unfavorite' : '☆ Favorite', async () => { await api.post('/api/inventory/favorite', { itemId: it.id, on: !it.favorite }); close(); app.showMenu('inventory'); });
  btn('Close', close);
}
function describe(d: any): string {
  if (!d) return '';
  if (d.kind === 'skin') return `A ${d.finish} finish for the ${WEAPONS[d.weapon]?.name}. Cosmetic only — weapon stats are identical for every finish.`;
  if (d.kind === 'knife') return `${d.name}. Every knife style shares identical stats; only the look and inspect animation differ.`;
  if (d.kind === 'case') return d.description + ' Requires an Ops Key (earned free by leveling up and weekly missions).';
  if (d.kind === 'pack') return 'Contains one sticker from the pack. No key required.';
  if (d.kind === 'charm') return `${d.animated ? 'Animated' : 'Static'} weapon charm${d.seasonal ? ` from the ${d.seasonal} season` : ''}. Attach it to any weapon skin.`;
  if (d.kind === 'sticker') return `${d.variant[0].toUpperCase() + d.variant.slice(1)} sticker (${d.group}). Applying a sticker consumes it.`;
  if (d.kind === 'key') return 'Opens one case. Keys cannot be purchased — they are earned by playing.';
  if (d.kind === 'agent') return `Character model for the ${d.team === 'T' ? 'Insurgents' : 'Task Force'}.`;
  return '';
}
function pickFrom(items: InventoryItem[], title: string, cb: (it: InventoryItem) => void) {
  const grid = h('div', { class: 'inv-grid', style: { maxHeight: '60vh', overflow: 'auto' } });
  const modal = h('div', { class: 'inspect-modal' }, h('div', { class: 'card', style: { width: 'min(900px, 92vw)' } }, h('h3', {}, title), grid, h('button', { class: 'btn small', onclick: () => modal.remove() }, 'Cancel')));
  for (const it of items) grid.append(card(it, [], () => { modal.remove(); cb(it); }));
  document.body.appendChild(modal);
}

/** Case collection screen with published odds and the opening animation. */
export async function renderCases(c: HTMLElement, app: App) {
  c.append(h('div', { class: 'screen-title' }, 'CASES & PACKS'), h('div', { class: 'screen-sub' }, 'Cases and keys are earned for free through levels, missions, seasonal rewards and occasional match drops. There are no paid random rewards. Odds are identical for every player:'));
  const odds = h('div', { class: 'odds' }, h('div', {}, h('b', {}, 'Case odds'), ...CASE_ODDS.map((o) => h('div', {}, `${o.label}: ${(o.chance * 100).toFixed(2)}%`))), h('div', {}, h('b', {}, 'Sticker pack odds'), ...PACK_ODDS.map((o) => h('div', {}, `${o.label}: ${(o.chance * 100).toFixed(1)}%`))));
  c.append(odds);
  if (!session.user) { c.append(h('button', { class: 'btn primary', onclick: () => app.showLogin() }, 'Sign In')); return; }
  const data: { items: InventoryItem[] } = await api.get('/api/inventory');
  const keys = data.items.filter((i) => i.defId === 'key').length;
  const boxes = data.items.filter((i) => ['case', 'pack'].includes(CATALOG[i.defId]?.kind ?? ''));
  c.append(h('div', { class: 'screen-sub' }, `You have ${keys} Ops Key${keys === 1 ? '' : 's'} and ${boxes.length} unopened container${boxes.length === 1 ? '' : 's'}.`));
  const grid = h('div', { class: 'inv-grid' }); c.append(grid);
  for (const b of boxes) grid.append(card(b, [], () => openContainer(b, data.items, app)));
  // browse contents
  c.append(h('h3', { style: { margin: '24px 0 10px' } }, 'COLLECTIONS'));
  for (const cs of Object.values(CATALOG).filter((d) => d.kind === 'case') as any[]) {
    const row = h('div', { class: 'collection-row' }, h('div', { class: 'cr-title', style: { color: cs.color } }, cs.name));
    const strip = h('div', { class: 'cr-items' });
    for (const id of [...cs.contents].sort((a: string, b: string) => RARITIES.indexOf((CATALOG[b] as any).rarity) - RARITIES.indexOf((CATALOG[a] as any).rarity)).slice(0, 14)) { const d: any = CATALOG[id]; strip.append(h('div', { class: 'cr-item', style: { borderColor: RARITY_INFO[d.rarity as Rarity].color, backgroundImage: `url(${finishSwatch(id, 0.02, 7, 64)})` }, title: `${WEAPONS[d.weapon]?.name} | ${d.name} (${RARITY_INFO[d.rarity as Rarity].name})` })); }
    strip.append(h('div', { class: 'cr-item special', title: 'Special edition knives' }, '★'));
    row.append(strip); c.append(row);
  }
}

async function openContainer(box: InventoryItem, items: InventoryItem[], app: App) {
  const def: any = CATALOG[box.defId];
  if (def.kind === 'case' && !items.some((i) => i.defId === 'key')) { toast('You need an Ops Key — earn keys by leveling up and completing weekly missions.', true, 5000); return; }
  const reel = h('div', { class: 'reel' }); const track = h('div', { class: 'reel-track' }); reel.append(track, h('div', { class: 'reel-marker' }));
  const result = h('div', { class: 'reel-result' });
  const modal = h('div', { class: 'inspect-modal' }, h('div', { class: 'card', style: { width: 'min(1000px, 94vw)', textAlign: 'center' } }, h('h2', {}, `OPENING ${def.name.toUpperCase()}`), reel, result));
  document.body.appendChild(modal);
  let res: any;
  try { res = await api.post('/api/inventory/open', { itemId: box.id }); } catch (e: any) { modal.remove(); toast(e.message, true); return; }
  const won = res.item; const pool: string[] = def.kind === 'case' ? [...def.contents, ...def.special.slice(0, 3)] : def.contents;
  const N = 60, WIN = 52;
  const tiles: ItemDef[] = Array.from({ length: N }, (_, i) => (i === WIN ? CATALOG[won.defId] : CATALOG[pool[Math.floor(Math.random() * pool.length)]]));
  for (const d of tiles as any[]) {
    const img = d.kind === 'sticker' ? stickerCanvas(d, 96).toDataURL() : d.kind === 'skin' || (d.kind === 'knife' && d.finish !== 'vanilla') ? finishSwatch(d.id, 0.05, 3, 96) : '';
    track.append(h('div', { class: 'reel-tile', style: { borderBottomColor: RARITY_INFO[d.rarity as Rarity].color, backgroundImage: img ? `url(${img})` : 'none' } }, h('span', {}, d.kind === 'skin' ? WEAPONS[d.weapon]?.name : d.kind === 'knife' ? '★ ' + d.name : d.name)));
  }
  const tileW = 140; const offset = WIN * tileW - (reel.clientWidth / 2) + tileW / 2 + (Math.random() - 0.5) * tileW * 0.7;
  const dur = 5200; const t0 = performance.now(); let lastTick = 0;
  await new Promise<void>((done) => {
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / dur); const e = 1 - Math.pow(1 - k, 4);
      const x = e * offset; track.style.transform = `translateX(${-x}px)`;
      const idx = Math.floor((x + reel.clientWidth / 2) / tileW); if (idx !== lastTick) { lastTick = idx; audio.play('case_tick', { volume: 0.5 }); }
      if (k < 1) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  });
  audio.play('case_reveal', { volume: 0.8 });
  const wd: any = CATALOG[won.defId]; const r = RARITY_INFO[wd.rarity as Rarity];
  const canvas = h('canvas', { class: 'inspect-canvas', style: { height: '260px' } }) as HTMLCanvasElement;
  result.append(h('div', { class: 'pill', style: { background: r.color, color: '#000', marginTop: '14px' } }, r.name.toUpperCase()), h('h2', { style: { fontSize: '32px' } }, itemTitle(won)), (wd.kind === 'skin' || wd.kind === 'knife') ? h('div', { class: 'screen-sub' }, `${wearName(won.wear)} · Float ${won.wear.toFixed(4)}${won.killCounter !== null ? ' · Kill Counter' : ''}`) : '', canvas,
    h('button', { class: 'btn primary', onclick: () => { preview?.dispose(); preview = null; modal.remove(); app.showMenu(app.screen); } }, 'Continue'));
  result.classList.add('reveal'); result.style.setProperty('--rc', r.color);
  preview?.dispose(); preview = new ItemPreview(canvas); preview.show(visualKey(won));
}
void esc;
