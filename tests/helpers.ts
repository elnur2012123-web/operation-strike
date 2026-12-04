import { SNAP_CODEC_VERSION, SnapshotDecoder } from '../packages/shared/src/index';
import { execSync, spawn } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export class Client {
  token: string | null = null; user: any = null;
  constructor(public base: string) {}
  async req(method: string, path: string, body?: any) {
    const r = await fetch(this.base + path, { method, headers: { 'content-type': 'application/json', ...(this.token ? { authorization: 'Bearer ' + this.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => null); return { status: r.status, data };
  }
  get(p: string) { return this.req('GET', p); }
  post(p: string, b: any = {}) { return this.req('POST', p, b); }
  async register(name: string, pw = 'correct-horse-battery') { const r = await this.post('/api/auth/register', { username: name, password: pw }); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); this.token = r.data.token; this.user = r.data.user; return this; }
  social(): Promise<{ ws: WebSocket; msgs: any[]; wait: (pred: (m: any) => boolean, ms?: number) => Promise<any> }> {
    const ws = new WebSocket(this.base.replace('http', 'ws') + '/ws/social?token=' + this.token); const msgs: any[] = []; const waiters: [(m: any) => boolean, (m: any) => void][] = [];
    ws.onmessage = (e) => { const m = JSON.parse(e.data as string); msgs.push(m); for (const w of [...waiters]) if (w[0](m)) { waiters.splice(waiters.indexOf(w), 1); w[1](m); } };
    const wait = (pred: (m: any) => boolean, ms = 5000) => new Promise<any>((res, rej) => { const hit = msgs.find(pred); if (hit) return res(hit); waiters.push([pred, res]); setTimeout(() => rej(new Error('timeout waiting for social msg')), ms); });
    return new Promise((res, rej) => { ws.onopen = () => res({ ws, msgs, wait }); ws.onerror = () => rej(new Error('ws error')); });
  }
  /** `binary` opts in to binary delta snapshots (as the browser client does); `frames` then counts the binary frames. */
  game(ticket: string, o: { binary?: boolean } = {}): Promise<{ ws: WebSocket; msgs: any[]; frames: { n: number; bytes: number }; wait: (pred: (m: any) => boolean, ms?: number) => Promise<any> }> {
    const ws = new WebSocket(this.base.replace('http', 'ws') + '/ws/game?ticket=' + encodeURIComponent(ticket) + (o.binary ? '&snap=' + SNAP_CODEC_VERSION : '')); const msgs: any[] = []; const waiters: [(m: any) => boolean, (m: any) => void][] = [];
    ws.binaryType = 'arraybuffer'; const dec = new SnapshotDecoder(); const frames = { n: 0, bytes: 0 };
    ws.onmessage = (e) => {
      let m: any;
      if (typeof e.data === 'string') m = JSON.parse(e.data);
      else { const b = new Uint8Array(e.data as ArrayBuffer); frames.n++; frames.bytes += b.length; m = dec.decode(b); }
      if (m.t !== 'snap' || msgs.filter((x) => x.t === 'snap').length < 50) msgs.push(m); for (const w of [...waiters]) if (w[0](m)) { waiters.splice(waiters.indexOf(w), 1); w[1](m); } };
    const wait = (pred: (m: any) => boolean, ms = 8000) => new Promise<any>((res, rej) => { const hit = msgs.find(pred); if (hit) return res(hit); waiters.push([pred, res]); setTimeout(() => rej(new Error('timeout waiting for game msg')), ms); });
    return new Promise((res, rej) => { ws.onopen = () => res({ ws, msgs, frames, wait }); ws.onerror = () => rej(new Error('game ws error')); });
  }
}

/** Boots throwaway PostgreSQL + Redis instances when the binaries exist (CI / dev machines). */
export async function startInfra(): Promise<{ databaseUrl: string; redisUrl: string; stop: () => void } | null> {
  const pgBin = existsSync('/usr/lib/postgresql') ? execSync('ls -d /usr/lib/postgresql/*/bin | tail -1').toString().trim() : '';
  if (!pgBin || !existsSync(join(pgBin, 'initdb'))) return null;
  try { execSync('which redis-server'); } catch { return null; }
  const dir = mkdtempSync(join(tmpdir(), 'ospg-')); const pgPort = 55432 + Math.floor(Math.random() * 1000); const redisPort = 56379 + Math.floor(Math.random() * 1000);
  const asUser = process.getuid?.() === 0 ? 'su postgres -s /bin/sh -c ' : '';
  if (asUser) execSync(`chown postgres ${dir} && chmod 700 ${dir}`);
  const run = (cmd: string) => execSync(asUser ? `${asUser}"${cmd}"` : cmd, { stdio: 'pipe' });
  run(`${pgBin}/initdb -D ${dir}/data -U os -A trust`);
  run(`${pgBin}/pg_ctl -D ${dir}/data -o '-p ${pgPort} -k ${dir} -c listen_addresses=localhost' -l ${dir}/log -w start`);
  run(`${pgBin}/createdb -h localhost -p ${pgPort} -U os os`);
  const redis = spawn('redis-server', ['--port', String(redisPort), '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 400));
  return {
    databaseUrl: `postgres://os@localhost:${pgPort}/os`, redisUrl: `redis://localhost:${redisPort}`,
    stop: () => { try { run(`${pgBin}/pg_ctl -D ${dir}/data -m fast stop`); } catch { /* already stopped */ } redis.kill(); },
  };
}
