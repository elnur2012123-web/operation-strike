import { randomUUID, randomInt } from 'node:crypto';
import { CATALOG, Cosmetics, InventoryItem, WEAPONS, rollContainer, visualKey, itemDef, levelRewards } from '@os/shared';
import { HttpError } from '../http';
import type { Store } from '../store/types';

/** Server CSPRNG in [0,1) for random rewards. */
const secureRandom = () => randomInt(0, 2 ** 32) / 2 ** 32;
export const LOADOUT_SLOTS = [...Object.values(WEAPONS).filter((w) => w.slot === 'primary' || w.slot === 'secondary').map((w) => w.id), 'knife', 'agent'];

/** Inventory service: ownership is always validated server-side; clients only send item ids. */
export class Inventory {
  constructor(private store: Store) {}
  newItem(defId: string, source: string, extra: Partial<InventoryItem> = {}): InventoryItem {
    const d = itemDef(defId); if (!d) throw new Error('unknown item ' + defId);
    const isSkin = d.kind === 'skin' || d.kind === 'knife';
    return { id: randomUUID(), defId, wear: isSkin ? Math.round(secureRandom() * 1e4) / 1e4 : 0, seed: isSkin ? randomInt(0, 1000) : 0, killCounter: null, stickers: [null, null, null, null], charm: null, nameTag: null, favorite: false, acquiredAt: Date.now(), source, ...extra };
  }
  async grant(accountId: string, defIds: string[], source: string): Promise<InventoryItem[]> {
    const items = defIds.map((d) => this.newItem(d, source)); await this.store.addItems(accountId, items); return items;
  }
  async list(accountId: string) {
    const [items, loadout] = await Promise.all([this.store.listItems(accountId), this.store.getLoadout(accountId)]);
    return { items, loadout };
  }
  private async owned(accountId: string, itemId: unknown) {
    if (typeof itemId !== 'string') throw new HttpError(400, 'Invalid item');
    const it = await this.store.getItem(itemId); if (!it || it.accountId !== accountId) throw new HttpError(404, 'Item not found in your inventory');
    return it;
  }
  /** Opens a case (consumes the case + one key) or a sticker pack (consumes the pack). */
  async open(accountId: string, containerItemId: unknown) {
    const box = await this.owned(accountId, containerItemId); const def = itemDef(box.defId);
    if (!def || (def.kind !== 'case' && def.kind !== 'pack')) throw new HttpError(400, 'That item cannot be opened');
    const consume = [box.id];
    if (def.kind === 'case') {
      const key = (await this.store.listItems(accountId)).find((i) => i.defId === 'key');
      if (!key) throw new HttpError(400, 'You need an Ops Key. Keys are earned by leveling up and completing weekly missions.');
      consume.push(key.id);
    }
    const roll = rollContainer(box.defId, secureRandom); if (!roll) throw new HttpError(500, 'Roll failed');
    const item = this.newItem(roll.defId, 'case:' + box.defId, { wear: roll.wear, seed: roll.seed, killCounter: roll.killCounter ? 0 : null });
    if (!(await this.store.exchangeItems(accountId, consume, [item]))) throw new HttpError(409, 'Inventory changed, please retry');
    return { item };
  }
  async equip(accountId: string, team: unknown, slot: unknown, itemId: unknown) {
    if (team !== 'T' && team !== 'CT' && team !== 'both') throw new HttpError(400, 'Invalid team');
    if (typeof slot !== 'string' || !LOADOUT_SLOTS.includes(slot)) throw new HttpError(400, 'Invalid slot');
    const teams = team === 'both' ? ['T', 'CT'] : [team as string];
    if (itemId === null) { for (const t of teams) await this.store.setLoadout(accountId, t, slot, null); return { ok: true }; }
    const it = await this.owned(accountId, itemId); const def = itemDef(it.defId)!;
    const fits = (def.kind === 'skin' && def.weapon === slot) || (def.kind === 'knife' && slot === 'knife') || (def.kind === 'agent' && slot === 'agent');
    if (!fits) throw new HttpError(400, 'That item does not fit this slot');
    for (const t of teams) { if (def.kind === 'agent' && def.team !== t) continue; await this.store.setLoadout(accountId, t, slot, it.id); }
    return { ok: true };
  }
  async favorite(accountId: string, itemId: unknown, on: boolean) { const it = await this.owned(accountId, itemId); await this.store.updateItem(it.id, { favorite: !!on }); return { ok: true }; }
  /** Applies a sticker (consumed) to a weapon skin slot 0-3. */
  async applySticker(accountId: string, weaponItemId: unknown, stickerItemId: unknown, slot: unknown) {
    const w = await this.owned(accountId, weaponItemId); const st = await this.owned(accountId, stickerItemId);
    if (itemDef(w.defId)?.kind !== 'skin') throw new HttpError(400, 'Stickers can only be applied to weapon skins');
    if (itemDef(st.defId)?.kind !== 'sticker') throw new HttpError(400, 'Not a sticker');
    const s = Number(slot); if (!Number.isInteger(s) || s < 0 || s > 3) throw new HttpError(400, 'Invalid sticker slot');
    const stickers = [...w.stickers]; stickers[s] = st.defId;
    if (!(await this.store.exchangeItems(accountId, [st.id], []))) throw new HttpError(409, 'Sticker no longer available');
    await this.store.updateItem(w.id, { stickers }); return { ok: true, stickers };
  }
  async scrapeSticker(accountId: string, weaponItemId: unknown, slot: unknown) {
    const w = await this.owned(accountId, weaponItemId); const s = Number(slot); if (!Number.isInteger(s) || s < 0 || s > 3) throw new HttpError(400, 'Invalid slot');
    const stickers = [...w.stickers]; stickers[s] = null; await this.store.updateItem(w.id, { stickers }); return { ok: true, stickers };
  }
  /** Attaches a charm item to a weapon (charm item is consumed into the weapon; detaching returns it). */
  async attachCharm(accountId: string, weaponItemId: unknown, charmItemId: unknown | null) {
    const w = await this.owned(accountId, weaponItemId); if (itemDef(w.defId)?.kind !== 'skin') throw new HttpError(400, 'Charms attach to weapon skins');
    const give: InventoryItem[] = w.charm ? [this.newItem(w.charm, 'detached')] : [];
    if (charmItemId === null) { await this.store.exchangeItems(accountId, [], give); await this.store.updateItem(w.id, { charm: null }); return { ok: true }; }
    const c = await this.owned(accountId, charmItemId); if (itemDef(c.defId)?.kind !== 'charm') throw new HttpError(400, 'Not a charm');
    if (!(await this.store.exchangeItems(accountId, [c.id], give))) throw new HttpError(409, 'Charm no longer available');
    await this.store.updateItem(w.id, { charm: c.defId }); return { ok: true };
  }
  async nameTag(accountId: string, itemId: unknown, name: unknown) {
    const it = await this.owned(accountId, itemId);
    const n = name === null ? null : typeof name === 'string' && /^[\w \-'.!]{1,20}$/.test(name) ? name : (() => { throw new HttpError(400, 'Name tags: 1-20 letters, digits, spaces'); })();
    await this.store.updateItem(it.id, { nameTag: n }); return { ok: true };
  }
  /** Resolves a verified, purely visual loadout for a match (never trusts client-provided cosmetics). */
  async cosmeticsFor(accountId: string, team: 'T' | 'CT'): Promise<Cosmetics> {
    const { items, loadout } = await this.list(accountId); const byId = new Map(items.map((i) => [i.id, i]));
    const cos: Cosmetics = { skins: {} };
    for (const l of loadout) {
      if (l.team !== team) continue; const it = byId.get(l.itemId); if (!it) continue; const d = itemDef(it.defId); if (!d) continue;
      if (d.kind === 'skin') cos.skins[d.weapon] = visualKey(it);
      else if (d.kind === 'knife') { cos.knife = d.style; cos.knifeSkin = d.finish === 'vanilla' ? undefined : visualKey(it); }
      else if (d.kind === 'agent') cos.agent = d.id;
    }
    return cos;
  }
  levelUpRewards(level: number) { return levelRewards(level); }
  /** Weekly-capped free random drop after matches (no purchase involved). */
  rollMatchDrop(): string | null { if (secureRandom() > 0.12) return null; const pool = ['case_genesis', 'case_neon', 'case_frontier', 'case_arctic', 'pack_community', 'pack_seasonal']; return pool[randomInt(0, pool.length)]; }
}
export { CATALOG };
