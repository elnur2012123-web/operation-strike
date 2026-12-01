import { api } from './api';

type Handler = (m: any) => void;
/** Persistent social WebSocket (presence, notifications, party chat, voice signaling) with auto-reconnect. */
export class SocialClient {
  ws: WebSocket | null = null; private handlers = new Map<string, Set<Handler>>(); private closed = false; private retry = 1000;
  connect() {
    if (!api.token || this.closed) return;
    this.ws = new WebSocket(api.wsUrl('/ws/social'));
    this.ws.onopen = () => { this.retry = 1000; this.emit({ t: '_open' }); };
    this.ws.onmessage = (e) => { try { this.emit(JSON.parse(e.data)); } catch { /* ignore malformed */ } };
    this.ws.onclose = () => { this.emit({ t: '_closed' }); if (!this.closed) setTimeout(() => this.connect(), (this.retry = Math.min(this.retry * 2, 15000))); };
  }
  on(t: string, fn: Handler) { let s = this.handlers.get(t); if (!s) this.handlers.set(t, (s = new Set())); s.add(fn); return () => s!.delete(fn); }
  private emit(m: any) { for (const fn of this.handlers.get(m.t) ?? []) fn(m); for (const fn of this.handlers.get('*') ?? []) fn(m); }
  send(m: any) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  close() { this.closed = true; this.ws?.close(); }
}
export const socialClient = new SocialClient();
