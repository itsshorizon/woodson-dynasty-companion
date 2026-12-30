/* ===========================================================
 * Live plays: tap a player in a lineup to watch their game play by play, with
 * league points on every play. plays-engine.js reads ESPN's feed; this file
 * fetches it and draws the player screen, the field, and the plays shown
 * inside matchups.
 *
 * Data: one ESPN request per game (~50 KB). The open player's game refreshes
 * every 6 s, which is as often as ESPN's own copy changes. Games feeding an
 * open matchup refresh every 30 s. Nothing is fetched while the app is hidden,
 * finished games load once, and none of it is saved on the phone.
 * =========================================================== */

const LP_URL = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=';
const LP_FAST = 6000, LP_SLOW = 30000;
const LP = {
  games: new Map(), // gameId → { data, at, busy, failed }
  open: null,       // { week, id, gid, tab, pick }
  timer: null, drawn: {}, lastFocus: null,
};

/* ----------------------- Loading ----------------------- */

const lpPos = (id) => findPlayerAnywhere(id)?.pos || (typeof TC !== 'undefined' && TC.values?.players?.[id]?.p) || '';
const lpGame = (gid) => LP.games.get(gid)?.data || null;

// Loads a game unless the copy we have is younger than maxAge. True when it changed.
async function lpLoad(gid, maxAge) {
  const slot = LP.games.get(gid) || { data: null, at: 0, tried: 0, busy: null };
  LP.games.set(gid, slot);
  if (slot.busy) return slot.busy;
  if (slot.data?.state === 'post' || Date.now() - slot.tried < maxAge) return false;
  slot.tried = Date.now();
  slot.busy = (async () => {
    try {
      const stop = new AbortController();
      const t = setTimeout(() => stop.abort(), 12000);
      const [raw] = await Promise.all([
        // no-store: the browser's own copy would add up to 6 s of delay.
        fetchJSON(LP_URL + gid, { cache: 'no-store', signal: stop.signal }).finally(() => clearTimeout(t)),
        typeof tcLoad === 'function' ? tcLoad() : null, // positions, for the tight end bonus
      ]);
      slot.data = PlaysEngine.parseGame(raw, { posOf: lpPos });
      slot.at = Date.now();
      slot.failed = false;
      return true;
    } catch (err) {
      console.warn('Play-by-play load failed:', err);
      slot.failed = true;
      return false;
    } finally { slot.busy = null; }
  })();
  return slot.busy;
}

const lpLive = (gid) => {
  const g = lpGame(gid);
  if (g?.state === 'post') return false;
  return g?.state === 'in' || Object.values(state.nflGames).some((x) => x.id === gid && x.state === 'in');
};

async function lpTick() {
  clearTimeout(LP.timer);
  const o = LP.open;
  if (!o) return;
  if (document.visibilityState === 'visible') {
    await lpLoad(o.gid, LP_FAST - 500);
    if (LP.open === o) lpRender();
  }
  if (LP.open !== o) return;
  // Keep trying after a miss; stop for good once the game is final.
  if (lpLive(o.gid) || !lpGame(o.gid)) { clearTimeout(LP.timer); LP.timer = setTimeout(lpTick, LP_FAST); }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && LP.open) lpTick(); });

/* ----------------------- Inside matchups ----------------------- */

const lpStarters = (m) => ['home', 'away'].flatMap((s) => (state.boxscores[m.week]?.byTeam[m[s].teamId] || [])
  .filter((p) => p.slot !== 'BE' && p.slot !== 'IR').map((p) => ({ p, team: m[s].teamId, g: nflGameFor(p, m.week) })));

// Called after each lineup redraw: fetch what the open matchups show, then redraw once.
let lpMatchupBusy = false;
async function lpRefreshMatchups() {
  if (lpMatchupBusy || document.visibilityState !== 'visible') return;
  const want = new Set();
  const full = state.fsKey ? findMatchup(state.fsKey) : null;
  if (full) lpStarters(full).forEach(({ g }) => { if (g?.id && g.state !== 'pre') want.add(g.id); });
  state.matchups.filter((m) => state.expandedMatchups.has(matchupKey(m)))
    .forEach((m) => lpStarters(m).forEach(({ g }) => { if (g?.id && g.state === 'in') want.add(g.id); }));
  if (!want.size) return;
  lpMatchupBusy = true;
  try {
    const changed = await Promise.all([...want].map((id) => lpLoad(id, LP_SLOW - 1000)));
    if (changed.some(Boolean)) { renderScores(); }
  } finally { lpMatchupBusy = false; }
}

// "15-yard catch +2.5" under a player whose game is on.
function lpLastHTML(p, week) {
  const g = p && nflGameFor(p, week);
  const game = g?.state === 'in' && g.id ? lpGame(g.id) : null;
  const last = game && PlaysEngine.latestPlay(game, p.id);
  if (!last) return '';
  return `<button type="button" class="box-last" data-breakdown="${p.id}" data-week="${week}" aria-label="${escapeHtml(p.name)}, last play: ${escapeHtml(last.what)}, ${lpSigned(last.pts)} points"><span>${escapeHtml(last.what)}${last.play.td ? ', TD' : ''}</span><b class="${last.pts < 0 ? 'neg' : ''}">${lpSigned(last.pts)}</b></button>`;
}
function lpLastRow(a, b, week) {
  const x = lpLastHTML(a, week), y = lpLastHTML(b, week);
  return x || y ? `<div class="box-lasts"><div>${x}</div><div>${y}</div></div>` : '';
}

// Every play that scored for a starter in this matchup, newest first. Empty until plays load.
function lpFeedHTML(m) {
  const [first, second] = sidesOf(m);
  const items = [];
  lpStarters(m).forEach(({ p, team, g }) => {
    const game = g?.id && lpGame(g.id);
    if (!game) return;
    PlaysEngine.playsOf(game, p.id).forEach((x) => { if (x.pts) items.push({ ...x, p, team, g, final: game.state === 'post' }); });
  });
  if (!items.length) return '';
  items.sort((x, y) => y.play.at - x.play.at || y.pts - x.pts);
  const f = state.lpFilter || 'all';
  const list = items.filter((x) => (f === 'mine' ? x.team === m[first].teamId : f === 'theirs' ? x.team === m[second].teamId : f === 'big' ? x.play.td || Math.abs(x.pts) >= 4 : true));
  const shown = state.playsAll ? list : list.slice(0, 8);
  const tab = (k, label) => `<button type="button" data-lp-filter="${k}" class="${f === k ? 'on' : ''}" aria-pressed="${f === k}">${escapeHtml(label)}</button>`;
  const tag = (s) => teamTag(teamById(m[s].teamId) || BYE_TEAM);
  return `
    <section class="lp-feed">
      <div class="lp-feed-h"><b>Plays</b><div class="lp-filters">${tab('all', 'All')}${tab('mine', tag(first))}${tab('theirs', tag(second))}${tab('big', 'Big')}</div></div>
      ${shown.length ? `<ol>${shown.map((x) => `
        <li><button type="button" class="lp-item ${x.team === m[first].teamId ? 'a' : 'b'} ${x.play.td ? 'td' : ''}" data-breakdown="${x.p.id}" data-week="${m.week}" data-play="${x.play.id}">
          ${lpFace(x.p.id, x.p.name)}
          <span class="lp-what"><b>${escapeHtml(shortName(x.p.name))}${x.play.td ? '<i class="lp-td">TD</i>' : ''}</b><small>${escapeHtml(x.what)}</small></span>
          <span class="lp-gain"><b class="${x.pts < 0 ? 'neg' : ''}">${lpSigned(x.pts)}</b><small>${lpWhen(x.play, x.g)}</small></span>
        </button></li>`).join('')}</ol>` : '<p class="lp-none">No plays like that yet.</p>'}
      ${list.length > 8 ? `<button type="button" class="plays-more" data-plays-all>${state.playsAll ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}
    </section>`;
}
const lpWhen = (play, g) => `${g ? `${escapeHtml(g.abbr || '')} ` : ''}${lpQtr(play.period)} ${escapeHtml(play.clock)}`;

/* ----------------------- Small pieces ----------------------- */

// Points as the league shows them: 8, 2.5, 0.36, −2.
const lpPts = (n) => (n < 0 ? '−' : '') + (Math.abs(n * 10 - Math.round(n * 10)) < .001 ? Math.abs(n).toFixed(1) : Math.abs(n).toFixed(2));
const lpSigned = (n) => (n > 0 ? '+' : '') + lpPts(n);
const lpQtr = (n) => (n > 4 ? 'OT' : ordinal(n));
function lpFace(id, name) {
  return `<span class="lp-face"><img src="${CONFIG.ESPN_HEADSHOT}${id}.png" alt="" loading="lazy" onerror="this.remove()"><i>${escapeHtml((name || '?').replace(/^\S\. /, '')[0])}</i></span>`;
}
const lpLogo = (t) => `https://a.espncdn.com/i/teamlogos/nfl/500-dark/${encodeURIComponent((t?.abbr || '').toLowerCase())}.png`;
const lpLogoImg = (t, size) => `<img src="${lpLogo(t)}" alt="" width="${size}" height="${size}" onerror="this.style.visibility='hidden'">`;
const lpHex = (c, d) => (/^[0-9a-f]{6}$/i.test(c || '') ? `#${c}` : d);
const lpOwner = (id) => ownerTeamOf(id);
// Whose player is it, from where you sit: yours, this week's opponent, or anyone else.
function lpSide(id) {
  const t = lpOwner(id);
  if (!t) return 'free';
  if (t.id === state.myTeamId) return 'mine';
  const m = matchupsForWeek(LP.open?.week || state.currentWeek).find((x) => [x.home.teamId, x.away.teamId].includes(state.myTeamId));
  return m && [m.home.teamId, m.away.teamId].includes(t.id) ? 'opp' : 'other';
}

/* ----------------------- The player screen ----------------------- */

// True when there is a game to show; the caller falls back to the points popup.
function lpCanOpen(week, playerId) {
  const g = nflGameFor(findBoxPlayer(week, playerId) || findPlayerAnywhere(playerId), week);
  return !!g?.id && g.state !== 'pre';
}

function lpOpen(week, playerId, { play = null } = {}) {
  const g = nflGameFor(findBoxPlayer(week, playerId) || findPlayerAnywhere(playerId), week);
  if (!g?.id) return;
  track('action', 'live_plays');
  LP.open = { week, id: playerId, gid: g.id, tab: 'player', pick: play };
  LP.drawn = {};
  let el = $('#lp');
  if (!el) {
    LP.lastFocus = document.activeElement;
    el = document.createElement('div');
    el.id = 'lp';
    el.className = 'lp';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Live plays');
    el.innerHTML = `
      <div class="lp-card">
        <button type="button" class="lp-x" aria-label="Close"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
        <div class="lp-scroll">
          <div class="lp-hero"></div>
          <div class="lp-score"></div>
          <div class="lp-field-wrap"></div>
          <div class="lp-tabs" role="tablist"></div>
          <div class="lp-body"></div>
        </div>
      </div>`;
    el.onclick = lpClick;
    // Once the tabs reach the top they make room for the close button.
    const sc = $('.lp-scroll', el), tabs = $('.lp-tabs', el);
    sc.addEventListener('scroll', () => tabs.classList.toggle('stuck', sc.scrollTop > 0 && tabs.offsetTop <= sc.scrollTop + 1), { passive: true });
    document.body.appendChild(el);
    document.documentElement.classList.add('lp-open');
    // A history entry so the phone's back gesture closes this, not what's under it.
    history.pushState({ ...(history.state || {}), lp: true }, '');
  }
  $('.lp-scroll', el).scrollTop = 0;
  lpRender();
  $('.lp-x', el).focus({ preventScroll: true });
  lpTick();
}

function lpClose(fromHistory = false) {
  if (!LP.open) return;
  clearTimeout(LP.timer);
  LP.open = null;
  $('#lp')?.remove();
  document.documentElement.classList.remove('lp-open');
  if (LP.lastFocus?.isConnected) LP.lastFocus.focus({ preventScroll: true });
  if (!fromHistory && history.state?.lp) history.back();
}
window.addEventListener('popstate', () => { if (LP.open && !history.state?.lp) lpClose(true); });

function lpClick(e) {
  if (e.target.id === 'lp' || e.target.closest('.lp-x')) { lpClose(); return; }
  const o = LP.open;
  const tab = e.target.closest('[data-lp-tab]');
  if (tab) { o.tab = tab.dataset.lpTab; lpRender(); $(`[data-lp-tab="${o.tab}"]`, $('#lp'))?.focus({ preventScroll: true }); return; }
  if (e.target.closest('[data-lp-latest]')) { o.pick = null; lpRender(); return; }
  if (e.target.closest('[data-lp-card]')) { const id = o.id; lpClose(); openPlayerProfile(id); return; }
  const who = e.target.closest('[data-lp-player]');
  if (who) {
    Object.assign(o, { id: Number(who.dataset.lpPlayer), tab: 'player', pick: null });
    lpRender();
    $('.lp-scroll', $('#lp')).scrollTop = 0;
    return;
  }
  const pl = e.target.closest('[data-lp-play]');
  if (pl) {
    o.pick = pl.dataset.lpPlay;
    lpRender();
    // Bring the field back into view so the tap visibly does something.
    const sc = $('.lp-scroll', $('#lp'));
    const top = $('.lp-score', sc).offsetTop;
    if (sc.scrollTop > top) sc.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
}

// Swap a section's HTML only when it changed, so photos and the field don't flicker.
function lpPut(sel, html) {
  if (LP.drawn[sel] === html) return;
  LP.drawn[sel] = html;
  $(sel, $('#lp')).innerHTML = html;
}

function lpStatLine(s = {}) {
  const out = [];
  if (s.att) out.push(`${s.cmp}/${s.att}, ${s.passYd} yds${s.passTd ? `, ${s.passTd} TD` : ''}${s.int ? `, ${s.int} INT` : ''}`);
  if (s.car) out.push(`${s.car} car, ${s.rushYd} yds`);
  if (s.rec) out.push(`${s.rec} rec, ${s.recYd} yds`);
  return out.join(' · ');
}

function lpRender() {
  const o = LP.open, el = $('#lp');
  if (!o || !el) return;
  const slot = LP.games.get(o.gid);
  const game = slot?.data;
  const box = findBoxPlayer(o.week, o.id);
  const known = box || findPlayerAnywhere(o.id);
  const inGame = game?.players.get(o.id);
  const name = known?.name || inGame?.name || 'Player';
  const [firstName, ...restName] = name.split(' ');
  const last = restName.join(' ') || firstName;
  const g = nflGameFor(known, o.week);
  const teamId = inGame?.teamId || (known?.proTeamId != null ? String(known.proTeamId) : '');
  const team = game?.teams[teamId];
  // Live: the play feed is freshest. Final: ESPN's official fantasy total, corrections included.
  const official = box?.pts;
  const pts = game?.state === 'in' && inGame ? inGame.pts : official ?? inGame?.pts ?? 0;
  const pos = known?.pos || inGame?.pos || '';
  const owner = lpOwner(o.id);
  const line = lpStatLine(inGame?.s);

  el.style.setProperty('--team', lpHex(team?.color, '#14463a'));
  lpPut('.lp-hero', `
    <img class="lp-photo" src="${CONFIG.ESPN_HEADSHOT}${o.id}.png" alt="" onerror="this.remove()">
    <div class="lp-id">
      <h2>${restName.length ? `<small>${escapeHtml(firstName)}</small>` : ''}${escapeHtml(last)}</h2>
      <p>${escapeHtml([pos, owner ? owner.name.trim() : 'Free agent'].filter(Boolean).join(' · '))}</p>
      <div class="lp-total">${lpPts(pts)}<span class="sr-only"> fantasy points</span></div>
      <p>${escapeHtml(line || (game ? 'No stats yet' : ''))}</p>
    </div>`);

  if (!game) {
    lpPut('.lp-score', '');
    lpPut('.lp-field-wrap', '');
    lpPut('.lp-tabs', '');
    lpPut('.lp-body', slot?.failed
      ? `<p class="lp-none">Can't load the plays right now. Trying again.</p>${lpBreakdownHTML(box, inGame)}`
      : '<p class="lp-none">Loading plays…</p>');
    return;
  }

  const [away, home] = Object.values(game.teams).sort((a, b) => a.home - b.home);
  const stale = slot.failed && Date.now() - slot.at > 25000;
  const when = game.state === 'post' ? game.detail : game.detail.replace(' - ', ' · ');
  lpPut('.lp-score', `
    ${lpLogoImg(away, 28)}<span class="${away.score < home.score ? 'behind' : ''}">${escapeHtml(away.abbr)} <b>${away.score}</b></span>
    <span class="lp-clock">${stale ? 'Reconnecting…' : `${game.state === 'in' ? '<i></i>' : ''}${escapeHtml(when)}`}</span>
    <span class="${home.score < away.score ? 'behind' : ''}"><b>${home.score}</b> ${escapeHtml(home.abbr)}</span>${lpLogoImg(home, 28)}`);

  lpDrawField(game, o, g);
  const tabs = [['player', last], ['game', 'Full game'], ['points', 'All points']];
  lpPut('.lp-tabs', tabs.map(([k, label]) => `<button type="button" role="tab" data-lp-tab="${k}" aria-selected="${o.tab === k}" class="${o.tab === k ? 'on' : ''}">${escapeHtml(label)}</button>`).join(''));
  lpPut('.lp-body', o.tab === 'game' ? lpGameHTML(game, o) : o.tab === 'points' ? lpPointsHTML(game, o) : lpPlayerHTML(game, o, box, inGame));
}

const lpTdTag = '<i class="lp-td">TD</i>';

function lpPlayerHTML(game, o, box, inGame) {
  const rows = PlaysEngine.playsOf(game, o.id);
  const foot = `${lpBreakdownHTML(box, inGame, rows[0]?.total ?? 0, game)}
    <button type="button" class="lp-more" data-lp-card>Open player card</button>`;
  if (!rows.length) return `<p class="lp-none">${game.state === 'in' ? 'No plays yet. They show up here as they happen.' : 'No plays in this game.'}</p>${foot}`;
  let q = 0;
  const on = lpShownPlay(game, o)?.id;
  return rows.map(({ play, pts, total, what }) => {
    const head = play.period !== q ? `<h3 class="lp-q">${play.period > 4 ? 'Overtime' : `${ordinal(play.period)} quarter`}</h3>` : '';
    q = play.period;
    const more = [play.down, play.dir].filter(Boolean).join(' · ');
    return `${head}
      <button type="button" class="lp-play ${play.id === on ? 'on' : ''} ${pts ? '' : 'zero'}" data-lp-play="${play.id}">
        <span class="lp-t">${escapeHtml(play.clock)}</span>
        <span class="lp-what"><b>${escapeHtml(what)}${play.td && pts > 0 ? lpTdTag : ''}</b>${more ? `<small>${escapeHtml(more)}</small>` : ''}</span>
        <span class="lp-gain"><b class="${pts < 0 ? 'neg' : play.td ? 'top' : ''}">${pts ? lpSigned(pts) : '0'}</b></span>
        <span class="lp-run">${lpPts(total)}</span>
      </button>`;
  }).join('') + foot;
}

// How the total adds up. Uses the league's own breakdown once the game is final.
function lpBreakdownHTML(box, inGame, fromPlays = null, game = null) {
  const official = (!game || game.state === 'post') && box?.breakdown?.length;
  const lines = official
    ? box.breakdown.map((b) => ({ text: `${b.count != null ? `${Math.round(b.count * 100) / 100} ` : ''}${b.id === 53 && b.count === 1 ? 'Reception' : STAT_LABELS[b.id] || `Stat #${b.id}`}`, pts: b.pts }))
    : (inGame?.line || []).map((x) => ({ text: / yards$/.test(x.label) || Math.abs(x.count) === 1 || / TD$/.test(x.label) ? `${x.count} ${x.label}` : `${x.count} ${x.label.replace(/^(fumble)/, '$1s').replace(/^(interception|reception|2-point play)$/, '$1s')}`, pts: x.pts }));
  if (!lines.length) return '';
  const total = official ? box.pts : inGame.pts;
  const gap = fromPlays == null ? 0 : total - fromPlays;
  return `
    <section class="lp-sum">
      <h3 class="lp-q">How it adds up</h3>
      ${lines.map((x) => `<div class="lp-sum-row"><span>${escapeHtml(x.text)}</span><b class="${x.pts < 0 ? 'neg' : ''}">${lpSigned(x.pts)}</b></div>`).join('')}
      <div class="lp-sum-row total"><span>Total</span><b>${lpPts(total || 0)}</b></div>
      ${Math.abs(gap) >= .05 ? `<p class="lp-note">${lpSigned(Math.round(gap * 100) / 100)} of this isn't on a play above. ESPN adjusts stats after some plays.</p>` : ''}
    </section>`;
}

// Everyone who gained or lost points on a play, owned or not.
function lpCreditsHTML(play) {
  return play.credits.filter((c) => c.id).map((c) => {
    const t = lpOwner(c.id);
    return `<button type="button" class="lp-credit ${lpSide(c.id)}" data-lp-player="${c.id}">
        ${lpFace(c.id, c.name)}<span><b>${escapeHtml(c.name)}</b> ${escapeHtml(t ? t.name.trim() : 'Free agent')}</span><b class="lp-cp ${c.pts < 0 ? 'neg' : ''}">${lpSigned(c.pts)}</b>
      </button>`;
  }).join('');
}

function lpGameHTML(game, o) {
  if (!game.plays.length) return '<p class="lp-none">No plays yet. They show up here as they happen.</p>';
  const on = lpShownPlay(game, o)?.id;
  return [...game.drives].reverse().map((d) => `
    <section class="lp-drive">
      <h3>${lpLogoImg(game.teams[d.teamId], 22)}<span>${escapeHtml(game.teams[d.teamId]?.name || '')}</span><small>${escapeHtml([d.result, d.text.replace(/, [\d:]+$/, '')].filter(Boolean).join(' · '))}</small></h3>
      ${[...d.plays].reverse().map((p) => `
        <div class="lp-gp ${p.id === on ? 'on' : ''}">
          <button type="button" class="lp-gp-main" data-lp-play="${p.id}">
            <span class="lp-t">${lpQtr(p.period)} ${escapeHtml(p.clock)}<small>${escapeHtml(p.down)}</small></span>
            <span class="lp-what"><b>${escapeHtml(p.title)}${p.td ? lpTdTag : ''}</b></span>
          </button>
          ${lpCreditsHTML(p)}
        </div>`).join('')}
    </section>`).join('');
}

function lpPointsHTML(game, o) {
  const list = PlaysEngine.scorers(game);
  if (!list.length) return '<p class="lp-none">Nobody has scored yet.</p>';
  const final = game.state === 'post';
  return `<p class="lp-note">Everyone with fantasy points in this game. Tap a player for their plays.</p>
    <ol class="lp-all">${list.map((p, i) => {
    const t = lpOwner(p.id);
    const pts = final ? findBoxPlayer(o.week, p.id)?.pts ?? p.pts : p.pts;
    return `<li><button type="button" class="lp-row ${lpSide(p.id)} ${p.id === o.id ? 'on' : ''}" data-lp-player="${p.id}">
        <span class="lp-rank">${i + 1}</span>${lpFace(p.id, p.name)}
        <span class="lp-what"><b>${escapeHtml(p.name)}</b><small>${escapeHtml([p.pos, game.teams[p.teamId]?.abbr, t ? t.name.trim() : 'Free agent'].filter(Boolean).join(' · '))}</small><small>${escapeHtml(lpStatLine(p.s))}</small></span>
        <b class="lp-big">${lpPts(pts)}</b>
      </button></li>`;
  }).join('')}</ol>`;
}

/* ----------------------- The field -----------------------
 * A real top-down turf photo laid flat with one fixed camera matrix. The
 * field slides under the camera to follow the ball. The offense always
 * drives left to right. x is yards from the offense's own goal line, 0-100.
 * Camera: a point x yards along and y yards from the near sideline lands at
 *   k = 838 / (118 + y),  left = (x - centre) * k,  top = 68k - 313
 * --------------------------------------------------------- */
const LF = { px: 8, mid: 838 / (118 + 26.67) };
LF.top = 68 * LF.mid - 313;
LF.matrix = (() => {
  const s = 1 / (838 * LF.px), w0 = 171.33 / 838;
  return `matrix3d(${1 / LF.px},0,0,0, 0,${313 * s},0,${-s}, 0,0,1,0, 0,${68 - 313 * w0},0,${w0})`;
})();
const lfX = (x) => (x + 10) * LF.px;

function lpShownPlay(game, o) {
  if (o.pick) { const p = game.plays.find((x) => x.id === o.pick); if (p) return p; }
  if (game.state === 'post') return PlaysEngine.latestPlay(game, o.id)?.play || game.plays[game.plays.length - 1] || null;
  return game.plays[game.plays.length - 1] || null;
}

function lpDrawField(game, o) {
  const wrap = $('.lp-field-wrap', $('#lp'));
  const play = lpShownPlay(game, o);
  if (!play) { lpPut('.lp-field-wrap', ''); return; }
  const live = game.state === 'in' && !o.pick;
  const now = game.now;
  // Between plays: the ball's spot and the first down line. Right after a
  // score, a turnover or a kick, the play itself is the news.
  const spot = live && now?.down > 0 && now.teamId === play.teamId && !play.td;
  const off = play.teamId;
  const def = Object.keys(game.teams).find((id) => id !== off);
  const own = game.teams[off], opp = game.teams[def];
  const clampX = (x) => Math.max(-8, Math.min(108, x));
  const a = clampX(PlaysEngine.fieldX(game, off, play.from));
  let b = clampX(PlaysEngine.fieldX(game, off, play.to));
  if (play.td && ['pass', 'rush'].includes(play.kind)) b = 105;
  const moved = ['pass', 'rush', 'sack', 'punt', 'kickoff', 'int', 'snap'].includes(play.kind) && Math.abs(b - a) >= 1;
  const x = spot ? clampX(PlaysEngine.fieldX(game, off, now.y)) : moved ? b : a;
  const first = spot && now.dist > 0 ? Math.min(100, x + now.dist) : null;
  const far = Math.max(a, b, first ?? 0), near = Math.min(a, b);
  // Keep the whole play in shot; a very long one follows the ball.
  const cam = Math.max(16, Math.min(86, far - near > 58 ? x - Math.sign(x - a) * 22 : (far + near) / 2 + 3));
  const lead = play.credits.find((c) => c.id === o.id) || play.credits.find((c) => c.id && c.id !== play.credits[0].id) || play.credits[0];
  const side = lead?.id ? lpSide(lead.id) : '';

  if (!$('.lf', wrap)) {
    LP.drawn['.lp-field-wrap'] = null;
    wrap.innerHTML = `
      <div class="lf" role="img">
        <div class="lf-cam" style="transform:${LF.matrix}"><div class="lf-plane"><div class="lf-marks"></div></div></div>
        <div class="lf-shade"></div>
        <div class="lf-air"></div>
      </div>
      <div class="lf-cap"></div>`;
  }
  const lf = $('.lf', wrap);
  lf.setAttribute('aria-label', `${play.title}. ${spot ? now.text : ''}`);
  $('.lf-plane', lf).style.transform = `translateX(${-lfX(cam)}px)`;
  $('.lf-air', lf).style.transform = `translateX(${(-cam * LF.mid).toFixed(1)}px)`;

  const ez = (t, cls) => `<div class="lf-ez ${cls}" style="background:${lpHex(t?.color, '#24443a')}"><span>${escapeHtml(t?.name || '')}</span></div>`;
  const homeTeam = own?.home ? own : opp;
  const isPass = play.kind === 'pass';
  const band = moved && !isPass ? `<div class="lf-band ${b < a ? 'back' : ''} ${side}" style="left:${lfX(near)}px;width:${Math.abs(b - a) * LF.px}px"></div>` : '';
  lpPut('.lf-marks', `${ez(own, 'own')}${ez(opp, 'opp')}
    <img class="lf-mid" src="${lpLogo(homeTeam)}" alt="" onerror="this.remove()">
    ${band}
    <div class="lf-line start" style="left:${lfX(a)}px"></div>
    ${spot ? `<div class="lf-line los" style="left:${lfX(x)}px"></div>` : ''}
    ${first != null ? `<div class="lf-line first" style="left:${lfX(first)}px"></div>` : ''}`);

  const k = LF.mid, sx = a * k, ex = x * k, rise = Math.min(62, Math.abs(ex - sx) * .35 + 14);
  const arc = isPass && moved ? `<svg class="lf-arc ${side}" width="1" height="1" aria-hidden="true"><path d="M${sx.toFixed(1)} ${LF.top.toFixed(1)}Q${((sx + ex) / 2).toFixed(1)} ${(LF.top - rise * 1.6).toFixed(1)} ${ex.toFixed(1)} ${LF.top.toFixed(1)}"/></svg>` : '';
  const pin = lead?.id && !spot ? lpFace(lead.id, lead.name) : `<span class="lp-face logo">${lpLogoImg(['punt', 'kickoff', 'int'].includes(play.kind) && !spot ? game.teams[play.endTeam] || own : own, 32)}</span>`;
  lpPut('.lf-air', `${arc}
    <div class="lf-pin ${spot ? 'team' : side}" style="left:${ex.toFixed(1)}px;top:${LF.top.toFixed(1)}px">${pin}</div>`);

  const cap = spot
    ? `<b>${escapeHtml(now.text)}</b><span>Last: ${escapeHtml(play.title)}</span>`
    : `<b>${escapeHtml(play.title)}${play.td ? lpTdTag : ''}</b><span class="t">${escapeHtml(`${lpQtr(play.period)} ${play.clock}`)}</span>`;
  lpPut('.lf-cap', `${cap}${o.pick && game.state === 'in' ? '<button type="button" data-lp-latest>Back to live</button>' : ''}`);
}
