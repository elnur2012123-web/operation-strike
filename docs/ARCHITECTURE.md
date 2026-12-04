# OPERATION STRIKE — Technical Architecture

## 1. Engine decision

The brief preferred Unreal Engine 5. The development environment for this build had **no Unreal Engine, no
Epic account, no GPU** (software rendering only) and no Windows/macOS host, so UE5 could not be installed,
built or tested. Rather than silently downgrade, the game was built as a full 3D FPS on a stack that can be
compiled, run and automatically tested end-to-end here:

| Layer | Technology |
|---|---|
| Rendering | Three.js r170, WebGL2, PBR materials with procedural normal maps, PCF soft shadows, physical sky + image-based lighting, GTAO ambient occlusion, bloom, automatic exposure (eye adaptation), ACES tone mapping, color grading, SMAA/FXAA |
| Client | TypeScript, Vite, procedural assets (textures, models, animations, audio) |
| Simulation | Engine-agnostic TypeScript module shared by server, client prediction and offline play |
| Dedicated server | Node.js 22, `ws` WebSockets, authoritative 64-tick simulation |
| Backend | Node.js HTTP API in the same process (role-split capable) |
| Database | PostgreSQL 16 (in-memory store for dev/tests) |
| Cache / queues / pub-sub | Redis 7 (in-memory fallback for dev/tests) |
| Voice | WebRTC mesh, signaling over the social WebSocket |

Porting path to UE5: `packages/shared` (rules, weapons, economy, maps-as-data, bot AI) is engine-agnostic and
could run as the authoritative rules layer on a Node sidecar, or be transliterated to C++ `UGameplay` subsystems.
Map definitions are data and can be converted to UE brush/static-mesh layouts.

## 2. Repository layout

```
packages/
  shared/src/          # the game itself — no DOM/Node APIs
    math.ts            # vectors, deterministic RNG, ray/AABB, segment/sphere
    constants.ts       # tick rate, movement constants, economy, bomb, teams, input bitmask
    world.ts           # static AABB world + spatial hash, raycasts, penetration ray lists, elevators
    movement.ts        # CS-style ground/air movement, crouch, walk, jump, step-up, fall damage
    weapons.ts         # 31 guns + knife + charge, recoil patterns, spread model, grenades, buy menu
    cosmetics.ts       # rarities, wear, finishes, 279-item catalog, cases/packs + published odds
    ranking.ts         # Elo-style team rating, 18 rank tiers, seasons
    progression.ts     # XP/levels, level rewards, daily/weekly challenges, achievements, season track
    protocol.ts        # client <-> server messages, snapshot format
    net/snapcodec.ts   # binary delta encoding of snapshots (per-connection baseline)
    maps/              # MapBuilder DSL + five maps
    sim/match.ts       # MatchSim: rounds, economy, bomb, spawns, buy, lag-comp history, snapshots, culling
    sim/combat.ts      # firing, recoil, spread, hitscan + penetration, melee, damage/armor, grenades, fire, smoke
    sim/hitbox.ts      # head/chest/arms/stomach/legs hitboxes
    ai/nav.ts          # auto-generated multi-floor nav graph, A*, string pulling
    ai/strategy.ts     # offline tactical analysis (routes, entries, holds, plant spots) + TeamBrain
    ai/bt.ts, bot.ts   # behavior tree, perception, aim model, utility solver, economy
    ai/difficulty.ts   # five difficulty profiles
  server/src/
    index.ts           # composition root, REST routes, WS upgrade, graceful shutdown
    http.ts            # router, rate limits, body limits, security headers, static client
    auth.ts            # scrypt hashing, session tokens (hashed at rest), HMAC game tickets
    store/             # Store interface, PostgresStore (migrations), MemoryStore
    cache/             # Cache interface, RedisCache (pub/sub, locks), MemoryCache
    services/          # accounts, inventory, progression, social/parties, matchmaking
    game/              # GameRoom (authoritative match), GameManager (registry), anti-cheat heuristics
    ws/social.ts       # presence, notifications, party chat, voice signaling relay
  client/src/
    main.ts            # app shell & menus
    game/client.ts     # prediction, reconciliation, interpolation, events -> fx/audio/HUD
    net/               # transports (WebSocket / Web Worker), REST client, social WS, voice
    render/            # renderer, procedural textures/models/skins, map meshes, effects, viewmodel, preview
    audio/             # procedural HRTF audio engine
    ui/                # HUD, buy menu, scoreboard, screens
tests/                 # vitest: core rules/AI/maps + server integration (memory and PostgreSQL+Redis)
packages/client/e2e/   # Playwright: offline smoke + online two-player flow
```

## 3. Simulation & networking model

* **Single source of truth**: `MatchSim.step()` advances one 1/64 s tick: bots think → each player consumes
  one `UserCmd` → movement → weapon logic → use/defuse → lag-comp history → projectiles → fires → items →
  bomb → round phase.
* **Client → server**: only `UserCmd` (buttons bitmask, view angles, slot request, interpolation tick) and
  intents (buy, drop, chat, radio). Every value is clamped/sanitized; at most 8 queued commands per player
  (speed-hack protection), excess counted for anti-cheat.
* **Server → client**: per-recipient snapshots at 32 Hz. Enemy positions are **culled** unless potentially
  visible (multi-point line of sight incl. velocity lead), within 6 m, or recently fired — a wallhack cannot
  reveal data that is never sent. Dead players only see what their spectated teammate sees. Enemy health,
  money and bomb carrier are hidden.
* **Snapshot encoding**: clients that connect with `snap=1` get each snapshot as a binary frame encoded
  against the previous frame on that socket (`net/snapcodec.ts`). Changed fields are flagged in a bitmask,
  entities are matched to their previous entry by id, and on-grid numbers travel as varint grid-step
  deltas; anything else is a raw float64, so decoding is exact. A full keyframe goes out every 128 frames
  (4 s) as a safety net. In bot matches this is about 50–175 bytes per snapshot on average, versus
  1.2–3.3 KB of JSON. Clients that do not ask for it still get JSON; the local worker passes objects.
* **Prediction**: the client runs the same `stepMovement` for its own player, keeps unacknowledged commands,
  and on each snapshot resets to the authoritative state and replays them; positional error is smoothed.
  Weapon fire is predicted for feel (muzzle flash, recoil, sound); hits/damage are always server-decided.
* **Interpolation**: remote players render 100 ms in the past between snapshots.
* **Lag compensation**: the server keeps 1 s of per-tick hitbox history and rewinds targets to the shooter's
  interpolation tick (clamped to 200 ms) for bullets and knife traces.
* **Determinism helpers**: spread uses a seeded RNG (player, cmd seq, shot count); elevators are a pure
  function of match time so clients can predict riding them.
* **Offline play** runs the identical `MatchSim` in a Web Worker ("listen server") behind the same transport
  interface as the WebSocket client.

## 4. Backend

* **Auth**: scrypt (N=16384) password hashes; 256-bit random session tokens stored as SHA-256 hashes; uniform
  timing on unknown users; 30-day expiry; login/register rate limits.
* **Game tickets**: HMAC-SHA256 signed, short-lived, carry `roomId` + `accountId` (+ team). Game nodes verify
  without a DB round trip — prerequisite for separate game-server hosts.
* **Inventory**: clients only send item ids; ownership is verified on every mutation. Case/pack opening is a
  single atomic `exchangeItems` (PostgreSQL transaction) that consumes the case + key and grants the item.
  Rolls use `crypto.randomInt`. In-match cosmetics are resolved server-side from the account's loadout.
* **Progression**: results are taken from the authoritative `MatchSim.result()` only. Ratings are per queue
  (3v3, 5v5) and per season, team-averaged Elo with bounded performance and round-margin factors.
* **Matchmaking**: queue entries (solo or party) live in the cache; any API node can enqueue, one node holds
  the `mm:leader` lock and forms matches. Search window = 150 + 20·wait_s (≤1000). Teams are balanced by
  brute-force partitioning (parties kept intact). Optional bot-fill after `MM_BOT_FILL_SEC` creates an
  **unranked** match.
* **Reconnection**: matchmade/party seats are reserved per account; while disconnected the seat is piloted
  by the bot AI; `GET /api/matchmaking/status` returns a fresh ticket to rejoin the same seat.
* **Scaling**: stateless API nodes + Redis for rate limits, presence, parties, queues, leader lock and
  pub/sub notifications. Game rooms publish themselves to the `servers` registry hash. To scale game hosting,
  run more nodes; tickets already allow joining rooms on any node (a gateway that routes `/ws/game` by
  `roomId → node` is the remaining piece, see KNOWN_ISSUES).

## 5. Anti-cheat architecture (honest scope)

Implemented server-side protections: authoritative hits/damage/economy/inventory/results; input clamping;
command budget per tick; visibility culling; HMAC tickets; WS message-rate and size limits; statistical
heuristics (`game/anticheat.ts`: aim-snap kills, implausible headshot ratios, command flooding) whose flags
are written to `match_logs` for review, plus player reports. **There is no client-side/kernel anti-cheat** —
a browser client cannot host one. Integration point: a `ClientAttestation` step before ticket issuance where a
commercial solution's token would be verified.

## 6. Bot AI

Behavior tree (`ai/bt.ts`) per bot: throw plan → combat → flash recovery → defuse → plant → recover bomb →
utility → investigate sound → strategy. Perception is fair: FOV cone + LOS (head/chest) + smoke occlusion +
flash blindness + hearing radius scaled per difficulty. The aim model has reaction delay, turn-rate cap,
decaying angular error, recoil compensation, burst discipline and counter-strafing. `TeamBrain` coordinates
buys (pistol/eco/force/full), T site choice and route splits with timed executes, CT site assignments and
rotations triggered by callouts, and coordinated retakes. Utility throws are solved by simulating candidate
throws with the real grenade physics. Maps are analysed once (`ai/strategy.ts`) to derive routes via named
callouts, entry points, covered hold spots with sight to entries, plant spots and post-plant positions.
