// Run: node --test tests/
// Accepting an offer must never move a pick its sender has already traded away.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const cut = (from, to) => {
  const a = app.indexOf(from), b = app.indexOf(to, a);
  assert.ok(a >= 0 && b > a, from);
  return app.slice(a, b);
};
const code = cut('const sameTeamName', 'function teamName(id)') + cut('function teamMatchesText', '/* ---')
  + cut("// The draft_picks row a trade's pick means", '/* ---');

function setup(rows) {
  const writes = [], alerts = [], toasts = [];
  const teams = [{ id: 1, name: 'Ones' }, { id: 2, name: 'Twos' }, { id: 3, name: 'Threes' }];
  const ctx = vm.createContext({
    state: { teams, teamAliases: { 'old ones': 1 }, draftPicks: rows },
    console: { warn() {} },
    teamById: (id) => teams.find((t) => t.id === Number(id)),
    safeParse: (s) => { try { return JSON.parse(s); } catch { return null; } },
    loadDraftPicks: async () => {},
    toast: (m) => toasts.push(m),
    alert: (m) => alerts.push(m),
    updateDraftPickOwner: async (...a) => { writes.push(a); },
  });
  vm.runInContext(`${code};this.api = { checkTradePicks, applyTradeToDraftPicks };`, ctx);
  return { ...ctx.api, writes, alerts, toasts };
}
const row = (orig, now, id) => ({ Year: '2027', Round: '1', 'Original Owner': orig, 'Current Owner': now, 'Owner ID': id });
const offer = (picks, ask = []) => ({
  teamAId: 1, teamBId: 2, teamProposing: 'Ones', teamReceiving: 'Twos',
  assestsOffered: JSON.stringify({ picks }), assetsRequested: JSON.stringify({ picks: ask }),
});
const pick = (origOwner) => ({ year: 2027, round: 1, origOwner });

test('a pick the sender still owns goes through', async () => {
  const s = setup([row('Ones', 'Ones', 1), row('Twos', 'Twos', 2)]);
  const t = offer([pick('Ones')], [pick('Twos')]);
  assert.equal(await s.checkTradePicks(t), true);
  await s.applyTradeToDraftPicks(t);
  assert.deepEqual(s.writes, [[2027, 1, 'Ones', 'Twos'], [2027, 1, 'Twos', 'Ones']]);
});

test('a pick already dealt to a third team stops the trade and is never written', async () => {
  const s = setup([row('Ones', 'Threes', 3)]);
  const t = offer([pick('Ones')]);
  assert.equal(await s.checkTradePicks(t), false);
  assert.match(s.alerts[0], /2027 round 1 pick from Ones: Threes has it now/);
  await s.applyTradeToDraftPicks(t);
  assert.deepEqual(s.writes, []);
});

test('a pick the other side already has: blocked for a new accept, fine for a commissioner redo', async () => {
  const s = setup([row('Ones', 'Twos', 2)]);
  const t = offer([pick('Ones')]);
  assert.equal(await s.checkTradePicks(t), false);
  assert.equal(await s.checkTradePicks(t, true), true);
  await s.applyTradeToDraftPicks(t);
  assert.deepEqual(s.writes, [[2027, 1, 'Ones', 'Twos']]);
});

test('the side being asked is checked too', async () => {
  const s = setup([row('Twos', 'Threes', 3)]);
  assert.equal(await s.checkTradePicks(offer([], [pick('Twos')])), false);
});

test('an acquired pick and an old team name still match', async () => {
  const s = setup([row('Threes', 'Ones', 1), row('Old Ones', 'Ones', 1)]);
  const t = offer([pick('Threes'), pick('Ones')]);
  assert.equal(await s.checkTradePicks(t), true);
  await s.applyTradeToDraftPicks(t);
  assert.deepEqual(s.writes.map((w) => w[2]), ['Threes', 'Old Ones']);
});

test('an unreadable pick sheet stops the trade; a players-only trade never needs it', async () => {
  const s = setup([]);
  assert.equal(await s.checkTradePicks(offer([pick('Ones')])), false);
  assert.equal(await s.checkTradePicks(offer([])), true);
});
