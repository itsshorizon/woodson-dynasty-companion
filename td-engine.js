/* ===========================================================
 * TD engine — pure helpers for the Vault's Touchdown Luck and League Median
 * cards. No DOM, no network: td-luck.js passes in data/td-log-<season>.json
 * (pipeline/build-td-log.js) and data/td-odds.json; tests run it under node.
 *
 *   season()      finished weeks → one object per team-game, plus league averages
 *   tdTable()     TDs for / against, expected, net TD luck, 6+ TD games
 *   shape()       nuke games, scorers, 5+ scorer weeks
 *   withoutNukes()  TDs and record with every nuke player's TDs taken away
 *   qbImpact()    QB TDs vs expected, games a QB decided, record without QBs
 *   benchLuck()   bench TDs, pop-offs, losses one lineup swap would have won
 *   medianTable() real record vs record with a weekly median game
 *   weekOdds()    how often a lineup with those chances does at least this well
 *
 * None of nukes, QBs or bench feed net TD luck: a TD is worth 6 either way.
 * =========================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TdEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const BENCH = 20;
  const NUKE = 3;       // TDs by one starter
  const MANY = 5;       // different starters with a TD
  const FEW = 2;
  const BIG_WEEK = 6;   // team TDs
  const POP = 2;        // TDs by one benched player
  const TD_PTS = 6;

  const sum = (list, get) => list.reduce((s, x) => s + get(x), 0);
  const result = (a, b) => (Math.abs(a - b) < 0.005 ? 'T' : a > b ? 'W' : 'L');
  const player = (r) => ({ id: r[0], name: r[1], pos: r[2], slot: r[3], elig: r[4], pts: r[5], td: r[6], x: r[7], qb: r[2] === 'QB' });

  function record(results) {
    const n = (c) => results.filter((r) => r === c).length;
    return { w: n('W'), l: n('L'), t: n('T') };
  }
  const recordText = (r) => `${r.w}-${r.l}${r.t ? `-${r.t}` : ''}`;

  function side(t) {
    const all = t.p.map(player);
    const starters = all.filter((p) => p.slot !== BENCH);
    const bench = all.filter((p) => p.slot === BENCH);
    const qbs = starters.filter((p) => p.qb);
    const nukes = starters.filter((p) => p.td >= NUKE);
    return {
      pts: t.pts, starters, bench, nukes,
      td: sum(starters, (p) => p.td),
      x: sum(starters, (p) => p.x || 0),
      scorers: starters.filter((p) => p.td > 0).length,
      nukeTd: sum(nukes, (p) => p.td),
      qbTd: sum(qbs, (p) => p.td), qbX: sum(qbs, (p) => p.x || 0), qbPts: sum(qbs, (p) => p.pts),
      benchTd: sum(bench, (p) => p.td), benchQbTd: sum(bench.filter((p) => p.qb), (p) => p.td),
      pops: bench.filter((p) => p.td >= POP),
    };
  }

  /** { weeks: [n], xWeeks: [n], games: { teamId: [{ week, hasX, opp, me, them, res }] }, avgTd, avgQbPts, weekAvg: { week: TDs } } */
  function season(log) {
    const games = {}, weeks = [], xWeeks = [], weekAvg = {}, weekPts = {};
    const sides = [];
    Object.entries(log?.weeks || {}).forEach(([w, wk]) => {
      if (!wk.final) return;
      const week = Number(w);
      weeks.push(week);
      if (wk.x) xWeeks.push(week);
      const s = {};
      Object.entries(wk.teams).forEach(([id, t]) => { s[id] = side(t); sides.push(s[id]); });
      weekAvg[week] = sum(Object.values(s), (x) => x.td) / Object.keys(s).length;
      weekPts[week] = Object.values(s).map((x) => x.pts);
      Object.entries(wk.teams).forEach(([id, t]) => {
        const them = s[t.opp];
        if (!them) return;
        (games[id] = games[id] || []).push({ week, hasX: !!wk.x, opp: t.opp, me: s[id], them, res: result(s[id].pts, them.pts) });
      });
    });
    const byWeek = (a, b) => a - b;
    Object.values(games).forEach((g) => g.sort((a, b) => a.week - b.week));
    const teams = Object.keys(games).length || 1;
    return {
      season: log?.season, weeks: weeks.sort(byWeek), xWeeks: xWeeks.sort(byWeek), games, weekAvg, weekPts,
      avgTd: sum(sides, (x) => x.td) / teams,
      avgQbPts: sides.length ? sum(sides, (x) => x.qbPts) / sides.length : 0,
    };
  }

  const eachTeam = (s, fn) => Object.entries(s.games).map(([id, g]) => ({ id: Number(id), games: g.length, record: record(g.map((x) => x.res)), ...fn(g) }));

  function tdTable(s) {
    return eachTeam(s, (g) => {
      const gx = g.filter((x) => x.hasX);   // luck only where expected TDs are in
      const x = sum(gx, (q) => q.me.x), xAgainst = sum(gx, (q) => q.them.x);
      const luckFor = sum(gx, (q) => q.me.td) - x, luckAgainst = sum(gx, (q) => q.them.td) - xAgainst;
      return {
        td: sum(g, (q) => q.me.td), against: sum(g, (q) => q.them.td), x, xAgainst,
        luckFor, luckAgainst, net: luckFor - luckAgainst,
        big: g.filter((q) => q.me.td >= BIG_WEEK).length, bigAgainst: g.filter((q) => q.them.td >= BIG_WEEK).length,
      };
    });
  }

  function shape(s) {
    const one = (g, k) => ({
      nukes: sum(g, (q) => q[k].nukes.length), qbNukes: sum(g, (q) => q[k].nukes.filter((p) => p.qb).length),
      scorers: sum(g, (q) => q[k].scorers), many: g.filter((q) => q[k].scorers >= MANY).length,
    });
    return eachTeam(s, (g) => ({ own: one(g, 'me'), opp: one(g, 'them') }));
  }

  // Replay every game with an adjusted score for each side; flips = games whose result changes.
  function replay(g, adjust) {
    const games = g.map((q) => {
      const a = adjust(q.me), b = adjust(q.them);
      return { week: q.week, opp: q.opp, from: q.res, to: result(a, b), pts: q.me.pts, oppPts: q.them.pts, adj: a, oppAdj: b, game: q };
    });
    return { record: record(games.map((x) => x.to)), flips: games.filter((x) => x.from !== x.to) };
  }

  function withoutNukes(s) {
    return eachTeam(s, (g) => {
      const r = replay(g, (x) => x.pts - TD_PTS * x.nukeTd);
      return {
        td: sum(g, (q) => q.me.td), against: sum(g, (q) => q.them.td),
        tdLeft: sum(g, (q) => q.me.td - q.me.nukeTd), againstLeft: sum(g, (q) => q.them.td - q.them.nukeTd),
        newRecord: r.record, flips: r.flips,
      };
    });
  }

  function qbImpact(s) {
    const avg = s.avgQbPts;
    return eachTeam(s, (g) => {
      const gx = g.filter((x) => x.hasX);
      const td = sum(g, (q) => q.me.td), qbTd = sum(g, (q) => q.me.qbTd);
      return {
        qbTd, qbX: sum(gx, (q) => q.me.qbX), qbLuck: sum(gx, (q) => q.me.qbTd - q.me.qbX), ppg: sum(g, (q) => q.me.qbPts) / g.length,
        faceTd: sum(g, (q) => q.them.qbTd), facePpg: sum(g, (q) => q.them.qbPts) / g.length,
        share: td ? qbTd / td : 0, otherTd: td - qbTd,
        // Swap one QB for a league-average QB day: does the result change?
        carried: g.filter((q) => q.res === 'W' && result(q.me.pts - q.me.qbPts + avg, q.them.pts) === 'L'),
        beaten: g.filter((q) => q.res === 'L' && result(q.me.pts, q.them.pts - q.them.qbPts + avg) === 'W'),
        noQbRecord: replay(g, (x) => x.pts - x.qbPts).record,
        starters: new Set(g.flatMap((q) => q.me.starters.filter((p) => p.qb).map((p) => p.id))).size,
      };
    });
  }

  /** Best single legal swap: a benched player into a starter's slot. */
  function bestSwap(t) {
    let best = null;
    t.bench.forEach((b) => t.starters.forEach((st) => {
      const gain = b.pts - st.pts;
      if (b.elig.includes(st.slot) && gain > (best?.gain || 0)) best = { gain, in: b, out: st };
    }));
    return best;
  }

  function benchLuck(s) {
    return eachTeam(s, (g) => ({
      td: sum(g, (q) => q.me.benchTd), qbTd: sum(g, (q) => q.me.benchQbTd), against: sum(g, (q) => q.them.benchTd),
      pops: g.flatMap((q) => q.me.pops.map((p) => ({ week: q.week, ...p }))), popsAgainst: sum(g, (q) => q.them.pops.length),
      costly: g.filter((q) => q.res === 'L').map((q) => ({ week: q.week, opp: q.opp, margin: q.them.pts - q.me.pts, swap: bestSwap(q.me) }))
        .filter((c) => c.swap && c.swap.gain > c.margin + 0.005),
    }));
  }

  const median = (list) => {
    const a = list.slice().sort((x, y) => x - y), m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  };
  const winsOf = (r) => r.w + r.t / 2;

  function medianTable(s) {
    const rows = eachTeam(s, (g) => {
      const med = record(g.map((q) => result(q.me.pts, median(s.weekPts[q.week]))));
      return { pf: sum(g, (q) => q.me.pts), med };
    });
    rows.forEach((r) => { r.both = { w: r.record.w + r.med.w, l: r.record.l + r.med.l, t: r.record.t + r.med.t }; });
    const seed = (key, rec) => rows.slice().sort((a, b) => winsOf(rec(b)) - winsOf(rec(a)) || b.pf - a.pf).forEach((r, i) => { r[key] = i + 1; });
    seed('seed', (r) => r.record);
    seed('medSeed', (r) => r.both);
    return rows.sort((a, b) => a.medSeed - b.medSeed);
  }

  /** What kind of TD week it was. */
  function tag(t) {
    if (t.nukes.length) return t.scorers <= FEW ? 'solo' : 'nuke';
    return t.scorers >= MANY ? 'many' : t.scorers <= FEW ? 'quiet' : '';
  }

  function chances(p, odds) {
    const bins = odds[p.qb ? 'QB' : 'SKILL'];
    return bins.find((b) => b.to == null || (p.x || 0) <= b.to).p;
  }

  /** Chance of at least this many TDs, at least this many scorers, and any nuke. Teammates treated as independent. */
  function weekOdds(t, odds) {
    if (!odds) return null;
    let tds = [1], scorers = [1], noNuke = 1;
    const mix = (a, b) => {
      const out = Array(a.length + b.length - 1).fill(0);
      a.forEach((x, i) => b.forEach((y, j) => { out[i + j] += x * y; }));
      return out;
    };
    t.starters.forEach((p) => {
      const c = chances(p, odds);
      tds = mix(tds, c);
      scorers = mix(scorers, [c[0], 1 - c[0]]);
      noNuke *= c.slice(0, NUKE).reduce((a, b) => a + b, 0);
    });
    const tail = (d, k) => Math.min(1, d.slice(k).reduce((a, b) => a + b, 0));
    return { td: tail(tds, t.td), scorers: tail(scorers, t.scorers), nuke: 1 - noNuke };
  }

  /** 1 = most. Ties share the better rank. */
  const rankOf = (rows, get, id) => {
    const v = get(rows.find((r) => r.id === id));
    return 1 + rows.filter((r) => get(r) > v + 1e-9).length;
  };

  return { season, tdTable, shape, withoutNukes, qbImpact, benchLuck, medianTable, weekOdds, tag, rankOf, recordText, bestSwap, NUKE, MANY, BIG_WEEK };
});
