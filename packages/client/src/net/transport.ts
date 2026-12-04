import { SNAP_CODEC_VERSION, SnapshotDecoder, type ClientMsg, type ServerMsg } from '@os/shared';

/** Abstracts the link to an authoritative simulation: a remote dedicated server or a local worker. */
export interface Transport {
  send(msg: ClientMsg): void;
  onMessage(cb: (m: ServerMsg) => void): void;
  onClose(cb: (reason: string) => void): void;
  close(): void;
  readonly kind: 'local' | 'remote';
  stats: { rtt: number; loss: number; jitter: number; inKbps: number; outKbps: number };
}

export interface LocalMatchOptions { config: any; playerName: string; team?: number; cosmetics?: any; botNames?: string[]; extraBots?: { team: number; difficulty: number }[] }

export class LocalTransport implements Transport {
  readonly kind = 'local';
  private worker: Worker;
  private cbs: ((m: ServerMsg) => void)[] = [];
  private closeCbs: ((r: string) => void)[] = [];
  stats = { rtt: 0, loss: 0, jitter: 0, inKbps: 0, outKbps: 0 };
  constructor(opts: LocalMatchOptions) {
    this.worker = new Worker(new URL('./localWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => { for (const cb of this.cbs) cb(e.data); };
    this.worker.onerror = (e) => { console.error('local server error', e); for (const cb of this.closeCbs) cb('Local server crashed: ' + e.message); };
    this.worker.postMessage({ t: 'init', opts });
  }
  send(msg: ClientMsg) { this.worker.postMessage(msg); }
  onMessage(cb: (m: ServerMsg) => void) { this.cbs.push(cb); }
  onClose(cb: (r: string) => void) { this.closeCbs.push(cb); }
  close() { this.worker.terminate(); }
}

export class WsTransport implements Transport {
  readonly kind = 'remote';
  private ws: WebSocket;
  private cbs: ((m: ServerMsg) => void)[] = [];
  private closeCbs: ((r: string) => void)[] = [];
  private queue: string[] = [];
  private bytesIn = 0; private bytesOut = 0; private lastStat = performance.now();
  private lastSnapTick = -1; private expected = 0; private received = 0;
  private snaps = new SnapshotDecoder();
  stats = { rtt: 0, loss: 0, jitter: 0, inKbps: 0, outKbps: 0 };
  constructor(url: string) {
    // opt in to binary delta snapshots; servers that predate them ignore the parameter and send JSON
    this.ws = new WebSocket(url + (url.includes('?') ? '&' : '?') + 'snap=' + SNAP_CODEC_VERSION);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onopen = () => { for (const q of this.queue) this.ws.send(q); this.queue = []; };
    this.ws.onmessage = (e) => {
      let m: ServerMsg;
      if (typeof e.data === 'string') { this.bytesIn += e.data.length; m = JSON.parse(e.data) as ServerMsg; }
      else { const bin = new Uint8Array(e.data as ArrayBuffer); this.bytesIn += bin.length; try { m = this.snaps.decode(bin); } catch (err) { console.warn('[net] dropped snapshot frame:', (err as Error).message); return; } }
      if (m.t === 'snap') { if (this.lastSnapTick >= 0) { this.expected += Math.max(1, Math.round((m.tick - this.lastSnapTick) / 2)); this.received++; } this.lastSnapTick = m.tick; }
      if (m.t === 'pong') { const rtt = performance.now() - m.ts; this.stats.jitter = this.stats.jitter * 0.8 + Math.abs(rtt - this.stats.rtt) * 0.2; this.stats.rtt = this.stats.rtt ? this.stats.rtt * 0.7 + rtt * 0.3 : rtt; }
      const now = performance.now();
      if (now - this.lastStat > 1000) {
        const s = (now - this.lastStat) / 1000; this.stats.inKbps = this.bytesIn * 8 / 1000 / s; this.stats.outKbps = this.bytesOut * 8 / 1000 / s;
        this.stats.loss = this.expected ? Math.max(0, 1 - this.received / this.expected) : 0;
        this.bytesIn = this.bytesOut = 0; this.expected = this.received = 0; this.lastStat = now;
      }
      for (const cb of this.cbs) cb(m);
    };
    this.ws.onclose = (e) => { for (const cb of this.closeCbs) cb(e.reason || 'Connection closed'); };
    setInterval(() => this.send({ t: 'ping', ts: performance.now() }), 1000);
  }
  send(msg: ClientMsg) {
    const s = JSON.stringify(msg); this.bytesOut += s.length;
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(s); else if (this.ws.readyState === WebSocket.CONNECTING) this.queue.push(s);
  }
  onMessage(cb: (m: ServerMsg) => void) { this.cbs.push(cb); }
  onClose(cb: (r: string) => void) { this.closeCbs.push(cb); }
  close() { this.ws.close(); }
}
