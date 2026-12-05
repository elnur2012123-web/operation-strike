# Known Issues & Limitations

Honest list of what is incomplete, approximate or unverified. Severity: **High** (affects core promise),
**Med**, **Low**.

## Platform / scope
* **High — Not Unreal Engine 5.** UE5, Nanite and Lumen were unavailable in the build environment (no engine, no
  GPU). The game uses Three.js/WebGL2: no global illumination or virtualized geometry. Lighting is
  sun + hemisphere + image-based lighting + shadow maps + baked contact darkening.
* **High — All art and audio is procedural.** No external assets could be produced or licensed here. Weapons are
  extruded from detailed side profiles with bevels, soldiers are assembled from rounded parts and animated with
  IK, textures are painted procedurally with derived normal maps, and sounds are synthesized. They are original
  and readable, but not sculpted or scanned AAA assets.
* **Med — Maps are block-based.** Five maps are built from a 2 m grid DSL: there are stairs but no ramps, no curved
  geometry, and decor is limited to lamps, awnings, trees, pipes, windows and skyline. Layouts are tuned by
  bot statistics, not by human playtests.
* **Med — Animations are procedural.** Viewmodel equip, fire, reload, inspect and knife animations use tweened
  transforms. Arms and legs (first and third person) use analytic two-bone IK with a velocity-driven gait, not
  motion-captured skeletal animation. Players fall over on death (no ragdoll).
  Knife styles share one stat set and differ in blade shape; the inspect animation is the same for every style.

## Networking / backend
* **Med — Game-server routing for multiple hosts.** Rooms publish to a shared registry and tickets are host-agnostic,
  but there is no gateway that routes `/ws/game` to the node that owns a room. Multi-node deployments today
  need sticky routing by `roomId`. API nodes, presence, parties and matchmaking already scale horizontally via
  Redis.
* **Med — Voice chat is unverified with real devices.** The WebRTC mesh and server-side signaling relay are implemented
  and the relay authorization is tested, but microphone capture and audio between two real machines could not
  be tested in this headless environment. It uses STUN only: players behind symmetric NAT need a TURN server
  (not provided).
* **Med — Anti-cheat is heuristic.** There are server-side protections (authoritative simulation, input sanitization,
  visibility culling, rate limits, statistical flags in `match_logs`) and no client/kernel anti-cheat. See
  ARCHITECTURE §5.
* **Low — Snapshots are JSON.** About 2–6 KB per snapshot for 10 players at 32 Hz. Delta compression or binary encoding
  is a future optimization.
* **Low — The match ready-check is automatic.** Found matches are joined immediately. Absent players' seats are
  bot-piloted until they connect.
* **Low — Admin and moderation have no UI.** Reports are stored and readable via `/api/admin/reports` for accounts in
  `ADMIN_USERS`. There is no ban UI; a ban means setting `accounts.banned`.
* **Low — No email verification or password reset.** Accounts are username + password only.

## Gameplay
* **Low — Hitboxes are axis-aligned.** They do not rotate with player yaw, which is slightly generous on diagonal angles.
* **Low — Bot elevator use is simple.** Bots plan rides from the lift schedule, wait at the door, ride and step off,
  and on Skyframe one attacker takes the lift to B when it is a real shortcut. They do not fight from the platform
  or use the lift to rotate as defenders. Falling down an open shaft causes fall damage by design.
* **Low — Bot balance varies.** Measure with `npx tsx scripts/balance.ts <map> [matches] [seed] [difficulty]`
  (round wins by side and by attacked site). Over 32 bot matches (difficulty 3 and 4): Old Quarter 53% T (A 45%,
  B 61%); Skyframe 49% T with bots riding the lift (64 matches; T still win more on A than on B). Expert bots
  can feel very precise at long range.
* **Low — Defender hold spots use an unseeded random.** `mapStrategy` breaks ties with `Math.random()` once per
  process, so bot matches are not fully reproducible from the seed. The balance script re-rolls them per match.
* **Low — The first-person viewmodel uses a separate render pass.** It cannot receive world shadows.
* **Low — Post-processing cost.** GTAO ambient occlusion and bloom are enabled on Medium/High quality. On weak GPUs,
  use the Low preset, which disables them.

## Testing environment caveats
* Browser tests use SwiftShader (CPU rendering) at about 1–5 FPS. Visuals and flow are verified, but real-GPU
  frame-time was not measured here. Simulation cost is measured: about 0.1–0.2 ms per tick for 10 bots.
