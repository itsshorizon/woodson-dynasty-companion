// Run: node --test tests/
// A real game (Lions and Giants, week 16, 2026) plus plays ESPN words oddly.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../plays-engine.js');
const raw = require('./fixtures-plays-det-nyg-2026.json');
const rosters = Object.values(require('../data/seasons/2026/week-16.json').teams).flat();
const values = require('../data/values.json').players;

const official = new Map(rosters.map((r) => [r[0], r]));
const posOf = (id) => official.get(id)?.[2] || values[id]?.p || '';
const copy = () => JSON.parse(JSON.stringify(raw));
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.05, `${msg}: ${a} vs ${b}`);
const GIBBS = 4429795;

test('box score totals match the league\'s official points', () => {
  const game = E.parseGame(raw, { posOf });
  const mine = E.scorers(game).filter((p) => official.has(p.id));
  assert.ok(mine.length >= 8);
  mine.forEach((p) => near(p.pts, official.get(p.id)[4], p.name));
});

test('every scorer\'s plays add up to their total', () => {
  const game = E.parseGame(raw, { posOf });
  E.scorers(game).forEach((p) => near(E.playsOf(game, p.id)[0]?.total ?? 0, p.pts, p.name));
});

test('a completed pass credits the passer and the catcher', () => {
  const game = E.parseGame(raw, { posOf });
  const play = game.plays.find((p) => p.kind === 'pass' && p.yds > 0);
  assert.equal(play.credits.length, 2);
  assert.match(play.credits[0].what, /^Pass to /);
  assert.match(play.credits[1].what, /-yard catch$/);
});

test('a live game: the current drive listed twice counts once, and says where the ball is', () => {
  const live = copy();
  const i = live.drives.previous.findIndex((d) => d.plays.some((p) => /Gibbs/.test(p.text) && p.statYardage === 20 && /TOUCHDOWN/.test(p.text)));
  live.drives.previous.length = i + 1;
  live.drives.current = JSON.parse(JSON.stringify(live.drives.previous[i]));
  live.drives.previous[i].plays.length = 2;
  live.drives.current.plays = live.drives.current.plays.filter((p) => !/TOUCHDOWN/.test(p.text));
  live.header.competitions[0].status.type = { state: 'in', shortDetail: '2:00 - 2nd' };
  const game = E.parseGame(live, { posOf });
  const ids = game.plays.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(game.state, 'in');
  assert.equal(game.now.text, '1st & 10 at NYG 20');
  assert.equal(E.fieldX(game, game.now.teamId, game.now.y), 80);
  assert.equal(E.latestPlay(game, GIBBS).what, '5-yard run');
});

test('missing pieces do not throw', () => {
  [{}, { header: {} }, { drives: { previous: [{ id: 1 }] } }].forEach((r) => assert.deepEqual(E.parseGame(r).plays, []));
});

// One made-up play at a time, for the wordings that are easy to misread.
function one(text, extra = {}) {
  const who = (id, displayName, groups) => ({ id, displayName, groups });
  const men = { 1: [who(11, 'Justin Herbert', ['passing', 'rushing']), who(12, 'Ladd McConkey', ['receiving']), who(13, 'Amon-Ra St. Brown', ['receiving']), who(14, 'Bam Knight', ['rushing', 'receiving']), who(15, 'Tight End', ['receiving'])], 2: [who(21, 'Tez Johnson', ['puntReturns'])] };
  const keys = { passing: ['x', 'passingYards'], rushing: ['rushingAttempts'], receiving: ['receptions'], puntReturns: ['puntReturns'] };
  const r = {
    header: { competitions: [{ competitors: [{ homeAway: 'home', score: '0', team: { id: '1' } }, { homeAway: 'away', score: '0', team: { id: '2' } }] }] },
    boxscore: { players: ['1', '2'].map((id) => ({ team: { id }, statistics: Object.keys(keys).map((name) => ({ name, keys: keys[name], athletes: men[id].filter((m) => m.groups.includes(name)).map((m) => ({ athlete: m, stats: ['0', '0'] })) })) })) },
    drives: { previous: [{ id: 'd', team: { id: '1' }, plays: [{ id: 'p', text, type: { text: 'Play' }, start: { team: { id: '1' }, yardsToEndzone: 50, yardLine: 50 }, end: {}, ...extra }] }] },
  };
  const game = E.parseGame(r, { posOf: (id) => (id === 15 ? 'TE' : 'WR') });
  return Object.fromEntries((game.plays[0]?.credits || []).map((c) => [c.id, c.pts]));
}

const cases = [
  ['short form of a touchdown', 'Ladd McConkey 6 Yd pass from Justin Herbert (Cameron Dicker Kick)', { 11: 6.24, 12: 7.6 }],
  ['tight ends get 1.5 a catch', '(Shotgun) J.Herbert pass short left to T.End to DEN 40 for 10 yards (X.Y).', { 11: .4, 15: 2.5 }],
  ['a last name with a period', 'J.Herbert pass deep right to A.St. Brown to DEN 20 for 30 yards.', { 11: 1.2, 13: 4 }],
  ['a nickname in the box score', 'Z.Knight right guard to DEN 45 for 5 yards.', { 14: .5 }],
  ['overturned: only the final ruling counts', 'J.Herbert pass deep left to L.McConkey for 50 yards, TOUCHDOWN. The Replay Official reviewed the ruling, and the play was REVERSED. J.Herbert pass incomplete deep left to L.McConkey.', {}],
  ['a penalty wipes the play out', 'Z.Knight left end for 50 yards, TOUCHDOWN. PENALTY on LAC-X.Y, Offensive Holding, 10 yards, enforced at 50 - No Play.', {}],
  ['a challenge note is not a timeout', 'J.Herbert pass short right to L.McConkey to DEN 39 for 11 yards. Denver challenged the catch, and the play was Upheld. (Timeout #1.)', { 11: .44, 12: 2.1 }],
  ['interception', 'J.Herbert pass deep left intended for L.McConkey INTERCEPTED by X.Man at DEN 10.', { 11: -2 }],
  ['two-point pass', 'J.Herbert pass short left to L.McConkey for 5 yards, TOUCHDOWN. TWO-POINT CONVERSION ATTEMPT. J.Herbert pass to A.St. Brown is complete. ATTEMPT SUCCEEDS.', { 11: 2, 12: 7.5, 13: 2 }],
  ['muffed punt', 'K.Er punts 40 yards to DEN 10. T.Johnson MUFFS catch, RECOVERED by LAC-X.Y at DEN 9.', { 21: -2 }],
  ['a lateral', 'J.Herbert pass short left to L.McConkey to DEN 45 for 5 yards. Lateral to B.Knight to DEN 35 for 10 yards (X.Y).', { 11: .6, 12: 1.5, 14: 1 }],
];
cases.forEach(([name, text, want]) => test(name, () => assert.deepEqual(one(text), want)));
