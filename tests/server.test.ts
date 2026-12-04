import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../packages/server/src/index';
import { Client, startInfra } from './helpers';
import { Team } from '../packages/shared/src/index';
import { Matchmaker } from '../packages/server/src/services/matchmaking';

const backends = [{ name: 'memory', infra: false }, { name: 'postgres+redis', infra: true }];

for (const b of backends) {
  describe(`backend (${b.name})`, () => {
    let srv: Awaited<ReturnType<typeof startServer>>; let base = ''; let infra: Awaited<ReturnType<typeof startInfra>> = null; let skip = false;
    beforeAll(async () => {
      if (b.infra) { infra = await startInfra(); if (!infra) { skip = true; return; } }
      srv = await startServer({ port: 0, databaseUrl: infra?.databaseUrl, redisUrl: infra?.redisUrl, secret: 'test-secret', botFillSec: 2, quiet: true, registerRateLimit: 1000 });
      base = `http://localhost:${srv.port}`;
    }, 60000);
    afterAll(async () => { await srv?.close(); infra?.stop(); });
    const u = () => Math.random().toString(36).slice(2, 10);

    it('registers, authenticates and rejects bad credentials', async () => {
      if (skip) return;
      const c = new Client(base);
      expect((await c.post('/api/auth/register', { username: 'ab', password: 'x' })).status).toBe(400);
      await c.register('op_' + u());
      expect((await c.get('/api/auth/me')).data.user.username).toBe(c.user.username);
      expect((await c.post('/api/auth/register', { username: c.user.username, password: 'another-password' })).status).toBe(409);
      const bad = new Client(base); expect((await bad.post('/api/auth/login', { username: c.user.username, password: 'wrong-password' })).status).toBe(401);
      const ok = new Client(base); const r = await ok.post('/api/auth/login', { username: c.user.username, password: 'correct-horse-battery' }); expect(r.status).toBe(200);
      expect((await new Client(base).get('/api/inventory')).status).toBe(401);
    });

    it('opens a case with an earned key, persists inventory and equips cosmetics', async () => {
      if (skip) return;
      const c = await new Client(base).register('inv_' + u());
      const inv = (await c.get('/api/inventory')).data;
      const box = inv.items.find((i: any) => i.defId === 'case_genesis'); expect(box).toBeTruthy(); expect(inv.items.some((i: any) => i.defId === 'key')).toBe(true);
      const opened = await c.post('/api/inventory/open', { itemId: box.id }); expect(opened.status).toBe(200);
      const got = opened.data.item;
      const inv2 = (await c.get('/api/inventory')).data;
      expect(inv2.items.some((i: any) => i.id === got.id)).toBe(true);
      expect(inv2.items.some((i: any) => i.defId === 'key' || i.id === box.id)).toBe(false);
      // cannot open someone else's / consumed item again
      expect((await c.post('/api/inventory/open', { itemId: box.id })).status).toBe(404);
      const pack = inv2.items.find((i: any) => i.defId === 'pack_community');
      expect((await c.post('/api/inventory/open', { itemId: pack.id })).status).toBe(200);
      if (got.defId.startsWith('knife_') || /_(genesis)_/.test(got.defId)) {
        const def = await import('../packages/shared/src/cosmetics'); const d: any = def.CATALOG[got.defId];
        const slot = d.kind === 'knife' ? 'knife' : d.weapon;
        expect((await c.post('/api/inventory/equip', { team: 'both', slot, itemId: got.id })).status).toBe(200);
        const cos = (await c.get('/api/inventory/cosmetics?team=CT')).data.cosmetics;
        if (d.kind === 'knife') expect(cos.knife).toBe(d.style); else expect(cos.skins[d.weapon]).toContain(got.defId);
        expect((await c.post('/api/inventory/equip', { team: 'CT', slot: slot === 'knife' ? 'av47' : 'knife', itemId: got.id })).status).toBe(400);
      }
      const other = await new Client(base).register('thief_' + u());
      expect((await other.post('/api/inventory/favorite', { itemId: got.id, on: true })).status).toBe(404);
    });

    it('friends, parties, party chat and starting a party bot match', async () => {
      if (skip) return;
      const a = await new Client(base).register('pa_' + u()); const bb = await new Client(base).register('pb_' + u());
      const sa = await a.social(); const sb = await bb.social();
      expect((await a.post('/api/friends/request', { username: bb.user.username })).status).toBe(200);
      await sb.wait((m) => m.t === 'friend_request');
      expect((await bb.post('/api/friends/accept', { id: a.user.id })).status).toBe(200);
      await sa.wait((m) => m.t === 'friend_accepted');
      expect((await a.get('/api/friends')).data.friends[0].status).toBe('accepted');
      const party = (await a.post('/api/party/create')).data.party;
      await a.post('/api/party/invite', { id: bb.user.id });
      const inv = await sb.wait((m) => m.t === 'party_invite');
      expect((await bb.post('/api/party/join', { code: inv.code })).data.party.members.length).toBe(2);
      sb.ws.send(JSON.stringify({ t: 'party_chat', msg: 'gl hf' }));
      expect((await sa.wait((m) => m.t === 'party_chat')).msg).toBe('gl hf');
      expect((await bb.post('/api/party/start')).status).toBe(403);
      await a.post('/api/party/settings', { mode: 'casual', maps: ['bazaar'], difficulty: 2, team: 'T' });
      expect((await a.post('/api/party/start')).status).toBe(200);
      const mf = await sb.wait((m) => m.t === 'match_found');
      const g = await bb.game(mf.ticket);
      const w = await g.wait((m) => m.t === 'welcome');
      expect(w.config.mapId).toBe('bazaar'); expect(w.roster.find((r: any) => r.id === w.you).team).toBe(Team.T);
      await g.wait((m) => m.t === 'snap');
      g.ws.close(); sa.ws.close(); sb.ws.close(); void party;
    });

    it('skill-based matchmaking forms a balanced 3v3, supports reconnection, records ranked results', async () => {
      if (skip) return;
      const players = await Promise.all(Array.from({ length: 6 }, (_, i) => new Client(base).register(`mm${i}_` + u())));
      const socks = await Promise.all(players.map((p) => p.social()));
      for (const p of players) expect((await p.post('/api/matchmaking/queue', { queue: '3v3', maps: ['sunscar'] })).status).toBe(200);
      const found = await Promise.all(socks.map((s) => s.wait((m) => m.t === 'match_found', 8000)));
      expect(new Set(found.map((f) => f.roomId)).size).toBe(1); expect(found[0].ranked).toBe(true);
      const teams = found.map((f) => f.team); expect(teams.filter((t) => t === Team.T).length).toBe(3);
      // connect, disconnect and reconnect one player into the same seat
      const g1 = await players[0].game(found[0].ticket); const w1 = await g1.wait((m) => m.t === 'welcome'); g1.ws.close();
      await new Promise((r) => setTimeout(r, 200));
      const st = (await players[0].get('/api/matchmaking/status')).data; expect(st.status).toBe('in_match');
      const g2 = await players[0].game(st.ticket); const w2 = await g2.wait((m) => m.t === 'welcome'); expect(w2.you).toBe(w1.you);
      // fast-forward the authoritative match (AI pilots the idle seats) and verify persisted results
      const room = srv.games.rooms.get(found[0].roomId)!; room.sim.cfg.maxRounds = 2; room.sim.cfg.overtime = false;
      for (let i = 0; i < 40 && !room.sim.matchOver; i++) room.fastForward(30);
      expect(room.sim.matchOver).toBe(true);
      room.fastForward(10);
      const res = await g2.wait((m) => m.t === 'result', 10000);
      expect(res.result.rewards.xp).toBeGreaterThan(0); expect(res.result.rewards.rating.queue).toBe('3v3');
      const prof = (await players[0].get('/api/profile/' + players[0].user.id)).data;
      expect(prof.stats.matches).toBe(1); expect(prof.matches[0].ranked).toBe(true);
      expect((await players[1].get('/api/progression/challenges')).data.challenges.length).toBe(6);
      g2.ws.close(); socks.forEach((s) => s.ws.close());
    });

    it('server browser, password-protected custom rooms and leaderboards', async () => {
      if (skip) return;
      const host = await new Client(base).register('host_' + u()); const guest = await new Client(base).register('guest_' + u());
      const r = await host.post('/api/servers', { name: 'Test <script>', password: 'hunter22', config: { mode: 'custom', mapId: 'oldquarter', maxRounds: 999, botDifficulty: 5 } });
      expect(r.status).toBe(200);
      await new Promise((res) => setTimeout(res, 3500));
      const list = (await guest.get('/api/servers')).data.servers; const s = list.find((x: any) => x.id === r.data.serverId);
      expect(s.password).toBe(true); expect(s.name).not.toContain('<'); expect(s.map).toBe('oldquarter');
      expect((await guest.post(`/api/servers/${s.id}/ticket`, { password: 'nope' })).status).toBe(403);
      const t = await guest.post(`/api/servers/${s.id}/ticket`, { password: 'hunter22', team: Team.CT }); expect(t.status).toBe(200);
      const g = await guest.game(t.data.ticket); const w = await g.wait((m) => m.t === 'welcome'); expect(w.config.maxRounds).toBe(24); g.ws.close();
      // a client that opts in gets binary delta snapshots it can decode; JSON clients are unaffected
      const t2 = await host.post(`/api/servers/${s.id}/ticket`, { password: 'hunter22', team: Team.T }); expect(t2.status).toBe(200);
      const gb = await host.game(t2.data.ticket, { binary: true }); const wb = await gb.wait((m) => m.t === 'welcome');
      const snap = await gb.wait((m) => m.t === 'snap' && m.self && m.players.some((p: any) => p.id === wb.you));
      expect(gb.frames.n).toBeGreaterThan(0); expect(snap.round.phase).toBeTruthy();
      gb.ws.close();
      expect((await guest.get('/api/leaderboards/5v5')).status).toBe(200); expect((await guest.get('/api/leaderboards/level')).data.rows.length).toBeGreaterThan(0);
    });

    it('rate limits login attempts', async () => {
      if (skip) return;
      const c = new Client(base); let limited = false;
      for (let i = 0; i < 14; i++) { const r = await c.post('/api/auth/login', { username: 'nobody', password: 'whatever123' }); if (r.status === 429) limited = true; }
      expect(limited).toBe(true);
    });
  });
}

describe('team balancing', () => {
  it('keeps parties together and minimizes rating gap', () => {
    const e = (id: string, ratings: number[]) => ({ id, queue: '5v5' as const, members: ratings.map((_, i) => id + i), names: [], ratings, avg: 0, maps: [], at: 0 });
    const [a, b] = Matchmaker.balance([e('p', [1500, 1500]), e('s1', [900]), e('s2', [1000]), e('s3', [1100]), e('s4', [1200]), e('s5', [1300]), e('s6', [1400]), e('t', [800, 900])], 5);
    const avg = (t: any[]) => { const r = t.flatMap((x) => x.ratings); return r.reduce((x: number, y: number) => x + y, 0) / r.length; };
    expect(a.flatMap((x) => x.members).length).toBe(5); expect(b.flatMap((x) => x.members).length).toBe(5);
    expect(Math.abs(avg(a) - avg(b))).toBeLessThan(60);
  });
});
