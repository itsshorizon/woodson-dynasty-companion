/* ===========================================================
 * Playoff engine — pure helpers for the Clinch Scenarios card.
 * No DOM, no network: app.js passes in teams and ESPN schedule rows, and
 * tests run it under node (tests/playoff.test.js).
 *
 * Seeding: best record, then total points (league rule; divisions ignored).
 *
 *   remainingGames()   undecided regular-season games from the ESPN schedule
 *   clinchScenarios()  exact "clinches with" conditions per team, per tier
 *   simulate()         Monte Carlo playoff / bye / seed odds + likely brackets
 *   bracketFromSeeds() round-1 / semifinal pairings for a seed order
 *   playoffResults()   decided playoff games, for the final bracket
 *   streakOf()         current W/L streak
 * =========================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlayoffEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const SD = 25;          // one team's weekly score varies by ~25 pts
  const MAX_EXACT = 12;   // 2^12 outcomes; past that only odds are shown
  const MAX_PF_COMBOS = 20;

  function normCdf(z) {
    const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
    const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
    return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
  }

  const winsOf = (t) => (t.wins || 0) + 0.5 * (t.ties || 0);
  const gamesPlayed = (t) => (t.wins || 0) + (t.losses || 0) + (t.ties || 0);
  const avgOf = (t) => (gamesPlayed(t) ? t.pf / gamesPlayed(t) : 100);

  // Undecided regular-season games. Each: { week, home, away, homeProj, awayProj, homeWinProb }.
  // winProbs (optional): { 'week:home-away': homeWinProb } from the live scoreboard.
  function remainingGames(schedule, regularWeeks, winProbs = {}) {
    return (schedule || [])
      .filter((m) => m.matchupPeriodId <= regularWeeks && m.home && m.away
        && m.home.teamId != null && m.away.teamId != null
        && (m.winner === 'UNDECIDED' || !m.winner))
      .map((m) => {
        const proj = (s) => {
          const p = s.totalProjectedPointsLive ?? s.totalProjectedPoints;
          return p ? p : null;
        };
        const g = {
          week: m.matchupPeriodId, home: m.home.teamId, away: m.away.teamId,
          homeProj: proj(m.home), awayProj: proj(m.away),
        };
        const key = `${g.week}:${g.home}-${g.away}`;
        g.homeWinProb = winProbs[key] ?? null;
        return g;
      })
      .sort((a, b) => a.week - b.week);
  }

  // Fills projections (team season average when ESPN has none) and win probs.
  function prepGames(teams, games) {
    const byId = new Map(teams.map((t) => [t.id, t]));
    return games.map((g) => {
      const hp = g.homeProj ?? avgOf(byId.get(g.home) || {});
      const ap = g.awayProj ?? avgOf(byId.get(g.away) || {});
      const p = g.homeWinProb ?? normCdf((hp - ap) / (SD * Math.SQRT2));
      return { ...g, homeProj: hp, awayProj: ap, homeWinProb: Math.min(0.999, Math.max(0.001, p)) };
    });
  }

  // Expected points still to come, per team.
  function remainingProj(games) {
    const out = new Map();
    const add = (id, v) => out.set(id, (out.get(id) || 0) + v);
    games.forEach((g) => { add(g.home, g.homeProj); add(g.away, g.awayProj); });
    return out;
  }

  // Chance team a finishes ahead of team b in total points.
  function pfAheadProb(a, b, games) {
    const rem = remainingProj(games);
    const n = Math.max(1, ...[a.id, b.id].map((id) => games.filter((g) => g.home === id || g.away === id).length));
    const diff = (a.pf + (rem.get(a.id) || 0)) - (b.pf + (rem.get(b.id) || 0));
    return normCdf(diff / (SD * Math.SQRT2 * Math.sqrt(n)));
  }

  function combos(arr, k) {
    const out = [];
    const rec = (start, pick) => {
      if (out.length >= 5000) return;
      if (pick.length === k) { out.push(pick.slice()); return; }
      for (let i = start; i < arr.length; i++) { pick.push(arr[i]); rec(i + 1, pick); pick.pop(); }
    };
    rec(0, []);
    return out;
  }

  const bitCount = (x) => { let c = 0; while (x) { x &= x - 1; c++; } return c; };

  /* Exact clinch conditions.
   * Returns { exact, games, teams: { [id]: { bye: Tier, playoff: Tier } } } with
   *   Tier = { status: 'clinched'|'eliminated'|'alive', terms: Term[] }
   *   Term = { lits: Lit[], prob }  (all literals must hold; terms are OR'd)
   *   Lit  = { type: 'game', game, winner, loser } | { type: 'pf', team, lead }
   * 'pf' = finish ahead of that team in total points; lead = current PF gap (may be < 0).
   */
  function clinchScenarios({ teams, games, spots = 6, byes = 2 }) {
    const G = prepGames(teams, games);
    const nG = G.length;
    const result = { exact: nG <= MAX_EXACT, games: G, teams: {} };
    const idx = new Map(teams.map((t, i) => [t.id, i]));
    const base = teams.map(winsOf);
    const nMask = nG <= MAX_EXACT ? 1 << nG : 0;
    const full = nMask - 1;

    if (!result.exact) {
      // Too many outcomes to list. Conservative status only: clinched if in
      // even when losing out while everyone else wins out; eliminated if out
      // even when winning out while everyone else loses out.
      const left = new Map(teams.map((t) => [t.id, 0]));
      G.forEach((g) => { left.set(g.home, left.get(g.home) + 1); left.set(g.away, left.get(g.away) + 1); });
      teams.forEach((t, i) => {
        const tier = (K) => {
          const worstAbove = teams.filter((x, j) => j !== i && base[j] + left.get(x.id) >= base[i]).length;
          const bestAbove = teams.filter((x, j) => j !== i && base[j] > base[i] + left.get(t.id)).length;
          return { status: worstAbove < K ? 'clinched' : bestAbove >= K ? 'eliminated' : 'alive', terms: [] };
        };
        result.teams[t.id] = { bye: tier(byes), playoff: tier(spots) };
      });
      return result;
    }

    // Final wins for every outcome. Bit g set = home team won game g.
    const winsByMask = new Array(nMask);
    for (let m = 0; m < nMask; m++) {
      const w = base.slice();
      for (let g = 0; g < nG; g++) {
        const winner = (m >> g) & 1 ? G[g].home : G[g].away;
        w[idx.get(winner)] += 1;
      }
      winsByMask[m] = w;
    }
    const maskProb = new Float64Array(nMask);
    for (let m = 0; m < nMask; m++) {
      let p = 1;
      for (let g = 0; g < nG; g++) p *= (m >> g) & 1 ? G[g].homeWinProb : 1 - G[g].homeWinProb;
      maskProb[m] = p;
    }

    teams.forEach((T, ti) => {
      // R: teams that can finish tied with T on wins (only they need a PF literal).
      const R = [];
      teams.forEach((x, xi) => {
        if (xi === ti) return;
        for (let m = 0; m < nMask; m++) if (winsByMask[m][xi] === winsByMask[m][ti]) { R.push(xi); return; }
      });
      const rBit = new Map(R.map((xi, b) => [xi, 1 << b]));
      const leadOf = (xi) => T.pf - teams[xi].pf;
      const pfProb = R.map((xi) => pfAheadProb(T, teams[xi], G));

      const aboveCount = (m, p) => {
        const w = winsByMask[m];
        let c = 0;
        for (let xi = 0; xi < teams.length; xi++) {
          if (xi === ti) continue;
          if (w[xi] > w[ti]) c++;
          else if (w[xi] === w[ti] && !(p & rBit.get(xi))) c++;
        }
        return c;
      };

      const tierFor = (K) => {
        let allIn = true, allOut = true;
        const allP = (1 << R.length) - 1;
        for (let m = 0; m < nMask; m++) {
          if (aboveCount(m, 0) >= K) allIn = false;
          if (aboveCount(m, allP) < K) allOut = false;
        }
        if (allIn) return { status: 'clinched', terms: [] };
        if (allOut) return { status: 'eliminated', terms: [] };

        // Seeds: each outcome with the fewest PF wins it needs.
        const seeds = [];
        for (let m = 0; m < nMask; m++) {
          const w = winsByMask[m];
          let above = 0;
          const tied = [];
          for (let xi = 0; xi < teams.length; xi++) {
            if (xi === ti) continue;
            if (w[xi] > w[ti]) above++;
            else if (w[xi] === w[ti]) tied.push(xi);
          }
          if (above >= K) continue;
          const slack = K - 1 - above;
          const need = tied.length - slack;
          if (need <= 0) { seeds.push({ m, p: 0, prob: maskProb[m] }); continue; }
          // Prefer the tied teams T is furthest ahead of.
          tied.sort((a, b) => leadOf(b) - leadOf(a));
          combos(tied, need).slice(0, MAX_PF_COMBOS).forEach((set) => {
            let p = 0, pr = maskProb[m];
            set.forEach((xi) => { p |= rBit.get(xi); pr *= pfProb[R.indexOf(xi)]; });
            seeds.push({ m, p, prob: pr });
          });
        }
        seeds.sort((a, b) => b.prob - a.prob);

        // A term (care, val, pReq) holds if T clinches in every outcome that
        // matches it. Unlisted PF races are assumed lost (worst case).
        const valid = (care, val, pReq) => {
          const free = full & ~care;
          let s = free;
          for (;;) {
            if (aboveCount((val & care) | s, pReq) >= K) return false;
            if (s === 0) return true;
            s = (s - 1) & free;
          }
        };
        const covers = (t, sd) => (sd.m & t.care) === t.val && (sd.p & t.pReq) === t.pReq;

        // Drop order: PF literals, other games, then T's own games last.
        const ownGames = [], otherGames = [];
        for (let g = 0; g < nG; g++) (G[g].home === T.id || G[g].away === T.id ? ownGames : otherGames).push(g);

        const found = [];
        seeds.forEach((sd) => {
          if (found.some((t) => covers(t, sd))) return;
          let care = full, val = sd.m, pReq = sd.p;
          for (let b = 0; b < R.length; b++) {
            if (!(pReq & (1 << b))) continue;
            if (valid(care, val, pReq & ~(1 << b))) pReq &= ~(1 << b);
          }
          [...otherGames, ...ownGames].forEach((g) => {
            const bit = 1 << g;
            if (valid(care & ~bit, val & ~bit, pReq)) { care &= ~bit; val &= ~bit; }
          });
          found.push({ care, val: val & care, pReq });
        });

        // Greedy cover: drop terms the others already cover.
        const left = new Set(seeds.map((_, i) => i));
        const chosen = [];
        while (left.size) {
          let best = null, bestN = 0;
          found.forEach((t) => {
            if (chosen.includes(t)) return;
            let n = 0;
            left.forEach((i) => { if (covers(t, seeds[i])) n++; });
            if (n > bestN) { bestN = n; best = t; }
          });
          if (!best) break;
          chosen.push(best);
          [...left].forEach((i) => { if (covers(best, seeds[i])) left.delete(i); });
        }

        const terms = chosen.map((t) => {
          const lits = [];
          let prob = 1;
          [...ownGames, ...otherGames].forEach((g) => {
            if (!(t.care & (1 << g))) return;
            const homeWon = !!(t.val & (1 << g));
            const winner = homeWon ? G[g].home : G[g].away;
            const loser = homeWon ? G[g].away : G[g].home;
            prob *= homeWon ? G[g].homeWinProb : 1 - G[g].homeWinProb;
            lits.push({ type: 'game', game: g, week: G[g].week, winner, loser });
          });
          R.forEach((xi, b) => {
            if (!(t.pReq & (1 << b))) return;
            prob *= pfProb[b];
            lits.push({ type: 'pf', team: teams[xi].id, lead: Math.round(leadOf(xi) * 100) / 100, ahead: true, prob: pfProb[b] });
          });
          return { lits, prob };
        });
        terms.sort((a, b) => a.lits.length - b.lits.length || b.prob - a.prob);
        return { status: 'alive', terms };
      };

      result.teams[T.id] = { bye: tierFor(byes), playoff: tierFor(spots) };
    });
    return result;
  }

  // Deterministic RNG so the odds don't flicker between renders.
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Seed order (team ids) for final wins/pf maps.
  function seedOrder(teams, wins, pf) {
    return teams.map((t) => t.id).sort((a, b) => wins.get(b) - wins.get(a) || pf.get(b) - pf.get(a));
  }

  /* Monte Carlo odds. force: { [gameIndex]: winnerTeamId } pins results.
   * Returns { n, teams: { [id]: { playoff, bye, seeds: [p1..pSpots] } }, brackets: [{ seeds, pct }] } */
  function simulate({ teams, games, spots = 6, byes = 2, n = 10000, seed = 1, force = {} }) {
    const G = prepGames(teams, games);
    const rand = mulberry32(seed);
    const gauss = () => {
      let u = 0, v = 0;
      while (u === 0) u = rand();
      while (v === 0) v = rand();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    };
    const out = {};
    teams.forEach((t) => { out[t.id] = { playoff: 0, bye: 0, seeds: new Array(spots).fill(0) }; });
    const brackets = new Map();
    for (let s = 0; s < n; s++) {
      const wins = new Map(teams.map((t) => [t.id, winsOf(t)]));
      const pf = new Map(teams.map((t) => [t.id, t.pf]));
      G.forEach((g, gi) => {
        let hs = g.homeProj + gauss() * SD, as = g.awayProj + gauss() * SD;
        const f = force[gi];
        if (f != null && ((f === g.home) !== (hs > as))) [hs, as] = [as, hs];
        pf.set(g.home, pf.get(g.home) + hs);
        pf.set(g.away, pf.get(g.away) + as);
        const w = hs > as ? g.home : g.away;
        wins.set(w, wins.get(w) + 1);
      });
      const order = seedOrder(teams, wins, pf);
      for (let i = 0; i < spots && i < order.length; i++) {
        const o = out[order[i]];
        o.playoff++; o.seeds[i]++;
        if (i < byes) o.bye++;
      }
      const key = order.slice(0, spots).join(',');
      brackets.set(key, (brackets.get(key) || 0) + 1);
    }
    Object.values(out).forEach((o) => {
      o.playoff /= n; o.bye /= n; o.seeds = o.seeds.map((c) => c / n);
    });
    const top = [...brackets.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([k, c]) => ({ seeds: k.split(',').map(Number), pct: c / n }));
    return { n, teams: out, brackets: top };
  }

  /* Pairings for a seed list (team ids, best first).
   * 6 teams / 2 byes: R1 3v6, 4v5; semis 1 vs W(4v5), 2 vs W(3v6). */
  function bracketFromSeeds(seeds, byes = 2) {
    const s = seeds.map((id, i) => ({ id, seed: i + 1 }));
    const byeTeams = s.slice(0, byes);
    const rest = s.slice(byes);
    const round1 = [];
    for (let i = 0; i < Math.floor(rest.length / 2); i++) round1.push([rest[i], rest[rest.length - 1 - i]]);
    // Top seed meets the lowest-seeded round-1 game.
    const semis = byeTeams.map((t, i) => ({ team: t, vsGame: round1.length - 1 - i }));
    return { byes: byeTeams, round1, semis };
  }

  // Decided playoff-round games: Map 'a-b' (sorted ids) -> winner id.
  function playoffResults(schedule, regularWeeks) {
    const out = new Map();
    (schedule || []).forEach((m) => {
      if (m.matchupPeriodId <= regularWeeks || !m.home || !m.away) return;
      if (m.winner !== 'HOME' && m.winner !== 'AWAY') return;
      const a = m.home.teamId, b = m.away.teamId;
      out.set([a, b].sort((x, y) => x - y).join('-'), m.winner === 'HOME' ? a : b);
    });
    return out;
  }

  // { type: 'W'|'L'|'T', n } from decided regular-season games.
  function streakOf(schedule, teamId, regularWeeks = Infinity) {
    const games = (schedule || [])
      .filter((m) => m.matchupPeriodId <= regularWeeks && m.home && m.away
        && (m.home.teamId === teamId || m.away.teamId === teamId)
        && ['HOME', 'AWAY', 'TIE'].includes(m.winner))
      .sort((a, b) => b.matchupPeriodId - a.matchupPeriodId);
    let type = null, n = 0;
    for (const m of games) {
      const r = m.winner === 'TIE' ? 'T' : ((m.winner === 'HOME') === (m.home.teamId === teamId) ? 'W' : 'L');
      if (type == null) type = r;
      if (r !== type) break;
      n++;
    }
    return type ? { type, n } : null;
  }

  /* Paths to one exact seed (or to missing the playoffs: seed = spots + 1).
   * Unlike clinching, landing an exact seed can need T to finish BEHIND a
   * tied team on points, so PF literals carry ahead: true/false.
   * Returns null when too many games are left to enumerate, else
   *   { status: 'locked'|'impossible'|'possible', terms: Term[] }
   * with the same Term/Lit shapes as clinchScenarios (pf lits add `ahead`). */
  function seedScenarios({ teams, games, teamId, seed, spots = 6 }) {
    const G = prepGames(teams, games);
    const nG = G.length;
    if (nG > MAX_EXACT) return null;
    const ti = teams.findIndex((t) => t.id === teamId);
    if (ti < 0) return null;
    const T = teams[ti];
    // Allowed range for the number of teams finishing above T.
    const lo = seed > spots ? spots : seed - 1;
    const hi = seed > spots ? teams.length - 1 : seed - 1;
    const base = teams.map(winsOf);
    const idx = new Map(teams.map((t, i) => [t.id, i]));
    const nMask = 1 << nG, full = nMask - 1;

    const winsByMask = new Array(nMask);
    const maskProb = new Float64Array(nMask);
    for (let m = 0; m < nMask; m++) {
      const w = base.slice();
      let p = 1;
      for (let g = 0; g < nG; g++) {
        const home = (m >> g) & 1;
        w[idx.get(home ? G[g].home : G[g].away)] += 1;
        p *= home ? G[g].homeWinProb : 1 - G[g].homeWinProb;
      }
      winsByMask[m] = w;
      maskProb[m] = p;
    }

    const R = [];
    teams.forEach((x, xi) => {
      if (xi === ti) return;
      for (let m = 0; m < nMask; m++) if (winsByMask[m][xi] === winsByMask[m][ti]) { R.push(xi); return; }
    });
    const rBit = new Map(R.map((xi, b) => [xi, 1 << b]));
    const fullP = (1 << R.length) - 1;
    const pfProb = R.map((xi) => pfAheadProb(T, teams[xi], G));
    const leadOf = (xi) => T.pf - teams[xi].pf;

    // p bit set = T finishes ahead of that team on points.
    const above = (m, p) => {
      const w = winsByMask[m];
      let c = 0;
      for (let xi = 0; xi < teams.length; xi++) {
        if (xi === ti) continue;
        if (w[xi] > w[ti] || (w[xi] === w[ti] && !(p & rBit.get(xi)))) c++;
      }
      return c;
    };
    const ok = (m, p) => { const a = above(m, p); return a >= lo && a <= hi; };

    // Status over every outcome and every points finish.
    let any = false, all = true;
    for (let m = 0; m < nMask && (all || !any); m++) {
      for (let p = 0; p <= fullP; p++) {
        if (ok(m, p)) any = true; else all = false;
        if (any && !all) break;
      }
    }
    if (!any) return { status: 'impossible', terms: [] };
    if (all) return { status: 'locked', terms: [] };

    // Seeds: each outcome, with the points finishes against tied teams it needs.
    const seeds = [];
    for (let m = 0; m < nMask; m++) {
      const w = winsByMask[m];
      let a = 0;
      const tied = [];
      for (let xi = 0; xi < teams.length; xi++) {
        if (xi === ti) continue;
        if (w[xi] > w[ti]) a++;
        else if (w[xi] === w[ti]) tied.push(xi);
      }
      const kLo = Math.max(0, lo - a), kHi = Math.min(tied.length, hi - a);
      if (kLo > kHi) continue;
      const pCare = tied.reduce((acc, xi) => acc | rBit.get(xi), 0);
      // k tied teams finish ahead of T; prefer the ones T trails most.
      tied.sort((x, y) => leadOf(x) - leadOf(y));
      let made = 0;
      for (let k = kLo; k <= kHi && made < MAX_PF_COMBOS; k++) {
        combos(tied, k).slice(0, MAX_PF_COMBOS - made).forEach((beatT) => {
          made++;
          let pVal = pCare, pr = maskProb[m];
          tied.forEach((xi) => {
            const b = R.indexOf(xi);
            if (beatT.includes(xi)) { pVal &= ~rBit.get(xi); pr *= 1 - pfProb[b]; } else pr *= pfProb[b];
          });
          seeds.push({ m, pCare, pVal, prob: pr });
        });
      }
    }
    seeds.sort((a, b) => b.prob - a.prob);

    // A term holds if every outcome and points finish it allows lands the seed.
    const valid = (care, val, pCare, pVal) => {
      const free = full & ~care, pFree = fullP & ~pCare;
      let s = free;
      for (;;) {
        let q = pFree;
        for (;;) {
          if (!ok((val & care) | s, (pVal & pCare) | q)) return false;
          if (q === 0) break;
          q = (q - 1) & pFree;
        }
        if (s === 0) return true;
        s = (s - 1) & free;
      }
    };
    const covers = (t, sd) => (sd.m & t.care) === t.val
      && (t.pCare & ~sd.pCare) === 0 && (sd.pVal & t.pCare) === t.pVal;

    const ownGames = [], otherGames = [];
    for (let g = 0; g < nG; g++) (G[g].home === T.id || G[g].away === T.id ? ownGames : otherGames).push(g);

    const found = [];
    seeds.forEach((sd) => {
      if (found.some((t) => covers(t, sd))) return;
      let care = full, val = sd.m, pCare = sd.pCare, pVal = sd.pVal;
      for (let b = 0; b < R.length; b++) {
        const bit = 1 << b;
        if (!(pCare & bit)) continue;
        if (valid(care, val, pCare & ~bit, pVal & ~bit)) { pCare &= ~bit; pVal &= ~bit; }
      }
      [...otherGames, ...ownGames].forEach((g) => {
        const bit = 1 << g;
        if (valid(care & ~bit, val & ~bit, pCare, pVal)) { care &= ~bit; val &= ~bit; }
      });
      found.push({ care, val: val & care, pCare, pVal: pVal & pCare });
    });

    const left = new Set(seeds.map((_, i) => i));
    const chosen = [];
    while (left.size) {
      let best = null, bestN = 0;
      found.forEach((t) => {
        if (chosen.includes(t)) return;
        let n = 0;
        left.forEach((i) => { if (covers(t, seeds[i])) n++; });
        if (n > bestN) { bestN = n; best = t; }
      });
      if (!best) break;
      chosen.push(best);
      [...left].forEach((i) => { if (covers(best, seeds[i])) left.delete(i); });
    }

    const terms = chosen.map((t) => {
      const lits = [];
      let prob = 1;
      [...ownGames, ...otherGames].forEach((g) => {
        if (!(t.care & (1 << g))) return;
        const homeWon = !!(t.val & (1 << g));
        prob *= homeWon ? G[g].homeWinProb : 1 - G[g].homeWinProb;
        lits.push({ type: 'game', game: g, week: G[g].week,
          winner: homeWon ? G[g].home : G[g].away, loser: homeWon ? G[g].away : G[g].home });
      });
      R.forEach((xi, b) => {
        if (!(t.pCare & (1 << b))) return;
        const ahead = !!(t.pVal & (1 << b));
        prob *= ahead ? pfProb[b] : 1 - pfProb[b];
        lits.push({ type: 'pf', team: teams[xi].id, lead: Math.round(leadOf(xi) * 100) / 100, ahead, prob: ahead ? pfProb[b] : 1 - pfProb[b] });
      });
      return { lits, prob };
    });
    terms.sort((a, b) => a.lits.length - b.lits.length || b.prob - a.prob);
    return { status: 'possible', terms };
  }

  return { SD, MAX_EXACT, normCdf, remainingGames, prepGames, clinchScenarios, seedScenarios, simulate, bracketFromSeeds, playoffResults, streakOf, pfAheadProb };
});
