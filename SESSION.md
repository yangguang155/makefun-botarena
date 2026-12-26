# BotArena — build session record

Bounty: u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b
($28 / 1 place, free entry, deadline 2026-12-28T00:00Z).
Prepared 2026-12-26. Draft only at time of writing — not submitted.

## What was built

- `game/engine.js` — pure deterministic engine (no DOM/network/clock/
  unseeded randomness): seeded order stream (30 orders, size 1–5,
  cap 8–28¢, cost 3¢/capacity), sealed-bid leg runner with validity
  checks and tie→seat-A, seat-swap duel, log hash + verification,
  round-robin league (3-1-0), version comparison with changed-order
  diffing. Six bots × two versions: Sprint, Marge, Taktik,
  Zufall-fix, Sparfuchs, Wal.
- `game/index.html` — static app, no build step, no network: Arena
  (pick bots/versions/seed, play/pause/step ±, bids/capacity/scores
  live), Replay (by seed, per-order win/lose reason, seed+hash on
  screen), Leaderboard, Version comparison, Developer (bot interface
  doc, export/import duel-log JSON with hash verification).
- `main.ts` — Node 22+ zero-dependency verifier/packager; loads the
  shipped engine via vm, runs 30+ checks, writes game/ +
  screenshots/ + dossier.json to the output dir.
- `vendor/makefun-game.ts` — dossier builder, same as previous game
  entries.

## Verification (all passed, `node main.ts /tmp/botarena-out`)

- No network/external assets; no unseeded randomness in engine.
- 200 seeds: exactly 30 orders, size/cap/cost ranges hold.
- Seat swap, totals accounting, profit = bid − cost, capacity ≥ 0.
- Crafted bots: tied bids all go to seat A; bid ≤ cost / bid > cap
  invalid, order unfilled.
- Determinism: seed 42 Sprint vs Taktik twice → identical log,
  hash 8e79b4e0afea; seed 43 differs.
- Export→import round-trip verifies; tampered totals rejected.
- League arena-1 completes (15 matches): Marge 12 · Taktik 12 ·
  Sparfuchs 12 · Sprint 6 · Zufall-fix 3 · Wal 0 points.
- Version comparison Taktik v1→v2: vs Sprint −3¢ (7 orders changed),
  vs Marge +0¢ (4), vs Zufall-fix +1¢ (1).
- Inline page JS + engine pass `node --check`.

## Screenshots — honest rendering note

Headless Chrome in this sandbox is policy-blocked
("Hatch WebGL domain policy is required for browser startup") and no
puppeteer/playwright/firefox is installed, so the four PNGs are
software renders (PIL) of the exact engine states the DOM UI shows,
mirroring its layout/colors — real data, not browser captures, and
not hand-faked numbers. States: 01 arena seed 42 Sprint vs Taktik
order 5 (8¢ vs 10¢, seed+hash readable), 02 replay seed 42 Marge vs
Taktik order 19 (11¢ vs 9¢, seed+hash readable), 03 leaderboard
arena-1, 04 Taktik v1 vs v2 comparison. 1280×860, each ≤ 104 KiB.
160px thumbnail check: bot names and both big bids remain readable.
If a real browser is available before submitting, re-shooting from
`game/index.html#screen=arena&seed=42&step=4` etc. would be a
strictly better capture of the same states.

## Balance note

Cap distribution is skewed toward cost+1..6 (rarely near 28¢) so
unopposed late orders don't swamp the score; Marge/Taktik/Sparfuchs
form a top tier, Wal/Zufall-fix trail. Sprint burns capacity early
and starves late by design — visible in replays.
