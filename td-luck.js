/* ===========================================================
 * Vault > Records: Touchdown Luck + League Median cards.
 * Numbers come from td-engine.js; data/td-log-<season>.json is rebuilt by the
 * nightly job, so only finished weeks show here. Uses app.js helpers
 * ($, state, teamById, escapeHtml, empty, loading, fetchJSON).
 * =========================================================== */
const TDL = { view: 'overview', sort: {}, data: null, at: 0 };
const TDL_VIEWS = [['overview', 'Overview'], ['nukes', 'Nukes'], ['qbs', 'QBs'], ['bench', 'Bench']];
const TDL_STALE = 30 * 60 * 1000;

const tdlName = (id) => escapeHtml((teamById(id)?.name || `Team ${id}`).trim());
const tdlSigned = (v, d = 1) => { const t = Math.abs(v).toFixed(d); return Number(t) === 0 ? t : `${v > 0 ? '+' : '−'}${t}`; };
const tdlTone = (v) => (v >= 0.5 ? 'tdl-good' : v <= -0.5 ? 'tdl-bad' : '');
const tdlOrd = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;
const tdlS = (n, word, many) => `${n} ${n === 1 ? word : many || `${word}s`}`;
const tdlAvg = (rows, get) => (rows.length ? rows.reduce((s, r) => s + get(r), 0) / rows.length : 0);
// "Brissett" reads better than a full name in a small tag; keep suffixes out of it.
const tdlLast = (name) => escapeHtml(String(name).replace(/\s+(Jr\.?|Sr\.?|II|III|IV)$/, '').split(' ').slice(1).join(' ') || name);

async function tdlLoad() {
  if (TDL.data && Date.now() - TDL.at < TDL_STALE) return TDL.data;
  const [log, odds] = await Promise.all([
    fetchJSON(`./data/td-log-${CONFIG.SEASON}.json`),
    fetchJSON('./data/td-odds.json').catch(() => null),   // odds lines are extra; the card works without them
  ]);
  const s = TdEngine.season(log);
  TDL.data = {
    s, odds, td: TdEngine.tdTable(s), shape: TdEngine.shape(s), nukes: TdEngine.withoutNukes(s),
    qbs: TdEngine.qbImpact(s), bench: TdEngine.benchLuck(s), median: TdEngine.medianTable(s),
  };
  TDL.at = Date.now();
  return TDL.data;
}

async function renderTdLuck() {
  const body = $('#td-luck-body'), med = $('#median-body');
  if (!body || !med) return;
  $('#td-luck-season').textContent = `· ${CONFIG.SEASON}`;
  if (!TDL.data) body.innerHTML = med.innerHTML = loading('Counting touchdowns...');
  let d;
  try { d = await tdlLoad(); } catch (err) {
    console.warn('TD log load failed:', err);
    d = TDL.data;
  }
  if (!d || !d.s.weeks.length) {
    $('#td-luck-tabs').hidden = true;
    body.innerHTML = med.innerHTML = empty(d ? 'Shows up after the first finished week.' : 'Touchdown data is unavailable right now.');
    return;
  }
  const tabs = $('#td-luck-tabs');
  tabs.hidden = false;
  tabs.innerHTML = TDL_VIEWS.map(([k, label]) => `<button type="button" class="seg-btn ${k === TDL.view ? 'active' : ''}" data-tdl="${k}">${label}</button>`).join('');
  tabs.onclick = (e) => {
    const b = e.target.closest('[data-tdl]');
    if (!b) return;
    TDL.view = b.dataset.tdl;
    renderTdLuck();
  };
  body.innerHTML = { overview: tdlOverview, nukes: tdlNukes, qbs: tdlQbs, bench: tdlBench }[TDL.view](d);
  body.onclick = (e) => {
    const th = e.target.closest('[data-tdl-sort]');
    if (!th) return;
    const cur = TDL.sort[TDL.view], key = Number(th.dataset.tdlSort);
    TDL.sort[TDL.view] = { key, dir: cur?.key === key ? -cur.dir : key === 0 ? 1 : -1 };
    const left = $('.tdl-scroll', body)?.scrollLeft || 0;
    renderTdLuck().then(() => { const w = $('.tdl-scroll', body); if (w) w.scrollLeft = left; });
  };
  med.innerHTML = tdlMedian(d);
}

/* ---------- shared pieces ---------- */

const tdlMine = (rows) => rows.find((r) => r.id === state.myTeamId) || null;
const tdlThrough = (s) => `Finished weeks only, through Week ${s.weeks[s.weeks.length - 1]}.`;
const tdlStats = (cells) => `<div class="tdl-stats">${cells.map(([label, value, sub, tone]) =>
  `<div class="tdl-stat"><span>${label}</span><b class="${tone || ''}">${value}</b><small>${sub}</small></div>`).join('')}</div>`;
const tdlRank = (rows, get) => `${tdlOrd(TdEngine.rankOf(rows, get, state.myTeamId))} most of ${rows.length}`;

const tdlLuckRank = (rows, me) => {
  const best = TdEngine.rankOf(rows, (r) => r.net, me.id), worst = TdEngine.rankOf(rows, (r) => -r.net, me.id);
  return best <= worst ? (best === 1 ? 'luckiest' : `${tdlOrd(best)} luckiest`) : (worst === 1 ? 'unluckiest' : `${tdlOrd(worst)} unluckiest`);
};

/** cols: [label, sort value, cell html?]. First column is always the team. `start` = column sorted first. */
function tdlTable(rows, cols, start) {
  const { key, dir } = TDL.sort[TDL.view] || { key: start[0], dir: start[1] };
  const all = [['Team', (r) => tdlName(r.id).toLowerCase()], ...cols];
  const get = all[key][1];
  const sorted = rows.slice().sort((a, b) => { const x = get(a), y = get(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
  return `<div class="tdl-scroll"><table class="tdl-table">
    <thead><tr>${all.map(([label], i) => `<th aria-sort="${i === key ? (dir > 0 ? 'ascending' : 'descending') : 'none'}"><button type="button" data-tdl-sort="${i}">${label}${i === key ? (dir > 0 ? ' ▲' : ' ▼') : ''}</button></th>`).join('')}</tr></thead>
    <tbody>${sorted.map((r) => `<tr class="${r.id === state.myTeamId ? 'mine' : ''}"><td>${tdlName(r.id)}</td>${cols.map(([, g, cell]) => `<td>${cell ? cell(r) : g(r)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}
const tdlHow = (html) => `<details class="tdl-how"><summary>How this works</summary>${html}</details>`;
const tdlRec = TdEngine.recordText;
const tdlRecMove = (a, b) => (tdlRec(a) === tdlRec(b) ? `you'd still be <b>${tdlRec(a)}</b>` : `you go from <b>${tdlRec(a)}</b> to <b>${tdlRec(b)}</b>`);
const tdlWins = (r) => r.w + r.t / 2;

/* ---------- Overview ---------- */

function tdlOddsText(side, kind, odds) {
  const o = TdEngine.weekOdds(side, odds);
  if (!o) return '';
  const p = kind === 'many' ? o.scorers : o.td;
  if (p > 0.1) return '';
  return p < 0.01 ? ' · 1-in-100+ week' : ` · 1-in-${Math.round(1 / p)} week`;   // past 1 in 100 the estimate is too rough to quote
}

function tdlTag(who, side, hasX, odds) {
  const kind = TdEngine.tag(side);
  const nukes = side.nukes.map((p) => `${tdlLast(p.name)}&nbsp;${p.td}`).join(', ');
  const text = { nuke: `Nuke: ${nukes}`, solo: `One-man show: ${nukes}`, many: `${side.scorers} players scored`, quiet: `Quiet: ${tdlS(side.scorers, 'scorer')}` }[kind] || '';
  const rare = hasX ? tdlOddsText(side, kind, odds) : '';
  if (!text && !rare) return '';
  return `<span class="tdl-tag tdl-tag-${who === 'You' ? 'me' : 'opp'}">${who}: ${text || tdlS(side.td, 'TD')}${rare}</span>`;
}

function tdlWeekLog(d) {
  const games = d.s.games[state.myTeamId] || [];
  return `<h3 class="tdl-h">Week by week</h3>
    <div class="tdl-weeks">
      <div class="tdl-wk tdl-wk-head"><span></span><span></span><span>You</span><span>Them</span><span>Avg</span></div>
      ${games.slice().reverse().map((g) => `
      <div class="tdl-wk">
        <span class="tdl-res tdl-res-${g.res}">${g.res}<small>Wk ${g.week}</small></span>
        <span class="tdl-wk-main"><b>${tdlName(g.opp)}</b><small>${g.me.pts.toFixed(1)}–${g.them.pts.toFixed(1)}</small>
          <span class="tdl-tags">${tdlTag('You', g.me, g.hasX, d.odds)}${tdlTag('Them', g.them, g.hasX, d.odds)}</span></span>
        <b>${g.me.td}</b><b class="${g.them.td >= TdEngine.BIG_WEEK ? 'tdl-bad' : ''}">${g.them.td}</b><span class="tdl-dim">${d.s.weekAvg[g.week].toFixed(1)}</span>
      </div>`).join('')}
    </div>`;
}

function tdlOverview(d) {
  const me = tdlMine(d.td);
  const { s } = d;
  const gap = (v, who, whose) => (Math.abs(v) < 0.5 ? `${who} scored right about what ${whose} chances were worth` : `${who} scored ${Math.round(Math.abs(v))} ${v > 0 ? 'more' : 'fewer'} TD${Math.round(Math.abs(v)) === 1 ? '' : 's'} than ${whose} chances were worth`);
  const top = me ? `
    ${tdlStats([
      ['Your TDs', me.td, tdlRank(d.td, (r) => r.td)],
      ['League average', s.avgTd.toFixed(1), 'per team'],
      ['Scored on you', me.against, tdlRank(d.td, (r) => r.against)],
    ])}
    <p class="tdl-read">${gap(me.luckFor, 'Your starters', 'their')}. ${gap(me.luckAgainst, 'Your opponents', 'their')}.
      Net TD luck: <b class="${tdlTone(me.net)}">${tdlSigned(me.net)}</b>, ${tdlLuckRank(d.td, me)} of ${d.td.length}.
      Opponents scored ${TdEngine.BIG_WEEK}+ TDs in ${me.bigAgainst} of your ${me.games} games (league average ${tdlAvg(d.td, (r) => r.bigAgainst).toFixed(1)}).</p>
    ${tdlWeekLog(d)}` : '<p class="tdl-read">Pick your team to see your own numbers and weekly log.</p>';
  const late = s.xWeeks.length < s.weeks.length ? ` Expected TDs are in for ${s.xWeeks.length} of ${s.weeks.length} weeks, and luck only uses those.` : '';
  return `${top}
    <h3 class="tdl-h">All teams</h3>
    ${tdlTable(d.td, [
      ['Net luck', (r) => r.net, (r) => `<span class="${tdlTone(r.net)}">${tdlSigned(r.net)}</span>`],
      ['TDs', (r) => r.td], ['Against', (r) => r.against],
      ['Expected', (r) => r.x, (r) => r.x.toFixed(1)], ['Exp. against', (r) => r.xAgainst, (r) => r.xAgainst.toFixed(1)],
      [`Opp ${TdEngine.BIG_WEEK}+`, (r) => r.bigAgainst],
    ], [1, 1])}
    <p class="tdl-note">${tdlThrough(s)}${late}</p>
    ${tdlHow(`<p><b>TDs</b> count every touchdown your starters were paid for: passing, rushing, receiving and returns. If you start a QB and the receiver he throws to, that score counts twice, because it pays twice.</p>
      <p><b>Expected TDs</b> come from where and how each player was used: a carry at the 1 is worth far more than one at midfield.</p>
      <p><b>Net luck</b> is your TDs above expected, minus your opponents' TDs above expected. Plus is lucky. Every team's number adds up to zero.</p>
      <p><b>"1-in-20 week"</b> means a lineup with those same chances does at least that well about once in 20 weeks, based on ${d.odds ? `${d.odds.games.toLocaleString()} player games since ${d.odds.seasons[0]}` : 'past seasons'}. It is not a pregame prediction, and it treats teammates as independent.</p>`)}`;
}

/* ---------- Nukes ---------- */

function tdlFlip(f) {
  const bit = (side, pts, adj, who) => `${who} ${pts.toFixed(1)}${side.nukeTd ? ` − ${side.nukeTd * 6} (${side.nukes.map((p) => `${tdlLast(p.name)} ${p.td} TD`).join(', ')}) = ${adj.toFixed(1)}` : ' (no nuke)'}`;
  return `<li><b>Wk ${f.week} vs ${tdlName(f.opp)}: ${f.from} becomes ${f.to}.</b> ${bit(f.game.me, f.pts, f.adj, 'You')}. ${bit(f.game.them, f.oppPts, f.oppAdj, 'Them')}.</li>`;
}

function tdlNukes(d) {
  const rows = d.nukes.map((r) => ({ ...r, shape: d.shape.find((x) => x.id === r.id) }));
  const me = tdlMine(rows);
  const top = me ? `
    ${tdlStats([
      ['Your TDs, no nukes', me.tdLeft, `${me.td} with them`],
      ['League average', tdlAvg(rows, (r) => r.tdLeft).toFixed(1), `${d.s.avgTd.toFixed(1)} with them`],
      ['On you, no nukes', me.againstLeft, `${me.against} with them`],
    ])}
    <p class="tdl-read">You had ${tdlS(me.shape.own.nukes, 'nuke game')} (${me.shape.own.qbNukes} by QBs) and faced ${me.shape.opp.nukes} (${me.shape.opp.qbNukes} by QBs).
      Take every nuke player's TDs away from both sides and ${tdlRecMove(me.record, me.newRecord)}.
      Nukes aside, opponents average ${(me.shape.opp.scorers / me.games).toFixed(1)} different TD scorers a game against you (league average ${(tdlAvg(rows, (r) => r.shape.opp.scorers) / me.games).toFixed(1)}), with ${TdEngine.MANY}+ scorers ${tdlS(me.shape.opp.many, 'time')}.</p>
    ${me.flips.length ? `<h3 class="tdl-h">Games that flip</h3><ul class="tdl-list">${me.flips.map(tdlFlip).join('')}</ul>` : ''}` : '';
  return `${top}
    <h3 class="tdl-h">All teams</h3>
    ${tdlTable(rows, [
      ['Nukes', (r) => r.shape.own.nukes], ['Faced', (r) => r.shape.opp.nukes],
      ['TDs left', (r) => r.tdLeft], ['Against left', (r) => r.againstLeft],
      ['Record', (r) => tdlWins(r.record), (r) => tdlRec(r.record)], ['No nukes', (r) => tdlWins(r.newRecord), (r) => tdlRec(r.newRecord)],
      ['Scorers', (r) => r.shape.own.scorers], ['Scored on by', (r) => r.shape.opp.scorers],
    ], [3, -1])}
    <p class="tdl-note">${tdlThrough(d.s)}</p>
    ${tdlHow(`<p>A <b>nuke</b> is one starter with ${TdEngine.NUKE} or more TDs, QBs included. They're far more common for QBs, so QB nukes are counted out separately.</p>
      <p><b>No nukes</b> removes all of that player's TDs, then replays each game with 6 points off per TD for both teams. Yards and catches stay.</p>
      <p>None of this changes net TD luck on the Overview. A TD is worth 6 whether one player scores four or four players score one.</p>`)}`;
}

/* ---------- QBs ---------- */

function tdlQbs(d) {
  const rows = d.qbs, avg = d.s.avgQbPts, me = tdlMine(rows);
  const list = (title, games, own) => (games.length ? `<h3 class="tdl-h">${title}</h3><ul class="tdl-list">${games.map((g) => {
    const side = own ? g.me : g.them;
    const qb = side.starters.filter((p) => p.qb).map((p) => escapeHtml(p.name)).join(', ') || 'QB';
    return `<li><b>Wk ${g.week} vs ${tdlName(g.opp)}</b>, ${g.me.pts.toFixed(1)}–${g.them.pts.toFixed(1)}. ${qb}: ${side.qbPts.toFixed(1)} points, ${tdlS(side.qbTd, 'TD')}.</li>`;
  }).join('')}</ul>` : '');
  const top = me ? `
    ${tdlStats([
      ['Your QB TDs', me.qbTd, tdlRank(rows, (r) => r.qbTd)],
      ['League average', tdlAvg(rows, (r) => r.qbTd).toFixed(1), `${avg.toFixed(1)} pts/game`],
      ['QBs you faced', me.faceTd, `${me.facePpg.toFixed(1)} pts/game`],
    ])}
    <p class="tdl-read">Your QBs average ${me.ppg.toFixed(1)} points, against ${avg.toFixed(1)} for the league${me.starters > 2 ? `, across ${me.starters} different starters` : ''}.
      They are <b class="${tdlTone(me.qbLuck)}">${tdlSigned(me.qbLuck)}</b> TDs against expected. Everyone else on your team scored ${me.otherTd} (league average ${tdlAvg(rows, (r) => r.otherTd).toFixed(1)}).
      Remove QB points from both sides and ${tdlRecMove(me.record, me.noQbRecord)}.</p>
    ${list('Your QB carried you', me.carried, true)}${list('Beaten by a QB', me.beaten, false)}` : '';
  return `${top}
    <h3 class="tdl-h">All teams</h3>
    ${tdlTable(rows, [
      ['QB TDs', (r) => r.qbTd], ['vs Exp.', (r) => r.qbLuck, (r) => `<span class="${tdlTone(r.qbLuck)}">${tdlSigned(r.qbLuck)}</span>`],
      ['Pts/gm', (r) => r.ppg, (r) => r.ppg.toFixed(1)], ['Faced/gm', (r) => r.facePpg, (r) => r.facePpg.toFixed(1)],
      ['% of TDs', (r) => r.share, (r) => `${Math.round(r.share * 100)}%`],
      ['Carried', (r) => r.carried.length], ['Beaten by', (r) => r.beaten.length],
      ['Record', (r) => tdlWins(r.record), (r) => tdlRec(r.record)], ['No QBs', (r) => tdlWins(r.noQbRecord), (r) => tdlRec(r.noQbRecord)],
    ], [3, -1])}
    <p class="tdl-note">${tdlThrough(d.s)}</p>
    ${tdlHow(`<p><b>Carried</b> is a win that turns into a loss if your QB had scored the league average (${avg.toFixed(1)}) instead. <b>Beaten by</b> is the same test on the QB you lost to.</p>
      <p><b>No QBs</b> replays every game with QB points removed from both teams.</p>
      <p>QB numbers aren't all luck. Which QB you started each week is part of it, and expected TDs can run a little high or low for every QB: the average team's QBs are at ${tdlSigned(tdlAvg(rows, (r) => r.qbLuck))} this season.</p>`)}`;
}

/* ---------- Bench ---------- */

function tdlBench(d) {
  const rows = d.bench, me = tdlMine(rows);
  const pop = (p, team) => `<li><b>${escapeHtml(p.name)}</b> (${p.pos}), Wk ${p.week}${team ? `, ${team}` : ''}: ${p.td} TDs, ${p.pts.toFixed(1)} points</li>`;
  const top = me ? `
    ${tdlStats([
      ['TDs on your bench', me.td, tdlRank(rows, (r) => r.td)],
      ['League average', tdlAvg(rows, (r) => r.td).toFixed(1), 'per team'],
      ["Opponents' benches", me.against, 'TDs that never hit you'],
    ])}
    <p class="tdl-read">${me.qbTd} of your ${me.td} bench TDs came from spare QBs. A benched player scored 2 or more ${tdlS(me.pops.length, 'time')} (league average ${tdlAvg(rows, (r) => r.pops.length).toFixed(1)}); it happened on your opponents' benches ${me.popsAgainst} times.
      One lineup swap would have turned ${tdlS(me.costly.length, 'loss', 'losses')} into ${me.costly.length === 1 ? 'a win' : 'wins'} (league average ${tdlAvg(rows, (r) => r.costly.length).toFixed(1)}).</p>
    ${me.costly.length ? `<h3 class="tdl-h">Losses one swap would have won</h3><ul class="tdl-list">${me.costly.map((c) => `<li><b>Wk ${c.week} vs ${tdlName(c.opp)}</b>, lost by ${c.margin.toFixed(1)}: ${escapeHtml(c.swap.in.name)} (${c.swap.in.pts.toFixed(1)}) sat, ${escapeHtml(c.swap.out.name)} (${c.swap.out.pts.toFixed(1)}) started.</li>`).join('')}</ul>` : ''}
    ${me.pops.length ? `<h3 class="tdl-h">Your bench pop-offs</h3><ul class="tdl-list">${me.pops.map((p) => pop(p)).join('')}</ul>` : ''}` : '';
  const biggest = rows.flatMap((r) => r.pops.map((p) => ({ ...p, team: r.id }))).sort((a, b) => b.td - a.td || b.pts - a.pts).slice(0, 8);
  return `${top}
    ${biggest.length ? `<h3 class="tdl-h">Biggest in the league</h3><ul class="tdl-list">${biggest.map((p) => pop(p, tdlName(p.team))).join('')}</ul>` : ''}
    <h3 class="tdl-h">All teams</h3>
    ${tdlTable(rows, [
      ['Bench TDs', (r) => r.td], ['Non-QB', (r) => r.td - r.qbTd], ['2+ TD games', (r) => r.pops.length],
      ['Costly losses', (r) => r.costly.length], ['Opp. bench TDs', (r) => r.against],
    ], [1, -1])}
    <p class="tdl-note">${tdlThrough(d.s)}</p>
    ${tdlHow('<p>Counts bench spots only, not IR. A <b>costly loss</b> is one you would have won by swapping a single benched player into a spot he was eligible for.</p><p>This is hindsight, so read it as bad luck more than bad decisions. Bench TDs never count toward net TD luck.</p>')}`;
}

/* ---------- League Median ---------- */

function tdlMedian(d) {
  const spots = state.playoffTeamCount || 6;
  const rows = d.median, me = tdlMine(rows);
  const move = (r) => { const n = r.seed - r.medSeed; return n ? `<span class="${n > 0 ? 'tdl-good' : 'tdl-bad'}">${n > 0 ? '▲' : '▼'}${Math.abs(n)}</span>` : '<span class="tdl-dim">–</span>'; };
  const ins = rows.filter((r) => r.medSeed <= spots && r.seed > spots), outs = rows.filter((r) => r.medSeed > spots && r.seed <= spots);
  const names = (list) => list.map((r) => tdlName(r.id)).join(' and ');
  return `
    <p class="tdl-read">Every week you'd also get a win for beating the league's middle score, or a loss for missing it.
      ${me ? `You're <b>${tdlRec(me.record)}</b> and ${tdlOrd(me.seed)} now. With a median game you'd be <b>${tdlRec(me.both)}</b> and <b>${tdlOrd(me.medSeed)}</b>.` : ''}
      ${ins.length ? `${names(ins)} would move into the top ${spots}; ${names(outs)} would drop out.` : `The same ${spots} teams would be in the top ${spots}.`}</p>
    <div class="tdl-scroll"><table class="tdl-table">
      <thead><tr><th>Team</th><th>Combined</th><th>Now</th><th>Move</th><th>vs Median</th><th>Points</th></tr></thead>
      <tbody>${rows.map((r) => `<tr class="${r.id === state.myTeamId ? 'mine' : ''} ${r.medSeed === spots ? 'cut' : ''}">
        <td>${r.medSeed}. ${tdlName(r.id)}</td><td><b>${tdlRec(r.both)}</b></td><td>${tdlRec(r.record)} <span class="tdl-dim">(${tdlOrd(r.seed)})</span></td><td>${move(r)}</td><td>${tdlRec(r.med)}</td><td>${r.pf.toFixed(1)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="tdl-note">${tdlThrough(d.s)} Ties go to total points, like our real standings. This is only a what-if: it changes nothing in ESPN.</p>`;
}
