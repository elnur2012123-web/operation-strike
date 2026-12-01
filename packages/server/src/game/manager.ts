import { randomUUID, createHash } from 'node:crypto';
import { MatchConfig, Queue, Team, modePreset, MAP_IDS, GameMode, BotDifficulty } from '@os/shared';
import { GameRoom, RoomOpts } from './room';
import type { Cache } from '../cache';

const hashPw = (pw: string) => createHash('sha256').update('room:' + pw).digest('hex');

/** Hosts game rooms on this node and publishes them to the shared server registry (server browser). */
export class GameManager {
  rooms = new Map<string, GameRoom>();
  constructor(private cache: Cache, public nodeId: string, private onEnd: RoomOpts extends any ? (room: GameRoom, result: any) => Promise<Map<string, any>> : never) {
    setInterval(() => this.publish(), 3000);
  }
  /** Validates a client-provided config against an allow-list (never trusts arbitrary values). */
  sanitizeConfig(raw: any): MatchConfig {
    const modes: GameMode[] = ['competitive', 'wingman', 'casual', 'deathmatch', 'custom'];
    const mode = modes.includes(raw?.mode) ? raw.mode : 'casual';
    const map = MAP_IDS().includes(raw?.mapId) ? raw.mapId : 'dustline';
    const over: Partial<MatchConfig> = {};
    if ([1, 2, 3, 4, 5].includes(raw?.botDifficulty)) over.botDifficulty = raw.botDifficulty as BotDifficulty;
    if (mode === 'custom') {
      if ([8, 12, 16, 24, 30].includes(raw?.maxRounds)) over.maxRounds = raw.maxRounds;
      if (typeof raw?.friendlyFire === 'boolean') over.friendlyFire = raw.friendlyFire;
      if ([2, 3, 4, 5].includes(raw?.teamSize)) over.teamSize = raw.teamSize;
    }
    return modePreset(mode, map, over);
  }
  create(o: Omit<RoomOpts, 'id' | 'passwordHash'> & { password?: string }): GameRoom {
    const room = new GameRoom({ ...o, id: randomUUID(), passwordHash: o.password ? hashPw(o.password) : undefined });
    room.onEnd = this.onEnd; room.onClose = (r) => { this.rooms.delete(r.id); this.cache.hdel('servers', r.id); };
    this.rooms.set(room.id, room); this.publish();
    return room;
  }
  checkPassword(room: GameRoom, pw: unknown) { return !room.opts.passwordHash || (typeof pw === 'string' && hashPw(pw) === room.opts.passwordHash); }
  private publish() { for (const r of this.rooms.values()) if (r.opts.publicListing && !r.ended) this.cache.hset('servers', r.id, JSON.stringify({ ...r.summary(), node: this.nodeId, at: Date.now() })); }
  async list() {
    const all = await this.cache.hgetall('servers');
    return Object.values(all).map((v) => JSON.parse(v)).filter((s) => Date.now() - s.at < 15000);
  }
  roomOf(accountId: string): GameRoom | null { for (const r of this.rooms.values()) if (!r.ended && r.seats.has(accountId) && (r.opts.ranked || r.opts.roster?.some((x) => x.accountId === accountId))) return r; return null; }
  stats() { return { rooms: this.rooms.size, players: [...this.rooms.values()].reduce((a, r) => a + r.conns.size, 0), avgTickMs: [...this.rooms.values()].reduce((a, r) => a + r.tickMs, 0) / Math.max(1, this.rooms.size) }; }
}
export { Team, type Queue };
