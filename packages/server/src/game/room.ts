import type { WebSocket } from 'ws';
import { BOT_NAMES, Bot, ClientMsg, Cosmetics, MatchConfig, MatchSim, SnapshotEncoder, Team, TICK_DT, type Queue } from '@os/shared';
import { AntiCheat } from './anticheat';

export interface Conn {
  ws: WebSocket; accountId: string; name: string; playerId: number; msgCount: number; msgWindow: number; lastPing: number;
  /** Set when the client asked for binary delta snapshots; otherwise snapshots go out as JSON. */
  snapEnc?: SnapshotEncoder;
}
export interface RoomOpts {
  id: string; name: string; config: MatchConfig; passwordHash?: string; publicListing: boolean; ranked: boolean; queue: Queue | null; hostId?: string;
  /** Matchmade/party rooms: accounts pre-assigned to teams (they are seated before connecting). */
  roster?: { accountId: string; name: string; team: Team; cosmetics: Cosmetics }[];
}

/**
 * One authoritative match: runs MatchSim at 64 Hz, streams per-client snapshots at 32 Hz,
 * handles joins, reconnection (AI pilots disconnected players), chat, purchases and results.
 */
export class GameRoom {
  sim: MatchSim; conns = new Set<Conn>(); seats = new Map<string, number>(); // accountId -> playerId
  createdAt = Date.now(); startedAt = 0; ended = false; closed = false; private timer: NodeJS.Timeout | null = null;
  private acc = 0; private last = performance.now(); private ac = new AntiCheat(); private emptySince = 0;
  onEnd?: (room: GameRoom, result: any) => Promise<Map<string, any>>;
  onClose?: (room: GameRoom) => void;
  tickMs = 0;

  constructor(public opts: RoomOpts) {
    this.sim = new MatchSim(opts.config);
    this.sim.botFactory = (s, p) => new Bot(s, p);
    for (const r of opts.roster ?? []) {
      const p = this.sim.addPlayer(r.name, { team: r.team, accountId: r.accountId, cosmetics: r.cosmetics });
      this.seats.set(r.accountId, p.id); this.sim.setConnected(p.id, false); // AI holds the seat until the player connects
    }
    const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
    if (opts.config.mode === 'deathmatch') { const n = opts.config.teamSize * 2 - this.sim.players.size; for (let i = 0; i < Math.min(n, 6); i++) this.sim.addPlayer(names[i], { team: i % 2 ? Team.CT : Team.T, bot: true }); }
    else this.sim.fillBots(names);
    this.sim.onMatchEnd = () => this.finish();
    this.sim.start(); this.startedAt = Date.now();
    this.timer = setInterval(() => this.loop(), 4);
  }
  get id() { return this.opts.id; }
  get humans() { return [...this.sim.players.values()].filter((p) => !p.isBot); }
  summary() {
    const c = this.opts.config;
    return { id: this.id, name: this.opts.name, mode: c.mode, map: c.mapId, players: this.humans.filter((p) => p.connected).length, bots: [...this.sim.players.values()].filter((p) => p.isBot).length, max: c.teamSize * 2, password: !!this.opts.passwordHash, ranked: this.opts.ranked, round: this.sim.roundNum, score: [this.sim.score[Team.T], this.sim.score[Team.CT]], phase: this.sim.phase };
  }

  /** Attaches a socket for an authenticated account. Reuses the seat on reconnection. */
  attach(ws: WebSocket, accountId: string, name: string, team: Team | undefined, cosmetics: Cosmetics, opts: { binarySnaps?: boolean } = {}) {
    let pid = this.seats.get(accountId);
    for (const c of this.conns) if (c.accountId === accountId) { c.ws.close(4000, 'Connected from another session'); this.conns.delete(c); }
    if (pid === undefined || !this.sim.players.has(pid)) {
      if (this.opts.ranked) { ws.close(4003, 'Not part of this match'); return; }
      const humans = this.humans.length; if (humans >= this.opts.config.teamSize * 2) { ws.close(4004, 'Server full'); return; }
      const t = this.opts.config.mode === 'deathmatch' ? undefined : (team === Team.T || team === Team.CT ? team : this.sim.autoTeam());
      // replace a bot on the chosen team to keep teams even
      if (t !== undefined) { const bot = [...this.sim.players.values()].find((p) => p.isBot && p.team === t); if (bot) this.sim.removePlayer(bot.id); }
      const p = this.sim.addPlayer(name, { team: t, accountId, cosmetics });
      pid = p.id; this.seats.set(accountId, pid);
    } else { this.sim.players.get(pid)!.cosmetics = cosmetics; }
    this.sim.setConnected(pid, true);
    const conn: Conn = { ws, accountId, name, playerId: pid, msgCount: 0, msgWindow: Date.now(), lastPing: Date.now(), snapEnc: opts.binarySnaps ? new SnapshotEncoder() : undefined };
    this.conns.add(conn);
    this.send(conn, { t: 'welcome', you: pid, config: this.sim.cfg, roster: this.sim.roster(), tickRate: 64, serverTick: this.sim.tick, matchId: this.id });
    this.broadcast({ t: 'roster', roster: this.sim.roster() });
    ws.on('message', (raw) => this.onMessage(conn, raw.toString()));
    ws.on('close', () => this.detach(conn));
    ws.on('error', () => this.detach(conn));
  }
  private detach(c: Conn) {
    if (!this.conns.delete(c)) return;
    if (![...this.conns].some((o) => o.playerId === c.playerId)) {
      const p = this.sim.players.get(c.playerId);
      if (p) {
        // ranked/matchmade: keep the seat (AI pilots it, player may reconnect). Casual servers free the seat.
        if (this.opts.ranked || this.opts.roster?.some((r) => r.accountId === c.accountId)) this.sim.setConnected(c.playerId, false);
        else { this.sim.removePlayer(c.playerId); this.seats.delete(c.accountId); if (this.sim.isRoundMode && !this.ended) this.sim.fillBots(BOT_NAMES); }
      }
      this.broadcast({ t: 'roster', roster: this.sim.roster() });
    }
  }

  private onMessage(c: Conn, raw: string) {
    const now = Date.now();
    if (now - c.msgWindow > 1000) { c.msgWindow = now; c.msgCount = 0; }
    if (++c.msgCount > 150 || raw.length > 16384) { c.ws.close(4008, 'Rate limit exceeded'); return; }
    let m: ClientMsg; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    const sim = this.sim;
    switch (m.t) {
      case 'cmds': if (Array.isArray(m.cmds) && m.cmds.length <= 16) { for (const cmd of m.cmds) this.ac.onCmd(c.playerId, cmd, sim.tick); sim.queueCmds(c.playerId, m.cmds); } break;
      case 'buy': if (typeof m.item === 'string') { const err = sim.buy(c.playerId, m.item); if (err) sim.emit({ e: 'msg', text: err, to: c.playerId }); } break;
      case 'drop': sim.dropActive(c.playerId); break;
      case 'team': if (!this.opts.ranked && (m.team === Team.T || m.team === Team.CT)) { sim.changeTeam(c.playerId, m.team); this.broadcast({ t: 'roster', roster: sim.roster() }); } break;
      case 'chat': if (typeof m.msg === 'string' && m.msg.trim()) sim.emit({ e: 'chat', p: c.playerId, msg: m.msg.slice(0, 200), team: !!m.team }); break;
      case 'radio': if (typeof m.msg === 'string') sim.emit({ e: 'radio', p: c.playerId, msg: m.msg.slice(0, 60) }); break;
      case 'ping': if (typeof m.ts === 'number') { this.send(c, { t: 'pong', ts: m.ts, serverTime: sim.time }); const p = sim.players.get(c.playerId); if (p) p.ping = Math.round((Date.now() - c.lastPing) / 10) || p.ping; c.lastPing = Date.now(); } break;
    }
  }

  private loop() {
    const now = performance.now(); this.acc += (now - this.last) / 1000; this.last = now;
    if (this.acc > 0.25) this.acc = 0.25; // never spiral after a stall
    while (this.acc >= TICK_DT) {
      const t0 = performance.now();
      const prevKills = this.sim.events.length;
      this.sim.step(); this.acc -= TICK_DT;
      for (let i = prevKills; i < this.sim.events.length; i++) { const e = this.sim.events[i]; if (e.e === 'kill' && e.k !== e.v) this.ac.onKill(e.k, e.hs, this.sim.tick); }
      this.tickMs = this.tickMs * 0.98 + (performance.now() - t0) * 0.02;
      if (this.sim.tick % 2 === 0) this.flush();
    }
    if (!this.conns.size && !this.opts.ranked) { if (!this.emptySince) this.emptySince = Date.now(); else if (Date.now() - this.emptySince > 120000) this.close(); }
    else this.emptySince = 0;
  }
  private flush() {
    const events = this.sim.takeEvents();
    const roster = events.some((e) => e.e === 'kill' || e.e === 'round_start' || e.e === 'halftime' || e.e === 'round_end');
    for (const c of this.conns) {
      if (c.ws.readyState !== 1) continue;
      const snap = this.sim.snapshot(c.playerId, events);
      // binary frames are deltas against the previous frame on this socket (WebSocket keeps them in order)
      if (c.snapEnc) c.ws.send(c.snapEnc.encode(snap)); else c.ws.send(JSON.stringify(snap));
    }
    if (roster) this.broadcast({ t: 'roster', roster: this.sim.roster() });
  }
  private send(c: Conn, m: any) { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(m)); }
  broadcast(m: any) { const s = JSON.stringify(m); for (const c of this.conns) if (c.ws.readyState === 1) c.ws.send(s); }

  private async finish() {
    if (this.ended) return; this.ended = true;
    const result = this.sim.result();
    for (const p of result.players) (p as any).acFlags = this.ac.flags(p.id, p.ac.cmdOverflow);
    let rewards = new Map<string, any>();
    try { if (this.onEnd) rewards = await this.onEnd(this, result); } catch (e) { console.error('[room] result processing failed', e); }
    for (const c of this.conns) this.send(c, { t: 'result', result: { ...result, matchId: this.id, rewards: rewards.get(c.accountId) ?? null, players: result.players.map((p) => ({ ...p, ac: undefined, acFlags: undefined })) } });
    setTimeout(() => this.close(), 30000);
  }
  /** Test/ops hook: advance the simulation faster than real time (used by integration tests). */
  fastForward(seconds: number) { const n = Math.round(seconds / TICK_DT); for (let i = 0; i < n && !this.sim.matchOver; i++) { this.sim.step(); if (this.sim.tick % 2 === 0) this.flush(); } }
  close() {
    if (this.closed) return; this.closed = true;
    if (this.timer) clearInterval(this.timer);
    for (const c of this.conns) c.ws.close(1000, 'Match closed');
    this.conns.clear(); this.onClose?.(this);
  }
}
