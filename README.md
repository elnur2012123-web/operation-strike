# OPERATION STRIKE

A round-based tactical multiplayer FPS: bomb defusal, economy, five original maps, 31 weapons plus knife,
full utility, five bot difficulty levels, an authoritative dedicated server, skill-based matchmaking, friends
and parties, voice chat, progression, and an extensive purely-cosmetic inventory (skins, knives, charms,
stickers, cases — every key earned for free).

**▶ Play in your browser:** https://elnur2012123-web.github.io/operation-strike/ (offline mode: every mode
against bots, no install). Online features (accounts, ranked matchmaking, friends, inventory) need the server
from the "Full online stack" section below.

> Engine note: the brief preferred Unreal Engine 5, which was not available in the build environment.
> The game is a real-time 3D FPS built on Three.js/WebGL2 with a Node.js authoritative server.
> See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the reasoning and the porting path.

## Quick start (offline, no database needed)

```bash
npm install
```

```bash
npm run dev:client
```

Open http://localhost:5173, choose **Play Offline**, then **PLAY → Start**. Offline matches run the
authoritative simulation in a Web Worker with bots. All modes work offline.

## Full online stack

Development (in-memory database and cache, everything in one process):

```bash
npm run dev:server
```

```bash
npm run dev:client
```

The Vite dev server proxies `/api` and `/ws` to the backend on port 8080. Create an account in the client.

Production-style with PostgreSQL and Redis:

```bash
npm run build
```

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/strike REDIS_URL=redis://localhost:6379 SERVER_SECRET=$(openssl rand -hex 32) npm start
```

The server applies database migrations automatically and serves the built client from `packages/client/dist`
on the same port (default 8080).

### Docker (server + PostgreSQL + Redis)

```bash
SERVER_SECRET=$(openssl rand -hex 32) docker compose up --build
```

Then open http://localhost:8080. To host it publicly, deploy the same `Dockerfile` to any container host that
offers PostgreSQL and Redis (for example Render, Railway or Fly.io), and set `DATABASE_URL`, `REDIS_URL` and
`SERVER_SECRET`. The game uses WebSockets, so the host must allow them.

### Deployment of the browser build

Every push to `main` runs `.github/workflows/pages.yml`: typecheck → tests → build → deploy to GitHub Pages.

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 8080 | HTTP + WebSocket port |
| `DATABASE_URL` | unset → in-memory store | PostgreSQL connection string |
| `REDIS_URL` | unset → in-memory cache | Redis for rate limits, presence, parties, queues, pub/sub |
| `SERVER_SECRET` | random per boot | HMAC key for game tickets (must be shared by all nodes) |
| `MM_BOT_FILL_SEC` | 45 | Seconds before a queue is filled with bots (unranked); `0` disables |
| `CORS_ORIGIN` | `*` | Allowed browser origin for the API |
| `ADMIN_USERS` | empty | Comma-separated usernames allowed to read `/api/admin/reports` |

## Controls (rebindable in Settings)

| Action | Key | Action | Key |
|---|---|---|---|
| Move | W A S D | Fire / alt-fire (scope, burst, heavy stab, lob) | Mouse 1 / Mouse 2 |
| Jump / crouch / walk | Space / Ctrl / Shift | Reload / use & defuse / inspect | R / E / F |
| Weapons | 1 2 3 4 5, Q (last), wheel | Grenades directly | 6 7 8 9 0 |
| Buy menu | B | Drop weapon | G |
| Scoreboard | Tab | Chat / team chat | Y / U |
| Radio commands | Z | Push-to-talk | V |
| Practice panel | P | Pause / release mouse | Esc |

## Tests

```bash
npm test
```

Runs 39 Vitest tests: movement physics, weapon and armor math, lag compensation, economy, bomb plant and
defuse, anti-speed-hack, visibility culling, navigation connectivity for all five maps, full bot matches,
difficulty separation, cosmetic odds, and server integration flows. Server tests run once against the
in-memory backend and once against real PostgreSQL + Redis instances started by the test (skipped
automatically when those binaries are not installed).

Browser end-to-end tests (Chromium via Playwright; Vite dev server on 5173, backend on 8080 for the online one):

```bash
npm run test:e2e
```

```bash
npm run test:e2e:online
```

## Project documents

* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): engine decision, module map, networking, backend, anti-cheat scope, AI
* [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md): per-phase status and verification
* [KNOWN_ISSUES.md](KNOWN_ISSUES.md): known bugs and limitations
