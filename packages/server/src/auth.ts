import { createHash, createHmac, randomBytes, scrypt as _scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number, opts: any) => Promise<Buffer>;

const N = 16384, R = 8, P = 1, KEYLEN = 64;
/** scrypt password hashing (memory-hard). Format: scrypt$N$r$p$saltB64$hashB64 */
export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16); const h = await scrypt(pw, salt, KEYLEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${h.toString('base64')}`;
}
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, s, h] = stored.split('$'); if (alg !== 'scrypt') return false;
  const expected = Buffer.from(h, 'base64');
  const got = await scrypt(pw, Buffer.from(s, 'base64'), expected.length, { N: +n, r: +r, p: +p, maxmem: 64 * 1024 * 1024 });
  return got.length === expected.length && timingSafeEqual(got, expected);
}
export const newToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (t: string) => createHash('sha256').update(t).digest('hex');

export const USERNAME_RE = /^[A-Za-z0-9_-]{3,16}$/;
const RESERVED = new Set(['admin', 'administrator', 'system', 'server', 'moderator', 'bot', 'null', 'undefined']);
export function validateCredentials(username: unknown, password: unknown): string | null {
  if (typeof username !== 'string' || !USERNAME_RE.test(username)) return 'Username must be 3-16 characters: letters, digits, _ or -';
  if (RESERVED.has(username.toLowerCase())) return 'That username is reserved';
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) return 'Password must be 8-128 characters';
  if (/^(.)\1+$/.test(password) || password.toLowerCase() === username.toLowerCase()) return 'Password is too weak';
  return null;
}

/** Stateless signed tickets (HMAC-SHA256) so game servers can verify joins without a DB round-trip. */
export class Tickets {
  constructor(private secret: string) {}
  sign(payload: Record<string, any>, ttlSec = 120): string {
    const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlSec * 1000 })).toString('base64url');
    return `${body}.${createHmac('sha256', this.secret).update(body).digest('base64url')}`;
  }
  verify<T = any>(ticket: string): T | null {
    const [body, sig] = String(ticket).split('.'); if (!body || !sig) return null;
    const exp = createHmac('sha256', this.secret).update(body).digest();
    const got = Buffer.from(sig, 'base64url');
    if (got.length !== exp.length || !timingSafeEqual(got, exp)) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() ? p : null;
  }
}
