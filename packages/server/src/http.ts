import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import type { Account } from './store/types';
import type { Cache } from './cache';

export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
export interface Ctx { req: IncomingMessage; res: ServerResponse; params: Record<string, string>; query: URLSearchParams; body: any; ip: string; account: Account | null; token: string | null }
type Handler = (c: Ctx) => Promise<any>;
interface Route { method: string; re: RegExp; keys: string[]; fn: Handler; auth: boolean; rate?: [number, number] }

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };

/** Minimal JSON router with auth, per-route rate limits, body limits and security headers. */
export class Router {
  private routes: Route[] = [];
  constructor(private cache: Cache, private authenticate: (token: string) => Promise<Account | null>, private opts: { corsOrigin: string; staticDir?: string }) {}
  add(method: string, path: string, fn: Handler, o: { auth?: boolean; rate?: [number, number] } = {}) {
    const keys: string[] = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    this.routes.push({ method, re, keys, fn, auth: o.auth ?? true, rate: o.rate });
  }
  get = (p: string, fn: Handler, o?: any) => this.add('GET', p, fn, o);
  post = (p: string, fn: Handler, o?: any) => this.add('POST', p, fn, o);
  del = (p: string, fn: Handler, o?: any) => this.add('DELETE', p, fn, o);

  async handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Access-Control-Allow-Origin', this.opts.corsOrigin); res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization'); res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    const url = new URL(req.url ?? '/', 'http://x');
    if (!url.pathname.startsWith('/api/')) return this.serveStatic(url.pathname, res);
    const ip = (req.socket.remoteAddress ?? '?').replace('::ffff:', '');
    try {
      const route = this.routes.find((r) => r.method === req.method && r.re.test(url.pathname));
      if (!route) throw new HttpError(404, 'Not found');
      // global per-IP limit + optional route limit
      if (await this.cache.incr(`rl:ip:${ip}:${Math.floor(Date.now() / 60000)}`, 70) > 600) throw new HttpError(429, 'Too many requests');
      if (route.rate && await this.cache.incr(`rl:${route.re.source}:${ip}:${Math.floor(Date.now() / (route.rate[1] * 1000))}`, route.rate[1] + 5) > route.rate[0]) throw new HttpError(429, 'Too many requests, slow down');
      const m = route.re.exec(url.pathname)!; const params: Record<string, string> = {}; route.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      const auth = req.headers.authorization; const token = auth?.startsWith('Bearer ') ? auth.slice(7) : null;
      const account = token ? await this.authenticate(token) : null;
      if (route.auth && !account) throw new HttpError(401, 'Authentication required');
      if (account?.banned) throw new HttpError(403, 'Account suspended');
      const body = req.method === 'POST' ? await readJson(req) : null;
      const out = await route.fn({ req, res, params, query: url.searchParams, body, ip, account, token });
      if (!res.headersSent) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out ?? { ok: true })); }
    } catch (e: any) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error('[api]', req.method, url.pathname, e);
      if (!res.headersSent) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: status === 500 ? 'Internal server error' : e.message })); }
    }
  }

  private async serveStatic(path: string, res: ServerResponse) {
    if (!this.opts.staticDir) { res.writeHead(404).end('Not found'); return; }
    const safe = normalize(path).replace(/^(\.\.[/\\])+/, '');
    let file = join(this.opts.staticDir, safe);
    if (!file.startsWith(this.opts.staticDir)) { res.writeHead(403).end(); return; }
    try { if ((await stat(file)).isDirectory()) file = join(file, 'index.html'); } catch { file = join(this.opts.staticDir, 'index.html'); }
    try { const data = await readFile(file); res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=86400' }); res.end(data); }
    catch { res.writeHead(404).end('Not found'); }
  }
}

function readJson(req: IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => { size += c.length; if (size > 64 * 1024) { reject(new HttpError(413, 'Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { if (!chunks.length) return resolve({}); try { const v = JSON.parse(Buffer.concat(chunks).toString()); resolve(v && typeof v === 'object' ? v : {}); } catch { reject(new HttpError(400, 'Invalid JSON')); } });
    req.on('error', reject);
  });
}

/** Small validation helpers. */
export const str = (v: unknown, name: string, max = 200): string => { if (typeof v !== 'string' || !v.length || v.length > max) throw new HttpError(400, `Invalid ${name}`); return v; };
export const oneOf = <T extends string>(v: unknown, opts: readonly T[], name: string): T => { if (!opts.includes(v as T)) throw new HttpError(400, `Invalid ${name}`); return v as T; };
