// Run: node --test tests/
// Opponent strength colors and injury badges on lineups and player rows (app.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const cut = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
const ctx = vm.createContext({ state: { currentWeek: 17, oppRanks: null }, escapeHtml: String, nflLoaded: () => true, console });
vm.runInContext(`${cut('const RANK_POS_ID', 'const nflGamesFor')}
${cut('const INJURY_BADGES', 'function playerPhotoHTML')}
const injuryLabel = (c) => c;
Object.assign(globalThis, { rankTone, ordinal, oppRankFor, oppHTML, gameWhen, injuryBadgeHTML });`, ctx);

const MIA = 15;
const game = { opp: 'MIA', oppId: MIA, home: false, state: 'pre', date: '2027-01-03T18:00Z' };
const ranks = (rank) => ({ 1: { ratingsByOpponent: { [MIA]: { rank } } }, 3: { ratingsByOpponent: { [MIA]: { rank: 10 } } } });

test('rank 1 is the toughest: low ranks are red, high ranks green', () => {
  assert.deepEqual([1, 10, 11, 22, 23, 32].map(ctx.rankTone), ['hard', 'hard', 'mid', 'mid', 'easy', 'easy']);
});

test('ordinals', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 32].map(ctx.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '32nd']);
});

test('the same opponent is ranked per position', () => {
  ctx.state.oppRanks = ranks(24);
  assert.match(ctx.oppHTML({ pos: 'QB' }, game), /class="opp easy".*@MIA \(24th\)/);
  assert.match(ctx.oppHTML({ pos: 'WR' }, game), /class="opp hard".*@MIA \(10th\)/);
});

test('season-to-date ranks never color a past week', () => {
  ctx.state.oppRanks = ranks(24);
  assert.equal(ctx.oppRankFor({ pos: 'QB' }, game, 16), null);
  assert.equal(ctx.oppHTML({ pos: 'QB' }, game, 16), '<span class="opp">@MIA</span>');
});

test('no ranks, no rank for the position, and byes still read cleanly', () => {
  ctx.state.oppRanks = null;
  assert.equal(ctx.oppHTML({ pos: 'QB' }, game), '<span class="opp">@MIA</span>');
  ctx.state.oppRanks = ranks(24);
  assert.equal(ctx.oppHTML({ pos: 'K' }, game), '<span class="opp">@MIA</span>');
  assert.equal(ctx.oppHTML({ pos: 'QB' }, undefined), '<span class="opp">Bye</span>');
});

test('live and final games show the score', () => {
  assert.equal(ctx.gameWhen({ ...game, state: 'in', score: 7, oppScore: 3, detail: '3:21 - 2nd' }), '7\u20113 3:21\u00a02nd');
  assert.equal(ctx.gameWhen({ ...game, state: 'post', score: 24, oppScore: 20 }), '24\u201120 Final');
});

test('badges: hurt players only', () => {
  assert.match(ctx.injuryBadgeHTML('QUESTIONABLE'), /inj-q.*>Q</);
  assert.match(ctx.injuryBadgeHTML('INJURY_RESERVE'), /inj-ir.*>IR</);
  ['ACTIVE', undefined, null, 'NORMAL'].forEach((c) => assert.equal(ctx.injuryBadgeHTML(c), ''));
});
