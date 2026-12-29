/* ===========================================================
 * The title race on Home (Beta 1.51): the semifinals, the title game, then the
 * champion. The rules live in title-engine.js. Drawn by renderScores, so it
 * follows the same live updates as every other score.
 * =========================================================== */
const TG_SEEN = 'titleSeen';
const tgStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const tgTeam = (id) => teamById(id) || { id, name: `Team ${id}`, owner: '' };
const tgName = (id) => escapeHtml(tgTeam(id).name.trim());
const TG = { html: '', boxAsked: false, boxFresh: false, historyAsked: false, advAsked: false };
const tgCanParty = () => !tgStill() && !isSimple(); // Simple hides the confetti layer

// The season schedule, with this week's live rows laid over it.
function tgSchedule() {
  const live = new Map(state.matchups.map((m) => [matchupKey(m), m]));
  return state.schedule.map((m) => {
    if (m.home?.teamId == null || m.away?.teamId == null) return m;
    const l = live.get(`${m.matchupPeriodId}:${m.away.teamId}-${m.home.teamId}`);
    if (!l) return m;
    return {
      ...m, winner: l.winner || m.winner,
      home: { ...m.home, totalPoints: l.home.score }, away: { ...m.away, totalPoints: l.away.score },
    };
  });
}

const tgKey = (row) => `${row.matchupPeriodId}:${row.away.teamId}-${row.home.teamId}`;
const tgIsLive = (m) => !!m && [m.home.teamId, m.away.teamId].some((id) => lineupStatus(id, m.week)?.playing);
// Every starter on both sides is done, but ESPN hasn't closed the week yet.
const tgAllDone = (m) => !!m && [m.home.teamId, m.away.teamId].every((id) => {
  const s = lineupStatus(id, m.week);
  return s && !s.playing && !s.toGo;
}) && m.home.score + m.away.score > 0;

function tgPastTitles(teamId) {
  const owners = tgTeam(teamId).ownerIds || [];
  return TitleEngine.champions(state.history, CONFIG.SEASON, VaultEngine.finish).filter((c) => owners.includes(c.memberId)).map((c) => c.year);
}

const tgPill = (m) => (tgIsLive(m) ? '<span class="live-pill">Live</span>' : '');

function tgActions(m, key) {
  if (!m || m.week > state.currentWeek) return '';
  const open = state.expandedMatchups.has(key);
  return `<div class="hs-actions">
      <button type="button" class="matchup-head tg-btn" data-tg="open" aria-expanded="${open}">${open ? 'Hide lineups' : 'Show lineups'} <span class="chev" aria-hidden="true">▾</span></button>
      <button type="button" class="fs-btn tg-btn" data-tg="full" data-fs="${key}">⤢ Full screen</button>
    </div>
    ${open ? `<div class="tg-detail">${renderMatchupDetail(m)}</div>` : ''}`;
}

/* ---------- title odds ---------- */

// Expected weekly score per team, from the same numbers as the Research tab.
// Null until its data is in, so the odds never jump after they are shown.
function tgMeans() {
  if (!RS.adv) {
    if (!TG.advAsked) { TG.advAsked = true; rsLoadAdvanced().then(renderTitleCard); }
    return null;
  }
  const rows = state.teams.map((t) => ({
    id: t.id,
    players: t.roster.filter((p) => ResearchEngine.POS.includes(p.pos)).map((p) => ({ id: p.id, pos: p.pos, ppg: ppgFor(p), available: rsAvailable(p) })),
  }));
  return rsTeamMeans(rows, rsResults(), TC.values?.format?.lineup?.slots || ResearchEngine.DEFAULT_SLOTS).mean;
}

// Each side of the bracket with its chance to reach the final, and who beats whom there.
// ESPN's win chances where it has them, else expected scores. Null without either.
function tgBracket(r, mean) {
  const beat = (a, b) => winProbFallback(mean[a], mean[b]);
  const homeP = (m, g) => m?.home.winProb ?? (mean ? beat(g.home.teamId, g.away.teamId) : null);
  if (r.game) {
    const p = homeP(findMatchup(tgKey(r.game)), r.game);
    return p == null ? null : { sides: [[{ id: r.game.away.teamId, p: 1 }], [{ id: r.game.home.teamId, p: 1 }]], beat: () => 1 - p };
  }
  if (!mean) return null;
  if (r.phase !== 'semis') return { sides: r.finalists.map((id) => [{ id, p: 1 }]), beat };
  return {
    sides: r.semis.map((g) => {
      const p = homeP(findMatchup(tgKey(g)), g);
      return [{ id: g.away.teamId, p: 1 - p }, { id: g.home.teamId, p }];
    }),
    beat,
  };
}

// [{ id, p }] for every team still alive, or null when a number is missing.
function tgOdds(r) {
  const b = tgBracket(r, r.game && findMatchup(tgKey(r.game))?.home.winProb != null ? null : tgMeans());
  return b && TitleEngine.titleOdds(b.sides, b.beat);
}

// Research's odds, once the playoffs reach the semifinals (research.js rsModel).
function tgResearchOdds(odds, mean) {
  const r = TitleEngine.race(tgSchedule(), state.lastWeek);
  const b = r && tgBracket(r, mean);
  return b ? TitleEngine.applyRace(odds, r, b.sides, TitleEngine.titleOdds(b.sides, b.beat)) : odds;
}

// order: show them in this order (the title game), else best first.
function tgOddsHTML(r, order) {
  const odds = tgOdds(r);
  if (!odds || odds.length < 2) return '';
  if (order) odds.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const label = TitleEngine.pctLabels(odds.map((t) => t.p));
  const color = (id) => LEAGUE.teamColors[id] || '#b8b8b8';
  return `<div class="tg-chase">
    <div class="tg-line" role="img" aria-label="Title odds: ${odds.map((t, i) => `${tgName(t.id)} ${label[i]}`).join(', ')}">${odds.map((t) => `<i style="flex-grow:${t.p.toFixed(4)};background:${color(t.id)}"></i>`).join('')}</div>
    <div class="tg-key" aria-hidden="true"><span>Title odds</span><span class="tg-shares">${odds.map((t, i) => `<span class="tg-share" style="--team:${color(t.id)}">${teamLogoHTML(tgTeam(t.id), 18)}${label[i]}</span>`).join('')}</span></div>
  </div>`;
}

/* ---------- semifinals ---------- */

function tgSemisHTML(r) {
  const row = (g) => {
    const key = tgKey(g);
    const m = findMatchup(key);
    if (!m) return '';
    const over = m.winner === 'HOME' || m.winner === 'AWAY';
    const side = (s) => {
      const won = m.winner === winnerCode(s);
      return `<span class="tg-semi-team ${won ? 'won' : over ? 'out' : ''}">${teamLogoHTML(tgTeam(m[s].teamId), 28)}<b>${tgName(m[s].teamId)}</b><span class="tg-semi-pts">${m[s].score.toFixed(1)}</span></span>`;
    };
    const [a, b] = sidesOf(m);
    const p = m[a].winProb;
    const fav = p >= 0.5 ? a : b;
    const line = over ? `${tgName(m[winnerSide(m)].teamId)} in the final` : tgAllDone(m) ? 'Waiting on ESPN to make it official'
      : p == null ? '' : `${tgName(m[fav].teamId)} ${pct(m[fav].winProb)}% to win`;
    return `<button type="button" class="fs-btn tg-semi" data-tg="${key}" data-fs="${key}">${side(a)}${side(b)}
      <span class="tg-semi-line">${tgPill(m)}<span>${line}</span><span class="tg-go" aria-hidden="true">⤢</span></span></button>`;
  };
  return `<div class="tg-top"><span class="tg-kick">🏆 Road to the title</span><span class="tg-when">Semifinals</span></div>
    <div class="tg-semis">${r.semis.map(row).join('')}</div>
    ${tgOddsHTML(r)}
    ${tvHTML(r, null, r.semis.flatMap((g) => sidesOf(g).map((s) => g[s].teamId)).filter((id) => !r.semis.some((g) => TitleEngine.lost(g, id))))}
    <p class="tg-story">Winners play for the championship in Week ${r.week}.</p>`;
}
const winnerSide = (m) => (m.winner === 'HOME' ? 'home' : 'away');

/* ---------- title game ---------- */

function tgStory(r, schedule) {
  const [a, b] = r.finalists;
  const ta = tgPastTitles(a), tb = tgPastTitles(b);
  const out = [];
  if (state.historyLoaded) {
    if (!ta.length && !tb.length) out.push('Neither has won it before. The league gets a first-time champion.');
    else if (ta.length && tb.length) out.push('Both have been champions before.');
    else {
      const [vet, years, other] = ta.length ? [a, ta, b] : [b, tb, a];
      out.push(`${tgName(vet)} won it in ${years.join(' and ')}. ${tgName(other)} would be a first-time champion.`);
    }
  }
  const h = TitleEngine.meetings(schedule, a, b, r.week);
  if (h.games) out.push(h.a === h.b ? `They split their ${h.games} games this season.` : `${tgName(h.a > h.b ? a : b)} lead this season's meetings ${Math.max(h.a, h.b)}-${Math.min(h.a, h.b)}.`);
  else out.push("They haven't played each other this season.");
  return out.join(' ');
}

function tgGameHTML(r, schedule) {
  const key = r.game ? tgKey(r.game) : '';
  const m = key ? findMatchup(key) : null;
  const started = !!m && m.home.score + m.away.score > 0;
  const order = r.finalists.includes(state.myTeamId) ? [state.myTeamId, r.finalists.find((id) => id !== state.myTeamId)] : r.finalists;
  const sideFor = (id) => (m ? (m.home.teamId === id ? m.home : m.away) : null);
  const team = (id) => {
    const t = tgTeam(id), s = sideFor(id), titles = tgPastTitles(id).length;
    const big = s && (started ? s.score.toFixed(1) : s.proj != null ? s.proj.toFixed(1) : null);
    return `<div class="tg-team ${id === state.myTeamId ? 'me' : ''}">
      <span class="tg-logo">${teamLogoHTML(t, 60)}</span>
      <b class="tg-name">${tgName(id)}</b>
      <span class="tg-owner">${escapeHtml(t.owner || '')}</span>
      <span class="tg-rec">${recordOf(t)}${titles ? ` · ${'🏆'.repeat(titles)}` : ''}</span>
      ${big ? `<span class="tg-pts">${big}</span><span class="tg-proj">${started ? `${s.proj != null ? `${s.proj.toFixed(1)} projected` : ''}` : 'projected'}</span>` : ''}
    </div>`;
  };
  const mine = r.finalists.includes(state.myTeamId);
  return `<div class="tg-top"><span class="tg-kick">🏆 ${mine ? 'You are playing for the title' : 'Championship game'}</span><span class="tg-when">${tgPill(m)}Week ${r.week}</span></div>
    <div class="tg-vs">${team(order[0])}<span class="tg-v" aria-hidden="true">VS</span>${team(order[1])}</div>
    ${tgOddsHTML(r, order)}
    ${tgAllDone(m) ? '<span class="tg-odds">Every starter is done. Waiting on ESPN to make it official.</span>' : ''}
    ${tvHTML(r, m, order)}
    <p class="tg-story">${tgStory(r, schedule)}</p>
    ${tgActions(m, key)}`;
}

/* ---------- champion ---------- */

function tgChampHTML(r, schedule) {
  const key = tgKey(r.game);
  const m = findMatchup(key);
  const id = r.champion, t = tgTeam(id), mine = id === state.myTeamId;
  const [w, l] = r.game.home.teamId === id ? [r.game.home, r.game.away] : [r.game.away, r.game.home];
  const past = tgPastTitles(id);
  const box = state.boxscores[r.week];
  const best = TG.boxFresh && box?.live ? TitleEngine.mvp(box.byTeam[id]) : null;
  const road = TitleEngine.road(schedule, id).map((g) => `<li><span class="tg-wk">Wk ${g.week}</span>${g.bye
    ? '<b>First-round bye</b>'
    : `<b>${tgName(g.opp)}</b><span>${g.pts.toFixed(1)} to ${g.oppPts.toFixed(1)}</span>`}</li>`).join('');
  const roll = [...TitleEngine.champions(state.history, CONFIG.SEASON, VaultEngine.finish), { year: CONFIG.SEASON, team: t.name.trim(), now: true }].reverse()
    .map((c) => `<li class="${c.now ? 'now' : ''}"><span>${c.year}</span><b>${escapeHtml(c.team)}</b></li>`).join('');
  return `<span class="tg-rays" aria-hidden="true"></span>
    <div class="tg-champ">
      <span class="tg-cup" aria-hidden="true">🏆</span>
      <span class="tg-kick">${CONFIG.SEASON} ${escapeHtml(LEAGUE.shortName)} Champion</span>
      <span class="tg-logo big">${teamLogoHTML(t, 92)}</span>
      <h2 class="tg-champ-name">${tgName(id)}</h2>
      <span class="tg-owner">${mine ? 'That is you. Enjoy it.' : escapeHtml(t.owner || '')}</span>
      <span class="tg-score"><b>${(w.totalPoints || 0).toFixed(1)}</b> to ${(l.totalPoints || 0).toFixed(1)} over ${tgName(r.runnerUp)}</span>
      ${state.historyLoaded ? `<span class="tg-titles">${past.length ? `${TitleEngine.ordinal(past.length + 1)} title. Also won in ${past.join(' and ')}.` : 'First title.'}</span>` : ''}
      ${tvFinalHTML(r)}
    </div>
    ${best ? `<button type="button" class="tg-mvp" data-profile="${best.id}">${tgHead(best)}<span><small>Title game MVP</small><b>${escapeHtml(best.name)}</b></span><span class="tg-mvp-pts">${best.pts.toFixed(1)}</span></button>` : ''}
    <div class="tg-cols">
      <section><h3>The road</h3><ol class="tg-list">${road}</ol></section>
      ${state.historyLoaded ? `<section><h3>Roll of champions</h3><ol class="tg-list tg-roll">${roll}</ol></section>` : ''}
    </div>
    ${rxBar('game', key, 'tg-rx')}
    ${tgCanParty() ? '<button type="button" class="tg-btn tg-party" data-party>🎉 Celebrate</button>' : ''}
    ${tgActions(m, key)}`;
}
const tgHead = (p) => `<img class="tg-face" src="${CONFIG.ESPN_HEADSHOT}${p.id}.png" alt="" onerror="this.remove()" />`;

function tgConfetti() {
  if (!tgCanParty()) return;
  const el = $('#title-card');
  const box = el.getBoundingClientRect();
  const gold = ['#ffd76a', '#ffb020', '#fff3c4', '#a8ff3d', '#2563ff'];
  [0.5, 0.18, 0.82].forEach((x, i) => setTimeout(() => triggerParticleBurst(box.left + box.width * x, Math.max(120, box.top + 150), gold), i * 260));
}

// Once per phone, the first time the champion is on screen.
function tgFirstLook() {
  if (!tgCanParty() || document.body.dataset.theme !== 'home' || document.visibilityState !== 'visible') return;
  // A pop-up on top would hide it: wait for the next look.
  const cup = $('#title-card .tg-cup')?.getBoundingClientRect();
  if (!cup || !document.elementFromPoint(cup.x + cup.width / 2, cup.y + cup.height / 2)?.closest('#title-card')) return;
  try {
    if (localStorage.getItem(TG_SEEN) === String(CONFIG.SEASON)) return;
    localStorage.setItem(TG_SEEN, String(CONFIG.SEASON));
  } catch (err) { return; } // storage blocked: skip it rather than replay on every score update
  setTimeout(tgConfetti, 500);
}

/* ---------- card ---------- */

function renderTitleCard() {
  const el = $('#title-card');
  if (!el) return;
  const schedule = tgSchedule();
  const r = state.teams.length ? TitleEngine.race(schedule, state.lastWeek) : null;
  el.hidden = !r;
  if (!r) { TG.html = ''; return; }
  // Past titles come from the Vault's history; it is saved with the app, so this is quick.
  if (!state.historyLoaded && !TG.historyAsked) { TG.historyAsked = true; ensureHistoryLoaded().then(() => { renderTitleCard(); TG.historyAsked = state.historyLoaded; }); }
  // Always a fresh copy: one saved mid-game would name the wrong MVP. The flags clear
  // after the redraw, so a failed load is tried again on the next update, not in a loop.
  if (r.phase === 'final' && !TG.boxAsked) { TG.boxAsked = true; loadBoxscores(r.week, true).then((b) => { TG.boxFresh = !!b?.live; renderTitleCard(); TG.boxAsked = TG.boxFresh; }); }
  // Finalists see their game here, so the regular score card would show it twice.
  if (r.game && r.finalists.includes(state.myTeamId) && r.week === state.currentWeek) $('#home-score').hidden = true;

  el.dataset.phase = r.phase;
  if (r.game) el.dataset.key = tgKey(r.game); else delete el.dataset.key;
  const html = r.phase === 'final' ? tgChampHTML(r, schedule) : r.phase === 'set' ? tgGameHTML(r, schedule) : tgSemisHTML(r);
  if (html !== TG.html) { // redrawing the same thing would restart the animations
    TG.html = html;
    const act = el.contains(document.activeElement) ? document.activeElement : null;
    const sel = act && (act.dataset.tg ? `[data-tg="${act.dataset.tg}"]` : act.dataset.vote ? `[data-vote="${act.dataset.vote}"]` : ['[data-party]', '.tg-mvp', '.rx-add'].find((s) => act.matches(s)));
    const at = act ? $$('button', el).indexOf(act) : -1;
    el.innerHTML = html;
    if (act) (sel ? $(sel, el) : $$('button', el)[at])?.focus({ preventScroll: true });
    renderBriefing(); // it shows title odds too
  }
  wireScoreboard(el);
  const scoreboardClick = el.onclick;
  el.onclick = (e) => {
    const vote = e.target.closest('[data-vote]');
    if (vote) tvPick(vote);
    else if (e.target.closest('[data-party]')) tgConfetti();
    else scoreboardClick(e);
  };
  if (r.phase === 'final') tgFirstLook();
}
