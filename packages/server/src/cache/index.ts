import { EventEmitter } from 'node:events';
import Redis from 'ioredis';

/**
 * Ephemeral shared state: rate limits, presence, matchmaking queues, parties, leader locks and
 * cross-instance pub/sub. Redis in production (enables multiple API/game instances); memory for dev.
 */
export interface Cache {
  readonly kind: 'redis' | 'memory';
  incr(key: string, ttlSec: number): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, val: string, ttlSec?: number): Promise<void>;
  del(key: string): Promise<void>;
  hset(key: string, field: string, val: string): Promise<void>;
  hdel(key: string, field: string): Promise<void>;
  hgetall(key: string): Promise<Record<string, string>>;
  /** Acquire/renew a lock (leader election). Returns true if this owner holds it. */
  lock(key: string, owner: string, ttlSec: number): Promise<boolean>;
  publish(channel: string, msg: any): Promise<void>;
  subscribe(channel: string, fn: (msg: any) => void): Promise<void>;
  close(): Promise<void>;
}

export class MemoryCache implements Cache {
  readonly kind = 'memory';
  private kv = new Map<string, { v: string; exp: number }>(); private h = new Map<string, Map<string, string>>(); private bus = new EventEmitter();
  private live(k: string) { const e = this.kv.get(k); if (e && e.exp && e.exp < Date.now()) { this.kv.delete(k); return undefined; } return e; }
  async incr(k: string, ttl: number) { const e = this.live(k); const n = (e ? +e.v : 0) + 1; this.kv.set(k, { v: String(n), exp: e?.exp || Date.now() + ttl * 1000 }); return n; }
  async get(k: string) { return this.live(k)?.v ?? null; }
  async set(k: string, v: string, ttl?: number) { this.kv.set(k, { v, exp: ttl ? Date.now() + ttl * 1000 : 0 }); }
  async del(k: string) { this.kv.delete(k); this.h.delete(k); }
  async hset(k: string, f: string, v: string) { let m = this.h.get(k); if (!m) this.h.set(k, (m = new Map())); m.set(f, v); }
  async hdel(k: string, f: string) { this.h.get(k)?.delete(f); }
  async hgetall(k: string) { return Object.fromEntries(this.h.get(k) ?? []); }
  async lock(k: string, owner: string, ttl: number) { const e = this.live(k); if (e && e.v !== owner) return false; this.kv.set(k, { v: owner, exp: Date.now() + ttl * 1000 }); return true; }
  async publish(ch: string, msg: any) { setImmediate(() => this.bus.emit(ch, msg)); }
  async subscribe(ch: string, fn: (m: any) => void) { this.bus.on(ch, fn); }
  async close() {}
}

export class RedisCache implements Cache {
  readonly kind = 'redis';
  private r: Redis; private sub: Redis; private handlers = new Map<string, ((m: any) => void)[]>();
  constructor(url: string) {
    this.r = new Redis(url, { maxRetriesPerRequest: 3 }); this.sub = new Redis(url);
    this.sub.on('message', (ch, raw) => { const m = JSON.parse(raw); for (const fn of this.handlers.get(ch) ?? []) fn(m); });
  }
  async incr(k: string, ttl: number) { const n = await this.r.incr(k); if (n === 1) await this.r.expire(k, ttl); return n; }
  async get(k: string) { return this.r.get(k); }
  async set(k: string, v: string, ttl?: number) { if (ttl) await this.r.set(k, v, 'EX', ttl); else await this.r.set(k, v); }
  async del(k: string) { await this.r.del(k); }
  async hset(k: string, f: string, v: string) { await this.r.hset(k, f, v); }
  async hdel(k: string, f: string) { await this.r.hdel(k, f); }
  async hgetall(k: string) { return this.r.hgetall(k); }
  async lock(k: string, owner: string, ttl: number) {
    const ok = await this.r.set(k, owner, 'EX', ttl, 'NX'); if (ok) return true;
    if ((await this.r.get(k)) === owner) { await this.r.expire(k, ttl); return true; } return false;
  }
  async publish(ch: string, msg: any) { await this.r.publish(ch, JSON.stringify(msg)); }
  async subscribe(ch: string, fn: (m: any) => void) { if (!this.handlers.has(ch)) { this.handlers.set(ch, []); await this.sub.subscribe(ch); } this.handlers.get(ch)!.push(fn); }
  async close() { this.r.disconnect(); this.sub.disconnect(); }
}
