import type { WebSocket } from 'ws';
import type { Social } from '../services/social';
import type { Cache } from '../cache';
import type { GameManager } from '../game/manager';

/**
 * Real-time social channel: presence, notifications (friend requests, invites, match found, party),
 * party chat, and WebRTC voice signaling (relayed only between party members or match teammates).
 */
export class SocialHub {
  private sockets = new Map<string, Set<WebSocket>>();
  constructor(private social: Social, private cache: Cache, private games: GameManager) {
    cache.subscribe('notify', ({ to, msg }) => this.deliver(to, msg));
  }
  online(accountId: string) { return (this.sockets.get(accountId)?.size ?? 0) > 0; }
  private deliver(to: string, msg: any) { const set = this.sockets.get(to); if (!set) return; const s = JSON.stringify(msg); for (const ws of set) if (ws.readyState === 1) ws.send(s); }
  attach(ws: WebSocket, accountId: string, username: string) {
    let set = this.sockets.get(accountId); if (!set) this.sockets.set(accountId, (set = new Set()));
    set.add(ws);
    this.social.setPresence(accountId, { status: 'online' });
    let count = 0, win = Date.now();
    const keepAlive = setInterval(() => this.cache.set(`presence:${accountId}`, JSON.stringify({ status: this.games.roomOf(accountId) ? 'in_match' : 'online', at: Date.now() }), 90), 30000);
    ws.on('message', async (raw) => {
      if (Date.now() - win > 1000) { win = Date.now(); count = 0; } if (++count > 30) return;
      let m: any; try { m = JSON.parse(raw.toString()); } catch { return; }
      try {
        if (m.t === 'party_chat') await this.social.partyChat(accountId, m.msg);
        else if (m.t === 'rtc' && typeof m.to === 'string' && m.data && JSON.stringify(m.data).length < 20000) {
          if (await this.voicePeers(accountId, m.to)) this.cache.publish('notify', { to: m.to, msg: { t: 'rtc', from: accountId, fromName: username, data: m.data } });
        } else if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong' }));
      } catch (e: any) { ws.send(JSON.stringify({ t: 'error', msg: e.message })); }
    });
    ws.on('close', () => { clearInterval(keepAlive); set!.delete(ws); if (!set!.size) { this.sockets.delete(accountId); this.social.setPresence(accountId, { status: 'offline' }); } });
  }
  /** Voice is only allowed between party members or players on the same team in the same match. */
  private async voicePeers(a: string, b: string) {
    const pa = await this.social.partyOf(a); if (pa?.members.includes(b)) return true;
    const room = this.games.roomOf(a) ?? [...this.games.rooms.values()].find((r) => r.seats.has(a));
    if (!room || !room.seats.has(b)) return false;
    const ta = room.sim.players.get(room.seats.get(a)!)?.team, tb = room.sim.players.get(room.seats.get(b)!)?.team;
    return ta === tb;
  }
}
