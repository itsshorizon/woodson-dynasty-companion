// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../flow-engine.js');

const H = 3600 * 1000;
const THU = Date.UTC(2026, 11, 25, 1, 15), SUN = Date.UTC(2026, 11, 27, 18), LATE = SUN + 3 * H + 5 * 60000;
const p = (id, side, proj, kick, o = {}) => ({ id, side, proj, kick, pts: 0, state: 'pre', left: 1, ...o });
const near = (x, y, e = 0.01) => assert.ok(Math.abs(x - y) < e, `${x} vs ${y}`);

test('before kickoff: the line starts at the left edge and the race runs to both projections', () => {
  const f = F.flow({ starters: [p(1, 'a', 20, THU), p(2, 'b', 30, SUN), p(3, 'a', 15, SUN)], now: { t: THU - 40 * H, a: 0, b: 0 }, projA: 35, projB: 30 });
  assert.equal(f.past.length, 1);
  assert.equal(f.past[0].u, 0);
  const end = f.future[f.future.length - 1];
  near(end.a, 35); near(end.b, 30);
  assert.equal(end.u, f.span);
  const afterThu = f.future.find((q) => q.t >= THU + F.GAME);
  near(afterThu.a, 20); near(afterThu.b, 0); // the two teams' lines come apart
});

test('close kickoffs share a window, and idle days take no room', () => {
  const starters = [p(1, 'a', 9, THU), p(2, 'b', 9, LATE), p(3, 'a', 9, LATE + 20 * 60000)];
  assert.deepEqual(F.windows(starters).map((w) => w.starters.length), [1, 2]);
  assert.equal(F.axis(F.windows(starters)).span, 2 * F.GAME + 20 * 60000);
});

test('games missed while the app was closed fill in from the box score', () => {
  const f = F.flow({ starters: [p(1, 'a', 20, THU, { pts: 28, state: 'post', left: 0 }), p(2, 'b', 30, SUN)], now: { t: THU + 24 * H, a: 28, b: 0 }, projA: 28, projB: 30 });
  const last = f.past[f.past.length - 1];
  assert.equal(last.a, 28);
  assert.equal(last.u, F.GAME);
  assert.ok(f.future.every((q) => Math.abs(q.a - 28) < 1e-9));
});

test('mid-game: real readings are kept and the projection picks up from the live score', () => {
  const t = SUN + H;
  const f = F.flow({
    starters: [p(1, 'a', 20, SUN, { pts: 10, state: 'in', left: 0.6 }), p(2, 'b', 20, SUN, { pts: 4, state: 'in', left: 0.6 })],
    readings: [{ t: SUN + H / 2, a: 7, b: 0, wp: 60 }], now: { t, a: 10, b: 4, wp: 62 }, projA: 22, projB: 16,
  });
  assert.deepEqual(f.past.map((q) => q.a), [0, 7, 10]);
  assert.ok(f.future[0].a >= 10);
  near(f.future[f.future.length - 1].a, 22);
  for (let i = 1; i < f.future.length; i++) assert.ok(f.future[i].u > f.future[i - 1].u);
});

test('a finished week ends on the final score with nothing projected', () => {
  const done = { state: 'post', left: 0 };
  const f = F.flow({ starters: [p(1, 'a', 20, THU, { ...done, pts: 11 }), p(2, 'b', 20, SUN, { ...done, pts: 25 })], now: { t: SUN + 90 * H, a: 11, b: 25 }, over: true });
  assert.equal(f.future.length, 0);
  const end = f.past[f.past.length - 1];
  assert.equal(end.b, 25); assert.equal(end.u, f.span);
  assert.equal(F.leads(f.past).changes, 1);
});

test('no kickoff times: no chart data', () => {
  assert.equal(F.flow({ starters: [p(1, 'a', 0, null)], now: { t: 0, a: 0, b: 0 } }), null);
});

test('what if: no picks changes nothing, a big game helps, a bust hurts', () => {
  const starters = [p(1, 'a', 20, SUN), p(2, 'a', 80, SUN), p(3, 'b', 95, SUN)];
  const run = (picks) => F.whatIf({ starters, picks, winA: 0.54, projA: 100, projB: 95 });
  assert.equal(run({}).winA, 0.54);
  assert.ok(run({ 1: 40 }).winA > 0.7);
  assert.ok(run({ 1: 2 }).winA < 0.4);
  near(run({ 1: 40 }).a, 120);
  assert.ok(run({ 3: 130 }).winA < 0.25);
});

test('what if: a live player keeps the points he already has', () => {
  const starters = [p(1, 'a', 20, SUN, { state: 'in', left: 0.5, pts: 12 }), p(2, 'b', 20, SUN)];
  near(F.whatIf({ starters, picks: { 1: 30 }, winA: 0.5, projA: 22, projB: 20 }).a, 30);
});
