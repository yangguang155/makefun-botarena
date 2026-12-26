# BotArena: a replayable duel arena for autonomous bots — make.fun entry

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/yangguang155/makefun-botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/yangguang155/makefun-botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

Entry for the make.fun bounty
"Build BotArena: a replayable duel arena for autonomous bots"
(https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b).

Two autonomous delivery bots fight over the same 30 orders in a
sealed-bid auction. Every order needs 1–5 capacity and pays up to
8–28¢; delivery costs 3¢ per capacity. Each bot starts with 24
capacity, sees the order and its own remaining capacity, and submits
a hidden integer bid (must beat cost, must not exceed the cap) or
passes. Lowest valid bid wins, spends the capacity, banks
bid − cost. Ties go to the fixed seat A. The identical order stream
is then replayed with seats swapped; higher combined total wins,
equal totals draw.

## Open it

No build step, no network. Open `game/index.html` in desktop Chrome
(double-click works — everything is static files):

- **Arena** — pick bot A/B, versions and a seed; play/pause/step
  forward/back through all 60 orders with both bids, remaining
  capacity, leg score and duel total visible.
- **Replay** — reopen any finished duel by seed and step through it;
  every order shows why it was won or lost. Seed and log hash are
  always on screen.
- **Leaderboard** — full round-robin of all built-in bots (every pair,
  both seats): W/D/L, league points 3-1-0, average score, plus every
  match with its seed and hash.
- **Version comparison** — one bot's version X vs Y against the same
  3 opponents on the same seeds, with every order whose outcome
  changed listed.
- **Developer** — the bot interface, all built-in bots, and duel-log
  JSON export/import (import verifies the hash against a fresh
  deterministic run; tampered logs are rejected).

Deterministic throughout: same seed + same bots always produce the
identical log and hash. The engine (`game/engine.js`) is pure logic —
no DOM, no clock, no unseeded randomness — and the verifier runs the
exact same file the browser does.

## Built-in bots

Six deterministic bots, each with two versions: **Sprint**
(low-price volume), **Marge** (margin hunter), **Taktik** (adaptive
pacing by capacity scarcity), **Zufall-fix** (seeded pseudo-random),
**Sparfuchs** (small-order sniper), **Wal** (whale watcher).

## Add your own bot

A bot is a plain function `bid(state) -> integer cents | null`.
`state` carries the seed, leg, order index, orders left, the order
`{size, cap, cost}`, your remaining capacity/score, your seat and your
version's params — never the rival's bid. Append an entry to `BOTS`
in `game/engine.js` (id, name, two version param objects, `bid`) and
it appears in every picker, the league and version comparison.
Derive any randomness from `state.seed` so replays stay identical.

## Verify / hand in

```sh
node main.ts            # Node 22+, zero dependencies
```

Runs the full rule/determinism/league/import-export check suite
against the shipped engine, then writes `game/`, `screenshots/` and
`dossier.json` to `$MAKEFUN_OUTPUT_DIR` (default `/output`).

MIT licensed — see `LICENSE`.
