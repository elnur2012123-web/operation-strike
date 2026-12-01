/** REST client for the backend (auth, inventory, social, matchmaking). Works in offline/guest mode. */
export interface User { id: string; username: string; level: number; xp: number; createdAt: number }

class Api {
  online: boolean | null = null;
  token: string | null = null;
  base = '';
  async probe(): Promise<boolean> {
    try { const r = await fetch(this.base + '/api/health', { signal: AbortSignal.timeout(2500) }); this.online = r.ok; }
    catch { this.online = false; }
    return this.online!;
  }
  private async req(method: string, path: string, body?: any) {
    const r = await fetch(this.base + path, { method, headers: { 'content-type': 'application/json', ...(this.token ? { authorization: 'Bearer ' + this.token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    let data: any = null; try { data = await r.json(); } catch { /* empty */ }
    if (!r.ok) throw new Error(data?.error ?? `Request failed (${r.status})`);
    return data;
  }
  get(path: string) { return this.req('GET', path); }
  post(path: string, body: any) { return this.req('POST', path, body); }
  del(path: string) { return this.req('DELETE', path); }
  wsUrl(path: string) { const u = new URL(path, location.href); u.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'; if (this.token && !u.searchParams.has('ticket')) u.searchParams.set('token', this.token); return u.toString(); }
}
export const api = new Api();

class Session {
  user: User | null = null;
  guest = false;
  guestName = (() => { try { return localStorage.getItem('os.guestName') || 'Operator' + Math.floor(Math.random() * 9000 + 1000); } catch { return 'Operator'; } })();
  async restore() {
    try { const t = localStorage.getItem('os.token'); if (t) { api.token = t; await api.probe(); if (api.online) { this.user = (await api.get('/api/auth/me')).user; } } } catch { api.token = null; this.user = null; }
  }
  async login(username: string, password: string, register = false) {
    const r = await api.post(register ? '/api/auth/register' : '/api/auth/login', { username, password });
    api.token = r.token; this.user = r.user; try { localStorage.setItem('os.token', r.token); } catch { /* ignore */ }
  }
  async refresh() { if (api.token) this.user = (await api.get('/api/auth/me')).user; }
  logout() { api.post('/api/auth/logout', {}).catch(() => {}); api.token = null; this.user = null; try { localStorage.removeItem('os.token'); } catch { /* ignore */ } }
  playAsGuest(name: string) { this.guest = true; this.guestName = name || this.guestName; try { localStorage.setItem('os.guestName', this.guestName); } catch { /* ignore */ } }
}
export const session = new Session();
