// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const V = require('../vault-engine.js');

const team = (id, rank, seed = id, wins = 14) => ({ id, rankCalculatedFinal: rank, playoffSeed: seed, record: { overall: { wins, losses: 0, ties: 0 } } });

test('the top seed is not a champion while the season is still going', () => {
  const s = { complete: false, teams: [team(1, 0, 1), team(2, 0, 2)] };
  assert.equal(V.finish(s, s.teams[0]), null);
  assert.equal(V.inSacko(s, s.teams[1]), false);
  assert.equal(V.finish({ complete: true, teams: s.teams }, team(1, 0, 1)), null);
});

test('last place counts in 10-team seasons too', () => {
  const teams = Array.from({ length: 10 }, (_, i) => team(i + 1, i + 1));
  const s = { complete: true, teams };
  assert.deepEqual(teams.filter((t) => V.inSacko(s, t)).map((t) => t.id), [9, 10]);
});

test('accounts that never had a team are not managers, and names are tidied', () => {
  const h = { 2023: { members: [{ id: 'a', firstName: 'sarah', lastName: "o'neil" }, { id: 'b', firstName: 'Ghost' }, { id: 'c', firstName: 'LeBron', lastName: 'J' }], teamToMemberId: { 1: 'a', 2: 'c', 3: null } } };
  assert.deepEqual(V.managers(h).map((m) => m.fullName), ['LeBron J', "Sarah O'Neil"]);
});

test('season totals wait for a full regular season', () => {
  assert.equal(V.regularSeasonDone({ complete: false, teams: [team(1, 0, 1, 14), team(2, 0, 2, 13)] }, 14), false);
  assert.equal(V.regularSeasonDone({ complete: false, teams: [team(1, 0)] }, 14), true);
});

test('the real league: one champion a year, nobody listed twice', () => {
  const read = (...p) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8'));
  const h = read('history.json');
  read('data', 'seasons', 'index.json').forEach((y) => { h[y] = read('data', 'seasons', `${y}.json`); });
  Object.values(h).forEach((s) => assert.equal(s.teams.filter((t) => V.finish(s, t) === 1).length, s.complete ? 1 : 0, `${s.seasonId}`));
  const names = V.managers(h).map((m) => m.fullName);
  assert.equal(new Set(names).size, names.length);
});
