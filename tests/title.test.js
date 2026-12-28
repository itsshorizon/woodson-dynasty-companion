// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('path');
const T = require('../title-engine.js');
const V = require('../vault-engine.js');
const P = require('../push-engine.js');

const g = (week, home, hp, away, ap, winner = 'UNDECIDED', tier = 'WINNERS_BRACKET') => ({
  matchupPeriodId: week, playoffTierType: tier, winner,
  home: { teamId: home, totalPoints: hp }, away: away == null ? undefined : { teamId: away, totalPoints: ap },
});
const quarters = [g(15, 13, 154, null), g(15, 3, 172, null), g(15, 7, 139.8, 2, 114.7, 'HOME'), g(15, 1, 142.6, 5, 146.5, 'AWAY')];
const semis = (a = 'UNDECIDED', b = 'UNDECIDED') => [g(16, 13, 106.5, 7, 123.7, a), g(16, 3, 90, 5, 80, b)];
const third = g(17, 13, 200, 5, 100, 'HOME', 'WINNERS_CONSOLATION_LADDER');

test('nothing to show before the semifinals', () => {
  assert.equal(T.race([], 17), null);
  assert.equal(T.race(quarters, 17), null);
  assert.equal(T.race(semis(), null), null);
});

test('semifinals, then finalists even before ESPN posts the title game', () => {
  assert.equal(T.race([...quarters, ...semis()], 17).phase, 'semis');
  const one = T.race([...quarters, ...semis('AWAY')], 17);
  assert.deepEqual([one.phase, one.finalists], ['semis', [7]]);
  const both = T.race([...quarters, ...semis('AWAY', 'HOME')], 17);
  assert.deepEqual([both.phase, both.finalists, both.game], ['set', [7, 3], null]);
});

test('the champion comes from the title game, never the third-place game', () => {
  const s = [...quarters, ...semis('AWAY', 'HOME'), third];
  assert.equal(T.race([...s, g(17, 7, 100, 3, 90)], 17).phase, 'set');
  const r = T.race([...s, g(17, 7, 100, 3, 120, 'AWAY')], 17);
  assert.deepEqual([r.phase, r.champion, r.runnerUp], ['final', 3, 7]);
});

test('a tie ESPN has not broken crowns nobody', () => {
  assert.equal(T.race([...semis('AWAY', 'HOME'), g(17, 7, 100, 3, 100, 'TIE')], 17).champion, null);
});

test('the road lists byes and scores from the team’s side', () => {
  const s = [...quarters, ...semis('AWAY', 'HOME'), g(17, 7, 100, 3, 120, 'AWAY')];
  assert.deepEqual(T.road(s, 3), [
    { week: 15, bye: true }, { week: 16, opp: 5, pts: 90, oppPts: 80, won: true }, { week: 17, opp: 7, pts: 120, oppPts: 100, won: true },
  ]);
});

test('meetings count only decided games before the final', () => {
  const s = [g(3, 7, 90, 3, 80, 'HOME', 'NONE'), g(9, 3, 90, 7, 80, 'HOME', 'NONE'), g(10, 3, 90, 5, 80, 'HOME', 'NONE'), g(17, 7, 1, 3, 2, 'AWAY')];
  assert.deepEqual(T.meetings(s, 7, 3, 17), { a: 1, b: 1, games: 2 });
});

test('real history: one champion a year, and the season in play is left out', () => {
  const list = T.champions({ ...require('../history.json'), 2026: require('../data/seasons/2026.json') }, 2026, V.finish);
  assert.deepEqual(list.map((c) => [c.year, c.team]), [[2022, 'The Wise Woodsman'], [2023, 'NutzBurger B@llZack'], [2024, 'Spartan solutions'], [2025, 'Toe Guano']]);
  assert.ok(list.every((c) => c.memberId));
});

test('the league week stops at the title game', () => {
  assert.equal(T.leagueWeek({ scoringPeriodId: 16, status: { finalScoringPeriod: 17 } }), 16);
  assert.equal(T.leagueWeek({ scoringPeriodId: 18, status: { finalScoringPeriod: 17 } }), 17);
  assert.equal(T.leagueWeek({ scoringPeriodId: 9 }), 9);
  assert.equal(T.leagueWeek({}), 1);
});

test('mvp ignores the bench, and ordinals read right', () => {
  assert.equal(T.mvp([{ id: 1, slot: 'BE', pts: 40 }, { id: 2, slot: 'WR', pts: 30 }, { id: 3, slot: 'QB', pts: 20 }]).id, 2);
  assert.equal(T.mvp([]), null);
  assert.deepEqual([1, 2, 3, 4, 11, 22].map(T.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '22nd']);
});

test('title odds: each side of the bracket, and they always add up', () => {
  const beat = (a, b) => ({ '1-3': 0.6, '1-4': 0.7, '2-3': 0.4, '2-4': 0.5 }[`${a}-${b}`]);
  const o = T.titleOdds([[{ id: 1, p: 0.8 }, { id: 2, p: 0.2 }], [{ id: 3, p: 0.5 }, { id: 4, p: 0.5 }]], beat);
  const by = Object.fromEntries(o.map((t) => [t.id, +t.p.toFixed(4)]));
  assert.deepEqual(by, { 1: 0.52, 2: 0.09, 3: 0.22, 4: 0.17 });
  assert.deepEqual(o.map((t) => t.id), [1, 3, 4, 2]);
  const late = T.titleOdds([[{ id: 1, p: 1 }, { id: 2, p: 0 }], [{ id: 3, p: 0.5 }, { id: 4, p: 0.5 }]], beat);
  assert.deepEqual(late.map((t) => t.id), [1, 3, 4], 'a team that lost is off the list');
});

test('odds labels add up to 100 and never call it early', () => {
  assert.deepEqual(T.pctLabels([0.335, 0.335, 0.33]), ['34%', '33%', '33%']);
  assert.deepEqual(T.pctLabels([0.58, 0.42]), ['58%', '42%']);
  assert.deepEqual(T.pctLabels([0.999, 0.001]), ['>99%', '<1%']);
});

test('research odds follow the bracket: out is 0, and a champion is 100', () => {
  const sim = { 1: { playoffPct: 1, titlePct: 0.26, finalPct: 0.4 }, 7: { titlePct: 0.2 }, 3: { titlePct: 0.1 }, 13: { titlePct: 0.3 } };
  const sides = [[{ id: 7, p: 1 }, { id: 13, p: 0 }], [{ id: 3, p: 1 }]];
  const live = T.applyRace(sim, { champion: null }, sides, [{ id: 7, p: 0.665 }, { id: 3, p: 0.335 }]);
  assert.deepEqual([1, 7, 3, 13].map((id) => [live[id].finalPct, live[id].titleLabel]), [[0, '0%'], [1, '67%'], [1, '33%'], [0, '0%']]);
  assert.equal(live[1].playoffPct, 1, 'making the playoffs still counts');
  assert.equal(sim[1].titlePct, 0.26, 'the simulated numbers are left alone');
  const done = T.applyRace(sim, { champion: 3 }, [[{ id: 7, p: 1 }], [{ id: 3, p: 1 }]], [{ id: 3, p: 1 }]);
  assert.deepEqual([done[3].titleLabel, done[7].titleLabel, done[7].finalPct], ['100%', '0%', 1]);
});

test('final alerts: the title game gets its own words, other games keep theirs', () => {
  const n = (pts, oppPts, title) => P.finalNote({ me: 'A', opp: 'B', pts, oppPts, title }).title;
  assert.equal(n(100, 90, true), '🏆 You won the championship!');
  assert.equal(n(90, 100, true), '🥈 Final: runner-up');
  assert.equal(n(100, 90, false), '🏆 Final: you won!');
  assert.equal(n(90, 100, false), '📉 Final: tough loss');
  assert.equal(n(90, 90, true), '🤝 Final: a tie');
});

// functions/jobs.js with its cloud pieces swapped for fakes.
function loadJobs({ boxes, sent }) {
  const dir = path.join(__dirname, '..', 'functions');
  const fakes = {
    './lib/push-engine': P, './lib/league': require('../league.js'), './lib/activity-engine': {},
    './espn': { boxscores: async (w) => boxes[w] }, './send': { devices: async () => { if (boxes.down) throw new Error('down'); return []; }, deliver: async (db, ctx, item, opts) => { sent.push({ item, opts }); } },
  };
  const load = Module._load;
  Module._load = (id, parent, ...rest) => (parent && path.dirname(parent.filename) === dir && fakes[id] ? fakes[id] : load(id, parent, ...rest));
  try { delete require.cache[path.join(dir, 'jobs.js')]; return require(path.join(dir, 'jobs.js')); } finally { Module._load = load; }
}

test('the league hears about the champion once, by day, only when official', async () => {
  const sent = [], store = {};
  const db = { collection: () => ({ doc: (id) => ({ get: async () => ({ exists: id in store }), set: async (v) => { store[id] = v; } }) }) };
  const game = { title: true, home: { teamId: 7, score: 101.5 }, away: { teamId: 3, score: 120.25 }, winner: 'UNDECIDED' };
  const other = { title: false, home: { teamId: 1, score: 9 }, away: { teamId: 2, score: 8 }, winner: 'HOME' };
  const box = { matchups: [other, game] };
  const boxes = { 17: box };
  const jobs = loadJobs({ boxes, sent });
  const m = { week: 17, lastWeek: 17, teams: { 7: { name: 'Seven' }, 3: { name: 'Three' } } };
  await jobs.announceChampion(db, {}, m, box, 12);
  assert.equal(sent.length, 0, 'not official yet');
  game.winner = 'AWAY';
  await jobs.announceChampion(db, {}, { ...m, week: 16 }, box, 12);
  await jobs.announceChampion(db, {}, m, box, 3);
  assert.equal(sent.length, 0, 'wrong week, or the middle of the night');
  boxes.down = true;
  await assert.rejects(jobs.announceChampion(db, {}, m, box, 12));
  boxes.down = false;
  assert.equal(sent.length, 0, 'a failed device read leaves it for the next poll');
  // ESPN has moved to week 18 by the time this runs.
  await jobs.announceChampion(db, {}, { ...m, week: 18 }, { matchups: [] }, 12);
  await jobs.announceChampion(db, {}, m, box, 13);
  assert.equal(sent.length, 1);
  assert.match(sent[0].item.title, /Three are the \d{4} champions/);
  assert.match(sent[0].item.body, /120\.3 to 101\.5 over Seven/);
  assert.equal(sent[0].opts, undefined, 'goes to everyone');
});
