// BotArena entrypoint: verify the arena, then package the hand-in.
//
//   node main.ts [output-dir]
//
// Zero-dependency Node 22+ (erasable TypeScript). It loads the very
// same game/engine.js the browser page runs, through vm, and checks
// the duel rules from end to end: order ranges, sealed-bid validity,
// tie seat priority, seat-swap totals, determinism (one seed run
// twice gives an identical log hash), the round-robin league, the
// version comparison, and log export/import with tamper rejection.
// On success it hands in game/, screenshots/ and dossier.json
// (argv[2], else $MAKEFUN_OUTPUT_DIR, else /output, else ./output).
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { buildDossier } from './vendor/makefun-game.ts';

const here: string = import.meta.dirname;
const gameDir = path.join(here, 'game');
const shotDir = path.join(here, 'screenshots');

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log((ok ? '  ok   ' : '  FAIL ') + what);
  if (!ok) failures++;
}

/* ---------- load the engine exactly as shipped ---------- */
const engineSrc = fs.readFileSync(path.join(gameDir, 'engine.js'), 'utf8');
const html = fs.readFileSync(path.join(gameDir, 'index.html'), 'utf8');
const sandbox: any = { console };
vm.createContext(sandbox);
vm.runInContext(engineSrc, sandbox, { filename: 'engine.js' });
const BA = sandbox.BotArena;

console.log('Validating BotArena…');
check(!/https?:|fetch\(|XMLHttpRequest|WebSocket|@import|<img|<link/i.test(html + engineSrc),
  'game makes no network requests and loads no external assets');
check(!/Math\.random|Date\.now/.test(engineSrc),
  'engine uses no Math.random / Date.now (fully deterministic)');
check(html.includes('src="engine.js"'), 'index.html loads engine.js from game/');
for (const token of ['Arena', 'Replay', 'Leaderboard', 'Version comparison', 'Developer',
                     'log hash', 'Step forward', 'Export current duel'])
  check(html.includes(token), 'index.html contains screen/control: ' + token);
check(BA.BOTS.length >= 4, BA.BOTS.length + ' deterministic built-in bots (>= 4)');
check(BA.BOTS.every((b: any) => b.versions.v1 && b.versions.v2),
  'every bot has two versions for version comparison');

/* ---------- order stream rules ---------- */
let rangesOk = true;
for (let s = 0; s < 200; s++) {
  const orders = BA.ordersForSeed('seed-' + s);
  if (orders.length !== 30) rangesOk = false;
  for (const o of orders) {
    if (o.size < 1 || o.size > 5 || o.cap < 8 || o.cap > 28 || o.cost !== 3 * o.size)
      rangesOk = false;
  }
}
check(rangesOk, '200 seeds: exactly 30 orders, size 1-5, cap 8-28c, cost = 3c x size');

/* ---------- duel rules ---------- */
const log = BA.runDuel('42', 'sprint', 'v1', 'taktik', 'v1');
check(log.legs.length === 2 && log.legs[0].rounds.length === 30 && log.legs[1].rounds.length === 30,
  'duel = 2 legs x 30 orders');
check(JSON.stringify(log.orders) === JSON.stringify(BA.ordersForSeed('42')),
  'both legs use the identical seed order stream');
check(log.legs[0].seats[0].bot === 'sprint' && log.legs[1].seats[0].bot === 'taktik',
  'seats swap in leg 2');
check(log.totals.A === log.legs[0].finalScore[0] + log.legs[1].finalScore[1] &&
      log.totals.B === log.legs[0].finalScore[1] + log.legs[1].finalScore[0],
  'duel totals sum each bot across both seats');
let accountingOk = true;
for (const leg of log.legs) {
  for (const r of leg.rounds) {
    if (r.winner >= 0) {
      if (r.profit !== r.bids[r.winner] - r.cost) accountingOk = false;
      if (!(r.bids[r.winner] > r.cost && r.bids[r.winner] <= r.cap)) accountingOk = false;
    }
    if (r.capacityAfter[0] < 0 || r.capacityAfter[1] < 0) accountingOk = false;
  }
}
check(accountingOk, 'winner profit = bid - cost; bids valid; capacity never negative');

/* tie -> fixed seat priority, and invalid bids are rejected */
function fakeBot(id: string, bidFn: (s: any) => any): any {
  return { id, name: id, versions: { v1: {}, v2: {} }, bid: bidFn };
}
const tieOrders = BA.ordersForSeed('tie-test');
const tieLeg = BA.runLeg('tie-test', 0, [
  { bot: fakeBot('x', (s: any) => s.order.cost + 1), version: 'v1' },
  { bot: fakeBot('y', (s: any) => s.order.cost + 1), version: 'v1' }
], tieOrders);
const tieRounds = tieLeg.rounds.filter((r: any) => r.bids[0] !== null && r.bids[0] === r.bids[1]);
check(tieRounds.length > 0 && tieRounds.every((r: any) => r.winner === 0),
  'tied bids (' + tieRounds.length + ' rounds) all go to fixed seat A');
const badLeg = BA.runLeg('bad-test', 0, [
  { bot: fakeBot('cheap', (s: any) => s.order.cost), version: 'v1' },        // bid == cost
  { bot: fakeBot('greedy', (s: any) => s.order.cap + 5), version: 'v1' }     // bid > cap
], BA.ordersForSeed('bad-test'));
check(badLeg.rounds.every((r: any) => r.winner === -1 && r.invalid[0] && r.invalid[1]),
  'bids at/below cost or above cap are invalid; order unfilled');

/* ---------- determinism + log round-trip ---------- */
const again = BA.runDuel('42', 'sprint', 'v1', 'taktik', 'v1');
check(again.hash === log.hash && JSON.stringify(again) === JSON.stringify(log),
  'same seed + bots twice -> identical log and hash (' + log.hash + ')');
check(BA.runDuel('43', 'sprint', 'v1', 'taktik', 'v1').hash !== log.hash,
  'different seed -> different hash');
const exported = JSON.stringify(log);
const imported = JSON.parse(exported);
check(BA.verifyLog(imported).ok, 'export -> import round-trip verifies: ' + BA.verifyLog(imported).why);
const tampered = JSON.parse(exported);
tampered.totals.A += 100;
check(!BA.verifyLog(tampered).ok, 'tampered log is rejected by hash verification');

/* ---------- league + version comparison ---------- */
const league = BA.runLeague('arena-1', 'v1');
check(league.matches.length === 15 && league.rows.length === BA.BOTS.length,
  'round-robin completes: ' + league.matches.length + ' matches, ' + league.rows.length + ' bots');
check(league.rows.every((r: any) => r.played === BA.BOTS.length - 1 &&
      r.points === r.won * 3 + r.drawn && r.avgScore > 0),
  'league table: played/W/D/L, 3-1-0 points, average score all consistent');
console.log('  league arena-1: ' + league.rows.map((r: any) => r.name + ' ' + r.points + 'pts').join(' · '));
const cmp = BA.compareVersions('taktik', 'v1', 'v2', ['sprint', 'marge', 'zufall'], 'arena-1');
check(cmp.results.length === 3 && cmp.results.every((r: any) => Array.isArray(r.changedOrders)),
  'version comparison runs same 3 opponents/seeds and lists changed orders');
console.log('  taktik v1->v2 deltas: ' + cmp.results.map((r: any) =>
  'vs ' + r.opponent + ' ' + (r.y.totals.A - r.x.totals.A >= 0 ? '+' : '') +
  (r.y.totals.A - r.x.totals.A) + 'c (' + r.changedOrders.length + ' orders changed)').join(' · '));

/* ---------- screenshots ---------- */
const shots = fs.readdirSync(shotDir).filter((f: string) => f.endsWith('.png')).sort();
check(shots.length >= 3 && shots.length <= 4, shots.length + ' screenshots: ' + shots.join(', '));
for (const shot of shots) {
  const bytes = fs.statSync(path.join(shotDir, shot)).size;
  check(bytes <= 262144, shot + ' is ' + bytes + ' bytes (<= 256 KiB)');
}

if (failures > 0) {
  console.error(failures + ' check(s) failed — not handing in.');
  process.exit(1);
}

/* ---------- hand in ---------- */
function writableDir(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, '.write-probe');
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe);
    return true;
  } catch {
    return false;
  }
}
let out = process.argv[2] ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
if (!writableDir(out)) out = path.resolve('./output');
fs.mkdirSync(out, { recursive: true });
fs.cpSync(gameDir, path.join(out, 'game'), { recursive: true });
fs.mkdirSync(path.join(out, 'screenshots'), { recursive: true });
for (const shot of shots)
  fs.copyFileSync(path.join(shotDir, shot), path.join(out, 'screenshots', shot));
const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000
};
const dossier: any = buildDossier(out, caps);
fs.writeFileSync(path.join(out, 'dossier.json'), dossier);
try {
  fs.copyFileSync(path.join(out, 'dossier.json'), path.join(here, 'dossier.json'));
} catch { /* repo copy is best-effort when the tree is read-only */ }
console.log('BotArena — sealed bids, swapped seats, identical replays');
console.log('  screenshots: ' + shots.join(', '));
console.log('  handed in to: ' + out + ' (game/, screenshots/, dossier.json)');
console.log('All checks passed.');
