// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const U = require('../usage-engine.js');
const LEAGUE = require('../league.js');

test('counts add up and leave the old record alone', () => {
  const a = U.bump(undefined, 'open');
  const b = U.bump(U.bump(a, 'screen', 'vault-records'), 'screen', 'vault-records');
  assert.deepEqual(a, { o: 1, n: 0, s: {}, a: {} });
  assert.deepEqual(b.s, { 'vault-records': 2 });
});

test('only short plain names are counted, so text can never slip in', () => {
  ['Hello there', 'a'.repeat(30), '', undefined, 'x@y.com', '__proto__'].forEach((k) => {
    assert.deepEqual(U.bump({}, 'action', k), U.emptyDay());
  });
  assert.deepEqual(U.bump({}, 'nonsense', 'home'), U.emptyDay());
});

test('a record stays inside the limits firestore.rules enforces', () => {
  let r = U.emptyDay();
  for (let i = 0; i < 100; i++) r = U.bump(r, 'screen', `s${i}`);
  assert.equal(Object.keys(r.s).length, U.MAX_KEYS);
  for (let i = 0; i < 1200; i++) r = U.bump(r, 'open');
  assert.equal(r.o, 999);
});

test('the report merges devices, counts days once and lists quiet teams', () => {
  const docs = [
    { t: 1, day: '2026-12-22', p: 'android', m: 'classic', o: 2, n: 1, s: { home: 3 }, a: { offer_sent: 1 } },
    { t: 1, day: '2026-12-22', p: 'desktop', m: 'classic', o: 1, n: 0, s: { home: 1 }, a: {} },
    { t: 3, day: '2026-12-21', p: 'ios', m: 'simple', o: 1, n: 0, s: { home: 1, 'vault-records': 5 }, a: {} },
    { t: 3, day: '2026-12-01', p: 'ios', m: 'simple', o: 9, n: 0, s: { home: 9 }, a: {} },
  ];
  const r = U.summarize(docs, '2026-12-16', [1, 3, 9]);
  const by = Object.fromEntries(r.teams.map((t) => [t.team, t]));
  assert.equal(by[1].days, 1);
  assert.equal(by[1].opens, 3);
  assert.deepEqual(by[1].platforms, ['android', 'desktop']);
  assert.equal(by[3].opens, 1);
  assert.equal(by[9].last, null);
  assert.deepEqual(r.screens.home, { views: 5, teams: 2 });
});

test('a team that answers twice counts once, newest answer wins', () => {
  const r = U.tallyPoll([
    { t: 1, a: { fav: ['vault'] }, x: 'old', u: 1 },
    { t: 1, a: { fav: ['trades'] }, x: '', u: 2 },
    { t: 3, a: { fav: ['trades'] }, x: 'hi', u: 1 },
  ]);
  assert.equal(r.teams, 2);
  assert.deepEqual(r.answers.fav, { trades: [1, 3] });
  assert.deepEqual(r.notes, [{ team: 3, text: 'hi' }]);
});

test('title vote totals: one vote per team, no voters, nothing until four teams vote', () => {
  const v = (t, think, hope, u = 1) => ({ uid: `u${t}`, t, a: { think: [think], ...(hope ? { hope: [hope] } : {}) }, x: 'secret', u });
  assert.deepEqual(U.ballotTotals([v(1, '7', '3'), v(2, '7', '3'), v(4, '3', '3')]), { n: 3, min: 4 });
  const four = [v(1, '7', '3'), v(1, '3', '3', 2), v(2, '7', '3'), v(4, '3', '3'), v(5, '7')];
  assert.deepEqual(U.ballotTotals(four), { n: 4, min: 4, think: { 3: 2, 7: 2 } }, 'hope has only three votes, so it stays hidden');
  const all = U.ballotTotals([...four, v(6, '3', '7')]);
  assert.deepEqual(all, { n: 5, min: 4, think: { 3: 3, 7: 2 }, hope: { 3: 3, 7: 1 } });
  assert.deepEqual(U.ballotTotals([{ t: 1, a: { think: ['7', '3'], other: ['x'] }, u: 1 }], 1), { n: 1, min: 1, think: { 7: 1 } }, 'one pick each, and nothing extra gets out');
});

test('the server counts the poll the app is asking', () => {
  require('../functions/copy-engines.js'); // config.js reads lib/league.js, which only exists after this
  assert.ok(require('../functions/config.js').POLLS.includes(LEAGUE.poll.id));
});
