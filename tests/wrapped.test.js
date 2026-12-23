const test = require('node:test');
const assert = require('node:assert/strict');
const Story = require('../story-engine.js');
const Wrapped = require('../wrapped-engine.js');

// Four teams, 9 weeks. Team 1 goes LLL WWW WWW, always against the round robin.
function games(results = 'LLLWWWWWW') {
  const opp = [2, 3, 4], out = [];
  [...results].forEach((r, i) => {
    const o = opp[i % 3], [c, d] = [2, 3, 4].filter((x) => x !== o);
    out.push({ week: i + 1, a: 1, b: o, ap: r === 'W' ? 130 : 90, bp: r === 'W' ? 100 : 120 + i });
    out.push({ week: i + 1, a: c, b: d, ap: 110, bp: 105 });
  });
  return out;
}

test('build: record, points and place add up every week', () => {
  const s = Story.build(games());
  assert.equal(s.teams, 4);
  const last = s.logs[1].at(-1);
  assert.deepEqual([last.w, last.l, last.pf], [6, 3, 6 * 130 + 3 * 90]);
  s.weeks.forEach((w) => {
    assert.deepEqual(Object.values(s.logs).map((l) => l.find((g) => g.week === w).place).sort(), [1, 2, 3, 4]);
  });
});

test('place ties break on total points', () => {
  const s = Story.build([{ week: 1, a: 1, b: 2, ap: 100, bp: 90 }, { week: 1, a: 3, b: 4, ap: 120, bp: 95 }]);
  assert.deepEqual([3, 1, 4, 2].map((id) => s.logs[id][0].place), [1, 2, 3, 4]);
});

test('chapters cut where the results turn, cover every week, and find the turning point', () => {
  const s = Story.build(games()), log = s.logs[1], parts = Story.chapters(log, s);
  assert.deepEqual([parts[0].from, parts[0].to, parts[0].record, parts[0].mood], [1, 3, '0-3', 'bad']);
  assert.equal(parts.at(-1).to, 9);
  parts.slice(1).forEach((p, i) => assert.equal(p.from, parts[i].to + 1));
  assert.equal(Story.turningPoint(log, parts).game.week, 4);
});

test('short seasons and empty logs do not break the story', () => {
  const s = Story.build(games('WL'));
  assert.equal(Story.chapters(s.logs[1], s).length, 1);
  assert.deepEqual(Story.chapters([], s), []);
  assert.equal(Story.headline([]), '');
});

test('threads: streaks, snapped streaks and rematches', () => {
  const at = (r) => Story.threads(Story.build(games(r))).filter((t) => t.teams.includes(1)).map((t) => t.kind);
  assert.ok(at('LLLWWW').includes('streak'));
  assert.ok(at('LLLW').includes('streak-over'));
  assert.ok(at('LLLW').includes('rematch'));
  assert.ok(!at('LW').includes('streak'));
});

test('playoffs: byes, round names and the epilogue', () => {
  const m = (week, h, a, winner, tier = 'WINNERS_BRACKET') => ({ matchupPeriodId: week, home: { teamId: h, totalPoints: 1 }, ...(a ? { away: { teamId: a, totalPoints: 2 } } : {}), winner, playoffTierType: tier });
  const b = Story.playoffs([m(15, 1, null, 'UNDECIDED'), m(15, 3, 4, 'AWAY'), m(15, 7, 8, 'HOME', 'LOSERS_CONSOLATION_LADDER'), m(16, 1, 4, 'UNDECIDED')], 14, 17);
  assert.deepEqual(b.rounds.map((r) => r.name), ['quarterfinal', 'semifinal']);
  assert.deepEqual(b.rounds[0].byes, [1]);
  assert.match(Story.epilogue(b, 3), /ended in the quarterfinal against Team 4/);
  assert.match(Story.epilogue(b, 1), /bye.*Next chapter: Team 4/);
  assert.equal(Story.epilogue(b, 7), 'No playoffs this time.');
});

test('team names ending in punctuation never double it', () => {
  assert.equal(Story.tidy('You beat Good Win Hunting.. Next: Beyond!. Done.'), 'You beat Good Win Hunting. Next: Beyond! Done.');
});

test('bestLineup fills fixed slots before flex and never beats itself', () => {
  const p = (slot, elig, pts) => ({ slot, elig, pts });
  const side = { starters: [p(2, [2, 23], 5), p(23, [4, 23], 10)], bench: [p(20, [2, 23], 20), p(20, [4, 23], 8)] };
  assert.equal(Wrapped.bestLineup(side), 30);
});

/* ---------- real season data ---------- */
const log = require('../data/td-log-2026.json');
const L = Wrapped.league({ log, weekly: require('../data/weekly.json').players, values: require('../data/values.json').players });

test('real season: totals agree with the scoreboard', () => {
  L.teams.forEach((t) => {
    const official = Object.values(log.weeks).filter((w) => w.final).reduce((s, w) => s + w.teams[t.id].pts, 0);
    assert.ok(Math.abs(t.pf - official) < 0.01);
    assert.ok(Math.abs(t.players.reduce((s, p) => s + p.pts, 0) - t.pf) < 0.5, `${t.id} starters add up`);
    assert.ok(t.eff > 0.5 && t.eff <= 1.0001);
  });
  const wins = L.teams.reduce((s, t) => s + t.record.w + t.record.t / 2, 0), exp = L.teams.reduce((s, t) => s + t.exp, 0);
  assert.ok(Math.abs(wins - exp) < 0.01, 'expected wins sum to real wins');
});

test('real season: every team gets its own season type and a full set of slides', () => {
  assert.equal(new Set(L.teams.map((t) => t.type.key)).size, L.teams.length);
  L.teams.forEach((x) => {
    const t = Wrapped.forTeam(L, x.id);
    assert.equal(t.leaders.length, t.games.length);
    assert.ok(t.mvp && t.lvp && t.rock && t.story.headline && t.story.chapters.length >= 1);
    assert.notEqual(t.mvp.id, t.lvp.id);
    assert.equal(t.draft, null);   // no picks passed in: the draft slides drop out
    assert.doesNotMatch(JSON.stringify(t.story), /undefined|NaN/);
  });
});
