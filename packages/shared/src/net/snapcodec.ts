import type { Snapshot } from '../protocol';

/**
 * Binary delta codec for game snapshots.
 *
 * Snapshots go over a WebSocket (reliable and ordered), so every snapshot is encoded against the
 * previous one sent on the same connection: no acks are needed, and a frame never arrives out
 * of order. Each object carries a bitmask of the fields that changed since that baseline; untouched
 * fields cost nothing. Players, grenades, smokes, fires and items are matched to their baseline
 * entry by id, so an idle player costs two or three bytes. Numbers that already sit on a 0.01 or
 * 0.001 grid (the sim rounds most of them that way) travel as zigzag varints of the change in
 * grid steps; any other number falls back to a raw float64, so decoding is exact either way.
 *
 * Frame layout: [FRAME_SNAP_V1][flags: 1 = keyframe][root object]. A keyframe has no baseline.
 * Client and server opt in with the `snap=1` query parameter on /ws/game; without it the server
 * keeps sending JSON, so an older client keeps working against a newer server.
 *
 * Every field of the Snapshot types must be listed in the schema below, or it is dropped on the
 * wire. The round-trip test in tests/snapcodec.test.ts plays whole matches to catch that.
 */
export const SNAP_CODEC_VERSION = 1;
export const FRAME_SNAP_V1 = 0x53; // 'S'

// ------------------------------------------------------------------ schema
type Codec =
  | { k: 'n'; scale: number } // number, quantized to 1/scale when exact, else float64
  | { k: 's' } // string
  | { k: 'j' } // anything, as JSON (events)
  | { k: 'obj'; f: [string, Codec][] }
  | { k: 'tup'; f: Codec[] }
  | { k: 'opt'; c: Codec }
  | { k: 'arr'; c: Codec } // whole array, no per-element delta
  | { k: 'keyed'; c: Codec; key: string | number }; // array of entries matched to the baseline by key

const INT: Codec = { k: 'n', scale: 1 };
const C2: Codec = { k: 'n', scale: 100 };
const C3: Codec = { k: 'n', scale: 1000 };
const STR: Codec = { k: 's' };
const obj = (f: [string, Codec][]): Codec => ({ k: 'obj', f });
const tup = (...f: Codec[]): Codec => ({ k: 'tup', f });
const opt = (c: Codec): Codec => ({ k: 'opt', c });
const vec3 = tup(C2, C2, C2);

const PLAYER = obj([
  ['id', INT], ['tm', INT], ['a', INT], ['p', vec3], ['y', C3], ['pi', C3], ['d', C2], ['w', STR], ['f', INT],
  ['h', INT], ['ar', INT], ['hm', INT], ['mo', INT], ['vx', C2], ['vz', C2],
]);
const WEAPON = tup(STR, INT, INT);
const SELF = obj([
  ['seq', INT],
  ['mv', obj([['p', vec3], ['v', vec3], ['g', INT], ['d', C2], ['j', INT], ['s', C2]])],
  ['slot', STR], ['primary', opt(WEAPON)], ['secondary', opt(WEAPON)], ['nades', { k: 'arr', c: STR }], ['nadeSel', INT], ['bomb', INT],
  ['hp', INT], ['ar', INT], ['hm', INT], ['kit', INT], ['money', INT], ['reload', C2], ['scope', INT], ['flash', tup(C2, C2)],
  ['recoil', tup(C3, C3)], ['plant', C2], ['defuse', C2], ['canBuy', INT], ['spec', INT], ['equip', C2], ['burst', INT], ['nextAttack', C2],
]);
const ROUND = obj([
  ['phase', STR], ['timeLeft', C2], ['num', INT], ['sT', INT], ['sCT', INT],
  ['bomb', obj([['s', STR], ['p', opt(vec3)], ['site', STR], ['explodeIn', C2], ['defuse', C2], ['carrier', INT]])],
  ['dmLeader', opt(INT)],
]);
const SNAPSHOT = obj([
  ['t', STR], ['tick', INT], ['time', C3], ['players', { k: 'keyed', c: PLAYER, key: 'id' }], ['self', opt(SELF)], ['round', ROUND],
  ['nades', { k: 'keyed', c: tup(INT, STR, C2, C2, C2), key: 0 }],
  ['smokes', { k: 'keyed', c: tup(INT, C2, C2, C2, C2, C2), key: 0 }],
  ['fires', { k: 'keyed', c: tup(INT, C2, C2, C2, C2), key: 0 }],
  ['items', { k: 'keyed', c: tup(INT, STR, C2, C2, C2), key: 0 }],
  ['events', { k: 'j' }],
]);

// ------------------------------------------------------------------ byte buffers
const te = new TextEncoder();
const td = new TextDecoder();

class Writer {
  buf = new Uint8Array(1024); len = 0; private dv = new DataView(this.buf.buffer);
  private need(n: number) {
    if (this.len + n <= this.buf.length) return;
    const nb = new Uint8Array(Math.max(this.buf.length * 2, this.len + n)); nb.set(this.buf.subarray(0, this.len));
    this.buf = nb; this.dv = new DataView(nb.buffer);
  }
  u8(v: number) { this.need(1); this.buf[this.len++] = v; }
  /** Unsigned varint for any non-negative safe integer. */
  uv(v: number) {
    this.need(8);
    while (v >= 0x80) { this.buf[this.len++] = (v % 0x80) | 0x80; v = Math.floor(v / 0x80); }
    this.buf[this.len++] = v;
  }
  f64(v: number) { this.need(8); this.dv.setFloat64(this.len, v, true); this.len += 8; }
  str(s: string) { const b = te.encode(s); this.uv(b.length); this.need(b.length); this.buf.set(b, this.len); this.len += b.length; }
  bytes() { return this.buf.slice(0, this.len); }
}

class Reader {
  pos = 0; private dv: DataView;
  constructor(private buf: Uint8Array) { this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); }
  u8() { if (this.pos >= this.buf.length) throw new Error('snapcodec: truncated frame'); return this.buf[this.pos++]; }
  uv() { let v = 0, mul = 1, b: number; do { b = this.u8(); v += (b & 0x7f) * mul; mul *= 0x80; } while (b & 0x80); return v; }
  f64() { if (this.pos + 8 > this.buf.length) throw new Error('snapcodec: truncated frame'); const v = this.dv.getFloat64(this.pos, true); this.pos += 8; return v; }
  str() { const n = this.uv(); if (this.pos + n > this.buf.length) throw new Error('snapcodec: truncated frame'); const s = td.decode(this.buf.subarray(this.pos, this.pos + n)); this.pos += n; return s; }
}

const zz = (v: number) => (v < 0 ? -2 * v - 1 : 2 * v);
const unzz = (v: number) => (v % 2 ? -(v + 1) / 2 : v / 2);
const MAX_Q = 2 ** 48;
/** The value as a whole number of grid steps, or null when it does not sit exactly on the grid. */
function quant(v: unknown, scale: number): number | null {
  if (typeof v !== 'number') return null;
  const q = Math.round(v * scale);
  return Number.isSafeInteger(q) && Math.abs(q) < MAX_Q && q / scale === v ? q : null;
}

function same(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return a !== a && b !== b; // NaN
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!same(a[k], b[k])) return false;
  return true;
}

/** Deep copy of plain data, so a baseline never aliases live sim state or objects handed to the game. */
function clone<T>(v: T): T {
  if (typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) return v.map(clone) as T;
  const o: any = {};
  for (const k in v) if ((v as any)[k] !== undefined) o[k] = clone((v as any)[k]);
  return o;
}

// ------------------------------------------------------------------ encode / decode
function enc(w: Writer, c: Codec, v: any, base: any) {
  switch (c.k) {
    case 'n': {
      // header: even = zigzag(grid steps, or change in grid steps vs a baseline on the grid) * 2; 1 = raw float64 follows
      const q = quant(v, c.scale);
      if (q === null) { w.uv(1); w.f64(typeof v === 'number' ? v : NaN); return; }
      const qb = quant(base, c.scale);
      w.uv(zz(qb === null ? q : q - qb) * 2);
      return;
    }
    case 's': w.str(String(v)); return;
    case 'j': w.str(JSON.stringify(v ?? null)); return;
    case 'opt':
      if (v === undefined || v === null) { w.u8(0); return; }
      w.u8(1); enc(w, c.c, v, base ?? undefined); return;
    case 'arr': w.uv(v.length); for (const x of v) enc(w, c.c, x, undefined); return;
    case 'obj': case 'tup': {
      const keys = c.k === 'obj' ? c.f.map((f) => f[0]) : c.f.map((_, i) => i);
      const codecs = c.k === 'obj' ? c.f.map((f) => f[1]) : c.f;
      const hasBase = base !== undefined && base !== null;
      let mask = 0, bit = 1;
      for (let i = 0; i < keys.length; i++, bit *= 2) if (!hasBase || !same(v[keys[i]], base[keys[i]])) mask += bit;
      w.uv(mask);
      bit = 1;
      for (let i = 0; i < keys.length; i++, bit *= 2) if (Math.floor(mask / bit) % 2) enc(w, codecs[i], v[keys[i]], hasBase ? base[keys[i]] : undefined);
      return;
    }
    case 'keyed': {
      const byKey = new Map<number, any>();
      if (Array.isArray(base)) for (const b of base) byKey.set(b[c.key], b);
      w.uv(v.length);
      for (const x of v) { const k = x[c.key]; w.uv(zz(k)); enc(w, c.c, x, byKey.get(k)); }
      return;
    }
  }
}

function dec(r: Reader, c: Codec, base: any): any {
  switch (c.k) {
    case 'n': {
      const h = r.uv();
      if (h === 1) return r.f64();
      const d = unzz(h / 2);
      const qb = quant(base, c.scale);
      return ((qb === null ? 0 : qb) + d) / c.scale + 0; // + 0 turns -0 into 0, as JSON would
    }
    case 's': return r.str();
    case 'j': return JSON.parse(r.str());
    case 'opt': return r.u8() ? dec(r, c.c, base ?? undefined) : undefined;
    case 'arr': { const n = r.uv(); const a = new Array(n); for (let i = 0; i < n; i++) a[i] = dec(r, c.c, undefined); return a; }
    case 'obj': case 'tup': {
      const keys = c.k === 'obj' ? c.f.map((f) => f[0]) : c.f.map((_, i) => i);
      const codecs = c.k === 'obj' ? c.f.map((f) => f[1]) : c.f;
      const hasBase = base !== undefined && base !== null;
      const mask = r.uv();
      const out: any = c.k === 'obj' ? {} : new Array(keys.length);
      let bit = 1;
      for (let i = 0; i < keys.length; i++, bit *= 2) {
        const b = hasBase ? base[keys[i]] : undefined;
        const v = Math.floor(mask / bit) % 2 ? dec(r, codecs[i], b) : clone(b);
        if (v !== undefined || c.k === 'tup') out[keys[i]] = v;
      }
      return out;
    }
    case 'keyed': {
      const byKey = new Map<number, any>();
      if (Array.isArray(base)) for (const b of base) byKey.set(b[c.key], b);
      const n = r.uv(); const a = new Array(n);
      for (let i = 0; i < n; i++) { const k = unzz(r.uv()); a[i] = dec(r, c.c, byKey.get(k)); }
      return a;
    }
  }
}

// ------------------------------------------------------------------ per-connection state
export interface SnapEncoderOptions {
  /** Send a full snapshot every N snapshots as a safety net (0 = only the first). Default 128 (4 s at 32 Hz). */
  keyframeInterval?: number;
}

/** One per connection on the server. Encodes each snapshot against the previous one it encoded. */
export class SnapshotEncoder {
  private base: Snapshot | null = null; private sinceKey = 0; private readonly every: number;
  constructor(o: SnapEncoderOptions = {}) { this.every = o.keyframeInterval ?? 128; }
  /** Forget the baseline: the next frame is a keyframe. */
  reset() { this.base = null; }
  encode(s: Snapshot): Uint8Array {
    const key = !this.base || (this.every > 0 && this.sinceKey >= this.every);
    const w = new Writer();
    w.u8(FRAME_SNAP_V1); w.u8(key ? 1 : 0);
    enc(w, SNAPSHOT, s, key ? undefined : this.base);
    this.base = clone(s); this.sinceKey = key ? 1 : this.sinceKey + 1;
    return w.bytes();
  }
}

/** One per connection on the client. Must see every frame the matching encoder produced, in order. */
export class SnapshotDecoder {
  private base: Snapshot | null = null;
  /** Throws on a bad frame, and then refuses deltas until the next keyframe rather than guess. */
  decode(data: Uint8Array): Snapshot {
    const r = new Reader(data);
    if (r.u8() !== FRAME_SNAP_V1) throw new Error('snapcodec: unknown frame type');
    const key = (r.u8() & 1) === 1;
    if (!key && !this.base) throw new Error('snapcodec: delta frame without a baseline');
    try {
      const s = dec(r, SNAPSHOT, key ? undefined : this.base) as Snapshot;
      if (r.pos !== data.length) throw new Error('snapcodec: trailing bytes in frame');
      this.base = s;
      return clone(s);
    } catch (e) { this.base = null; throw e; }
  }
}

/** True when a binary WebSocket message is a snapshot frame from this codec. */
export const isSnapFrame = (data: Uint8Array) => data.length > 1 && data[0] === FRAME_SNAP_V1;
