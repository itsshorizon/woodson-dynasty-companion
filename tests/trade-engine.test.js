// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const TE = require('../trade-engine.js');

const root = path.join(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'data/engine-config.json'), 'utf8'));
const golden = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden-trades.json'), 'utf8'));
const ctx = TE.createContext(golden.values, config);

// "pick:2027-1" or "pick:2027-1:early" → pick asset; anything else → player id
function asset(ref) {
  if (ref.startsWith('pick:')) {
    const [yr, rd, tier] = ref.slice(5).split(/[-:]/);
    const slot = tier === 'early' ? 1 : tier === 'mid' ? 6 : tier === 'late' ? 12 : null;
    return { type: 'pick', year: Number(yr), round: Number(rd), slot, teams: 12 };
  }
  return { type: 'player', id: ref };
}
const trade = (a, b) => ({ a: { gets: a.map(asset) }, b: { gets: b.map(asset) } });

test('golden trades land in their expected bands', async (t) => {
  for (const g of golden.trades) {
    await t.test(g.name, () => {
      const r = TE.evaluate(trade(g.a, g.b), ctx);
      const pct = `${(r.edge * 100).toFixed(1)}%`;
      assert.ok(g.expect.includes(r.band.key), `${g.name}: got ${r.band.key} (${pct}), expected ${g.expect.join('/')}`);
      if (g.winner) assert.equal(r.winner, g.winner, `${g.name}: winner ${r.winner} (${pct})`);
      if (g.notWinner) assert.notEqual(r.winner, g.notWinner, `${g.name}: should not favor ${g.notWinner} (${pct})`);
    });
  }
});

test('mirrored trades are symmetric', () => {
  for (const g of golden.trades) {
    const r1 = TE.evaluate(trade(g.a, g.b), ctx);
    const r2 = TE.evaluate(trade(g.b, g.a), ctx);
    assert.ok(Math.abs(r1.edge + r2.edge) < 1e-9, g.name);
  }
});

test('adding a below-replacement player never improves a side', () => {
  for (const g of golden.trades) {
    const base = TE.evaluate(trade(g.a, g.b), ctx);
    const more = TE.evaluate(trade(g.a.concat('waiver'), g.b), ctx);
    assert.ok(more.edge <= base.edge + 1e-9, g.name);
  }
});

test('the side with the best player gets the bonus', () => {
  const r = TE.evaluate(trade(['wr15a', 'wr15b'], ['wr1']), ctx);
  assert.equal(r.bonus.to, 'b');
  assert.equal(r.best.side, 'b');
  assert.ok(r.raw.a > r.raw.b, 'raw sum favours the 2-player side');
  assert.ok(r.raw.a / r.raw.b > 1.3, 'raw sum says a 33% overpay');
  assert.ok(Math.abs(r.edge) < 0.12, 'elite premium + bonus shrinks it to within a slight edge');
});

test('old TE: low dynasty price but a big this-season edge', () => {
  const r = TE.evaluate(trade(['old_te3'], ['pick:2027-2']), ctx);
  assert.ok(['fair', 'slight'].includes(r.band.key));
  assert.ok(r.winNow.edge > 0.25, 'this-season view strongly favours the TE side');
  const contender = TE.fitScore([asset('old_te3')], [asset('pick:2027-2')], 'Contender', ctx);
  const rebuilder = TE.fitScore([asset('old_te3')], [asset('pick:2027-2')], 'Rebuilder', ctx);
  assert.ok(contender > 0, 'helps a contender');
  assert.ok(contender > rebuilder, 'helps a contender more than a rebuilder');
});

test('unranked players floor at replacement and lower confidence', () => {
  const v = TE.assetValue({ type: 'player', id: 'nobody', name: 'Deep Bench', pos: 'RB' }, ctx);
  assert.equal(v.unranked, true);
  assert.equal(v.value, golden.values.replacement.ALL);
  const r = TE.evaluate({ a: { gets: [{ type: 'player', id: 'nobody', name: 'Deep Bench', pos: 'RB' }] }, b: { gets: [asset('bench1')] } }, ctx);
  assert.ok(r.lowConfidence.includes('Deep Bench'));
});

test('pick tier blends toward the round value when standings are uncertain', () => {
  const sure = TE.pickValue({ year: 2027, round: 1, slot: 1, teams: 12, certainty: 1 }, ctx);
  const unsure = TE.pickValue({ year: 2027, round: 1, slot: 1, teams: 12, certainty: 0 }, ctx);
  const half = TE.pickValue({ year: 2027, round: 1, slot: 1, teams: 12, certainty: 0.5 }, ctx);
  assert.equal(sure, 4000);
  assert.equal(unsure, 2400);
  assert.equal(half, 3200);
});

test('balance suggestions move a lopsided trade toward fair', () => {
  const t = trade(['wr1'], ['wr10']);
  const candidates = ['wr15a', 'mid_a', 'bench1', 'pick:2027-1', 'pick:2027-2'].map(asset);
  // Team A is getting the better end, so Team A adds from its own assets.
  const opts = TE.suggestBalance(t, candidates, ctx, 3);
  assert.ok(opts.length > 0);
  const before = Math.abs(TE.evaluate(t, ctx).edge);
  for (const o of opts) assert.ok(Math.abs(o.edge) < before);
});

test('best lineup respects slots and flex', () => {
  const pts = TE.bestLineup([
    { pos: 'QB', pts: 20 }, { pos: 'QB', pts: 18 },
    { pos: 'RB', pts: 15 }, { pos: 'RB', pts: 12 }, { pos: 'RB', pts: 11 },
    { pos: 'WR', pts: 14 }, { pos: 'WR', pts: 13 }, { pos: 'WR', pts: 10 },
    { pos: 'TE', pts: 9 }, { pos: 'TE', pts: 8 },
  ], { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 3 });
  // QB20 + RB15+12 + WR14+13 + TE9 + FLEX 11+10+8 (2nd QB can't flex)
  assert.equal(pts, 20 + 15 + 12 + 14 + 13 + 9 + 11 + 10 + 8);
});

test('trade finder only returns fair deals and protects my best player', () => {
  const mine = ['wr1', 'wr15a', 'mid_a', 'bench1', 'pick:2027-1'].map(asset);
  const theirs = ['top5', 'wr10', 'rb15', 'mid_b', 'bench2'].map(asset);
  const res = TE.findTrades({ mine, theirs, myWindow: 'Contender', theirWindow: 'Rebuilder' }, ctx);
  assert.ok(res.length > 0);
  for (const r of res) {
    assert.ok(Math.abs(r.edge) <= 0.08);
    const givesWr1 = r.give.some((a) => a.id === 'wr1');
    const getBest = Math.max(...r.get.map((a) => TE.assetValue(a, ctx).value));
    if (givesWr1) assert.ok(getBest >= 9000, 'never gives the WR1 for a lesser best player');
  }
});

test('team windows sort contenders from rebuilders', () => {
  const w = TE.teamWindows([
    { id: 1, standingRank: 1, playerIds: ['star_rb', 'wr1', 'top5', 'old_te3'] },
    { id: 2, standingRank: 2, playerIds: ['wr10', 'wr15a', 'rb15'] },
    { id: 3, standingRank: 3, playerIds: ['rookie_wr', 'bench1', 'bench2'] },
  ], ctx);
  assert.equal(w[1].label, 'Contender');
  assert.equal(w[3].label, 'Rebuilder');
});

// Live data sanity (skipped when the data job hasn't run).
const livePath = path.join(root, 'data/values.json');
test('live values: sane shape and dynasty ordering', { skip: !fs.existsSync(livePath) }, () => {
  const live = JSON.parse(fs.readFileSync(livePath, 'utf8'));
  const players = Object.values(live.players);
  assert.ok(players.length > 300, 'enough players');
  assert.ok(players.every((p) => p.dv >= 0 && p.dv <= 10000));
  assert.ok(Math.max(...players.map((p) => p.dv)) === 10000);
  for (const pos of ['ALL', 'QB', 'RB', 'WR', 'TE']) assert.ok(live.replacement[pos] > 0, `replacement ${pos}`);
  // Older players at the cliff should mostly be worth less long-term than right now.
  const cliff = players.filter((p) => p.w === 'Cliff' && p.wn > 2000);
  const cheaper = cliff.filter((p) => p.dv < p.wn).length;
  assert.ok(cheaper / (cliff.length || 1) > 0.7, `cliff players priced below win-now (${cheaper}/${cliff.length})`);
  // Picks never gain value further out.
  assert.ok(live.picks['2028-1-any'] <= live.picks['2027-1-any']);
});

test('future picks borrow next year’s early/late spread', () => {
  // 2028 has no tiers in the data; 2027 early is 4000 vs 2400 for a generic 1st.
  const early = TE.pickValue({ year: 2028, round: 1, slot: 1, teams: 12, certainty: 1 }, ctx);
  const late = TE.pickValue({ year: 2028, round: 1, slot: 12, teams: 12, certainty: 1 }, ctx);
  const generic = TE.pickValue({ year: 2028, round: 1, teams: 12 }, ctx);
  const d = config.engine.futurePickDiscount; // one year out
  const near = (a, b) => assert.ok(Math.abs(a - b) <= 1, `${a} ≈ ${b}`);
  near(early, 2000 * 4000 / 2400 * d);
  near(late, 2000 * 2100 / 2400 * d);
  near(generic, 2000 * d);
  const partly = TE.pickValue({ year: 2028, round: 1, slot: 1, teams: 12, certainty: 0.35 }, ctx);
  assert.ok(partly > generic && partly < early);
});

test('trade finder never suggests pick-for-pick swaps and respects filters', () => {
  const mine = ['wr15a', 'mid_a', 'bench1', 'pick:2027-1', 'pick:2027-2', 'pick:2028-1'].map(asset);
  const theirs = ['wr10', 'rb15', 'mid_b', 'pick:2027-1:early', 'pick:2028-1', 'pick:2028-2'].map(asset);
  const all = TE.findTrades({ mine, theirs, myWindow: 'Contender', theirWindow: 'Rebuilder', requireMutual: false, limit: 50 }, ctx);
  assert.ok(all.length > 0);
  for (const r of all) assert.ok(r.get.concat(r.give).some((a) => a.type === 'player'), 'has a player');

  const noPicks = TE.findTrades({ mine, theirs, myWindow: 'Contender', theirWindow: 'Rebuilder', requireMutual: false,
    give: { players: true, picks: false }, get: { players: true, picks: false }, limit: 50 }, ctx);
  for (const r of noPicks) assert.ok(r.get.concat(r.give).every((a) => a.type === 'player'));

  const oneForOne = TE.findTrades({ mine, theirs, myWindow: 'Contender', theirWindow: 'Rebuilder', requireMutual: false,
    shapes: ['1-1'], limit: 50 }, ctx);
  for (const r of oneForOne) { assert.equal(r.give.length, 1); assert.equal(r.get.length, 1); }

  const twoForOne = TE.findTrades({ mine, theirs, myWindow: 'Contender', theirWindow: 'Rebuilder', requireMutual: false,
    shapes: ['2-1'], limit: 50 }, ctx);
  for (const r of twoForOne) { assert.equal(r.give.length, 2); assert.equal(r.get.length, 1); }

  const mutual = TE.findTrades({ mine, theirs, myWindow: 'Contender', theirWindow: 'Rebuilder', limit: 50 }, ctx);
  for (const r of mutual) assert.ok(r.myFit > 0 && r.theirFit > 0, 'helps both teams');
});

test('shop offers: fair returns for a player I am selling', () => {
  const give = [asset('wr10')];
  const theirs = ['wr15a', 'rb15', 'mid_a', 'mid_b', 'bench1', 'pick:2027-1', 'pick:2028-1', 'top5'].map(asset);
  const offers = TE.shopOffers({ give, theirs, myWindow: 'Rebuilder', theirWindow: 'Contender', limit: 20 }, ctx);
  assert.ok(offers.length > 0, 'finds offers');
  for (const o of offers) {
    assert.ok(Math.abs(o.edge) <= 0.08, 'within 8% of fair');
    assert.ok(o.get.length >= 1 && o.get.length <= 3);
    assert.ok(!o.get.some((a) => a.id === 'top5'), 'contender keeps its best player for a lesser one');
  }
  const picksOnly = TE.shopOffers({ give, theirs, myWindow: 'Rebuilder', theirWindow: 'Contender', get: { players: false, picks: true }, limit: 20 }, ctx);
  for (const o of picksOnly) assert.ok(o.get.every((a) => a.type === 'pick'));
  const ones = TE.shopOffers({ give, theirs, myWindow: 'Rebuilder', theirWindow: 'Contender', sizes: [1], limit: 20 }, ctx);
  for (const o of ones) assert.equal(o.get.length, 1);
});

test('team mode: rebuilders value picks more, contenders less', () => {
  const pick = [asset('pick:2027-1')];
  const vet = [asset('vet_wr')];
  // Getting a 1st for a vet: good for a rebuilder, not for a contender.
  const reb = TE.fitScore(pick, vet, 'Rebuilder', ctx);
  const con = TE.fitScore(pick, vet, 'Contender', ctx);
  assert.ok(reb > con, 'rebuilder likes the pick more');
  // Giving up a 1st costs a rebuilder more than a contender.
  const rebGive = TE.fitScore([asset('mid_a')], pick, 'Rebuilder', ctx);
  const conGive = TE.fitScore([asset('mid_a')], pick, 'Contender', ctx);
  assert.ok(conGive > rebGive, 'contender is happier turning a pick into a player');
});

test('trade finder must-includes: every deal carries the named assets', () => {
  const mine = ['wr1', 'wr15a', 'mid_a', 'bench1', 'pick:2027-1', 'pick:2027-2'].map(asset);
  const theirs = ['top5', 'wr10', 'rb15', 'mid_b', 'bench2', 'pick:2028-1'].map(asset);
  const base = { mine, theirs, myWindow: 'Contender', theirWindow: 'Rebuilder', requireMutual: false, maxEdge: 0.249, limit: 50 };
  const has = (list, a) => list.some((x) => TE.assetValue(x, ctx).key === TE.assetValue(a, ctx).key);

  // One of mine
  const giveMid = TE.findTrades({ ...base, mustGive: [asset('mid_a')] }, ctx);
  assert.ok(giveMid.length > 0);
  for (const r of giveMid) assert.ok(has(r.give, asset('mid_a')), 'gives mid_a');

  // One of theirs: same as the old single target
  const getRb = TE.findTrades({ ...base, mustGet: [asset('rb15')] }, ctx);
  const viaTarget = TE.findTrades({ ...base, target: asset('rb15') }, ctx);
  assert.ok(getRb.length > 0);
  for (const r of getRb) assert.ok(has(r.get, asset('rb15')), 'gets rb15');
  assert.deepEqual(getRb, viaTarget);

  // Both sides at once
  const both = TE.findTrades({ ...base, mustGive: [asset('wr15a')], mustGet: [asset('wr10')] }, ctx);
  assert.ok(both.length > 0);
  for (const r of both) { assert.ok(has(r.give, asset('wr15a'))); assert.ok(has(r.get, asset('wr10'))); }

  // Two named on one side means only 2-piece deals on that side
  const two = TE.findTrades({ ...base, mustGive: [asset('mid_a'), asset('pick:2027-2')] }, ctx);
  for (const r of two) { assert.equal(r.give.length, 2); assert.ok(has(r.give, asset('mid_a')) && has(r.give, asset('pick:2027-2'))); }
  assert.deepEqual(TE.findTrades({ ...base, mustGive: [asset('mid_a'), asset('pick:2027-2')], shapes: ['1-1', '1-2'] }, ctx), []);

  // A named pick ignores the "players only" filter
  const pickForced = TE.findTrades({ ...base, give: { players: true, picks: false }, mustGive: [asset('pick:2027-1')] }, ctx);
  assert.ok(pickForced.length > 0);
  for (const r of pickForced) {
    assert.ok(has(r.give, asset('pick:2027-1')));
    assert.ok(r.give.filter((a) => a.type === 'pick').length === 1, 'no other picks sneak in');
  }

  // Naming my best player lifts the "protect my best" rule for him
  assert.equal(TE.findTrades({ ...base, shapes: ['1-1', '1-2'] }, ctx).filter((r) => has(r.give, asset('wr1')) && !has(r.get, asset('top5'))).length, 0);
  const sellBest = TE.findTrades({ ...base, mustGive: [asset('wr1')] }, ctx);
  assert.ok(sellBest.length > 0);
  for (const r of sellBest) assert.ok(has(r.give, asset('wr1')));
});

test('tilt: 0 changes nothing; results carry myNow and myDyn', () => {
  const mine = ['wr1', 'wr15a', 'mid_a', 'bench1', 'pick:2027-1'].map(asset);
  const theirs = ['top5', 'wr10', 'rb15', 'mid_b', 'bench2'].map(asset);
  const base = { mine, theirs, myWindow: 'Contender', theirWindow: 'Rebuilder', limit: 50 };
  assert.deepEqual(TE.findTrades({ ...base, tilt: 0 }, ctx), TE.findTrades(base, ctx));
  // wr15a (dv 6000, wn 6000) for vet_wr (dv 6500, wn 7400): +1400 now, +500 dyn
  const one = TE.findTrades({ mine: [asset('wr15a')], theirs: [asset('vet_wr')], myWindow: 'Contender', theirWindow: 'Rebuilder', requireMutual: false, maxEdge: 0.249 }, ctx);
  assert.equal(one.length, 1);
  assert.equal(one[0].myNow, 1400);
  assert.equal(one[0].myDyn, 500);
});

const tiltBase = () => ({
  mine: ['wr1', 'wr15a', 'mid_a', 'bench1', 'pick:2027-1', 'pick:2027-2'].map(asset),
  theirs: ['top5', 'wr10', 'rb15', 'mid_b', 'vet_wr', 'rookie_wr', 'pick:2028-1'].map(asset),
  myWindow: 'Contender', theirWindow: 'Contender', requireMutual: false, maxEdge: 0.249, limit: 60,
});

test('tilt 1 keeps only deals that add win-now, biggest first within the best band', () => {
  const res = TE.findTrades({ ...tiltBase(), tilt: 1 }, ctx);
  assert.ok(res.length > 0);
  for (const r of res) assert.ok(r.myNow > 0);
  const rank = (r) => ctx.bands.findIndex((b) => b.key === r.band.key);
  for (let i = 1; i < res.length; i++) assert.ok(rank(res[i - 1]) <= rank(res[i]), 'bands stay in order');
  const first = res[0];
  for (const r of res) if (rank(r) === rank(first)) assert.ok(first.myNow >= r.myNow);
});

test('tilt -1 mirrors: only deals that add dynasty value, biggest first within the best band', () => {
  const res = TE.findTrades({ ...tiltBase(), tilt: -1 }, ctx);
  assert.ok(res.length > 0);
  for (const r of res) assert.ok(r.myDyn > 0);
  const rank = (r) => ctx.bands.findIndex((b) => b.key === r.band.key);
  for (let i = 1; i < res.length; i++) assert.ok(rank(res[i - 1]) <= rank(res[i]));
  for (const r of res) if (rank(r) === rank(res[0])) assert.ok(res[0].myDyn >= r.myDyn);
});

test('tilt never promotes a lopsided deal over a fair one', () => {
  for (const tilt of [-1, -0.5, 0.5, 1]) {
    const res = TE.findTrades({ ...tiltBase(), tilt }, ctx);
    const rank = (r) => ctx.bands.findIndex((b) => b.key === r.band.key);
    for (let i = 1; i < res.length; i++) assert.ok(rank(res[i - 1]) <= rank(res[i]), `tilt ${tilt}`);
  }
});

test('tilt keeps the no-fleece rule and must-includes', () => {
  const res = TE.findTrades({ ...tiltBase(), maxEdge: 0.08, tilt: 1, mustGet: [asset('vet_wr')] }, ctx);
  for (const r of res) {
    assert.ok(Math.abs(r.edge) <= 0.08);
    assert.ok(r.get.some((a) => a.id === 'vet_wr'));
  }
});

test('exchangeRate: opposite signs give a rate, same direction gives null', () => {
  // give 796 long-term to add 412 now: 412/796 per dyn = 517.6 per 1,000
  const a = TE.exchangeRate({ myNow: 412, myDyn: -796 });
  assert.ok(Math.abs(a.nowPerThousandDyn - 517.59) < 0.01);
  // add 1,240 long-term, give up 380 now
  const b = TE.exchangeRate({ myNow: -380, myDyn: 1240 });
  assert.ok(Math.abs(b.nowPerThousandDyn - 306.45) < 0.01);
  assert.equal(TE.exchangeRate({ myNow: 210, myDyn: 340 }), null);
  assert.equal(TE.exchangeRate({ myNow: -5, myDyn: -9 }), null);
});

test('reportCard: clear winner, even, partial, empty', () => {
  const win = TE.reportCard({ aGot: [{ then: 1000, now: 1500 }], bGot: [{ then: 1000, now: 800 }] });
  assert.equal(win.a.delta, 500);
  assert.equal(win.b.delta, -200);
  assert.equal(win.swing, 700);
  assert.equal(win.winner, 'a');
  assert.equal(win.partial, false);
  const b = TE.reportCard({ aGot: [{ then: 1000, now: 900 }], bGot: [{ then: 1000, now: 1300 }] });
  assert.equal(b.winner, 'b');

  const even = TE.reportCard({ aGot: [{ then: 1000, now: 1010 }], bGot: [{ then: 1000, now: 990 }] });
  assert.equal(even.swing, 20);
  assert.equal(even.winner, null);

  const part = TE.reportCard({ aGot: [{ then: null, now: 700 }, { then: 300, now: 350 }], bGot: [{ then: 900, now: 900 }] });
  assert.equal(part.partial, true);
  assert.equal(part.a.then, 1000);
  assert.equal(part.a.now, 1050);
  assert.equal(part.a.delta, 50);

  const none = TE.reportCard({ aGot: [], bGot: [] });
  assert.deepEqual(none, { a: { then: 0, now: 0, delta: 0 }, b: { then: 0, now: 0, delta: 0 }, swing: 0, winner: null, partial: false });
});

test('position search: every deal brings back that position, paid for the way I asked', () => {
  const base = {
    mine: ['wr1', 'wr15a', 'mid_b', 'bench1', 'pick:2027-1', 'pick:2027-2', 'pick:2028-1'].map(asset),
    theirs: ['top5', 'wr10', 'rb15', 'mid_a', 'bench2', 'bench4', 'pick:2028-2'].map(asset),
    myWindow: 'Contender', theirWindow: 'Rebuilder', requireMutual: false, maxEdge: 0.249, limit: 50,
  };
  const at = (r, pos) => r.get.some((a) => a.type === 'player' && TE.assetValue(a, ctx).pos === pos);

  const rbForPicks = TE.findTrades({ ...base, getPos: 'RB', give: { players: false, picks: true } }, ctx);
  assert.ok(rbForPicks.length > 0);
  for (const r of rbForPicks) { assert.ok(at(r, 'RB')); assert.ok(r.give.every((a) => a.type === 'pick')); }
  // Fairest first, before the per-player cap trims the list
  const rank = (r) => ctx.bands.findIndex((b) => b.key === r.band.key);
  for (let i = 1; i < rbForPicks.length; i++) assert.ok(rank(rbForPicks[i - 1]) <= rank(rbForPicks[i]));

  const teForPlayers = TE.findTrades({ ...base, getPos: 'TE', give: { players: true, picks: false } }, ctx);
  assert.ok(teForPlayers.length > 0);
  for (const r of teForPlayers) { assert.ok(at(r, 'TE')); assert.ok(r.get.every((a) => TE.assetValue(a, ctx).value <= 2000), 'the TE is the main piece'); assert.ok(r.give.every((a) => a.type === 'player')); }

  // The add-on filter covers the other piece only
  const picksBack = TE.findTrades({ ...base, getPos: 'RB', get: { players: false, picks: true } }, ctx);
  assert.ok(picksBack.length > 0);
  for (const r of picksBack) { assert.ok(at(r, 'RB')); assert.equal(r.get.filter((a) => a.type === 'player').length, 1); }

  // One deal per player found
  const one = TE.findTrades({ ...base, getPos: 'RB', shapes: ['1-1', '2-1'], perTarget: 1 }, ctx);
  assert.equal(new Set(one.map((r) => r.get[0].id)).size, one.length);

  // With must-includes: a named non-RB needs an RB beside him, a named RB already counts
  const has = (list, id) => list.some((a) => a.id === id);
  const both = TE.findTrades({ ...base, getPos: 'RB', mustGet: [asset('wr10')], mustGive: [asset('wr1')] }, ctx);
  assert.ok(both.length > 0);
  for (const r of both) { assert.ok(at(r, 'RB') && has(r.get, 'wr10') && has(r.give, 'wr1')); }
  assert.deepEqual(TE.findTrades({ ...base, getPos: 'RB', mustGet: [asset('rb15')] }, ctx), TE.findTrades({ ...base, mustGet: [asset('rb15')] }, ctx));

  assert.deepEqual(TE.findTrades({ ...base, getPos: 'QB' }, ctx), [], 'they have no QB');
});

test('off limits: no deal sends them away, and my best player stays protected as before', () => {
  const base = {
    mine: ['wr1', 'wr15a', 'mid_a', 'bench1', 'pick:2027-1', 'pick:2027-2'].map(asset),
    theirs: ['top5', 'wr10', 'rb15', 'mid_b', 'vet_wr', 'bench2'].map(asset),
    myWindow: 'Contender', theirWindow: 'Rebuilder', requireMutual: false, maxEdge: 0.249, limit: 500,
  };
  const gives = (r, ref) => r.give.some((a) => TE.assetValue(a, ctx).key === TE.assetValue(asset(ref), ctx).key);
  assert.ok(TE.findTrades(base, ctx).some((r) => gives(r, 'wr15a')), 'he is in play without the list');
  const res = TE.findTrades({ ...base, keep: [asset('wr15a'), asset('pick:2027-1')] }, ctx);
  assert.ok(res.length > 0);
  for (const r of res) assert.ok(!gives(r, 'wr15a') && !gives(r, 'pick:2027-1'));
  // With wr1 off limits, wr15a must not inherit the "never give my best" rule
  const noBest = TE.findTrades({ ...base, keep: [asset('wr1')], shapes: ['1-1'] }, ctx);
  assert.ok(noBest.some((r) => gives(r, 'wr15a')));
  assert.deepEqual(TE.findTrades({ ...base, keep: [asset('mid_a')], mustGive: [asset('mid_a')] }, ctx), []);
  assert.deepEqual(TE.findTrades({ ...base, keep: [] }, ctx), TE.findTrades(base, ctx));
});
