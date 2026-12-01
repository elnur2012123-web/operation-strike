import { WEAPONS } from './weapons';
import { hashString, mulberry32 } from './math';

/**
 * Cosmetic catalog. Everything here is purely visual — no item changes gameplay stats.
 * Random rewards (cases, sticker packs) are only obtainable with free, earned keys and
 * the exact odds are published to players. There is no real-money purchase path.
 */
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'covert' | 'special';
export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'covert', 'special'];
export const RARITY_INFO: Record<Rarity, { name: string; color: string }> = {
  common: { name: 'Common', color: '#b0c3d9' }, uncommon: { name: 'Uncommon', color: '#5e98d9' }, rare: { name: 'Rare', color: '#4b69ff' },
  epic: { name: 'Epic', color: '#8847ff' }, legendary: { name: 'Legendary', color: '#d32ce6' }, covert: { name: 'Covert', color: '#eb4b4b' }, special: { name: 'Special Edition', color: '#e4ae39' },
};

export const WEAR_TIERS = [
  { id: 'fn', name: 'Factory New', min: 0, max: 0.07 }, { id: 'mw', name: 'Minimal Wear', min: 0.07, max: 0.15 },
  { id: 'ft', name: 'Field-Tested', min: 0.15, max: 0.38 }, { id: 'ww', name: 'Well-Worn', min: 0.38, max: 0.45 }, { id: 'bs', name: 'Battle-Scarred', min: 0.45, max: 1 },
];
export const wearName = (w: number) => (WEAR_TIERS.find((t) => w >= t.min && w < t.max) ?? WEAR_TIERS[4]).name;

export type FinishStyle = 'dragon' | 'neon' | 'carbon' | 'marble' | 'gold' | 'crimson' | 'ice' | 'cyber' | 'camo' | 'holo' | 'tiger' | 'circuit' | 'galaxy' | 'sakura' | 'urban' | 'desert' | 'lava' | 'toxic' | 'ocean' | 'damascus' | 'fade' | 'solid' | 'stripes' | 'hex';
export const FINISHES: FinishStyle[] = ['dragon', 'neon', 'carbon', 'marble', 'gold', 'crimson', 'ice', 'cyber', 'camo', 'holo', 'tiger', 'circuit', 'galaxy', 'sakura', 'urban', 'desert', 'lava', 'toxic', 'ocean', 'damascus', 'fade', 'solid', 'stripes', 'hex'];

export interface SkinDef { id: string; kind: 'skin'; weapon: string; name: string; finish: FinishStyle; colors: [string, string, string]; rarity: Rarity; collection: string }
export interface KnifeDef { id: string; kind: 'knife'; style: string; name: string; finish: FinishStyle | 'vanilla'; colors: [string, string, string]; rarity: Rarity }
export interface CharmDef { id: string; kind: 'charm'; name: string; shape: 'sphere' | 'cube' | 'star' | 'skull' | 'heart' | 'duck' | 'grenade' | 'diamond' | 'ring'; color: string; animated: boolean; rarity: Rarity; seasonal?: string }
export interface StickerDef { id: string; kind: 'sticker'; name: string; text: string; color: string; bg: string; variant: 'paper' | 'holo' | 'foil' | 'animated'; rarity: Rarity; group: 'team' | 'tournament' | 'event' | 'community' }
export interface CaseDef { id: string; kind: 'case'; name: string; color: string; contents: string[]; special: string[]; description: string }
export interface PackDef { id: string; kind: 'pack'; name: string; color: string; contents: string[]; group: string }
export interface AgentDef { id: string; kind: 'agent'; name: string; team: 'T' | 'CT'; rarity: Rarity }
export interface KeyDef { id: 'key'; kind: 'key'; name: string; rarity: Rarity }
export type ItemDef = SkinDef | KnifeDef | CharmDef | StickerDef | CaseDef | PackDef | AgentDef | KeyDef;

const P = (a: string, b: string, c: string): [string, string, string] => [a, b, c];
const FINISH_NAMES: Record<FinishStyle, { names: string[]; colors: [string, string, string][] }> = {
  dragon: { names: ['Ember Dragon', 'Jade Wyrm', 'Storm Serpent'], colors: [P('#1a0b08', '#d4401c', '#ffb347'), P('#0b1a12', '#1fa36a', '#c8ffd8'), P('#0a0c1a', '#3a4fd4', '#b4c8ff')] },
  neon: { names: ['Neon Rider', 'Afterglow', 'Night Pulse'], colors: [P('#0a0614', '#ff2bd6', '#2bf0ff'), P('#0a0a0a', '#39ff14', '#ff6a00'), P('#050512', '#7a2bff', '#00ffc8')] },
  carbon: { names: ['Carbon Weave', 'Graphite Mesh'], colors: [P('#121314', '#2a2c2f', '#4a4f55'), P('#0e0f12', '#23262c', '#c03030')] },
  marble: { names: ['White Marble', 'Obsidian Vein'], colors: [P('#e8e6e1', '#b8b4ac', '#6f6a62'), P('#141416', '#2a2a30', '#c9a24a')] },
  gold: { names: ['Gilded', 'Royal Gilt'], colors: [P('#6b4a12', '#d4a62a', '#fff0b0'), P('#2a1a05', '#b8862a', '#ffe08a')] },
  crimson: { names: ['Crimson Web', 'Blood Moon'], colors: [P('#1a0405', '#a10f1a', '#ff5a5a'), P('#0d0203', '#6a0a10', '#e0203a')] },
  ice: { names: ['Glacier', 'Frostbite'], colors: [P('#d8f0ff', '#7ac4f0', '#1e6ea8'), P('#eaf6ff', '#a8d8f8', '#3a8ac8')] },
  cyber: { names: ['Cyberpunk 2X', 'Data Breach', 'Synthwave'], colors: [P('#0d0221', '#f72585', '#4cc9f0'), P('#05070a', '#00ff9c', '#00b8ff'), P('#1a0b2e', '#ff7edb', '#36f9f6')] },
  camo: { names: ['Woodland Ops', 'Forest DDPAT', 'Night Ops'], colors: [P('#3c4a2a', '#5e6b3d', '#2a2418'), P('#4a5a32', '#7a8455', '#2e3320'), P('#1a1d22', '#2c3038', '#41464f')] },
  holo: { names: ['Hologram', 'Prismatic', 'Spectrum'], colors: [P('#c0c8ff', '#ffc0f0', '#c0fff0'), P('#ffe0a0', '#a0e0ff', '#e0a0ff'), P('#a0ffd0', '#ffa0a0', '#a0a0ff')] },
  tiger: { names: ['Tiger Stripe', 'White Tiger'], colors: [P('#d4801c', '#1a1208', '#f0b060'), P('#e8e8e8', '#1a1a1a', '#b8b8b8')] },
  circuit: { names: ['Circuit Board', 'Mainframe'], colors: [P('#0a2a12', '#2ad46a', '#c8a030'), P('#0a1428', '#2a8ad4', '#d0d0d0')] },
  galaxy: { names: ['Nebula', 'Event Horizon'], colors: [P('#0a0418', '#6a2ad4', '#ff8af0'), P('#02040a', '#1a3a8a', '#ffd08a')] },
  sakura: { names: ['Sakura Bloom', 'Petal Storm'], colors: [P('#2a1a22', '#ff9ac8', '#fff0f6'), P('#f0e0e8', '#d84a8a', '#3a1a28')] },
  urban: { names: ['Urban Masked', 'Concrete Jungle'], colors: [P('#6a6e72', '#3a3e42', '#9aa0a6'), P('#5a5a5a', '#8a8a8a', '#2a2a2a')] },
  desert: { names: ['Sand Dune', 'Desert Haze'], colors: [P('#c8a670', '#8a6a3a', '#e8d4a8'), P('#d8b888', '#a07850', '#f0e0c0')] },
  lava: { names: ['Magma Core', 'Hellfire'], colors: [P('#1a0602', '#ff4a00', '#ffd000'), P('#0a0000', '#c01000', '#ff8a00')] },
  toxic: { names: ['Biohazard', 'Acid Rain'], colors: [P('#1a2a0a', '#9aff00', '#ffe600'), P('#0a1a0a', '#40ff40', '#202020')] },
  ocean: { names: ['Deep Tide', 'Coral Reef'], colors: [P('#021a2a', '#0a6aa8', '#4ae0e0'), P('#0a2a3a', '#ff7a5a', '#4ac8c8')] },
  damascus: { names: ['Damascus Steel', 'Forged Wave'], colors: [P('#5a5e62', '#9aa0a6', '#d0d4d8'), P('#3a3e42', '#7a8088', '#b0b8c0')] },
  fade: { names: ['Sunset Fade', 'Aurora Fade'], colors: [P('#ffd000', '#ff3a8a', '#6a2aff'), P('#00ffb0', '#00a0ff', '#a040ff')] },
  solid: { names: ['Matte Black', 'Olive Drab', 'Arctic White'], colors: [P('#141414', '#1e1e1e', '#2a2a2a'), P('#4a5232', '#3a4228', '#5a6240'), P('#e8ecf0', '#c8ccd0', '#a8acb0')] },
  stripes: { names: ['Racing Stripe', 'Hazard Line'], colors: [P('#e8e8e8', '#c01020', '#141414'), P('#d8b21c', '#141414', '#3a3a3a')] },
  hex: { names: ['Hex Plate', 'Honeycomb'], colors: [P('#1a1e24', '#4a8ad4', '#9ac8ff'), P('#2a1e08', '#d49a1c', '#ffe08a')] },
};
const RARITY_BY_FINISH: Record<FinishStyle, Rarity[]> = {
  solid: ['common', 'uncommon'], camo: ['common', 'uncommon'], urban: ['common', 'uncommon'], desert: ['common', 'uncommon'], stripes: ['uncommon', 'rare'],
  carbon: ['uncommon', 'rare'], hex: ['uncommon', 'rare'], circuit: ['rare', 'epic'], tiger: ['rare', 'epic'], ocean: ['rare', 'epic'], toxic: ['rare', 'epic'],
  marble: ['epic', 'legendary'], ice: ['epic', 'legendary'], sakura: ['epic', 'legendary'], crimson: ['epic', 'legendary'], neon: ['legendary', 'covert'],
  cyber: ['legendary', 'covert'], galaxy: ['legendary', 'covert'], lava: ['legendary', 'covert'], holo: ['covert', 'covert'], dragon: ['covert', 'covert'], gold: ['covert', 'covert'],
  damascus: ['legendary', 'legendary'], fade: ['covert', 'covert'],
};

export const COLLECTIONS = [
  { id: 'genesis', name: 'Genesis Collection', color: '#d4a62a', finishes: ['dragon', 'gold', 'marble', 'carbon', 'camo', 'solid', 'tiger', 'crimson', 'hex', 'desert'] as FinishStyle[] },
  { id: 'neon', name: 'Neon Nights Collection', color: '#ff2bd6', finishes: ['neon', 'cyber', 'holo', 'circuit', 'galaxy', 'stripes', 'urban', 'toxic', 'solid', 'carbon'] as FinishStyle[] },
  { id: 'frontier', name: 'Frontier Collection', color: '#d4801c', finishes: ['desert', 'camo', 'tiger', 'lava', 'ocean', 'sakura', 'urban', 'hex', 'marble', 'fade'] as FinishStyle[] },
  { id: 'arctic', name: 'Arctic Ops Collection', color: '#7ac4f0', finishes: ['ice', 'solid', 'urban', 'carbon', 'galaxy', 'damascus', 'stripes', 'circuit', 'ocean', 'holo'] as FinishStyle[] },
];

const gunIds = Object.values(WEAPONS).filter((w) => w.slot === 'primary' || w.slot === 'secondary').map((w) => w.id);

function buildCatalog(): Record<string, ItemDef> {
  const items: Record<string, ItemDef> = {};
  const add = (d: ItemDef) => { items[d.id] = d; };
  // weapon skins: each collection assigns its finishes across the arsenal deterministically
  for (const col of COLLECTIONS) {
    const r = mulberry32(hashString(col.id));
    const guns = gunIds.slice().sort((a, b) => hashString(col.id + a) - hashString(col.id + b));
    guns.forEach((g, i) => {
      const finish = col.finishes[i % col.finishes.length];
      const fn = FINISH_NAMES[finish]; const vi = Math.floor(r() * fn.names.length);
      const rr = RARITY_BY_FINISH[finish]; const rarity = rr[Math.floor(r() * rr.length)];
      add({ id: `${g}_${col.id}_${finish}`, kind: 'skin', weapon: g, name: fn.names[vi], finish, colors: fn.colors[vi % fn.colors.length], rarity, collection: col.id });
    });
  }
  // knives
  const KN: Record<string, string> = { classic: 'Classic Knife', butterfly: 'Butterfly Knife', karambit: 'Karambit', tactical: 'Tactical Knife', bayonet: 'Combat Bayonet', trench: 'Trench Bayonet', flip: 'Flip Knife', talon: 'Talon', cleaver: 'Cleaver' };
  const KF: FinishStyle[] = ['fade', 'damascus', 'marble', 'crimson', 'ice', 'gold', 'holo', 'carbon', 'tiger', 'galaxy'];
  for (const [style, name] of Object.entries(KN)) {
    add({ id: `knife_${style}`, kind: 'knife', style, name, finish: 'vanilla', colors: P('#c8ccd0', '#9aa0a6', '#5a5e62'), rarity: 'special' });
    for (const f of KF) { const fn = FINISH_NAMES[f]; add({ id: `knife_${style}_${f}`, kind: 'knife', style, name: `${name} | ${fn.names[0]}`, finish: f, colors: fn.colors[0], rarity: 'special' }); }
  }
  // charms
  const charms: [string, CharmDef['shape'], string, boolean, Rarity, string?][] = [
    ['Lil\' Charge', 'cube', '#c0302a', true, 'rare'], ['Tactical Duck', 'duck', '#ffd23a', true, 'epic'], ['Skull Pup', 'skull', '#e8e8e8', false, 'rare'], ['Neon Orb', 'sphere', '#ff2bd6', true, 'epic'],
    ['Pixel Heart', 'heart', '#ff3a5a', true, 'uncommon'], ['Golden Grenade', 'grenade', '#d4a62a', false, 'legendary'], ['Frost Star', 'star', '#9ad8ff', true, 'rare', 'winter'], ['Ember Star', 'star', '#ff7a1a', true, 'rare', 'summer'],
    ['Diamond Dog Tag', 'diamond', '#7af0ff', false, 'covert'], ['Ring of Honor', 'ring', '#e0c060', false, 'epic'], ['Spooky Skull', 'skull', '#7aff5a', true, 'rare', 'harvest'], ['Lucky Clover', 'heart', '#3ac45a', false, 'uncommon', 'spring'],
    ['Rubber Duck Commander', 'duck', '#ff8a1a', true, 'legendary'], ['Mini Crate', 'cube', '#9b7a4c', false, 'common'], ['Chrome Ball', 'sphere', '#d0d4d8', false, 'common'], ['Holo Prism', 'diamond', '#c0a0ff', true, 'covert'],
  ];
  charms.forEach(([name, shape, color, animated, rarity, seasonal]) => add({ id: 'charm_' + name.toLowerCase().replace(/[^a-z]+/g, '_'), kind: 'charm', name, shape, color, animated, rarity, seasonal }));
  // stickers
  const teams: [string, string, string][] = [['Iron Wolves', 'IW', '#9aa0a6'], ['Crimson Vipers', 'CV', '#e0203a'], ['Azure Hawks', 'AH', '#2a8ad4'], ['Golden Lions', 'GL', '#d4a62a'], ['Shadow Unit', 'SU', '#6a2ad4'], ['Neon Foxes', 'NF', '#ff7a1a']];
  for (const [n, t, c] of teams) for (const v of ['paper', 'holo', 'foil'] as const)
    add({ id: `st_${t.toLowerCase()}_${v}`, kind: 'sticker', name: `${n}${v !== 'paper' ? ' (' + v[0].toUpperCase() + v.slice(1) + ')' : ''}`, text: t, color: c, bg: '#101418', variant: v, rarity: v === 'paper' ? 'uncommon' : v === 'holo' ? 'rare' : 'epic', group: 'team' });
  for (const [n, t, c, v, r] of [['Strike Masters 2026', 'SM26', '#d4a62a', 'foil', 'legendary'], ['Strike Masters 2026', 'SM26', '#d4a62a', 'holo', 'epic'], ['Strike Masters 2026', 'SM26', '#d4a62a', 'paper', 'rare'], ['Grand Finals', 'GF', '#ff3a5a', 'animated', 'covert']] as const)
    add({ id: `st_${t.toLowerCase()}_${v}`, kind: 'sticker', name: `${n}${v !== 'paper' ? ' (' + v[0].toUpperCase() + v.slice(1) + ')' : ''}`, text: t, color: c, bg: '#0a0a0a', variant: v, rarity: r, group: 'tournament' });
  for (const [n, t, c, v, r, g] of [['Headshot Machine', 'HS', '#ff3a3a', 'paper', 'common', 'community'], ['Clutch King', 'CK', '#d4a62a', 'holo', 'rare', 'community'], ['Ace!', 'ACE', '#39ff14', 'animated', 'epic', 'community'], ['Eco Warrior', '$', '#3ac45a', 'paper', 'common', 'community'], ['Flash Out', '☼', '#ffffff', 'foil', 'rare', 'community'], ['Smoke Criminal', '☁', '#9aa0a6', 'paper', 'uncommon', 'community'], ['Winter Ops', '❄', '#9ad8ff', 'holo', 'rare', 'event'], ['Summer Heat', '☀', '#ff7a1a', 'holo', 'rare', 'event'], ['Harvest Night', '☾', '#7aff5a', 'animated', 'epic', 'event']] as const)
    add({ id: 'st_' + n.toLowerCase().replace(/[^a-z]+/g, '_'), kind: 'sticker', name: n, text: t, color: c, bg: '#141820', variant: v, rarity: r, group: g });
  // agents
  for (const [id, name, team, r] of [['t_desert', 'Dune Raider', 'T', 'rare'], ['t_urban', 'Street Phantom', 'T', 'epic'], ['ct_arctic', 'Polar Recon', 'CT', 'rare'], ['ct_jungle', 'Jungle Ranger', 'CT', 'epic']] as const) add({ id, kind: 'agent', name, team, rarity: r });
  // cases
  const knivesFor = (fins: FinishStyle[]) => Object.keys(items).filter((k) => items[k].kind === 'knife' && fins.some((f) => k.endsWith('_' + f)));
  for (const col of COLLECTIONS)
    add({ id: `case_${col.id}`, kind: 'case', name: col.name.replace('Collection', 'Case'), color: col.color, contents: Object.values(items).filter((i) => i.kind === 'skin' && i.collection === col.id).map((i) => i.id), special: knivesFor(col.finishes.slice(0, 4)), description: `Contains one item from the ${col.name}, or an exceedingly rare special knife.` });
  // sticker packs
  const byGroup = (g: string) => Object.values(items).filter((i) => i.kind === 'sticker' && i.group === g).map((i) => i.id);
  add({ id: 'pack_community', kind: 'pack', name: 'Community Sticker Pack', color: '#3ac45a', contents: byGroup('community'), group: 'community' });
  add({ id: 'pack_tournament', kind: 'pack', name: 'Strike Masters 2026 Pack', color: '#d4a62a', contents: [...byGroup('tournament'), ...byGroup('team')], group: 'tournament' });
  add({ id: 'pack_special', kind: 'pack', name: 'Special Edition Pack', color: '#e4ae39', contents: Object.values(items).filter((i) => i.kind === 'sticker' && (i.variant === 'foil' || i.variant === 'animated')).map((i) => i.id), group: 'special' });
  add({ id: 'pack_seasonal', kind: 'pack', name: 'Seasonal Event Pack', color: '#9ad8ff', contents: byGroup('event'), group: 'event' });
  add({ id: 'key', kind: 'key', name: 'Ops Key', rarity: 'rare' });
  return items;
}

export const CATALOG: Record<string, ItemDef> = buildCatalog();
export const itemDef = (id: string): ItemDef | undefined => CATALOG[id];

/** Published drop odds for cases (identical for every player, shown in the UI). */
export const CASE_ODDS: { tier: Rarity[]; label: string; chance: number }[] = [
  { tier: ['common', 'uncommon'], label: 'Uncommon or lower', chance: 0.7992 },
  { tier: ['rare'], label: 'Rare', chance: 0.1598 },
  { tier: ['epic'], label: 'Epic', chance: 0.032 },
  { tier: ['legendary', 'covert'], label: 'Legendary / Covert', chance: 0.0064 },
  { tier: ['special'], label: 'Special Edition Knife', chance: 0.0026 },
];
export const PACK_ODDS: { tier: Rarity[]; label: string; chance: number }[] = [
  { tier: ['common', 'uncommon'], label: 'Common / Uncommon', chance: 0.7 }, { tier: ['rare'], label: 'Rare', chance: 0.22 }, { tier: ['epic'], label: 'Epic', chance: 0.06 }, { tier: ['legendary', 'covert'], label: 'Legendary / Covert', chance: 0.02 },
];

export interface RolledItem { defId: string; wear: number; seed: number; killCounter: boolean }

/** Server-side roll. `rnd` must come from a server-controlled CSPRNG. Falls back to nearest tier if a tier is empty. */
export function rollContainer(containerId: string, rnd: () => number): RolledItem | null {
  const c = CATALOG[containerId]; if (!c || (c.kind !== 'case' && c.kind !== 'pack')) return null;
  const odds = c.kind === 'case' ? CASE_ODDS : PACK_ODDS;
  const pool = c.kind === 'case' ? [...c.contents, ...c.special] : c.contents;
  let x = rnd(); let tierIdx = odds.length - 1;
  for (let i = 0; i < odds.length; i++) { if (x < odds[i].chance) { tierIdx = i; break; } x -= odds[i].chance; }
  for (let d = 0; d < odds.length; d++) {
    for (const ti of [tierIdx - d, tierIdx + d]) {
      if (ti < 0 || ti >= odds.length) continue;
      const cands = pool.filter((id) => odds[ti].tier.includes((CATALOG[id] as any).rarity));
      if (cands.length) {
        const defId = cands[Math.floor(rnd() * cands.length)];
        const isSkin = CATALOG[defId].kind === 'skin' || CATALOG[defId].kind === 'knife';
        return { defId, wear: isSkin ? Math.round(rnd() * 1e4) / 1e4 : 0, seed: Math.floor(rnd() * 1000), killCounter: isSkin && rnd() < 0.1 };
      }
    }
  }
  return null;
}

export interface InventoryItem { id: string; defId: string; wear: number; seed: number; killCounter: number | null; stickers: (string | null)[]; charm: string | null; nameTag: string | null; favorite: boolean; acquiredAt: number; source: string }
export interface Loadout { T: Record<string, string>; CT: Record<string, string> } // slot ("weapon id" | "knife" | "agent") -> inventory item id

/** Encodes an item's visual for in-match rendering: "<defId>|<wear>|<seed>|<stickers>|<charm>". */
export function visualKey(it: Pick<InventoryItem, 'defId' | 'wear' | 'seed' | 'stickers' | 'charm'>): string {
  return [it.defId, it.wear.toFixed(3), it.seed, it.stickers.map((s) => s ?? '').join(','), it.charm ?? ''].join('|');
}
export function parseVisualKey(k: string) {
  const [defId, wear, seed, stickers, charm] = k.split('|');
  return { defId, wear: +wear || 0, seed: +seed || 0, stickers: (stickers ?? '').split(',').map((s) => s || null), charm: charm || null };
}

/** Starter items every new account receives (free). */
export const STARTER_ITEMS = ['case_genesis', 'key', 'pack_community', 'charm_mini_crate', 'st_headshot_machine'];
