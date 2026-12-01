# Development Status

Last updated: 2026-12-01. Legend: ✅ implemented and verified by automated test or browser run ·
🟡 implemented, partially verified · ⛔ not implemented.

## Verification summary
* `npm test`: **39/39 passing**. Core rules, AI and maps tests, plus server integration against both the
  in-memory backend and real PostgreSQL 16 + Redis 7.
* `npm run test:e2e`: offline browser smoke test (menu → bot match → live round), **0 runtime errors**.
* `npm run test:e2e:online`: two browsers, register → friend → party → chat → party bot match on the
  dedicated server → case opening → 3D inspect → profile → leaderboards. **0 runtime errors**.
* Headless bot matches on all five maps run to completion (≈0.1–0.2 ms per tick with 10 bots).

## Phase 1 — Foundation ✅
Environment inspected (no UE5/GPU; see ARCHITECTURE §1) · monorepo · shared simulation core · CS-style
movement (accel/friction, air-strafe, crouch, walk, jump, stairs, fall damage) · camera, input, rebindable
keys · weapon framework · first map (Dustline).

## Phase 2 — Gameplay ✅
Hitscan with seeded spread, learnable recoil patterns, movement/jump inaccuracy, wall penetration, armor and
helmet math, headshots, ✅ reloads (magazine + shell-by-shell), weapon switching, scopes, burst modes, knife
slash/stab/backstab · ✅ utilities: frag, flash (angle/distance-based blind), smoke (blocks vision and bots,
extinguishes fire), firebomb/incendiary (area damage), decoy (fake gunfire), charge, defuse kit, kevlar/helmet
· ✅ bomb plant/defuse · ✅ rounds, halftime side swap, overtime, economy (win/loss bonus streaks, kill rewards,
plant bonus) · ✅ modes: Competitive 5v5, Competitive 3v3, Casual, Deathmatch, Practice, Custom.

## Phase 3 — AI ✅
Auto-generated nav graph (multi-floor) · behavior-tree bots · 5 difficulty profiles (reaction, aim, FOV,
hearing, spray control, utility, coordination, counter-strafe, buying) · team coordination (splits, timed
executes, CT site setups, rotations, coordinated retakes, radio callouts) · plant/defuse/bomb recovery ·
physics-solved utility throws · difficulty separation verified (Expert vs Beginner 7–1 rounds, 37–0 kills).

## Phase 4 — Maps ✅
Dustline, Mirage City, Nuclear Facility (stacked sites), Vertical (3 floors, elevator, atrium), Inferno
District. Each has two bombsites, multiple routes, spawns, buy zones, callouts, a radar generated from the
map grid, nav connectivity tests, ambient soundscape, decor and showcase cameras. Balance tuned using bot
statistics (see KNOWN_ISSUES).

## Phase 5 — Multiplayer ✅
Authoritative dedicated rooms (64 tick / 32 Hz snapshots) · client prediction + reconciliation ·
interpolation · lag compensation · visibility culling · server browser · password rooms · ✅ SBMM 3v3 and 5v5
with party-aware balancing · ✅ parties, invites, join by code, party chat, play together vs bots · ✅
reconnection into the same seat · ✅ connection-quality HUD · 🟡 voice chat (WebRTC + signaling implemented;
real microphones not testable here).

## Phase 6 — Inventory & cosmetics ✅
279-item catalog (120 weapon skins over 24 finishes, 99 knives across 9 styles, 16 charms, 31 stickers, 4
cases, 4 sticker packs, agents, keys) · wear tiers and float · pattern seeds · kill counters · cases with
published odds and earned-only keys · case opening animation · stickers (apply/scrape), charms, name tags,
favorites, search/filter/sort · T/CT loadouts · 3D inspection · server-validated ownership · persisted in
PostgreSQL.

## Phase 7 — Polish ✅
Main menu with live 3D flythrough · all 17 screens from the brief: home, play, competitive and casual entry
(modes plus server browser), practice, friends, party, inventory, inspect, cases, profile, leaderboards,
settings, map selection, loadout, scoreboard, post-match results · full HUD · procedural HRTF audio · settings
(video, audio, controls, crosshair, HUD, network) · progression (XP/levels, daily/weekly challenges,
achievements, badges, season track, ranks).

## Phase 8 — Testing ✅
See verification summary. No known critical bugs open. Open limitations are listed in KNOWN_ISSUES.md.

## Not implemented ⛔
* Environmental destruction (the brief asked for it "where appropriate"; not added).
* A dedicated casual matchmaking queue (casual play goes through hosted servers and the server browser).
* A TURN relay for voice, a multi-host game gateway, a moderation UI, and email verification or password reset.
