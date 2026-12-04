import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Team, modePreset, MAP_IDS, BotDifficulty, CATALOG, SNAP_CODEC_VERSION } from '@os/shared';
import { Router, HttpError, str } from './http';
import { MemoryStore } from './store/memory';
import { PostgresStore } from './store/postgres';
import type { Store } from './store/types';
import { MemoryCache, RedisCache, Cache } from './cache';
import { Tickets } from './auth';
import { Accounts, publicUser } from './services/accounts';
import { Inventory } from './services/inventory';
import { Progression } from './services/progression';
import { Social } from './services/social';
import { Matchmaker } from './services/matchmaking';
import { GameManager } from './game/manager';
import { SocialHub } from './ws/social';

export interface ServerOptions { port?: number; databaseUrl?: string; redisUrl?: string; secret?: string; botFillSec?: number; staticDir?: string; corsOrigin?: string; quiet?: boolean; registerRateLimit?: number }

/** Boots the full backend: REST API, social WebSocket hub, dedicated game rooms and matchmaker. */
export async function startServer(o: ServerOptions = {}) {
  const log = (...a: any[]) => { if (!o.quiet) console.log('[os]', ...a); };
  const store: Store = o.databaseUrl ? new PostgresStore(o.databaseUrl) : new MemoryStore();
  await store.init();
  const cache: Cache = o.redisUrl ? new RedisCache(o.redisUrl) : new MemoryCache();
  const secret = o.secret ?? randomBytes(32).toString('hex');
  if (!o.secret) log('WARNING: no SERVER_SECRET set — using an ephemeral secret (tickets invalid across restarts/instances)');
  const nodeId = randomUUID().slice(0, 8);
  const tickets = new Tickets(secret);
  const inventory = new Inventory(store);
  const accounts = new Accounts(store, inventory);
  const progression = new Progression(store, accounts, inventory, cache);
  const social = new Social(store, cache);
  const games = new GameManager(cache, nodeId, async (room, result) => {
    const rewards = await progression.recordMatch(result, { matchId: room.id, queue: room.opts.queue, ranked: room.opts.ranked, startedAt: room.startedAt, server: nodeId });
    for (const p of result.players) if ((p as any).acFlags?.length && p.accountId) await progression.logMatch(room.id, 'anticheat_flag', { accountId: p.accountId, flags: (p as any).acFlags });
    for (const p of result.players) if (p.accountId) social.setPresence(p.accountId, { status: 'online' });
    return rewards;
  });
  const mm = new Matchmaker(store, cache, social, progression, inventory, games, tickets, nodeId, { botFillSec: o.botFillSec ?? 45 });

  const api = new Router(cache, (t) => accounts.authenticate(t), { corsOrigin: o.corsOrigin ?? '*', staticDir: o.staticDir });
  const me = (c: any) => c.account!.id as string;
  // ---- health & catalog
  api.get('/api/health', async () => ({ ok: true, node: nodeId, store: store.kind, cache: cache.kind, games: games.stats() }), { auth: false });
  api.get('/api/catalog/version', async () => ({ items: Object.keys(CATALOG).length }), { auth: false });
  // ---- auth
  api.post('/api/auth/register', async (c) => accounts.register(c.body.username, c.body.password), { auth: false, rate: [o.registerRateLimit ?? 5, 60] });
  api.post('/api/auth/login', async (c) => accounts.login(c.body.username, c.body.password), { auth: false, rate: [10, 60] });
  api.post('/api/auth/logout', async (c) => { if (c.token) await accounts.logout(c.token); return { ok: true }; });
  api.get('/api/auth/me', async (c) => ({ user: publicUser(c.account!) }));
  // ---- inventory
  api.get('/api/inventory', async (c) => inventory.list(me(c)));
  api.post('/api/inventory/open', async (c) => inventory.open(me(c), c.body.itemId), { rate: [30, 60] });
  api.post('/api/inventory/equip', async (c) => inventory.equip(me(c), c.body.team, c.body.slot, c.body.itemId ?? null));
  api.post('/api/inventory/favorite', async (c) => inventory.favorite(me(c), c.body.itemId, !!c.body.on));
  api.post('/api/inventory/sticker', async (c) => inventory.applySticker(me(c), c.body.weaponId, c.body.stickerId, c.body.slot));
  api.post('/api/inventory/scrape', async (c) => inventory.scrapeSticker(me(c), c.body.weaponId, c.body.slot));
  api.post('/api/inventory/charm', async (c) => inventory.attachCharm(me(c), c.body.weaponId, c.body.charmId ?? null));
  api.post('/api/inventory/nametag', async (c) => inventory.nameTag(me(c), c.body.itemId, c.body.name ?? null));
  api.get('/api/inventory/cosmetics', async (c) => ({ cosmetics: await inventory.cosmeticsFor(me(c), c.query.get('team') === 'T' ? 'T' : 'CT') }));
  // ---- progression
  api.get('/api/progression/challenges', async (c) => ({ challenges: await progression.challenges(me(c)) }));
  api.get('/api/progression/season', async (c) => progression.season(me(c)));
  api.post('/api/progression/season/claim', async (c) => progression.claimSeason(me(c), c.body.milestone));
  api.get('/api/leaderboards/:kind', async (c) => ({ rows: await progression.leaderboard(c.params.kind) }), { auth: false });
  api.get('/api/profile/:id', async (c) => progression.profile(c.params.id === 'me' ? (c.account?.id ?? '') : c.params.id), { auth: false });
  api.get('/api/matches/:id', async (c) => { const m = await store.getMatch(c.params.id); if (!m) throw new HttpError(404, 'Match not found'); return m; }, { auth: false });
  api.get('/api/players/search', async (c) => ({ players: (await store.searchAccounts(str(c.query.get('q'), 'query', 16).toLowerCase(), 10)).map(publicUser) }));
  // ---- social
  api.get('/api/friends', async (c) => social.friends(me(c)));
  api.post('/api/friends/request', async (c) => social.request(me(c), c.body.username), { rate: [20, 60] });
  api.post('/api/friends/accept', async (c) => social.accept(me(c), c.body.id));
  api.post('/api/friends/remove', async (c) => social.remove(me(c), c.body.id));
  api.post('/api/block', async (c) => social.block(me(c), c.body.id, c.body.on !== false));
  api.post('/api/report', async (c) => social.report(me(c), c.body), { rate: [10, 60] });
  // ---- parties
  api.get('/api/party', async (c) => ({ party: await social.partyView(await social.partyOf(me(c))) }));
  api.post('/api/party/create', async (c) => ({ party: await social.createParty(me(c)) }));
  api.post('/api/party/invite', async (c) => social.invite(me(c), c.body.id));
  api.post('/api/party/join', async (c) => ({ party: await social.join(me(c), c.body.code) }), { rate: [20, 60] });
  api.post('/api/party/leave', async (c) => social.leave(me(c)));
  api.post('/api/party/kick', async (c) => social.kick(me(c), c.body.id));
  api.post('/api/party/settings', async (c) => ({ party: await social.updateSettings(me(c), c.body) }));
  api.post('/api/party/chat', async (c) => social.partyChat(me(c), c.body.msg));
  api.post('/api/party/start', async (c) => {
    const p = await social.partyOf(me(c)); if (!p || p.leader !== me(c)) throw new HttpError(403, 'Only the party leader can start');
    const s = p.settings; const map = s.maps[Math.floor(Math.random() * s.maps.length)] ?? 'sunscar';
    const config = modePreset(s.mode as any, MAP_IDS().includes(map) ? map : 'sunscar', { botDifficulty: s.difficulty as BotDifficulty });
    const accs = await store.getAccounts(p.members); const team = s.team === 'T' ? Team.T : Team.CT;
    const roster = await Promise.all(p.members.map(async (m, i) => ({ accountId: m, name: accs.find((a) => a.id === m)!.username, team: config.mode === 'deathmatch' ? (i % 2 ? Team.CT : Team.T) : team, cosmetics: await inventory.cosmeticsFor(m, s.team) })));
    const room = games.create({ name: `${accs.find((a) => a.id === p.leader)!.username}'s party`, config, publicListing: false, ranked: false, queue: null, roster });
    for (const m of p.members) social.notify(m, { t: 'match_found', roomId: room.id, ticket: tickets.sign({ roomId: room.id, accountId: m }, 300), map: config.mapId, queue: 'party', ranked: false });
    return { roomId: room.id };
  });
  // ---- matchmaking
  api.post('/api/matchmaking/queue', async (c) => mm.enqueue(me(c), c.body.queue, c.body.maps), { rate: [20, 60] });
  api.post('/api/matchmaking/leave', async (c) => mm.leave(me(c)));
  api.get('/api/matchmaking/status', async (c) => mm.status(me(c)));
  // ---- server browser / custom rooms
  api.get('/api/servers', async () => ({ servers: await games.list() }), { auth: false });
  api.post('/api/servers', async (c) => {
    if ([...games.rooms.values()].filter((r) => r.opts.hostId === me(c) && !r.ended).length >= 2) throw new HttpError(429, 'You already host 2 servers');
    const config = games.sanitizeConfig(c.body.config);
    const pw = typeof c.body.password === 'string' && c.body.password.length ? c.body.password.slice(0, 64) : undefined;
    const name = typeof c.body.name === 'string' ? c.body.name.replace(/[^\w '\-!.]/g, '').slice(0, 40) || 'Custom server' : 'Custom server';
    const room = games.create({ name, config, publicListing: true, ranked: false, queue: null, hostId: me(c), password: pw });
    return { serverId: room.id };
  }, { rate: [10, 60] });
  api.post('/api/servers/:id/ticket', async (c) => {
    const room = games.rooms.get(c.params.id); if (!room || room.ended) throw new HttpError(404, 'Server not found');
    if (!room.seats.has(me(c)) && !games.checkPassword(room, c.body.password)) throw new HttpError(403, 'Wrong password');
    const team = c.body.team === Team.T || c.body.team === Team.CT ? c.body.team : undefined;
    return { ticket: tickets.sign({ roomId: room.id, accountId: me(c), team }, 120) };
  });
  // ---- moderation (accounts listed in ADMIN_USERS)
  const admins = new Set((process.env.ADMIN_USERS ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
  api.get('/api/admin/reports', async (c) => { if (!admins.has(c.account!.usernameLower)) throw new HttpError(403, 'Forbidden'); return { reports: await store.listReports(200) }; });

  const server = createServer((req, res) => { api.handle(req, res); });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });
  const hub = new SocialHub(social, cache, games);
  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    try {
      if (url.pathname === '/ws/game') {
        const t = tickets.verify<{ roomId: string; accountId: string; team?: Team }>(url.searchParams.get('ticket') ?? '');
        const room = t && games.rooms.get(t.roomId); const acc = t && await store.getAccount(t.accountId);
        if (!t || !room || room.ended || !acc || acc.banned) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
        const team = room.opts.config.mode === 'deathmatch' ? undefined : t.team;
        const cos = await inventory.cosmeticsFor(acc.id, (room.seats.has(acc.id) ? room.sim.players.get(room.seats.get(acc.id)!)?.team : team) === Team.T ? 'T' : 'CT');
        // clients that understand the binary snapshot codec ask for it; anyone else keeps getting JSON
        const binarySnaps = url.searchParams.get('snap') === String(SNAP_CODEC_VERSION);
        wss.handleUpgrade(req, socket, head, (ws) => { room.attach(ws, acc.id, acc.username, team, cos, { binarySnaps }); social.setPresence(acc.id, { status: 'in_match', detail: room.opts.config.mapId }); });
      } else if (url.pathname === '/ws/social') {
        const acc = await accounts.authenticate(url.searchParams.get('token') ?? '');
        if (!acc) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
        wss.handleUpgrade(req, socket, head, (ws) => hub.attach(ws, acc.id, acc.username));
      } else socket.destroy();
    } catch (e) { console.error('[ws]', e); socket.destroy(); }
  });
  await new Promise<void>((r) => server.listen(o.port ?? 8080, r));
  const port = (server.address() as any).port;
  log(`listening on :${port} (store=${store.kind}, cache=${cache.kind}, node=${nodeId}${o.staticDir ? ', serving client' : ''})`);
  return {
    port, store, cache, games, mm, social,
    async close() { for (const r of games.rooms.values()) r.close(); wss.close(); await new Promise((r) => server.close(r)); await cache.close(); await store.close(); },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dist = fileURLToPath(new URL('../../client/dist', import.meta.url));
  startServer({
    port: +(process.env.PORT ?? 8080), databaseUrl: process.env.DATABASE_URL, redisUrl: process.env.REDIS_URL, secret: process.env.SERVER_SECRET,
    botFillSec: process.env.MM_BOT_FILL_SEC !== undefined ? +process.env.MM_BOT_FILL_SEC : 45, staticDir: existsSync(dist) ? dist : undefined, corsOrigin: process.env.CORS_ORIGIN ?? '*',
  }).then((s) => {
    const stop = async () => { console.log('[os] shutting down'); await s.close(); process.exit(0); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  }).catch((e) => { console.error(e); process.exit(1); });
}
