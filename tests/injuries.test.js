/* Injury alerts (functions/injuries.js). ESPN's box scores leave injuries out, so until
 * Beta 1.57.1 every player was remembered as Active and no alert was ever sent. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { statusesFrom, injuryChanges, VERSION } = require('../functions/injuries.js');

const p = (id, injuryStatus) => ({ id, name: `Player ${id}`, injuryStatus });

test('reads every rostered player\'s status from ESPN\'s roster answer', () => {
  const entry = (id, injuryStatus) => ({ playerPoolEntry: { player: { id, injuryStatus } } });
  const raw = { teams: [{ roster: { entries: [entry(1, 'OUT'), entry(2, 'ACTIVE')] } }, { roster: { entries: [entry(3, 'QUESTIONABLE'), entry(4)] } }, {}] };
  assert.deepEqual(statusesFrom(raw), { 1: 'OUT', 2: 'ACTIVE', 3: 'QUESTIONABLE' });
  assert.deepEqual(statusesFrom(null), {});
});

test('the first look with real statuses sends nothing, it only remembers', () => {
  const byTeam = { 1: [p(10, 'OUT'), p(11, 'ACTIVE')], 2: [p(20, 'INJURY_RESERVE')] };
  const old = { s: { 10: 'ACTIVE', 11: 'ACTIVE', 20: 'ACTIVE' }, u: 1 }; // what the server had saved: everybody "Active"
  for (const saved of [undefined, old]) {
    const r = injuryChanges(byTeam, saved);
    assert.deepEqual(r.changes, {});
    assert.equal(r.first, true);
    assert.deepEqual(r.state, { v: VERSION, s: { 10: 'OUT', 11: 'ACTIVE', 20: 'INJURY_RESERVE' } });
  }
});

test('a change goes to the player\'s own team, once', () => {
  const saved = { v: VERSION, s: { 10: 'QUESTIONABLE', 11: 'ACTIVE', 20: 'ACTIVE' } };
  const now = { 1: [p(10, 'OUT'), p(11, 'ACTIVE')], 2: [p(20, 'ACTIVE')] };
  const r = injuryChanges(now, saved);
  assert.deepEqual(Object.keys(r.changes), ['1']);
  assert.deepEqual(r.changes[1].map((c) => [c.p.id, c.before, c.p.injuryStatus]), [[10, 'QUESTIONABLE', 'OUT']]);
  assert.deepEqual(injuryChanges(now, r.state).changes, {});
});

test('good news counts too, and a traded player is his new team\'s news', () => {
  const saved = { v: VERSION, s: { 10: 'OUT' } };
  assert.deepEqual(Object.keys(injuryChanges({ 7: [p(10, 'ACTIVE')] }, saved).changes), ['7']);
});

test('no answer from ESPN is not news, and nothing is forgotten', () => {
  const saved = { v: VERSION, s: { 10: 'OUT', 11: 'ACTIVE' } };
  const r = injuryChanges({ 1: [p(10, null), p(11, null)] }, saved);
  assert.deepEqual(r.changes, {});
  assert.deepEqual(r.state.s, saved.s);
});

test('a player just picked up is remembered without an alert', () => {
  const r = injuryChanges({ 1: [p(12, 'DOUBTFUL')] }, { v: VERSION, s: { 10: 'OUT' } });
  assert.deepEqual(r.changes, {});
  assert.deepEqual(r.state.s, { 12: 'DOUBTFUL' });
});
