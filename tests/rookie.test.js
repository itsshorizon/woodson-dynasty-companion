const test = require('node:test');
const assert = require('node:assert');
const R = require('../rookie-engine.js');
const TradeEngine = require('../trade-engine.js');

// Standings order, best first.
const teams = [{ id: 1, name: 'Alpha', abbrev: 'ALP' }, { id: 2, name: 'Bravo', abbrev: 'BRV' }, { id: 3, name: 'Charlie', abbrev: 'CHA' }];
const row = (Year, Round, orig, cur, id) => ({ Year: String(Year), Round: String(Round), 'Original Owner': orig, 'Current Owner': cur, 'Owner ID': id });
const at = (list, label) => list.find((p) => p.label === label);

// Real rows, NFL Stock Exchange board via zo0o0ot/prospect-scraper-nflse, 2026-12-27.
const CSV = `Rank,Peak,PlayerName,School,Position,RankingDateString,Projection,ProjectedTeam,State,Conference,ProjectedPoints
1,1,Jeremiah Smith,Ohio State,WR,2026-12-27,,,Ohio,Big Ten,35
2,2,Colin Simmons,Texas,EDGE,2026-12-27,,,Texas,SEC,35
5,5,Charlie Becker,Indiana,WR,2026-12-27,,,Indiana,Big Ten,35
13,13,Jadan Baugh,Florida,RB,2026-12-27,,,Florida,SEC,30
34,34,Jamari Johnson,Oregon,TE,2026-12-27,,,Oregon,Big Ten,25
104,101,Wayshawn Parker,Utah,RB,2026-12-27,,,Utah,Big 12,8
641,216,Que'Sean Brown,Virginia Tech,WR,2026-12-27,,,Virginia,ACC,1`;

test('worst team picks first in every round', () => {
  const p = R.picks({ year: 2027, rounds: 2, teams });
  assert.deepEqual(p.map((x) => x.originalTeamId), [3, 2, 1, 3, 2, 1]);
  assert.deepEqual([p[3].label, p[3].overall], ['2.01', 4]);
  assert.ok(p.every((x) => x.projected && !x.traded));
});

test('snake reverses even rounds only', () => {
  assert.deepEqual(R.picks({ year: 2027, rounds: 2, teams, snake: true }).map((x) => x.originalTeamId), [3, 2, 1, 1, 2, 3]);
});

test('a set order replaces the projection, a partial one does not', () => {
  assert.deepEqual(R.draftOrder(teams, [2, 1, 3]), { ids: [2, 1, 3], official: true });
  for (const bad of [[2, 1], [2, 2, 1], [2, 1, 9]]) assert.deepEqual(R.draftOrder(teams, bad), { ids: [3, 2, 1], official: false });
});

test('Owner ID beats the name, old names resolve, other years are ignored', () => {
  const p = R.picks({
    year: 2027, rounds: 1, teams, aliases: { 'old charlie': 3 },
    draftPicks: [row(2028, 1, 'Bravo', 'Alpha', '1'), row(2027, 1, 'Old Charlie', 'Bravo', '1'), row(2027, 1, ' bravo ', 'ALPHA', '')],
  });
  assert.equal(at(p, '1.01').ownerTeamId, 1);
  assert.equal(at(p, '1.02').ownerTeamId, 1);
  assert.equal(at(p, '1.03').traded, false);
});

test('an owner nobody can place keeps the sheet name', () => {
  const p = R.picks({ year: 2027, rounds: 1, teams, draftPicks: [row(2027, 1, 'Charlie', 'Mystery', '')] });
  assert.deepEqual([p[0].ownerTeamId, p[0].ownerName, p[0].traded], [null, 'Mystery', true]);
});

test('prospects keep skill positions and drop ranks past 300', () => {
  const { asOf, players } = R.parseProspects(CSV);
  assert.equal(asOf, '2026-12-27');
  assert.deepEqual(players.map((p) => `${p.pos}${p.posRank} ${p.name}`),
    ['WR1 Jeremiah Smith', 'WR2 Charlie Becker', 'RB1 Jadan Baugh', 'TE1 Jamari Johnson', 'RB2 Wayshawn Parker']);
  assert.deepEqual(R.tiers(players).map((t) => [t.key, t.players.length]), [['round1', 3], ['day2', 1], ['day3', 1]]);
});

test('a history file only shows its newest day', () => {
  const old = '1,1,Colin Simmons,Texas,WR,2026-12-11,,,Texas,SEC,35';
  assert.equal(R.parseProspects(`${CSV}\n${old}`).players.length, 5);
});

test('missing or wrong data leaves an empty class and a working board', () => {
  for (const bad of [undefined, '', '404: Not Found', '<!DOCTYPE html>\n<p>hi']) {
    const b = R.board({ year: 2027, teams, prospects: R.parseProspects(bad), myTeamId: 3 });
    assert.equal(b.prospects.status, 'empty');
    assert.deepEqual(b.prospects.tiers, []);
    assert.equal(b.picks.length, 12);
    assert.equal(b.mine.length, 4);
  }
  assert.deepEqual(R.board({ year: 2027 }).picks, []);
});

test('old boards are called stale', () => {
  const at2 = (now) => R.board({ year: 2027, teams, prospects: R.parseProspects(CSV), now }).prospects.status;
  assert.equal(at2('2026-12-28T12:00:00Z'), 'ready');
  assert.equal(at2('2027-01-20T12:00:00Z'), 'stale');
});

test('hauls use the trade calculator pick values', () => {
  const values = require('../data/values.json');
  const ctx = TradeEngine.createContext(values, require('../data/engine-config.json'));
  const year = Math.min(...Object.keys(values.picks).map((k) => Number(k.split('-')[0])));
  const b = R.board({ year, teams, draftPicks: [row(year, 1, 'Charlie', 'Alpha', '1')], pickValue: (p) => TradeEngine.pickValue(p, ctx) });
  assert.equal(b.hauls[0].teamId, 1);
  assert.equal(b.hauls[0].firsts, 2);
  assert.ok(at(b.picks, '1.01').value > at(b.picks, '1.03').value);
});
