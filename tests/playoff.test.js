// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../playoff-engine.js');
const wk14 = require('./fixtures-wk14-2026.json');

const T = (id, wins, losses, pf) => ({ id, name: `T${id}`, wins, losses, ties: 0, pf });
const G = (home, away, homeWinProb = 0.5) => ({ week: 10, home, away, homeProj: 100, awayProj: 100, homeWinProb });

// Does T clinch tier K given final W/L (winners by game index) and which
// PF races T wins? Brute-force reference for the simplifier.
function ranksIn(teams, games, winners, aheadOf, tId, K) {
  const w = new Map(teams.map((t) => [t.id, t.wins]));
  winners.forEach((id) => w.set(id, w.get(id) + 1));
  let above = 0;
  teams.forEach((x) => {
    if (x.id === tId) return;
    if (w.get(x.id) > w.get(tId)) above++;
    else if (w.get(x.id) === w.get(tId) && !aheadOf.has(x.id)) above++;
  });
  return above < K;
}

// Every outcome a term allows (unlisted PF races lost) must clinch.
function assertTermsSound(teams, games, res, K, tier) {
  const n = games.length;
  teams.forEach((t) => {
    res.teams[t.id][tier].terms.forEach((term) => {
      const ahead = new Set(term.lits.filter((l) => l.type === 'pf').map((l) => l.team));
      for (let m = 0; m < 1 << n; m++) {
        const winners = games.map((g, i) => ((m >> i) & 1 ? g.home : g.away));
        const ok = term.lits.every((l) => l.type !== 'game' || winners[l.game] === l.winner);
        if (!ok) continue;
        assert.ok(ranksIn(teams, games, winners, ahead, t.id, K), `term for ${t.id} ${tier} fails at mask ${m}`);
      }
    });
  });
}

test('clinched, eliminated and win-and-in', () => {
  const teams = [T(1, 8, 2, 1000), T(2, 6, 4, 900), T(3, 5, 5, 950), T(4, 2, 8, 800)];
  const games = [G(1, 4), G(2, 3)];
  const r = P.clinchScenarios({ teams, games, spots: 2, byes: 1 });
  assert.equal(r.teams[1].bye.status, 'clinched');
  assert.equal(r.teams[4].playoff.status, 'eliminated');
  // T2 is in with a win (7 > T3's max 6); with a loss T2/T3 tie at 6-5 and T3 leads on PF.
  const t2 = r.teams[2].playoff;
  assert.equal(t2.status, 'alive');
  assert.deepEqual(t2.terms[0].lits.map((l) => [l.type, l.winner]), [['game', 2]]);
  const pfTerm = t2.terms.find((x) => x.lits.some((l) => l.type === 'pf'));
  assert.ok(pfTerm, 'a stay-ahead-in-points path exists');
  assert.equal(pfTerm.lits.find((l) => l.type === 'pf').lead, -50);
  assertTermsSound(teams, games, r, 2, 'playoff');
});

test('win OR other team loses', () => {
  // T2 (6-4) vs T3 (5-5) for the last spot; they don't play each other.
  const teams = [T(1, 9, 1, 1000), T(2, 6, 4, 1000), T(3, 5, 5, 900), T(4, 3, 7, 800), T(5, 2, 8, 700), T(6, 2, 8, 700)];
  const games = [G(2, 4), G(3, 5), G(1, 6)];
  const r = P.clinchScenarios({ teams, games, spots: 2, byes: 1 });
  const lits = r.teams[2].playoff.terms.map((t) => t.lits.map((l) => `${l.type}:${l.winner ?? l.team}`).join('+'));
  assert.ok(lits.includes('game:2'), 'Win');
  assert.ok(lits.includes('game:5'), 'T3 loss');
  assertTermsSound(teams, games, r, 2, 'playoff');
});

test('week 14 2026: every listed condition really clinches', () => {
  const r = P.clinchScenarios({ teams: wk14.teams, games: wk14.games, spots: 6, byes: 2 });
  assert.equal(r.exact, true);
  assertTermsSound(wk14.teams, wk14.games, r, 2, 'bye');
  assertTermsSound(wk14.teams, wk14.games, r, 6, 'playoff');
  // Tuten (9-4) and Dog Team (9-4) are in; the 3-10 team is out.
  assert.equal(r.teams[3].playoff.status, 'clinched');
  assert.equal(r.teams[13].playoff.status, 'clinched');
  assert.equal(r.teams[9].playoff.status, 'eliminated');
  // Dog Team clinches the bye with a win alone.
  assert.ok(r.teams[13].bye.terms.some((t) => t.lits.length === 1 && t.lits[0].winner === 13));
  // No term is a superset of another.
  Object.values(r.teams).forEach(({ bye, playoff }) => [bye, playoff].forEach((tier) => {
    const keys = tier.terms.map((t) => new Set(t.lits.map((l) => JSON.stringify(l))));
    keys.forEach((a, i) => keys.forEach((b, j) => {
      if (i !== j) assert.ok(![...b].every((x) => a.has(x)) || a.size === b.size && i < j, 'redundant term');
    }));
  }));
});

test('simulate: odds add up, clinched = 100%, deterministic', () => {
  const opts = { teams: wk14.teams, games: wk14.games, spots: 6, byes: 2, n: 3000 };
  const a = P.simulate(opts), b = P.simulate(opts);
  assert.deepEqual(a, b);
  for (let s = 0; s < 6; s++) {
    const sum = Object.values(a.teams).reduce((acc, t) => acc + t.seeds[s], 0);
    assert.ok(Math.abs(sum - 1) < 1e-9);
  }
  assert.equal(a.teams[3].playoff, 1);
  assert.equal(a.teams[9].playoff, 0);
  assert.ok(a.brackets.length >= 1 && a.brackets[0].seeds.length === 6);
  // Forcing a game's winner is respected.
  const f = P.simulate({ ...opts, force: { 0: 1 } });
  assert.ok(f.teams[1].playoff >= a.teams[1].playoff);
});

test('bracketFromSeeds: 1 meets the 4/5 winner, 2 meets the 3/6 winner', () => {
  const b = P.bracketFromSeeds([11, 12, 13, 14, 15, 16], 2);
  assert.deepEqual(b.byes.map((t) => t.seed), [1, 2]);
  assert.deepEqual(b.round1.map((g) => g.map((t) => t.seed)), [[3, 6], [4, 5]]);
  assert.deepEqual(b.semis.map((s) => [s.team.seed, b.round1[s.vsGame].map((t) => t.seed)]), [[1, [4, 5]], [2, [3, 6]]]);
});

test('streakOf', () => {
  const sched = [
    { matchupPeriodId: 1, home: { teamId: 1 }, away: { teamId: 2 }, winner: 'AWAY' },
    { matchupPeriodId: 2, home: { teamId: 1 }, away: { teamId: 3 }, winner: 'HOME' },
    { matchupPeriodId: 3, home: { teamId: 4 }, away: { teamId: 1 }, winner: 'AWAY' },
    { matchupPeriodId: 4, home: { teamId: 1 }, away: { teamId: 5 }, winner: 'UNDECIDED' },
  ];
  assert.deepEqual(P.streakOf(sched, 1), { type: 'W', n: 2 });
});

// Brute-force reference for exact seeds: rank given winners and a points
// finish (aheadOf = teams T beats on points; everyone else tied beats T).
function rankOf(teams, winners, aheadOf, tId) {
  const w = new Map(teams.map((t) => [t.id, t.wins]));
  winners.forEach((id) => w.set(id, w.get(id) + 1));
  let above = 0;
  teams.forEach((x) => {
    if (x.id === tId) return;
    if (w.get(x.id) > w.get(tId) || (w.get(x.id) === w.get(tId) && !aheadOf.has(x.id))) above++;
  });
  return above + 1;
}

test('seedScenarios: every path lands that exact seed, whatever else happens', () => {
  const { teams, games } = wk14;
  const n = games.length;
  const others = (tId) => teams.filter((t) => t.id !== tId).map((t) => t.id);
  [1, 2, 7, 13].forEach((tId) => {
    for (let seed = 1; seed <= 7; seed++) {
      const r = P.seedScenarios({ teams, games, teamId: tId, seed, spots: 6 });
      const want = (rank) => (seed > 6 ? rank > 6 : rank === seed);
      // Status agrees with brute force over every game outcome and points finish.
      const ids = others(tId);
      let any = false, all = true;
      for (let m = 0; m < 1 << n; m++) {
        const winners = games.map((g, i) => ((m >> i) & 1 ? g.home : g.away));
        for (let p = 0; p < 1 << ids.length; p++) {
          const ahead = new Set(ids.filter((_, b) => (p >> b) & 1));
          if (want(rankOf(teams, winners, ahead, tId))) any = true; else all = false;
        }
      }
      assert.equal(r.status, !any ? 'impossible' : all ? 'locked' : 'possible', `team ${tId} seed ${seed}`);
      // Each term: every allowed outcome and points finish lands the seed.
      r.terms.forEach((term) => {
        const need = term.lits.filter((l) => l.type === 'pf');
        for (let m = 0; m < 1 << n; m++) {
          const winners = games.map((g, i) => ((m >> i) & 1 ? g.home : g.away));
          if (!term.lits.every((l) => l.type !== 'game' || winners[l.game] === l.winner)) continue;
          for (let p = 0; p < 1 << ids.length; p++) {
            const ahead = new Set(ids.filter((_, b) => (p >> b) & 1));
            if (!need.every((l) => ahead.has(l.team) === l.ahead)) continue;
            assert.ok(want(rankOf(teams, winners, ahead, tId)), `team ${tId} seed ${seed} term fails at mask ${m}`);
          }
        }
      });
    }
  });
});

test('seedScenarios: the paths together cover every way to land the seed', () => {
  const { teams, games } = wk14;
  const n = games.length;
  const tId = 1, seed = 4;
  const r = P.seedScenarios({ teams, games, teamId: tId, seed, spots: 6 });
  const ids = teams.filter((t) => t.id !== tId).map((t) => t.id);
  for (let m = 0; m < 1 << n; m++) {
    const winners = games.map((g, i) => ((m >> i) & 1 ? g.home : g.away));
    // Only teams tied with T on wins matter; try T ahead of all, behind all.
    [new Set(ids), new Set()].forEach((ahead) => {
      if (rankOf(teams, winners, ahead, tId) !== seed) return;
      const hit = r.terms.some((term) => term.lits.every((l) => (l.type === 'game'
        ? winners[l.game] === l.winner : ahead.has(l.team) === l.ahead)));
      assert.ok(hit, `uncovered outcome ${m}`);
    });
  }
});
