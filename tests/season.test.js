// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const L = require('../pipeline/season-lib.js');

const DATA = path.join(__dirname, '..', 'data', 'seasons');
const read = (...p) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));

test('each season scores with its own rules', () => {
  const line = { 53: 10, 42: 100, 43: 1 };
  assert.equal(L.scoreWeek(line, 'WR', 2022), 21);
  assert.equal(L.scoreWeek(line, 'WR', 2025), 26);
  assert.equal(L.scoreWeek(line, 'TE', 2025), 31);
  assert.equal(L.scoreWeek({ 4: 2 }, 'QB', 2023), 8);
  assert.equal(L.scoreWeek({ 4: 2 }, 'QB', 2026), 12);
});

const team = (id, rank) => ({ id, name: `T${id}`, owners: [`m${id}`], playoffSeed: id, rankCalculatedFinal: rank, record: { overall: { wins: 1, losses: 0, ties: 0, pointsFor: 1, pointsAgainst: 1 } } });
const game = (week, winner) => ({ matchupPeriodId: week, winner, home: { teamId: 1, totalPoints: 90 }, away: { teamId: 2, totalPoints: 80 } });

test('a week still being played is left out, and nobody has a finish yet', () => {
  const s = L.slimSeason({ teams: [team(1, 0), team(2, 0)], schedule: [game(1, 'HOME'), game(2, 'UNDECIDED')] }, 2026);
  assert.equal(s.schedule.length, 1);
  assert.equal(s.throughWeek, 1);
  assert.equal(s.complete, false);
});

test('final places close the season', () => {
  assert.equal(L.slimSeason({ teams: [team(1, 2), team(2, 1)], schedule: [game(1, 'HOME')] }, 2026).complete, true);
});

test('player lines carry real games, high and low, and flag totals that disagree', () => {
  const season = { playerMap: { 5: { fullName: 'A', seasonPoints: 30 }, 6: { fullName: 'B', seasonPoints: 99 } }, draftDetail: { picks: [{ playerId: 7, playerName: null, seasonPoints: null }] } };
  const r = L.enrich(season, { 5: { pos: 'WR', weeks: { 1: 10, 2: 20 } }, 6: { pos: 'WR', weeks: { 1: 1 } }, 7: { name: 'Bust', pos: 'RB', weeks: { 3: 2 } } });
  assert.deepEqual(season.playerMap[5], { fullName: 'A', seasonPoints: 30, weeksPlayed: 2, seasonHigh: 20, seasonLow: 10 });
  assert.equal(r.off.length, 1);
  assert.deepEqual(season.draftDetail.picks[0], { playerId: 7, playerName: 'Bust', playerPos: 'RB', seasonPoints: 2 });
});

test('history has believable points per game for everyone', () => {
  Object.values(read(__dirname, '..', 'history.json')).forEach((s) => Object.values(s.playerMap).forEach((p) => {
    if (p.weeksPlayed) assert.ok(p.seasonPoints / p.weeksPlayed < 35, `${s.seasonId} ${p.fullName}`);
  }));
});

test('every saved lineup adds up to the score ESPN gave that team', () => {
  read(DATA, 'index.json').forEach((year) => {
    fs.readdirSync(path.join(DATA, String(year))).filter((f) => f.startsWith('week-')).forEach((f) => {
      const w = read(DATA, String(year), f);
      w.games.flatMap((g) => [g.home, g.away]).filter(Boolean).forEach(([id, pts, adj = 0]) => {
        const sum = w.teams[id].filter((p) => p[3] !== 20 && p[3] !== 21).reduce((n, p) => n + (p[4] || 0), adj);
        assert.ok(Math.abs(sum - pts) < 0.05, `${year} ${f} team ${id}: ${sum} vs ${pts}`);
      });
    });
  });
});
