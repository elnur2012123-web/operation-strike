import { randomUUID } from 'node:crypto';
import { STARTER_ITEMS, levelFromXp } from '@os/shared';
import { HttpError } from '../http';
import { hashPassword, newToken, tokenHash, validateCredentials, verifyPassword } from '../auth';
import type { Account, Store } from '../store/types';
import type { Inventory } from './inventory';

const SESSION_TTL = 30 * 24 * 3600 * 1000;
export const publicUser = (a: Account) => ({ id: a.id, username: a.username, level: a.level, xp: a.xp, createdAt: a.createdAt, badges: a.badges });

export class Accounts {
  constructor(private store: Store, private inventory: Inventory) {}
  async register(username: unknown, password: unknown) {
    const err = validateCredentials(username, password); if (err) throw new HttpError(400, err);
    const u = username as string;
    if (await this.store.getAccountByName(u.toLowerCase())) throw new HttpError(409, 'Username is taken');
    const a: Account = { id: randomUUID(), username: u, usernameLower: u.toLowerCase(), passHash: await hashPassword(password as string), createdAt: Date.now(), xp: 0, level: 1, banned: false, badges: [], settings: {}, lastSeen: Date.now() };
    try { await this.store.createAccount(a); } catch { throw new HttpError(409, 'Username is taken'); }
    await this.inventory.grant(a.id, STARTER_ITEMS, 'starter');
    return this.issue(a);
  }
  async login(username: unknown, password: unknown) {
    if (typeof username !== 'string' || typeof password !== 'string' || password.length > 128) throw new HttpError(400, 'Invalid credentials');
    const a = await this.store.getAccountByName(username.toLowerCase());
    // verify against a dummy hash when the account doesn't exist to keep timing uniform
    const ok = await verifyPassword(password, a?.passHash ?? 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + 'A'.repeat(86) + '==');
    if (!a || !ok) throw new HttpError(401, 'Invalid username or password');
    if (a.banned) throw new HttpError(403, 'Account suspended');
    return this.issue(a);
  }
  private async issue(a: Account) {
    const token = newToken(); await this.store.createSession(tokenHash(token), a.id, Date.now() + SESSION_TTL);
    return { token, user: publicUser(a) };
  }
  async authenticate(token: string): Promise<Account | null> {
    if (token.length > 100) return null;
    const id = await this.store.getSession(tokenHash(token)); return id ? this.store.getAccount(id) : null;
  }
  async logout(token: string) { await this.store.deleteSession(tokenHash(token)); }
  async addXp(id: string, amount: number): Promise<{ before: number; after: number; level: number; levelsGained: number[]; progress: number }> {
    const a = await this.store.getAccount(id); if (!a) throw new HttpError(404, 'No account');
    const before = levelFromXp(a.xp).level; const xp = a.xp + Math.max(0, Math.round(amount)); const lv = levelFromXp(xp);
    await this.store.updateAccount(id, { xp, level: lv.level });
    const gained: number[] = []; for (let l = before + 1; l <= lv.level; l++) gained.push(l);
    return { before: a.xp, after: xp, level: lv.level, levelsGained: gained, progress: lv.into / lv.need };
  }
}
