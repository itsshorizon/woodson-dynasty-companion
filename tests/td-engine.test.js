// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../td-engine.js');
const { parseWeek } = require('../pipeline/build-td-log.js');
const ODDS = require('../data/td-odds.json');

let nextId = 1;
// [id, name, pos, slot, startSlots, points, TDs, expected TDs]
const P = (pos, slot, pts, td = 0, x = 0.5) => [nextId++, `P${nextId}`, pos, slot, { QB: [0], RB: [2, 23], WR: [4, 23], TE: [6, 23] }[pos], pts, td, x];
const BN = 20;
// A lineup of one QB and the given others; points come from the players.
const side = (opp, players) => ({ opp, pts: players.filter((p) => p[3] !== BN).reduce((s, p) => s + p[5], 0), p: players });
const wk = (teams, extra = {}) => ({ final: true, x: true, teams, ...extra });
const of = (rows, id) => rows.find((r) => r.id === id);
const solve = (weeks) => T.season({ season: 2026, weeks });

test('counts starters only, for and against', () => {
  const s = solve({ 1: wk({ 1: side(2, [P('QB', 0, 20, 2, 1.5), P('WR', 4, 15, 1), P('RB', BN, 30, 3)]), 2: side(1, [P('QB', 0, 10, 0, 1)]) }) });
  const me = of(T.tdTable(s), 1), them = of(T.tdTable(s), 2);
  assert.equal(me.td, 3);
  assert.equal(them.against, 3);
  assert.equal(me.net, (3 - 2) - (0 - 1));
  assert.equal(s.avgTd, 1.5);
  assert.equal(of(T.benchLuck(s), 1).td, 3);
});

test('net TD luck is zero-sum across the league', () => {
  const s = T.season(require('../data/td-log-2026.json'));
  assert.ok(Math.abs(T.tdTable(s).reduce((n, r) => n + r.net, 0)) < 1e-6);
});

test('unfinished weeks are ignored; weeks without expected TDs count TDs but not luck', () => {
  const game = () => ({ 1: side(2, [P('QB', 0, 20, 2, 1)]), 2: side(1, [P('QB', 0, 10, 1, 1)]) });
  const late = { 1: side(2, [P('QB', 0, 20, 4, null)]), 2: side(1, [P('QB', 0, 10, 0, null)]) };
  const s = solve({ 1: wk(game()), 2: wk(late, { x: false }), 3: wk(game(), { final: false }) });
  const me = of(T.tdTable(s), 1);
  assert.deepEqual(s.weeks, [1, 2]);
  assert.equal(me.td, 6);
  assert.equal(me.luckFor, 1);
  assert.equal(of(T.qbImpact(s), 1).qbLuck, 1);
});

test('nukes come off both teams, QBs included', () => {
  const s = solve({ 1: wk({
    1: side(2, [P('QB', 0, 30, 3), P('WR', 4, 20, 1)]),       // 50, 32 without the QB's three
    2: side(1, [P('QB', 0, 15, 2), P('RB', 2, 33, 1)]),       // 48, no nuke
  }) });
  const r = of(T.withoutNukes(s), 1);
  assert.equal(r.tdLeft, 1);
  assert.equal(T.recordText(r.record), '1-0');
  assert.equal(T.recordText(r.newRecord), '0-1');
  assert.deepEqual([r.flips.length, r.flips[0].adj, r.flips[0].oppAdj], [1, 32, 48]);
  assert.equal(of(T.shape(s), 1).own.qbNukes, 1);
});

test('QB-carried win and beaten by a QB are the same game from each side', () => {
  const s = solve({ 1: wk({ 1: side(2, [P('QB', 0, 40, 4), P('WR', 4, 20)]), 2: side(1, [P('QB', 0, 10), P('WR', 4, 45)]) }) });
  assert.equal(s.avgQbPts, 25);
  const rows = T.qbImpact(s);                                 // with an average QB day, 60-55 becomes 45-55
  assert.equal(of(rows, 1).carried.length, 1);
  assert.equal(of(rows, 2).beaten.length, 1);
  assert.equal(of(rows, 1).beaten.length + of(rows, 2).carried.length, 0);
  assert.equal(T.recordText(of(rows, 1).noQbRecord), '0-1');   // 20-45 with no QBs at all
});

test('bench swap respects slots and needs to beat the margin', () => {
  const lose = (bench) => solve({ 1: wk({ 1: side(2, [P('QB', 0, 10), P('WR', 4, 5), ...bench]), 2: side(1, [P('QB', 0, 25)]) }) });
  assert.equal(of(T.benchLuck(lose([P('WR', BN, 16, 2)])), 1).costly.length, 1);   // +11 beats a 10-point loss
  assert.equal(of(T.benchLuck(lose([P('WR', BN, 15, 2)])), 1).costly.length, 0);   // +10 only ties
  assert.equal(of(T.benchLuck(lose([P('TE', BN, 40, 2)])), 1).costly.length, 0);   // a TE can't fill a WR slot
  assert.equal(of(T.benchLuck(lose([P('TE', BN, 40, 2)])), 1).pops.length, 1);
});

test('median: ties are half wins and total points break seed ties', () => {
  const t = (opp, pts) => ({ opp, pts, p: [P('QB', 0, pts)] });
  const s = solve({ 1: wk({ 1: t(2, 100), 2: t(1, 90), 3: t(4, 90), 4: t(3, 80) }) });   // median 90
  const rows = T.medianTable(s);
  assert.equal(T.recordText(of(rows, 2).med), '0-0-1');
  assert.equal(T.recordText(of(rows, 1).both), '2-0');
  assert.deepEqual([of(rows, 1).seed, of(rows, 3).seed], [1, 2]);   // both 1-0, team 1 has more points
});

test('week tags', () => {
  const sideOf = (tds) => T.season({ weeks: { 1: wk({ 1: side(2, tds.map((n) => P('WR', 4, 10, n))), 2: side(1, [P('QB', 0, 1)]) }) } }).games[1][0].me;
  assert.equal(T.tag(sideOf([3, 1, 0])), 'solo');
  assert.equal(T.tag(sideOf([3, 1, 1])), 'nuke');
  assert.equal(T.tag(sideOf([1, 1, 1, 1, 1])), 'many');
  assert.equal(T.tag(sideOf([1, 1, 0])), 'quiet');
  assert.equal(T.tag(sideOf([1, 1, 1])), '');
});

test('odds rows sum to 1, rise with expected TDs, and combine into chances', () => {
  for (const g of ['QB', 'SKILL']) {
    ODDS[g].forEach((b) => assert.ok(Math.abs(b.p.reduce((a, x) => a + x, 0) - 1) < 1e-3));
    assert.equal(ODDS[g].at(-1).to, null);
    assert.ok(ODDS[g][0].p[0] > ODDS[g].at(-1).p[0]);
  }
  const s = T.season({ weeks: { 1: wk({ 1: side(2, [P('QB', 0, 20, 0, 1.6), P('WR', 4, 9, 0, 0.6)]), 2: side(1, [P('QB', 0, 30, 5, 1.6)]) }) } });
  const [quiet, loud] = [T.weekOdds(s.games[1][0].me, ODDS), T.weekOdds(s.games[1][0].them, ODDS)];
  assert.ok(Math.abs(quiet.td - 1) < 1e-3);
  assert.ok(loud.td > 0 && loud.td < 0.05);
});

test('log builder: skips IR, flags unfinished weeks and missing expected TDs', () => {
  const entry = (id, slot, stats) => ({ lineupSlotId: slot, playerPoolEntry: { player: { id, fullName: `N${id}`, defaultPositionId: 1, eligibleSlots: [0, 20, 21], stats: stats ? [{ statSourceId: 0, statSplitTypeId: 1, scoringPeriodId: 3, seasonId: 2026, appliedTotal: 20, stats }] : [] } } });
  const team = (teamId, entries) => ({ teamId, totalPoints: 20, rosterForCurrentScoringPeriod: { entries } });
  const raw = (winner) => ({ schedule: [{ matchupPeriodId: 3, winner, home: team(1, [entry(10, 0, { 4: 2, 25: 1 }), entry(11, 21, { 4: 4 }), entry(12, 20, null)]), away: team(2, [entry(13, 0, { 3: 200 })]) }] });
  const adv = { 10: { w: [[3, 'X', 1, 0, 0, 0, 1, 1, 3, 1.8, 0, 0]] } };
  const week = parseWeek(raw('HOME'), 3, 2026, adv);
  assert.equal(week.teams[1].p.length, 1);
  assert.deepEqual(week.teams[1].p[0].slice(4), [[0], 20, 3, 1.8]);
  assert.deepEqual([week.final, week.x], [true, true]);
  assert.equal(parseWeek(raw('UNDECIDED'), 3, 2026, adv).final, false);
  assert.equal(parseWeek(raw('HOME'), 3, 2026, {}).x, false);
});
