// BotArena engine — deterministic sealed-bid delivery duels.
// Pure logic, no DOM, no network, no clock, no unseeded randomness.
// Loaded by index.html in the browser and by main.ts (via vm) in Node,
// so the shipped game and the verifier run byte-identical rules.
(function (global) {
  'use strict';

  var ORDERS_PER_LEG = 30;
  var START_CAPACITY = 24;
  var COST_PER_CAPACITY = 3; // cents per capacity unit

  /* ---------- deterministic PRNG ---------- */
  function hashString(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }
  function mulberry32(seedInt) {
    var a = seedInt >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rngFor(seed, salt) {
    return mulberry32(hashString(String(seed) + '|' + salt));
  }

  /* ---------- order stream ---------- */
  // Exactly 30 orders; size 1..5 capacity; payment cap 8..28 cents.
  // Caps are drawn above cost often enough that bidding matters, but
  // every value stays inside the brief's ranges.
  function ordersForSeed(seed) {
    var rng = rngFor(seed, 'orders');
    var orders = [];
    for (var i = 0; i < ORDERS_PER_LEG; i++) {
      var size = 1 + Math.floor(rng() * 5);
      var cost = COST_PER_CAPACITY * size;
      var cap = cost + 1 + Math.floor(rng() * rng() * rng() * 16); // skewed: usually cost+1..6, rarely near 28
      if (cap < 8) cap = 8 + Math.floor(rng() * 4); // 8..11, still > cost for size<=2
      if (cap > 28) cap = 28;
      orders.push({ index: i, size: size, cap: cap, cost: cost });
    }
    return orders;
  }

  /* ---------- bots ----------
     Bot interface: bid(state) -> integer cents | null (pass).
     state = { seed, leg, orderIndex, ordersLeft (incl. current),
               order {size, cap, cost}, myCapacity, myScore,
               seat (0|1), params }
     A bid is valid only if cost < bid <= cap and size <= myCapacity.
     Bots only ever see their own capacity/score — never the rival bid. */
  function clampBid(bid, state) {
    if (bid === null || bid === undefined) return null;
    bid = Math.round(bid);
    if (bid <= state.order.cost) return null;
    if (bid > state.order.cap) bid = state.order.cap;
    if (state.order.size > state.myCapacity) return null;
    return bid;
  }

  var BOTS = [
    {
      id: 'sprint', name: 'Sprint', tag: 'low-price volume',
      blurb: 'Bids cost+2 on everything it can carry. Wins almost every order it contests, banks thin margins, runs dry early.',
      versions: {
        v1: { label: 'v1 · cost+2 always', margin: 2, reserve: 0 },
        v2: { label: 'v2 · cost+2, keeps 4 in reserve', margin: 2, reserve: 4 }
      },
      bid: function (s) {
        if (s.myCapacity - s.order.size < s.params.reserve && s.ordersLeft > 6) return null;
        return clampBid(s.order.cost + s.params.margin, s);
      }
    },
    {
      id: 'marge', name: 'Marge', tag: 'margin hunter',
      blurb: 'Only bids when the spread is fat, and then near the cap. Few wins, each one pays.',
      versions: {
        v1: { label: 'v1 · needs spread ≥ 4, bids 85% of spread', minSpread: 4, frac: 0.85 },
        v2: { label: 'v2 · needs spread ≥ 4, bids 65% of cap', minSpread: 4, frac: 0.65 }
      },
      bid: function (s) {
        var spread = s.order.cap - s.order.cost;
        if (spread < s.params.minSpread) return null;
        return clampBid(s.order.cost + Math.ceil(spread * s.params.frac), s);
      }
    },
    {
      id: 'taktik', name: 'Taktik', tag: 'adaptive pacing',
      blurb: 'Prices capacity scarcity: rich in capacity early = cheap bids; capacity scarce vs orders left = bids climb toward the cap.',
      versions: {
        v1: { label: 'v1 · scarcity curve, base 25%', base: 0.25, slope: 0.55 },
        v2: { label: 'v2 · sharper curve, base 15%', base: 0.15, slope: 0.75 }
      },
      bid: function (s) {
        var spread = s.order.cap - s.order.cost;
        if (spread < 1) return null;
        if (spread < 3 && s.ordersLeft > 8) return null; // don't burn capacity on thin orders early
        // expected remaining demand if it won half the orders: ~1.5/order
        var demand = s.ordersLeft * 1.5;
        var scarcity = demand <= 0 ? 0 : Math.min(1, Math.max(0, 1 - s.myCapacity / demand));
        var frac = s.params.base + s.params.slope * scarcity;
        return clampBid(s.order.cost + Math.max(1, Math.round(spread * frac)), s);
      }
    },
    {
      id: 'zufall', name: 'Zufall-fix', tag: 'seeded chaos',
      blurb: 'Pseudo-random bids from a fixed seed stream — same seed, same chaos, every replay. Passes about one order in five.',
      versions: {
        v1: { label: 'v1 · low-biased in (cost, cap], 20% pass', passRate: 0.2, lowBias: true },
        v2: { label: 'v2 · low-biased, 10% pass', passRate: 0.1, lowBias: true }
      },
      bid: function (s) {
        var rng = rngFor(s.seed, 'zufall|' + s.leg + '|' + s.seat + '|' + s.orderIndex);
        if (rng() < s.params.passRate) return null;
        var spread = s.order.cap - s.order.cost;
        if (spread < 1) return null;
        var r = rng();
        if (s.params.lowBias) r = r * r;
        return clampBid(s.order.cost + 1 + Math.floor(r * spread), s);
      }
    },
    {
      id: 'sparfuchs', name: 'Sparfuchs', tag: 'small-order sniper',
      blurb: 'Ignores bulky orders, snipes size ≤ 2 at cost+1. Capacity lasts all 30 orders; profit per capacity is high.',
      versions: {
        v1: { label: 'v1 · size ≤ 2 at cost+1', maxSize: 2, margin: 1 },
        v2: { label: 'v2 · size ≤ 3 at cost+1', maxSize: 3, margin: 1 }
      },
      bid: function (s) {
        if (s.order.size > s.params.maxSize) return null;
        return clampBid(s.order.cost + s.params.margin, s);
      }
    },
    {
      id: 'wal', name: 'Wal', tag: 'whale watcher',
      blurb: 'Waits for whale orders (size ≥ 4 with a fat spread) and bids mid. Starves quietly when no whales come.',
      versions: {
        v1: { label: 'v1 · size ≥ 4, spread ≥ 5, 35% bid', minSize: 4, minSpread: 5, frac: 0.35 },
        v2: { label: 'v2 · size ≥ 3, spread ≥ 5, 40% bid', minSize: 3, minSpread: 5, frac: 0.4 }
      },
      bid: function (s) {
        var spread = s.order.cap - s.order.cost;
        if (s.order.size < s.params.minSize || spread < s.params.minSpread) {
          // late-game: spend leftover capacity rather than waste it
          if (s.ordersLeft <= 4 && spread >= 2) return clampBid(s.order.cost + 1, s);
          return null;
        }
        return clampBid(s.order.cost + Math.ceil(spread * s.params.frac), s);
      }
    }
  ];

  function botById(id) {
    for (var i = 0; i < BOTS.length; i++) if (BOTS[i].id === id) return BOTS[i];
    return null;
  }

  /* ---------- one leg ---------- */
  // seatBots: [{bot, version}, {bot, version}] seated 0 and 1.
  // Lowest valid bid wins; a tie goes to the fixed seat 0.
  function runLeg(seed, legIndex, seatBots, orders) {
    var capacity = [START_CAPACITY, START_CAPACITY];
    var score = [0, 0];
    var rounds = [];
    for (var i = 0; i < orders.length; i++) {
      var order = orders[i];
      var bids = [null, null];
      var invalid = [null, null];
      for (var seat = 0; seat < 2; seat++) {
        var entry = seatBots[seat];
        var state = {
          seed: seed, leg: legIndex, orderIndex: i,
          ordersLeft: orders.length - i,
          order: { size: order.size, cap: order.cap, cost: order.cost },
          myCapacity: capacity[seat], myScore: score[seat],
          seat: seat, params: entry.bot.versions[entry.version]
        };
        var raw = entry.bot.bid(state);
        if (raw === null || raw === undefined) { bids[seat] = null; continue; }
        if (!Number.isInteger(raw)) invalid[seat] = 'non-integer bid';
        else if (raw <= order.cost) invalid[seat] = 'bid ≤ cost (' + order.cost + '¢)';
        else if (raw > order.cap) invalid[seat] = 'bid above cap (' + order.cap + '¢)';
        else if (order.size > capacity[seat]) invalid[seat] = 'not enough capacity';
        else bids[seat] = raw;
      }
      var winner = -1, reason;
      if (bids[0] !== null && bids[1] !== null) {
        if (bids[0] < bids[1]) { winner = 0; reason = 'lower bid wins (' + bids[0] + '¢ < ' + bids[1] + '¢)'; }
        else if (bids[1] < bids[0]) { winner = 1; reason = 'lower bid wins (' + bids[1] + '¢ < ' + bids[0] + '¢)'; }
        else { winner = 0; reason = 'tie at ' + bids[0] + '¢ → fixed seat priority (seat A)'; }
      } else if (bids[0] !== null) { winner = 0; reason = 'only seat A bid validly'; }
      else if (bids[1] !== null) { winner = 1; reason = 'only seat B bid validly'; }
      else reason = 'no valid bid — order unfilled';
      var profit = 0;
      if (winner >= 0) {
        profit = bids[winner] - order.cost;
        capacity[winner] -= order.size;
        score[winner] += profit;
      }
      rounds.push({
        index: i, size: order.size, cap: order.cap, cost: order.cost,
        bids: bids, invalid: invalid, winner: winner, reason: reason,
        profit: profit,
        capacityAfter: [capacity[0], capacity[1]],
        scoreAfter: [score[0], score[1]]
      });
    }
    return {
      leg: legIndex,
      seats: seatBots.map(function (e) { return { bot: e.bot.id, version: e.version }; }),
      rounds: rounds,
      finalCapacity: capacity, finalScore: score
    };
  }

  /* ---------- full duel: same orders, seats swapped ---------- */
  function runDuel(seed, botAId, versionA, botBId, versionB) {
    var botA = botById(botAId), botB = botById(botBId);
    if (!botA || !botB) throw new Error('unknown bot');
    var orders = ordersForSeed(seed);
    var leg1 = runLeg(seed, 0, [{ bot: botA, version: versionA }, { bot: botB, version: versionB }], orders);
    var leg2 = runLeg(seed, 1, [{ bot: botB, version: versionB }, { bot: botA, version: versionA }], orders);
    // totals keyed by bot identity, not seat
    var totalA = leg1.finalScore[0] + leg2.finalScore[1];
    var totalB = leg1.finalScore[1] + leg2.finalScore[0];
    var log = {
      app: 'botarena', logVersion: 1, seed: String(seed),
      botA: { bot: botAId, version: versionA },
      botB: { bot: botBId, version: versionB },
      orders: orders, legs: [leg1, leg2],
      totals: { A: totalA, B: totalB },
      winner: totalA > totalB ? 'A' : totalB > totalA ? 'B' : 'draw'
    };
    log.hash = logHash(log);
    return log;
  }

  function canonical(log) {
    var copy = {};
    Object.keys(log).sort().forEach(function (k) { if (k !== 'hash') copy[k] = log[k]; });
    return JSON.stringify(copy);
  }
  function logHash(log) {
    var h1 = hashString(canonical(log));
    var h2 = hashString(canonical(log).split('').reverse().join(''));
    return ('0000000' + h1.toString(16)).slice(-8) + ('0000000' + h2.toString(16)).slice(-4);
  }
  function verifyLog(log) {
    if (!log || log.app !== 'botarena' || !Array.isArray(log.legs)) return { ok: false, why: 'not a BotArena log' };
    if (logHash(log) !== log.hash) return { ok: false, why: 'log contents were modified after hashing' };
    var recomputed = runDuel(log.seed, log.botA.bot, log.botA.version, log.botB.bot, log.botB.version);
    if (recomputed.hash !== log.hash) return { ok: false, why: 'hash mismatch — log does not match a fresh run of seed ' + log.seed };
    return { ok: true, why: 'hash ' + log.hash + ' matches a fresh deterministic run' };
  }

  /* ---------- round-robin leaderboard ---------- */
  function runLeague(seedBase, version) {
    version = version || 'v1';
    var table = {};
    BOTS.forEach(function (b) {
      table[b.id] = { bot: b.id, name: b.name, played: 0, won: 0, drawn: 0, lost: 0, points: 0, scoreFor: 0, scoreAgainst: 0 };
    });
    var matches = [];
    for (var i = 0; i < BOTS.length; i++) {
      for (var j = i + 1; j < BOTS.length; j++) {
        var seed = String(seedBase) + '-rr-' + BOTS[i].id + '-vs-' + BOTS[j].id;
        var log = runDuel(seed, BOTS[i].id, version, BOTS[j].id, version);
        matches.push({ seed: seed, a: BOTS[i].id, b: BOTS[j].id, totals: log.totals, winner: log.winner, hash: log.hash });
        var ta = table[BOTS[i].id], tb = table[BOTS[j].id];
        ta.played++; tb.played++;
        ta.scoreFor += log.totals.A; ta.scoreAgainst += log.totals.B;
        tb.scoreFor += log.totals.B; tb.scoreAgainst += log.totals.A;
        if (log.winner === 'A') { ta.won++; tb.lost++; ta.points += 3; }
        else if (log.winner === 'B') { tb.won++; ta.lost++; tb.points += 3; }
        else { ta.drawn++; tb.drawn++; ta.points += 1; tb.points += 1; }
      }
    }
    var rows = Object.keys(table).map(function (k) {
      var r = table[k];
      r.avgScore = r.played ? Math.round((r.scoreFor / r.played) * 10) / 10 : 0;
      return r;
    }).sort(function (x, y) {
      return y.points - x.points || y.scoreFor - x.scoreFor || (x.bot < y.bot ? -1 : 1);
    });
    return { seedBase: String(seedBase), version: version, rows: rows, matches: matches };
  }

  /* ---------- version comparison ---------- */
  // Bot X vs Y (two versions of one bot) against the same 3 opponents,
  // same seeds. Reports per-opponent totals and every order whose
  // outcome (winner identity or profit) changed between versions.
  function compareVersions(botId, versionX, versionY, opponentIds, seedBase) {
    var results = [];
    opponentIds.forEach(function (oppId) {
      var seed = String(seedBase) + '-vc-' + botId + '-vs-' + oppId;
      var logX = runDuel(seed, botId, versionX, oppId, 'v1');
      var logY = runDuel(seed, botId, versionY, oppId, 'v1');
      var changed = [];
      for (var leg = 0; leg < 2; leg++) {
        for (var i = 0; i < ORDERS_PER_LEG; i++) {
          var rx = logX.legs[leg].rounds[i], ry = logY.legs[leg].rounds[i];
          // winner identity: seat -> bot id (leg 0: A=bot, B=opp; leg 1 swapped)
          function who(r, l) {
            if (r.winner < 0) return 'none';
            var seatIsBot = (l === 0 && r.winner === 0) || (l === 1 && r.winner === 1);
            return seatIsBot ? botId : oppId;
          }
          var wx = who(rx, leg), wy = who(ry, leg);
          if (wx !== wy || rx.profit !== ry.profit) {
            changed.push({
              leg: leg, index: i, size: rx.size, cap: rx.cap,
              x: { winner: wx, profit: rx.profit, bids: rx.bids },
              y: { winner: wy, profit: ry.profit, bids: ry.bids }
            });
          }
        }
      }
      results.push({
        opponent: oppId, seed: seed,
        x: { totals: logX.totals, winner: logX.winner, hash: logX.hash },
        y: { totals: logY.totals, winner: logY.winner, hash: logY.hash },
        changedOrders: changed
      });
    });
    return { bot: botId, versionX: versionX, versionY: versionY, results: results };
  }

  global.BotArena = {
    ORDERS_PER_LEG: ORDERS_PER_LEG, START_CAPACITY: START_CAPACITY,
    COST_PER_CAPACITY: COST_PER_CAPACITY,
    BOTS: BOTS, botById: botById, ordersForSeed: ordersForSeed,
    runLeg: runLeg, runDuel: runDuel, runLeague: runLeague,
    compareVersions: compareVersions, logHash: logHash, verifyLog: verifyLog,
    rngFor: rngFor
  };
})(typeof window !== 'undefined' ? window : globalThis);
