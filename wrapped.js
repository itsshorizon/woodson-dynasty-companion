/* ===========================================================
 * Season Wrapped: the full-screen, tap-through season recap.
 * The card sits under the playoff bracket on Standings once the regular season
 * is over. Numbers come from wrapped-engine.js, the plot from story-engine.js.
 *
 * Tap right/left to move, hold to pause, swipe-back or X to close. Slides
 * advance on their own unless the phone asks for reduced motion.
 *
 * To add a slide: write a function (L, t) => html and list it in WR_SLIDES.
 * Anything with class wr-in rises in, in the order given by --i.
 * =========================================================== */
const WR = { data: null, team: null, at: 0, slides: [], open: false, held: 0 };
const WR_FONT = 'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,500..900&display=swap';
const WR_SEEN = 'wrSeen';
const WR_COLORS = ['#ff4da6', '#ffd23f', '#3dffb0', '#4cc9f0', '#b69cff'];

const wrOrd = (n) => StoryEngine.ord(n);
const wrName = (id) => escapeHtml(teamById(id)?.name?.trim() || WR.data?.name(id) || `Team ${id}`);
const wrEsc = escapeHtml;
const wrI = (i, extra = '') => `style="--i:${i}${extra ? `;${extra}` : ''}"`;
const wrStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const wrPlural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
/** A number that counts up. Holds its final value in the markup, so it's right even without the animation. */
const wrNum = (v, d = 1, delay = 0) => `<span class="wr-n" data-to="${v}" data-d="${d}" data-delay="${delay}">${wrFmt(v, d)}</span>`;
const wrFmt = (v, d) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

/* ---------- card on Standings ---------- */

function renderWrappedCard() {
  const el = $('#wrapped-card');
  if (!el || typeof WrappedEngine === 'undefined') return;
  const regular = state.regularSeasonWeeks || 14;
  if (!state.teams.length || state.currentWeek <= regular) { el.hidden = true; return; }
  const games = StoryEngine.gamesFromSchedule(state.schedule, 1, regular);
  const log = StoryEngine.build(games).logs[state.myTeamId];
  let seen = false;
  try { seen = localStorage.getItem(WR_SEEN) === String(CONFIG.SEASON); } catch (err) { /* storage blocked */ }
  el.hidden = false;
  el.classList.toggle('unseen', !seen);
  el.innerHTML = `
    <span class="wrc-glow" aria-hidden="true"></span>
    <span class="wrc-text">
      <span class="wrc-kick">${CONFIG.SEASON} Season Wrapped</span>
      <span class="wrc-title">${log ? wrEsc(StoryEngine.headline(log)) : 'See the story of your season'}</span>
      <span class="wrc-sub">MVPs, rivals, draft grades and how it all played out</span>
    </span>
    <span class="wrc-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></span>`;
  el.onclick = openWrapped;
}

/* ---------- data ---------- */

async function wrLoad() {
  // The ending changes as playoff games finish, so a copy from before the final isn't reused after it.
  const decided = state.schedule.filter((m) => m.winner && m.winner !== 'UNDECIDED').length;
  if (WR.data && WR.decided === decided) return WR.data;
  const [log, weekly, extra] = await Promise.all([
    fetchJSON(`./data/td-log-${CONFIG.SEASON}.json`),
    Object.keys(state.weeklyHistory).length ? state.weeklyHistory : fetchJSON('./data/weekly.json').then((d) => (d.season === CONFIG.SEASON ? d.players : {})).catch(() => ({})),
    // Draft and move counts are extra: those slides drop out if ESPN is down.
    fetchLeague(['mDraftDetail', 'mTeam']).catch((err) => { console.warn('Wrapped: draft unavailable:', err); return null; }),
    typeof tcLoad === 'function' ? tcLoad() : null,
  ]);
  const picks = extra?.draftDetail?.picks;
  const L = WrappedEngine.league({
    log, weekly, values: (typeof TC !== 'undefined' && TC.values?.players) || {},
    picks: Object.keys(weekly).length ? picks : null,
    moves: extra?.teams?.every((t) => t.transactionCounter)
      ? Object.fromEntries(extra.teams.map((t) => [t.id, { adds: t.transactionCounter.acquisitions || 0, trades: t.transactionCounter.trades || 0 }])) : null,
    rosters: Object.fromEntries(state.teams.map((t) => [t.id, t.roster.map((p) => p.id)])),
    names: Object.fromEntries(state.teams.map((t) => [t.id, t.name.trim()])),
    schedule: state.schedule, spots: state.playoffTeamCount || 6,
    lastWeek: state.lastWeek,
  });
  if (extra) { WR.data = L; WR.decided = decided; }       // a partial load is used once, then retried
  return L;
}

/* ---------- pieces ---------- */

const wrSlot = { WSH: 'wsh', WAS: 'wsh', JAC: 'jax', LA: 'lar' };
function wrFace(p, cls = '', style = '') {
  const nfl = WR.L.info(p.id).nfl;
  const code = nfl && nfl !== 'FA' ? (wrSlot[nfl] || nfl.toLowerCase()) : null;
  const initials = p.name.split(' ').map((w) => w[0]).slice(0, 2).join('');
  return `<span class="wr-face ${cls}" ${style ? `style="${style}"` : ''}>
    <span class="wr-face-in"><i>${wrEsc(initials)}</i><img src="${CONFIG.ESPN_HEADSHOT}${p.id}.png" alt="" onload="this.previousElementSibling.remove()" onerror="this.remove()"></span>
    ${code ? `<img class="wr-nfl" src="https://a.espncdn.com/i/teamlogos/nfl/500/${code}.png" alt="" onerror="this.remove()">` : ''}
  </span>`;
}
const wrTeam = (id, size = 40, cls = '') => `<span class="wr-team ${cls}" style="--logo-size:${size}px">${teamLogoHTML(teamById(id), size)}</span>`;
const wrMeta = (p) => { const x = WR.L.info(p.id); return `<b>${wrEsc(p.pos)}</b>${x.nfl && x.nfl !== 'FA' ? ` • ${wrEsc(x.nfl)}` : ''}`; };
const wrHead = (kick, title) => `<div class="wr-kick wr-in" ${wrI(0)}>${kick}</div>${title ? `<h2 class="wr-h wr-in" ${wrI(1)}>${title}</h2>` : ''}`;
const wrPill = (value, label, i) => `<div class="wr-pill wr-in" ${wrI(i)}><b>${value}</b><span>${label}</span></div>`;
const wrFoot = (text, i = 14) => (text ? `<p class="wr-foot wr-in" ${wrI(i)}>${StoryEngine.tidy(text)}</p>` : '');
const wrRow = ({ face, tag = '', name, sub = '', value, small = '', tone = '', i, cls = '' }) => `
  <div class="wr-row wr-in ${cls}" ${wrI(i)}>${face}
    <span class="wr-row-main">${tag ? `<em class="${tone}">${tag}</em>` : ''}<b>${name}</b>${sub ? `<small>${sub}</small>` : ''}</span>
    <span class="wr-row-val ${tone}"><b>${value}</b>${small ? `<small>${small}</small>` : ''}</span></div>`;

const wrPlinth = (plate, a, b) => `
  <path d="M26 92h48l5 12H21z" fill="${b}"/><rect x="16" y="104" width="68" height="22" rx="3" fill="${a}"/>
  <rect x="25" y="109" width="50" height="13" rx="2" fill="#11140f"/><text x="50" y="119" text-anchor="middle" class="wr-plate">${plate}</text>`;
/** Two trophies, drawn here: a gold cup, and a throne for the other end of the table. */
function wrTrophy(kind, plate) {
  const id = `wrt${kind}${plate.replace(/\W/g, '')}`;
  return kind === 'gold' ? `<svg class="wr-trophy" viewBox="0 0 100 130" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0a8"/><stop offset=".35" stop-color="#f3b61f"/><stop offset=".7" stop-color="#b9770e"/><stop offset="1" stop-color="#ffd86b"/></linearGradient></defs>
      <path d="M26 18H10c-3 22 8 34 23 36M74 18h16c3 22-8 34-23 36" fill="none" stroke="url(#${id})" stroke-width="6" stroke-linecap="round"/>
      <path d="M23 8h54c0 34-7 56-27 58C30 64 23 42 23 8z" fill="url(#${id})"/><ellipse cx="50" cy="9" rx="27" ry="5" fill="#8a5a0b"/>
      <path d="M50 22l4.6 9.4 10.4 1.5-7.5 7.3 1.8 10.3L50 45.6l-9.3 4.9 1.8-10.3-7.5-7.3 10.4-1.5z" fill="#fff6cf" opacity=".9"/>
      <path d="M45 66h10l3 26H42z" fill="url(#${id})"/>${wrPlinth(plate, '#d99a1c', '#f3c44d')}</svg>`
    : `<svg class="wr-trophy" viewBox="0 0 100 130" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".6" stop-color="#cfd9d5"/><stop offset="1" stop-color="#8fa09a"/></linearGradient></defs>
      <rect x="24" y="6" width="52" height="32" rx="6" fill="url(#${id})"/><rect x="21" y="3" width="58" height="8" rx="4" fill="#e9f0ed"/><rect x="31" y="17" width="10" height="4" rx="2" fill="#7f918a"/>
      <ellipse cx="50" cy="45" rx="31" ry="10" fill="#f6faf8"/><ellipse cx="50" cy="45" rx="21" ry="5.5" fill="#54433a"/>
      <path d="M20 47c2 18 14 25 20 27l-3 18h26l-3-18c6-2 18-9 20-27-8 9-52 9-60 0z" fill="url(#${id})"/>${wrPlinth(plate, '#8a9691', '#b9c6c1')}</svg>`;
}

/* ---------- slides ---------- */

function wrIntro(L, t) {
  const n = L.teams.length;
  const bars = [['Scoring', L.ranks.scoring(t.id)], ['Luck', L.ranks.luck(t.id)], ['Consistency', L.ranks.consistency(t.id)], ...(L.ranks.moves ? [['Roster moves', L.ranks.moves(t.id)]] : [])];
  const fan = [t.top5[3], t.top5[1], t.top5[0], t.top5[2], t.top5[4]].filter(Boolean);
  return `${wrHead(`${L.season} regular season wrapped`, `You went ${t.rec} and finished ${wrOrd(t.place)}`)}
    <div class="wr-fan">${fan.map((p, i) => `<span class="wr-in wr-pop" ${wrI(3 + Math.abs(i - 2))}>${wrFace(p, p === t.top5[0] ? 'hero' : '')}</span>`).join('')}</div>
    <div class="wr-type wr-in" ${wrI(6)}><em>Season type</em><b>${t.type.name}</b><p>${wrEsc(t.type.stat)}. ${wrEsc(t.type.line)}</p><span class="wr-type-emoji" aria-hidden="true">${t.type.emoji}</span></div>
    <div class="wr-pills">${wrPill(wrNum(Math.round(t.pf), 0, 500), 'Points scored', 8)}${wrPill(wrFmt(t.high, 1), `Best · Week ${t.log.find((g) => g.pts === t.high).week}`, 9)}${wrPill(t.streak, 'Best win streak', 10)}</div>
    <div class="wr-sub wr-in" ${wrI(11)}>Your rank out of ${n}</div>
    <div class="wr-bars2">${bars.map(([label, r], i) => `<div class="wr-bar2 wr-in" ${wrI(12 + i)}><span>${label}</span><i class="${r <= n / 3 ? 'good' : r <= (2 * n) / 3 ? 'mid' : 'bad'}"><u style="--w:${((n + 1 - r) / n) * 100}%"></u></i><b>${wrOrd(r)}</b></div>`).join('')}</div>
    ${wrFoot(`The scores say you earned ${wrFmt(t.exp, 1)} wins. You got ${t.record.w}.`, 17)}`;
}

function wrMvp(L, t) {
  const p = t.mvp;
  return `${wrHead('Your regular season MVP')}
    <div class="wr-hero gold"><span class="wr-hero-face wr-in wr-pop" ${wrI(1)}><i class="wr-ring"></i><i class="wr-ring two"></i>${wrFace(p, 'xl')}</span><span class="wr-in wr-drop" ${wrI(3)}>${wrTrophy('gold', 'MVP')}</span></div>
    <h2 class="wr-wide wr-in" ${wrI(4)}>${wrEsc(p.name)}</h2><p class="wr-meta wr-in" ${wrI(5)}>${wrMeta(p)}</p>
    <div class="wr-big wr-in" ${wrI(6)}>${wrNum(p.pts, 1, 450)}</div><p class="wr-cap wr-in" ${wrI(6)}>Points in your starting lineup</p>
    <div class="wr-pills">${wrPill(wrFmt(p.best.pts, 1), `Best · Week ${p.best.week}`, 9)}${wrPill(wrFmt(p.ppg, 1), 'Per start', 11)}${wrPill(`${Math.round(t.mvpShare * 100)}%`, 'Of your points', 13)}</div>
    <div class="wr-sub mid wr-in" ${wrI(16)}>Your record when ${wrEsc(t.mvpLast)} scored</div>
    <div class="wr-split wr-in" ${wrI(17)}><span><b>${t.mvpSplit.over}</b>${t.mvpSplit.line}+ points</span><span><b>${t.mvpSplit.under}</b>Under ${t.mvpSplit.line}</span></div>
    ${wrFoot(`In your lineup for ${wrPlural(p.starts, 'week')}.`, 19)}`;
}

function wrMvps(L, t) {
  const n = L.mvps.length, max = L.mvps[0].pts, r = t.mvpRank;
  const line = r === 1 ? 'Yours was the best.' : r === n ? 'Yours was the worst.' : `Yours ranked ${wrOrd(r)}.`;
  return `${wrHead("Every team's MVP", `Every team had an MVP. ${line}`)}
    <div class="wr-list tight">${L.mvps.map((p, i) => `
      <div class="wr-fill wr-in ${p.team === t.id ? 'me' : ''}" ${wrI(2 + i, `--w:${(p.pts / max) * 96}%`)}><u></u><span class="wr-rank">${i + 1}</span>${wrFace(p)}
        <span class="wr-row-main"><b>${wrEsc(p.name)}</b><small>${wrName(p.team)} · ${p.pos}</small></span><span class="wr-row-val"><b>${wrFmt(p.pts, 1)}</b></span></div>`).join('')}</div>`;
}

function wrCore(L, t) {
  const share = Math.round(t.top5Share * 100), R = 80, C = 2 * Math.PI * R;
  let at = 0;
  const arcs = t.top5.map((p, i) => {
    const len = p.share * C, mid = (at + p.share / 2) * 2 * Math.PI - Math.PI / 2;
    const html = {
      arc: `<circle class="wr-arc" cx="110" cy="110" r="${R}" stroke="${WR_COLORS[i]}" style="--len:${len - 2};--gap:${C - len + 2};--i:${i}" stroke-dashoffset="${-at * C}"/>`,
      face: `<span class="wr-donut-face wr-in wr-pop" ${wrI(4 + i * 1.5, `left:${((110 + Math.cos(mid) * R) / 220) * 100}%;top:${((110 + Math.sin(mid) * R) / 220) * 100}%;--ring:${WR_COLORS[i]}`)}>${wrFace(p)}</span>`,
    };
    at += p.share;
    return html;
  });
  const foot = share >= 60 ? 'Top heavy. One bad ankle from disaster.' : share >= 50 ? 'Stars up top, helpers underneath.' : 'A real team effort. Suspicious.';
  return `${wrHead('Your core', `Your top 5 scored ${share}% of your points`)}
    <div class="wr-donut wr-in" ${wrI(2)}><svg viewBox="0 0 220 220" aria-hidden="true"><circle class="wr-track" cx="110" cy="110" r="${R}"/>${arcs.map((a) => a.arc).join('')}</svg>${arcs.map((a) => a.face).join('')}
      <span class="wr-donut-mid"><b>${wrNum(share, 0, 300)}%</b><small>of your points</small></span></div>
    <div class="wr-list">${t.top5.map((p, i) => wrRow({ face: `<i class="wr-dot" style="background:${WR_COLORS[i]}"></i>${wrFace(p)}`, name: wrEsc(p.name), sub: `${p.pos} · ${Math.round(p.share * 100)}%`, value: wrFmt(p.pts, 1), i: 9 + i * 1.5 })).join('')}</div>
    ${wrFoot(foot, 18)}`;
}

function wrLvp(L, t) {
  const p = t.lvp, r = t.rock;
  return `${wrHead('Your dead weight')}
    <div class="wr-hero bad"><span class="wr-hero-face wr-in wr-pop" ${wrI(1)}>${wrFace(p, 'xl')}<span class="wr-stamp" aria-hidden="true">💩</span></span><span class="wr-in wr-drop" ${wrI(3)}>${wrTrophy('throne', 'LVP')}</span></div>
    <h2 class="wr-wide wr-in" ${wrI(4)}>${wrEsc(p.name)}</h2><p class="wr-meta wr-in" ${wrI(5)}>${wrMeta(p)}</p>
    <div class="wr-big wr-in" ${wrI(6)}>${wrNum(p.ppg, 1, 450)}</div><p class="wr-cap wr-in" ${wrI(6)}>Points per start</p>
    <div class="wr-pills">${wrPill(p.starts, 'Starts', 9)}${wrPill(wrFmt(p.pts, 1), 'Total points', 10)}</div>
    ${t.drag.length ? `<div class="wr-sub wr-in" ${wrI(12)}>Also dragging you down</div><div class="wr-list">${t.drag.map((d, i) => wrRow({ face: wrFace(d), name: wrEsc(d.name), sub: `${d.pos} · ${wrPlural(d.starts, 'start')} · ${wrFmt(d.pts, 1)} total`, value: wrFmt(d.ppg, 1), small: 'per start', tone: 'bad-v', i: 13 + i })).join('')}</div>` : ''}
    ${wrFoot(`Rock bottom: ${wrEsc(r.name)} gave you ${wrFmt(r.pts, 1)} in Week ${r.week}.`, 17)}`;
}

function wrLeaders(L, t) {
  const max = Math.max(...t.leaders.map((p) => p.pts));
  const { times, name } = t.mostLed;
  return `${wrHead('Your top scorer, every week', `${wrEsc(WrappedEngine.lastName(name))} led your team ${times === 1 ? 'once' : `${times} times`}`)}
    <div class="wr-grid4">${t.leaders.map((p, i) => `<div class="wr-cell wr-in wr-pop" ${wrI(2 + i, `--ring:var(--wr-${p.res === 'W' ? 'good' : 'bad'})`)}>${wrFace(p, 'ringed')}<b class="${p.pts === max ? 'hot' : ''}">${wrFmt(p.pts, 1)}</b><small>Week ${p.week}</small></div>`).join('')}</div>
    ${wrFoot('Green ring, you won. Red ring, you lost.', 18)}`;
}

/* The plot. The line draws itself across the weeks and each chapter card
 * lights up as the line reaches it. */
const WR_DRAW = 6500;
function wrStory(L, t) {
  const n = L.teams.length, W = 340, H = 168, x0 = 26, x1 = 330, y0 = 14, y1 = 148;
  const last = t.log.length, X = (i) => x0 + (i / (last - 1)) * (x1 - x0), Y = (place) => y0 + ((place - 1) / (n - 1)) * (y1 - y0);
  const pts = t.log.map((g, i) => [X(i), Y(g.place)]);
  const { chapters, turn, headline, epilogue } = t.story;
  const idx = (week) => t.log.findIndex((g) => g.week === week);
  const at = (i) => Math.round(500 + (i / (last - 1)) * WR_DRAW);
  const cutY = Y(L.spots + 0.5);
  // Put the playoff-line label in the stretch where your line stays farthest from it.
  const room = (k) => Math.min(...pts.filter(([x]) => x > x0 + k * 62 - 24 && x < x0 + k * 62 + 88).map(([, y]) => Math.abs(y - cutY + 6)));
  const spot = [0, 1, 2, 3].reduce((a, k) => (room(k) > room(a) ? k : a), 0);
  const bands = chapters.map((c, k) => {
    const a = k ? (X(idx(c.from)) + X(idx(c.from) - 1)) / 2 : x0 - 8, b = k < chapters.length - 1 ? (X(idx(c.to)) + X(idx(c.to) + 1)) / 2 : x1 + 8;
    return `<rect class="wr-band ${c.mood}" x="${a}" y="${y0 - 10}" width="${b - a}" height="${y1 - y0 + 20}" style="--t:${at(idx(c.from))}ms"/>`;
  }).join('');
  const ti = turn ? idx(turn.game.week) : -1;
  const turnText = turn ? (() => {
    const g = turn.game, opp = wrName(g.opp);
    return `<p class="wr-turn" style="--t:${at(ti)}ms"><b>The turning point.</b> Week ${g.week}: ${StoryEngine.tidy(`${g.res === 'W' ? `${wrFmt(g.pts, 1)} to beat` : 'you lost to'} ${opp}${g.res === 'W' ? '' : ` by ${wrFmt(-g.margin, 1)}`}.`)}</p>`;
  })() : '';
  return `${wrHead('The story of your season', wrEsc(headline))}
    <div class="wr-plot wr-in" ${wrI(2, `--draw:${WR_DRAW}ms`)} role="img" aria-label="Your standings place by week: ${t.log.map((g) => `week ${g.week} ${wrOrd(g.place)}`).join(', ')}">
      <svg viewBox="0 0 ${W} ${H}">${bands}
        <line class="wr-cut" x1="${x0 - 8}" x2="${x1 + 8}" y1="${cutY}" y2="${cutY}"/><text class="wr-ax" x="${x0 + 4 + spot * 62}" y="${cutY - 4}">playoff line</text>
        ${[1, n].map((p) => `<text class="wr-ax" x="0" y="${Y(p) + 3}">${wrOrd(p)}</text>`).join('')}
        ${t.log.filter((g, i) => i === 0 || i === last - 1 || i === Math.floor(last / 2)).map((g) => `<text class="wr-ax" x="${X(idx(g.week))}" y="${H - 2}" text-anchor="${g.week === t.log[last - 1].week ? 'end' : 'middle'}">Wk ${g.week}</text>`).join('')}</svg>
      <svg class="wr-line" viewBox="0 0 ${W} ${H}"><path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('')}"/></svg>
      <svg viewBox="0 0 ${W} ${H}">${pts.map((p, i) => `<circle class="wr-pt ${t.log[i].res} ${i === ti ? 'turn' : ''}" cx="${p[0]}" cy="${p[1]}" r="${i === last - 1 ? 6 : 4}" style="--t:${at(i)}ms"/>`).join('')}</svg>
    </div>
    <div class="wr-chaps">${chapters.map((c, k) => `
      <div class="wr-chap ${c.mood}" style="--t:${at(idx(c.from))}ms"><span class="wr-chap-n">${k + 1}</span><div><h3>${wrEsc(c.title)}<small>Weeks ${c.from}–${c.to}</small></h3><p>${wrEsc(c.text)}</p></div></div>`).join('')}</div>
    ${turnText}<p class="wr-epi" style="--t:${at(last - 1) + 500}ms">${wrEsc(epilogue)}</p>`;
}

function wrRivals(L, t) {
  const card = (r, kind, i) => (r ? `
    <div class="wr-rival ${kind} wr-in" ${wrI(i)}><em>${kind === 'good' ? 'Your punching bag' : 'Your nemesis'}</em>
      <span class="wr-rival-logo">${wrTeam(r.opp, 72)}<i aria-hidden="true">${kind === 'good' ? '🥊' : '💀'}</i></span><strong>${wrName(r.opp)}</strong><b class="wr-rival-rec">${r.rec}</b><small>this season</small><hr>
      ${[[`${Math.round(r.pct * 100)}%`, 'Win rate'], [wrFmt(r.mine, 1), 'Your avg'], [wrFmt(r.theirs, 1), 'Their avg'], [`${r.diff > 0 ? '+' : '−'}${wrFmt(Math.abs(r.diff), 1)}`, 'Point diff']].map(([v, l]) => `<p><b>${v}</b><span>${l}</span></p>`).join('')}</div>` : '');
  const title = t.bag && t.nemesis ? 'One you own, one owns you' : t.bag ? 'Nobody owned you' : 'Everybody got a piece of you';
  const foot = t.nemesis ? `${t.nemesis.rec} against ${wrName(t.nemesis.opp)}. ${t.nemesis.games > 1 ? 'They live in your head rent-free.' : 'You only got one shot at them.'}` : '';
  return `${wrHead('Friends and enemies', title)}<div class="wr-two">${card(t.bag, 'good', 3)}${card(t.nemesis, 'bad', 7)}</div>${wrFoot(foot, 12)}`;
}

function wrClose(L, t) {
  const [g, ...rest] = L.closest, mineAt = L.closest.findIndex((x) => x.winner === t.id || x.loser === t.id), m = L.closest[mineAt];
  const side = (id, pts, won) => `<span class="${won ? 'won' : ''}">${wrTeam(id, 58)}<strong>${wrName(id)}</strong><b>${wrFmt(pts, 2)}</b></span>`;
  const foot = !m ? '' : mineAt === 0 ? `The closest game of the season, and you ${m.winner === t.id ? 'won' : 'lost'} it.`
    : `Your closest: ${m.winner === t.id ? `beat ${wrName(m.loser)}` : `lost to ${wrName(m.winner)}`} by ${wrFmt(m.gap, 2)} in Week ${m.week}.`;
  return `${wrHead('Down to the wire', t.closeCount ? `You went ${t.close} in close games` : 'You never played a close one')}
    <div class="wr-duel wr-in" ${wrI(3)}><em>Closest game in the league · Week ${g.week}</em><div>${side(g.winner, g.wp, true)}<span class="wr-by">Won by<b>${wrNum(g.gap, 2, 300)}</b></span>${side(g.loser, g.lp)}</div></div>
    <div class="wr-sub wr-in" ${wrI(6)}>Other nail-biters in the league</div>
    <div class="wr-list">${rest.slice(0, 4).map((x, i) => wrRow({ face: wrTeam(x.winner, 34), tag: `#${i + 2} closest · Week ${x.week}`, name: wrName(x.winner), sub: `beat ${wrName(x.loser)}`, value: `By ${wrFmt(x.gap, 2)}`, small: `${wrFmt(x.wp, 2)} – ${wrFmt(x.lp, 2)}`, i: 7 + i * 1.5, cls: [x.winner, x.loser].includes(t.id) ? 'me' : '' })).join('')}</div>
    ${wrFoot(`${foot} Close means under ${StoryEngine.CLOSE} points.`, 14)}`;
}

function wrScores(L, t) {
  const top = L.scores.slice(0, 5), mine = top.filter((x) => x.team === t.id).length;
  const pod = (x, place, i) => `<div class="wr-pod p${place} wr-in" ${wrI(i)}><span class="wr-crown" aria-hidden="true">👑</span>${wrTeam(x.team, place === 1 ? 70 : 52)}<strong>${wrName(x.team)}</strong><b>${wrFmt(x.pts, 2)}</b><small>Week ${x.week}</small><i>${place}</i></div>`;
  const who = top[0].team === t.id ? 'You' : wrName(top[0].team);
  const best = L.scores.findIndex((x) => x.team === t.id);
  return `${wrHead('Highest scores of the season', `${who} dropped ${wrFmt(top[0].pts, 2)} in Week ${top[0].week}`)}
    <div class="wr-podium">${pod(top[1], 2, 7)}${pod(top[0], 1, 11)}${pod(top[2], 3, 3)}</div>
    <div class="wr-list">${top.slice(3).map((x, i) => wrRow({ face: wrTeam(x.team, 34), tag: `#${i + 4} · Week ${x.week}`, name: wrName(x.team), value: wrFmt(x.pts, 2), small: 'points', i: 15 + i * 2, cls: x.team === t.id ? 'me' : '' })).join('')}</div>
    ${wrFoot(mine ? `${mine === 1 ? 'One' : mine} of the top five ${mine === 1 ? 'was' : 'were'} yours.` : `None of these were yours. Your ${wrFmt(t.high, 1)} was ${wrOrd(best + 1)} best.`, 20)}`;
}

const wrMove = (r) => `${r.pos}${r.drafted} → ${r.finished ? r.pos + r.finished : 'unranked'}`;
function wrDraft(L, t) {
  const D = L.draft, first = D.classes[0], last = D.classes[D.classes.length - 1], mine = t.draft;
  const end = (c, kind, i) => `<div class="wr-in wr-drop" ${wrI(i)}>${wrTrophy(kind, c.grade)}<strong>${wrName(c.team)}</strong><span class="wr-trio">${c.top.slice(0, 3).map((p) => wrFace(p)).join('')}</span><small>${wrFmt(c.pts, 0)} pts from ${c.picks.length} picks</small></div>`;
  const row = (r, tag, tone, value, small, sub, i) => wrRow({ face: wrFace(r), tag, tone, name: wrEsc(r.name), sub, value, small, i });
  return `${wrHead('Draft awards', `${first.team === t.id ? 'You' : wrName(first.team)} won the draft`)}
    <div class="wr-ends">${end(first, 'gold', 2)}${end(last, 'throne', 5)}</div>
    <div class="wr-list tight">
      ${row(D.steal, 'Steal of the draft', 'good-v', wrMove(D.steal), 'drafted → finished', wrName(D.steal.team), 8)}
      ${row(D.bust, 'Bust of the draft', 'bad-v', wrMove(D.bust), 'drafted → finished', wrName(D.bust.team), 10)}
      ${row(D.best, 'Best of the class', 'gold-v', wrFmt(D.best.pts, 1), 'points', wrName(D.best.team), 12)}
      ${D.away ? row(D.away, 'The one that got away', 'bad-v', `+${wrFmt(D.away.gap, 1)}`, 'more points', `${wrName(D.away.passedBy)} took ${wrEsc(WrappedEngine.lastName(D.away.took))}`, 14) : ''}
      ${row(D.trusted, 'Most trusted', 'cool-v', D.trusted.starts, 'starts', wrName(D.trusted.team), 16)}</div>
    ${wrFoot(`${mine ? `You came ${wrOrd(mine.rank)} of ${D.classes.length} with ${/^[AF]/.test(mine.grade) ? 'an' : 'a'} ${mine.grade}. ` : ''}Graded on ${L.season} points only.`, 19)}`;
}

function wrClass(L, t) {
  const c = t.draft;
  const card = (r, label, tone, emoji, i) => `<div class="wr-pick wr-in ${tone}" ${wrI(i)}>${wrFace(r, 'lg ringed')}<span><strong>${label} <i aria-hidden="true">${emoji}</i></strong><b>${wrEsc(r.name)}</b><small>Round ${r.round}. Drafted ${r.pos}${r.drafted}, finished ${r.finished ? r.pos + r.finished : 'unranked'}</small>${r.best ? `<small>Best game: ${wrFmt(r.best.pts, 1)} in Week ${r.best.week}</small>` : ''}</span><em>${wrFmt(r.pts, 0)}<small>points</small></em></div>`;
  const shown = c.picks.slice(0, 15);
  return `${wrHead(`Your draft class · ${wrOrd(c.rank)} of ${L.draft.classes.length}`, `Draft grade: ${c.grade}`)}
    ${card(c.steal, 'Steal', 'good', '💎', 2)}${card(c.bust, 'Bust', 'bad', '🗑️', 5)}${card(c.star, 'Top scorer', 'vio', '⭐', 8)}
    <div class="wr-grid5">${shown.map((r, i) => `<div class="wr-cell wr-in wr-pop" ${wrI(11 + i * 0.7, `--ring:var(--wr-${r.vsSlot >= 0 ? 'good' : 'bad'})`)}>${wrFace(r, 'ringed')}<strong>${wrEsc(WrappedEngine.lastName(r.name))}</strong><small>Rd ${r.round} · ${Math.round(r.pts)}</small></div>`).join('')}</div>
    ${wrFoot(`${c.picks.length > 15 ? `Plus ${c.picks.length - 15} more picks. ` : ''}Green beat their draft spot, red fell short.`, 23)}`;
}

function wrOutlook(L, t) {
  const o = t.outlook, n = L.teams.length;
  const list = (rows, i) => `<div class="wr-list">${rows.map((p, k) => wrRow({ face: wrFace(p), name: wrEsc(p.name), sub: `${p.pos}${p.nfl ? ` · ${wrEsc(p.nfl)}` : ''} · Age ${Math.floor(p.age)}`, value: wrFmt(p.pts, 1), small: p.rank ? p.pos + p.rank : '', i: i + k })).join('')}</div>`;
  return `${wrHead('Your dynasty outlook', o.title)}
    <div class="wr-pills">${wrPill(t.rec, `${wrOrd(t.place)} of ${n}`, 3)}${wrPill(wrOrd(o.valueRank), 'In roster value', 4)}${wrPill(o.coreAge ? wrFmt(o.coreAge, 1) : '?', 'Core age', 5)}</div>
    ${o.young.length ? `<div class="wr-sub wr-in" ${wrI(6)}>Young core · ${o.youngRank === 1 ? '' : `${wrOrd(o.youngRank)} `}youngest lineup</div>${list(o.young, 7)}` : ''}
    ${o.clock.length ? `<div class="wr-sub wr-in" ${wrI(12)}>The clock is ticking</div>${list(o.clock, 13)}` : ''}
    ${wrFoot(wrEsc(o.line), 16)}`;
}

function wrYearbook(L, t) {
  const order = [t, ...L.teams.filter((x) => x.id !== t.id).sort((a, b) => a.place - b.place)];
  return `${wrHead('The Woodson Clan yearbook', `Class of ${L.season}`)}
    <div class="wr-grid3">${order.map((x, i) => `<div class="wr-cell wr-in wr-pop ${x.id === t.id ? 'me' : ''}" ${wrI(2 + i)}><span class="wr-yb">${wrTeam(x.id, 62)}<i aria-hidden="true">${x.type.emoji}</i></span><strong>${x.type.name.replace(/^The /, '')}</strong><b>${wrEsc(x.type.stat)}</b><small>${wrName(x.id)}</small></div>`).join('')}</div>`;
}

function wrFinale(L, t) {
  const cell = (tone, tag, name, value, small, i, face = '') => `<div class="wr-mo ${tone} wr-in" ${wrI(i)}>${face}<em>${tag}</em><strong>${name}</strong><b>${value}</b><small>${small}</small></div>`;
  const n = L.teams.length, b = t.bestGame, r = t.rock;
  return `<div class="wr-kick wr-in" ${wrI(0)}>${L.season} Wrapped · ${wrName(t.id)}</div>
    <div class="wr-final wr-in" ${wrI(1)}><span class="wr-yb">${wrTeam(t.id, 66)}<i aria-hidden="true">${t.type.emoji}</i></span><span><em>Season type</em><b>${t.type.name}</b><small>${wrEsc(t.type.stat)}</small></span></div>
    <div class="wr-pills">${wrPill(t.rec, `Record<br>${wrOrd(t.place)}`, 3)}${wrPill(StoryEngine.recText({ ...t.allPlay, t: 0 }), `All-play<br>${wrOrd(L.ranks.allPlay(t.id))}`, 4)}${wrPill(wrFmt(t.pf, 0), `Points<br>${wrOrd(t.pfRank)} of ${n}`, 5)}</div>
    <div class="wr-mos"><div class="wr-sub mid good wr-in" ${wrI(6)}>Best moments</div><div class="wr-sub mid bad wr-in" ${wrI(6)}>Worst moments</div>
      ${cell('good', 'MVP', wrEsc(t.mvp.name), wrFmt(t.mvp.pts, 1), 'points', 8, wrFace(t.mvp, 'ringed', '--ring:var(--wr-good)'))}
      ${cell('bad', 'LVP', wrEsc(t.lvp.name), wrFmt(t.lvp.ppg, 1), `per start · ${wrPlural(t.lvp.starts, 'start')}`, 9, wrFace(t.lvp, 'ringed', '--ring:var(--wr-bad)'))}
      ${cell('good', 'Best game', wrEsc(b.name), wrFmt(b.pts, 1), `Week ${b.week}`, 11)}${cell('bad', 'Rock bottom', wrEsc(r.name), wrFmt(r.pts, 1), `Week ${r.week}`, 12)}
      ${t.bigWin ? cell('good', 'Biggest win', `vs ${wrName(t.bigWin.opp)}`, `+${wrFmt(t.bigWin.margin, 1)}`, `Week ${t.bigWin.week}`, 14) : '<div></div>'}
      ${t.bigLoss ? cell('bad', 'Worst loss', `vs ${wrName(t.bigLoss.opp)}`, `−${wrFmt(-t.bigLoss.margin, 1)}`, `Week ${t.bigLoss.week}`, 15) : '<div></div>'}</div>
    <div class="wr-btns wr-in" ${wrI(17)}><button type="button" data-wr="replay">Replay</button><button type="button" data-wr="close" class="go">Done</button></div>`;
}

// [id, accent, seconds on screen, slide, show it?]
const WR_SLIDES = [
  ['intro', '#3dffb0', 9, wrIntro],
  ['mvp', '#ffd23f', 8, wrMvp],
  ['mvps', '#d4ff3d', 8, wrMvps],
  ['core', '#4cc9f0', 8, wrCore],
  ['lvp', '#b69cff', 8, wrLvp],
  ['leaders', '#ff8a3d', 8, wrLeaders],
  ['story', '#a8ff3d', 20, wrStory],
  ['rivals', '#ff8a3d', 8, wrRivals],
  ['close', '#ff4da6', 8, wrClose],
  ['scores', '#ffb13d', 8, wrScores],
  ['draft', '#3dffb0', 10, wrDraft, (L) => !!L.draft],
  ['class', '#ff8a3d', 10, wrClass, (L, t) => !!t.draft],
  ['outlook', '#4cc9f0', 9, wrOutlook],
  ['yearbook', '#ffd23f', 10, wrYearbook],
  ['finale', '#3dffb0', 0, wrFinale],
];

/* ---------- player ---------- */

async function openWrapped() {
  if (WR.open) return;
  if (state.myTeamId == null || !teamById(state.myTeamId)) { showTeamPicker(); return; }
  WR.open = true;
  track('action', 'wrapped');
  if (!$('#wr-font')) document.head.insertAdjacentHTML('beforeend', `<link id="wr-font" rel="stylesheet" href="${WR_FONT}">`);
  const el = document.createElement('div');
  el.id = 'wrapped';
  el.className = `wr${wrStill() ? ' still' : ''}`;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', `${CONFIG.SEASON} Season Wrapped`);
  el.innerHTML = `
    <div class="wr-bg" aria-hidden="true"><i></i><i></i></div>
    <div class="wr-top"><button type="button" class="wr-x" aria-label="Close">✕</button><span>${CONFIG.SEASON} Season Wrapped</span></div>
    <div class="wr-segs" aria-hidden="true"></div>
    <div class="wr-stage"><div class="wr-wait"><i></i>Rolling the tape...</div></div>`;
  document.body.appendChild(el);
  document.documentElement.classList.add('mfs-open');
  if (!history.state?.wr) history.pushState({ wr: true }, '');
  $('.wr-x', el).onclick = () => closeWrapped();
  $('.wr-x', el).focus({ preventScroll: true });
  wrWire(el);
  try {
    const L = await wrLoad();
    if (!L.teams.some((t) => t.id === state.myTeamId)) throw new Error('team not in the log');
    // Give the headline font a moment, never more.
    await Promise.race([document.fonts?.load('900 30px Archivo') || null, new Promise((r) => setTimeout(r, 900))]).catch(() => null);
    if (!WR.open || !el.isConnected) return;
    WR.L = L;
    const t = WrappedEngine.forTeam(L, state.myTeamId);
    WR.slides = WR_SLIDES.filter(([, , , , ok]) => !ok || ok(L, t)).map(([id, accent, secs, fn]) => ({ id, accent, secs, html: fn(L, t) }));
    $('.wr-segs', el).innerHTML = WR.slides.map(() => '<i><u></u></i>').join('');
    try { localStorage.setItem(WR_SEEN, String(CONFIG.SEASON)); } catch (err) { /* storage blocked */ }
    wrGo(0);
  } catch (err) {
    console.error('Wrapped failed:', err);
    if (el.isConnected) $('.wr-stage', el).innerHTML = '<div class="wr-wait">Couldn\'t load your season. Check your connection and try again.</div>';
  }
}

function closeWrapped(fromHistory = false) {
  if (!WR.open) return;
  WR.open = false;
  WR.slides = [];
  $('#wrapped')?.remove();
  document.documentElement.classList.remove('mfs-open');
  if (!fromHistory && history.state?.wr) history.back();
  renderWrappedCard();
  $('#wrapped-card')?.focus({ preventScroll: true });
}

function wrGo(i) {
  const el = $('#wrapped');
  if (!el || i >= WR.slides.length) return;
  WR.at = Math.max(0, i);
  const s = WR.slides[WR.at];
  el.style.setProperty('--wr-accent', s.accent);
  $$('.wr-segs i', el).forEach((seg, k) => {
    seg.className = k < WR.at ? 'done' : k === WR.at ? 'on' : '';
    seg.style.setProperty('--secs', `${s.secs || 1}s`);
    seg.innerHTML = '<u></u>';                 // restarts the fill
  });
  const stage = $('.wr-stage', el);
  stage.innerHTML = `<section class="wr-slide wr-s-${s.id}">${s.html}</section>`;
  stage.scrollTop = 0;
  if (!el.classList.contains('still')) wrCountUp(stage);
  // Fetch the next slide's photos while this one is on screen.
  const next = WR.slides[WR.at + 1];
  if (next) document.createElement('div').innerHTML = next.html;
}

function wrCountUp(root) {
  $$('.wr-n', root).forEach((n) => {
    const to = Number(n.dataset.to), d = Number(n.dataset.d), start = performance.now() + Number(n.dataset.delay);
    n.textContent = wrFmt(0, d);
    const step = (now) => {
      if (!n.isConnected) return;
      const k = Math.min(1, Math.max(0, (now - start) / 1100));
      n.textContent = wrFmt(to * (1 - (1 - k) ** 3), d);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

function wrWire(el) {
  const stage = $('.wr-stage', el);
  const pause = (on) => el.classList.toggle('paused', on);
  // The fill reaching the end is the timer, so holding to pause stops both.
  $('.wr-segs', el).addEventListener('animationend', (e) => {
    if (e.target.parentElement?.classList.contains('on') && WR.slides[WR.at]?.secs && !el.classList.contains('still')) wrGo(WR.at + 1);
  });
  stage.addEventListener('pointerdown', () => { WR.held = Date.now(); pause(true); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => stage.addEventListener(ev, () => pause(false)));
  // Someone reading past the fold shouldn't have the slide pulled away.
  stage.addEventListener('scroll', () => { if (stage.scrollTop > 8) $('.wr-segs .on', el)?.classList.add('wait'); }, { passive: true });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('click', (e) => {
    const b = e.target.closest('[data-wr]');
    if (b) { if (b.dataset.wr === 'replay') wrGo(0); else closeWrapped(); return; }
    if (!WR.slides.length || (e.detail && Date.now() - WR.held > 350)) return;   // a long hold is a pause, not a tap
    const box = stage.getBoundingClientRect();
    wrGo(WR.at + (e.clientX - box.left < box.width * 0.3 ? -1 : 1));
  });
}

document.addEventListener('keydown', (e) => {
  if (!WR.open) return;
  if (e.key === 'Escape') closeWrapped();
  else if (e.key === 'ArrowLeft') wrGo(WR.at - 1);
  else if (e.key === 'ArrowRight') wrGo(WR.at + 1);
  else if (e.key === 'Tab') {      // keep focus inside
    const f = $$('#wrapped button');
    const i = f.indexOf(document.activeElement);
    f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
  } else return;
  e.preventDefault();
});
window.addEventListener('popstate', () => { if (WR.open) closeWrapped(true); });
