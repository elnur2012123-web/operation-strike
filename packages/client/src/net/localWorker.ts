import { MatchSim, Bot, BOT_NAMES, TICK_DT, Team, type ClientMsg } from '@os/shared';

/**
 * Offline "listen server": runs the exact same authoritative MatchSim the dedicated server runs,
 * inside a Web Worker, so bot matches and practice work without any backend.
 */
let sim: MatchSim | null = null;
let me = -1;
const post = (m: any) => (self as any).postMessage(m);

self.onmessage = (e: MessageEvent) => {
  const m = e.data as ClientMsg | { t: 'init'; opts: any };
  if (m.t === 'init') { start(m.opts); return; }
  if (!sim) return;
  switch (m.t) {
    case 'cmds': sim.queueCmds(me, m.cmds); break;
    case 'buy': { const err = sim.buy(me, m.item); if (err) sim.emit({ e: 'msg', text: err, to: me }); break; }
    case 'drop': sim.dropActive(me); break;
    case 'team': sim.changeTeam(me, m.team); post({ t: 'roster', roster: sim.roster() }); break;
    case 'chat': sim.emit({ e: 'chat', p: me, msg: String(m.msg).slice(0, 200), team: m.team }); break;
    case 'radio': sim.emit({ e: 'radio', p: me, msg: String(m.msg).slice(0, 80) }); break;
    case 'ping': post({ t: 'pong', ts: m.ts, serverTime: sim.time }); break;
    case 'practice': practice(m.action, m.arg); break;
  }
};

function practice(action: string, arg: any) {
  if (!sim || sim.cfg.mode !== 'practice') return;
  if (action === 'addBot') { const p = sim.addPlayer(BOT_NAMES[sim.players.size % BOT_NAMES.length], { team: arg?.team ?? Team.CT, bot: true, difficulty: arg?.difficulty }); sim.spawnPlayer(p); post({ t: 'roster', roster: sim.roster() }); }
  if (action === 'kickBots') { for (const p of [...sim.players.values()]) if (p.isBot) sim.removePlayer(p.id); post({ t: 'roster', roster: sim.roster() }); }
  if (action === 'botBehavior') sim.cfg.botBehavior = arg;
  if (action === 'infiniteAmmo') sim.cfg.infiniteAmmo = !!arg;
  if (action === 'impacts') sim.cfg.showImpacts = !!arg;
  if (action === 'clearUtility') { sim.smokes = []; sim.fires = []; sim.projectiles = []; }
}

function start(opts: any) {
  sim = new MatchSim(opts.config);
  sim.botFactory = (s, p) => new Bot(s, p);
  const human = sim.addPlayer(opts.playerName || 'Player', { team: opts.team ?? Team.CT, cosmetics: opts.cosmetics });
  me = human.id;
  if (opts.config.mode === 'practice') {
    for (const b of opts.extraBots ?? []) sim.addPlayer(BOT_NAMES[sim.players.size % BOT_NAMES.length], { team: b.team, bot: true, difficulty: b.difficulty });
  } else if (opts.config.mode === 'deathmatch') {
    for (let i = 0; i < opts.config.teamSize * 2 - 1; i++) sim.addPlayer(BOT_NAMES[i % BOT_NAMES.length], { team: i % 2 ? Team.CT : Team.T, bot: true });
  } else sim.fillBots(opts.botNames ?? BOT_NAMES.slice().sort(() => Math.random() - 0.5));
  sim.start();
  post({ t: 'welcome', you: me, config: sim.cfg, roster: sim.roster(), tickRate: 64, serverTick: sim.tick, matchId: 'local' });
  let acc = 0, last = performance.now(), n = 0;
  setInterval(() => {
    if (!sim) return;
    const now = performance.now(); acc += (now - last) / 1000; last = now;
    acc = Math.min(acc, 0.25);
    let stepped = false;
    while (acc >= TICK_DT) {
      sim.step(); acc -= TICK_DT; stepped = true; n++;
      if (n % 2 === 0) {
        const events = sim.takeEvents();
        post(sim.snapshot(me, events));
        if (events.some((e) => e.e === 'round_start' || e.e === 'halftime' || e.e === 'kill' || e.e === 'round_end')) post({ t: 'roster', roster: sim.roster() });
      }
    }
    if (stepped && sim.phase === 'ended' && !(sim as any).resultSent) { (sim as any).resultSent = true; post({ t: 'result', result: sim.result() }); }
  }, 4);
}
