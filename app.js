/* ===========================================================
 * Woodson Clan Championship - PWA companion app
 * =========================================================== */

const CONFIG = {
  LEAGUE_ID: '196674771',
  SEASON: LEAGUE.season, // set in league.js
  SHEETS_BASE: 'https://api.steinhq.com/v1/storages/6a09ef4d92b1163e97f61359',
  ESPN_BASE: 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl',
  ESPN_HEADSHOT: 'https://a.espncdn.com/i/headshots/nfl/players/full/',
  DRAFT_YEARS: [2027, 2028, 2029],
  DRAFT_ROUNDS: 4,
  // Historical data is served as a static, pre-scraped JSON file (see scrape-history.js)
  HISTORY_PATH: './history.json',
  // League chat + reactions (social.js): Firebase project woodson-clan-bf598b.
  // The web apiKey is public by design; firestore.rules protects the data.
  // Blank these out to turn chat and reactions off.
  FIREBASE: {
    apiKey: 'AIzaSyDCmlF1XwF0CYnm4tpqVpJ6u4lBWCIu1gw',
    authDomain: 'woodson-clan-bf598b.firebaseapp.com',
    projectId: 'woodson-clan-bf598b',
    appId: '1:304723851532:web:83e44cb003aca577c07129',
  },
  // Push notifications (push.js + functions/). Web Push VAPID public key; the
  // private half is the VAPID_PRIVATE secret in Firebase. Blank = no bell.
  PUSH_VAPID: 'BDNGj8-jCPQmpiKrCUrgUXb9IAP_EtH35yqJD6YIU_mlyxk09Khj-R0usLC7OF6FsFQPTXdkMdnA7sc7wnVH5Ps',
};

const POSITION_MAP = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'DST' };
const SLOT_MAP = {
  0: 'QB', 2: 'RB', 4: 'WR', 6: 'TE', 17: 'K', 16: 'DST',
  23: 'FLEX', 20: 'BE', 21: 'IR', 7: 'OP'
};
const POS_ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'DST', 'FLEX', 'OP', 'BE', 'IR'];

const state = {
  teams: [],
  matchups: [],
  schedule: [],            // full ESPN schedule for the season (luck math)
  boxscores: {},           // { [week]: { byTeam: { [teamId]: players[] }, live } }
  expandedMatchups: new Set(),
  nflGames: {},            // { [proTeamId]: game } from ESPN's NFL scoreboard (live poll)
  nflWeeks: {},            // same, for past weeks the scoreboard has shown (final, fetched once)
  scoreWeek: null,         // week shown in the scoreboard; null = current week
  fsKey: null,             // matchup open in the full-screen view
  logoIndex: { cached: {}, custom: {}, version: '' }, // see loadLogoIndex()
  allTrades: [],
  weeklyHistory: {},
  teamAliases: {},
  pendingTrades: [],
  draftPicks: [],
  tradeBlock: [],
  tradeBlockMissing: false,
  tradePrefill: null,
  selectedRosterTeamId: null,
  selectedDraftTeamId: null,
  rosterMode: 'teams',     // 'teams' | 'waivers' (My Team sections)
  freeAgents: new Map(),   // playerId → player object, same shape as parseRoster rows
  waivers: { loadedAt: 0, live: false, asOf: null, pos: 'ALL', sort: 'value', q: '', shown: 40 },
  myTeamId: null,
  // V2 additions
  powerRanks: [],          // [{ teamId, rank, score }] sorted best->worst
  history: {},             // { 2022: {teams, members, schedule, draftDetail}, ... }
  historyLoaded: false,
  vaultSubview: 'records',   // 'records' | 'teamvalue' | 'managers' | 'playerindex' | 'rivalry'  (old ids resumes/managerindex map via vaultSubNormalize)
  selectedBoardYear: 2027,
  selectedTimeMachineYear: null, // newest season once history loads
  selectedResumeMemberId: null,
};

/* ----------------------- Utilities ----------------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Reaction row under a card (social.js). Empty when Firebase is off.
const rxBar = (kind, id, cls = '') => (typeof rxBarHTML === 'function' ? rxBarHTML(rxKey(kind, id), cls) : '');

function toast(msg, type = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show ' + type;
  setTimeout(() => t.classList.remove('show'), 2400);
}

function loading(msg = 'Loading...') {
  return `<div class="loading"><div class="spinner"></div><div>${escapeHtml(msg)}</div></div>`;
}

// Premium sportsbook skeleton: animated shimmering placeholder rows.
function skeletonRows(count = 8) {
  return `<div class="skel-list">${
    Array.from({ length: count }, () => `<div class="skeleton skel-row"></div>`).join('')
  }</div>`;
}

/* ----------------------- Particle burst (trade accept) ----------------------- */

let _particleCanvas, _particleCtx, _particles = [], _particleRAF = null;
function _initParticleCanvas() {
  if (_particleCanvas) return;
  _particleCanvas = $('#particle-canvas');
  if (!_particleCanvas) return;
  const dpr = window.devicePixelRatio || 1;
  const resize = () => {
    _particleCanvas.width = window.innerWidth * dpr;
    _particleCanvas.height = window.innerHeight * dpr;
    _particleCanvas.style.width = window.innerWidth + 'px';
    _particleCanvas.style.height = window.innerHeight + 'px';
    _particleCtx = _particleCanvas.getContext('2d');
    _particleCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);
}
function triggerParticleBurst(x, y, colors) {
  _initParticleCanvas();
  if (!_particleCtx) return;
  const palette = colors && colors.length ? colors : ['#a8ff3d', '#2563ff', '#ff6b35'];
  for (let i = 0; i < 60; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 3 + Math.random() * 7;
    _particles.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2,
      life: 1,
      decay: 0.012 + Math.random() * 0.012,
      size: 3 + Math.random() * 4,
      color: palette[Math.floor(Math.random() * palette.length)],
      gravity: 0.18,
    });
  }
  if (!_particleRAF) _particleRAF = requestAnimationFrame(_particleStep);
}
function _particleStep() {
  if (!_particleCtx) { _particleRAF = null; return; }

  // Full-bleed clear: reset the DPR transform so clearRect covers the physical
  // pixel buffer, not the CSS-space rectangle (retina/DPR-safe).
  _particleCtx.save();
  _particleCtx.setTransform(1, 0, 0, 1, 0, 0);
  _particleCtx.clearRect(0, 0, _particleCanvas.width, _particleCanvas.height);
  _particleCtx.restore();

  _particles = _particles.filter((p) => p.life > 0);

  // No particles left → cleanly exit and null the RAF handle so the next burst can start fresh.
  if (_particles.length === 0) {
    _particleRAF = null;
    return;
  }

  _particles.forEach((p) => {
    p.vx *= 0.985;
    p.vy = p.vy * 0.985 + p.gravity;
    p.x += p.vx;
    p.y += p.vy;
    p.life -= p.decay;

    // Clamp radius: a negative arc radius throws InvalidStateError and freezes the RAF loop.
    const currentRadius = Math.max(0, p.size * p.life);
    if (currentRadius <= 0) return;

    _particleCtx.globalAlpha = Math.max(0, p.life);
    _particleCtx.fillStyle = p.color;
    _particleCtx.shadowColor = p.color;
    _particleCtx.shadowBlur = 12;
    _particleCtx.beginPath();
    _particleCtx.arc(p.x, p.y, currentRadius, 0, Math.PI * 2);
    _particleCtx.fill();
  });
  _particleCtx.globalAlpha = 1;
  _particleCtx.shadowBlur = 0;
  _particleRAF = requestAnimationFrame(_particleStep);
}
// Color palette resolver: returns CSS colors for two teams based on their team id parity
function paletteForTrade(teamAId, teamBId) {
  const a = teamAId % 2 === 0 ? '#a8ff3d' : '#ff6b35';
  const b = teamBId % 2 === 0 ? '#2563ff' : '#f1c40f';
  return [a, b, '#ffffff'];
}

function empty(msg) {
  return `<div class="empty">${escapeHtml(msg)}</div>`;
}

async function fetchJSON(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function teamById(id) { return state.teams.find((t) => t.id === id); }
// ESPN team names can carry stray spaces ("Kalico Kritters "); the sheets don't.
const sameTeamName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
// Falls back to past team names (data/team-aliases.json, built from league history)
// so sheet rows written under an old name still find the right team.
function teamByName(name) {
  const exact = state.teams.find((t) => sameTeamName(t.name, name));
  if (exact) return exact;
  const id = state.teamAliases?.[String(name || '').trim().toLowerCase()];
  return id != null ? teamById(Number(id)) : undefined;
}
function teamName(id) { return teamById(id)?.name || `Team ${id}`; }

/* ----------------------- Draft Ownership Matching (Beta 1.2) -----------------------
 * Decouples draft-pick ownership from volatile team-name strings. The draft_picks
 * sheet may carry an 'Owner ID' column holding the current owner's stable team.id.
 * All ownership checks prefer that ID, then fall back to a case-insensitive,
 * trimmed text comparison against the team's name / abbrev / owner attributes.
 * --------------------------------------------------------------------------------- */

// Does `value` (a free-text owner string from the sheet) refer to `team`?
function teamMatchesText(value, team) {
  if (value == null || !team) return false;
  const v = String(value).toLowerCase().trim();
  if (!v) return false;
  return [team.name, team.abbrev, team.owner].some(
    (attr) => attr && String(attr).toLowerCase().trim() === v
  );
}

// Is this draft_picks row CURRENTLY owned by `team`? ID first, text fallback.
function pickCurrentlyOwnedBy(row, team) {
  if (!row || !team) return false;
  const ownerId = row['Owner ID'];
  if (ownerId != null && String(ownerId).trim() !== '') {
    return parseInt(ownerId, 10) === team.id;
  }
  return teamMatchesText(row['Current Owner'], team);
}

// Was this draft_picks row originally `team`'s pick? Alias-aware, because the sheet
// keeps the name a team had when the row was written.
function pickOriginallyFrom(row, team) {
  if (!row || !team) return false;
  return teamMatchesText(row['Original Owner'], team) || teamByName(row['Original Owner'])?.id === team.id;
}

// Resolve the current-owner team object for a draft_picks row. ID first, then name.
function resolveCurrentOwnerTeam(row) {
  if (!row) return null;
  const ownerId = row['Owner ID'];
  if (ownerId != null && String(ownerId).trim() !== '') {
    const byId = teamById(parseInt(ownerId, 10));
    if (byId) return byId;
  }
  return teamByName(row['Current Owner']) || null;
}
function myTeam() { return teamById(state.myTeamId); }
function myTeamName() { return myTeam()?.name || null; }

// Reverse-standings pick slot: rank 12 (worst) -> pick 1, rank 1 (best) -> pick 12
function projectedPickSlot(ownerName) {
  const team = teamByName(ownerName);
  const idx = team ? state.teams.indexOf(team) : -1;
  if (idx < 0) return null;
  return state.teams.length - idx;
}
function fmtPickLabel(round, slot) {
  return `${round}.${String(slot).padStart(2, '0')}`;
}

// Pull projected season fantasy points from ESPN's nested stats array, if present.
function projectedPoints(player) {
  const stats = player.stats;
  if (!Array.isArray(stats)) return null;
  const proj = stats.find((s) =>
    s && s.statSourceId === 1 && s.statSplitTypeId === 0 && s.seasonId === CONFIG.SEASON
  );
  return proj?.appliedTotal != null ? proj.appliedTotal : null;
}
function actualPoints(player) {
  const stats = player.stats;
  if (!Array.isArray(stats)) return null;
  const act = stats.find((s) =>
    s && s.statSourceId === 0 && s.statSplitTypeId === 0 && s.seasonId === CONFIG.SEASON
  );
  return act?.appliedTotal != null ? act.appliedTotal : null;
}

/* ----------------------- ESPN API ----------------------- */

async function fetchLeague(views = [], extra = {}) {
  const params = new URLSearchParams();
  views.forEach((v) => params.append('view', v));
  Object.entries(extra).forEach(([k, v]) => params.append(k, v));
  return fetchJSON(`${CONFIG.ESPN_BASE}/seasons/${CONFIG.SEASON}/segments/0/leagues/${CONFIG.LEAGUE_ID}?${params}`);
}

function parseTeams(raw) {
  const members = {};
  (raw.members || []).forEach((m) => {
    members[m.id] = ((m.firstName || '') + ' ' + (m.lastName || '')).trim() || m.displayName || '';
  });

  return (raw.teams || []).map((t) => {
    const name = ((t.location ? t.location + ' ' : '') + (t.nickname || '')).trim() || t.name || `Team ${t.id}`;
    const owner = (t.owners || []).map((id) => members[id]).filter(Boolean).join(', ') || '—';
    const rec = t.record?.overall || {};
    return {
      id: t.id,
      name,
      abbrev: t.abbrev || '',
      logo: t.logo || '',
      owner,
      ownerIds: t.owners || [], // member ids, for all-time head-to-head
      wins: rec.wins ?? 0,
      losses: rec.losses ?? 0,
      ties: rec.ties ?? 0,
      pf: rec.pointsFor ?? 0,
      pa: rec.pointsAgainst ?? 0,
      playoffSeed: t.playoffSeed ?? 99,
      roster: parseRoster(t.roster),
    };
  });
}

function parseRoster(roster) {
  if (!roster?.entries) return [];
  return roster.entries.map((e) => {
    const p = e.playerPoolEntry?.player || {};
    return {
      id: p.id,
      name: p.fullName || 'Unknown',
      pos: POSITION_MAP[p.defaultPositionId] || '—',
      slot: SLOT_MAP[e.lineupSlotId] || 'BE',
      proTeamId: p.proTeamId,
      injuryStatus: p.injuryStatus || 'ACTIVE',
      stats: p.stats || [],
    };
  });
}

// Standard normal CDF (Abramowitz-Stegun 7.1.26), for the pregame win% estimate.
function normCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

// ESPN only fills winProbability once a week's scoring is live. Before that,
// estimate it from projected totals: each team's score varies by ~25 pts, so
// the margin varies by ~35.
const winProbFallback = (projHome, projAway) => normCdf((projHome - projAway) / 35);

function parseMatchups(raw) {
  const schedule = raw.schedule || [];
  const period = TitleEngine.leagueWeek(raw);
  const sideOf = (t) => ({
    teamId: t?.teamId,
    // Beta 1.8: prefer the in-progress live tally; fall back to finalized totals postgame.
    score: t?.totalPointsLive ?? t?.totalPoints ?? 0,
    proj: t?.totalProjectedPointsLive ?? t?.totalProjectedPoints ?? null,
    winProb: t?.winProbability ?? null,
  });
  return schedule
    .filter((m) => m.matchupPeriodId === period)
    .map((m) => {
      const home = sideOf(m.home), away = sideOf(m.away);
      let winProbEst = false;
      if (m.winner === 'HOME' || m.winner === 'AWAY') {
        home.winProb = m.winner === 'HOME' ? 1 : 0;
      } else if (home.winProb == null && away.winProb != null) {
        home.winProb = 1 - away.winProb;
      } else if (home.winProb == null && home.proj != null && away.proj != null) {
        home.winProb = winProbFallback(home.proj, away.proj);
        winProbEst = true;
      }
      if (home.winProb != null) away.winProb = 1 - home.winProb;
      return { home, away, winner: m.winner, week: m.matchupPeriodId, winProbEst };
    });
}

// silent: the live-score poll. Keeps the header steady (no "Loading..." flash
// every 30s) and doesn't toast on a transient miss.
async function loadLeagueData(silent = false) {
  const meta = $('#header-meta');
  if (!silent) meta.textContent = `Loading ${CONFIG.SEASON}...`;
  meta.classList.remove('err');
  try {
    // Beta 1.10: mStatProj unlocks per-scoringPeriod stat logs so weeklyActualLog(player)
    // can return true week-by-week PPG + consistency instead of a single-week snapshot.
    const raw = await fetchLeague(['mTeam', 'mRoster', 'mMatchup', 'mMatchupScore', 'mStandings', 'mSettings', 'mStatProj']);
    state.teams = parseTeams(raw).sort((a, b) => a.playoffSeed - b.playoffSeed);
    state.playoffTeamCount = raw.settings?.scheduleSettings?.playoffTeamCount || 6;
    // Regular season length and playoff byes, for Clinch Scenarios.
    {
      const ss = raw.settings?.scheduleSettings || {};
      const regular = ss.matchupPeriodCount || 14;
      const periods = Object.keys(ss.matchupPeriods || {}).length;
      const rounds = Math.ceil(Math.max(0, periods - regular) / (ss.playoffMatchupPeriodLength || 1));
      const spots = state.playoffTeamCount;
      state.lastWeek = periods || null; // championship week
      state.regularSeasonWeeks = regular;
      state.playoffByes = rounds ? Math.max(0, Math.min(spots, 2 ** rounds - spots)) : (spots === 6 ? 2 : 0);
    }
    state.matchups = parseMatchups(raw);
    state.lastFullLoad = Date.now();
    state.schedule = raw.schedule || [];
    state.currentWeek = TitleEngine.leagueWeek(raw); // stops at the title game, so Home keeps the result
    state.espnWeek = raw.scoringPeriodId || state.currentWeek; // moves made after the final land here
    // The season span is hidden under 400px (styles.css) so the badge fits narrow phones.
    // The team count is hidden under 430px too: next to the bell and theme buttons it
    // cut every tab title short ("TRAD…", "RESEA…") on standard phones.
    meta.innerHTML = `<span class="meta-season">${CONFIG.SEASON} • </span>Wk ${state.currentWeek}<span class="meta-teams"> • ${state.teams.length} Teams</span>`;
    return true;
  } catch (err) {
    console.error('ESPN load failed:', err);
    if (silent) return false;
    meta.textContent = `ESPN ${err.message.match(/\d{3}/)?.[0] || 'ERR'}`;
    meta.classList.add('err');
    toast('Could not load ESPN data', 'error');
    return false;
  }
}

/* ----------------------- Sheets API ----------------------- *
 * Sheet schemas (column names matter — Stein drops unknown fields):
 *   trades:      tradeId | teamProposing | teamReceiving | assestsOffered | assetsRequested | status
 *                (note: 'assestsOffered' is misspelled in the sheet header)
 *   draft_picks: Year    | Round          | Original Owner | Current Owner   (team names, strings)
 *   trade_block: entryId | playerId       | playerName     | playerPos       | ownerTeamId | ownerTeamName | interestedTeamIds | createdAt
 * --------------------------------------------------------- */

async function loadDraftPicks() {
  try {
    const data = await fetchJSON(`${CONFIG.SHEETS_BASE}/draft_picks`);
    state.draftPicks = Array.isArray(data) ? data : [];
  } catch (err) {
    console.error('Draft picks load failed:', err);
    state.draftPicks = [];
  }
}

async function loadAllTrades() {
  try {
    const all = await fetchJSON(`${CONFIG.SHEETS_BASE}/trades`);
    state.allTrades = Array.isArray(all) ? all : [];
    state.pendingTrades = state.allTrades.filter((t) => t.status === 'Pending');
    updateOfferCount();
  } catch (err) {
    console.error('Trades load failed:', err);
    state.allTrades = [];
    state.pendingTrades = [];
  }
}
// Backwards-compat alias
const loadPendingTrades = loadAllTrades;

async function postTrade(trade) {
  const res = await fetch(`${CONFIG.SHEETS_BASE}/trades`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([trade]),
  });
  if (!res.ok) throw new Error(`Trade submit failed: ${res.status}`);
  if (typeof pushEvent === 'function') pushEvent('trade_offer', trade.teamBId, '', trade.teamAId);
  return res.json();
}

async function updateTradeStatus(tradeId, status) {
  const res = await fetch(`${CONFIG.SHEETS_BASE}/trades`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ condition: { tradeId }, set: { status } }),
  });
  if (!res.ok) throw new Error(`Trade update failed: ${res.status}`);
  notifyTradeStatus(tradeId, status);
  return res.json();
}

// Push: tell the other side. Replies go to the proposer; a withdrawn offer goes to the receiver.
function notifyTradeStatus(tradeId, status) {
  if (typeof pushEvent !== 'function') return;
  const t = state.allTrades.find((x) => x.tradeId === tradeId);
  if (!t) return;
  const a = Number(t.teamAId) || teamByName(t.teamProposing)?.id;
  const b = Number(t.teamBId) || teamByName(t.teamReceiving)?.id;
  if (a == null || b == null) return;
  // `from` is the team, not whoever tapped: the commissioner can act for a team.
  if (status === 'Cancelled') pushEvent('trade_reply', b, status, a);
  else if (['Accepted', 'Rejected', 'Countered'].includes(status)) pushEvent('trade_reply', a, status, b);
}

async function deleteTrade(tradeId) {
  const res = await fetch(`${CONFIG.SHEETS_BASE}/trades`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ condition: { tradeId } }),
  });
  if (!res.ok) throw new Error(`Trade delete failed: ${res.status}`);
  return res.json();
}

// Update a single draft pick row's Current Owner AND stamp the stable 'Owner ID'
// column so future ownership reads can be ID-driven (text remains for legacy compat).
// Beta 1.3: always writes BOTH 'Current Owner': team.name AND 'Owner ID': team.id.
async function updateDraftPickOwner(year, round, originalOwner, newOwner) {
  const newOwnerTeam = teamByName(newOwner);
  const setPayload = {
    'Current Owner': newOwnerTeam ? newOwnerTeam.name : newOwner,
  };
  if (newOwnerTeam) setPayload['Owner ID'] = newOwnerTeam.id;
  const res = await fetch(`${CONFIG.SHEETS_BASE}/draft_picks`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      condition: { Year: String(year), Round: String(round), 'Original Owner': originalOwner },
      set: setPayload,
    }),
  });
  if (!res.ok) throw new Error(`Pick update failed: ${res.status}`);
  const out = await res.json();
  // Stein answers 200 even when the condition matched no row; that pick didn't move.
  if (out && out.totalUpdates === 0) throw new Error('Pick update matched no sheet row');
  return out;
}

// The draft_picks row a trade's pick means, and whether sourceTeam still owns it.
// { row, moved }: moved is the team that has it now, when that isn't sourceTeam.
function findTradePick(pick, sourceTeam) {
  const round = state.draftPicks.filter((p) => String(p.Year) === String(pick.year) && String(p.Round) === String(pick.round));
  const held = sourceTeam ? round.filter((p) => pickCurrentlyOwnedBy(p, sourceTeam)) : [];
  if (!pick.origOwner) return { row: held.length === 1 ? held[0] : null, moved: null }; // old offers don't say whose pick it was
  // A team can hold two picks in one round (its own + an acquired one), so use
  // the row the payload names, matched alias-aware.
  const origTeam = teamByName(pick.origOwner);
  const named = (rows) => rows.find((p) => sameTeamName(p['Original Owner'], pick.origOwner)) || (origTeam && rows.find((p) => pickOriginallyFrom(p, origTeam)));
  const row = named(held);
  if (row) return { row, moved: null };
  const elsewhere = named(round);
  const now = elsewhere && resolveCurrentOwnerTeam(elsewhere);
  return { row: null, moved: now && now.id !== sourceTeam?.id ? now : null };
}

// Picks in an offer that the giving team no longer owns, as readable text. [] = good to go.
// redo: the commissioner re-accepting a finished trade, whose picks already sit with the other side.
function movedTradePicks(trade, redo = false) {
  const side = (json, id, name, toId, toName) => ((safeParse(json) || {}).picks || []).flatMap((p) => {
    const from = teamById(id) || teamByName(name);
    const { moved } = findTradePick(p, from);
    if (redo && moved && moved.id === (teamById(toId) || teamByName(toName))?.id) return [];
    return moved ? [`${p.year} round ${p.round} pick from ${from?.name || name}: ${moved.name} has it now`] : [];
  });
  return [...side(trade.assestsOffered, trade.teamAId, trade.teamProposing, trade.teamBId, trade.teamReceiving), ...side(trade.assetsRequested, trade.teamBId, trade.teamReceiving, trade.teamAId, trade.teamProposing)];
}

// Run before a trade is marked accepted, on a fresh copy of the pick sheet.
async function checkTradePicks(trade, redo = false) {
  const has = [trade.assestsOffered, trade.assetsRequested].some((j) => (safeParse(j) || {}).picks?.length);
  if (!has) return true;
  await loadDraftPicks();
  if (!state.draftPicks.length) { toast("Couldn't check who owns the picks. Try again.", 'error'); return false; }
  const problems = movedTradePicks(trade, redo);
  if (problems.length) alert(`This trade can't go through:\n\n${problems.join('\n')}\n\nDecline or cancel it and send a new offer.`);
  return !problems.length;
}

// Apply an accepted trade to the draft_picks sheet. Beta 1.3 refactor:
// NEVER assume teamProposing/teamReceiving is the pick's Original Owner — traded
// picks often carry someone ELSE's original stamp. For each pick, look up the
// exact sheet row by (year, round, currently-owned-by-source-team) and use that
// row's verified p['Original Owner'] string in the PUT condition so Stein always
// finds it. Falls back to the payload's origOwner (embedded at trade-creation)
// when live sheet state can't confirm ownership.
async function applyTradeToDraftPicks(trade) {
  const offered = safeParse(trade.assestsOffered) || {};
  const requested = safeParse(trade.assetsRequested) || {};
  const proposing = trade.teamProposing;   // team name
  const receiving = trade.teamReceiving;    // team name
  const proposingTeam = teamById(trade.teamAId) || teamByName(proposing);
  const receivingTeam = teamById(trade.teamBId) || teamByName(receiving);

  const origOwnerOf = (pick, sourceTeam, fallbackName, toTeam) => {
    const { row, moved } = findTradePick(pick, sourceTeam);
    if (moved && moved.id !== toTeam?.id) throw new Error(`Pick now belongs to ${moved.name}`); // never take it from a team outside the trade
    return row?.['Original Owner'] || pick.origOwner || fallbackName;
  };

  // Beta 1.4: sequential await loop replaces Promise.allSettled to avoid
  // hammering Stein and tripping its rate-limiter on multi-pick trades.
  // Each PUT completes before the next fires — deterministic, gentle on the API.
  let failed = 0;
  for (const p of (offered.picks || [])) {
    try {
      await updateDraftPickOwner(p.year, p.round, origOwnerOf(p, proposingTeam, proposing, receivingTeam), receiving);
    } catch (err) {
      console.warn('Offered pick update failed:', p, err);
      failed++;
    }
  }
  for (const p of (requested.picks || [])) {
    try {
      await updateDraftPickOwner(p.year, p.round, origOwnerOf(p, receivingTeam, receiving, proposingTeam), proposing);
    } catch (err) {
      console.warn('Requested pick update failed:', p, err);
      failed++;
    }
  }
  if (failed) toast(`${failed} pick update(s) failed`, 'error');

  // Refresh cached draft data so UI reflects new ownership
  await loadDraftPicks();
}

/* ----------------------- Trade Block API ----------------------- */

// Beta 1.3 — defensive sanitizer strips ghost/empty rows returned by Stein
// (Sheets often leaves stub rows with null cells after deletes/edits).
function sanitizeTradeBlockRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter((e) =>
    e && e.playerName && e.playerName !== 'null' && e.playerName !== '—' &&
    e.playerId && String(e.playerId) !== 'null' && e.entryId
  );
}

async function loadTradeBlock() {
  try {
    const data = await fetchJSON(`${CONFIG.SHEETS_BASE}/trade_block`);
    state.tradeBlock = sanitizeTradeBlockRows(data);
    state.tradeBlockMissing = false;
  } catch (err) {
    // Sheet probably doesn't exist yet (Stein returns "Unable to parse range")
    state.tradeBlock = [];
    state.tradeBlockMissing = true;
  }
}

// Beta 1.7 — `onBlock` distinguishes a real owner-listed block entry ('true')
// from an interest-only shadow row someone else created to track their interest.
// The trade-block panel only shows onBlock='true' rows; interest-only rows stay hidden.
async function addToTradeBlock(player, owner, onBlock = true, initialInterest = '[]') {
  // Beta 1.8: entryId prefix IS the visibility flag. 'tb_' rows show publicly on
  // the trade block; 'int_' rows are private interest signals visible only to the
  // owner via My Team alerts.
  // Beta 1.9: removed the `onBlock` payload field — Stein strips unmapped columns
  // anyway, so the prefix is now our SOLE source of truth. `initialInterest`
  // lets an upgrade (int_ → tb_) preserve any queued interest signals.
  const rand = '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const entry = {
    entryId: (onBlock ? 'tb' : 'int') + rand,
    playerId: String(player.id),
    playerName: player.name,
    playerPos: player.pos,
    ownerTeamId: String(owner.id),
    // NOTE: sheet column is misspelled "ownterTeamName" — match it so the value persists.
    ownterTeamName: owner.name,
    ownerTeamName: owner.name, // also write the correctly-spelled column if it exists
    interestedTeamIds: initialInterest,
    createdAt: new Date().toISOString(),
  };
  const res = await fetch(`${CONFIG.SHEETS_BASE}/trade_block`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([entry]),
  });
  if (!res.ok) throw new Error(`Block add failed: ${res.status}`);
  return res.json();
}

async function removeFromTradeBlock(entryId) {
  // Optimistic local removal — the card disappears instantly, before the network
  // round-trip resolves, eliminating the "ghost box" flicker on slow Sheets writes.
  state.tradeBlock = state.tradeBlock.filter((e) => e.entryId !== entryId);
  const res = await fetch(`${CONFIG.SHEETS_BASE}/trade_block`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ condition: { entryId } }),
  });
  if (!res.ok) throw new Error(`Block remove failed: ${res.status}`);
  return res.json();
}

async function updateTradeBlockInterest(entryId, interestedTeamIds) {
  const res = await fetch(`${CONFIG.SHEETS_BASE}/trade_block`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      condition: { entryId },
      set: { interestedTeamIds: JSON.stringify(interestedTeamIds) },
    }),
  });
  if (!res.ok) throw new Error(`Interest update failed: ${res.status}`);
  return res.json();
}

// Who rosters this player right now, per the live ESPN data (null if nobody / not loaded).
function currentOwnerIdOf(playerId) {
  const pid = parseInt(playerId, 10);
  const t = state.teams.find((team) => team.roster.some((r) => r.id === pid));
  return t ? t.id : null;
}

// A row goes stale once its player changes hands: the block listing and any
// interest marks were aimed at the old owner, so they don't carry over to the
// new one. Rows for released players (no current owner) stay as they were.
function isStaleBlockEntry(e) {
  const owner = currentOwnerIdOf(e.playerId);
  return owner != null && String(owner) !== String(e.ownerTeamId);
}

// Trade block rows that still match current rosters. Use this, not state.tradeBlock,
// anywhere a row is matched to a player.
function liveTradeBlock() {
  return state.tradeBlock.filter((e) => !isStaleBlockEntry(e));
}

function findBlockEntry(playerId) {
  return liveTradeBlock().find((e) => String(e.playerId) === String(playerId));
}

/* ----------------------- Standings / Scores + Power Ranks ----------------------- */

// Power Score = (Win% * 100) + ((PF / League High PF) * 100)
function computePowerRanks() {
  const highPF = Math.max(1, ...state.teams.map((t) => t.pf));
  const scored = state.teams.map((t) => {
    const games = t.wins + t.losses + t.ties;
    const winPct = games ? (t.wins + 0.5 * t.ties) / games : 0;
    const score = (winPct * 100) + ((t.pf / highPF) * 100);
    return { teamId: t.id, score };
  });
  scored.sort((a, b) => b.score - a.score);
  state.powerRanks = scored.map((s, i) => ({ teamId: s.teamId, rank: i + 1, score: s.score }));
}

function powerRankFor(teamId) {
  return state.powerRanks.find((p) => p.teamId === teamId);
}

// Four quick answers above the table, from this season's finished games.
function renderLeagueLeaders() {
  const el = $('#st-leaders');
  if (!el) return;
  const regular = state.regularSeasonWeeks || 14;
  const scores = (state.schedule || []).filter((m) => m.winner && m.winner !== 'UNDECIDED')
    .flatMap((m) => [m.home, m.away].filter((s) => s?.teamId != null)
      .map((s) => ({ id: s.teamId, pts: s.totalPoints || 0, week: m.matchupPeriodId })));
  el.hidden = !scores.length;
  if (!scores.length) return;
  const top = (list, f) => list.reduce((a, b) => (f(b) > f(a) ? b : a));
  const best = top(scores, (s) => s.pts);
  const lastWeek = Math.max(...scores.map((s) => s.week));
  const recent = top(scores.filter((s) => s.week === lastWeek), (s) => s.pts);
  const offense = top(state.teams, (t) => t.pf);
  const runs = state.teams.map((t) => ({ id: t.id, s: PlayoffEngine.streakOf(state.schedule, t.id, regular) })).filter((r) => r.s?.type === 'W');
  const hot = runs.length ? top(runs, (r) => r.s.n) : null;
  const tile = (label, id, value, note) => {
    const t = teamById(id);
    return t ? `<div class="stl-tile"><span class="stl-label">${label}</span><b>${value}</b><span class="stl-team">${teamLogoHTML(t, 20)}<span>${escapeHtml(t.name.trim())}</span></span><small>${note}</small></div>` : '';
  };
  el.innerHTML = `<h3 class="split-h">League Leaders</h3><div class="stl-grid">
    ${tile('Best offense', offense.id, offense.pf.toFixed(1), 'points this season')}
    ${tile('Season high', best.id, best.pts.toFixed(1), `Week ${best.week}`)}
    ${tile('Top score', recent.id, recent.pts.toFixed(1), `Week ${lastWeek}`)}
    ${hot && hot.s.n > 1 ? tile('Hottest', hot.id, `${hot.s.n} wins`, 'in a row, regular season') : ''}
  </div>`;
}

function renderStandings() {
  const el = $('#standings-content');
  if (!state.teams.length) { el.innerHTML = empty('No teams loaded'); return; }
  renderLeagueLeaders();
  computePowerRanks();
  // Teams are sorted by ESPN's playoffSeed, so the first N rows are in today.
  const playoffCount = state.playoffTeamCount || 6;
  const rows = state.teams.map((t, i) => {
    const pr = powerRankFor(t.id);
    const move = pr ? i + 1 - pr.rank : 0;
    const extra = [
      pr ? `Power #${pr.rank}${move ? ` <span class="${move > 0 ? 'tv-up' : 'tv-down'}">${move > 0 ? '▲' : '▼'}${Math.abs(move)}</span>` : ''}` : '',
      ...storylineBadgesFor(t).map((b) => escapeHtml(b.label)),
    ].filter(Boolean).join(' · ');
    return `
      <div class="prow ${t.id === state.myTeamId ? 'mine' : ''}">
        <span class="prow-rank ${i < playoffCount ? 'in' : ''}">${i + 1}</span>
        ${teamLogoHTML(t, 40)}
        <span class="prow-text">
          <b class="prow-name">${escapeHtml(t.name)}</b>
          <small>${escapeHtml(t.owner)}</small>
          ${extra ? `<small class="prow-line st-extra">${extra}</small>` : ''}
        </span>
        <span class="prow-nums"><b class="prow-proj">${recordOf(t)}</b><span class="prow-pf">${t.pf.toFixed(1)}</span></span>
      </div>
      ${i === playoffCount - 1 && i < state.teams.length - 1 ? '<div class="prow-cut">Playoff line</div>' : ''}`;
  });
  el.innerHTML = `<div class="prows"><div class="prow-head"><span>Team</span><i>Record / <u>points</u></i></div>${rows.join('')}</div>`;
}

/* ----------------------- Matchup box scores -----------------------
 * Tap a This Week card to see each lineup. Player points come from ESPN's
 * mBoxscore view, fetched once per week on first expand and refreshed by
 * the live poll while any card (or the full-screen view) is open. Game
 * clocks, possession and red zone come from ESPN's public NFL scoreboard.
 * ------------------------------------------------------------------- */

const matchupKey = (m) => `${m.week}:${m.away.teamId}-${m.home.teamId}`;

// Any week's matchups. The current week is the live state.matchups; past weeks
// come from the season schedule already in the full league load.
function matchupsForWeek(week) {
  if (week === state.currentWeek) return state.matchups;
  return parseMatchups({ schedule: state.schedule, scoringPeriodId: week });
}
const findMatchup = (key) => {
  const week = parseInt(key, 10);
  return matchupsForWeek(week).find((m) => matchupKey(m) === key) || null;
};
const NFL_SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';

// A player's actual stat row for one week (statSourceId 0).
function weekStatRow(stats, week) {
  return (stats || []).find((s) =>
    s && s.statSourceId === 0 && s.scoringPeriodId === week && s.seasonId === CONFIG.SEASON
  ) || null;
}

// Week-specific actual points from a player's stat log (fallback when mBoxscore fails).
function weekPoints(player, week) {
  return weekStatRow(player.stats, week)?.appliedTotal ?? null;
}

// ESPN stat ids this league scores, for the points breakdown.
const STAT_LABELS = {
  3: 'Pass Yds', 4: 'Pass TD', 19: '2-Pt Pass', 20: 'INT Thrown',
  24: 'Rush Yds', 25: 'Rush TD', 26: '2-Pt Rush',
  42: 'Rec Yds', 43: 'Rec TD', 44: '2-Pt Rec', 53: 'Receptions',
  63: 'Fumble Rec TD', 72: 'Fumble Lost', 101: 'Kick Return TD', 102: 'Punt Return TD',
};

// [{ id, count, pts }] for every stat that scored this week, biggest first.
function pointsBreakdown(row) {
  if (!row?.appliedStats) return null;
  return Object.entries(row.appliedStats)
    .filter(([, pts]) => Math.abs(pts) >= 0.005)
    .map(([id, pts]) => ({ id: Number(id), count: row.stats?.[id] ?? null, pts }))
    .sort((a, b) => Math.abs(b.pts) - Math.abs(a.pts));
}

// ESPN's pregame projection for the week (statSourceId 1).
function weekProjection(stats, week) {
  const row = (stats || []).find((s) => s && s.statSourceId === 1 && s.scoringPeriodId === week);
  return row?.appliedTotal ?? null;
}

function parseBoxscoreEntries(entries, week) {
  return (entries || []).map((e) => {
    const p = e.playerPoolEntry?.player || {};
    return {
      id: p.id,
      name: p.fullName || 'Unknown',
      pos: POSITION_MAP[p.defaultPositionId] || '—',
      slot: SLOT_MAP[e.lineupSlotId] || 'BE',
      proTeamId: p.proTeamId,
      injuryStatus: p.injuryStatus, // the box score feed leaves this out
      pts: e.playerPoolEntry?.appliedStatTotal ?? null,
      projPre: weekProjection(p.stats, week),
      breakdown: pointsBreakdown(weekStatRow(p.stats, week)),
    };
  });
}

// Returns { [teamId]: players[] } for the week, or null when ESPN can't be reached.
async function loadBoxscores(week, force = false) {
  if (!force && state.boxscores[week]) return state.boxscores[week];
  try {
    const raw = await fetchLeague(['mBoxscore', 'mMatchupScore'], { scoringPeriodId: week });
    const byTeam = {};
    (raw.schedule || [])
      .filter((m) => m.matchupPeriodId === week)
      .forEach((m) => ['home', 'away'].forEach((side) => {
        const t = m[side];
        if (t?.teamId != null) byTeam[t.teamId] = parseBoxscoreEntries(t.rosterForCurrentScoringPeriod?.entries, week);
      }));
    state.boxscores[week] = { byTeam, live: true };
    // The box score feed carries the live totals and win% too, so the poll
    // doesn't need a separate scores request while a card is open.
    if (week === state.currentWeek) {
      const fresh = parseMatchups(raw);
      if (fresh.length) state.matchups = fresh;
    }
  } catch (err) {
    console.warn('Box score load failed:', err);
    if (force && state.boxscores[week]) return state.boxscores[week];
    const byTeam = {};
    state.teams.forEach((t) => {
      byTeam[t.id] = t.roster.map((p) => ({
        id: p.id, name: p.name, pos: p.pos, slot: p.slot, proTeamId: p.proTeamId,
        pts: weekPoints(p, week), projPre: weekProjection(p.stats, week),
        breakdown: pointsBreakdown(weekStatRow(p.stats, week)),
      }));
    });
    state.boxscores[week] = { byTeam, live: false };
  }
  return state.boxscores[week];
}

// Scores, projections and win% only (~0.4 MB vs ~7 MB for the full league load).
async function loadLiveScores() {
  try {
    const raw = await fetchLeague(['mMatchupScore'], { scoringPeriodId: state.currentWeek });
    const fresh = parseMatchups(raw);
    if (fresh.length) state.matchups = fresh;
  } catch (err) {
    console.warn('Live score load failed:', err);
  }
}

// { [proTeamId]: game } for one NFL week (default: this week), from both teams' point of view.
async function loadNflGames(week = state.currentWeek || 1) {
  try {
    const raw = await fetchJSON(`${NFL_SCOREBOARD}?seasontype=2&week=${week}&dates=${CONFIG.SEASON}`);
    const games = {};
    (raw.events || []).forEach((ev) => {
      const c = ev.competitions?.[0];
      const [a, b] = c?.competitors || [];
      if (!a || !b) return;
      const st = c.status || ev.status || {};
      const sit = c.situation || {};
      [[a, b], [b, a]].forEach(([t, o]) => {
        const hasBall = st.type?.state === 'in' && sit.possession != null && String(sit.possession) === String(t.team?.id);
        games[String(t.team?.id)] = {
          id: String(ev.id),              // the game's play-by-play (plays.js)
          abbr: t.team?.abbreviation || '',
          state: st.type?.state || 'pre', // pre | in | post
          period: st.period || 0,
          clock: st.clock || 0,           // seconds left in the period
          detail: st.type?.shortDetail || '',
          date: ev.date,
          home: t.homeAway === 'home',
          opp: o.team?.abbreviation || '',
          oppId: Number(o.team?.id) || 0, // same numbering as proTeamId
          score: Number(t.score) || 0,
          oppScore: Number(o.score) || 0,
          hasBall,
          redZone: hasBall && !!sit.isRedZone,
          down: hasBall ? sit.downDistanceText || '' : '',
        };
      });
    });
    if (week === state.currentWeek) state.nflGames = games;
    else state.nflWeeks[week] = games;
    return true;
  } catch (err) {
    console.warn('NFL scoreboard load failed:', err);
    return false;
  }
}

/* Opponent strength against a position, as ESPN's own lineup page shows it:
 * 1 = gives up the fewest points to that position, 32 = the most. The feed is
 * season to date whatever week is asked for, so it only describes this week. */
const RANK_POS_ID = { QB: 1, RB: 2, WR: 3, TE: 4 };
async function loadOppRanks() {
  try {
    const raw = await fetchLeague(['mPositionalRatings'], { scoringPeriodId: state.currentWeek || 1 });
    state.oppRanks = raw.positionAgainstOpponent?.positionalRatings || null;
    return !!state.oppRanks;
  } catch (err) {
    console.warn('Opponent ranks load failed:', err);
    return false;
  }
}
const rankTone = (n) => (n <= 10 ? 'hard' : n >= 23 ? 'easy' : 'mid');
function oppRankFor(p, g, week = state.currentWeek) {
  if (!g || week !== state.currentWeek) return null;
  return state.oppRanks?.[RANK_POS_ID[p.pos]]?.ratingsByOpponent?.[g.oppId]?.rank || null;
}
const ordinal = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

// "@MIA (24th)": green for an easy opponent, red for a tough one.
function oppHTML(p, g, week = state.currentWeek) {
  if (!g) return nflLoaded(week) ? '<span class="opp">Bye</span>' : '';
  const n = oppRankFor(p, g, week);
  const vs = `${g.home ? 'vs ' : '@'}${escapeHtml(g.opp)}`;
  return n ? `<span class="opp ${rankTone(n)}" title="${escapeHtml(g.opp)} is the ${ordinal(n)} toughest of 32 against ${p.pos}s">${vs} (${ordinal(n)})</span>` : `<span class="opp">${vs}</span>`;
}

// "Sun 1:00p", "7-7 15:00 2nd", "24-20 Final"
function gameWhen(g) {
  if (!g) return '';
  if (g.state === 'pre') {
    const d = new Date(g.date);
    return `${d.toLocaleDateString([], { weekday: 'short' })} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?([AP])M/i, (_, x) => x.toLowerCase())}`;
  }
  return `${g.score}\u2011${g.oppScore} ${g.state === 'post' ? 'Final' : g.detail.replace(' - ', ' ').replace(/ /g, '\u00a0')}`; // the clock wraps as one piece
}

const nflGamesFor = (week = state.currentWeek) => (week === state.currentWeek ? state.nflGames : state.nflWeeks[week] || {});
const nflLoaded = (week) => Object.keys(nflGamesFor(week)).length > 0;
const nflGameFor = (p, week) => (p?.proTeamId != null ? nflGamesFor(week)[String(p.proTeamId)] : null);
const anyNflLive = () => Object.values(state.nflGames).some((g) => g.state === 'in');

// Share of a game still to play, from the quarter and clock. Overtime counts as done.
function gameLeft(g) {
  if (!g || g.state === 'pre') return 1;
  if (g.state === 'post' || g.period > 4) return 0;
  return Math.min(1, Math.max(0, ((4 - g.period) * 900 + g.clock) / 3600));
}

// The faded number under a player's points, as ESPN shows it: the pregame
// projection before kickoff and after the final, and while the game is on,
// points so far plus the unplayed share of the projection.
function livePlayerProj(p, week) {
  if (p.projPre == null) return null;
  const g = nflGameFor(p, week);
  if (!g || g.state !== 'in') return p.projPre;
  return (p.pts || 0) + p.projPre * gameLeft(g);
}

// "@LV 7-7 · 15:00 2nd", "vs KC 24-20 Final", "@CAR Sun 8:20 PM"
function gameLine(g, week) {
  if (!g) return nflLoaded(week) ? 'BYE' : '';
  const vs = g.home ? `vs ${g.opp}` : `@${g.opp}`;
  if (g.state === 'pre') {
    const d = new Date(g.date);
    return `${vs} ${d.toLocaleDateString([], { weekday: 'short' })} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  }
  const score = `${g.score}\u2011${g.oppScore}`; // non-breaking hyphen keeps "24-36" on one line
  return g.state === 'post' ? `${vs} ${score} Final` : `${vs} ${score} · ${g.detail.replace(' - ', ' ')}`;
}

// Starters still playing / yet to play, from the live roster (current week only).
function lineupStatus(teamId, week = state.currentWeek) {
  const t = teamById(teamId);
  if (week !== state.currentWeek || !t || !nflLoaded()) return null;
  let playing = 0, toGo = 0;
  t.roster.filter((p) => p.slot !== 'BE' && p.slot !== 'IR').forEach((p) => {
    const g = nflGameFor(p);
    if (g?.state === 'in') playing++;
    else if (g?.state === 'pre') toGo++;
  });
  return { playing, toGo };
}

/* Score flashes: the poll calls noteChanges() after new data lands, and any
 * score that went up gets a short highlight on the next render. */
const lastSeenPts = new Map();
let flashTimer = null;
function noteChanges() {
  const bumped = new Set();
  const see = (key, val) => {
    if (val == null) return;
    const prev = lastSeenPts.get(key);
    if (prev != null && val > prev + 0.001) bumped.add(key);
    lastSeenPts.set(key, val);
  };
  state.matchups.forEach((m) => { see(`t${m.away.teamId}`, m.away.score); see(`t${m.home.teamId}`, m.home.score); });
  Object.values(state.boxscores[state.currentWeek]?.byTeam || {}).flat().forEach((p) => see(`p${p.id}`, p.pts));
  state.bumped = bumped;
  clearTimeout(flashTimer);
  if (bumped.size) flashTimer = setTimeout(() => { state.bumped = new Set(); }, 2000);
  recordPlays();
}
const bumpCls = (key) => (state.bumped?.has(key) ? 'bump' : '');

const readStore = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
};
const writeStore = (key, val) => {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* storage full or blocked */ }
};

/* Matchup history, kept per device so the full-screen view can show how a
 * matchup played out. Each point is [time, home win %, home score, away score];
 * points from before Beta 1.33 only have the first two. */
const wpStoreKey = (week) => `wcc-wp-${CONFIG.SEASON}-${week}`;
const wpHistory = (week) => readStore(wpStoreKey(week), {});
function recordWinProbs() {
  const week = state.matchups[0]?.week;
  if (!week) return;
  const store = wpHistory(week);
  let changed = false;
  state.matchups.forEach((m) => {
    if (m.home.winProb == null) return;
    const v = Math.round(m.home.winProb * 100);
    const hs = Math.round(m.home.score * 100) / 100, as = Math.round(m.away.score * 100) / 100;
    const list = store[matchupKey(m)] || (store[matchupKey(m)] = []);
    const last = list[list.length - 1];
    if (last && last[1] === v && last[2] === hs && last[3] === as) return;
    // Pregame estimates only matter once: skip them after the first reading.
    if (m.winProbEst && last && !hs && !as) return;
    list.push([Date.now(), v, hs, as]);
    if (list.length > 600) list.splice(0, list.length - 600);
    changed = true;
  });
  if (changed) writeStore(wpStoreKey(week), store);
}

/* Scoring plays. Each poll compares every starter's points (and stat counts)
 * with the last reading, and logs any jump of a point or more as a play:
 * { t, id, team, name, d (points), tags ("Rec TD", "34 Rec Yds"), away }.
 * The last readings are saved too, so points scored while the app was
 * closed show up as "while you were away" plays on the next open. */
const playsKey = (week) => `wcc-plays-${CONFIG.SEASON}-${week}`;
const playsSeenKey = (week) => `wcc-plays-seen-${CONFIG.SEASON}-${week}`;
const playsFor = (week) => readStore(playsKey(week), []);
let playsSeen = null; // { week, map: { [playerId]: { p: pts, s: { statId: count } } } }
function recordPlays() {
  const week = state.currentWeek;
  const box = state.boxscores[week];
  if (!box?.live) return;
  if (playsSeen?.week !== week) playsSeen = { week, map: readStore(playsSeenKey(week), {}), fresh: true };
  const seen = playsSeen.map;
  const fresh = playsSeen.fresh;
  playsSeen.fresh = false;
  const plays = playsFor(week);
  const now = Date.now();
  let added = false;
  Object.entries(box.byTeam).forEach(([teamId, list]) => {
    list.forEach((p) => {
      if (p.pts == null) return;
      const counts = Object.fromEntries((p.breakdown || []).map((b) => [b.id, b.count ?? 0]));
      const prev = seen[p.id];
      seen[p.id] = { p: p.pts, s: counts };
      if (!prev || p.slot === 'BE' || p.slot === 'IR') return;
      const d = p.pts - prev.p;
      if (Math.abs(d) < 1) { seen[p.id] = prev; return; } // let small gains add up
      const tags = (p.breakdown || [])
        .map((b) => ({ b, n: (b.count ?? 0) - (prev.s[b.id] ?? 0) }))
        .filter(({ n }) => n > 0)
        .sort((x, y) => (/TD/.test(STAT_LABELS[y.b.id]) - /TD/.test(STAT_LABELS[x.b.id])) || Math.abs(y.b.pts) - Math.abs(x.b.pts))
        .slice(0, 3)
        .map(({ b, n }) => {
          const label = STAT_LABELS[b.id] || 'Stat';
          return /TD|2-Pt|INT|Fumble/.test(label) && n === 1 ? label : `${Math.round(n)} ${label}`;
        });
      plays.push({ t: now, id: p.id, team: Number(teamId), name: shortName(p.name), d: Math.round(d * 100) / 100, tags, away: fresh || undefined });
      added = true;
    });
  });
  if (plays.length > 500) plays.splice(0, plays.length - 500);
  if (added) writeStore(playsKey(week), plays);
  writeStore(playsSeenKey(week), seen);
}

const pct = (p) => Math.round(p * 100);

// [left/top side, right/bottom side]. Your own team always comes first, like
// ESPN; everyone else's matchups read away-then-home.
const sidesOf = (m) => (state.myTeamId != null && m.home.teamId === state.myTeamId ? ['home', 'away'] : ['away', 'home']);
const winnerCode = (side) => (side === 'home' ? 'HOME' : 'AWAY');

// Small "60%" chip next to a score on the collapsed card.
function winChip(m, side) {
  if (m.winner === 'HOME' || m.winner === 'AWAY') {
    const won = m.winner === winnerCode(side);
    return `<span class="wp-chip ${won ? 'fav' : ''}">${won ? 'W' : 'L'}</span>`;
  }
  const p = m[side].winProb;
  if (p == null) return '';
  const other = m[side === 'away' ? 'home' : 'away'].winProb;
  return `<span class="wp-chip ${p > other ? 'fav' : ''} ${m.winProbEst ? 'est' : ''}" title="${m.winProbEst ? 'Projected win chance (before kickoff)' : 'Live win chance (ESPN)'}">${pct(p)}%</span>`;
}

// Split bar: the first side's share fills from the left, the other's from the right.
function winProbBar(m, big = false) {
  if (m.home.winProb == null || m.winner !== 'UNDECIDED') return '';
  const [first] = sidesOf(m);
  const a = pct(m[first].winProb), h = 100 - a;
  const label = m.winProbEst ? 'Projected win %' : 'Win probability';
  return `
    <div class="wp ${big ? 'wp-big' : ''} ${m.winProbEst ? 'est' : ''}" role="img" aria-label="${label}: ${a}% to ${h}%">
      ${big ? `<span class="wp-pct ${a > h ? 'fav' : ''}">${a}%</span>` : ''}
      <div class="wp-bar"><i class="wp-away ${a > h ? 'fav' : ''}" style="width:${a}%"></i><i class="wp-home ${h > a ? 'fav' : ''}" style="width:${h}%"></i></div>
      ${big ? `<span class="wp-pct ${h > a ? 'fav' : ''}">${h}%</span>` : ''}
      ${big ? `<span class="wp-label">${label}</span>` : ''}
    </div>`;
}

/* ----------------------- Game flow chart -----------------------
 * The whole week, laid out by kickoff (flow-engine.js): solid is what has
 * happened, dashed is how the projections play out from here. Lead view plots
 * the margin around zero; Scores view plots both totals. Drag to scrub.
 * -------------------------------------------------------------- */
let gfLast = null; // series behind the chart on screen, for scrubbing
const GF_VIEW_KEY = 'wcc-gf-view';
const gfView = () => (readStore(GF_VIEW_KEY, 'lead') === 'scores' ? 'scores' : 'lead');

// Both lineups' starters in the shape flow-engine.js reads.
function flowStarters(m) {
  const box = state.boxscores[m.week];
  if (!box) return [];
  return sidesOf(m).flatMap((s, i) => (box.byTeam[m[s].teamId] || [])
    .filter((p) => p.slot !== 'BE' && p.slot !== 'IR')
    .map((p) => {
      const g = nflGameFor(p, m.week);
      const kick = g ? Date.parse(g.date) : NaN;
      return {
        id: p.id, name: p.name, pos: p.pos, slot: p.slot, side: i ? 'b' : 'a',
        pts: p.pts || 0, proj: p.projPre || 0,
        kick: Number.isFinite(kick) ? kick : null, state: g?.state || 'pre', left: gameLeft(g),
      };
    }));
}

function matchupFlow(m) {
  const [first, second] = sidesOf(m);
  const homeFirst = first === 'home';
  const readings = (wpHistory(m.week)[matchupKey(m)] || []).filter((e) => e.length >= 4)
    .map(([t, wp, hs, as]) => ({ t, a: homeFirst ? hs : as, b: homeFirst ? as : hs, wp: homeFirst ? wp : 100 - wp }));
  const over = m.winner !== 'UNDECIDED' || m.week !== state.currentWeek;
  const wp = m[first].winProb != null ? pct(m[first].winProb) : undefined;
  return FlowEngine.flow({
    starters: flowStarters(m), readings, over,
    now: { t: Date.now(), a: m[first].score, b: m[second].score, wp },
    projA: over ? null : m[first].proj, projB: over ? null : m[second].proj,
  });
}

// Monotone cubic through the points, so the line never overshoots a score.
function smoothPath(xy) {
  if (!xy.length) return '';
  // One point (before kickoff): nothing to draw yet, but a valid start for the shading.
  if (xy.length === 1) return `M${xy[0][0].toFixed(1)},${xy[0][1].toFixed(1)}`;
  const n = xy.length;
  const dx = [], s = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = xy[i + 1][0] - xy[i][0] || 1e-6;
    s[i] = (xy[i + 1][1] - xy[i][1]) / dx[i];
  }
  const tan = [s[0]];
  for (let i = 1; i < n - 1; i++) tan[i] = s[i - 1] * s[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / s[i - 1] + (dx[i] + 2 * dx[i - 1]) / s[i]);
  tan[n - 1] = s[n - 2];
  let d = `M${xy[0][0].toFixed(1)},${xy[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${(xy[i][0] + h).toFixed(1)},${(xy[i][1] + tan[i] * h).toFixed(1)} ${(xy[i + 1][0] - h).toFixed(1)},${(xy[i + 1][1] - tan[i + 1] * h).toFixed(1)} ${xy[i + 1][0].toFixed(1)},${xy[i + 1][1].toFixed(1)}`;
  }
  return d;
}

const teamTag = (t) => escapeHtml(t.abbrev || (t.name || '').slice(0, 4).toUpperCase());
const dayShort = (t) => new Date(t).toLocaleDateString([], { weekday: 'short' });

function gameFlowHTML(m) {
  const [first, second] = sidesOf(m);
  const ta = teamById(m[first].teamId) || BYE_TEAM, tb = teamById(m[second].teamId) || BYE_TEAM;
  const f = matchupFlow(m);
  gfLast = null;
  if (!f) {
    const why = state.fsBusy ? 'Loading the week…' : !nflLoaded(m.week) ? 'The NFL schedule didn\'t load. This fills in when it does.' : '';
    return why ? `<section class="gf"><div class="gf-h"><span class="gf-title">Game flow</span></div><div class="gf-wait">${why}</div></section>` : '';
  }
  const { past, future, wins, span } = f;
  const view = gfView();
  const all = [...past, ...future];
  const end = past[past.length - 1];
  const last = all[all.length - 1];
  const W = 600, H = 200, PAD = 10;
  const X = (u) => (u / span) * W;

  // Value scale: a margin around zero, or two totals from zero.
  const lead = view === 'lead';
  const hi = lead ? Math.max(8, ...all.map((p) => p.a - p.b)) * 1.12 : Math.max(10, ...all.map((p) => Math.max(p.a, p.b))) * 1.05;
  const lo = lead ? -Math.max(8, ...all.map((p) => p.b - p.a)) * 1.12 : 0;
  const Y = (v) => H - PAD - ((v - lo) / (hi - lo)) * (H - PAD * 2);
  const step = [5, 10, 20, 25, 50].find((s) => (hi - lo) / s <= 5) || 50;
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v < hi; v += step) if (v) ticks.push(v);

  const line = (pts, val) => smoothPath(pts.map((p) => [X(p.u), Y(val(p))]));
  const rest = future.length ? [end, ...future] : [];
  const area = (pts, val) => (pts.length < 2 ? '' : `${line(pts, val)} L${X(pts[pts.length - 1].u).toFixed(1)},${Y(0).toFixed(1)} L${X(pts[0].u).toFixed(1)},${Y(0).toFixed(1)} Z`);
  const margin = (p) => p.a - p.b, sa = (p) => p.a, sb = (p) => p.b;

  // One label per day; a divider where the day changes.
  const days = [];
  wins.forEach((w) => {
    const d = dayShort(w.start), u0 = f.u(w.start), u1 = f.u(w.end), prev = days[days.length - 1];
    if (prev?.d === d) prev.u1 = u1; else days.push({ d, u0, u1 });
  });

  const pctX = (u) => `${(u / span * 100).toFixed(2)}%`;
  const pctY = (v) => `${(Y(v) / H * 100).toFixed(2)}%`;
  gfLast = {
    key: matchupKey(m), pts: all, xs: all.map((p) => p.u / span), week: m.week, ta, tb, teamA: m[first].teamId, teamB: m[second].teamId, wins,
    ya: all.map((p) => Y(lead ? margin(p) : p.a) / H), yb: all.map((p) => Y(lead ? margin(p) : p.b) / H),
  };

  const svg = lead ? `
          <clipPath id="gf-up"><rect x="0" y="0" width="${W}" height="${Y(0).toFixed(1)}" /></clipPath>
          <clipPath id="gf-dn"><rect x="0" y="${Y(0).toFixed(1)}" width="${W}" height="${(H - Y(0)).toFixed(1)}" /></clipPath>
          ${[['a', 'gf-up'], ['b', 'gf-dn']].map(([k, clip]) => `<g clip-path="url(#${clip})">
            <path d="${area(rest, margin)}" class="gf-fill ${k} soft" /><path d="${area(past, margin)}" class="gf-fill ${k}" />
            <path d="${line(rest, margin)}" class="gf-proj ${k}" /><path d="${line(past, margin)}" class="gf-line ${k}" /></g>`).join('')}
          <line x1="0" x2="${W}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="gf-zero" />` : `
          <path d="${line(rest, sb)}" class="gf-proj b" /><path d="${line(rest, sa)}" class="gf-proj a" />
          <path d="${line(past, sb)}" class="gf-line b" /><path d="${line(past, sa)}" class="gf-line a" />`;
  const dot = (k, v, team) => `<i class="gf-dot ${k} ${bumpCls(`t${team}`)}" style="left:${pctX(end.u)};top:${pctY(v)}"></i>`;
  const dots = lead ? dot(end.a >= end.b ? 'a' : 'b', margin(end), end.a >= end.b ? m[first].teamId : m[second].teamId)
    : dot('b', end.b, m[second].teamId) + dot('a', end.a, m[first].teamId);

  // Headline and facts.
  const by = (v, word) => (Math.abs(v) < 0.05 ? 'Dead even' : `<b>${teamTag(v > 0 ? ta : tb)}</b> ${word} ${Math.abs(v).toFixed(1)}`);
  const started = past.length > 1;
  const head = !future.length ? by(margin(end), started && m.winner === 'UNDECIDED' && m.week === state.currentWeek ? 'up' : 'won by')
    : started ? `${by(margin(end), 'up')} now, projected ${by(margin(last), 'by')}` : `Projected ${by(margin(last), 'by')}`;
  const L = FlowEngine.leads(started ? past : all);
  const facts = [
    `${L.changes} ${started ? '' : 'projected '}lead change${L.changes === 1 ? '' : 's'}`,
    L.bigA >= 0.05 ? `${teamTag(ta)} max +${L.bigA.toFixed(1)}` : '',
    L.bigB >= 0.05 ? `${teamTag(tb)} max +${L.bigB.toFixed(1)}` : '',
  ].filter(Boolean).join(' · ');

  return `
    <section class="gf" aria-label="Game flow">
      <div class="gf-h">
        <span class="gf-title">Game flow</span>
        <span class="gf-views" role="group" aria-label="Chart view">
          ${[['lead', 'Lead'], ['scores', 'Scores']].map(([v, label]) => `<button type="button" data-gf-view="${v}" aria-pressed="${v === view}">${label}</button>`).join('')}
        </span>
      </div>
      <div class="gf-head">${head}</div>
      <div class="gf-plot" data-gf="${matchupKey(m)}">
        <svg class="gf-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
          ${ticks.map((v) => `<line x1="0" x2="${W}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="gf-grid" />`).join('')}
          ${days.slice(1).map((d) => `<line x1="${X(d.u0).toFixed(1)}" x2="${X(d.u0).toFixed(1)}" y1="0" y2="${H}" class="gf-break" />`).join('')}
          ${svg}
        </svg>
        ${ticks.map((v) => `<span class="gf-ylbl" style="top:${pctY(v)}">${lead ? '+' : ''}${Math.abs(v)}</span>`).join('')}
        ${lead ? `<span class="gf-side t"><i class="a"></i>${teamTag(ta)} ahead</span><span class="gf-side b"><i class="b"></i>${teamTag(tb)} ahead</span>`
    : `<span class="gf-side t"><i class="a"></i>${teamTag(ta)} <i class="b"></i>${teamTag(tb)}</span>`}
        ${dots}
        <div class="gf-scrub" hidden><i class="gf-cursor"></i><i class="gf-sdot b"></i><i class="gf-sdot a"></i><div class="gf-tip"></div></div>
      </div>
      <div class="gf-days">${days.map((d) => `<span style="left:${pctX(d.u0)};width:${pctX(d.u1 - d.u0)}">${escapeHtml(d.d)}</span>`).join('')}</div>
      <div class="gf-facts">${facts}<span>Drag to scrub</span></div>
    </section>`;
}

// Scrub: find the point under the finger and show what is going on there.
function gfScrub(plot, clientX) {
  if (!gfLast || plot.dataset.gf !== gfLast.key) return;
  const r = plot.getBoundingClientRect();
  const fx = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  let i = 0;
  gfLast.xs.forEach((x, j) => { if (Math.abs(x - fx) < Math.abs(gfLast.xs[i] - fx)) i = j; });
  const p = gfLast.pts[i], prev = gfLast.pts[i - 1];
  const plays = prev && !p.proj ? playsFor(gfLast.week)
    .filter((q) => q.t > prev.t && q.t <= p.t && (q.team === gfLast.teamA || q.team === gfLast.teamB))
    .sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 3) : [];
  // Ahead of now: who is on the field at that point.
  const on = p.proj ? gfLast.wins.filter((w) => w.start < p.t && p.t <= w.end).flatMap((w) => w.starters)
    .sort((x, y) => y.proj - x.proj).slice(0, 4) : [];
  const when = p.start ? 'First kickoff' : new Date(p.t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const note = p.proj ? ' · projected' : p.est ? ' · estimated' : '';
  const gap = p.a - p.b;
  const scrub = plot.querySelector('.gf-scrub');
  const tip = scrub.querySelector('.gf-tip');
  scrub.hidden = false;
  scrub.style.setProperty('--x', `${(gfLast.xs[i] * 100).toFixed(2)}%`);
  scrub.classList.toggle('flip', gfLast.xs[i] > 0.5);
  scrub.querySelector('.gf-sdot.a').style.top = `${(gfLast.ya[i] * 100).toFixed(2)}%`;
  scrub.querySelector('.gf-sdot.b').style.top = `${(gfLast.yb[i] * 100).toFixed(2)}%`;
  scrub.querySelector('.gf-sdot.a').hidden = gfView() === 'lead' && gap < 0;
  tip.innerHTML = `
    <div class="gf-tip-when">${escapeHtml(when)}${note}</div>
    <div class="gf-tip-score"><b class="a">${teamTag(gfLast.ta)} ${p.a.toFixed(1)}</b><b class="b">${teamTag(gfLast.tb)} ${p.b.toFixed(1)}</b></div>
    <div class="gf-tip-wp">${Math.abs(gap) < 0.05 ? 'Tied' : `${teamTag(gap > 0 ? gfLast.ta : gfLast.tb)} +${Math.abs(gap).toFixed(1)}`}${p.wp != null ? ` · ${teamTag(gfLast.ta)} win ${p.wp}%` : ''}</div>
    ${plays.map((q) => `<div class="gf-tip-play ${q.team === gfLast.teamA ? 'a' : 'b'}">${escapeHtml(q.name)} <b>${q.d > 0 ? '+' : ''}${q.d.toFixed(1)}</b></div>`).join('')}
    ${on.map((s) => `<div class="gf-tip-play ${s.side}">${escapeHtml(shortName(s.name))} <b>${s.proj.toFixed(1)}</b></div>`).join('')}`;
}

/* ----------------------- Week by window -----------------------
 * Which starters play when, and what each side gets (or got) from it.
 * -------------------------------------------------------------- */
const faceHTML = (s) => `<span class="gw-face ${s.side}"><b>${escapeHtml(s.pos)}</b><img src="${CONFIG.ESPN_HEADSHOT}${s.id}.png" alt="" loading="lazy" onerror="this.remove()"></span>`;
const lastName = (s) => (/D\/ST$/.test(s.name) ? s.name : s.name.split(' ').slice(1).join(' ') || s.name);
function gameWindowsHTML(m) {
  const starters = flowStarters(m);
  const wins = FlowEngine.windows(starters);
  if (!wins.length) return '';
  const [first, second] = sidesOf(m);
  const over = m.winner !== 'UNDECIDED' || m.week !== state.currentWeek;
  const worth = (s) => (s.state === 'pre' ? (over ? 0 : s.proj) : s.pts + FlowEngine.remaining(s));
  const idle = starters.filter((s) => s.kick == null);
  const cell = (list, k, done, best) => {
    const mine = list.filter((s) => s.side === k).sort((x, y) => worth(y) - worth(x));
    if (!mine.length) return `<div class="gw-side ${k} none"><span class="gw-names">No one</span></div>`;
    const total = mine.reduce((n, s) => n + worth(s), 0);
    return `<div class="gw-side ${k}">
        <div class="gw-top"><span class="gw-faces">${mine.slice(0, 4).map(faceHTML).join('')}</span><b class="${best === k ? 'lead' : ''} ${done ? '' : 'proj'}">${total.toFixed(1)}</b></div>
        <span class="gw-names">${escapeHtml(mine.map(lastName).join(', '))}</span></div>`;
  };
  const row = (list, label, sub, cls, done) => {
    const net = list.reduce((n, s) => n + (s.side === 'a' ? 1 : -1) * worth(s), 0);
    const best = Math.abs(net) < 0.05 ? '' : net > 0 ? 'a' : 'b';
    return `<li class="gw-row ${cls}">${cell(list, 'a', done, best)}<div class="gw-when"><b>${label}</b><small>${sub}</small></div>${cell(list, 'b', done, best)}</li>`;
  };
  return `
    <section class="mini-card gw" aria-label="Who plays when">
      <div class="mini-h">Who plays when <span class="gw-key">${teamTag(teamById(m[first].teamId) || BYE_TEAM)} · ${teamTag(teamById(m[second].teamId) || BYE_TEAM)}</span></div>
      <ol>${wins.map((w) => {
        const live = w.starters.some((s) => s.state === 'in'), done = over || w.starters.every((s) => s.state === 'post');
        return row(w.starters, escapeHtml(dayShort(w.start)), live ? 'Live' : done ? 'Final' : escapeHtml(new Date(w.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })), live ? 'live' : done ? 'done' : '', done);
      }).join('')}
      ${idle.length && nflLoaded(m.week) ? row(idle, 'Bye', 'No game', 'idle', true) : ''}</ol>
    </section>`;
}

/* ----------------------- What if -----------------------
 * Pick any starter with points still coming, set his final, and see what it
 * does to the win chance. Picks last until the screen closes.
 * ------------------------------------------------------- */
let wiPicks = {}, wiSel = null, wiDrag = false;
function wiState(m) {
  if (m.winner !== 'UNDECIDED' || m.week !== state.currentWeek) return null;
  const [first, second] = sidesOf(m);
  if (m[first].winProb == null || m[first].proj == null || m[second].proj == null) return null;
  const starters = flowStarters(m);
  const open = starters.filter((s) => FlowEngine.remaining(s) > 0).sort((x, y) => FlowEngine.remaining(y) - FlowEngine.remaining(x));
  if (!open.length) return null;
  const sel = open.find((s) => s.id === wiSel) || open.find((s) => s.side === 'a') || open[0];
  return { starters, open, sel, winA: m[first].winProb, projA: m[first].proj, projB: m[second].proj, ta: teamById(m[first].teamId) || BYE_TEAM, tb: teamById(m[second].teamId) || BYE_TEAM };
}
const wiExpect = (s) => (s.state === 'in' ? s.pts : 0) + FlowEngine.remaining(s);
function wiResultHTML(w) {
  const r = FlowEngine.whatIf({ ...w, picks: wiPicks });
  const now = pct(w.winA), then = pct(r.winA), d = then - now;
  return `
      <div class="wi-win"><b>${teamTag(w.ta)} ${then}%</b>${d ? `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}</span>` : ''}</div>
      <div class="wp-bar"><i class="wi-a" style="width:${then}%"></i><i class="wi-b" style="width:${100 - then}%"></i><s style="left:${now}%"></s></div>
      <div class="wi-final">${r.a.toFixed(1)} to ${r.b.toFixed(1)}</div>`;
}
function whatIfHTML(m) {
  const w = wiState(m);
  if (!w) return '';
  const { sel } = w;
  const val = wiPicks[sel.id] ?? wiExpect(sel);
  const min = Math.min(0, Math.floor(sel.state === 'in' ? sel.pts : 0)), max = Math.max(40, Math.ceil(wiExpect(sel) * 2.2));
  return `
    <section class="mini-card wi" aria-label="What if">
      <div class="mini-h">What if… ${Object.keys(wiPicks).length ? '<button type="button" data-wi-reset>Reset</button>' : '<span class="wi-hint">Pick a player, set a score</span>'}</div>
      <div class="wi-strip">${w.open.map((s) => `
        <button type="button" class="wi-p ${s.side} ${wiPicks[s.id] != null ? 'set' : ''}" data-wi="${s.id}" aria-pressed="${s === sel}">
          ${faceHTML(s)}<span>${escapeHtml(lastName(s))}</span><small>${(wiPicks[s.id] ?? wiExpect(s)).toFixed(1)}</small></button>`).join('')}</div>
      <label class="wi-set ${sel.side}"><span>${escapeHtml(sel.name)} finishes with <b>${val.toFixed(1)}</b></span>
        <input type="range" class="wi-range" min="${sel.state === 'in' ? Math.max(min, Math.floor(sel.pts)) : 0}" max="${max}" step="0.5" value="${val}" aria-label="${escapeHtml(sel.name)} final points"></label>
      <div class="wi-out">${wiResultHTML(w)}</div>
    </section>`;
}
function wireWhatIf(body) {
  body.addEventListener('input', (e) => {
    if (!e.target.matches('.wi-range')) return;
    const m = findMatchup(state.fsKey), w = m && wiState(m);
    if (!w) return;
    const v = Number(e.target.value);
    wiSel = w.sel.id;
    wiPicks[w.sel.id] = v;
    $('.wi-set b', body).textContent = v.toFixed(1);
    const chip = $(`[data-wi="${w.sel.id}"]`, body);
    if (chip) { chip.classList.add('set'); $('small', chip).textContent = v.toFixed(1); }
    $('.wi-out', body).innerHTML = wiResultHTML(w);
  });
  // A live redraw would pull the slider out from under a finger: hold it until release.
  body.addEventListener('pointerdown', (e) => { if (e.target.matches('.wi-range')) wiDrag = true; });
  ['pointerup', 'pointercancel'].forEach((ev) => body.addEventListener(ev, () => {
    if (wiDrag) { wiDrag = false; setTimeout(() => { if (state.fsKey) renderMatchupFs(); }, 0); }
  }));
  body.addEventListener('change', (e) => { if (e.target.matches('.wi-range')) { wiDrag = false; renderMatchupFs(); } });
}

function wireGameFlow(root) {
  let hideTimer = null;
  const hide = () => { $$('.gf-scrub', root).forEach((s) => { s.hidden = true; }); };
  root.addEventListener('pointerdown', (e) => {
    const plot = e.target.closest('.gf-plot');
    if (!plot) return;
    clearTimeout(hideTimer);
    gfScrub(plot, e.clientX);
  });
  root.addEventListener('pointermove', (e) => {
    const plot = e.target.closest('.gf-plot');
    if (!plot) return;
    if (e.pointerType === 'mouse' || e.buttons || e.pressure) { clearTimeout(hideTimer); gfScrub(plot, e.clientX); }
  });
  root.addEventListener('pointerup', (e) => {
    if (e.target.closest('.gf-plot') && e.pointerType !== 'mouse') hideTimer = setTimeout(hide, 2500);
  });
  root.addEventListener('pointerout', (e) => {
    const plot = e.target.closest('.gf-plot');
    if (plot && e.pointerType === 'mouse' && !plot.contains(e.relatedTarget)) hide();
  });
}

const agoText = (t) => {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(t).toLocaleDateString([], { weekday: 'short' });
};

// Scoring plays for the two teams in this matchup, newest first.
function playsFeedHTML(m) {
  const [first, second] = sidesOf(m);
  const a = m[first].teamId, b = m[second].teamId;
  const plays = playsFor(m.week).filter((q) => q.team === a || q.team === b).reverse();
  if (!plays.length) {
    // Nothing to say until a game is on.
    if (m.week !== state.currentWeek || m.winner !== 'UNDECIDED' || !flowStarters(m).some((s) => s.state === 'in')) return '';
    return `
      <section class="plays">
        <div class="plays-h"><span>Scoring plays</span></div>
        <div class="plays-empty">Every score for either team lands here while the app is open.</div>
      </section>`;
  }
  const all = state.playsAll;
  const shown = all ? plays : plays.slice(0, 6);
  const latest = plays[0];
  return `
    <section class="plays">
      <div class="plays-h"><span>Scoring plays</span><small>${plays.length} logged</small></div>
      <ol class="plays-list">
        ${shown.map((q) => `
          <li class="play ${q.team === a ? 'a' : 'b'} ${Math.abs(q.d) >= 6 ? 'big' : ''} ${q.d < 0 ? 'neg' : ''} ${q === latest && Date.now() - q.t < 90000 ? 'fresh' : ''}">
            <button type="button" data-breakdown="${q.id}" data-week="${m.week}" aria-label="How ${escapeHtml(q.name)} scored">
              <span class="play-when">${q.away ? 'away' : agoText(q.t)}</span>
              <span class="play-who"><b>${escapeHtml(q.name)}</b><small>${escapeHtml(q.tags?.join(' · ') || '')}</small></span>
              <span class="play-pts">${q.d > 0 ? '+' : ''}${q.d.toFixed(1)}</span>
            </button>
          </li>`).join('')}
      </ol>
      ${plays.length > 6 ? `<button type="button" class="plays-more" data-plays-all>${all ? 'Show fewer' : `Show all ${plays.length}`}</button>` : ''}
    </section>`;
}

/* Mini charts under the game flow: where each lineup's points come from,
 * and what each side still needs. */
const GROUPS = ['QB', 'RB', 'WR', 'TE', 'FLEX', 'OP', 'K', 'DST'];
function positionBarsHTML(m) {
  const starters = flowStarters(m);
  if (!starters.length) return '';
  const over = m.winner !== 'UNDECIDED' || m.week !== state.currentWeek;
  const sum = (side) => {
    const out = {};
    starters.filter((s) => s.side === side).forEach((s) => {
      const g = out[s.slot] || (out[s.slot] = { pts: 0, left: 0 });
      g.pts += s.pts;
      if (!over) g.left += FlowEngine.remaining(s);
    });
    return out;
  };
  const A = sum('a'), B = sum('b');
  const groups = GROUPS.filter((g) => g in A || g in B);
  if (!groups.length) return '';
  const zero = { pts: 0, left: 0 };
  const tot = (x) => x.pts + x.left;
  const max = Math.max(1, ...groups.flatMap((g) => [tot(A[g] || zero), tot(B[g] || zero)]));
  const anyLeft = groups.some((g) => (A[g]?.left || 0) + (B[g]?.left || 0) > 0);
  const w = (v) => `${(Math.max(0, v) / max * 100).toFixed(1)}%`;
  const bar = (x, k) => `<span class="pb-bar ${k}"><i style="width:${w(x.pts)}"></i><i class="left" style="width:${w(x.left)}"></i></span>`;
  return `
    <section class="mini-card pos-bars" aria-label="${anyLeft ? 'Projected points' : 'Points'} by position">
      <div class="mini-h">Position edges ${anyLeft ? '<span class="ptw-key"><i class="done"></i>Scored <i class="left"></i>Projected</span>' : ''}</div>
      ${groups.map((g) => {
        const a = A[g] || zero, b = B[g] || zero, ra = tot(a).toFixed(1), rb = tot(b).toFixed(1);
        return `
          <div class="pb-row">
            <span class="pb-val ${+ra > +rb ? 'lead' : ''}">${ra}</span>
            ${bar(a, 'a')}
            <span class="pb-lbl">${g}</span>
            ${bar(b, 'b')}
            <span class="pb-val ${+rb > +ra ? 'lead' : ''}">${rb}</span>
          </div>`;
      }).join('')}
    </section>`;
}

function pathToWinHTML(m) {
  if (m.winner !== 'UNDECIDED' || m.week !== state.currentWeek) return '';
  const [first, second] = sidesOf(m);
  const sa = m[first].score, sb = m[second].score;
  const pa = m[first].proj, pb = m[second].proj;
  if (pa == null || pb == null || (!sa && !sb)) return ''; // before kickoff it only repeats the projections
  const max = Math.max(sa, sb, pa, pb, 1) * 1.04;
  const w = (v) => `${(Math.max(0, v) / max * 100).toFixed(1)}%`;
  const ta = teamById(m[first].teamId) || BYE_TEAM, tb = teamById(m[second].teamId) || BYE_TEAM;
  const row = (t, s, p, oppP, cls, teamId) => {
    const left = Math.max(0, p - s), need = Math.max(0, oppP - s);
    const st = lineupStatus(teamId, m.week);
    const who = st ? `${st.playing + st.toGo} still to score` : '';
    return `
      <div class="ptw-row ${cls}">
        <div class="ptw-top"><b>${teamTag(t)}</b><span>${left.toFixed(1)} proj left${who ? ' · ' + who : ''}</span></div>
        <div class="ptw-bar">
          <i class="done" style="width:${w(s)}"></i><i class="left" style="left:${w(s)};width:${w(left)}"></i>
          <i class="mark" style="left:${w(oppP)}" title="Opponent's projection"></i>
        </div>
        <div class="ptw-note">${need > 0 ? `Needs <b>${need.toFixed(1)}</b> more to pass ${teamTag(t === ta ? tb : ta)}'s projection` : `Already past ${teamTag(t === ta ? tb : ta)}'s projection`}</div>
      </div>`;
  };
  return `
    <section class="mini-card ptw" aria-label="Path to win">
      <div class="mini-h">Path to win <span class="ptw-key"><i class="done"></i>Scored <i class="left"></i>Proj left <i class="mark"></i>Opp proj</span></div>
      ${row(ta, sa, pa, pb, 'a', m[first].teamId)}
      ${row(tb, sb, pb, pa, 'b', m[second].teamId)}
    </section>`;
}

// Re-pull box scores for any open card (and the full-screen view).
async function refreshOpenBoxscores() {
  const weeks = new Set(state.matchups
    .filter((m) => state.expandedMatchups.has(matchupKey(m)) || state.fsKey === matchupKey(m))
    .map((m) => m.week));
  await Promise.all([...weeks].map((w) => loadBoxscores(w, true)));
  return weeks.size > 0;
}

const shortName = (name) => {
  const parts = name.split(' ');
  return parts.length > 1 && !/D\/ST$/.test(name) ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name;
};

function boxPlayerCell(p, side, week) {
  if (!p) return `<div class="box-player ${side} empty">—</div>`;
  const g = nflGameFor(p, week);
  const notStarted = nflLoaded(week) && (!g || g.state === 'pre');
  const pts = p.pts == null || (notStarted && !p.pts) ? '–' : p.pts.toFixed(1);
  const proj = livePlayerProj(p, week);
  const cls = [
    g?.state === 'in' ? 'playing' : '',
    g?.hasBall ? 'on-field' : '',
    g?.redZone ? 'red-zone' : '',
  ].join(' ');
  const when = gameWhen(g);
  // Today's injury status says nothing about a past week.
  const photo = { ...p, injuryStatus: week === state.currentWeek ? findPlayerAnywhere(p.id)?.injuryStatus : null };
  const fieldTitle = g?.hasBall ? ` title="${escapeHtml(g.redZone ? 'In the red zone' : 'On the field')}${g.down ? ': ' + escapeHtml(g.down) : ''}"` : '';
  // Progress toward the pregame projection, once the player's game is on.
  const ratio = !notStarted && p.projPre > 0 && p.pts != null ? p.pts / p.projPre : null;
  const prog = ratio == null || p.slot === 'BE' || p.slot === 'IR' ? ''
    : `<i class="box-prog ${ratio >= 1 ? 'over' : ''}" title="${Math.round(ratio * 100)}% of projection"><b style="width:${Math.min(100, Math.max(0, ratio * 100)).toFixed(0)}%"></b></i>`;
  const live = g?.state === 'in' ? ` data-live="1" data-week="${week}"` : '';
  return `
    <div class="box-player ${side} ${cls}"${fieldTitle}>${prog}
      <span class="box-photo" data-profile="${p.id}"${live}>${playerPhotoHTML(photo)}</span>
      <span class="box-name"><button type="button" class="box-link" data-profile="${p.id}"${live} title="${escapeHtml(p.name)}: ${live ? 'live plays' : 'player card'}">${escapeHtml(shortName(p.name))}</button><small>${oppHTML(p, g, week)}</small><small class="box-when">${g?.redZone ? '<b class="rz">RZ</b>' : ''}<b>${p.pos}</b> ${escapeHtml(when)}</small></span>
      <button type="button" class="box-pts ${bumpCls(`p${p.id}`)}" data-breakdown="${p.id}" data-week="${week}" aria-label="How ${escapeHtml(p.name)} scored">${pts}${proj != null ? `<small>${proj.toFixed(1)}</small>` : ''}</button>
    </div>`;
}

function renderMatchupDetail(m, { fullScreen = false } = {}) {
  const box = state.boxscores[m.week];
  const toolbar = fullScreen ? '' : `
    <div class="box-toolbar">
      <span class="box-legend"><i class="lg-field"></i>On field <i class="lg-rz"></i>Red zone</span>
      <button type="button" class="fs-btn" data-fs="${matchupKey(m)}">⤢ Full screen</button>
    </div>`;
  if (!box) return `<div class="matchup-detail">${toolbar}<div class="box-loading">Loading lineups…</div></div>`;
  // Columns use the away/home classes for left/right alignment.
  const [first, second] = sidesOf(m);
  const away = box.byTeam[m[first].teamId] || [];
  const home = box.byTeam[m[second].teamId] || [];
  if (!away.length && !home.length) return `<div class="matchup-detail">${toolbar}<div class="box-loading">No lineup data yet</div></div>`;

  const bySlot = (list, slot) => list.filter((p) => p.slot === slot);
  const rowsFor = (slots, compare = true) => slots.flatMap((slot) => {
    const a = bySlot(away, slot), h = bySlot(home, slot);
    return Array.from({ length: Math.max(a.length, h.length) }, (_, i) => {
      const ap = a[i], hp = h[i];
      const lead = compare && ap?.pts != null && hp?.pts != null && ap.pts !== hp.pts ? (ap.pts > hp.pts ? 'away' : 'home') : '';
      return `
        <div class="box-row ${lead ? 'lead-' + lead : ''}">
          ${boxPlayerCell(ap, 'away', m.week)}
          <div class="box-slot">${slot === 'BE' ? 'BN' : slot}</div>
          ${boxPlayerCell(hp, 'home', m.week)}
          ${compare && typeof lpLastRow === 'function' ? lpLastRow(ap, hp, m.week) : ''}
        </div>`;
    });
  }).join('');

  const starterSlots = POS_ORDER.filter((s) => s !== 'BE' && s !== 'IR');
  const bench = rowsFor(['BE', 'IR'], false);
  return `
    <div class="matchup-detail">
      ${toolbar}
      ${box.live ? '' : `<div class="box-note">Live scores unavailable. Showing last synced stats.${fullScreen ? miniGameOffer('') : ''}</div>`}
      ${rowsFor(starterSlots)}
      ${bench ? `<div class="box-bench-h">Bench</div><div class="box-bench">${bench}</div>` : ''}
    </div>`;
}

const BYE_TEAM = { name: 'BYE', wins: 0, losses: 0, ties: 0, pf: 0 };
const recordOf = (t) => `${t.wins || 0}-${t.losses || 0}${t.ties ? '-' + t.ties : ''}`;

// Under the team name: who's still playing on game day, PPG otherwise.
function matchupSubline(t, teamId, week = state.currentWeek) {
  const s = lineupStatus(teamId, week);
  const started = Object.values(state.nflGames).some((g) => g.state !== 'pre');
  if (s && s.playing) return `<span class="live-txt">${s.playing} playing</span>${s.toGo ? ` · ${s.toGo} to go` : ''}`;
  if (s && started && s.toGo) return `${s.toGo} yet to play`;
  const games = (t.wins || 0) + (t.losses || 0) + (t.ties || 0);
  return games ? (t.pf / games).toFixed(1) + ' PPG' : '—';
}

function matchupCardHTML(m, mine = false) {
  const key = matchupKey(m);
  const open = state.expandedMatchups.has(key);
  const live = [m.away.teamId, m.home.teamId].some((id) => lineupStatus(id, m.week)?.playing);
  const row = (side) => {
    const t = teamById(m[side].teamId) || BYE_TEAM;
    return `
          <div class="matchup-row ${m.winner === winnerCode(side) ? 'winner' : ''} ${m[side].teamId === state.myTeamId ? 'me' : ''}">
            <div>
              <div class="name">${teamLogoHTML(t, 22)}${escapeHtml(t.name)}</div>
              <div class="matchup-ppg">${matchupSubline(t, m[side].teamId, m.week)}</div>
            </div>
            ${winChip(m, side)}
            <div class="score-col">
              <div class="score ${bumpCls(`t${m[side].teamId}`)}">${m[side].score.toFixed(1)}</div>
              ${m[side].proj != null && m.winner === 'UNDECIDED' ? `<div class="matchup-proj">${m[side].proj.toFixed(1)}</div>` : ''}
            </div>
          </div>`;
  };
  const [first, second] = sidesOf(m);
  return `
      <div class="matchup ${open ? 'expanded' : ''} ${live ? 'is-live' : ''} ${mine ? 'mine' : ''}" data-key="${key}">
        <div class="matchup-head" role="button" tabindex="0" aria-expanded="${open}" aria-label="Show lineups">
          ${row(first)}
          <div class="matchup-divider"></div>
          ${row(second)}
          ${winProbBar(m)}
          <div class="matchup-toggle">${live ? '<span class="live-pill">Live</span>' : ''}${open ? 'Hide lineups' : 'Show lineups'} <span class="chev">▾</span></div>
        </div>
        ${m.winner && m.winner !== 'UNDECIDED' && m.away.teamId != null && m.home.teamId != null
          ? rxBar('game', `${m.week}:${m.away.teamId}-${m.home.teamId}`, 'rx-matchup') : ''}
        ${open ? renderMatchupDetail(m) : ''}
      </div>
    `;
}

// Click/keyboard handling shared by the pinned card and the This Week list.
function wireScoreboard(el) {
  const toggle = async (head) => {
    const key = head.closest('[data-key]').dataset.key;
    if (state.expandedMatchups.has(key)) state.expandedMatchups.delete(key);
    else state.expandedMatchups.add(key);
    renderScores();
    const m = findMatchup(key);
    if (m && state.expandedMatchups.has(key) && (!state.boxscores[m.week] || !nflLoaded(m.week))) {
      await Promise.all([
        state.boxscores[m.week] ? null : loadBoxscores(m.week),
        nflLoaded(m.week) ? null : loadNflGames(m.week),
      ]);
      renderScores();
    }
    if (typeof lpRefreshMatchups === 'function') lpRefreshMatchups();
  };
  el.onclick = (e) => {
    const step = e.target.closest('[data-week-step]');
    if (step) { showScoreWeek((state.scoreWeek || state.currentWeek) + Number(step.dataset.weekStep)); return; }
    if (handleLineupClick(e)) return;
    const fs = e.target.closest('.fs-btn');
    if (fs) { openMatchupFs(fs.dataset.fs); return; }
    const head = e.target.closest('.matchup-head');
    if (head) toggle(head);
  };
  el.onkeydown = (e) => {
    const head = e.target.closest('.matchup-head');
    if (head && e.target === head && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(head); }
  };
}

// Player name → player card; player points → their plays (plays.js), or the
// scoring breakdown before kickoff. While a game is on, the name shows plays too.
function handleLineupClick(e) {
  const prof = e.target.closest('[data-profile]');
  if (prof) {
    const id = Number(prof.dataset.profile), week = Number(prof.dataset.week) || state.currentWeek;
    if (prof.dataset.live && typeof lpCanOpen === 'function' && lpCanOpen(week, id)) lpOpen(week, id);
    else openPlayerProfile(id);
    return true;
  }
  const bd = e.target.closest('[data-breakdown]');
  if (bd) {
    const week = Number(bd.dataset.week), id = Number(bd.dataset.breakdown);
    if (typeof lpCanOpen === 'function' && lpCanOpen(week, id)) lpOpen(week, id, { play: bd.dataset.play || null });
    else openPointsBreakdown(week, id);
    return true;
  }
  return false;
}

function showScoreWeek(week) {
  const w = Math.max(1, Math.min(state.currentWeek, week));
  state.scoreWeek = w === state.currentWeek ? null : w;
  renderScores();
  // Past weeks' NFL results only feed the game lines in opened lineups.
  if (w !== state.currentWeek && !nflLoaded(w)) loadNflGames(w).then(renderScores);
}

function renderScores() {
  const el = $('#scores-content');
  // Your own matchup is pinned above everyone else's.
  const mine = state.myTeamId == null ? null
    : state.matchups.find((m) => m.home.teamId === state.myTeamId || m.away.teamId === state.myTeamId);
  const wrap = $('#my-matchup-wrap');
  if (wrap) {
    wrap.hidden = !mine;
    $('#my-matchup').innerHTML = mine ? matchupCardHTML(mine, true) : '';
    wireScoreboard($('#my-matchup'));
  }
  renderHomeScore(mine);
  if (typeof renderTitleCard === 'function') renderTitleCard();
  // The list below can step back through past weeks; the pinned card stays live.
  const cur = state.currentWeek;
  const week = state.scoreWeek || cur;
  const shown = week === cur ? state.matchups.filter((m) => m !== mine) : matchupsForWeek(week);
  const heading = $('.st-week .split-h');
  if (heading) heading.textContent = week === cur ? 'This Week' : `Week ${week} Results`;
  const nav = `
    <div class="week-nav">
      <button type="button" data-week-step="-1" ${week <= 1 ? 'disabled' : ''} aria-label="Previous week">‹</button>
      <span>Week ${week}${week === cur ? ' · this week' : ''}</span>
      <button type="button" data-week-step="1" ${week >= cur ? 'disabled' : ''} aria-label="Next week">›</button>
    </div>`;
  el.innerHTML = (cur > 1 ? nav : '')
    + (shown.length ? shown.map((m) => matchupCardHTML(m)).join('') : empty(week === cur ? 'No other matchups this week' : 'No games that week'));
  wireScoreboard(el);
  // Standings lists every game this week, mine included.
  const all = $('#standings-games');
  if (all) {
    all.closest('section').hidden = !state.matchups.length;
    all.innerHTML = state.matchups.map((m) => matchupCardHTML(m, m === mine)).join('');
    wireScoreboard(all);
  }
  renderMatchupFs();
  renderPointsBreakdown();
}

/* ----------------------- Home -----------------------
 * What needs me, my score, then the story and my briefing. Each part
 * hides itself when it has nothing to say.
 * --------------------------------------------------- */

function renderTodos() {
  const el = $('#home-todos');
  if (!el) return;
  const { incoming } = tradesForMe();
  const from = incoming.length ? (teamById(Number(incoming[0].teamAId)) || teamByName(incoming[0].teamProposing)) : null;
  const html = lineupCardHTML() + (incoming.length ? `
    <button type="button" class="home-todo" data-todo="offers">
      ${from ? teamLogoHTML(from, 40) : '<span class="home-todo-icon" aria-hidden="true">🤝</span>'}
      <span class="home-todo-text"><b>${incoming.length === 1 ? 'Trade offer to answer' : `${incoming.length} trade offers to answer`}</b>
        <span>From ${escapeHtml([...new Set(incoming.map((t) => String(t.teamProposing || '').trim()))].join(', '))}</span></span>
      <span class="home-go" aria-hidden="true">›</span>
    </button>` : '');
  el.hidden = !html;
  el.innerHTML = html;
  el.onclick = (e) => { if (e.target.closest('[data-todo]')) setView('trades'); };
}

// My game. Tap to open the lineups right here, or go full screen.
function renderHomeScore(m) {
  const el = $('#home-score');
  if (!el) return;
  el.hidden = !m;
  if (!m) return;
  const key = matchupKey(m);
  const open = state.expandedMatchups.has(key);
  el.dataset.key = key;
  el.classList.toggle('expanded', open);
  const [me, them] = sidesOf(m);
  const live = [m.home.teamId, m.away.teamId].some((id) => lineupStatus(id, m.week)?.playing);
  const over = m.winner === 'HOME' || m.winner === 'AWAY';
  const row = (s) => {
    const t = teamById(m[s].teamId) || BYE_TEAM;
    return `<span class="hs-team ${m.winner === winnerCode(s) ? 'won' : ''}">${teamLogoHTML(t, 32)}<span class="hs-name">${escapeHtml(t.name.trim())}</span>
      <span class="hs-pts">${m[s].score.toFixed(1)}</span>${over ? '' : `<span class="hs-proj">${m[s].proj != null ? m[s].proj.toFixed(0) : ''}</span>`}</span>`;
  };
  const p = m[me].winProb;
  const line = over ? 'Final' : p == null ? '' : `${pct(p)}% to win`;
  const odds = over || p == null ? '' : `<span class="hs-bar"><span class="wp-bar"><i class="${p >= 0.5 ? 'fav' : ''}" style="width:${pct(p)}%"></i><i class="${p < 0.5 ? 'fav' : ''}" style="width:${100 - pct(p)}%"></i></span></span>`;
  // A live redraw replaces the buttons: keep the keyboard where it was.
  const focused = el.contains(document.activeElement) ? document.activeElement.dataset.hs : null;
  el.innerHTML = `
    <div class="matchup-head hs-head">
      <span class="hs-top"><span>Week ${m.week}</span>${live ? '<span class="live-pill">Live</span>' : ''}<span class="hs-line">${line}</span></span>
      ${row(me)}${row(them)}
      ${odds}
      ${over ? '' : '<span class="hs-key">score · projected</span>'}
    </div>
    <div class="hs-actions">
      <button type="button" class="matchup-head hs-btn" data-hs="open" aria-expanded="${open}">${open ? 'Hide lineups' : 'Show lineups'} <span class="chev" aria-hidden="true">▾</span></button>
      <button type="button" class="fs-btn hs-btn" data-hs="full" data-fs="${key}">⤢ Full screen</button>
    </div>
    ${open ? renderMatchupDetail(m) : ''}`;
  if (focused) $(`[data-hs="${focused}"]`, el)?.focus();
  wireScoreboard(el);
}

// The briefing plays out the rest of the season, so let the page paint first.
function renderBriefing() {
  if (isSimple() || typeof rsRenderBrief !== 'function') return;
  setTimeout(rsRenderBrief, 60);
}

function renderHome() {
  renderTodos();
  if (typeof renderTitleCard === 'function') renderTitleCard();
  renderPollCard();
  renderBriefing();
}

// Every visit to Home. Offers are read again at most every 2 minutes.
let _homeTradesAt = Date.now();
function openHome() {
  renderHome();
  if (Date.now() - _homeTradesAt < 120e3) return;
  _homeTradesAt = Date.now();
  loadAllTrades();
}

/* ----------------------- Full-screen matchup -----------------------
 * The ESPN-style matchup screen. Opens over everything, keeps the phone
 * awake while it's up, and closes with ✕, Esc, or the back button.
 * ------------------------------------------------------------------- */

let wakeLock = null;
async function requestWakeLock() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { wakeLock = null; }
}

function renderMatchupFs() {
  const el = $('#matchup-fs');
  if (!el || wiDrag) return;
  const m = findMatchup(state.fsKey);
  if (!m) { closeMatchupFs(); return; }
  const [first, second] = sidesOf(m);
  const left = teamById(m[first].teamId) || BYE_TEAM;
  const right = teamById(m[second].teamId) || BYE_TEAM;
  const live = [m.away.teamId, m.home.teamId].some((id) => lineupStatus(id, m.week)?.playing);
  // pos is the column (away = left, home = right); s is the matchup side.
  const side = (t, s, pos) => `
    <div class="mfs-team ${pos} ${m.winner === winnerCode(s) ? 'winner' : ''}">
      ${teamLogoHTML(t, 52)}
      <div class="mfs-score ${bumpCls(`t${m[s].teamId}`)}">${m[s].score.toFixed(2)}</div>
      ${m[s].proj != null ? `<div class="mfs-proj">${m[s].proj.toFixed(1)} proj</div>` : ''}
      <div class="mfs-name">${escapeHtml(t.name)}</div>
      <div class="mfs-rec">${escapeHtml(t.owner || '')} · ${recordOf(t)}</div>
      <div class="mfs-status">${matchupSubline(t, m[s].teamId, m.week)}</div>
    </div>`;
  $('.mfs-title', el).innerHTML = `Week ${m.week}${live ? ' <span class="live-pill">Live</span>' : ''}`;
  const strip = $('.wi-strip', el)?.scrollLeft || 0;
  // A redraw replaces the controls: keep the keyboard where it was.
  const at = document.activeElement;
  const focus = !el.contains(at) ? '' : at.matches('.wi-range') ? '.wi-range'
    : at.dataset.wi ? `[data-wi="${at.dataset.wi}"]` : at.dataset.gfView ? `[data-gf-view="${at.dataset.gfView}"]` : '';
  $('.mfs-body', el).innerHTML = `
    <div class="mfs-head">${side(left, first, 'away')}${side(right, second, 'home')}</div>
    ${winProbBar(m, true)}
    ${gameFlowHTML(m)}
    ${(typeof lpFeedHTML === 'function' && lpFeedHTML(m)) || playsFeedHTML(m)}
    ${whatIfHTML(m)}
    ${gameWindowsHTML(m)}
    <div class="mini-grid">${pathToWinHTML(m)}${positionBarsHTML(m)}</div>
    ${renderMatchupDetail(m, { fullScreen: true })}`;
  if (strip) $('.wi-strip', el)?.scrollTo({ left: strip });
  if (focus) $(focus, el)?.focus({ preventScroll: true });
}

async function openMatchupFs(key) {
  track('action', 'game_flow');
  const m = findMatchup(key);
  if (!m) return;
  state.fsKey = key;
  let el = $('#matchup-fs');
  if (!el) {
    el = document.createElement('div');
    el.id = 'matchup-fs';
    el.className = 'mfs';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = `
      <div class="mfs-top">
        <button type="button" class="mfs-close" aria-label="Close full screen">✕</button>
        <span class="mfs-title"></span>
        <span class="mfs-legend"><i class="lg-field"></i>On field <i class="lg-rz"></i>RZ</span>
      </div>
      <div class="mfs-body"></div>`;
    el.querySelector('.mfs-close').onclick = () => closeMatchupFs();
    el.querySelector('.mfs-body').onclick = (e) => {
      if (e.target.closest('[data-plays-all]')) { state.playsAll = !state.playsAll; renderMatchupFs(); return; }
      const feed = e.target.closest('[data-lp-filter]');
      if (feed) { state.lpFilter = feed.dataset.lpFilter; state.playsAll = false; renderMatchupFs(); return; }
      const view = e.target.closest('[data-gf-view]');
      if (view) { writeStore(GF_VIEW_KEY, view.dataset.gfView); renderMatchupFs(); return; }
      const pick = e.target.closest('[data-wi]');
      if (pick) { wiSel = Number(pick.dataset.wi); renderMatchupFs(); return; }
      if (e.target.closest('[data-wi-reset]')) { wiPicks = {}; renderMatchupFs(); return; }
      handleLineupClick(e);
    };
    wireGameFlow(el.querySelector('.mfs-body'));
    wireWhatIf(el.querySelector('.mfs-body'));
    wireEasterEgg(el.querySelector('.mfs-title'));
    document.body.appendChild(el);
  }
  document.documentElement.classList.add('mfs-open');
  // A history entry so the phone's back gesture closes this instead of the app.
  if (!history.state?.mfs) history.pushState({ mfs: true }, '');
  requestWakeLock();
  wiPicks = {}; wiSel = null; wiDrag = false;
  state.fsBusy = !state.boxscores[m.week] || !nflLoaded(m.week);
  renderMatchupFs();
  el.querySelector('.mfs-close').focus();
  if (!state.boxscores[m.week] || !nflLoaded(m.week)) {
    await Promise.all([state.boxscores[m.week] ? null : loadBoxscores(m.week), nflLoaded(m.week) ? null : loadNflGames(m.week)]);
    state.fsBusy = false;
    renderMatchupFs();
  }
  if (typeof lpRefreshMatchups === 'function') lpRefreshMatchups();
}

function closeMatchupFs(fromHistory = false) {
  if (!state.fsKey && !$('#matchup-fs')) return;
  state.fsKey = null;
  $('#matchup-fs')?.remove();
  document.documentElement.classList.remove('mfs-open');
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  if (!fromHistory && history.state?.mfs) history.back();
}

// Live plays opens on top with its own entry: going back from it lands here.
window.addEventListener('popstate', () => { if (state.fsKey && !history.state?.mfs) closeMatchupFs(true); });

/* ----------------------- Easter egg -----------------------
 * A little football runner (minigame.js, loaded on first use). Tap the
 * full-screen title five times quickly, or take the offer that shows up
 * when ESPN can't be reached.
 * --------------------------------------------------------- */
let miniGameLoad = null;
function openMiniGame() {
  if (!miniGameLoad) {
    miniGameLoad = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `minigame.js?v=${BUILD_ID}`;
      s.onload = resolve;
      s.onerror = () => { miniGameLoad = null; reject(new Error('minigame.js failed to load')); };
      document.head.appendChild(s);
    });
  }
  miniGameLoad.then(() => window.wccMiniGame?.open()).catch(() => toast('Game failed to load', 'error'));
}
function wireEasterEgg(el) {
  let taps = [];
  el.addEventListener('click', () => {
    const now = Date.now();
    taps = taps.filter((t) => now - t < 2500).concat(now);
    if (taps.length >= 5) { taps = []; openMiniGame(); }
  });
}
const miniGameOffer = (msg = 'Scores are down.') => `
  <div class="mg-offer"><span>${escapeHtml(msg)}</span><button type="button" data-minigame>🏈 Play while you wait</button></div>`;
document.addEventListener('click', (e) => { if (e.target.closest('[data-minigame]')) openMiniGame(); });
window.addEventListener('offline', () => {
  if ($('#mg-offline')) return;
  const bar = document.createElement('div');
  bar.id = 'mg-offline';
  bar.innerHTML = `${miniGameOffer("You're offline.")}<button type="button" class="mg-x" aria-label="Dismiss">✕</button>`;
  bar.querySelector('.mg-x').onclick = () => bar.remove();
  document.body.appendChild(bar);
});
window.addEventListener('online', () => $('#mg-offline')?.remove());
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  // Close the top layer only: breakdown, then any modal, then full screen.
  if (state.ptsOpen) { closePointsBreakdown(); return; }
  if (typeof LP !== 'undefined' && LP.open) { lpClose(); return; }
  if (document.querySelector('.modal-overlay:not([hidden])')) return;
  if (state.fsKey) closeMatchupFs();
});

/* ----------------------- Points breakdown -----------------------
 * Tap a player's points in a lineup to see what they scored on. Stays
 * open across live poll ticks, so the numbers keep moving.
 * ------------------------------------------------------------------- */

function findBoxPlayer(week, playerId) {
  for (const list of Object.values(state.boxscores[week]?.byTeam || {})) {
    const p = list.find((x) => x.id === playerId);
    if (p) return p;
  }
  return null;
}

function openPointsBreakdown(week, playerId) {
  state.ptsOpen = { week, playerId };
  let el = $('#pts-sheet');
  if (!el) {
    el = document.createElement('div');
    el.id = 'pts-sheet';
    el.className = 'pts-sheet';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = `
      <div class="pts-card">
        <button type="button" class="pts-close" aria-label="Close">✕</button>
        <div class="pts-body"></div>
      </div>`;
    // Tap outside the card, or the ✕, to close.
    el.onclick = (e) => { if (e.target === el || e.target.closest('.pts-close')) closePointsBreakdown(); };
    document.body.appendChild(el);
  }
  renderPointsBreakdown();
  el.querySelector('.pts-close').focus();
}

function closePointsBreakdown() {
  state.ptsOpen = null;
  $('#pts-sheet')?.remove();
}

function renderPointsBreakdown() {
  const el = $('#pts-sheet');
  if (!el || !state.ptsOpen) return;
  const p = findBoxPlayer(state.ptsOpen.week, state.ptsOpen.playerId);
  if (!p) { closePointsBreakdown(); return; }
  const { week } = state.ptsOpen;
  const g = nflGameFor(p, week);
  const proj = livePlayerProj(p, week);
  const notStarted = nflLoaded(week) && (!g || g.state === 'pre');
  const fmtPts = (v) => (v < 0 ? '−' : '') + Number(Math.abs(v).toFixed(2)); // 6.64, 12, −2
  const rows = (p.breakdown || []).map((b) => `
      <div class="pts-row ${b.pts < 0 ? 'neg' : ''}">
        <span>${b.count != null ? `<b>${Math.round(b.count * 100) / 100}</b> ` : ''}${escapeHtml(b.id === 53 && b.count === 1 ? 'Reception' : STAT_LABELS[b.id] || `Stat #${b.id}`)}</span>
        <span class="pts-v">${b.pts > 0 ? '+' : ''}${fmtPts(b.pts)}</span>
      </div>`).join('');
  let list;
  if (notStarted && !p.pts) list = `<p class="pts-empty">Hasn't played yet${proj != null ? ` · projected ${proj.toFixed(1)}` : ''}.</p>`;
  else if (!rows) list = `<p class="pts-empty">${p.pts ? 'No stat detail from ESPN for this week.' : 'No points yet.'}</p>`;
  else list = `${rows}<div class="pts-row total"><span>Total</span><span class="pts-v">${fmtPts(p.pts || 0)}</span></div>`;
  $('.pts-body', el).innerHTML = `
    <div class="pts-head">
      <span class="box-photo">${playerPhotoHTML(p)}</span>
      <div class="pts-who">
        <div class="pts-name">${escapeHtml(p.name)}</div>
        <div class="pts-meta">${escapeHtml(p.pos)}${gameLine(g, week) ? ' · ' + escapeHtml(gameLine(g, week)) : ''}</div>
      </div>
      <div class="pts-total">${notStarted && !p.pts ? '–' : (p.pts || 0).toFixed(1)}${proj != null ? `<small>${proj.toFixed(1)} proj</small>` : ''}</div>
    </div>
    <div class="pts-list">${list}</div>
    <button type="button" class="pts-card-link">Open player card →</button>`;
  $('.pts-card-link', el).onclick = () => { closePointsBreakdown(); openPlayerProfile(p.id); };
}

/* ----------------------- Rosters ----------------------- */

// My team first, then the league in standings order.
function renderRosterPills() {
  const pills = $('#roster-team-pills');
  const mineFirst = [...state.teams].sort((a, b) => (b.id === state.myTeamId) - (a.id === state.myTeamId));
  pills.innerHTML = mineFirst.map((t) => `
    <button type="button" class="tm ${t.id === state.selectedRosterTeamId ? 'on' : ''}" data-team-id="${t.id}" aria-pressed="${t.id === state.selectedRosterTeamId}">
      ${teamLogoHTML(t, 40)}<span>${escapeHtml(t.name)}</span>
    </button>
  `).join('');
  pills.onclick = (e) => {
    const btn = e.target.closest('.tm');
    if (!btn) return;
    state.selectedRosterTeamId = parseInt(btn.dataset.teamId, 10);
    renderRosterPills();
    renderRoster();
  };
}

// ESPN's status codes as the small badge on a player's photo.
const INJURY_BADGES = { QUESTIONABLE: ['Q', 'q'], DAY_TO_DAY: ['DTD', 'q'], DOUBTFUL: ['D', 'd'], OUT: ['O', 'o'], SUSPENSION: ['SUS', 'o'], INJURY_RESERVE: ['IR', 'ir'] };
function injuryBadgeHTML(code) {
  const b = INJURY_BADGES[code];
  return b ? `<i class="inj inj-${b[1]}" title="${injuryLabel(code)}">${b[0]}</i>` : '';
}

function playerPhotoHTML(player) {
  if (!player.id) {
    return `<div class="player-photo-wrap"><div class="player-photo-fallback">${escapeHtml(player.pos)}</div><span class="pos-tag pos-${player.pos}">${player.pos}</span></div>`;
  }
  const src = `${CONFIG.ESPN_HEADSHOT}${player.id}.png`;
  // onerror swap to a fallback div
  return `
    <div class="player-photo-wrap">
      <img class="player-photo" src="${src}" alt="${escapeHtml(player.name)}" loading="lazy"
           onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';" />
      <div class="player-photo-fallback" style="display:none; position:absolute; top:0; left:0;">${escapeHtml(player.pos)}</div>
      <span class="pos-tag pos-${player.pos}">${player.pos}</span>
      ${injuryBadgeHTML(player.injuryStatus)}
    </div>
  `;
}

// Small round team logo. Custom ESPN uploads can point at dead hosts, so a
// failed or missing image falls back to the team abbreviation.
// Logo sources in priority order: a hand-added file, the nightly copy made by
// pipeline/cache-logos.js, then ESPN's own link (upgraded to https, since an
// http image is blocked on an https page).
function teamLogoSources(team) {
  if (!team) return [];
  const { custom, cached, version } = state.logoIndex;
  const list = [];
  if (custom[team.id]) list.push(`./data/logos/custom/${encodeURIComponent(custom[team.id])}`);
  const file = cached[team.id]?.file;
  if (file) list.push(`./data/logos/${encodeURIComponent(file)}?v=${encodeURIComponent(version)}`);
  if (team.logo) list.push(team.logo.replace(/^http:\/\//, 'https://'));
  return [...new Set(list)];
}

// onerror for logo <img>s: try the next source in data-next, then the fallback.
const LOGO_ONERROR = "var n=(this.dataset.next||'').split('|').filter(Boolean);if(n.length){this.src=n.shift();this.dataset.next=n.join('|');}else{this.outerHTML=this.dataset.fb;}";

function teamLogoHTML(team, size = 24) {
  const abbr = escapeHtml((team?.abbrev || team?.name || '?').slice(0, 4));
  const fallback = `<span class="team-logo team-logo-txt" style="--logo-size:${size}px">${abbr}</span>`;
  const [src, ...rest] = teamLogoSources(team);
  if (!src) return fallback;
  return `<img class="team-logo" style="--logo-size:${size}px" src="${escapeHtml(src)}" alt="" loading="lazy"
    data-next="${escapeHtml(rest.join('|'))}" onerror="${LOGO_ONERROR}" data-fb="${escapeHtml(fallback)}" />`;
}

// data-* attributes select.js reads to show a logo + subline in team dropdowns.
// data-icon is a '|' list of sources, tried in order.
function teamOptionAttrs(team, sub = team.owner) {
  return `data-icon="${escapeHtml(teamLogoSources(team).join('|'))}" data-abbr="${escapeHtml((team.abbrev || team.name).slice(0, 4))}" data-sub="${escapeHtml(sub || '')}"`;
}

// Icon + label as separate spans: the icon alone, or both in Simple.
function actionLabel(icon, label) {
  return `<span class="pa-ic">${icon}</span> <span class="pa-lbl">${label}</span>`;
}

// ESPN's status codes in plain words ("INJURY_RESERVE" ran rows off the screen).
const INJURY_LABELS = { INJURY_RESERVE: 'IR', QUESTIONABLE: 'Questionable', DOUBTFUL: 'Doubtful', OUT: 'Out', SUSPENSION: 'Suspended', DAY_TO_DAY: 'Day to day' };
const injuryLabel = (code) => INJURY_LABELS[code] || String(code).replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

/* One player line, shared by rosters, waivers and the trade block:
 *   slot | photo | name, opponent, season, extra line | projection over value | actions
 * slot: text for the first column. line: HTML for a fourth line. actions: HTML.
 * live: false for a player no longer in the league (nothing to open). */
function playerLineHTML(p, { slot = p.pos, tag = '', line = '', actions = '', live = true, cls = '' } = {}) {
  const g = live ? nflGameFor(p) : null;
  const proj = live ? weekProjection(p.stats, state.currentWeek) : null;
  const act = live ? actualPoints(p) : null;
  const ppg = live ? ppgFor(p) : null;
  const rank = live ? positionalRankFor(p.id) : null;
  const value = live && typeof tcValueChipHTML === 'function' ? tcValueChipHTML(p.id) : '';
  const opp = live && nflLoaded() ? `${oppHTML(p, g)} <span class="when">${escapeHtml(gameWhen(g))}</span>` : '';
  const season = [act != null ? `${act.toFixed(1)} pts` : '', ppg != null ? `${ppg.toFixed(1)} avg` : ''].filter(Boolean).join(' · ');
  return `
    <div class="prow ${cls}" ${live ? `data-player-id="${p.id}"` : ''}>
      <span class="prow-slot">${escapeHtml(slot)}${slot === p.pos ? '' : `<em>${escapeHtml(p.pos)}</em>`}</span>
      ${playerPhotoHTML(p)}
      <span class="prow-text">
        <b class="prow-name">${escapeHtml(p.name)}${tag}</b>
        ${opp ? `<small>${opp}</small>` : ''}
        ${rank || season ? `<small>${rank ? `<b>${escapeHtml(rank)}</b> ` : ''}${season}</small>` : ''}
        ${line ? `<small class="prow-line">${line}</small>` : ''}
      </span>
      <span class="prow-nums">${proj != null ? `<b class="prow-proj">${proj.toFixed(1)}</b>` : ''}${value}</span>
      ${actions ? `<span class="prow-acts">${actions}</span>` : ''}
    </div>`;
}

// context 'mine': block toggle. 'other': mark interest + trade for. 'waiver': claim info.
function renderPlayerRow(player, ownerTeam, context = 'none') {
  if (context === 'waiver') return playerLineHTML(player, { line: waiverLineHTML(player), cls: 'is-waiver' });
  const blockEntry = findBlockEntry(player.id);
  // Beta 1.9: strict prefix checks. An int_ row (private interest signal) must
  // NOT read as "on the block" — that was hiding the "☆ Block" button from owners
  // whenever another manager had already expressed interest.
  const onBlock = !!blockEntry?.entryId?.startsWith('tb_');
  let actions = '';
  if (context === 'mine') {
    const label = onBlock ? 'Take off the trade block' : 'Put on the trade block';
    actions = `<button type="button" class="player-action prow-star ${onBlock ? 'on' : ''}" data-action="toggle-block" data-player-id="${player.id}" title="${label}" aria-label="${label}" aria-pressed="${onBlock}">${actionLabel(onBlock ? '★' : '☆', onBlock ? 'On block' : 'Block')}</button>`;
  } else if (context === 'other' && ownerTeam) {
    // "Interested" is always available — even if player isn't formally on the block.
    // Clicking it creates an int_ shadow row if none exists, so owner can see the signal.
    const wants = !!blockEntry && (safeParse(blockEntry.interestedTeamIds) || []).map(String).includes(String(state.myTeamId));
    const label = wants ? 'Remove interest' : 'Mark interest';
    actions = `
      <button type="button" class="player-action prow-star ${wants ? 'on' : ''}" data-action="mark-interest" data-player-id="${player.id}" data-owner-id="${ownerTeam.id}" title="${label}" aria-label="${label}" aria-pressed="${wants}">${actionLabel(wants ? '★' : '☆', 'Interested')}</button>
      <button type="button" class="player-action prow-btn" data-action="trade-for" data-player-id="${player.id}" data-owner-id="${ownerTeam.id}" title="Trade for ${escapeHtml(player.name)}" aria-label="Trade for ${escapeHtml(player.name)}">${actionLabel('↔', 'Trade for')}</button>`;
  }
  return playerLineHTML(player, { slot: player.slot === 'BE' ? 'BN' : player.slot, tag: onBlock ? ' <i class="on-block">BLOCK</i>' : '', actions });
}

function renderGroupedRoster(team, context) {
  if (!team.roster.length) return empty('Empty roster');
  const order = (p) => { const i = POS_ORDER.indexOf(p.slot); return i < 0 ? 99 : i; };
  const group = (title, test) => {
    const list = team.roster.filter(test).sort((a, b) => order(a) - order(b));
    return list.length ? `
      <div class="prow-head"><span>${title}</span><i>Proj<span class="prow-val-h"> / <u>value</u></span></i></div>
      ${list.map((p) => renderPlayerRow(p, team, context)).join('')}` : '';
  };
  return `<div class="prows">
    ${group('Starters', (p) => p.slot !== 'BE' && p.slot !== 'IR')}
    ${group('Bench', (p) => p.slot === 'BE')}
    ${group('Injured reserve', (p) => p.slot === 'IR')}
  </div>`;
}

/* -------- Lineup check: starters who are out, on bye or projected for zero --------
 * Same rule as the lineup notification (PushEngine.lineupIssues). Lineups can only
 * be changed on ESPN, so every alert carries a link straight to that page. */
function myLineupIssues(now = Date.now()) {
  const team = teamById(state.myTeamId);
  if (!team || !nflLoaded()) return [];
  const starters = team.roster.filter((p) => p.slot !== 'BE' && p.slot !== 'IR')
    .map((p) => ({ ...p, projPre: weekProjection(p.stats, state.currentWeek) }));
  return PushEngine.lineupIssues(starters, state.nflGames).filter((i) => i.kickoff > now);
}

const espnLineupLink = (label, cls) =>
  `<a class="${cls}" href="${escapeHtml(LEAGUE.links.lineup(CONFIG.SEASON, state.myTeamId))}" data-track="fix_espn" data-espn-lineup target="_blank" rel="noopener">${label}</a>`;

function lineupCardHTML() {
  const issues = myLineupIssues();
  if (!issues.length) return '';
  const when = new Date(Math.min(...issues.map((i) => i.kickoff)));
  return `
    <div class="lineup-card" role="status">
      <div class="lineup-text">
        <b>Check your lineup</b>
        ${issues.map((i) => `<span>${escapeHtml(i.name)} is ${escapeHtml(i.why)}</span>`).join('')}
        <small>Locks ${when.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</small>
      </div>
      ${espnLineupLink('Fix on ESPN ↗', 'btn-primary lineup-fix')}
    </div>`;
}

// Back from ESPN: read the lineup again so a fixed problem disappears.
let _lineupVisit = false;
async function refreshMyLineup() {
  const box = await loadBoxscores(state.currentWeek, true);
  const team = teamById(state.myTeamId);
  if (!box?.live || !team) return;
  const fresh = new Map((box.byTeam[team.id] || []).map((p) => [p.id, p]));
  team.roster.forEach((p) => { const f = fresh.get(p.id); if (f) { p.slot = f.slot; if (f.injuryStatus) p.injuryStatus = f.injuryStatus; } });
  renderLineupCards();
}
function renderLineupCards() {
  if (state.selectedRosterTeamId === state.myTeamId && state.rosterMode !== 'waivers') renderRoster();
  renderTodos();
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-espn-lineup]')) _lineupVisit = true; });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !_lineupVisit) return;
  _lineupVisit = false;
  refreshMyLineup();
});

// The projected total Home shows for the team, or its starters' sum in a week off.
function teamWeekProjection(team) {
  const m = state.matchups.find((x) => x.home.teamId === team.id || x.away.teamId === team.id);
  const side = m && m[m.home.teamId === team.id ? 'home' : 'away'];
  if (side?.proj != null && m.winner === 'UNDECIDED') return side.proj;
  return team.roster.filter((p) => p.slot !== 'BE' && p.slot !== 'IR')
    .reduce((sum, p) => sum + (weekProjection(p.stats, state.currentWeek) || 0), 0);
}

function renderRoster() {
  const el = $('#roster-content');
  const team = teamById(state.selectedRosterTeamId);
  if (!team) { el.innerHTML = empty('Select a team'); return; }

  const isOwnTeam = team.id === state.myTeamId;
  const ctx = isOwnTeam ? 'mine' : 'other';
  const proj = teamWeekProjection(team);

  el.innerHTML = `
    <div class="team-banner">
      ${teamLogoHTML(team, 56)}
      <div class="tbn-name"><h2>${escapeHtml(team.name)}</h2><p>${escapeHtml(team.owner)}</p><p>${recordOf(team)}</p></div>
      ${isOwnTeam ? espnLineupLink('Set lineup<br>on ESPN ↗', 'tbn-lineup') : ''}
      ${proj ? `<div class="tbn-proj"><b>${proj.toFixed(1)}</b><small>proj</small></div>` : ''}
    </div>
    ${isOwnTeam ? lineupCardHTML() : ''}
    ${renderGroupedRoster(team, ctx)}
    ${typeof tcTeamValueFooterHTML === 'function' ? tcTeamValueFooterHTML(team.id) : ''}
    ${rosterPicksHTML(team.id)}
  `;
  wirePlayerActions(el);
  // Year cards swap the itemized pick list below them.
  $$('.draft-summary-card[data-year]', el).forEach((card) => {
    card.onclick = () => {
      $$('.draft-summary-card[data-year]', el).forEach((c) => c.classList.toggle('active', c === card));
      $('#roster-draft-detail').innerHTML = renderMyTeamDraftDetail(team.id, parseInt(card.dataset.year, 10));
    };
  });
}

// Draft picks for the team on screen: a count per year, tap a year for the list.
function rosterPicksHTML(teamId) {
  if (!state.draftPicks.length) return '';
  const stats = draftSummaryForMe(teamId);
  return `
    <div class="myteam-section roster-picks">
      <div class="myteam-section-header">
        <h3>Draft Picks</h3>
        <span class="count">${stats.total} picks · ${stats.gained}+ / ${stats.lost}-</span>
      </div>
      <div class="draft-summary">
        ${CONFIG.DRAFT_YEARS.map((y, i) => {
          const yr = stats.byYear[y];
          return `
            <button type="button" class="draft-summary-card${i === 0 ? ' active' : ''}" data-year="${y}">
              <div class="draft-summary-year">${y}</div>
              <div class="draft-summary-count">${yr.total}</div>
              <div class="draft-summary-label">
                ${yr.gained ? `<span style="color:#6f96ff">+${yr.gained}</span> ` : ''}${yr.lost ? `<span style="color:var(--red)">-${yr.lost}</span>` : ''}
                ${!yr.gained && !yr.lost ? 'All original' : ''}
              </div>
            </button>`;
        }).join('')}
      </div>
      <div id="roster-draft-detail" class="myteam-draft-detail">${renderMyTeamDraftDetail(teamId, CONFIG.DRAFT_YEARS[0])}</div>
    </div>`;
}

/* -------- Waivers (Rosters tab, Beta 1.26) --------
 * Every unrostered QB/RB/WR/TE, from three layers (later ones win):
 *   1. data/values.json: anyone with a dynasty value
 *   2. data/waivers.json: last night's copy of ESPN's free-agent list
 *   3. ESPN live: status, % rostered, season points and projection. ESPN can
 *      refuse this from a browser (it needs a filter header), so 1 and 2 cover it.
 * Anyone on a roster right now is skipped at render, so a stale file can't list them.
 */
const NFL_ABBR = {
  1: 'ATL', 2: 'BUF', 3: 'CHI', 4: 'CIN', 5: 'CLE', 6: 'DAL', 7: 'DEN', 8: 'DET', 9: 'GB', 10: 'TEN',
  11: 'IND', 12: 'KC', 13: 'LV', 14: 'LAR', 15: 'MIA', 16: 'MIN', 17: 'NE', 18: 'NO', 19: 'NYG', 20: 'NYJ',
  21: 'PHI', 22: 'ARI', 23: 'PIT', 24: 'LAC', 25: 'SF', 26: 'SEA', 27: 'TB', 28: 'WSH', 29: 'CAR', 30: 'JAX',
  33: 'BAL', 34: 'HOU',
};
const SKILL_POS = ['QB', 'RB', 'WR', 'TE'];
const WAIVER_TTL = 5 * 60 * 1000;
const WAIVER_PAGE = 40;
const WAIVER_SORTS = { value: 'Dynasty value', now: 'Win-now', last3: 'Last 3', ppg: 'PPG', own: '% rostered', age: 'Youngest' };
const ESPN_ADD_URL = LEAGUE.links.addPlayers;

function fetchLiveWaivers() {
  const filter = { players: {
    filterStatus: { value: ['FREEAGENT', 'WAIVERS'] },
    filterSlotIds: { value: [0, 2, 4, 6] },
    sortPercOwned: { sortPriority: 1, sortAsc: false },
    limit: 300,
    // Season totals: actual (00) and projected (10)
    filterStatsForTopScoringPeriodIds: { value: 1, additionalValue: [`00${CONFIG.SEASON}`, `10${CONFIG.SEASON}`] },
  } };
  const url = `${CONFIG.ESPN_BASE}/seasons/${CONFIG.SEASON}/segments/0/leagues/${CONFIG.LEAGUE_ID}?view=kona_player_info&scoringPeriodId=${state.currentWeek || 1}`;
  return fetchJSON(url, { headers: { 'X-Fantasy-Filter': JSON.stringify(filter) } }).then((raw) => raw.players || []);
}

async function loadWaivers(force = false) {
  const w = state.waivers;
  if (!force && w.loadedAt && Date.now() - w.loadedAt < WAIVER_TTL) return;
  const [live, snap] = await Promise.all([
    fetchLiveWaivers().catch((err) => { console.warn('Live waivers unavailable:', err); return null; }),
    fetchJSON('./data/waivers.json').catch(() => null),
    typeof tcLoad === 'function' ? tcLoad() : null,
  ]);
  const fa = new Map();
  // Merge one layer's fields onto a player, skipping blanks so a thin layer
  // can't wipe what an earlier one knew.
  const put = (id, fields) => {
    id = Number(id);
    const cur = fa.get(id) || { id, slot: 'FA', nflTeam: '', injuryStatus: 'ACTIVE', stats: [], waiver: { st: 'FA', wd: null, own: null, chg: null } };
    const next = { ...cur, waiver: { ...cur.waiver } };
    Object.entries(fields).forEach(([k, v]) => {
      if (k === 'waiver') Object.entries(v).forEach(([wk, wv]) => { if (wv != null) next.waiver[wk] = wv; });
      else if (v != null && v !== '') next[k] = v;
    });
    next.slot = next.nflTeam || 'FA';
    fa.set(id, next);
  };

  const vals = (typeof TC !== 'undefined' && TC.values?.players) || {};
  Object.entries(vals).forEach(([id, v]) => {
    if (SKILL_POS.includes(v.p)) put(id, { name: v.n, pos: v.p, nflTeam: v.t });
  });
  if (snap?.season === CONFIG.SEASON) {
    Object.entries(snap.players || {}).forEach(([id, r]) => put(id, {
      name: r.n, pos: r.p, proTeamId: r.tm, nflTeam: NFL_ABBR[r.tm], injuryStatus: r.inj || 'ACTIVE',
      waiver: { st: r.st, wd: r.wd, own: r.own, chg: r.chg },
    }));
  }
  (live || []).forEach((e) => {
    const p = e.player;
    const pos = POSITION_MAP[p?.defaultPositionId];
    if (!p || !SKILL_POS.includes(pos)) return;
    put(p.id, {
      name: p.fullName, pos, proTeamId: p.proTeamId, nflTeam: NFL_ABBR[p.proTeamId],
      injuryStatus: p.injuryStatus || 'ACTIVE', stats: p.stats,
      waiver: { st: e.status === 'WAIVERS' ? 'WA' : 'FA', wd: e.waiverProcessDate, own: p.ownership?.percentOwned, chg: p.ownership?.percentChange },
    });
  });

  state.freeAgents = fa;
  w.loadedAt = Date.now();
  w.live = !!(live && live.length);
  w.asOf = w.live ? null : snap?.generatedAt || null;
}

// Sort keys and the "hot" flag for one free agent. Missing numbers sort last.
function waiverStats(p) {
  const v = typeof tcPlayer === 'function' ? tcPlayer(p.id) : null;
  const played = weeklyActualLog(p).filter((w) => w.points > 0);
  const avg = (arr) => (arr.length ? arr.reduce((s, w) => s + w.points, 0) / arr.length : null);
  const recent = played.filter((w) => w.week >= (state.currentWeek || 1) - 3 && w.week < (state.currentWeek || 1));
  const ppg = avg(played);
  const last3 = recent.length >= 2 ? avg(recent) : null;
  const hot = (last3 != null && last3 >= 10 && (ppg == null || last3 >= ppg * 1.3)) || (p.waiver.chg != null && p.waiver.chg >= 5);
  return { value: v?.dv ?? null, now: v?.wn ?? null, age: v?.a ?? null, ppg, last3, own: p.waiver.own, hot };
}

// "Clears Wed · 5.2% rost ▲1.4 · L3 9.8 · 🔥"
function waiverLineHTML(p) {
  const s = waiverStats(p);
  const day = p.waiver.wd ? new Date(p.waiver.wd).toLocaleDateString(undefined, { weekday: 'short' }) : '';
  const { chg } = p.waiver;
  const moved = chg != null && Math.abs(chg) >= 0.5 ? ` <span class="${chg > 0 ? 'tv-up' : 'tv-down'}">${chg > 0 ? '▲' : '▼'}${Math.abs(chg).toFixed(1)}</span>` : '';
  return [
    p.waiver.st === 'WA' ? `<b>${day ? 'Clears ' + escapeHtml(day) : 'On waivers'}</b>` : '<b class="fa">Free agent</b>',
    s.own != null ? `${s.own.toFixed(1)}% rost${moved}` : '',
    s.last3 != null ? `<span title="Average of the last 3 weeks">L3 ${s.last3.toFixed(1)}</span>` : '',
    s.hot ? '<span title="Trending">🔥</span>' : '',
  ].filter(Boolean).join(' · ');
}

function waiverSortValue(s, key) {
  if (key === 'age') return s.age == null ? -Infinity : -s.age; // youngest first
  return s[key] == null ? -Infinity : s[key];
}

function renderWaiverFilters() {
  const host = $('#waiver-filters');
  if (!host) return;
  const w = state.waivers;
  const chip = (key, label, on) => `<button type="button" class="tv-filter ${on ? 'on' : ''}" data-wf="${key}" aria-pressed="${on}">${label}</button>`;
  host.innerHTML = `
    <div class="tv-filter-row"><span class="lbl">Position</span>${['ALL', ...SKILL_POS].map((p) => chip(`pos:${p}`, p, w.pos === p)).join('')}</div>
    <div class="tv-filter-row"><span class="lbl">Sort</span>${Object.entries(WAIVER_SORTS).map(([k, label]) => chip(`sort:${k}`, label, w.sort === k)).join('')}</div>`;
  host.onclick = (e) => {
    const btn = e.target.closest('[data-wf]');
    if (!btn) return;
    const [kind, val] = btn.dataset.wf.split(':');
    w[kind] = val;
    w.shown = WAIVER_PAGE;
    renderWaivers();
  };
}

function renderWaivers() {
  const list = $('#waiver-list');
  if (!list) return;
  const w = state.waivers;
  renderWaiverFilters();

  const note = $('#waiver-note');
  if (note) {
    const src = w.live ? 'Live from ESPN'
      : w.asOf ? `As of ${new Date(w.asOf).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}`
      : 'From dynasty values';
    note.innerHTML = `<span>${escapeHtml(src)}. Tap a player for the full card.</span> <a href="${ESPN_ADD_URL}" data-track="claim_espn" target="_blank" rel="noopener">Claim on ESPN ↗</a>`;
  }

  const rostered = new Set(state.teams.flatMap((t) => t.roster.map((p) => p.id)));
  const q = w.q.trim().toLowerCase();
  const rows = [...state.freeAgents.values()]
    .filter((p) => !rostered.has(p.id) && p.name)
    .filter((p) => w.pos === 'ALL' || p.pos === w.pos)
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.nflTeam.toLowerCase() === q)
    .map((p) => ({ p, s: waiverStats(p) }))
    .sort((a, b) => waiverSortValue(b.s, w.sort) - waiverSortValue(a.s, w.sort) || (b.s.value ?? 0) - (a.s.value ?? 0));

  if (!rows.length) {
    list.innerHTML = empty(state.freeAgents.size ? 'No free agents match.' : 'Waiver data unavailable right now.');
    return;
  }
  const shown = rows.slice(0, w.shown);
  list.innerHTML = shown.map(({ p }) => renderPlayerRow(p, null, 'waiver')).join('')
    + (rows.length > shown.length ? `<button class="btn-ghost wv-more" id="waiver-more" type="button">Show more (${rows.length - shown.length})</button>` : '');
  const more = $('#waiver-more');
  if (more) more.onclick = () => { w.shown += WAIVER_PAGE; renderWaivers(); };
}

function showWaivers() {
  if (!state.freeAgents.size) $('#waiver-list').innerHTML = skeletonRows(8);
  loadWaivers().then(renderWaivers);
}

// Rosters or Waivers inside #view-rosters. setView('rosters') fills the waiver list.
function setRosterMode(mode) {
  state.rosterMode = mode;
  $('#roster-teams-pane').hidden = mode !== 'teams';
  $('#waivers-pane').hidden = mode !== 'waivers';
}

function wireWaiverSearch() {
  const input = $('#waiver-search');
  if (input) input.oninput = () => { state.waivers.q = input.value; state.waivers.shown = WAIVER_PAGE; renderWaivers(); };
}

/* -------- Player Search (Rosters + Trade Desk, Beta 1.7) -------- */

// Cross-league player search. Optionally exclude one team (used by Trade Desk).
function searchPlayers(query, excludeTeamId = null) {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  const results = [];
  state.teams.forEach((t) => {
    if (excludeTeamId != null && t.id === excludeTeamId) return;
    // Match on team name / owner name too so "search manager" works from the same box
    const teamHit = t.name.toLowerCase().includes(q) || (t.owner && t.owner.toLowerCase().includes(q));
    t.roster.forEach((p) => {
      if (p.name.toLowerCase().includes(q) || teamHit) results.push({ player: p, team: t });
    });
  });
  return results.slice(0, 50); // cap the DOM cost on very short queries like "a"
}

function renderPlayerSearchResults(results, containerId, onClickResult) {
  const container = $(`#${containerId}`);
  if (!container) return;
  if (!results.length) {
    container.innerHTML = `<div class="search-empty">No players match your search.</div>`;
    return;
  }
  container.innerHTML = results.map((r, i) => `
    <div class="search-result" data-idx="${i}">
      ${playerPhotoHTML(r.player)}
      <div>
        <div class="search-name">${escapeHtml(r.player.name)}</div>
        <div class="search-meta">${escapeHtml(r.player.pos)} · ${escapeHtml(r.player.slot || '')}</div>
      </div>
      <span class="owner-pill">${escapeHtml(r.team.name)}</span>
    </div>
  `).join('');
  container.querySelectorAll('.search-result').forEach((row) => {
    row.onclick = () => onClickResult(results[parseInt(row.dataset.idx, 10)]);
  });
}

function wireRosterSearch() {
  const input = $('#roster-player-search');
  if (!input || input.dataset.wired) return;
  input.dataset.wired = '1';
  input.oninput = () => {
    const q = input.value;
    const pills = $('#roster-team-pills');
    const content = $('#roster-content');
    if (!q.trim()) {
      // Empty search → restore standard team roster view
      if (pills) pills.hidden = false;
      if (content) content.hidden = false;
      const existing = $('#roster-search-results');
      if (existing) existing.remove();
      return;
    }
    if (pills) pills.hidden = true;
    if (content) content.hidden = true;
    let results = $('#roster-search-results');
    if (!results) {
      results = document.createElement('div');
      results.id = 'roster-search-results';
      results.className = 'search-results';
      content.parentNode.insertBefore(results, content.nextSibling);
    }
    renderPlayerSearchResults(searchPlayers(q), 'roster-search-results', (r) => {
      openPlayerProfile(r.player.id);
    });
  };
}

function wireTradeSearch() {
  const input = $('#trade-player-search');
  if (!input || input.dataset.wired) return;
  input.dataset.wired = '1';
  input.oninput = () => {
    const q = input.value;
    let results = $('#trade-search-results');
    if (!q.trim()) {
      if (results) results.remove();
      return;
    }
    if (!results) {
      results = document.createElement('div');
      results.id = 'trade-search-results';
      results.className = 'search-results';
      input.parentNode.insertBefore(results, input.nextSibling);
    }
    renderPlayerSearchResults(
      searchPlayers(q, state.myTeamId),
      'trade-search-results',
      (r) => {
        const bSel = $('#team-b-select');
        if (bSel) {
          bSel.value = String(r.team.id);
          renderTradeAssets('b');
          // Wait a tick so the checkbox exists after renderTradeAssets rebuilds the list
          setTimeout(() => {
            const cb = $(`#team-b-players input[value="${r.player.id}"]`);
            if (cb) cb.checked = true;
          }, 20);
        }
        input.value = '';
        input.dispatchEvent(new Event('input'));
      }
    );
  };
}

function wirePlayerActions(root) {
  root.querySelectorAll('.player-action').forEach((btn) => {
    btn.onclick = (e) => handlePlayerAction(btn);
  });
}

async function handlePlayerAction(btn) {
  const action = btn.dataset.action;
  if (!state.myTeamId) { toast('Pick your team first', 'error'); return; }
  if (state.tradeBlockMissing && action !== 'trade-for') {
    toast('Add a "trade_block" sheet to enable this', 'error');
    return;
  }
  btn.disabled = true;
  try {
    if (action === 'toggle-block') {
      const playerId = parseInt(btn.dataset.playerId, 10);
      const me = myTeam();
      const player = me.roster.find((p) => p.id === playerId);
      const existing = findBlockEntry(playerId);
      // Beta 1.9: three cases —
      //   1. tb_ row exists  → unblock (delete row)
      //   2. int_ row exists → upgrade: delete the int_ shadow, re-create as tb_,
      //      preserving any interest signals so we don't lose who was watching
      //   3. no row          → fresh tb_ create
      if (existing) {
        if (existing.entryId.startsWith('tb_')) {
          await removeFromTradeBlock(existing.entryId);
          toast('Removed from block', 'success');
        } else {
          const currentInterest = existing.interestedTeamIds || '[]';
          await removeFromTradeBlock(existing.entryId);
          await addToTradeBlock(player, me, true, currentInterest);
          toast('On the trade block', 'success');
        }
      } else {
        await addToTradeBlock(player, me, true, '[]');
        toast('On the trade block', 'success');
      }
      await loadTradeBlock();
      // Re-render whatever view we're on
      if ($('#view-rosters').classList.contains('active')) renderRoster();
      if ($('#view-myteam').classList.contains('active')) renderMyTeam();
      if ($('#view-trades').classList.contains('active')) renderTradeBlockSection();
    } else if (action === 'toggle-interest' || action === 'mark-interest') {
      // GUARDRAIL: Toggling interest only ever updates the interestedTeamIds array.
      // It NEVER deletes a row from the sheet — that's reserved for the owner clicking Unblock.
      const meId = state.myTeamId;

      // Find or create the entry
      let entry, entryId;
      if (action === 'toggle-interest') {
        entryId = btn.dataset.entryId;
        entry = state.tradeBlock.find((e) => e.entryId === entryId);
        if (!entry) return;
      } else {
        const playerId = parseInt(btn.dataset.playerId, 10);
        const ownerId = parseInt(btn.dataset.ownerId, 10);
        entry = findBlockEntry(playerId);
        if (!entry) {
          // Create a new row so the owner has a record of the interest signal
          const owner = teamById(ownerId);
          const player = owner?.roster.find((p) => p.id === playerId);
          if (!player || !owner) return;
          // Beta 1.7: interest-only shadow row — NOT publicly on the block. Owner sees
          // the interested teamIds in their My Team alerts; nobody else sees this row.
          await addToTradeBlock(player, owner, false, '[]');
          await loadTradeBlock();
          entry = findBlockEntry(playerId);
          if (!entry) return;
        }
        entryId = entry.entryId;
      }

      // Toggle my teamId in the array — slice only, never row delete.
      const ids = (safeParse(entry.interestedTeamIds) || []).map((x) => parseInt(x, 10));
      const idx = ids.indexOf(meId);
      const next = idx >= 0 ? [...ids.slice(0, idx), ...ids.slice(idx + 1)] : [...ids, meId];
      await updateTradeBlockInterest(entryId, next);
      toast(next.includes(meId) ? 'Marked interested' : 'Removed interest', 'success');
      await loadTradeBlock();
      if ($('#view-rosters').classList.contains('active')) renderRoster();
      if ($('#view-trades').classList.contains('active')) renderTradeBlockSection();
      if ($('#view-myteam').classList.contains('active')) renderMyTeam();
    } else if (action === 'trade-for') {
      const playerId = parseInt(btn.dataset.playerId, 10);
      const ownerId = parseInt(btn.dataset.ownerId, 10);
      state.tradePrefill = { teamA: state.myTeamId, teamB: ownerId, playerIds: [playerId] };
      setView('trades');
    }
  } catch (err) {
    console.error(err);
    toast('Action failed', 'error');
  } finally {
    btn.disabled = false;
  }
}

/* ----------------------- Trade Desk ----------------------- */

// Beta 1.5 — Trade Desk Security Patch.
// Side A is HARD-LOCKED to the user's identity: only their own team is in the
// dropdown at all (not just visually disabled), so no manager can ever propose
// a trade AS another owner. Side B lists every other team (self excluded).
function populateTradeTeamSelects() {
  const aSel = $('#team-a-select'), bSel = $('#team-b-select');
  if (!aSel || !bSel) return;

  const my = state.myTeamId ? teamById(state.myTeamId) : null;

  if (my) {
    aSel.innerHTML = `<option value="${my.id}" ${teamOptionAttrs(my)}>${escapeHtml(my.name)}</option>`;
    aSel.disabled = true;
    aSel.title = 'Locked to your team. Change it in Settings.';
    // Side B: every OTHER team (self is not tradeable with self)
    bSel.innerHTML = '<option value="">Select trade partner...</option>' +
      state.teams
        .filter((t) => t.id !== my.id)
        .map((t) => `<option value="${t.id}" ${teamOptionAttrs(t)}>${escapeHtml(t.name)}</option>`)
        .join('');
    bSel.disabled = false;
    // Preload the user's roster on side A
    renderTradeAssets('a');
  } else {
    aSel.innerHTML = '<option value="">Choose your team in Settings first</option>';
    aSel.disabled = true;
    aSel.title = 'Pick your team in Settings before proposing trades.';
    bSel.innerHTML = '<option value="">Select trade partner...</option>' +
      state.teams.map((t) => `<option value="${t.id}" ${teamOptionAttrs(t)}>${escapeHtml(t.name)}</option>`).join('');
    bSel.disabled = false;
  }

  bSel.onchange = () => renderTradeAssets('b');
  $('#submit-trade').onclick = submitTrade;
  $('#reset-trade').onclick = resetTradeBuilder;
}

function applyTradePrefill() {
  if (!state.tradePrefill) return;
  tradeTab('build');
  const { teamA, teamB, playerIds, aPlayerIds, aPicks, bPlayerIds, bPicks } = state.tradePrefill;
  const aSel = $('#team-a-select'), bSel = $('#team-b-select');
  // Side A is normally locked to state.myTeamId — temporarily allow the prefill to set it
  const wasDisabled = aSel.disabled;
  aSel.disabled = false;
  aSel.value = String(teamA);
  bSel.value = String(teamB);
  aSel.disabled = wasDisabled;
  renderTradeAssets('a');
  renderTradeAssets('b');
  // Legacy: single 'playerIds' array targets side B (from "Trade For" flow)
  (playerIds || []).forEach((pid) => {
    const cb = $(`#team-b-players input[value="${pid}"]`);
    if (cb) cb.checked = true;
  });
  // Beta 1.7 counteroffer: fill both sides' players + picks from the flipped original
  (aPlayerIds || []).forEach((pid) => {
    const cb = $(`#team-a-players input[value="${pid}"]`);
    if (cb) cb.checked = true;
  });
  (bPlayerIds || []).forEach((pid) => {
    const cb = $(`#team-b-players input[value="${pid}"]`);
    if (cb) cb.checked = true;
  });
  // Pick chips are rendered by renderTradeAssets; tick the ones in the prefill.
  (aPicks || []).forEach((p) => checkPickChip('a', p));
  (bPicks || []).forEach((p) => checkPickChip('b', p));
  state.tradePrefill = null;
  // Let the meter and send bar catch up with the ticked boxes.
  $('.trade-builder')?.dispatchEvent(new Event('change', { bubbles: true }));
}

/* ----------------------- Trades sub-tabs -----------------------
 * Offers (pending, interest, trade block) · Find (finder + shop) ·
 * Build (proposal + meter) · Feed (league trades). One job per pane, so
 * nobody scrolls past the builder to reach the finder. Simple layout hides
 * the tabs and runs its own flow (simple.js).
 */
const TRADE_TABS = ['offers', 'find', 'build', 'feed'];
const TRADE_TAB_KEY = 'tradeTab';

function tradeTab(name) {
  if (!TRADE_TABS.includes(name)) name = 'offers';
  state.tradeTab = name;
  if (document.body.dataset.theme === 'trades') track('screen', `trades-${name}`);
  try { localStorage.setItem(TRADE_TAB_KEY, name); } catch (err) { /* storage blocked */ }
  $$('#view-trades .trade-pane').forEach((pane) => { pane.hidden = pane.dataset.pane !== name; });
  renderNav();
}

// Called on every visit to Trades. A prefilled deal opens Build, an offer
// waiting on me opens Offers, otherwise the tab I used last.
function enterTradeTabs() {
  let saved = null;
  try { saved = localStorage.getItem(TRADE_TAB_KEY); } catch (err) { /* storage blocked */ }
  tradeTab(state.tradePrefill ? 'build' : tradesForMe().incoming.length ? 'offers' : saved || 'offers');
}

// Offers waiting on me: a count on Offers, a dot on the Trades tab, a line on Home.
function updateOfferCount() {
  const n = tradesForMe().incoming.length;
  setNavDot('offers', n || false);
  renderTodos();
}

/* ----------------------- Trade Block UI ----------------------- */

// Beta 1.35: the block is a one-line bar (#trade-block-card is a <details>).
// Summary = count + a few headshots; expanding shows slim one-line rows.
// Stats and values live in the player profile (tap a row).
function tradeBlockEntries() {
  // Beta 1.3 secondary guard: re-sanitize before rendering in case any ghost rows
  // slipped through. Beta 1.8: only 'tb_' rows are public; 'int_' rows stay hidden.
  return sanitizeTradeBlockRows(liveTradeBlock())
    .filter((e) => e.entryId && e.entryId.startsWith('tb_'));
}

function tradeBlockRowHTML(entry) {
  const interested = safeParse(entry.interestedTeamIds) || [];
  // Look up owner by ID first (reliable), fall back to name (handles legacy/typo'd rows)
  const ownerTeam = teamById(parseInt(entry.ownerTeamId, 10))
    || teamByName(entry.ownerTeamName || entry.ownterTeamName);
  const isOwner = String(state.myTeamId) === String(entry.ownerTeamId);
  const youInterested = interested.map(String).includes(String(state.myTeamId));
  const ownerLabel = ownerTeam?.name || entry.ownerTeamName || entry.ownterTeamName || '—';

  // Prefer the live roster player (injury, photo); fall back to the sheet row if dropped.
  const pid = parseInt(entry.playerId, 10);
  const live = findPlayerAnywhere(pid);
  const player = live || { id: pid, name: entry.playerName || 'Unknown', pos: entry.playerPos || '—' };
  const line = isOwner
    ? `You · ${interested.length ? `<b>${interested.length} interested</b>: ${interested.map((id) => escapeHtml(teamName(parseInt(id, 10)))).join(', ')}` : '0 interested'}`
    : live ? escapeHtml(ownerLabel) : 'No longer rostered';

  let actions = '';
  if (isOwner) {
    actions = `<button type="button" class="player-action prow-btn" data-action="toggle-block" data-player-id="${escapeHtml(entry.playerId)}" title="Take off the block">Remove</button>`;
  } else if (ownerTeam && live) {
    actions = `
      <button type="button" class="player-action prow-star ${youInterested ? 'on' : ''}" data-action="toggle-interest" data-entry-id="${escapeHtml(entry.entryId)}"
        title="${youInterested ? 'You marked interest' : 'Mark interest'}" aria-label="${youInterested ? 'Remove interest' : 'Mark interest'}" aria-pressed="${youInterested}">${youInterested ? '★' : '☆'}</button>
      <button type="button" class="player-action prow-btn" data-action="trade-for" data-player-id="${escapeHtml(entry.playerId)}" data-owner-id="${ownerTeam.id}" title="Make an offer">Offer</button>`;
  }
  return playerLineHTML(player, { line, actions, live: !!live });
}

function renderTradeBlockSection() {
  const interest = $('#trade-interest');
  if (interest) {
    interest.innerHTML = myTeam() ? renderMyInterestAlerts(myTeam()) : '';
    interest.classList.toggle('card', !!interest.innerHTML);
  }
  const el = $('#trade-block-list');
  const summary = $('#trade-block-summary');
  if (!el) return;
  const setSummary = (count, extra = '', faces = '') => {
    if (!summary) return;
    summary.innerHTML = `
      <span class="tb-title">Trade Block</span>
      <span class="tb-count">${count}</span>
      ${extra}
      <span class="tb-faces">${faces}</span>
      <span class="tb-chev" aria-hidden="true">▸</span>`;
  };
  if (state.tradeBlockMissing) {
    setSummary('—');
    el.innerHTML = `
      <div class="empty" style="text-align:left;font-size:12px;line-height:1.5;">
        <b style="color:var(--yellow);">Trade Block sheet not found.</b><br>
        To enable: open your Google Sheet and add a new tab named <code>trade_block</code> with these column headers in row 1:<br>
        <code style="display:block;margin-top:6px;color:var(--green);">entryId | playerId | playerName | playerPos | ownerTeamId | ownerTeamName | interestedTeamIds | createdAt</code>
      </div>
    `;
    return;
  }
  const entries = tradeBlockEntries();
  // Mine first, then everyone else's.
  const mine = entries.filter((e) => String(e.ownerTeamId) === String(state.myTeamId));
  const others = entries.filter((e) => String(e.ownerTeamId) !== String(state.myTeamId));
  const interestOnMine = mine.reduce((n, e) => n + (safeParse(e.interestedTeamIds) || []).length, 0);
  const shown = others.concat(mine).slice(0, 4);
  const faces = shown.map((e) => {
    const pid = parseInt(e.playerId, 10);
    const p = findPlayerAnywhere(pid) || { id: pid, name: e.playerName, pos: e.playerPos };
    return `<span class="tb-face">${playerPhotoHTML(p)}</span>`;
  }).join('') + (entries.length > 4 ? `<span class="tb-more">+${entries.length - 4}</span>` : '');
  setSummary(entries.length,
    interestOnMine ? `<span class="tb-hot-pill">${interestOnMine} interested in yours</span>` : '',
    faces);

  if (!entries.length) {
    el.innerHTML = empty('No players on the block. Put yours up from your roster.');
    return;
  }
  el.innerHTML = mine.concat(others).map(tradeBlockRowHTML).join('');
  wirePlayerActions(el);
}

function renderTradeAssets(side) {
  const teamId = parseInt($(`#team-${side}-select`).value, 10);
  const team = teamById(teamId);
  const list = $(`#team-${side}-players`);
  const picksEl = $(`#team-${side}-picks`);
  if (!team) { list.innerHTML = ''; if (picksEl) picksEl.innerHTML = ''; return; }
  list.innerHTML = team.roster
    .filter((p) => p.slot !== 'IR')
    .map((p) => `
      <label class="asset-item">
        <input type="checkbox" value="${p.id}" data-name="${escapeHtml(p.name)}" data-pos="${p.pos}" />
        ${playerPhotoHTML(p)}
        <span class="asset-name">${escapeHtml(p.name)}</span>
        <span class="meta">${p.pos}</span>
      </label>
    `).join('');
  if (picksEl) picksEl.innerHTML = pickChipsHTML(teamId);
}

// Phantom Pick Protection: only allow selecting picks the proposing team CURRENTLY owns.
// Tier 1: match the row's 'Owner ID' against teamId. Tier 2: robust text fallback.
function ownedPicksFor(teamId) {
  const team = teamById(teamId);
  if (!team) return [];
  return state.draftPicks
    .filter((p) => pickCurrentlyOwnedBy(p, team))
    .map((p) => ({ year: parseInt(p.Year, 10), round: parseInt(p.Round, 10), origOwner: p['Original Owner'] }));
}

// Beta 1.35: every pick the team owns is a tap-to-select chip (replaces the
// "+ Add Pick" year/round dropdown rows). Each chip carries the sheet's exact
// 'Original Owner' string so the trade payload keeps the true pick identity.
function pickLabel(p, teamId) {
  const orig = teamByName(p.origOwner);
  const fromOther = orig ? orig.id !== teamId : !sameTeamName(p.origOwner, teamName(teamId));
  return {
    main: `${p.year} Rd ${p.round}`,
    via: fromOther ? (orig ? (typeof tcManager === 'function' ? tcManager(orig.id) : orig.name.trim()) : p.origOwner) : '',
  };
}

function pickChipsHTML(teamId) {
  const owned = ownedPicksFor(teamId)
    .sort((x, y) => x.year - y.year || x.round - y.round);
  if (!owned.length) return '<div class="pick-chips-empty">No picks</div>';
  return owned.map((p) => {
    const l = pickLabel(p, teamId);
    return `
      <label class="pick-chip">
        <input type="checkbox" data-year="${p.year}" data-round="${p.round}" data-orig-owner="${escapeHtml(p.origOwner)}" />
        <span>${l.main}${l.via ? ` <small>via ${escapeHtml(l.via)}</small>` : ''}</span>
      </label>`;
  }).join('');
}

// Tick the chip for a pick (prefills, balance suggestions). Prefer an exact
// original-owner match; older prefills only carry year + round.
function checkPickChip(side, pick) {
  const boxes = $$(`#team-${side}-picks .pick-chip input`)
    .filter((c) => c.dataset.year === String(pick.year) && c.dataset.round === String(pick.round) && !c.checked);
  const box = boxes.find((c) => pick.origOwner && c.dataset.origOwner === pick.origOwner) || boxes[0];
  if (box) box.checked = true;
  return !!box;
}

function collectSideAssets(side) {
  const teamId = parseInt($(`#team-${side}-select`).value, 10);
  const players = $$(`#team-${side}-players input:checked`).map((c) => ({
    id: parseInt(c.value, 10),
    name: c.dataset.name,
    pos: c.dataset.pos,
  }));
  const picks = $$(`#team-${side}-picks .pick-chip input:checked`).map((c) => ({
    year: parseInt(c.dataset.year, 10),
    round: parseInt(c.dataset.round, 10),
    origOwner: c.dataset.origOwner || '',
  }));
  return { teamId, players, picks };
}

// Clear the proposal builder. Side A stays locked to my team (roster reloaded);
// partner, checked players and pick rows are cleared.
function resetTradeBuilder() {
  if (!state.myTeamId) $('#team-a-select').value = '';
  $('#team-b-select').value = '';
  $('#team-a-players').innerHTML = '';
  $('#team-b-players').innerHTML = '';
  $('#team-a-picks').innerHTML = '';
  $('#team-b-picks').innerHTML = '';
  if (state.myTeamId) renderTradeAssets('a');
}

async function submitTrade() {
  const btn = $('#submit-trade');
  btn.disabled = true;
  try {
    const ok = await sendTradeProposal(collectSideAssets('a'), collectSideAssets('b'));
    if (ok) resetTradeBuilder();
  } finally {
    btn.disabled = false;
  }
}

/**
 * Validate, save and announce a trade offer. Shared by the classic builder and
 * the Simple-mode wizard (simple.js). a = my side (what I send), b = partner.
 * Each side: { teamId, players: [{id,name,pos}], picks: [{year,round,origOwner}] }.
 * Resolves true when the offer was saved.
 */
async function sendTradeProposal(a, b) {
  if (!a.teamId || !b.teamId) { toast('Pick both teams', 'error'); return false; }
  if (a.teamId === b.teamId) { toast('Teams must differ', 'error'); return false; }
  if (!a.players.length && !a.picks.length) { toast('Your side is empty', 'error'); return false; }
  if (!b.players.length && !b.picks.length) { toast('Partner side is empty', 'error'); return false; }

  // Match Stein sheet schema exactly. Includes the 'assestsOffered' typo from the sheet.
  // Beta 1.3: explicit teamAId/teamBId columns give downstream tools stable ID handles,
  // and each pick preserves its sheet-verified origOwner for exact PUT targeting.
  const trade = {
    tradeId: 't_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    teamProposing: teamName(a.teamId),
    teamReceiving: teamName(b.teamId),
    teamAId: a.teamId,
    teamBId: b.teamId,
    assestsOffered: JSON.stringify({ teamId: a.teamId, players: a.players, picks: a.picks }),
    assetsRequested: JSON.stringify({ teamId: b.teamId, players: b.players, picks: b.picks }),
    status: 'Pending',
    // Trade calculator snapshot (only when the sheet has a 'valuation' column)
    ...(typeof tcValuationField === 'function' ? tcValuationField(a, b) : {}),
  };

  try {
    await postTrade(trade);
    track('action', 'offer_sent');
    toast('Trade submitted', 'success');
    // Beta 1.4: fire the native share sheet automatically (falls back to sms:).
    // Runs right after the success toast so the user is still inside the tap gesture chain.
    const text = `🏈 TRADE OFFER: ${trade.teamProposing} just sent a proposal to ${trade.teamReceiving}! Open the app to review: https://itsshorizon.github.io/woodson-dynasty-companion/`;
    try {
      if (navigator.share && (typeof navigator.canShare !== 'function' || navigator.canShare({ text }))) {
        await navigator.share({ title: 'Trade Offer', text });
      } else {
        window.open('sms:?&body=' + encodeURIComponent(text));
      }
    } catch (err) { /* user dismissed share sheet — no-op */ }
    await loadPendingTrades();
    renderPendingTrades();
    tradeTab('offers'); // show the offer that was just sent
    return true;
  } catch (err) {
    console.error(err);
    toast('Submit failed', 'error');
    return false;
  }
}

// Post-submit modal: banner + one-tap "Text partner" button (Web Share on mobile, sms: fallback).
function showTradePartnerAlert(trade) {
  const partnerName = trade.teamReceiving || 'your trade partner';
  const modal = $('#trade-partner-alert');
  if (!modal) return;
  const url = window.location.href.split('#')[0];
  const smsBody = `🏈 Trade offer sent to ${partnerName} in the Woodson Clan Championship. Check the Dynasty HQ app: ${url}`;
  $('#trade-partner-alert-body').innerHTML = `
    <p class="alert-lead">Trade Proposal Sent!</p>
    <p class="alert-sub">📱 Text <b>${escapeHtml(partnerName)}</b> to notify them.</p>
    <button class="btn-primary" id="trade-partner-text-btn">📱 Text ${escapeHtml(partnerName)}</button>
    <button class="btn-ghost" id="trade-partner-dismiss">Close</button>
  `;
  modal.hidden = false;
  const close = () => { modal.hidden = true; };
  modal.onclick = (e) => { if (e.target === modal) close(); };
  $('#trade-partner-dismiss').onclick = close;
  $('#trade-partner-text-btn').onclick = async () => {
    const shareData = { title: 'Trade Proposal Sent', text: smsBody, url };
    if (navigator.share && (typeof navigator.canShare !== 'function' || navigator.canShare(shareData))) {
      try { await navigator.share(shareData); close(); return; }
      catch (err) { if (err.name === 'AbortError') return; /* fall through */ }
    }
    // Fallback: open the OS SMS composer with the body pre-filled
    window.location.href = `sms:?&body=${encodeURIComponent(smsBody)}`;
    close();
  };
}

function safeParse(v) {
  if (!v) return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return null; }
}

function renderAssetItems(side) {
  const players = Array.isArray(side?.players) ? side.players : [];
  const picks = Array.isArray(side?.picks) ? side.picks : [];
  const items = [
    ...players.map((p) => `<div class="trade-asset">${escapeHtml(p.name || '?')} <span style="color:var(--text-mute)">· ${escapeHtml(p.pos || '')}</span></div>`),
    ...picks.map((p) => `<div class="trade-asset">${escapeHtml(p.year)} Round ${escapeHtml(p.round)}</div>`),
  ];
  return items.length ? items.join('') : '<div class="trade-asset" style="color:var(--text-mute)">No assets</div>';
}

function renderPendingTrades() {
  if (typeof smRenderTrades === 'function') smRenderTrades();
  const el = $('#pending-trades-list');
  // Beta 1.7 privacy audit: check both stable teamAId/teamBId AND legacy names
  // so no trade ever leaks to a non-participant, even if one field is missing.
  const myId = state.myTeamId;
  const myName = myTeamName();
  if (!myId) { el.innerHTML = empty('Pick your team in Settings (the gear, top right) to see your trades'); return; }
  const mine = state.pendingTrades.filter((t) => {
    const isProposer = (t.teamAId && Number(t.teamAId) === myId) || (t.teamProposing && t.teamProposing === myName);
    const isReceiver = (t.teamBId && Number(t.teamBId) === myId) || (t.teamReceiving && t.teamReceiving === myName);
    return isProposer || isReceiver;
  });
  if (!mine.length) { el.innerHTML = empty('No offers right now. Find a deal or build one from the tabs above.'); return; }

  el.innerHTML = mine.map((t) => {
    const offered = safeParse(t.assestsOffered) || {};
    const requested = safeParse(t.assetsRequested) || {};
    const proposing = t.teamProposing || teamName(offered.teamId) || 'Unknown';
    const receiving = t.teamReceiving || teamName(requested.teamId) || 'Unknown';
    const role = myRoleInTrade(t);

    return `
      <div class="trade-card" data-trade-id="${escapeHtml(t.tradeId || '')}">
        <div class="trade-header">
          <span>${role === 'proposer' ? 'Your Offer' : 'Trade Proposal'}</span>
          <span class="trade-status">${escapeHtml(t.status)}</span>
        </div>
        <div class="trade-teams">
          <div class="trade-team">
            <h5>${escapeHtml(proposing)} sends</h5>
            ${renderAssetItems(offered)}
          </div>
          <div class="trade-team">
            <h5>${escapeHtml(receiving)} sends</h5>
            ${renderAssetItems(requested)}
          </div>
        </div>
        ${typeof tcGradeHTML === 'function' ? tcGradeHTML(t) : ''}
        ${renderConsistencySummary(t)}
        ${renderConsistencySummaryAggregate(t)}
        <div class="trade-actions">
          ${tradeActionButtonsHTML(role)}
        </div>
      </div>
    `;
  }).join('');

  el.onclick = (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const card = btn.closest('.trade-card');
    const trade = state.pendingTrades.find((x) => x.tradeId === card?.dataset.tradeId);
    if (trade) handleTradeAction(trade, btn.dataset.action, btn);
  };
}

/**
 * Accept / decline / cancel / counter a pending trade. Shared by the Pending
 * Trades card and Simple mode's offer cards (simple.js).
 */
async function handleTradeAction(trade, action, btn) {
  if (!trade?.tradeId) return;
  if (btn) btn.disabled = true;
  try {
    if (action === 'counter') {
      await handleCounteroffer(trade);
      return;
    }
    const statusMap = { accept: 'Accepted', reject: 'Rejected', cancel: 'Cancelled' };
    const toastMap = { accept: 'Trade Accepted', reject: 'Trade declined', cancel: 'Trade offer cancelled' };
    const newStatus = statusMap[action];
    if (!newStatus) return;
    if (action === 'accept' && !(await checkTradePicks(trade))) { if (btn) btn.disabled = false; return; }
    if (action === 'accept' && btn) {
      const r = btn.getBoundingClientRect();
      triggerParticleBurst(r.left + r.width / 2, r.top + r.height / 2,
        paletteForTrade(teamByName(trade.teamProposing)?.id || 1, teamByName(trade.teamReceiving)?.id || 2));
    }
    await updateTradeStatus(trade.tradeId, newStatus);
    track('action', `offer_${action}`);
    toast(toastMap[action], 'success');
    if (action === 'accept') { showAcceptedBanner(trade); await applyTradeToDraftPicks(trade); }
    await loadPendingTrades();
    renderPendingTrades();
  } catch (err) {
    console.error(err);
    toast('Update failed', 'error');
    if (btn) btn.disabled = false;
  }
}

// Build a plain-text emoji-friendly trade summary for SMS/clipboard sharing.
function buildShareableTradeText(trade) {
  const offered = safeParse(trade.assestsOffered) || {};
  const requested = safeParse(trade.assetsRequested) || {};
  const proposing = trade.teamProposing || 'Team A';
  const receiving = trade.teamReceiving || 'Team B';
  const fmtSide = (s) => {
    const items = [
      ...(s.players || []).map((p) => `${p.name} (${p.pos || '—'})`),
      ...(s.picks || []).map((p) => `${p.year} R${p.round}`),
    ];
    return items.length ? items.join(', ') : 'nothing';
  };
  return [
    '🏈 TRADE ACCEPTED — Woodson Clan Championship',
    '',
    `🟢 ${proposing} sends: ${fmtSide(offered)}`,
    `🔵 ${receiving} sends: ${fmtSide(requested)}`,
    '',
    '— Sent from the Dynasty HQ app',
  ].join('\n');
}

async function shareTradeAlert(trade) {
  const text = buildShareableTradeText(trade);
  const data = { title: 'Trade Accepted', text };
  // Mobile native share sheet (includes SMS)
  if (navigator.share && (typeof navigator.canShare !== 'function' || navigator.canShare(data))) {
    try { await navigator.share(data); toast('Shared!', 'success'); return; }
    catch (err) { if (err.name === 'AbortError') return; console.warn('Share failed:', err); }
  }
  // Desktop fallback: clipboard
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied — paste in your text chat', 'success');
  } catch (err) {
    console.error('Clipboard failed:', err);
    toast('Could not share or copy', 'error');
  }
}

function showAcceptedBanner(trade) {
  const banner = $('#trade-banner');
  const offered = safeParse(trade.assestsOffered) || {};
  const requested = safeParse(trade.assetsRequested) || {};
  const proposing = trade.teamProposing || 'Team A';
  const receiving = trade.teamReceiving || 'Team B';

  const lines = [];
  (offered.players || []).forEach((p) => lines.push(`Move <b>${escapeHtml(p.name)}</b> from ${escapeHtml(proposing)} → ${escapeHtml(receiving)}`));
  (requested.players || []).forEach((p) => lines.push(`Move <b>${escapeHtml(p.name)}</b> from ${escapeHtml(receiving)} → ${escapeHtml(proposing)}`));
  (offered.picks || []).forEach((p) => lines.push(`Reassign ${escapeHtml(proposing)}'s <b>${p.year} R${p.round}</b> pick → ${escapeHtml(receiving)}`));
  (requested.picks || []).forEach((p) => lines.push(`Reassign ${escapeHtml(receiving)}'s <b>${p.year} R${p.round}</b> pick → ${escapeHtml(proposing)}`));

  banner.innerHTML = `
    <button class="dismiss" aria-label="Dismiss">×</button>
    <h3>Trade Accepted</h3>
    <p style="margin:0 0 8px;font-size:12px;color:var(--text-dim);">Make these moves manually on ESPN:</p>
    <ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>
    <button class="btn-share" id="share-trade-btn">📱 Share Alert to Family Text</button>
  `;
  banner.hidden = false;
  banner.querySelector('.dismiss').onclick = () => { banner.hidden = true; };
  $('#share-trade-btn').onclick = () => shareTradeAlert(trade);
}

/* ----------------------- Schedule Luck Chart (Chart.js scatter) ----------------------- *
 * X = Points For, Y = Points Against (inverted so "lower = easier schedule" feels visual).
 * Median lines split into 4 quadrants: Contenders / Lucky Wins / Unlucky / Rebuilders.
 */

let _luckChart = null;

function _median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// Translucent quadrant fills + dashed median lines + corner labels.
// Y is reversed: low PA = bottom half on screen (visually "good").
//   bottom-right (high PF, low PA) = TRUE CONTENDERS  → green
//   bottom-left  (low PF, low PA)  = LUCKY WINS       → yellow
//   top-right    (high PF, high PA)= UNLUCKY          → blue
//   top-left     (low PF, high PA) = REBUILDERS       → red
const quadrantLinePlugin = {
  id: 'quadrantLines',
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea, scales } = chart;
    const medX = chart.$medX, medY = chart.$medY;
    if (medX == null || medY == null) return;
    const xMid = scales.x.getPixelForValue(medX);
    const yMid = scales.y.getPixelForValue(medY);
    const { left, right, top, bottom } = chartArea;
    ctx.save();
    // Quadrant fills (translucent)
    ctx.fillStyle = 'rgba(255, 77, 109, 0.10)';   // top-left REBUILDERS
    ctx.fillRect(left, top, xMid - left, yMid - top);
    ctx.fillStyle = 'rgba(76, 201, 240, 0.10)';   // top-right UNLUCKY
    ctx.fillRect(xMid, top, right - xMid, yMid - top);
    ctx.fillStyle = 'rgba(241, 196, 15, 0.10)';   // bottom-left LUCKY WINS
    ctx.fillRect(left, yMid, xMid - left, bottom - yMid);
    ctx.fillStyle = 'rgba(168, 255, 61, 0.12)';   // bottom-right CONTENDERS
    ctx.fillRect(xMid, yMid, right - xMid, bottom - yMid);
    // Median lines
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(xMid, top); ctx.lineTo(xMid, bottom);
    ctx.moveTo(left, yMid); ctx.lineTo(right, yMid);
    ctx.stroke();
    // Labels
    ctx.setLineDash([]);
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.fillStyle = 'rgba(255, 77, 109, 0.75)';   ctx.fillText('REBUILDERS', left + 8, top + 16);
    ctx.fillStyle = 'rgba(76, 201, 240, 0.75)';   ctx.fillText('UNLUCKY', right - 70, top + 16);
    ctx.fillStyle = 'rgba(241, 196, 15, 0.85)';   ctx.fillText('LUCKY WINS', left + 8, bottom - 8);
    ctx.fillStyle = 'rgba(168, 255, 61, 0.95)';   ctx.fillText('CONTENDERS', right - 86, bottom - 8);
    ctx.restore();
  },
};

// Draw thick-ring data dots with the team initials inside.
/* ----------------------- Luck: wins vs expected wins -----------------------
 * Expected wins for a week = share of the league you outscored that week
 * (beat 9 of 11 teams = 0.82). Luck = actual wins - expected wins.
 * Callers cap throughWeek at the regular season (regularSeasonWeeks), since
 * consolation brackets keep every team playing into the playoffs. Weeks where
 * not every team has a final score (in progress, byes) are skipped.
 * --------------------------------------------------------------------------- */

// Regular-season length = games on any team's ESPN record (raw or parsed team).
function regularSeasonWeeks(teams) {
  return Math.max(0, ...(teams || []).map((t) => {
    const r = t.record?.overall || t;
    return (r.wins || 0) + (r.losses || 0) + (r.ties || 0);
  }));
}

function computeSeasonLuck(schedule, throughWeek = Infinity) {
  const byWeek = new Map(); // week -> Map(teamId -> { pts, opp })
  (schedule || []).forEach((m) => {
    const wk = m.matchupPeriodId;
    if (!wk || wk > throughWeek || !m.home || !m.away || m.winner === 'UNDECIDED') return;
    const hp = m.home.totalPoints || 0, ap = m.away.totalPoints || 0;
    if (!hp || !ap) return;
    if (!byWeek.has(wk)) byWeek.set(wk, new Map());
    const week = byWeek.get(wk);
    if (!week.has(m.home.teamId)) week.set(m.home.teamId, { pts: hp, opp: ap });
    if (!week.has(m.away.teamId)) week.set(m.away.teamId, { pts: ap, opp: hp });
  });
  const fullWeek = Math.max(0, ...[...byWeek.values()].map((w) => w.size));
  const out = {};
  byWeek.forEach((week) => {
    if (week.size < fullWeek || week.size < 2) return;
    const rows = [...week];
    rows.forEach(([id, r]) => {
      let beat = 0;
      rows.forEach(([oid, o]) => { if (oid !== id) beat += r.pts > o.pts ? 1 : r.pts === o.pts ? 0.5 : 0; });
      const slot = (out[id] = out[id] || { wins: 0, expWins: 0, games: 0 });
      slot.expWins += beat / (rows.length - 1);
      slot.wins += r.pts > r.opp ? 1 : r.pts === r.opp ? 0.5 : 0;
      slot.games += 1;
    });
  });
  Object.values(out).forEach((v) => { v.luck = v.wins - v.expWins; });
  return out;
}

// Career luck per manager: each season's luck, mapped team -> member and summed.
function computeCareerLuck() {
  const out = {};
  Object.values(state.history).forEach((season) => {
    const luck = computeSeasonLuck(season.schedule, regularSeasonWeeks(season.teams));
    Object.entries(luck).forEach(([teamId, v]) => {
      const memberId = season.teamToMemberId?.[teamId];
      if (!memberId) return;
      const slot = (out[memberId] = out[memberId] || { wins: 0, expWins: 0, games: 0 });
      slot.wins += v.wins; slot.expWins += v.expWins; slot.games += v.games;
    });
  });
  Object.values(out).forEach((v) => { v.luck = v.wins - v.expWins; });
  return out;
}

// Shared tooltip line for the luck scatters.
function luckTooltip(p, pfLabel = 'PF', paLabel = 'PA') {
  const base = `${p.label}: ${pfLabel} ${p.x.toFixed(1)} / ${paLabel} ${p.y.toFixed(1)}`;
  if (!p.luck) return base;
  const { wins, expWins, luck } = p.luck;
  const verdict = Math.abs(luck) < 0.05 ? 'right on expected'
    : `${luck > 0 ? 'lucky' : 'unlucky'} by ${Math.abs(luck).toFixed(1)}`;
  return [base, `${fmtWins(wins)} W, expected ${expWins.toFixed(1)} · ${verdict}`];
}
const fmtWins = (w) => (Number.isInteger(w) ? String(w) : w.toFixed(1));

/* Team rings for the luck scatters.
 * Crowded teams get spread apart for legibility: each ring is nudged off its
 * neighbors (badge included), and when it moves, a small dot plus a thin
 * leader line mark the team's true position. Hover and tap target the ring
 * where it's drawn, not the hidden data point underneath.
 */
const RING_R = 16;

function layoutRings(chart) {
  const meta = chart.getDatasetMeta(0);
  const data = chart.data.datasets[0].data;
  const { left, right, top, bottom } = chart.chartArea;
  const r = RING_R, pad = 3;
  const nodes = meta.data.map((pt, i) => {
    const hasBadge = Math.abs(data[i]?.luck?.luck ?? 0) >= 0.5;
    // Footprint: ring plus the luck badge hanging below it.
    return { i, tx: pt.x, ty: pt.y, x: pt.x, y: pt.y, below: hasBadge ? r + 15 : r + pad };
  });
  // A ring may move, but its center never leaves its true quadrant, or the
  // chart would tell a different story than the data.
  const xMid = chart.$medX != null ? chart.scales.x.getPixelForValue(chart.$medX) : null;
  const yMid = chart.$medY != null ? chart.scales.y.getPixelForValue(chart.$medY) : null;
  const keep = 6;
  const clamp = (n) => {
    n.x = Math.min(right - r - 2, Math.max(left + r + 2, n.x));
    n.y = Math.min(bottom - n.below, Math.max(top + r + 2, n.y));
    if (xMid != null) n.x = n.tx >= xMid ? Math.max(n.x, xMid + keep) : Math.min(n.x, xMid - keep);
    if (yMid != null) n.y = n.ty >= yMid ? Math.max(n.y, yMid + keep) : Math.min(n.y, yMid - keep);
  };
  // Quadrant corner labels (drawn by quadrantLinePlugin) are fixed obstacles.
  chart.ctx.save();
  chart.ctx.font = 'bold 11px Inter, sans-serif';
  const w = (t) => chart.ctx.measureText(t).width;
  const labels = [
    { x1: left + 4, x2: left + 12 + w('REBUILDERS'), y1: top, y2: top + 23 },
    { x1: right - 74, x2: right - 66 + w('UNLUCKY'), y1: top, y2: top + 23 },
    { x1: left + 4, x2: left + 12 + w('LUCKY WINS'), y1: bottom - 23, y2: bottom },
    { x1: right - 90, x2: right - 82 + w('CONTENDERS'), y1: bottom - 23, y2: bottom },
  ];
  chart.ctx.restore();
  const avoidLabels = (n) => {
    labels.forEach((L) => {
      const ox = Math.min(n.x + r + pad, L.x2) - Math.max(n.x - r - pad, L.x1);
      const oy = Math.min(n.y + n.below, L.y2) - Math.max(n.y - r - pad, L.y1);
      if (ox <= 0 || oy <= 0) return;
      const atTop = L.y1 === top;
      // Move whichever way is shorter: off the label vertically or sideways.
      const dy = atTop ? L.y2 - (n.y - r - pad) : -((n.y + n.below) - L.y1);
      const dx = n.x < (L.x1 + L.x2) / 2 ? -((n.x + r + pad) - L.x1) : L.x2 - (n.x - r - pad);
      if (Math.abs(dy) <= Math.abs(dx)) n.y += dy; else n.x += dx;
    });
  };
  for (let it = 0; it < 150; it++) {
    // Gentle pull home first, so the last step of each pass is separation.
    nodes.forEach((n) => { n.x += (n.tx - n.x) * 0.02; n.y += (n.ty - n.y) * 0.02; });
    let moved = false;
    for (let a = 0; a < nodes.length; a++) {
      for (let b = a + 1; b < nodes.length; b++) {
        const A = nodes[a], B = nodes[b];
        const ox = 2 * (r + pad) - Math.abs(A.x - B.x);
        const oy = Math.min(A.y + A.below, B.y + B.below) - Math.max(A.y - r - pad, B.y - r - pad);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        // Push apart along whichever axis needs less movement.
        if (ox < oy) {
          const d = (A.x <= B.x ? -1 : 1) * ox / 2;
          A.x += d; B.x -= d;
        } else {
          const d = (A.y <= B.y ? -1 : 1) * oy / 2;
          A.y += d; B.y -= d;
        }
      }
    }
    nodes.forEach((n) => { avoidLabels(n); clamp(n); });
    if (!moved) break;
  }
  return nodes;
}

if (typeof Chart !== 'undefined' && Chart.Tooltip?.positioners) {
  // Anchor tooltips above the drawn ring rather than the true data point.
  Chart.Tooltip.positioners.ringAnchor = function (items) {
    const n = this.chart.$ringNodes?.find((node) => node.i === items[0]?.index);
    return n ? { x: n.x, y: n.y - RING_R } : false;
  };
}

const teamRingPlugin = {
  id: 'teamRings',
  afterDatasetsDraw(chart) {
    const meta = chart.getDatasetMeta(0);
    if (!meta || !meta.data) return;
    const ctx = chart.ctx;
    const r = RING_R;
    const nodes = layoutRings(chart);
    chart.$ringNodes = nodes;
    const data = chart.data.datasets[0].data;
    ctx.save();

    // 1) True-position markers + leader lines for rings that moved.
    nodes.forEach((n) => {
      const dx = n.x - n.tx, dy = n.y - n.ty;
      const dist = Math.hypot(dx, dy);
      if (dist < r * 0.6) return;
      ctx.strokeStyle = 'rgba(76, 201, 240, 0.55)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(n.tx, n.ty);
      ctx.lineTo(n.x - (dx / dist) * r, n.y - (dy / dist) * r);
      ctx.stroke();
      ctx.fillStyle = '#4cc9f0';
      ctx.beginPath();
      ctx.arc(n.tx, n.ty, 3, 0, Math.PI * 2);
      ctx.fill();
    });

    // 2) Rings, initials, luck badges.
    nodes.forEach((n) => {
      const raw = data[n.i];
      const initials = (raw.abbrev || raw.label || '?').slice(0, 3).toUpperCase();
      const { x, y } = n;
      const hovered = chart.$ringHover === n.i;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(10, 20, 16, 0.92)';
      ctx.fill();
      ctx.lineWidth = hovered ? 4.5 : 3.5;
      ctx.strokeStyle = hovered ? '#ffffff' : '#4cc9f0';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(initials, x, y + 0.5);
      // Luck badge: wins above/below expected, skipped when close to zero.
      const luck = raw.luck?.luck;
      if (luck != null && Math.abs(luck) >= 0.5) {
        const txt = `${luck > 0 ? '+' : '−'}${Math.abs(luck).toFixed(1)}`;
        ctx.font = 'bold 9px Inter, sans-serif';
        const w = ctx.measureText(txt).width + 8;
        const by = y + r + 7;
        ctx.fillStyle = luck > 0 ? 'rgba(241, 196, 15, 0.95)' : 'rgba(76, 201, 240, 0.95)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x - w / 2, by - 6, w, 12, 6); else ctx.rect(x - w / 2, by - 6, w, 12);
        ctx.fill();
        ctx.fillStyle = '#0a1410';
        ctx.fillText(txt, x, by + 0.5);
      }
    });
    ctx.restore();
  },
  // Hit-test the drawn rings (the dataset's own points have no hit area).
  afterEvent(chart, args) {
    const e = args.event;
    const nodes = chart.$ringNodes;
    if (!nodes || !chart.tooltip) return;
    let hit = -1;
    if (e.type !== 'mouseout') {
      let best = RING_R + 6;
      nodes.forEach((n) => {
        const d = Math.hypot(e.x - n.x, e.y - n.y);
        if (d <= best) { best = d; hit = n.i; }
      });
    }
    if (hit === (chart.$ringHover ?? -1) && e.type === 'mousemove') return;
    chart.$ringHover = hit;
    chart.tooltip.setActiveElements(hit >= 0 ? [{ datasetIndex: 0, index: hit }] : [], { x: e.x, y: e.y });
    args.changed = true;
  },
};

function renderScheduleLuckChart() {
  const canvas = $('#luck-chart');
  if (!canvas || typeof Chart === 'undefined' || !state.teams.length) return;
  const luck = computeSeasonLuck(state.schedule, regularSeasonWeeks(state.teams));
  const points = state.teams.map((t) => ({
    x: t.pf,
    y: t.pa,
    label: t.name,
    abbrev: t.abbrev || t.name.slice(0, 6),
    luck: luck[t.id] || null,
  }));
  const medX = _median(points.map((p) => p.x));
  const medY = _median(points.map((p) => p.y));

  // Live refresh: update the existing chart in place instead of rebuilding it,
  // which used to blank the chart and replay its animation every 30s.
  if (_luckChart && _luckChart.canvas === canvas) {
    _luckChart.data.datasets[0].data = points;
    _luckChart.$medX = medX;
    _luckChart.$medY = medY;
    _luckChart.update('none');
    return;
  }
  if (_luckChart) { _luckChart.destroy(); _luckChart = null; }

  _luckChart = new Chart(canvas.getContext('2d'), {
    type: 'scatter',
    data: {
      datasets: [{
        label: 'Teams',
        data: points,
        // Rings are drawn (and hit-tested) by teamRingPlugin; no native points.
        pointRadius: 0,
        pointHoverRadius: 0,
        pointHitRadius: 0,
        backgroundColor: 'rgba(0,0,0,0)',
        borderColor: 'rgba(0,0,0,0)',
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          position: 'ringAnchor',
          callbacks: {
            label: (ctx) => luckTooltip(ctx.raw),
          },
        },
      },
      scales: {
        x: { grace: '6%', title: { display: true, text: 'Points For →', color: '#9bb8a9' }, ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        y: { grace: '6%', title: { display: true, text: 'Points Against ↑', color: '#9bb8a9' }, ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
      },
    },
    plugins: [quadrantLinePlugin, teamRingPlugin],
  });
  _luckChart.$medX = medX;
  _luckChart.$medY = medY;
  _luckChart.update();
}

/* ----------------------- VAULT ----------------------- *
 *  - Visual Draft Board (current 2027-29, 12x4 grid)
 *  - Rivalry Desk (historical H2H)
 *  - Manager Resumes (career stats)
 *  - Draft Time Machine (historical drafts)
 * ----------------------------------------------------- */

/* -------- Extremes Record Book (top of Vault) -------- */

function _completedGames() {
  // Yields {seasonId, week, home:{id,pts,name}, away:{id,pts,name}} for every played game across history
  const out = [];
  Object.values(state.history).forEach((season) => {
    const teamName = {};
    (season.teams || []).forEach((t) => {
      teamName[t.id] = ((t.location ? t.location + ' ' : '') + (t.nickname || '')).trim() || t.name || `Team ${t.id}`;
    });
    (season.schedule || []).forEach((m) => {
      const h = m.home, a = m.away;
      if (!h || !a) return;
      const hp = h.totalPoints || 0, ap = a.totalPoints || 0;
      if (hp === 0 && ap === 0) return;
      out.push({
        seasonId: season.seasonId, week: m.matchupPeriodId,
        home: { id: h.teamId, pts: hp, name: teamName[h.teamId] || `Team ${h.teamId}` },
        away: { id: a.teamId, pts: ap, name: teamName[a.teamId] || `Team ${a.teamId}` },
        season,
      });
    });
  });
  return out;
}

function computeExtremes() {
  const games = _completedGames();
  if (!games.length) return null;

  // Highest / lowest single-game scores
  let high = null, low = null, blowout = null;
  games.forEach((g) => {
    [g.home, g.away].forEach((side) => {
      if (!high || side.pts > high.pts) high = { ...side, season: g.seasonId, week: g.week };
      if (!low  || side.pts < low.pts)  low  = { ...side, season: g.seasonId, week: g.week };
    });
    const margin = Math.abs(g.home.pts - g.away.pts);
    const winner = g.home.pts > g.away.pts ? g.home : g.away;
    const loser  = g.home.pts > g.away.pts ? g.away : g.home;
    if (!blowout || margin > blowout.margin) {
      blowout = { margin, winner, loser, season: g.seasonId, week: g.week };
    }
  });

  // Longest multi-year win streak per manager (keyed by member id), then league max.
  // Walk every manager's games chronologically; track current and best streak.
  const allManagers = getAllManagers();
  let longest = { streak: 0 };
  allManagers.forEach((m) => {
    const mGames = [];
    Object.values(state.history).forEach((season) => {
      const t = teamInSeasonByMember(season, m.id);
      if (!t) return;
      (season.schedule || []).slice()
        .sort((a, b) => (a.matchupPeriodId || 0) - (b.matchupPeriodId || 0))
        .forEach((g) => {
          const isHome = g.home?.teamId === t.id;
          const isAway = g.away?.teamId === t.id;
          if (!isHome && !isAway) return;
          const mp = isHome ? (g.home?.totalPoints || 0) : (g.away?.totalPoints || 0);
          const op = isHome ? (g.away?.totalPoints || 0) : (g.home?.totalPoints || 0);
          if (mp === 0 && op === 0) return;
          mGames.push({ season: season.seasonId, week: g.matchupPeriodId, win: mp > op, tie: mp === op });
        });
    });
    let cur = 0;
    mGames.forEach((g) => {
      cur = g.win ? cur + 1 : 0;
      if (cur > longest.streak) longest = { streak: cur, name: memberLabel(m), endedSeason: g.season, endedWeek: g.week };
    });
  });

  return { high, low, blowout, longest };
}

function renderExtremesRecordBook() {
  const grid = $('#extremes-grid');
  if (!grid) return;
  const ex = computeExtremes();
  if (!ex) { grid.innerHTML = empty('No historical games to analyze.'); return; }

  grid.innerHTML = `
    <div class="extreme-cell">
      <div class="label">Highest Score</div>
      <div class="val">${ex.high.pts.toFixed(1)}</div>
      <div class="sub">${escapeHtml(ex.high.name)}<br>${ex.high.season} W${ex.high.week}</div>
    </div>
    <div class="extreme-cell">
      <div class="label">Lowest Score</div>
      <div class="val">${ex.low.pts.toFixed(1)}</div>
      <div class="sub">${escapeHtml(ex.low.name)}<br>${ex.low.season} W${ex.low.week}</div>
    </div>
    <div class="extreme-cell">
      <div class="label">Biggest Blowout</div>
      <div class="val">${ex.blowout.margin.toFixed(1)}</div>
      <div class="sub">${escapeHtml(ex.blowout.winner.name)} over ${escapeHtml(ex.blowout.loser.name)}<br>${ex.blowout.season} W${ex.blowout.week}</div>
    </div>
    <div class="extreme-cell">
      <div class="label">Longest Win Streak</div>
      <div class="val">${ex.longest.streak || 0}</div>
      <div class="sub">${ex.longest.name ? escapeHtml(ex.longest.name) : '—'}${ex.longest.endedSeason ? `<br>thru ${ex.longest.endedSeason} W${ex.longest.endedWeek}` : ''}</div>
    </div>
  `;
}

/* -------- All-Play Standings (toggleable) -------- *
 * "If you played EVERY other team every week, what would your record be?"
 * For each completed week, each team scores wins = (# other teams in that week with lower PF).
 * Aggregates across all historical seasons.
 */
function computeAllPlayStandings() {
  const perManager = new Map(); // memberId -> {wins, losses, totalPts, weeks}
  const allManagers = getAllManagers();
  allManagers.forEach((m) => perManager.set(m.id, { name: memberLabel(m), wins: 0, losses: 0, totalPts: 0, weeks: 0 }));

  Object.values(state.history).forEach((season) => {
    // Group games by week within this season
    const weeklyScores = {};  // week -> [{memberId, pts}]
    (season.schedule || []).forEach((m) => {
      [m.home, m.away].forEach((side) => {
        if (!side) return;
        const memberId = season.teamToMemberId[side.teamId];
        if (!memberId) return;
        const pts = side.totalPoints || 0;
        if (pts === 0) return;
        (weeklyScores[m.matchupPeriodId] = weeklyScores[m.matchupPeriodId] || []).push({ memberId, pts });
      });
    });
    Object.values(weeklyScores).forEach((weekArr) => {
      // Dedupe per-week per-member (in case a team appears in multiple matchups somehow)
      const seen = new Map();
      weekArr.forEach((row) => { if (!seen.has(row.memberId)) seen.set(row.memberId, row.pts); });
      const rows = Array.from(seen, ([memberId, pts]) => ({ memberId, pts }));
      rows.forEach((row) => {
        const slot = perManager.get(row.memberId);
        if (!slot) return;
        const beatCount = rows.filter((r) => r.memberId !== row.memberId && row.pts > r.pts).length;
        const lossCount = rows.length - 1 - beatCount;
        slot.wins += beatCount;
        slot.losses += lossCount;
        slot.totalPts += row.pts;
        slot.weeks += 1;
      });
    });
  });

  // Also compute REAL career W/L for delta display
  const realRecord = new Map();
  allManagers.forEach((m) => realRecord.set(m.id, { wins: 0, losses: 0 }));
  Object.values(state.history).forEach((season) => {
    (season.teams || []).forEach((t) => {
      const memberId = season.teamToMemberId[t.id];
      if (!memberId || !realRecord.has(memberId)) return;
      const rec = t.record?.overall || {};
      const slot = realRecord.get(memberId);
      slot.wins += rec.wins || 0;
      slot.losses += rec.losses || 0;
    });
  });

  return Array.from(perManager.entries()).map(([id, s]) => {
    const apGames = s.wins + s.losses;
    const real = realRecord.get(id) || { wins: 0, losses: 0 };
    const realGames = real.wins + real.losses;
    const apPct = apGames ? s.wins / apGames : 0;
    const realPct = realGames ? real.wins / realGames : 0;
    return {
      memberId: id,
      name: s.name,
      apWins: s.wins,
      apLosses: s.losses,
      apPct,
      realWins: real.wins,
      realLosses: real.losses,
      realPct,
      luckDelta: realPct - apPct,  // + = lucky, - = unlucky
    };
  }).sort((a, b) => b.apPct - a.apPct);
}

function renderAllPlayTable() {
  const el = $('#allplay-table');
  if (!el) return;
  const rows = computeAllPlayStandings();
  if (!rows.length) { el.innerHTML = empty('No historical games to analyze.'); return; }
  el.innerHTML = `
    <div class="allplay-row head">
      <div>#</div><div>Manager</div><div>All-Play</div><div>Real</div><div>Luck</div>
    </div>
    ${rows.map((r, i) => {
      const delta = r.luckDelta;
      const cls = Math.abs(delta) < 0.01 ? 'even' : (delta > 0 ? 'up' : 'down');
      const sign = delta > 0 ? '+' : '';
      return `
        <div class="allplay-row">
          <div class="num">${i + 1}</div>
          <div class="name">${escapeHtml(r.name)}</div>
          <div><span class="num pct">${(r.apPct * 100).toFixed(1)}%</span> <span style="color:var(--text-mute);font-size:11px;">${r.apWins}-${r.apLosses}</span></div>
          <div><span class="num">${(r.realPct * 100).toFixed(1)}%</span> <span style="color:var(--text-mute);font-size:11px;">${r.realWins}-${r.realLosses}</span></div>
          <div class="delta ${cls}">${sign}${(delta * 100).toFixed(1)}%</div>
        </div>
      `;
    }).join('')}
  `;
}

function initVaultView() {
  // Wire All-Play toggle once
  const allplayBtn = $('#allplay-toggle');
  if (allplayBtn && !allplayBtn.dataset.wired) {
    allplayBtn.onclick = () => {
      const t = $('#allplay-table');
      const showing = !t.hidden;
      t.hidden = showing;
      allplayBtn.textContent = showing ? 'Show All-Play Standings' : 'Hide All-Play Standings';
      if (!showing) renderAllPlayTable();
    };
    allplayBtn.dataset.wired = '1';
  }
  // Wire subnav once
  const sub = $('#vault-subnav');
  if (!sub.dataset.wired) {
    sub.onclick = (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.vaultSubview = vaultSubNormalize(btn.dataset.sub);
      $$('#vault-subnav .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      VAULT_SUBS.forEach((s) => {
        $(`#vault-${s}`).hidden = (s !== state.vaultSubview);
      });
      renderVaultSubview();
    };
    sub.dataset.wired = '1';
  }
  renderVaultSubview();
}

// League > Draft Board: who owns which future pick, then every past draft.
function initDraftView() {
  // Wire board year toggle once
  const ybt = $('#board-year-toggle');
  if (!ybt.dataset.wired) {
    ybt.onclick = (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.selectedBoardYear = parseInt(btn.dataset.year, 10);
      $$('#board-year-toggle .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderDraftBoard();
    };
    ybt.dataset.wired = '1';
  }
  // Wire time machine year toggle once
  const tmt = $('#tm-year-toggle');
  if (!tmt.dataset.wired) {
    tmt.onclick = (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.selectedTimeMachineYear = parseInt(btn.dataset.year, 10);
      $$('#tm-year-toggle .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderTimeMachine();
    };
    tmt.dataset.wired = '1';
  }
  loadDraftPicks().then(renderDraftBoard);
  ensureHistoryLoaded().then(() => {
    renderVaultYears();
    renderTimeMachine();
  });
}

const VAULT_SUBS = ['records', 'teamvalue', 'managers', 'playerindex', 'rivalry'];
const VAULT_SUB_LEGACY = { resumes: 'managers', managerindex: 'managers' };
function vaultSubNormalize(id) {
  id = VAULT_SUB_LEGACY[id] || id;
  return VAULT_SUBS.includes(id) ? id : 'records';
}

function renderVaultSubview() {
  state.vaultSubview = vaultSubNormalize(state.vaultSubview);
  track('screen', `vault-${state.vaultSubview}`);
  // Make sure the visible section and active button match state (covers restored/legacy ids).
  VAULT_SUBS.forEach((s) => { const el = $(`#vault-${s}`); if (el) el.hidden = (s !== state.vaultSubview); });
  $$('#vault-subnav .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.sub === state.vaultSubview));
  // This season's cards don't need history.json, so they don't wait for it.
  if (state.vaultSubview === 'records' && typeof renderTdLuck === 'function') renderTdLuck();
  ensureHistoryLoaded().then(() => {
    renderVaultYears();
    const sub = state.vaultSubview;
    if (sub === 'records') {
      renderExtremesRecordBook();
      renderTraumaLedger();
    } else if (sub === 'teamvalue') {
      if (typeof tcRenderTeamValueVault === 'function') tcRenderTeamValueVault();
    } else if (sub === 'rivalry') {
      renderRivalryDesk();
      setTimeout(renderRivalryHeatmap, 30);
    } else if (sub === 'managers') {
      renderResumesTiles();
      wireManagerLedgerSorting();
      renderManagerLedger();
      setTimeout(() => {
        renderDynastyArcChart();
        renderAllTimeLuckChart();
        renderVolatilityChart();
        wireAllPlayManagerSelect();
        wireLuckPlayback();
      }, 50);
    } else if (sub === 'playerindex') {
      wirePlayerIndexControls();
      renderPlayerIndex();
    }
  });
}

/* -------- Visual Draft Board (12 cols, 4 rows) -------- */

function renderDraftBoard() {
  const board = $('#draft-board');
  const year = state.selectedBoardYear;
  if (!state.teams.length) { board.innerHTML = empty('Teams not loaded yet'); return; }

  // Default slot order = reverse standings (worst team picks first)
  // Standings array is best->worst, so slot order is teams.slice().reverse()
  const slotOrder = state.teams.slice().reverse();

  const cells = [];
  // Header row: corner + 12 team headers
  cells.push(`<div class="board-corner">Rd \\ Slot</div>`);
  slotOrder.forEach((t, i) => {
    cells.push(`<div class="board-slot-head" title="${escapeHtml(t.name)}">${i + 1}. ${escapeHtml(t.abbrev || t.name.slice(0, 6))}</div>`);
  });

  // 4 rows × 12 cols
  for (let round = 1; round <= CONFIG.DRAFT_ROUNDS; round++) {
    cells.push(`<div class="board-round-label">R${round}</div>`);
    slotOrder.forEach((origTeam, slotIdx) => {
      // Find this slot's row by original owner (the pick's permanent identity), robust text match
      const row = state.draftPicks.find((p) =>
        String(p.Year) === String(year) &&
        String(p.Round) === String(round) &&
        pickOriginallyFrom(p, origTeam)
      );
      // Resolve CURRENT owner via 'Owner ID' first, then 'Current Owner' text
      const currentTeam = row ? resolveCurrentOwnerTeam(row) : origTeam;
      const currentOwnerName = currentTeam?.name || (row ? row['Current Owner'] : origTeam.name);
      const isTraded = currentTeam ? currentTeam.id !== origTeam.id : Boolean(currentOwnerName && currentOwnerName !== origTeam.name);
      const pickLabel = `${round}.${String(slotIdx + 1).padStart(2, '0')}`;
      const tradeFlag = isTraded
        ? `<div class="pick-trade-flag">→ ${escapeHtml(currentTeam?.abbrev || currentOwnerName)}</div>`
        : '';
      cells.push(`
        <div class="board-cell ${isTraded ? 'traded' : ''}" title="${escapeHtml(origTeam.name)} R${round} → ${escapeHtml(currentOwnerName || '—')}">
          <div class="pick-num">${pickLabel}</div>
          <div class="pick-owner">${escapeHtml(origTeam.abbrev || origTeam.name.slice(0, 6))}</div>
          ${tradeFlag}
        </div>
      `);
    });
  }

  board.innerHTML = cells.join('');
}

/* -------- Past seasons -------- *
 * ESPN's leagueHistory endpoint returns a LIST OF LENGTH 1 — must index [0] before
 * accessing teams/members/schedule. We key managers by members[].id (stable UUID)
 * rather than team name so rebrands don't break the timeline.
 * --------------------------------------------------- */


/* Historical data is pre-scraped via scrape-history.js (run locally) and committed
 * to the repo as history.json. This lets every league mate view the Vault without
 * needing their own ESPN cookies, and keeps private auth out of the client bundle. */
// Past seasons (history.json) plus the seasons saved as they happen
// (data/seasons/, refreshed daily). A failed load is tried again next time.
let _historyLoading = null;
function ensureHistoryLoaded() {
  if (state.historyLoaded) return Promise.resolve();
  if (_historyLoading) return _historyLoading;
  _historyLoading = (async () => {
    const saved = fetchJSON('./data/seasons/index.json')
      .then((list) => Promise.all(list.map((y) => fetchJSON(`./data/seasons/${y}.json`))))
      .catch((err) => { console.warn('Saved seasons failed to load:', err); return null; });
    const past = fetchJSON(CONFIG.HISTORY_PATH)
      .catch((err) => { console.warn('history.json load failed:', err); return null; });
    const [old, recent] = await Promise.all([past, saved]);
    state.history = {};
    Object.entries(old || {}).forEach(([year, season]) => { state.history[Number(year)] = season; });
    (recent || []).forEach((season) => { state.history[season.seasonId] = season; });
    state.historyLoaded = Boolean(old && recent);
  })().finally(() => { _historyLoading = null; });
  return _historyLoading;
}

// Everyone who has ever run a team (keyed by ESPN member id)
const getAllManagers = () => VaultEngine.managers(state.history);

// The person using the app, as a manager id. Null when they haven't picked a team.
function myManagerId() {
  const id = teamById(state.myTeamId)?.ownerIds?.[0];
  return getAllManagers().some((m) => m.id === id) ? id : null;
}

const fullSeason = (season) => VaultEngine.regularSeasonDone(season, state.regularSeasonWeeks || 14);

// Year labels and pickers follow whatever seasons are loaded.
function renderVaultYears() {
  const years = VaultEngine.years(state.history).reverse();
  if (!years.length) return;
  $$('.hist-span').forEach((el) => { el.textContent = VaultEngine.span(state.history); });
  if (!years.includes(state.selectedTimeMachineYear)) state.selectedTimeMachineYear = years[0];
  $('#tm-year-toggle').innerHTML = years
    .map((y) => `<button data-year="${y}" class="seg-btn ${y === state.selectedTimeMachineYear ? 'active' : ''}">${y}</button>`).join('');
  const sel = $('#luck-playback-year');
  const was = sel.value;
  sel.innerHTML = `<option value="">All-Time</option>${years.map((y) => `<option value="${y}">${y} Season</option>`).join('')}`;
  sel.value = was;
}

function memberLabel(m) {
  return m.fullName || m.displayName || m.id.slice(0, 8);
}

// Find a team in a season by member id
function teamInSeasonByMember(season, memberId) {
  const teamId = Object.entries(season.teamToMemberId).find(([_, mid]) => mid === memberId)?.[0];
  if (!teamId) return null;
  return season.teams.find((t) => t.id === parseInt(teamId, 10));
}

/* -------- Rivalry Desk -------- */

function renderRivalryDesk() {
  const managers = getAllManagers();
  const aSel = $('#rivalry-a'), bSel = $('#rivalry-b');
  const opts = managers.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(memberLabel(m))}</option>`).join('');
  aSel.innerHTML = opts;
  bSel.innerHTML = opts;
  const mine = myManagerId();
  if (mine) aSel.value = mine;
  if (managers.length > 1) bSel.selectedIndex = aSel.selectedIndex === 0 ? 1 : 0;
  $('#rivalry-compare').onclick = () => {
    const aId = aSel.value, bId = bSel.value;
    if (!aId || !bId || aId === bId) { toast('Pick two different managers', 'error'); return; }
    runRivalryCompare(aId, bId);
  };
  if (managers.length >= 2) runRivalryCompare(aSel.value, bSel.value);
}

function runRivalryCompare(aId, bId) {
  const aName = memberLabel(getAllManagers().find((m) => m.id === aId) || { id: aId });
  const bName = memberLabel(getAllManagers().find((m) => m.id === bId) || { id: bId });

  let aWins = 0, bWins = 0, ties = 0;
  let aPts = 0, bPts = 0, biggestDelta = 0;
  const games = [];

  Object.values(state.history).forEach((season) => {
    const aTeam = teamInSeasonByMember(season, aId);
    const bTeam = teamInSeasonByMember(season, bId);
    if (!aTeam || !bTeam) return;
    (season.schedule || []).forEach((m) => {
      const homeId = m.home?.teamId, awayId = m.away?.teamId;
      const isMatch = (homeId === aTeam.id && awayId === bTeam.id) || (homeId === bTeam.id && awayId === aTeam.id);
      if (!isMatch || m.winner === 'UNDECIDED') return;

      const aIsHome = homeId === aTeam.id;
      const aScore = aIsHome ? (m.home?.totalPoints || 0) : (m.away?.totalPoints || 0);
      const bScore = aIsHome ? (m.away?.totalPoints || 0) : (m.home?.totalPoints || 0);
      if (aScore === 0 && bScore === 0) return; // skip unplayed

      aPts += aScore; bPts += bScore;
      const delta = Math.abs(aScore - bScore);
      if (delta > biggestDelta) biggestDelta = delta;

      if (aScore > bScore) aWins++;
      else if (bScore > aScore) bWins++;
      else ties++;

      games.push({ season: season.seasonId, week: m.matchupPeriodId, aScore, bScore });
    });
  });

  games.sort((x, y) => y.season - x.season || y.week - x.week);

  const result = $('#rivalry-result');
  if (!games.length) {
    result.innerHTML = `<div class="card">${empty(`No completed head-to-head matchups found between these managers since ${VaultEngine.years(state.history)[0] || 'the start'}.`)}</div>`;
    return;
  }

  result.innerHTML = `
    <div class="card">
      <h2>${escapeHtml(aName)} vs ${escapeHtml(bName)}</h2>
      <div class="rivalry-summary">
        <div class="rivalry-summary-card">
          <div class="label">Series</div>
          <div class="val">${aWins}-${bWins}${ties ? '-' + ties : ''}</div>
        </div>
        <div class="rivalry-summary-card">
          <div class="label">Pt Differential</div>
          <div class="val">${(aPts - bPts).toFixed(1)}</div>
        </div>
        <div class="rivalry-summary-card">
          <div class="label">Largest Blowout</div>
          <div class="val">${biggestDelta.toFixed(1)}</div>
        </div>
      </div>
      <h3 style="font-size:13px;font-weight:900;letter-spacing:.08em;text-transform:uppercase;color:var(--text-dim);margin:14px 0 8px;">Chronological Feed</h3>
      ${games.map((g) => {
        const aWon = g.aScore > g.bScore;
        const bWon = g.bScore > g.aScore;
        return `
          <div class="rivalry-row ${aWon ? 'win-a' : bWon ? 'win-b' : ''}">
            <div class="yr">${g.season} W${g.week}</div>
            <div class="score ${aWon ? 'winner' : ''}">${escapeHtml(aName)}: ${g.aScore.toFixed(1)}</div>
            <div class="score ${bWon ? 'winner' : ''}">${escapeHtml(bName)}: ${g.bScore.toFixed(1)}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

/* -------- Manager Resumes -------- */

/* -------- Dynasty Arc (Chart.js line) -------- *
 * One dataset per manager, x-axis = season, y-axis = Points For.
 * Chart.js legend supports click-to-toggle datasets natively.
 */

let _arcChart = null;
const CHART_COLORS = [
  '#a8ff3d', '#2563ff', '#ff6b35', '#f1c40f', '#e74c3c', '#1abc9c',
  '#9b59b6', '#3498db', '#e67e22', '#2ecc71', '#ff4d6d', '#4cc9f0',
];

function renderDynastyArcChart() {
  const canvas = $('#arc-chart');
  if (!canvas || typeof Chart === 'undefined') return;
  // A season still in its early weeks would look like a crash, so it waits.
  const years = VaultEngine.years(state.history).filter((y) => fullSeason(state.history[y]));
  const managers = getAllManagers();

  const datasets = managers.map((m, i) => {
    const data = years.map((yr) => {
      const season = state.history[yr];
      const team = teamInSeasonByMember(season, m.id);
      return team?.record?.overall?.pointsFor ?? null;
    });
    return {
      label: memberLabel(m),
      data,
      borderColor: CHART_COLORS[i % CHART_COLORS.length],
      backgroundColor: CHART_COLORS[i % CHART_COLORS.length] + '33',
      borderWidth: 2,
      tension: 0.25,
      pointRadius: 4,
      pointHoverRadius: 6,
      spanGaps: true,
    };
  });

  if (_arcChart) _arcChart.destroy();
  _arcChart = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: { labels: years, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: getComputedStyle(document.body).getPropertyValue('--text-dim').trim(), font: { size: 11, weight: '700' }, boxWidth: 12, padding: 8 },
        },
        tooltip: {
          callbacks: { label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y?.toFixed(1) ?? '—'} PF` },
        },
      },
      scales: {
        x: { ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        y: { ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' }, title: { display: true, text: 'Points For', color: '#9bb8a9' } },
      },
    },
  });
}

function renderResumesTiles() {
  const grid = $('#resume-tiles');
  const managers = getAllManagers();
  if (!managers.length) {
    grid.innerHTML = '';
    $('#resume-detail').innerHTML = `<div class="card">${empty('No managers found in historical data.')}</div>`;
    return;
  }
  grid.innerHTML = managers.map((m) => `
    <button class="resume-tile ${state.selectedResumeMemberId === m.id ? 'active' : ''}" data-member-id="${escapeHtml(m.id)}">
      ${escapeHtml(memberLabel(m))}
    </button>
  `).join('');
  grid.onclick = (e) => {
    const tile = e.target.closest('.resume-tile');
    if (!tile) return;
    state.selectedResumeMemberId = tile.dataset.memberId;
    renderResumesTiles();
    renderManagerResumeCard(tile.dataset.memberId);
  };
  if (state.selectedResumeMemberId) renderManagerResumeCard(state.selectedResumeMemberId);
  else { state.selectedResumeMemberId = myManagerId() || managers[0].id; renderResumesTiles(); }
}

function computeResume(memberId) {
  let wins = 0, losses = 0, ties = 0;
  let totalPts = 0, weeks = 0;
  let centuryGames = 0;     // 100+ point weeks
  let blowouts = 0;          // 50+ pt wins
  let bestFinish = 99, worstFinish = 0;
  let seasons = 0;

  Object.values(state.history).forEach((season) => {
    const t = teamInSeasonByMember(season, memberId);
    if (!t) return;
    seasons++;
    const rec = t.record?.overall || {};
    wins += rec.wins || 0;
    losses += rec.losses || 0;
    ties += rec.ties || 0;
    const finish = VaultEngine.finish(season, t);
    if (finish && finish < bestFinish) bestFinish = finish;
    if (finish && finish > worstFinish) worstFinish = finish;

    (season.schedule || []).forEach((m) => {
      const isHome = m.home?.teamId === t.id;
      const isAway = m.away?.teamId === t.id;
      if (!isHome && !isAway) return;
      const myPts = isHome ? (m.home?.totalPoints || 0) : (m.away?.totalPoints || 0);
      const oppPts = isHome ? (m.away?.totalPoints || 0) : (m.home?.totalPoints || 0);
      if (myPts === 0 && oppPts === 0) return;
      weeks++;
      totalPts += myPts; // ESPN's season total skips the playoffs, so add up the games
      if (myPts >= 100) centuryGames++;
      if (myPts - oppPts >= 50) blowouts++;
    });
  });

  const games = wins + losses + ties;
  const winPct = games ? ((wins + 0.5 * ties) / games) : 0;
  const ppw = weeks ? (totalPts / weeks) : 0;

  // Per-year breakdown for badge tooltips
  const championYears = [], top3Years = [], sackoYears = [];
  Object.values(state.history).forEach((season) => {
    const t = teamInSeasonByMember(season, memberId);
    if (!t) return;
    const finish = VaultEngine.finish(season, t);
    if (finish === 1) championYears.push(season.seasonId);
    if (finish >= 1 && finish <= 3) top3Years.push(season.seasonId);
    if (VaultEngine.inSacko(season, t)) sackoYears.push(season.seasonId);
  });

  // Achievement badges — now tagged with `years` for tooltip rendering
  const badges = [];
  if (centuryGames >= 150) badges.push({ label: '150+ Century Club', years: [] });
  else if (centuryGames >= 50) badges.push({ label: `${centuryGames} Century Games`, years: [] });
  if (blowouts >= 10) badges.push({ label: `${blowouts} Blowout Wins`, years: [] });
  if (championYears.length) badges.push({ label: `🏆 Champion${championYears.length > 1 ? ' x' + championYears.length : ''}`, years: championYears });
  if (top3Years.length) badges.push({ label: `Top-3 Finish (${top3Years.length})`, years: top3Years });
  if (winPct >= 0.6) badges.push({ label: 'Winning Record Career', years: [] });
  if (sackoYears.length) badges.push({ label: `Sacko Survivor (${sackoYears.length})`, years: sackoYears });
  if (seasons >= 4) badges.push({ label: `${seasons}-Year Veteran`, years: [] });

  return { wins, losses, ties, games, winPct, ppw, centuryGames, blowouts, bestFinish, worstFinish, seasons, badges };
}

// Per-manager weekly score series + peak/floor/variance, plus head-to-head opponent records
function computeManagerDeepStats(memberId) {
  const weekly = [];  // [{season, week, mp, op, oppMemberId}]
  let careerPF = 0, careerPA = 0;
  const positionalPts = { QB: 0, RB: 0, WR: 0, TE: 0, K: 0, DST: 0 };

  Object.values(state.history).forEach((season) => {
    const t = teamInSeasonByMember(season, memberId);
    if (!t) return;
    careerPF += t.record?.overall?.pointsFor || 0;
    careerPA += t.record?.overall?.pointsAgainst || 0;

    // Positional points from end-of-season roster snapshot
    const roster = (season.rosters || {})[t.id] || [];
    roster.forEach((p) => {
      if (positionalPts[p.pos] != null && p.seasonPoints != null) positionalPts[p.pos] += p.seasonPoints;
    });

    (season.schedule || []).forEach((g) => {
      const isHome = g.home?.teamId === t.id;
      const isAway = g.away?.teamId === t.id;
      if (!isHome && !isAway) return;
      const mp = isHome ? (g.home?.totalPoints || 0) : (g.away?.totalPoints || 0);
      const op = isHome ? (g.away?.totalPoints || 0) : (g.home?.totalPoints || 0);
      if (mp === 0 && op === 0) return;
      const oppTeamId = isHome ? g.away?.teamId : g.home?.teamId;
      const oppMemberId = season.teamToMemberId[oppTeamId];
      weekly.push({ season: season.seasonId, week: g.matchupPeriodId, mp, op, oppMemberId });
    });
  });

  const scores = weekly.map((w) => w.mp);
  const peak = scores.length ? Math.max(...scores) : 0;
  const floor = scores.length ? Math.min(...scores) : 0;
  const mean = scores.length ? scores.reduce((s, x) => s + x, 0) / scores.length : 0;
  const variance = scores.length ? scores.reduce((s, x) => s + (x - mean) ** 2, 0) / scores.length : 0;
  const stdev = Math.sqrt(variance);

  // Head-to-head: opp -> {wins, losses}
  const h2h = new Map();
  weekly.forEach((w) => {
    if (!w.oppMemberId || w.oppMemberId === memberId) return;
    const slot = h2h.get(w.oppMemberId) || { wins: 0, losses: 0, games: 0 };
    if (w.mp > w.op) slot.wins++;
    else if (w.mp < w.op) slot.losses++;
    slot.games++;
    h2h.set(w.oppMemberId, slot);
  });

  return { weekly, careerPF, careerPA, peak, floor, mean, stdev, positionalPts, h2h };
}

function findNemesisAndPunchingBag(memberId) {
  const deep = computeManagerDeepStats(memberId);
  let nemesis = null, bag = null;
  const allManagers = getAllManagers();
  deep.h2h.forEach((rec, oppId) => {
    if (rec.games < 2) return;  // need a real sample
    const pct = rec.wins / rec.games;
    if (!nemesis || pct < nemesis.pct) nemesis = { id: oppId, pct, ...rec };
    if (!bag     || pct > bag.pct)     bag     = { id: oppId, pct, ...rec };
  });
  const labelFor = (id) => {
    const m = allManagers.find((x) => x.id === id);
    return m ? memberLabel(m) : id?.slice(0, 8);
  };
  return {
    nemesis: nemesis ? { ...nemesis, name: labelFor(nemesis.id) } : null,
    bag: bag ? { ...bag, name: labelFor(bag.id) } : null,
    deep,
  };
}

// Chart instance handles (one per manager-resume render)
let _dnaChart = null;
let _posChart = null;

function renderManagerDNARadar(memberId, deep, leagueAggregates) {
  const canvas = $('#dna-chart');
  if (!canvas || typeof Chart === 'undefined') return;
  const ctx = canvas.getContext('2d');

  // Normalize each axis 0..100 against league extremes for fair comparison
  const norm = (val, lo, hi) => {
    if (hi - lo === 0) return 50;
    return Math.max(0, Math.min(100, ((val - lo) / (hi - lo)) * 100));
  };
  const data = [
    norm(deep.careerPF, leagueAggregates.minPF, leagueAggregates.maxPF),
    // Luck = inverted PA — higher when PA is LOW
    100 - norm(deep.careerPA, leagueAggregates.minPA, leagueAggregates.maxPA),
    // Consistency = inverted stdev — higher when variance is LOW
    100 - norm(deep.stdev, leagueAggregates.minStd, leagueAggregates.maxStd),
    norm(deep.peak, leagueAggregates.minPeak, leagueAggregates.maxPeak),
    norm(deep.floor, leagueAggregates.minFloor, leagueAggregates.maxFloor),
  ];

  if (_dnaChart) _dnaChart.destroy();
  _dnaChart = new Chart(ctx, {
    type: 'radar',
    data: {
      labels: ['Scoring', 'Luck (–PA)', 'Consistency', 'Peak', 'Floor'],
      datasets: [{
        label: 'Manager DNA',
        data,
        // Brighter inner fill so the manager's footprint pops against the dark grid
        backgroundColor: 'rgba(168, 255, 61, 0.45)',
        borderColor: '#a8ff3d',
        borderWidth: 2.5,
        pointBackgroundColor: '#2563ff',
        pointBorderColor: '#a8ff3d',
        pointBorderWidth: 2,
        pointRadius: 5,
        pointHoverRadius: 7,
        fill: true,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        r: {
          min: 0, max: 100,
          ticks: { display: false, stepSize: 25 },
          grid: { color: 'rgba(255,255,255,0.08)' },
          angleLines: { color: 'rgba(255,255,255,0.08)' },
          pointLabels: { color: '#9bb8a9', font: { size: 11, weight: '700' } },
        },
      },
    },
  });
}

function renderPositionalDonut(positionalPts) {
  const canvas = $('#pos-chart');
  if (!canvas || typeof Chart === 'undefined') return;
  const ctx = canvas.getContext('2d');

  // Match position ribbon colors
  const POS_COLORS = { QB: '#ff1976', RB: '#4cffaf', WR: '#1d4ed8', TE: '#ffa500', K: '#c084ee', DST: '#aab5bf' };
  const labels = ['QB', 'RB', 'WR', 'TE', 'K', 'DST'].filter((p) => (positionalPts[p] || 0) > 0);
  const data = labels.map((p) => positionalPts[p] || 0);
  const colors = labels.map((p) => POS_COLORS[p]);

  if (_posChart) _posChart.destroy();
  if (!data.length) { ctx.clearRect(0, 0, canvas.width, canvas.height); return; }

  _posChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data,
        backgroundColor: colors,
        borderColor: 'rgba(10,20,16,0.95)',
        borderWidth: 2,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '60%',
      plugins: {
        legend: { position: 'bottom', labels: { color: '#9bb8a9', font: { size: 10, weight: '700' }, boxWidth: 10, padding: 6 } },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const total = ctx.dataset.data.reduce((s, x) => s + x, 0);
              const pct = total ? ((ctx.parsed / total) * 100).toFixed(1) : '0';
              return `${ctx.label}: ${ctx.parsed.toFixed(1)} pts (${pct}%)`;
            },
          },
        },
      },
    },
  });
}

// Cache league-wide extremes for DNA normalization (computed once per resumes render)
function computeLeagueAggregates() {
  const allManagers = getAllManagers();
  const stats = allManagers.map((m) => computeManagerDeepStats(m.id));
  const pfs = stats.map((s) => s.careerPF).filter((x) => x > 0);
  const pas = stats.map((s) => s.careerPA).filter((x) => x > 0);
  const peaks = stats.map((s) => s.peak).filter((x) => x > 0);
  const floors = stats.map((s) => s.floor).filter((x) => x > 0);
  const stds = stats.map((s) => s.stdev).filter((x) => x > 0);
  const minMax = (arr) => arr.length ? [Math.min(...arr), Math.max(...arr)] : [0, 1];
  const [minPF, maxPF] = minMax(pfs);
  const [minPA, maxPA] = minMax(pas);
  const [minPeak, maxPeak] = minMax(peaks);
  const [minFloor, maxFloor] = minMax(floors);
  const [minStd, maxStd] = minMax(stds);
  return { minPF, maxPF, minPA, maxPA, minPeak, maxPeak, minFloor, maxFloor, minStd, maxStd };
}

function renderManagerResumeCard(memberId) {
  const manager = getAllManagers().find((m) => m.id === memberId);
  if (!manager) return;
  const r = computeResume(memberId);
  const { nemesis, bag, deep } = findNemesisAndPunchingBag(memberId);

  $('#resume-detail').innerHTML = `
    <div class="resume-card">
      <h3>${escapeHtml(memberLabel(manager))}</h3>
      <div class="resume-handle">${escapeHtml(manager.displayName || '')} · ${r.seasons} season${r.seasons !== 1 ? 's' : ''}</div>
      <div class="resume-stats">
        <div class="resume-stat"><div class="label">Career Record</div><div class="val">${r.wins}-${r.losses}${r.ties ? '-' + r.ties : ''}</div></div>
        <div class="resume-stat"><div class="label">Win %</div><div class="val">${(r.winPct * 100).toFixed(1)}%</div></div>
        <div class="resume-stat"><div class="label">Avg Pts/Wk</div><div class="val">${r.ppw.toFixed(1)}</div></div>
        <div class="resume-stat"><div class="label">Century Games</div><div class="val">${r.centuryGames}</div></div>
        <div class="resume-stat"><div class="label">Best Finish</div><div class="val">${r.bestFinish < 99 ? '#' + r.bestFinish : '—'}</div></div>
        <div class="resume-stat"><div class="label">Worst Finish</div><div class="val">${r.worstFinish ? '#' + r.worstFinish : '—'}</div></div>
      </div>

      <div class="nemesis-row">
        <div class="nemesis-card nemesis">
          <div class="label">😈 Nemesis</div>
          <div class="name">${nemesis ? escapeHtml(nemesis.name) : '—'}</div>
          <div class="stat">${nemesis ? `${nemesis.wins}-${nemesis.losses} (${(nemesis.pct * 100).toFixed(0)}%)` : 'No qualifying head-to-head'}</div>
        </div>
        <div class="nemesis-card bag">
          <div class="label">🥊 Punching Bag</div>
          <div class="name">${bag ? escapeHtml(bag.name) : '—'}</div>
          <div class="stat">${bag ? `${bag.wins}-${bag.losses} (${(bag.pct * 100).toFixed(0)}%)` : 'No qualifying head-to-head'}</div>
        </div>
      </div>

      <div class="resume-charts">
        <div class="resume-chart-wrap">
          <h4>Manager DNA</h4>
          <div class="chart-wrap"><canvas id="dna-chart"></canvas></div>
        </div>
        <div class="resume-chart-wrap">
          <h4>Positional DNA</h4>
          <div class="chart-wrap"><canvas id="pos-chart"></canvas></div>
        </div>
      </div>

      ${r.badges.length ? `<div class="resume-badges">${r.badges.map((b) => {
        const tooltip = b.years && b.years.length ? `${b.label} — ${b.years.sort().join(', ')}` : b.label;
        return `<span class="resume-badge" title="${escapeHtml(tooltip)}">${escapeHtml(b.label)}${b.years && b.years.length ? ` <span style="opacity:.7;font-weight:700;">(${b.years.sort().join(', ')})</span>` : ''}</span>`;
      }).join('')}</div>` : ''}
      ${dnaExplainerHTML()}
    </div>
  `;

  // Render the two charts after the canvases are mounted
  setTimeout(() => {
    renderManagerDNARadar(memberId, deep, computeLeagueAggregates());
    renderPositionalDonut(deep.positionalPts);
  }, 30);
}

/* -------- Draft Time Machine -------- */

function renderTimeMachine() {
  const el = $('#timemachine-content');
  const season = state.history[state.selectedTimeMachineYear];
  if (!season) { el.innerHTML = `<div class="card">${empty(`No ${state.selectedTimeMachineYear} season data available.`)}</div>`; setTimeout(renderStealsBustsChart, 30); return; }
  const picks = (season.draftDetail?.picks || []).slice().sort((a, b) => a.overallPickNumber - b.overallPickNumber);
  if (!picks.length) { el.innerHTML = `<div class="card">${empty(`No draft data for ${state.selectedTimeMachineYear}.`)}</div>`; setTimeout(renderStealsBustsChart, 30); return; }

  const teamMap = {};
  (season.teams || []).forEach((t) => {
    teamMap[t.id] = (t.location ? t.location + ' ' : '') + (t.nickname || '') || t.name || `Team ${t.id}`;
  });

  el.innerHTML = `
    <div class="card">
      <h2>${state.selectedTimeMachineYear} Draft</h2>
      <p style="font-size:12px;color:var(--text-dim);margin:0 0 12px;">${picks.length} picks</p>
      ${picks.map((p) => {
        const pseudoPlayer = {
          id: p.playerId,
          name: p.playerName || `Pick ${p.overallPickNumber}`,
          pos: p.playerPos || '—',
        };
        // Compact roster-style row: pick badge tight against headshot, name/pos/team stacked
        return `
          <div class="player-row pos-row-${p.playerPos || 'na'}" style="grid-template-columns: 44px 48px 1fr auto;">
            <div class="pick-slot">${p.roundId}.${String(p.roundPickNumber).padStart(2, '0')}</div>
            ${playerPhotoHTML(pseudoPlayer)}
            <div class="player-info">
              <div class="player-name">${escapeHtml(p.playerName || `Pick ${p.overallPickNumber}`)}</div>
              <div class="player-meta">${escapeHtml(p.playerPos || '—')} · ${escapeHtml(teamMap[p.teamId] || 'Team ' + p.teamId)}</div>
            </div>
            <div class="player-slot">${p.seasonPoints != null ? p.seasonPoints.toFixed(0) + ' PTS' : '#' + p.overallPickNumber}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
  setTimeout(renderStealsBustsChart, 30);
}

/* -------- Steals & Busts scatter (Time Machine) -------- */
let _stealsChart = null;

const stealsQuadrantPlugin = {
  id: 'stealsQuadrants',
  beforeDatasetsDraw(chart) {
    const { ctx, chartArea, scales } = chart;
    const medX = chart.$medX, medY = chart.$medY;
    if (medX == null || medY == null) return;
    const xMid = scales.x.getPixelForValue(medX);
    const yMid = scales.y.getPixelForValue(medY);
    const { left, right, top, bottom } = chartArea;
    ctx.save();
    // Steals: late pick (high X), high points (high Y) → top-right green
    ctx.fillStyle = 'rgba(168, 255, 61, 0.13)';  ctx.fillRect(xMid, top, right - xMid, yMid - top);
    // Solid value picks: early pick, high points → top-left blue
    ctx.fillStyle = 'rgba(76, 201, 240, 0.10)';  ctx.fillRect(left, top, xMid - left, yMid - top);
    // Late noise: late pick, low points → bottom-right neutral
    ctx.fillStyle = 'rgba(255,255,255,0.04)';    ctx.fillRect(xMid, yMid, right - xMid, bottom - yMid);
    // Busts: early pick (low X), low points (low Y) → bottom-left red
    ctx.fillStyle = 'rgba(255, 77, 109, 0.13)';  ctx.fillRect(left, yMid, xMid - left, bottom - yMid);
    // Median lines
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(xMid, top); ctx.lineTo(xMid, bottom);
    ctx.moveTo(left, yMid); ctx.lineTo(right, yMid);
    ctx.stroke();
    ctx.setLineDash([]);
    // Labels
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.fillStyle = 'rgba(76, 201, 240, 0.8)';   ctx.fillText('VALUE', left + 8, top + 16);
    ctx.fillStyle = 'rgba(168, 255, 61, 0.95)';  ctx.fillText('STEALS', right - 56, top + 16);
    ctx.fillStyle = 'rgba(255, 77, 109, 0.85)';  ctx.fillText('BUSTS', left + 8, bottom - 8);
    ctx.fillStyle = 'rgba(255,255,255,0.4)';     ctx.fillText('NOISE', right - 50, bottom - 8);
    ctx.restore();
  },
};

function renderStealsBustsChart() {
  const canvas = $('#steals-chart');
  if (!canvas || typeof Chart === 'undefined') return;
  const season = state.history[state.selectedTimeMachineYear];
  const picks = season?.draftDetail?.picks || [];
  const data = picks
    .filter((p) => p.seasonPoints != null && p.overallPickNumber)
    .map((p) => ({
      x: p.overallPickNumber,
      y: p.seasonPoints,
      name: p.playerName || `#${p.playerId}`,
      pos: p.playerPos || '—',
    }));

  if (_stealsChart) _stealsChart.destroy();
  if (!data.length) {
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    return;
  }

  const medX = _median(data.map((d) => d.x));
  const medY = _median(data.map((d) => d.y));

  _stealsChart = new Chart(canvas.getContext('2d'), {
    type: 'scatter',
    data: {
      datasets: [{
        label: `${state.selectedTimeMachineYear} Picks`,
        data,
        backgroundColor: 'rgba(168, 255, 61, 0.7)',
        borderColor: '#2563ff',
        borderWidth: 1.5,
        pointRadius: 5,
        pointHoverRadius: 8,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const d = ctx.raw;
              return `${d.name} (${d.pos}) · Pick ${d.x} · ${d.y.toFixed(1)} pts`;
            },
          },
        },
      },
      scales: {
        x: { title: { display: true, text: 'Overall Pick →', color: '#9bb8a9' }, ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        y: { title: { display: true, text: 'Season Points', color: '#9bb8a9' }, ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
      },
    },
    plugins: [stealsQuadrantPlugin],
  });
  _stealsChart.$medX = medX;
  _stealsChart.$medY = medY;
  _stealsChart.update();
}

/* (legacy per-team draft view kept below for compatibility but no longer reachable) */

function renderDraftPills() {
  const pills = $('#draft-team-pills');
  pills.innerHTML = state.teams.map((t) => `
    <button class="team-pill ${t.id === state.selectedDraftTeamId ? 'active' : ''}" data-team-id="${t.id}">
      ${escapeHtml(t.name)}
    </button>
  `).join('');
  pills.onclick = (e) => {
    const btn = e.target.closest('.team-pill');
    if (!btn) return;
    state.selectedDraftTeamId = parseInt(btn.dataset.teamId, 10);
    renderDraftPills();
    renderDraftContent();
  };
}

function getPickStatus(year, round, viewedTeamId) {
  const viewedTeam = teamById(viewedTeamId);
  const viewedName = teamName(viewedTeamId);

  // The viewed team's OWN pick for this slot (matched by original owner identity)
  const ownRow = state.draftPicks.find((p) =>
    String(p.Year) === String(year) &&
    String(p.Round) === String(round) &&
    pickOriginallyFrom(p, viewedTeam)
  );
  let currentOwner = viewedTeamId;
  let currentOwnerName = viewedName;
  if (ownRow) {
    const ownerTeam = resolveCurrentOwnerTeam(ownRow);
    currentOwner = ownerTeam?.id ?? viewedTeamId;
    currentOwnerName = ownerTeam?.name ?? ownRow['Current Owner'] ?? viewedName;
  }

  // Picks acquired from others: currently owned by viewed team, originally someone else's
  const acquired = state.draftPicks.filter((p) => {
    if (String(p.Year) !== String(year) || String(p.Round) !== String(round)) return false;
    return pickCurrentlyOwnedBy(p, viewedTeam) && !pickOriginallyFrom(p, viewedTeam);
  }).map((p) => ({
    originalOwnerName: teamByName(p['Original Owner'])?.name || p['Original Owner'],
    originalTeamId: teamByName(p['Original Owner'])?.id,
  }));

  return { currentOwner, currentOwnerName, acquired };
}

function renderDraftContent() {
  const el = $('#draft-content');
  const teamId = state.selectedDraftTeamId;
  if (!teamId) { el.innerHTML = empty('Select a team to view their picks'); return; }
  const team = teamById(teamId);
  if (!team) { el.innerHTML = empty('Team not found'); return; }

  // Build a per-year, per-round picture for this team
  const blocks = CONFIG.DRAFT_YEARS.map((year) => {
    const rows = [];
    let owned = 0, gained = 0, lost = 0;

    for (let round = 1; round <= CONFIG.DRAFT_ROUNDS; round++) {
      const { currentOwner, currentOwnerName, acquired } = getPickStatus(year, round, teamId);

      // Their own pick (slot is based on their own rank)
      const ownSlot = projectedPickSlot(team.name);
      const ownLabel = ownSlot ? fmtPickLabel(round, ownSlot) : `R${round}`;

      if (currentOwner === teamId) {
        owned++;
        rows.push({
          round,
          status: 'owned',
          title: `Round ${round} Pick`,
          origin: `Projected ${ownLabel}`,
          label: 'Own',
        });
      } else {
        lost++;
        rows.push({
          round,
          status: 'traded-away',
          title: `Round ${round} Pick`,
          origin: `Was projected ${ownLabel} · Traded to ${currentOwnerName}`,
          label: `→ ${currentOwnerName}`,
        });
      }

      // Picks acquired from others (slot based on the ORIGINAL owner's rank)
      acquired.forEach((row) => {
        gained++;
        const fromTeam = row.originalOwnerName;
        const slot = projectedPickSlot(fromTeam);
        const label = slot ? fmtPickLabel(round, slot) : `R${round}`;
        rows.push({
          round,
          status: 'acquired',
          title: `Round ${round} Pick · Proj ${label}`,
          origin: `From ${fromTeam}`,
          label: `From ${fromTeam}`,
        });
      });
    }

    return { year, rows, owned, gained, lost };
  });

  const totals = {
    total: blocks.reduce((s, b) => s + b.owned + b.gained, 0),
    gained: blocks.reduce((s, b) => s + b.gained, 0),
    lost: blocks.reduce((s, b) => s + b.lost, 0),
  };

  el.innerHTML = `
    <div class="draft-summary">
      <div class="draft-summary-card">
        <div class="draft-summary-year">Total Picks</div>
        <div class="draft-summary-count">${totals.total}</div>
        <div class="draft-summary-label">2027-29</div>
      </div>
      <div class="draft-summary-card">
        <div class="draft-summary-year">Acquired</div>
        <div class="draft-summary-count" style="color:#6f96ff">${totals.gained}</div>
        <div class="draft-summary-label">From Trades</div>
      </div>
      <div class="draft-summary-card">
        <div class="draft-summary-year">Traded Away</div>
        <div class="draft-summary-count" style="color:var(--red)">${totals.lost}</div>
        <div class="draft-summary-label">Outgoing</div>
      </div>
    </div>

    ${blocks.map((b) => `
      <div class="draft-year-block">
        <div class="draft-year-header">
          <span class="dot"></span>
          <h3>${b.year} Rookie Draft</h3>
        </div>
        ${b.rows.map((r) => `
          <div class="draft-pick-row ${r.status}">
            <div class="round-badge">
              <span class="round-num">${r.round}</span>
              <span class="round-label">Rd</span>
            </div>
            <div class="pick-info">
              <div class="pick-title">${escapeHtml(r.title)}</div>
              <div class="pick-origin">${escapeHtml(r.origin)}</div>
            </div>
            <div class="pick-status ${r.status === 'traded-away' ? 'traded' : r.status}">${escapeHtml(r.label)}</div>
          </div>
        `).join('')}
      </div>
    `).join('')}
  `;
}

/* ----------------------- Identity (My Team) ----------------------- */

function loadMyTeamId() {
  const stored = localStorage.getItem('myTeamId');
  state.myTeamId = stored ? parseInt(stored, 10) : null;
}

function setMyTeamId(id) {
  state.myTeamId = id;
  localStorage.setItem('myTeamId', String(id));
  renderScores(); // re-pin "Your Matchup"
  updateOfferCount();
  renderClinchScenarios(); // your team is pinned first there too
  if (typeof renderWrappedCard === 'function') renderWrappedCard();
  if (typeof rxRefreshAll === 'function') rxRefreshAll(); // "mine" highlights follow the team
  if (typeof actDataChanged === 'function') actDataChanged();
  if (typeof pushTeamChanged === 'function') pushTeamChanged();
}

const COMMISH_TEAM_NAME = 'toe guano';
function isCommish() {
  const t = teamById(state.myTeamId);
  return !!(t && t.name.toLowerCase().includes(COMMISH_TEAM_NAME));
}

function showTeamPicker() {
  const modal = $('#team-picker');
  const list = $('#team-picker-list');
  list.innerHTML = state.teams.map((t) => `
    <button class="modal-team-btn ${t.id === state.myTeamId ? 'selected' : ''}" data-team-id="${t.id}">
      <span>
        <div>${escapeHtml(t.name)}</div>
        <div class="owner">${escapeHtml(t.owner)}</div>
      </span>
      <span class="arrow">→</span>
    </button>
  `).join('');
  list.onclick = (e) => {
    const btn = e.target.closest('.modal-team-btn');
    if (!btn) return;
    const id = parseInt(btn.dataset.teamId, 10);
    setMyTeamId(id);
    modal.hidden = true;
    if ($('#view-myteam').classList.contains('active')) renderMyTeam();
    if ($('#view-trades').classList.contains('active')) setView('trades');
    state.selectedRosterTeamId = id;
    if (state.teams.length) { renderRosterPills(); renderRoster(); renderScores(); }
    if (typeof renderWrappedCard === 'function') renderWrappedCard();
    renderHome();
    setTimeout(maybePromptLayout, 400);
  };
  modal.hidden = false;
}

/* ----------------------- My Team view ----------------------- */

// Beta 1.7 — splits pending trades into incoming (I'm receiver) vs outgoing
// (I'm proposer) using ID-first matching with a legacy name fallback.
function tradesForMe() {
  const me = teamById(state.myTeamId);
  if (!me) return { incoming: [], outgoing: [], history: [] };
  const myId = me.id;
  const myName = me.name;
  const isProposer = (t) => (t.teamAId && Number(t.teamAId) === myId) || t.teamProposing === myName;
  const isReceiver = (t) => (t.teamBId && Number(t.teamBId) === myId) || t.teamReceiving === myName;
  const isMine = (t) => isProposer(t) || isReceiver(t);
  return {
    incoming: state.allTrades.filter((t) => t.status === 'Pending' && isReceiver(t)),
    outgoing: state.allTrades.filter((t) => t.status === 'Pending' && isProposer(t)),
    history:  state.allTrades.filter((t) => isMine(t) && t.status !== 'Pending'),
  };
}

// Beta 1.7 — determines the user's role in a given trade for action gating.
function roleInTradeFor(t, teamId) {
  const team = teamById(teamId);
  if (!team) return null;
  const asProposer = (t.teamAId && Number(t.teamAId) === team.id) || t.teamProposing === team.name;
  const asReceiver = (t.teamBId && Number(t.teamBId) === team.id) || t.teamReceiving === team.name;
  if (asProposer) return 'proposer';
  if (asReceiver) return 'receiver';
  return null;
}
function myRoleInTrade(t) {
  return roleInTradeFor(t, state.myTeamId);
}

// Role-scoped action button set. Proposers ONLY see Cancel; receivers see Accept/Counter/Decline.
function tradeActionButtonsHTML(role) {
  if (role === 'proposer') {
    return `<button class="btn-cancel" data-action="cancel">Cancel Offer</button>`;
  }
  if (role === 'receiver') {
    return `
      <button class="btn-accept" data-action="accept">Accept</button>
      <button class="btn-counter" data-action="counter">Counteroffer</button>
      <button class="btn-reject" data-action="reject">Decline</button>
    `;
  }
  return '';
}

function draftSummaryForMe(teamId) {
  // Beta 1.7: also compile per-year `picks[]` arrays so the UI can render an
  // itemized breakdown when a year card is expanded (green owned / blue acquired
  // / red traded), not just aggregate counts.
  const byYear = {};
  CONFIG.DRAFT_YEARS.forEach((year) => {
    let owned = 0, gained = 0, lost = 0;
    const picks = [];
    for (let round = 1; round <= CONFIG.DRAFT_ROUNDS; round++) {
      const { currentOwner, currentOwnerName, acquired } = getPickStatus(year, round, teamId);
      if (currentOwner === teamId) {
        owned++;
        picks.push({ round, kind: 'owned', origOwnerName: teamName(teamId) });
      } else {
        lost++;
        picks.push({ round, kind: 'traded', origOwnerName: teamName(teamId), currentOwnerName });
      }
      acquired.forEach((a) => {
        gained++;
        picks.push({ round, kind: 'acquired', origOwnerName: a.originalOwnerName });
      });
    }
    // Sort picks by round for a clean top-to-bottom read
    picks.sort((a, b) => a.round - b.round || (a.kind === 'owned' ? -1 : 1));
    byYear[year] = { owned, gained, lost, total: owned + gained, picks };
  });
  const total = Object.values(byYear).reduce((s, y) => s + y.total, 0);
  const gainedAll = Object.values(byYear).reduce((s, y) => s + y.gained, 0);
  const lostAll = Object.values(byYear).reduce((s, y) => s + y.lost, 0);
  return { byYear, total, gained: gainedAll, lost: lostAll };
}

// Render the itemized pick breakdown for one selected year (Beta 1.7).
function renderMyTeamDraftDetail(teamId, year) {
  const stats = draftSummaryForMe(teamId).byYear[year];
  if (!stats || !stats.picks.length) return `<div class="empty">No picks for ${year}.</div>`;
  return stats.picks.map((p) => {
    const slot = projectedPickSlot(p.origOwnerName);
    const slotLabel = slot ? `Round ${p.round} · Proj ${fmtPickLabel(p.round, slot)}` : `Round ${p.round}`;
    let badgeClass = 'owned', badgeText = 'Own', sub = 'Original pick';
    if (p.kind === 'acquired') {
      badgeClass = 'acquired'; badgeText = 'Acquired';
      sub = `From ${p.origOwnerName}`;
    } else if (p.kind === 'traded') {
      badgeClass = 'traded'; badgeText = 'Traded';
      sub = `Traded to ${p.currentOwnerName}`;
    }
    return `
      <div class="draft-detail-row draft-detail-${badgeClass}">
        <div class="draft-detail-info">
          <div class="draft-detail-slot">${escapeHtml(slotLabel)}</div>
          <div class="draft-detail-sub">${escapeHtml(sub)}</div>
        </div>
        <span class="draft-detail-badge ${badgeClass}">${badgeText}</span>
      </div>
    `;
  }).join('');
}

// Find a player anywhere on a current roster (used by Trade Regret to look up live stats)
function findPlayerAnywhere(playerId) {
  for (const t of state.teams) {
    const p = t.roster.find((r) => r.id === playerId);
    if (p) return p;
  }
  // Waivers pane players, so their cards open too
  return state.freeAgents.get(playerId) || null;
}

// Sum live actual season points for an array of trade-assets (players only — picks have no stats)
function sideActualPoints(side) {
  let total = 0;
  (side.players || []).forEach((p) => {
    const live = findPlayerAnywhere(p.id);
    const pts = live ? actualPoints(live) : null;
    if (pts != null) total += pts;
  });
  return total;
}

function renderTradeRegret(trade, perspectiveProposing = true) {
  if (trade.status !== 'Accepted') return '';
  const offered = safeParse(trade.assestsOffered) || {};
  const requested = safeParse(trade.assetsRequested) || {};
  const sentPts = sideActualPoints(offered);
  const recvPts = sideActualPoints(requested);
  // From proposing team's POV: they sent offered, received requested
  const myDelta = recvPts - sentPts;
  const winning = myDelta >= 0;
  return `
    <div class="regret-bar">
      <div class="regret-side ${sentPts < recvPts ? 'winning' : 'losing'}">
        ${escapeHtml(trade.teamReceiving)} received
        <span class="points">${recvPts.toFixed(1)}</span>
      </div>
      <div class="regret-vs">VS</div>
      <div class="regret-side ${sentPts > recvPts ? 'winning' : 'losing'}">
        ${escapeHtml(trade.teamProposing)} received
        <span class="points">${sentPts.toFixed(1)}</span>
      </div>
    </div>
    <div class="regret-net ${winning ? '' : 'lost'}">
      ${perspectiveProposing ? trade.teamProposing : trade.teamReceiving}
      is ${winning ? 'UP' : 'DOWN'}
      <b>${(Math.abs(myDelta)).toFixed(1)}</b> NET PTS
    </div>
  `;
}

function renderHistoryCard(trade) {
  const offered = safeParse(trade.assestsOffered) || {};
  const requested = safeParse(trade.assetsRequested) || {};
  const summarize = (side) => {
    const players = (side.players || []).map((p) => p.name);
    const picks = (side.picks || []).map((p) => `${p.year} R${p.round}`);
    const items = [...players, ...picks];
    return items.length ? items.join(', ') : 'nothing';
  };
  const cls = trade.status.toLowerCase();
  return `
    <div class="history-card ${cls}">
      <div class="history-header">
        <div class="history-teams">${escapeHtml(trade.teamProposing)} <span style="color:var(--text-mute)">↔</span> ${escapeHtml(trade.teamReceiving)}</div>
        <span class="history-badge ${cls}">${escapeHtml(trade.status)}</span>
      </div>
      <div class="history-assets">
        <b>${escapeHtml(trade.teamProposing)}</b> sent: ${escapeHtml(summarize(offered))}<br>
        <b>${escapeHtml(trade.teamReceiving)}</b> sent: ${escapeHtml(summarize(requested))}
      </div>
      ${renderTradeRegret(trade)}
      ${trade.status === 'Accepted' ? rxBar('trade', trade.tradeId) : ''}
    </div>
  `;
}

/* ----------------------- My Team Interest Alerts ----------------------- */
// For each of my players that someone else has flagged as Interested, show a tiny alert card.
function renderMyInterestAlerts(team) {
  const myPlayerIds = new Set(team.roster.map((p) => String(p.id)));
  const alerts = liveTradeBlock()
    .filter((e) => myPlayerIds.has(String(e.playerId)) && String(e.ownerTeamId) === String(team.id))
    .map((e) => {
      // Skip my own team: interest I marked before trading for the player is stale.
      const ids = (safeParse(e.interestedTeamIds) || []).map((x) => parseInt(x, 10)).filter((id) => String(id) !== String(team.id));
      const names = ids.map((id) => teamName(id)).filter(Boolean);
      return { entry: e, interestedNames: names };
    })
    .filter((a) => a.interestedNames.length);

  if (!alerts.length) return '';

  return `
    <div class="myteam-section">
      <div class="myteam-section-header">
        <h3>⚡ Interest Alerts</h3>
        <span class="count attn">${alerts.length}</span>
      </div>
      ${alerts.map((a) => `
        <div class="interest-alert">
          <div>
            <div class="player">${escapeHtml(a.entry.playerName)} <span style="color:var(--text-mute);font-weight:600;">· ${escapeHtml(a.entry.playerPos)}</span></div>
            <div class="who">${escapeHtml(a.interestedNames.join(', '))} ${a.interestedNames.length === 1 ? 'is' : 'are'} interested</div>
          </div>
          <span class="count">${a.interestedNames.length}</span>
        </div>
      `).join('')}
    </div>
  `;
}

// The old My Team page is gone (Beta 1.37). Offers and interest alerts live on
// Trades, the roster and picks on Rosters, team and commissioner tools in
// Settings. Callers that used to redraw it now redraw Research's open pane.
function renderMyTeam() {
  if (typeof rsShow === 'function' && $('#view-myteam').classList.contains('active')) rsShow();
}

/* -------- Commissioner Docs Modal (V2.6) -------- */
function openCommishDocsModal() {
  const modal = $('#commish-docs-modal');
  if (!modal) return;
  modal.hidden = false;
  const close = () => { modal.hidden = true; };
  $('#commish-docs-close').onclick = close;
  // Click-outside (background overlay) also closes
  modal.onclick = (e) => { if (e.target === modal) close(); };
}

/* ----------------------- Commissioner Dashboard ----------------------- */

const commishState = { filter: 'all' };

async function openCommishDashboard() {
  if (!isCommish()) return;
  $('#commish-modal').hidden = false;
  $('#commish-close').onclick = () => { $('#commish-modal').hidden = true; };
  await loadAllTrades();
  renderCommishDashboard();
}

function renderCommishDashboard() {
  const el = $('#commish-content');
  const all = state.allTrades;
  const counts = {
    pending: all.filter((t) => t.status === 'Pending').length,
    accepted: all.filter((t) => t.status === 'Accepted').length,
    rejected: all.filter((t) => t.status === 'Rejected').length,
  };

  const filtered = commishState.filter === 'all'
    ? all
    : all.filter((t) => t.status.toLowerCase() === commishState.filter);

  el.innerHTML = `
    <div class="commish-stats">
      <div class="commish-stat pending">
        <div class="num">${counts.pending}</div>
        <div class="label">Pending</div>
      </div>
      <div class="commish-stat accepted">
        <div class="num">${counts.accepted}</div>
        <div class="label">Accepted</div>
      </div>
      <div class="commish-stat rejected">
        <div class="num">${counts.rejected}</div>
        <div class="label">Rejected</div>
      </div>
    </div>

    <div class="commish-filter">
      ${['all', 'pending', 'accepted', 'rejected'].map((f) => `
        <button class="commish-filter-btn ${commishState.filter === f ? 'active' : ''}" data-filter="${f}">${f}</button>
      `).join('')}
    </div>

    ${filtered.length ? filtered.map(renderCommishTrade).join('') : empty('No trades in this view')}
  `;

  $$('.commish-filter-btn').forEach((btn) => {
    btn.onclick = () => {
      commishState.filter = btn.dataset.filter;
      renderCommishDashboard();
    };
  });

  el.querySelectorAll('.commish-btn').forEach((btn) => {
    btn.onclick = () => handleCommishAction(btn);
  });
}

function renderCommishTrade(t) {
  const offered = safeParse(t.assestsOffered) || {};
  const requested = safeParse(t.assetsRequested) || {};
  const summarize = (side) => {
    const items = [
      ...(side.players || []).map((p) => p.name),
      ...(side.picks || []).map((p) => `${p.year} R${p.round}`),
    ];
    return items.length ? items.join(', ') : 'nothing';
  };
  const status = (t.status || 'Pending').toLowerCase();

  return `
    <div class="commish-trade ${status}" data-trade-id="${escapeHtml(t.tradeId || '')}">
      <div class="commish-trade-header">
        <div class="commish-trade-teams">${escapeHtml(t.teamProposing)} ↔ ${escapeHtml(t.teamReceiving)}</div>
        <span class="history-badge ${status}">${escapeHtml(t.status)}</span>
      </div>
      <div class="commish-trade-meta">
        <b>${escapeHtml(t.teamProposing)}</b> sent: ${escapeHtml(summarize(offered))}<br>
        <b>${escapeHtml(t.teamReceiving)}</b> sent: ${escapeHtml(summarize(requested))}
      </div>
      ${typeof tcGradeHTML === 'function' ? tcGradeHTML(t) : ''}
      <div class="commish-actions">
        ${status !== 'accepted' ? `<button class="commish-btn" data-cmd="accept">Force Accept</button>` : ''}
        ${status !== 'rejected' ? `<button class="commish-btn" data-cmd="reject">Force Reject</button>` : ''}
        ${status !== 'pending' ? `<button class="commish-btn" data-cmd="reopen">Reopen</button>` : ''}
        <button class="commish-btn danger" data-cmd="delete">Delete</button>
      </div>
    </div>
  `;
}

async function handleCommishAction(btn) {
  const card = btn.closest('.commish-trade');
  const tradeId = card.dataset.tradeId;
  const cmd = btn.dataset.cmd;
  if (!tradeId) return;

  if (cmd === 'delete' && !confirm('Permanently delete this trade?')) return;

  btn.disabled = true;
  try {
    if (cmd === 'delete') {
      await deleteTrade(tradeId);
      toast('Trade deleted', 'success');
    } else {
      const map = { accept: 'Accepted', reject: 'Rejected', reopen: 'Pending' };
      const trade = state.allTrades.find((x) => x.tradeId === tradeId);
      if (cmd === 'accept' && trade && !(await checkTradePicks(trade, true))) { btn.disabled = false; return; }
      await updateTradeStatus(tradeId, map[cmd]);
      if (cmd === 'accept' && trade) await applyTradeToDraftPicks(trade);
      toast(`Trade ${map[cmd]}`, 'success');
    }
    await loadAllTrades();
    renderCommishDashboard();
  } catch (err) {
    console.error(err);
    toast('Action failed', 'error');
    btn.disabled = false;
  }
}

/* -------- Counteroffer engine (Beta 1.7) --------
 * A counteroffer marks the original trade 'Countered' (so it stops lingering as
 * Pending) and opens the Trade Desk with the assets FLIPPED — what they wanted
 * from me now sits on my side, what they were offering now sits on their side —
 * ready for me to tweak before hitting Submit as a fresh proposal.
 */
async function handleCounteroffer(trade) {
  try {
    await updateTradeStatus(trade.tradeId, 'Countered');
  } catch (err) {
    console.error('Failed to mark original as Countered:', err);
    toast('Could not start counteroffer', 'error');
    return;
  }
  const offered = safeParse(trade.assestsOffered) || {};
  const requested = safeParse(trade.assetsRequested) || {};
  const originalProposerId = (trade.teamAId && Number(trade.teamAId)) || teamByName(trade.teamProposing)?.id || offered.teamId;
  const originalReceiverId = (trade.teamBId && Number(trade.teamBId)) || teamByName(trade.teamReceiving)?.id || requested.teamId;

  // Flip: user (original receiver) becomes side A; original proposer becomes side B.
  // Side A's assets = what THEY originally asked from ME (requested). Side B's assets = what THEY were offering (offered).
  state.tradePrefill = {
    teamA: originalReceiverId,
    teamB: originalProposerId,
    aPlayerIds: (requested.players || []).map((p) => p.id),
    aPicks: requested.picks || [],
    bPlayerIds: (offered.players || []).map((p) => p.id),
    bPicks: offered.picks || [],
    counterOf: trade.tradeId,
  };
  await loadAllTrades();
  toast('Counteroffer started — tweak the assets and hit Submit', 'success');
  setView('trades');
}

/* ----------------------- Theme ----------------------- */

function setTheme(t) {
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem('theme', t); } catch (err) { /* storage blocked */ }
}

function initTheme() {
  const saved = localStorage.getItem('theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);
}

/* ----------------------- Layout: Classic / Compact / Simple -----------------------
 * Compact lives in compact.css and Simple in simple.css (+ simple.js), each scoped to
 * html[data-density="..."].
 * Classic is the default. The gear (or the W logo) opens the Settings sheet:
 * team, layout, colors, notifications, commissioner tools. All per device.
 * Beta 1.35: devices that never picked a layout get the sheet once on launch.
 * ------------------------------------------------------------------ */

const DEFAULT_DENSITY = 'classic';
// Compact came back in 1.37.1. Devices that saved it never lost it (initDensity only fell back in memory).
const DENSITIES = [
  { key: 'classic', title: 'Classic', sub: 'Everything, full detail' },
  { key: 'compact', title: 'Compact', sub: 'Same features, tighter' },
  { key: 'simple', title: 'Simple', sub: 'Bigger text, just the basics' },
];
// Screens Simple leaves out (sections marked simple in SECTIONS stay).
const SIMPLE_HIDDEN_VIEWS = ['myteam'];

function isSimple() {
  return document.documentElement.getAttribute('data-density') === 'simple';
}

function setDensity(d) {
  const prev = document.documentElement.getAttribute('data-density');
  document.documentElement.setAttribute('data-density', d);
  try { localStorage.setItem('density', d); } catch (err) { /* storage blocked */ }
  if (prev === d) return;
  // Re-enter the current tab so layout-specific rendering (Simple trades,
  // hidden tabs) catches up. Screens Simple hides fall back to Home.
  const current = document.body.dataset.theme;
  if (current && VIEW_ORDER.includes(current)) setView(current);
}

function initDensity() {
  let saved = null;
  try { saved = localStorage.getItem('density'); } catch (err) { /* storage blocked */ }
  if (!DENSITIES.some((d) => d.key === saved)) saved = null;
  document.documentElement.setAttribute('data-density', saved || DEFAULT_DENSITY);
  $('#settings-btn')?.addEventListener('click', () => openDisplaySheet());
  const logo = $('.logo-dot');
  if (logo) {
    logo.setAttribute('role', 'button');
    logo.setAttribute('tabindex', '0');
    logo.setAttribute('aria-label', 'Settings');
    logo.onclick = () => openDisplaySheet();
    logo.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDisplaySheet(); } };
  }
  const sheet = $('#display-sheet');
  if (sheet) {
    const close = () => { sheet.hidden = true; };
    $('#display-close').onclick = close;
    sheet.onclick = (e) => {
      if (e.target === sheet) { close(); return; }
      const opt = e.target.closest('[data-density-opt]');
      if (opt) { setDensity(opt.dataset.densityOpt); renderDisplaySheet(); return; }
      const th = e.target.closest('[data-theme-opt]');
      const share = e.target.closest('[data-usage-switch]');
      if (share) { usageSet(share.checked); return; }
      if (th) { setTheme(th.dataset.themeOpt); renderDisplaySheet(); return; }
      if (e.target.closest('[data-display-team]')) { close(); showTeamPicker(); return; }
      if (e.target.closest('[data-open-patch-notes]')) { close(); return; } // the document handler opens them
      const tool = e.target.closest('[data-settings]')?.dataset.settings;
      if (tool) {
        close();
        if (tool === 'push' && typeof pushOpen === 'function') pushOpen();
        if (tool === 'commish') openCommishDashboard();
        if (tool === 'press') $('#press-room-trigger')?.click();
        if (tool === 'docs') openCommishDocsModal();
        return;
      }
      if (e.target.closest('[data-display-done]')) close();
    };
  }
  // "Switch to full app" link at the bottom of Simple's Home
  $('#simple-switch')?.addEventListener('click', () => openDisplaySheet());
}

function renderDisplaySheet() {
  const body = $('#display-body');
  if (!body) return;
  const density = document.documentElement.getAttribute('data-density') || DEFAULT_DENSITY;
  const theme = document.documentElement.getAttribute('data-theme') || 'dark';
  const me = state.myTeamId ? teamById(state.myTeamId) : null;
  body.innerHTML = `
    <div class="ds-h">Layout</div>
    <div class="ds-options" role="radiogroup" aria-label="Layout">
      ${DENSITIES.map((d) => `
        <button type="button" class="ds-opt ds-opt-${d.key} ${d.key === density ? 'on' : ''}" role="radio"
                aria-checked="${d.key === density}" data-density-opt="${d.key}">
          <span class="ds-radio" aria-hidden="true"></span>
          <span class="ds-opt-text">
            <span class="ds-opt-title">${d.title}</span>
            <span class="ds-opt-sub">${d.sub}</span>
          </span>
        </button>`).join('')}
    </div>
    <div class="ds-h">Colors</div>
    <div class="segmented ds-theme" role="radiogroup" aria-label="Colors">
      <button type="button" class="seg-btn ${theme === 'dark' ? 'active' : ''}" role="radio" aria-checked="${theme === 'dark'}" data-theme-opt="dark">Dark</button>
      <button type="button" class="seg-btn ${theme === 'light' ? 'active' : ''}" role="radio" aria-checked="${theme === 'light'}" data-theme-opt="light">Light</button>
    </div>
    <div class="ds-h">Your team</div>
    <button type="button" class="modal-team-btn ds-team" data-display-team>
      <span>
        <div>${me ? escapeHtml(me.name) : 'Pick your team'}</div>
        ${me ? `<div class="owner">${escapeHtml(me.owner || '')}</div>` : ''}
      </span>
      <span class="arrow">Change →</span>
    </button>
    ${typeof PUSH !== 'undefined' && PUSH.on ? `
    <div class="ds-h">Notifications</div>
    <button type="button" class="modal-team-btn ds-team" data-settings="push">
      <span><div>${PUSH.subscribed ? 'On for this device' : 'Off for this device'}</div><div class="owner">Pick what pings you</div></span>
      <span class="arrow">Open →</span>
    </button>` : ''}
    ${isCommish() ? `
    <div class="ds-h">Commissioner</div>
    <div class="ds-tools">
      <button type="button" class="btn-ghost" data-settings="commish">★ Trade tools</button>
      <button type="button" class="btn-ghost" data-settings="press">📰 Press Room</button>
      <button type="button" class="btn-ghost" data-settings="docs">📚 Docs</button>
    </div>` : ''}
    <div class="ds-h">Privacy</div>
    <label class="push-row ds-usage"><div class="push-label">Count how I use the app<small>Which screens and buttons, by team. Never what you write. <a href="privacy.html" target="_blank" rel="noopener">Details</a></small></div>
      <input type="checkbox" class="push-switch" data-usage-switch ${usageOn() ? 'checked' : ''}></label>
    <div class="ds-h">About</div>
    <button type="button" class="patch-notes-btn" data-open-patch-notes>📜 Patch Notes · Beta ${escapeHtml(BUILD_ID)}</button>
    <button type="button" class="btn-primary ds-done" data-display-done>Done</button>`;
}

function openDisplaySheet(opts = {}) {
  const sheet = $('#display-sheet');
  if (!sheet) return;
  $('#display-title').textContent = opts.firstRun ? 'How should the app look?' : 'Settings';
  $('#display-sub').textContent = opts.firstRun
    ? 'Simple has bigger text and just the basics. You can change this any time from the gear at the top.'
    : 'Your team, how the app looks, and notifications on this device.';
  renderDisplaySheet();
  sheet.hidden = false;
}

// One-time layout prompt for devices that never picked one. Waits until the
// team picker is out of the way; called after boot and on
// every tab change until it has shown once.
function maybePromptLayout() {
  try {
    if (localStorage.getItem('density') || localStorage.getItem('layoutPrompted')) return;
  } catch (err) { return; }
  if (!state.myTeamId) return;
  if ($$('.modal-overlay').some((m) => !m.hidden)) return;
  try { localStorage.setItem('layoutPrompted', '1'); } catch (err) { /* storage blocked */ }
  openDisplaySheet({ firstRun: true });
}

/* ----------------------- Navigation ----------------------- */

/* Five tabs. A "view" is one screen (#view-…); Matchup and Home are one view each,
 * the others hold several, picked from the section bar. To move a section to
 * another tab, move its line here: nothing else depends on where it sits.
 *   view   which #view-… to show
 *   mode   Rosters: 'teams' | 'waivers'      ts  Trades sub-tab (tradeTab)
 *   rs     Research pane (research.js)       simple  also shown in Simple layout */
const TAB_TITLES = { home: 'HOME', team: 'MY TEAM', matchup: 'MATCHUP', trades: 'TRADES', league: 'LEAGUE' };
const SECTIONS = {
  team: [
    { id: 'roster', label: 'Roster', view: 'rosters', mode: 'teams', simple: true },
    { id: 'waivers', label: 'Waivers', view: 'rosters', mode: 'waivers' },
    { id: 'outlook', label: 'Outlook', view: 'myteam', rs: 'outlook' },
    { id: 'plan', label: 'Plan', view: 'myteam', rs: 'moves' },
    { id: 'watch', label: 'Watch', view: 'myteam', rs: 'watch' },
    { id: 'news', label: 'News', view: 'myteam', rs: 'news' },
  ],
  trades: [
    { id: 'offers', label: 'Offers', view: 'trades', ts: 'offers' },
    { id: 'find', label: 'Find', view: 'trades', ts: 'find' },
    { id: 'build', label: 'Build', view: 'trades', ts: 'build' },
    { id: 'feed', label: 'Feed', view: 'trades', ts: 'feed' },
    { id: 'market', label: 'Market', view: 'myteam', rs: 'market' },
    { id: 'edge', label: 'Edge', view: 'myteam', rs: 'edge' },
  ],
  league: [
    { id: 'standings', label: 'Standings', view: 'standings', simple: true },
    { id: 'draft', label: 'Draft Board', view: 'draft', simple: true },
    { id: 'activity', label: 'Activity', view: 'activity', simple: true },
    { id: 'vault', label: 'Vault', view: 'vault', simple: true },
    { id: 'map', label: 'Team Map', view: 'myteam', rs: 'league' },
  ],
};
const VIEW_ORDER = ['home', 'rosters', 'myteam', 'matchup', 'trades', 'standings', 'draft', 'activity', 'vault'];
const LIVE_VIEWS = ['home', 'matchup', 'standings']; // screens the live poll keeps fresh

const NAV = { last: {}, dots: {} }; // last section per tab this visit; what's new per section

const tabSections = (tab) => (SECTIONS[tab] || []).filter((s) => s.simple || !isSimple());

// Where the open screen sits: { tab, id }. id is null when the tab has no sections.
function currentSpot() {
  const view = document.body.dataset.theme;
  const rs = typeof RS !== 'undefined' ? RS.sub : 'outlook';
  for (const [tab, list] of Object.entries(SECTIONS)) {
    const hit = list.find((s) => s.view === view && (!s.mode || s.mode === state.rosterMode)
      && (!s.ts || s.ts === (state.tradeTab || 'offers')) && (!s.rs || s.rs === rs));
    if (hit) return { tab, id: hit.id };
  }
  return { tab: TAB_TITLES[view] ? view : 'home', id: null };
}

// Slide the line under the top tabs to the open one. `jump` skips the slide (first draw, rotation).
function moveTabLine(tab, jump) {
  const line = $('.tab-line');
  const btn = $(`.nav-btn[data-tab="${tab}"]`);
  if (!line || !btn) return;
  if (jump) line.style.transition = 'none';
  line.style.transform = `translateX(${btn.offsetLeft}px) scaleX(${btn.offsetWidth / 100})`;
  if (jump) { void line.offsetWidth; line.style.transition = ''; }
}

// Redraw the title, top tabs, section bar and "new" dots for the open screen.
function renderNav() {
  const { tab, id } = currentSpot();
  const moved = NAV.tab !== tab || NAV.id !== id;
  NAV.tab = tab;
  NAV.id = id;
  if (id) NAV.last[tab] = id;
  document.body.dataset.tab = tab;
  $('#view-title').textContent = TAB_TITLES[tab];
  $$('.nav-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
    b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false');
    b.classList.toggle('has-new', (SECTIONS[b.dataset.tab] || []).some((s) => NAV.dots[s.id]));
  });
  if (moved) moveTabLine(tab);
  const bar = $('#section-bar');
  const list = tabSections(tab);
  bar.hidden = list.length < 2;
  bar.innerHTML = bar.hidden ? '' : list.map((s) => `
    <button type="button" class="sec-btn ${s.id === id ? 'on' : ''}" data-section="${s.id}" aria-current="${s.id === id ? 'true' : 'false'}">${s.label}${
  NAV.dots[s.id] ? (typeof NAV.dots[s.id] === 'number' ? `<span class="seg-count">${NAV.dots[s.id]}</span>` : '<i class="sec-dot" aria-label="new"></i>') : ''}</button>`).join('');
  const on = $('.sec-btn.on', bar);
  if (on && moved) bar.scrollLeft = on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;
}

// Mark a section as having something new: a number shows as a count, true as a dot.
function setNavDot(section, value) {
  if (NAV.dots[section] === value) return;
  NAV.dots[section] = value;
  renderNav();
}

function openSection(tab, id) {
  const s = tabSections(tab).find((x) => x.id === id);
  if (!s) { setView(tab === 'team' ? 'rosters' : tab === 'league' ? 'standings' : tab); return; }
  if (s.rs) { rsGo(s.rs); return; }
  if (s.mode) {
    setRosterMode(s.mode);
    if (s.mode === 'teams' && state.myTeamId && state.teams.length) { // "Roster" is mine; browse others from the pills
      state.selectedRosterTeamId = state.myTeamId;
      renderRosterPills();
      renderRoster();
    }
  }
  setView(s.view);
  if (s.ts) tradeTab(s.ts); // after setView, which picks a sub-tab of its own
}

// Top tab: back to the section I last used there. Tap it again for the first one.
function openTab(tab) {
  const list = tabSections(tab);
  if (!list.length) { setView(tab); return; }
  if (NAV.tab === tab) { openSection(tab, list[0].id); return; }
  if (tab === 'trades' && tradesForMe().incoming.length) { openSection(tab, 'offers'); return; }
  openSection(tab, list.some((s) => s.id === NAV.last[tab]) ? NAV.last[tab] : list[0].id);
}

function flashAmbientBar() {
  const bar = $('#ambient-bar');
  if (!bar) return;
  bar.classList.remove('flash');
  // Force reflow so the class re-add re-triggers the keyframe
  void bar.offsetWidth;
  bar.classList.add('flash');
}

function setView(name) {
  // Simple layout has no Research panes (push links included).
  if (isSimple() && SIMPLE_HIDDEN_VIEWS.includes(name)) name = 'home';
  const oldName = document.body.dataset.theme;
  const oldIdx = VIEW_ORDER.indexOf(oldName);
  const newIdx = VIEW_ORDER.indexOf(name);
  const direction = (oldIdx >= 0 && newIdx >= 0 && newIdx < oldIdx) ? 'slide-from-left' : 'slide-from-right';

  // Prep the incoming view's start position so the spring eases into place
  const incoming = $(`#view-${name}`);
  if (incoming && oldName !== name) {
    incoming.classList.add(direction);
    // Two RAFs: first paints the start pos, second lets the transition kick in
    requestAnimationFrame(() => requestAnimationFrame(() => incoming.classList.remove(direction)));
  }

  $$('.view').forEach((v) => v.classList.remove('active'));
  $(`#view-${name}`).classList.add('active');
  document.body.dataset.theme = name;
  flashAmbientBar();
  // Scroll-to-top so the new view always starts at its header
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });

  // Returning to Standings: the chart sits in a fixed-size slot now, so just
  // re-measure it once the slide settles. Rebuilding it here made the chart
  // blink out and redraw on every visit.
  if (name === 'standings') {
    setTimeout(() => (_luckChart ? _luckChart.resize() : renderScheduleLuckChart()), 300);
  }

  // Resize the rest of Chart.js instances after the slide settles
  setTimeout(() => {
    if (name === 'draft') _stealsChart?.resize();
    if (name === 'vault') {
      [_arcChart, _alltimeLuckChart, _volatilityChart, _allplayChart, _dnaChart, _posChart].forEach((c) => c && c.resize && c.resize());
    }
  }, 580);
  // Trades, Research and the Vault count the sub-tab that opens instead.
  if (!['trades', 'myteam', 'vault'].includes(name)) track('screen', name === 'rosters' && state.rosterMode === 'waivers' ? 'waivers' : name);
  if (name === 'home') openHome();
  if (name === 'trades') {
    enterTradeTabs();
    // Beta 1.5: refresh the identity lock on every tab entry so team switches propagate instantly
    populateTradeTeamSelects();
    loadAllTrades().then(() => {
      renderPendingTrades();
      if (typeof tcRenderTradeFeed === 'function') tcRenderTradeFeed();
    });
    loadTradeBlock().then(renderTradeBlockSection);
    wireTradeSearch();
    // Simple layout: offers + step-by-step flow (simple.js). Reads any prefill first.
    if (typeof smEnterTrades === 'function') smEnterTrades();
    // Apply any prefill from "Trade For" navigation
    setTimeout(applyTradePrefill, 50);
    // Trade calculator: values, live meter, finder (trade-calc.js)
    if (typeof tcInitTradesView === 'function') tcInitTradesView();
  }
  if (name === 'myteam') {
    if (typeof rsInit === 'function') rsInit(); // Research panes (research.js)
    loadTradeBlock(); // refresh for badges
  }
  if (name === 'rosters') {
    loadTradeBlock().then(renderRoster);
    wireRosterSearch();
    wireWaiverSearch();
    // Simple has no Waivers section: always show the team rosters.
    if (isSimple()) setRosterMode('teams');
    else if (state.rosterMode === 'waivers') showWaivers();
  }
  if (name === 'vault') initVaultView();
  if (name === 'draft') initDraftView();
  if (name === 'activity' && typeof actOpen === 'function') actOpen();
  renderNav();
  setTimeout(maybePromptLayout, 600);
}

// Notifications sent before the five tabs still say standings (scores, newsletter)
// and myteam (the briefing). Both live on Home now.
function openFromLink(view) {
  const name = { standings: 'home', myteam: 'home' }[view] || view;
  if (VIEW_ORDER.includes(name) && name !== document.body.dataset.theme) setView(name);
}

// ?view=trades etc. (tapped push notifications): open that tab, then tidy the URL.
function openDeepLinkView() {
  const params = new URLSearchParams(location.search);
  const view = params.get('view');
  if (!view) return;
  track('push');
  openFromLink(view);
  params.delete('view');
  history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : '') + location.hash);
}

function wireNavigation() {
  $$('.nav-btn').forEach((btn) => { btn.onclick = () => openTab(btn.dataset.tab); });
  if (window.ResizeObserver) new ResizeObserver(() => moveTabLine(NAV.tab || 'home', true)).observe($('.top-tabs'));
  $('#section-bar').onclick = (e) => {
    const btn = e.target.closest('[data-section]');
    if (btn) openSection(NAV.tab, btn.dataset.section);
  };
}

/* ----------------------- Boot ----------------------- */

// Cheap fingerprint of everything the Standings page shows.
// The scoreboard redraws when any of these change: scores, projections,
// win%, open box scores, or NFL game clocks.
function scoresSignature() {
  return JSON.stringify([state.matchups, state.nflGames, state.boxscores[state.currentWeek]?.byTeam || null, [...state.expandedMatchups], state.fsKey]);
}

/* Live poll. Only runs while the app is visible on Home, Matchup or Standings (or the
 * full-screen matchup is open), so it never steps on Trade Desk / Vault work.
 *  - NFL games on: every 15s, using the light scores feed (or the open box
 *    score, which carries the same totals). The ~7 MB full league load runs
 *    every 2 minutes for records and rosters.
 *  - No games on: once a minute, a full load, so the poll notices kickoff. */
let livePollTimer = null;
let livePollBusy = false;
async function livePollTick() {
  clearTimeout(livePollTimer);
  if (livePollBusy) return;
  livePollBusy = true;
  let delay = 60000;
  try {
    const watching = document.visibilityState === 'visible'
      && (LIVE_VIEWS.includes(document.body.dataset.theme) || state.fsKey);
    if (watching) {
      await loadNflGames();
      const live = anyNflLive();
      if (live) delay = 15000;
      const fullDue = Date.now() - (state.lastFullLoad || 0) >= (live ? 120000 : 55000);
      if (fullDue) await loadLeagueData(true);
      const boxOpen = await refreshOpenBoxscores();
      if (!fullDue && !boxOpen) await loadLiveScores();
      recordWinProbs();
      noteChanges();
      const sig = standingsSignature();
      if (sig !== state.standingsSig) {
        state.standingsSig = sig;
        renderStandings();
        renderScheduleLuckChart();
      }
      const scoresSig = scoresSignature();
      if (scoresSig !== state.scoresSig) {
        state.scoresSig = scoresSig;
        renderScores();
      }
      renderClinchScenarios(); // no-op unless records or win odds changed
      if (typeof lpRefreshMatchups === 'function') lpRefreshMatchups();
    }
  } catch (err) {
    console.warn('Live poll failed:', err);
  } finally {
    livePollBusy = false;
    livePollTimer = setTimeout(livePollTick, delay);
  }
}

function standingsSignature() {
  return JSON.stringify([
    state.teams.map((t) => [t.id, t.wins, t.losses, t.ties, t.pf, t.pa, t.name, t.logo]),
    state.matchups.map((m) => [m.home.teamId, m.home.score, m.away.teamId, m.away.score, m.winner]),
  ]);
}

async function boot() {
  checkForAppUpdates(); // not awaited; early, so a stale page reloads before it fills in
  loadMyTeamId();
  track('open');
  track('screen', 'home');
  initTheme();
  initDensity();
  wireNavigation();
  document.body.dataset.theme = 'home';
  renderNav();
  openDeepLinkView();
  $('#standings-content').innerHTML = skeletonRows(8);
  $('#scores-content').innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton skel-match"></div>').join('');
  renderFrontPageSkeleton();
  wireClinchCard();
  // The story doesn't depend on ESPN, so fetch it alongside instead of after.
  fetchFrontPageRows().then(renderFrontPage);

  // Beta 1.12: weekly history + trade values load alongside ESPN so the first
  // render already has full-season PPG and value chips. trade-calc.js loads after
  // this file, so wait for the DOM before calling into it.
  const domReady = document.readyState === 'loading'
    ? new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }))
    : Promise.resolve();
  const [ok] = await Promise.all([
    loadLeagueData(),
    loadWeeklyHistory(),
    fetchJSON('./data/team-aliases.json').then((a) => { state.teamAliases = a || {}; }).catch(() => {}),
    loadLogoIndex(),
    domReady.then(() => (typeof tcLoad === 'function' ? tcLoad() : null)),
  ]);
  if (ok) {
    renderStandings();
    renderScores();
    renderClinchScenarios();
    if (typeof renderWrappedCard === 'function') renderWrappedCard();
    renderPollCard();
    renderTodos();
    renderBriefing();
    renderScheduleLuckChart();
    state.standingsSig = standingsSignature();
    state.scoresSig = scoresSignature();
    if (state.teams.length) {
      const defaultId = state.myTeamId || state.teams[0].id;
      state.selectedRosterTeamId = defaultId;
      state.selectedDraftTeamId = defaultId;
      renderRosterPills();
      renderRoster();
    }
    populateTradeTeamSelects();

    // First-launch: prompt for team identity once ESPN data is loaded
    if (!state.myTeamId && state.teams.length) {
      setTimeout(showTeamPicker, 400);
    }
    // ...then (once) ask how the app should look.
    setTimeout(maybePromptLayout, 1500);

    // Live scoring: see livePollTick(). Pull game clocks right away so the
    // cards show who's playing without waiting for the first tick.
    Promise.all([loadNflGames(), loadOppRanks()]).then(([ok]) => {
      if (!ok) return;
      recordWinProbs();
      noteChanges();
      state.scoresSig = scoresSignature();
      renderScores();
      renderLineupCards();
      if (state.selectedRosterTeamId !== state.myTeamId) renderRoster();
      renderTradeBlockSection();
      if (state.freeAgents.size) renderWaivers();
    });
    livePollTimer = setTimeout(livePollTick, 15000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (state.fsKey) requestWakeLock(); // the OS drops the lock when the app is hidden
      livePollTick();
    });
  } else {
    $('#standings-content').innerHTML = empty('ESPN data unavailable.') + miniGameOffer("Can't reach ESPN right now.");
  }

  loadAllTrades();
  loadDraftPicks();
  loadTradeBlock();
  wirePressRoom();
}

// Fetch version.json past every cache and let update-check.js decide: announce a
// new release once in a small banner, or reload once if this page is running old code.
async function checkForAppUpdates() {
  try {
    const res = await fetch('./version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return;
    const latest = (await res.json())?.version;
    const action = UpdateCheck.decide({
      running: BUILD_ID,
      latest,
      seen: localStorage.getItem('app_version'),
      reloadedFor: sessionStorage.getItem('reloaded_for'),
    });
    if (action === 'none') return;
    if (action === 'reload') {
      sessionStorage.setItem('reloaded_for', latest); // first, so it can never loop
      window.location.reload();
      return;
    }
    localStorage.setItem('app_version', latest); // first, so the banner shows only once
    if (action === 'banner') showUpdateBanner(latest);
  } catch (err) {
    console.warn('Update check failed:', err);
  }
}

function showUpdateBanner(version) {
  const bar = document.createElement('div');
  bar.id = 'update-banner';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `
    <span>Updated to v${escapeHtml(version)}</span>
    <button type="button" class="update-banner-notes" data-open-patch-notes>What's new</button>
    <button type="button" class="mg-x" aria-label="Close">✕</button>`;
  // Either button closes it; the document handler opens the notes.
  bar.addEventListener('click', (e) => { if (e.target.closest('button')) bar.remove(); });
  document.body.appendChild(bar);
}

/* ----------------------- Patch Notes history ----------------------- */

// Every release with its date, newest first. data/changelog.json is rebuilt
// from git history by the daily data job; version.json fills in a release
// that shipped since the last rebuild.
async function openPatchNotes() {
  let modal = $('#patch-notes-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.className = 'modal-overlay';
    modal.id = 'patch-notes-modal';
    modal.innerHTML = `
      <div class="modal modal-lg">
        <div class="modal-header">
          <button class="modal-close" aria-label="Close">×</button>
          <h2>📜 Patch Notes</h2>
          <p>Every update to the Woodson Clan app, newest first.</p>
        </div>
        <div class="modal-body patch-notes-body"></div>
      </div>`;
    document.body.appendChild(modal);
    modal.querySelector('.modal-close').onclick = () => { modal.hidden = true; };
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.hidden = true; });
  }
  // Above every other sheet.
  modal.style.zIndex = '10001';
  const body = modal.querySelector('.patch-notes-body');
  body.innerHTML = loading('Loading patch notes...');
  modal.hidden = false;
  try {
    const [log, latest] = await Promise.all([
      fetchJSON(`./data/changelog.json?t=${Date.now()}`).catch(() => ({ entries: [] })),
      fetchJSON(`./version.json?t=${Date.now()}`).catch(() => null),
    ]);
    const entries = (log.entries || []).slice();
    if (latest?.version && !entries.some((e) => e.version === latest.version)) {
      entries.unshift({ version: latest.version, title: latest.title, date: null, notes: Array.isArray(latest.notes) ? latest.notes : [latest.notes].filter(Boolean) });
    }
    if (!entries.length) { body.innerHTML = empty('No patch notes yet.'); return; }
    const fmtDate = (d) => (d ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Just released');
    body.innerHTML = entries.map((e, i) => `
      <details class="patch-entry" ${i === 0 ? 'open' : ''}>
        <summary>
          <span class="patch-ver">v${escapeHtml(e.version)}${e.version === BUILD_ID ? ' <span class="patch-current">You have this</span>' : ''}</span>
          <span class="patch-title">${escapeHtml(String(e.title || '').replace(/^Beta [\d.]+ - /, ''))}</span>
          <span class="patch-date">${fmtDate(e.date)}</span>
        </summary>
        <ul>${(e.notes || []).map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>
      </details>`).join('');
  } catch (err) {
    console.warn('Patch notes failed:', err);
    body.innerHTML = empty('Could not load patch notes.');
  }
}

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-open-patch-notes]')) { e.preventDefault(); openPatchNotes(); }
});

/* ===========================================================
 *  V2.1 ADDITIONS — Storyline badges, Consistency, Matchmaker,
 *  Front Page, Press Room (Anthropic)
 * =========================================================== */

/* -------- Storyline badges (per team) -------- */

// Compute current-season win streak from state.matchups isn't enough — we don't have full schedule
// in current loaded data. Use record-derived approximation: if wins >= 3 AND no losses yet → 3-streak.
// In-season this approximates well; truly accurate streaks require full schedule.
function storylineBadgesFor(team) {
  const badges = [];

  // 📈 Red Hot — 3+ game win streak (approximate via win count when small sample)
  if (team.wins >= 3 && team.losses === 0) badges.push({ cls: 'hot', label: `📈 ${team.wins}-game streak` });
  else if (team.wins >= 3) badges.push({ cls: 'streak', label: `📈 ${team.wins} W` });

  // 🧊 Cold Front — has the league-minimum PF among teams that have played
  const playedTeams = state.teams.filter((t) => (t.wins + t.losses + t.ties) > 0);
  if (playedTeams.length) {
    const minPF = Math.min(...playedTeams.map((t) => t.pf));
    if ((team.wins + team.losses + team.ties) > 0 && team.pf === minPF) {
      badges.push({ cls: 'cold', label: `🧊 League Low ${minPF.toFixed(1)}` });
    }
  }

  // 🏥 ER Ward — 3+ players Out / IR / Doubtful
  const injured = team.roster.filter((p) => {
    const s = (p.injuryStatus || '').toUpperCase();
    return s && s !== 'ACTIVE' && s !== 'NORMAL' && (s.includes('OUT') || s.includes('IR') || s.includes('DOUBT'));
  });
  if (injured.length >= 3) badges.push({ cls: 'er', label: `🏥 ${injured.length} OUT/IR` });

  return badges;
}

/* -------- Player Consistency Score --------
 *   % of weekly entries where the player scored 10.0+ fantasy pts.
 *   Falls back to '—' when no per-week stats are available (e.g., preseason).
 */
// Consistency = % of COMPLETED weekly games where actual (not projected) score ≥ 10.0
// Filters strictly to statSourceId=0 (actual), statSplitTypeId=1 (week), current season,
// and skips weeks where the player was inactive (appliedTotal == 0 with no other signal).
// Beta 1.12: ESPN's roster feed only carries the latest week, so full-season
// history comes from data/weekly.json (built daily by the data job). Live ESPN
// entries win for any week they cover (the in-progress week).
function weeklyActualLog(player) {
  if (!player) return [];
  const byWeek = new Map();
  const history = state.weeklyHistory?.[String(player.id)] || [];
  history.forEach(([week, points]) => byWeek.set(week, points));
  (Array.isArray(player.stats) ? player.stats : [])
    .filter((s) =>
      s &&
      s.statSourceId === 0 &&
      s.statSplitTypeId === 1 &&
      s.seasonId === CONFIG.SEASON &&
      s.appliedTotal != null &&
      s.scoringPeriodId > 0
    )
    .forEach((s) => byWeek.set(s.scoringPeriodId, s.appliedTotal));
  return [...byWeek.entries()]
    .map(([week, points]) => ({ week, points }))
    .sort((a, b) => a.week - b.week);
}

// Missing files are fine: logos then come straight from ESPN.
async function loadLogoIndex() {
  const [cached, custom] = await Promise.all([
    fetchJSON('./data/logos/index.json').catch(() => null),
    fetchJSON('./data/logos/custom/index.json').catch(() => null),
  ]);
  state.logoIndex = {
    cached: cached?.teams || {},
    custom: custom && typeof custom === 'object' ? custom : {},
    version: cached?.generatedAt || '',
  };
}

async function loadWeeklyHistory() {
  try {
    const data = await fetchJSON('./data/weekly.json');
    if (data?.season === CONFIG.SEASON) state.weeklyHistory = data.players || {};
  } catch (err) {
    console.warn('Weekly history unavailable:', err);
  }
}
function consistencyScoreFor(player) {
  const log = weeklyActualLog(player);
  // Only count completed weeks where the player meaningfully participated (>0 pts OR a real entry)
  const played = log.filter((w) => w.points > 0);
  if (!played.length) return null;
  const tenPlus = played.filter((w) => w.points >= 10).length;
  return Math.round((tenPlus / played.length) * 100);
}
function ppgFor(player) {
  const played = weeklyActualLog(player).filter((w) => w.points > 0);
  if (played.length) return played.reduce((s, w) => s + w.points, 0) / played.length;
  // Fallback: actual season total / current week (rough)
  const total = actualPoints(player);
  if (total != null && state.currentWeek > 0) return total / state.currentWeek;
  return null;
}

function tradeSideSummary(side) {
  let projected = 0, ppg = 0, ppgN = 0, consistency = 0, consN = 0;
  (side.players || []).forEach((p) => {
    const live = findPlayerAnywhere(p.id);
    if (!live) return;
    const proj = projectedPoints(live);
    const act = actualPoints(live);
    if (proj != null) projected += proj;
    // PPG: average of weeks actually played
    const livePpg = ppgFor(live);
    if (livePpg != null && weeklyActualLog(live).some((w) => w.points > 0)) {
      ppg += livePpg;
      ppgN++;
    } else if (act != null && act > 0) {
      // Rough fallback: divide by current week
      ppg += act / Math.max(1, state.currentWeek || 1);
      ppgN++;
    }
    const c = consistencyScoreFor(live);
    if (c != null) { consistency += c; consN++; }
  });
  return {
    projected,
    avgPPG: ppgN ? (ppg / ppgN) : null,
    avgConsistency: consN ? Math.round(consistency / consN) : null,
  };
}

function renderPerPlayerLine(p) {
  const live = findPlayerAnywhere(p.id);
  if (!live) return `<div class="row"><span>${escapeHtml(p.name)}</span><span class="v" style="color:var(--text-mute);">N/A</span></div>`;
  const rank = positionalRankFor(p.id);
  const ppg = ppgFor(live);
  const cons = consistencyScoreFor(live);
  const parts = [];
  if (rank) parts.push(rank);
  if (ppg != null) parts.push(`${ppg.toFixed(1)} PPG`);
  if (cons != null) parts.push(`${cons}%`);
  return `<div class="row"><span>${escapeHtml(p.name)}</span><span class="v">${parts.join(' · ') || '—'}</span></div>`;
}

function renderConsistencySummary(trade) {
  const offered = safeParse(trade.assestsOffered) || {};
  const requested = safeParse(trade.assetsRequested) || {};
  const aSide = tradeSideSummary(offered);
  const bSide = tradeSideSummary(requested);
  const fmt = (n, suffix = '') => n == null ? '—' : `${n.toFixed ? n.toFixed(1) : n}${suffix}`;
  return `
    <div class="consistency-summary">
      <div class="side">
        <h6>${escapeHtml(trade.teamReceiving)} receives</h6>
        ${(offered.players || []).map(renderPerPlayerLine).join('')}
      </div>
      <div class="vs">VS</div>
      <div class="side">
        <h6>${escapeHtml(trade.teamProposing)} receives</h6>
        ${(requested.players || []).map(renderPerPlayerLine).join('')}
      </div>
    </div>`;
}

function renderConsistencySummaryAggregate(trade) {
  const offered = safeParse(trade.assestsOffered) || {};
  const requested = safeParse(trade.assetsRequested) || {};
  const aSide = tradeSideSummary(offered);
  const bSide = tradeSideSummary(requested);
  const fmt = (n, suffix = '') => n == null ? '—' : `${n.toFixed ? n.toFixed(1) : n}${suffix}`;
  return `
    <div class="consistency-summary">
      <div class="side">
        <h6>${escapeHtml(trade.teamReceiving)} receives</h6>
        <div class="row"><span>Total Proj</span><span class="v">${fmt(aSide.projected)}</span></div>
        <div class="row"><span>Avg PPG</span><span class="v">${fmt(aSide.avgPPG)}</span></div>
        <div class="row"><span>Avg Consistency</span><span class="v">${fmt(aSide.avgConsistency, '%')}</span></div>
      </div>
      <div class="vs">VS</div>
      <div class="side">
        <h6>${escapeHtml(trade.teamProposing)} receives</h6>
        <div class="row"><span>Total Proj</span><span class="v">${fmt(bSide.projected)}</span></div>
        <div class="row"><span>Avg PPG</span><span class="v">${fmt(bSide.avgPPG)}</span></div>
        <div class="row"><span>Avg Consistency</span><span class="v">${fmt(bSide.avgConsistency, '%')}</span></div>
      </div>
    </div>
  `;
}

/* Front Page story: three states.
 *   collapsed  headline only
 *   preview    headline + faded excerpt (default)
 *   expanded   full story
 * The collapse choice is remembered per device. A new week's story shows the
 * preview once, so nobody misses it, then the saved choice applies again.
 */
const FP_KEY = 'fpState'; // { collapsed: bool, seenWeek: string }

function readFpState() {
  try { return JSON.parse(localStorage.getItem(FP_KEY)) || {}; } catch (err) { return {}; }
}
function writeFpState(st) {
  try { localStorage.setItem(FP_KEY, JSON.stringify(st)); } catch (err) { /* storage blocked */ }
}

// Placeholder sized like the state the reader will likely see, so the story
// arriving doesn't push This Week down the page.
function renderFrontPageSkeleton() {
  const el = $('#front-page');
  if (!el) return;
  const collapsed = !!readFpState().collapsed;
  el.className = `front-page loading ${collapsed ? 'collapsed' : ''}`;
  el.innerHTML = collapsed
    ? '<div class="skeleton skel-mast"></div><div class="skeleton skel-headline"></div><div class="skeleton skel-actions"></div>'
    : `<div class="skeleton skel-mast"></div>
       <div class="skeleton skel-headline"></div><div class="skeleton skel-headline short"></div>
       <div class="skeleton skel-story"></div><div class="skeleton skel-actions"></div>`;
}

async function fetchFrontPageRows() {
  try {
    const data = await fetchJSON(`${CONFIG.SHEETS_BASE}/newsletter`);
    // Newest first by season, then week. The sheet has no date or season column
    // (Stein drops createdAt), so the season comes from the order of the rows.
    return StoryEngine.datedIssues(Array.isArray(data) ? data : [], LEAGUE.newsletterSince)
      .sort((a, b) => b.season - a.season || (parseInt(b.weekNumber, 10) || 0) - (parseInt(a.weekNumber, 10) || 0));
  } catch (err) {
    return []; // Sheet missing or empty — the section just hides
  }
}

// "Week 5", or "2026 Week 5" for an issue from another season.
const issueLabel = (r) => `${r.season === CONFIG.SEASON ? '' : `${r.season} `}Week ${r.weekNumber || '?'}`;
// Only this season's reactions are loaded, and they are keyed by week, so an
// older issue gets no bar rather than this year's reactions to the same week.
const issueRxBar = (r, cls) => (r.season === CONFIG.SEASON ? rxBar('news', parseInt(r.weekNumber, 10) || r.weekNumber || '?', cls) : '');

async function loadFrontPage() {
  renderFrontPage(await fetchFrontPageRows());
}

function renderFrontPage(rows) {
  const el = $('#front-page');
  if (!el) return;
  const latest = rows[0];
  if (!latest || (!latest.headline && !latest.storyText)) { el.hidden = true; return; }

  const week = String(latest.weekNumber || '?');
  const saved = readFpState();
  const newWeek = saved.seenWeek !== week;
  // Simple layout starts with just the headline unless the reader opened it before.
  const collapsedPref = saved.collapsed ?? isSimple();
  let mode = collapsedPref && (!newWeek || isSimple()) ? 'collapsed' : 'preview';
  if (newWeek) writeFpState({ ...saved, seenWeek: week });

  el.hidden = false;
  el.innerHTML = `
    <div class="fp-mast">
      <span>Front Page · ${escapeHtml(issueLabel(latest))}</span>
      <button class="fp-collapse" type="button" aria-controls="fp-story"></button>
    </div>
    <h2 class="fp-headline">${escapeHtml(latest.headline || 'Untitled')}</h2>
    <div class="fp-story" id="fp-story">${escapeHtml(latest.storyText || '')}</div>
    <div class="fp-actions">
      <button class="fp-toggle" type="button" data-fp="more"></button>
      <button class="fp-toggle" type="button" data-fp="archive">View Archive 📚</button>
    </div>
    ${issueRxBar(latest, 'rx-fp')}
  `;

  const apply = () => {
    el.className = `front-page ${mode === 'preview' ? '' : mode}`;
    const collapseBtn = el.querySelector('.fp-collapse');
    collapseBtn.textContent = mode === 'collapsed' ? '+' : '−';
    collapseBtn.setAttribute('aria-expanded', String(mode !== 'collapsed'));
    collapseBtn.setAttribute('aria-label', mode === 'collapsed' ? 'Show story' : 'Collapse to headline');
    el.querySelector('[data-fp="more"]').textContent =
      mode === 'collapsed' ? 'Read story ↓' : mode === 'preview' ? 'Read more ↓' : 'Show less ↑';
  };
  const setMode = (next) => {
    mode = next;
    // Only the headline-vs-story choice is remembered, not "read more".
    writeFpState({ ...readFpState(), collapsed: mode === 'collapsed', seenWeek: week });
    apply();
  };
  apply();

  el.querySelector('.fp-collapse').onclick = () => setMode(mode === 'collapsed' ? 'preview' : 'collapsed');
  el.querySelector('.fp-headline').onclick = () => { if (mode === 'collapsed') setMode('preview'); };
  el.querySelector('[data-fp="more"]').onclick = () => {
    if (mode !== 'expanded') track('action', 'newsletter_read');
    setMode(mode === 'expanded' ? 'preview' : 'expanded');
  };
  el.querySelector('[data-fp="archive"]').onclick = () => openNewsletterArchive(rows);
}

/* -------- Clinch Scenarios (Beta 1.36) --------
 * Under the Front Page while 3 or fewer regular-season weeks remain.
 *   Clinch    per team: "Clinches a bye with" / "Clinches a playoff spot with"
 *             (exact, from every win/loss outcome; see playoff-engine.js)
 *   Seeds     odds of each seed, from 10,000 simulated finishes
 *   Brackets  most likely brackets, and yours if you win or lose
 * After the regular season it shows the real seeds and bracket instead.
 * Seeding rule: best record, then total points.
 */
const CS_KEY = 'csPrefs'; // { open, tab, matchups }
const CS_MIN_PROB = 0.005; // conditions rarer than this are counted, not listed
const CS_MAX_ROWS = 6;
let csCache = { sig: null, res: null, sim: null, paths: null };

function readCsPrefs() {
  try { return { tab: 'clinch', matchups: false, ...(JSON.parse(localStorage.getItem(CS_KEY)) || {}) }; } catch (err) { return { tab: 'clinch', matchups: false }; }
}
function writeCsPrefs(patch) {
  try { localStorage.setItem(CS_KEY, JSON.stringify({ ...readCsPrefs(), ...patch })); } catch (err) { /* storage blocked */ }
}

function clinchInputs() {
  const regular = state.regularSeasonWeeks || 14;
  const winProbs = {};
  state.matchups.forEach((m) => {
    if (m.home.winProb != null) winProbs[`${m.week}:${m.home.teamId}-${m.away.teamId}`] = m.home.winProb;
  });
  return {
    regular,
    spots: state.playoffTeamCount || 6,
    byes: state.playoffByes ?? 2,
    teams: state.teams.map((t) => ({ id: t.id, name: t.name, wins: t.wins, losses: t.losses, ties: t.ties, pf: t.pf })),
    games: PlayoffEngine.remainingGames(state.schedule, regular, winProbs),
  };
}

const csPct = (p) => (p >= 0.995 && p < 1 ? '>99' : p > 0 && p < 0.005 ? '<1' : String(Math.round(p * 100)));
const csRecord = (t) => `${t.wins}-${t.losses}${t.ties ? '-' + t.ties : ''}`;
const csName = (id) => `<b>${escapeHtml(teamName(id))}</b>`;

// One condition: Win + Jek Porkins loss + Stay ahead of X in total points (lead: 12.30)
const CS_SAFE_LEAD = 0.97; // points leads this safe are folded into one muted line
function csTermHTML(term, t) {
  const myWins = t.wins + 0.5 * t.ties;
  const safe = term.lits.filter((l) => l.type === 'pf' && l.ahead !== false && (l.prob ?? 0) >= CS_SAFE_LEAD);
  const parts = term.lits.filter((l) => !safe.includes(l)).map((l) => {
    if (l.type === 'pf') {
      const gap = Math.abs(l.lead).toFixed(2);
      if (l.ahead === false) {
        return l.lead > 0
          ? `Finish behind ${csName(l.team)} in total points <span class="cs-lead">(you lead by ${gap})</span>`
          : `Stay behind ${csName(l.team)} in total points <span class="cs-lead">(behind: ${gap})</span>`;
      }
      return l.lead >= 0
        ? `Stay ahead of ${csName(l.team)} in total points <span class="cs-lead">(lead: ${l.lead.toFixed(2)})</span>`
        : `Pass ${csName(l.team)} in total points <span class="cs-lead">(behind: ${gap})</span>`;
    }
    if (l.winner === t.id) return '<b class="cs-w">Win</b>';
    if (l.loser === t.id) return '<b class="cs-l">Loss</b>';
    // Name the side of that game that's closer to this team in the standings.
    const w = teamById(l.winner), lo = teamById(l.loser);
    const gap = (x) => Math.abs((x.wins + 0.5 * x.ties) - myWins);
    return gap(lo) <= gap(w) ? `${csName(l.loser)} loss` : `${csName(l.winner)} win`;
  });
  if (safe.length) {
    const names = safe.map((l) => escapeHtml(teamName(l.team).trim()));
    parts.push(`<span class="cs-safe">${parts.length ? 'keep' : 'Keep'} your big points lead on ${names.join(', ')}</span>`);
  }
  return parts.join('<span class="cs-plus">+</span>');
}

function csTierHTML(tier, label, t, heading = `Clinches ${label} with`) {
  const shown = tier.terms.filter((x) => x.prob >= CS_MIN_PROB);
  const rows = shown.slice(0, CS_MAX_ROWS);
  const hidden = tier.terms.length - rows.length;
  return `
    <div class="cs-tier">
      <div class="cs-tier-h"><span class="cs-check" aria-hidden="true">✓</span>${heading}</div>
      ${rows.length ? rows.map((x, i) => `
        <div class="cs-row"><div>${csTermHTML(x, t)}</div>${i < rows.length - 1 ? '<span class="cs-or">OR</span>' : ''}</div>`).join('')
        : '<div class="cs-row cs-long"><div>Only through long shots (each under a 1-in-200 chance)</div></div>'}
      ${hidden > 0 && rows.length ? `<div class="cs-more">+ ${hidden} long-shot way${hidden === 1 ? '' : 's'} (each under 1-in-200)</div>` : ''}
    </div>`;
}

function csGameHTML(g) {
  const side = (id, p, proj, right = false) => `
      <div class="cs-side ${right ? 'cs-side-r' : ''} ${id === state.myTeamId ? 'me' : ''}">
        ${teamLogoHTML(teamById(id), 26)}
        <div class="cs-side-txt">
          <div class="cs-side-name">${escapeHtml(teamName(id))}</div>
          <div class="cs-side-sub"><b class="${p >= 0.5 ? 'fav' : ''}">${Math.round(p * 100)}%</b> · ${proj.toFixed(1)}</div>
        </div>
      </div>`;
  const pa = 1 - g.homeWinProb;
  return `
    <div class="cs-game">
      ${side(g.away, pa, g.awayProj)}
      <span class="cs-vs">vs</span>
      ${side(g.home, g.homeWinProb, g.homeProj, true)}
      <div class="wp cs-wp"><div class="wp-bar"><i class="wp-away ${pa > 0.5 ? 'fav' : ''}" style="width:${Math.round(pa * 100)}%"></i><i class="wp-home ${pa < 0.5 ? 'fav' : ''}" style="width:${100 - Math.round(pa * 100)}%"></i></div></div>
    </div>`;
}

function csTeamCardHTML(t, r, odds, games, showMatchups) {
  const st = PlayoffEngine.streakOf(state.schedule, t.id, state.regularSeasonWeeks || 14);
  const streak = st ? `<span class="cs-streak ${st.type === 'W' ? 'up' : 'down'}">${st.type === 'W' ? '▲' : '▼'} ${st.n}${st.type}</span>` : '';
  const parts = [];
  if (r.bye.status === 'alive') parts.push(csTierHTML(r.bye, 'a bye', t));
  if (r.playoff.status === 'clinched' && r.bye.status !== 'clinched') parts.push('<div class="cs-done">✓ Clinched a playoff spot</div>');
  if (r.playoff.status === 'alive') parts.push(csTierHTML(r.playoff, 'a playoff spot', t));
  // The games its conditions mention, its own first.
  let gameIdx = [];
  if (showMatchups) {
    const used = new Set();
    [r.bye, r.playoff].forEach((tier) => tier.terms.filter((x) => x.prob >= CS_MIN_PROB).slice(0, CS_MAX_ROWS)
      .forEach((x) => x.lits.forEach((l) => { if (l.type === 'game') used.add(l.game); })));
    games.forEach((g, i) => { if (g.home === t.id || g.away === t.id) used.add(i); });
    gameIdx = [...used].sort((a, b) => {
      const own = (i) => (games[i].home === t.id || games[i].away === t.id ? 0 : 1);
      return own(a) - own(b) || games[a].week - games[b].week;
    });
  }
  return `
    <div class="cs-team ${t.id === state.myTeamId ? 'me' : ''}">
      <div class="cs-team-h">
        ${teamLogoHTML(t, 34)}
        <div class="cs-team-txt">
          <div class="cs-team-name">${escapeHtml(t.name)}</div>
          <div class="cs-team-sub">${csRecord(t)} ${streak}</div>
        </div>
        <div class="cs-odds">
          <span><b>${csPct(odds.playoff)}%</b> playoffs</span>
          <span><b>${csPct(odds.bye)}%</b> bye</span>
        </div>
      </div>
      ${parts.join('')}
      ${gameIdx.length ? `<div class="cs-games">${gameIdx.map((i) => csGameHTML(games[i])).join('')}</div>` : ''}
    </div>`;
}

// Settled teams in one strip: locked byes, locked playoff spots, eliminated.
function csLockedHTML(res, order) {
  const group = (label, cls, ids) => (ids.length ? `
    <div class="cs-lock-row"><span class="cs-lock-lbl ${cls}">${label}</span>
      ${ids.map((id) => `<span class="cs-chip ${id === state.myTeamId ? 'me' : ''}">${teamLogoHTML(teamById(id), 18)}${escapeHtml(teamName(id))}</span>`).join('')}
    </div>` : '');
  const st = (id) => res.teams[id];
  return group('Clinched bye', 'bye', order.filter((id) => st(id).bye.status === 'clinched'))
    + group('In the playoffs', 'in', order.filter((id) => st(id).playoff.status === 'clinched' && st(id).bye.status === 'eliminated'))
    + group('Eliminated', 'out', order.filter((id) => st(id).playoff.status === 'eliminated'));
}

const csOrdinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || 'th');
const csSeedLabel = (seed, spots) => (seed > spots ? 'misses the playoffs' : `the ${csOrdinal(seed)} seed`);

// "How does Toe Guano get the 3 seed?" for the picked team and seed.
function csPathHTML(inp, sim, teamId, seed) {
  const t = teamById(teamId);
  if (!t) return '';
  const { spots } = inp;
  const odds = seed > spots ? 1 - sim.teams[teamId].playoff : sim.teams[teamId].seeds[seed - 1];
  const r = PlayoffEngine.seedScenarios({ teams: inp.teams, games: inp.games, teamId, seed, spots });
  const label = csSeedLabel(seed, spots);
  const chips = Array.from({ length: spots + 1 }, (_, i) => i + 1).map((s) => {
    const p = s > spots ? 1 - sim.teams[teamId].playoff : sim.teams[teamId].seeds[s - 1];
    return `<button type="button" class="cs-seed-chip ${s === seed ? 'on' : ''} ${p < 0.005 ? 'faint' : ''}" data-cs-path="${teamId}:${s}">${s > spots ? 'Out' : s}</button>`;
  }).join('');
  let body;
  if (!r) body = '<p class="cs-note">Exact paths show up once 12 or fewer games are left.</p>';
  else if (r.status === 'locked') body = `<div class="cs-done">✓ Locked in: ${escapeHtml(t.name)} ${seed > spots ? 'misses the playoffs' : `finishes ${csOrdinal(seed)}`} no matter what.</div>`;
  else if (r.status === 'impossible') body = `<p class="cs-note">No way left for ${escapeHtml(t.name)} to ${seed > spots ? 'miss the playoffs' : `finish ${csOrdinal(seed)}`}.</p>`;
  else body = csTierHTML(r, label, t, seed > spots ? 'Misses the playoffs with' : `Gets ${label} with`);
  return `
    <div class="cs-path" id="cs-path">
      <div class="cs-path-h">
        ${teamLogoHTML(t, 26)}
        <div class="cs-path-title"><b>${escapeHtml(t.name)}</b> ${seed > spots ? 'missing the playoffs' : `as the ${csOrdinal(seed)} seed`}</div>
        <span class="cs-path-odds">${csPct(odds)}% chance</span>
      </div>
      <div class="cs-seed-chips" role="group" aria-label="Pick a seed">${chips}</div>
      ${body}
    </div>`;
}

function csSeedsHTML(inp, sim, spots, order, prefs) {
  const ids = order.filter((id) => sim.teams[id].playoff > 0)
    .sort((a, b) => {
      const ev = (id) => sim.teams[id].seeds.reduce((acc, p, i) => acc + p * (i + 1), 0) + (1 - sim.teams[id].playoff) * (spots + 1);
      return ev(a) - ev(b);
    });
  // Picked team/seed: saved choice, else your team at its most likely seed.
  let pathTeam = ids.includes(prefs.pathTeam) ? prefs.pathTeam : ids.includes(state.myTeamId) ? state.myTeamId : ids[0];
  let pathSeed = prefs.pathTeam === pathTeam && prefs.pathSeed >= 1 && prefs.pathSeed <= spots + 1 ? prefs.pathSeed : null;
  if (pathTeam != null && pathSeed == null) {
    const probs = [...sim.teams[pathTeam].seeds, 1 - sim.teams[pathTeam].playoff];
    pathSeed = probs.indexOf(Math.max(...probs)) + 1;
  }
  const cell = (id, s, p) => `<td style="--p:${Math.min(1, p * 1.25).toFixed(2)}" class="${id === pathTeam && s === pathSeed ? 'picked' : ''}"><button type="button" data-cs-path="${id}:${s}" aria-label="How ${escapeHtml(teamName(id))} gets ${csSeedLabel(s, spots)}">${p >= 0.005 ? csPct(p) + '%' : ''}</button></td>`;
  return `
    <p class="cs-note">Chance of each seed, from 10,000 simulated finishes using this week's win odds and projections. Tap any box to see what has to happen.</p>
    <div class="cs-seed-wrap"><table class="cs-seeds">
      <thead><tr><th>Team</th>${Array.from({ length: spots }, (_, i) => `<th>${i + 1}</th>`).join('')}<th>Out</th></tr></thead>
      <tbody>${ids.map((id) => `
        <tr class="${id === state.myTeamId ? 'me' : ''}">
          <th>${teamLogoHTML(teamById(id), 18)}<span class="cs-long-name">${escapeHtml(teamName(id))}</span><span class="cs-abbr">${escapeHtml(teamById(id)?.abbrev || teamName(id).slice(0, 4))}</span></th>
          ${sim.teams[id].seeds.map((p, i) => cell(id, i + 1, p)).join('')}${cell(id, spots + 1, 1 - sim.teams[id].playoff)}
        </tr>`).join('')}</tbody>
    </table></div>
    ${pathTeam != null ? csPathHTML(inp, sim, pathTeam, pathSeed) : ''}`;
}

// results: Map 'a-b' -> winner id (final bracket only).
function csBracketHTML(seeds, byes, results = null) {
  const b = PlayoffEngine.bracketFromSeeds(seeds, byes);
  const won = (a, c) => results?.get([a.id, c.id].sort((x, y) => x - y).join('-'));
  const tm = (x, w) => `<div class="cs-bk-team ${x.id === state.myTeamId ? 'me' : ''} ${w === x.id ? 'won' : w ? 'lost' : ''}"><span class="cs-seed">${x.seed}</span>${teamLogoHTML(teamById(x.id), 18)}<span class="cs-bk-name">${escapeHtml(teamName(x.id))}</span></div>`;
  const r1Winner = (g) => { const w = won(g[0], g[1]); return w ? g.find((x) => x.id === w) : null; };
  const semiWinners = [];
  const semis = b.semis.map((s) => {
    const g = b.round1[s.vsGame];
    const opp = g ? r1Winner(g) : null;
    const w = opp ? won(s.team, opp) : null;
    if (w) semiWinners.push(w === s.team.id ? s.team : opp);
    return `<div class="cs-bk-game">${tm(s.team, w)}${opp ? tm(opp, w)
      : `<div class="cs-bk-team tbd">Winner of ${g ? g.map((x) => x.seed).join('/') : '—'}</div>`}</div>`;
  });
  let final = '';
  if (results && semiWinners.length === 2) {
    const w = won(semiWinners[0], semiWinners[1]);
    final = `<div class="cs-bk-col"><h5>Final</h5><div class="cs-bk-game">${tm(semiWinners[0], w)}${tm(semiWinners[1], w)}</div></div>`;
  }
  return `
    <div class="cs-bracket">
      <div class="cs-bk-col"><h5>Round 1</h5>
        ${b.round1.map((g) => { const w = won(g[0], g[1]); return `<div class="cs-bk-game">${tm(g[0], w)}${tm(g[1], w)}</div>`; }).join('')}
        ${b.byes.length ? `<div class="cs-bk-byes"><span class="cs-bk-bye-lbl">Byes</span>${b.byes.map((x) => tm(x)).join('')}</div>` : ''}
      </div>
      <div class="cs-bk-col"><h5>Semifinals</h5>${semis.join('')}</div>
      ${final}
    </div>`;
}

function csBracketsTabHTML(inp, sim, paths) {
  const list = sim.brackets.map((bk, i) => `
    <div class="cs-bk-card">
      <div class="cs-bk-h">${i === 0 ? 'Most likely' : `Next most likely`} <span>${csPct(bk.pct)}% of finishes</span></div>
      ${csBracketHTML(bk.seeds, inp.byes)}
    </div>`).join('');
  const mine = paths ? ['win', 'loss'].map((k) => {
    const p = paths[k];
    const bk = p.brackets[0];
    const o = p.teams[state.myTeamId];
    return `
      <div class="cs-bk-card">
        <div class="cs-bk-h">If you ${k === 'win' ? 'win' : 'lose'} this week <span>${csPct(o.playoff)}% playoffs · ${csPct(o.bye)}% bye</span></div>
        ${bk ? csBracketHTML(bk.seeds, inp.byes) : ''}
      </div>`;
  }).join('') : '';
  return `
    <p class="cs-note">Byes go to the top ${inp.byes}. Seeds are by record, then total points. Brackets don't reseed.</p>
    ${mine ? `<h4 class="cs-sub-h">Your path</h4>${mine}<h4 class="cs-sub-h">Whole league</h4>` : ''}
    ${list}`;
}

function renderClinchScenarios() {
  const card = $('#clinch-card');
  if (!card || typeof PlayoffEngine === 'undefined' || !state.teams.length) return;
  const inp = clinchInputs();
  const weeksLeft = new Set(inp.games.map((g) => g.week)).size;
  const final = !inp.games.length && state.currentWeek > inp.regular;
  const prefs = readCsPrefs();
  if (!final && (weeksLeft === 0 || weeksLeft > 3)) { card.hidden = true; return; }

  const sig = JSON.stringify([inp, state.myTeamId, prefs.tab, prefs.matchups, prefs.pathTeam, prefs.pathSeed, final,
    final ? state.schedule.filter((m) => m.matchupPeriodId > inp.regular).map((m) => m.winner) : 0]);
  if (sig === csCache.sig && !card.hidden) return;
  csCache.sig = sig;
  // Restore open/closed only when the card first appears, so a redraw never
  // folds it shut under the reader's thumb.
  // The finished bracket starts open; clinch math starts closed.
  card.dataset.pref = final ? 'openFinal' : 'open';
  if (card.hidden) card.open = final ? prefs.openFinal !== false : !!prefs.open;
  card.hidden = false;

  const order = state.teams.map((t) => t.id); // current seed order
  const sub = $('#clinch-sub');
  const body = $('#clinch-content');

  if (final) {
    const seeds = state.teams.slice().sort((a, b) => a.playoffSeed - b.playoffSeed).slice(0, inp.spots).map((t) => t.id);
    $('#clinch-title').textContent = 'Playoff Bracket';
    sub.textContent = 'Final seeds';
    body.innerHTML = csBracketHTML(seeds, inp.byes, PlayoffEngine.playoffResults(state.schedule, inp.regular));
    return;
  }

  $('#clinch-title').textContent = 'Clinch Scenarios';
  const res = PlayoffEngine.clinchScenarios(inp);
  const sim = PlayoffEngine.simulate({ ...inp, n: 10000 });
  // Your path: pin this week's game both ways.
  let paths = null;
  const myGame = inp.games.findIndex((g) => g.week === inp.games[0]?.week && (g.home === state.myTeamId || g.away === state.myTeamId));
  if (myGame >= 0 && res.teams[state.myTeamId]?.playoff.status !== 'eliminated') {
    const g = inp.games[myGame];
    const opp = g.home === state.myTeamId ? g.away : g.home;
    paths = {
      win: PlayoffEngine.simulate({ ...inp, n: 5000, force: { [myGame]: state.myTeamId } }),
      loss: PlayoffEngine.simulate({ ...inp, n: 5000, force: { [myGame]: opp } }),
    };
  }

  const me = state.myTeamId != null ? sim.teams[state.myTeamId] : null;
  sub.textContent = `Week ${inp.games[0].week}${weeksLeft > 1 ? `–${inp.regular}` : ''}`
    + (me ? ` · You ${csPct(me.playoff)}%` : '');

  const tabs = [['clinch', 'Clinch'], ['seeds', 'Seeds'], ['brackets', 'Brackets']];
  const tab = tabs.some(([k]) => k === prefs.tab) ? prefs.tab : 'clinch';
  let content = '';
  if (tab === 'clinch') {
    if (!res.exact) content += '<p class="cs-note">Too many games left to list every scenario yet. Odds below; exact conditions show up closer to the end of the season.</p>';
    const alive = order.filter((id) => res.teams[id].bye.status === 'alive' || res.teams[id].playoff.status === 'alive');
    // Your team first, then by current seed.
    alive.sort((a, b) => (b === state.myTeamId) - (a === state.myTeamId));
    content += `<div class="cs-locked">${csLockedHTML(res, order)}</div>`;
    content += alive.map((id) => csTeamCardHTML(teamById(id), res.teams[id], sim.teams[id], res.games, prefs.matchups)).join('');
  } else if (tab === 'seeds') {
    content = csSeedsHTML(inp, sim, inp.spots, order, prefs);
  } else {
    content = csBracketsTabHTML(inp, sim, paths);
  }

  body.innerHTML = `
    <div class="cs-bar">
      <div class="cs-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}" data-cs-tab="${k}">${l}</button>`).join('')}</div>
      ${tab === 'clinch' ? `<label class="cs-switch"><span>Show matchups</span><input type="checkbox" data-cs="matchups" ${prefs.matchups ? 'checked' : ''}><i aria-hidden="true"></i></label>` : ''}
    </div>
    ${content}`;
}

function wireClinchCard() {
  const card = $('#clinch-card');
  if (!card) return;
  card.addEventListener('toggle', () => writeCsPrefs({ [card.dataset.pref || 'open']: card.open }));
  $('#clinch-content').addEventListener('click', (e) => {
    const t = e.target.closest('[data-cs-tab]');
    if (t) { writeCsPrefs({ tab: t.dataset.csTab }); renderClinchScenarios(); return; }
    const path = e.target.closest('[data-cs-path]');
    if (path) {
      const [team, seed] = path.dataset.csPath.split(':').map(Number);
      writeCsPrefs({ pathTeam: team, pathSeed: seed });
      renderClinchScenarios();
      // From the table, bring the answer into view.
      if (path.closest('.cs-seeds')) $('#cs-path')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });
  $('#clinch-content').addEventListener('change', (e) => {
    if (e.target.matches('[data-cs="matchups"]')) { writeCsPrefs({ matchups: e.target.checked }); renderClinchScenarios(); }
  });
}

// Beta 1.10 — pop the full newsletter history (rows come newest first)
function openNewsletterArchive(rows) {
  const modal = $('#archive-modal');
  const body = $('#archive-body');
  if (!modal || !body) return;
  body.innerHTML = rows.map((r) => `
    <div class="archive-article">
      <h3>${escapeHtml(issueLabel(r))}: ${escapeHtml(r.headline || 'Untitled')}</h3>
      <div style="white-space: pre-wrap; font-size:13px; color:var(--text-dim);">${escapeHtml(r.storyText || '')}</div>
      ${issueRxBar(r)}
    </div>
  `).join('');
  modal.hidden = false;
  const close = () => { modal.hidden = true; };
  $('#archive-close').onclick = close;
  modal.onclick = (e) => { if (e.target === modal) close(); };
}

/* -------- Commissioner Press Room (Anthropic-powered newsletter) -------- */

// Volatile session state: API key is only kept in JS memory, never persisted
const pressSession = { apiKey: null, model: 'claude-sonnet-4-6', week: 1, draft: null };

function wirePressRoom() {
  const trigger = $('#press-room-trigger');
  if (trigger) {
    trigger.onclick = () => {
      // Default to the week that just finished (Tuesday's recap is last week's games).
      $('#press-week').value = lastCompletedWeek();
      $('#press-week').max = state.currentWeek || 17;
      $('#press-modal').hidden = false;
      $('#press-step-key').hidden = false;
      $('#press-step-draft').hidden = true;
    };
  }
  const close = $('#press-close');
  if (close) close.onclick = () => { $('#press-modal').hidden = true; };

  const gen = $('#press-generate');
  if (gen) gen.onclick = handlePressGenerate;
  const regen = $('#press-regen');
  if (regen) regen.onclick = handlePressGenerate;
  const pub = $('#press-publish');
  if (pub) pub.onclick = handlePressPublish;
}

// Last week whose games are all decided (or the week before the current one).
function lastCompletedWeek() {
  const cur = state.currentWeek || 1;
  const done = state.matchups.length && state.matchups.every((m) => m.winner !== 'UNDECIDED');
  return done ? cur : Math.max(1, cur - 1);
}

const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

// All-time regular + playoff record between two current teams' managers,
// from every saved season. Null when they've never met.
function allTimeSeries(teamIdA, teamIdB, h2h) {
  const a = teamById(teamIdA), b = teamById(teamIdB);
  const cell = h2h?.matrix?.[a?.ownerIds?.[0]]?.[b?.ownerIds?.[0]];
  if (!cell || !(cell.wins + cell.losses + cell.ties)) return null;
  const lead = cell.wins === cell.losses ? 'series tied' : `${(cell.wins > cell.losses ? a.name : b.name).trim()} leads`;
  return `${lead} ${Math.max(cell.wins, cell.losses)}-${Math.min(cell.wins, cell.losses)}${cell.ties ? `-${cell.ties}` : ''} (${VaultEngine.span(state.history)}${state.history[CONFIG.SEASON] ? `, ${CONFIG.SEASON} counted through week ${state.history[CONFIG.SEASON].throughWeek}` : ''})`;
}

/* Everything the recap writer needs for one week: final scores, every
 * lineup with player points vs projection, computed highlights, the whole
 * season's results so far, standings, all-time series, the upcoming week,
 * recent trades and recent headlines. Player scores come from the week's
 * box score (fetched here), so past weeks are just as complete as this one. */
async function generateWeeklyDataDump(week) {
  const cur = state.currentWeek;
  await Promise.all([
    loadBoxscores(week, week === cur),
    ensureHistoryLoaded().catch(() => null),
  ]);
  const regular = state.regularSeasonWeeks || 14;
  const h2h = state.historyLoaded ? computeH2HMatrix() : null;
  const name = (id) => (teamById(id)?.name || `Team ${id}`).trim();
  const box = state.boxscores[week]?.byTeam || {};
  const isStarter = (p) => p.slot !== 'BE' && p.slot !== 'IR';

  // Which round (or consolation game) a team is playing in that week.
  const bracket = StoryEngine.playoffs(state.schedule, regular, state.lastWeek);
  const playoffStage = (teamId, w = week) => {
    const round = bracket.rounds.find((r) => r.week === w);
    return round?.games.some((g) => g.a === teamId || g.b === teamId) ? round.name : 'consolation';
  };

  const lineupOf = (teamId) => {
    const list = box[teamId] || [];
    const bench = list.filter((p) => p.slot === 'BE');
    return {
      starters: list.filter(isStarter).sort((x, y) => POS_ORDER.indexOf(x.slot) - POS_ORDER.indexOf(y.slot)).map((p) => ({
        slot: p.slot, player: p.name, pos: p.pos, points: r1(p.pts), projected: r1(p.projPre),
        scoring: (p.breakdown || []).map((x) => `${x.count != null ? Math.round(x.count * 100) / 100 + ' ' : ''}${STAT_LABELS[x.id] || 'stat ' + x.id} ${x.pts > 0 ? '+' : ''}${r1(x.pts)}`).join(', ') || undefined,
      })),
      benchPoints: r1(bench.reduce((sum, p) => sum + (p.pts || 0), 0)),
      bestBench: bench.filter((p) => p.pts > 0).sort((x, y) => y.pts - x.pts).slice(0, 3)
        .map((p) => ({ player: p.name, pos: p.pos, points: r1(p.pts) })),
    };
  };

  const allGames = matchupsForWeek(week);
  const games = allGames.filter((m) => m.home.teamId != null && m.away.teamId != null); // playoff byes have one side
  const matchups = games.map((m) => {
    const decided = m.winner === 'HOME' || m.winner === 'AWAY';
    const side = (s) => ({
      team: name(m[s].teamId), manager: teamById(m[s].teamId)?.owner, score: r1(m[s].score),
      projectedTotal: decided ? undefined : r1(m[s].proj),
      winProbability: decided || m[s].winProb == null ? undefined : `${pct(m[s].winProb)}%`,
      lineup: lineupOf(m[s].teamId),
    });
    const margin = Math.abs((m.home.score || 0) - (m.away.score || 0));
    return {
      status: decided ? 'final' : (week === cur ? 'in progress (not final yet)' : 'not final'),
      home: side('home'),
      away: side('away'),
      winner: decided ? name(m[m.winner === 'HOME' ? 'home' : 'away'].teamId) : null,
      margin: r1(margin),
      stage: week > regular ? playoffStage(m.home.teamId) : undefined,
      allTimeSeries: allTimeSeries(m.home.teamId, m.away.teamId, h2h) || 'first meeting before this season',
    };
  });

  // Highlights worked out here so the writer doesn't have to do arithmetic.
  const teamScores = games.flatMap((m) => [m.home, m.away]).map((s) => ({ team: name(s.teamId), score: r1(s.score) }));
  teamScores.sort((x, y) => y.score - x.score);
  const byMargin = [...matchups].sort((x, y) => x.margin - y.margin);
  const allStarters = Object.entries(box).flatMap(([teamId, list]) =>
    list.filter(isStarter).map((p) => ({ ...p, team: name(Number(teamId)) })));
  const fmtPlayer = (p) => ({ player: p.name, pos: p.pos, team: p.team, points: r1(p.pts), projected: r1(p.projPre) });
  const highlights = {
    highScore: teamScores[0],
    lowScore: teamScores[teamScores.length - 1],
    closestGame: byMargin[0] ? `${byMargin[0].home.team} vs ${byMargin[0].away.team}, margin ${byMargin[0].margin}` : null,
    biggestBlowout: byMargin.length ? `${byMargin[byMargin.length - 1].winner || byMargin[byMargin.length - 1].home.team} by ${byMargin[byMargin.length - 1].margin}` : null,
    topPerformers: [...allStarters].sort((x, y) => (y.pts || 0) - (x.pts || 0)).slice(0, 6).map(fmtPlayer),
    biggestBusts: allStarters.filter((p) => p.projPre >= 8 && p.pts != null)
      .sort((x, y) => (x.pts - x.projPre) - (y.pts - y.projPre)).slice(0, 4).map(fmtPlayer),
    mostPointsLeftOnBench: matchups.flatMap((m) => [m.home, m.away])
      .sort((x, y) => y.lineup.benchPoints - x.lineup.benchPoints).slice(0, 2)
      .map((s) => ({ team: s.team, benchPoints: s.lineup.benchPoints, best: s.lineup.bestBench[0] })),
  };

  // One line per game up to this week, for streaks and callbacks. Later weeks
  // stay out, so a late recap can't give away what happened next.
  const seasonResults = [];
  for (let w = 1; w <= week; w++) {
    const lines = matchupsForWeek(w)
      .filter((m) => m.home.teamId != null && m.away.teamId != null)
      .filter((m) => m.winner === 'HOME' || m.winner === 'AWAY' || (m.home.score || m.away.score))
      .map((m) => {
        const [win, lose] = m.winner === 'AWAY' ? [m.away, m.home] : [m.home, m.away];
        const final = m.winner === 'HOME' || m.winner === 'AWAY';
        return `${name(win.teamId)} ${r1(win.score)} ${final ? 'def.' : 'vs'} ${name(lose.teamId)} ${r1(lose.score)}${final ? '' : ' (in progress)'}`;
      });
    if (lines.length) seasonResults.push({ week: w, games: lines });
  }

  const playoffSpots = state.playoffTeamCount || 6;
  // Where every team stood after this week, and how it got there.
  const season = StoryEngine.build(StoryEngine.gamesFromSchedule(state.schedule, 1, Math.min(week, regular)));
  // Records and places stop at the regular season; streaks run through the playoffs.
  const full = week > regular ? StoryEngine.build(StoryEngine.gamesFromSchedule(state.schedule, 1, week)) : season;
  const teamArcs = Object.entries(season.logs).map(([id, log]) => {
    const now = log[log.length - 1], all = full.logs[id], run = StoryEngine.streakAt(all);
    return {
      rank: now.place, team: name(Number(id)), manager: teamById(Number(id))?.owner, record: StoryEngine.recText(now),
      pointsFor: r1(now.pf), inPlayoffSpot: now.place <= playoffSpots,
      streak: `${run.type}${run.n}`,
      placeByWeek: log.map((g) => g.place).join(' '),
      resultsByWeek: log.map((g) => g.res).join(''),
      lastThree: all.slice(-3).map((g) => `Wk ${g.week}: ${g.res} ${r1(g.pts)}-${r1(g.oppPts)} vs ${name(g.opp)}`),
      seasonSoFar: log.length >= 6 ? StoryEngine.chapters(log, season, { name }).map((c) => `Weeks ${c.from}-${c.to}: ${c.record}, ${StoryEngine.ord(c.place)} by the end (${c.title.toLowerCase()})`) : undefined,
    };
  }).sort((a, b) => a.rank - b.rank);

  // Streaks, rematches, climbs and slides, worked out so the writer doesn't have to spot them.
  const storylines = StoryEngine.threads(full, name)
    .filter((t) => week <= regular || t.kind !== 'standings')   // standings are locked in the playoffs
    .slice(0, 16).map((t) => t.text);
  const playoffs = week > regular ? bracket.rounds.filter((r) => r.week <= week).map((r) => ({
    week: r.week, round: r.name, byes: r.byes.map(name),
    results: r.games.map((g) => (g.winner == null ? `${name(g.a)} vs ${name(g.b)}, not decided` : `${name(g.winner)} knocked out ${name(g.winner === g.a ? g.b : g.a)}`)),
  })) : undefined;

  // The week after the recap: who plays whom, with projections, for the prediction.
  const nextWeek = week < cur ? week + 1 : null;
  const upcoming = nextWeek ? matchupsForWeek(nextWeek).filter((m) => m.home.teamId != null && m.away.teamId != null).map((m) => ({
    stage: nextWeek > regular ? playoffStage(m.home.teamId, nextWeek) : undefined,
    home: name(m.home.teamId), away: name(m.away.teamId),
    homeScoreSoFar: r1(m.home.score), awayScoreSoFar: r1(m.away.score),
    homeProjected: r1(m.home.proj), awayProjected: r1(m.away.proj),
    homeWinProbability: m.home.winProb == null ? undefined : `${pct(m.home.winProb)}%`,
    allTimeSeries: allTimeSeries(m.home.teamId, m.away.teamId, h2h) || undefined,
  })) : null;

  const recentTrades = (state.allTrades || [])
    .filter((t) => t.status !== 'Pending')
    .slice(-8)
    .map((t) => {
      const offered = safeParse(t.assestsOffered) || {};
      const requested = safeParse(t.assetsRequested) || {};
      const namesFor = (side) => [
        ...(side.players || []).map((p) => `${p.name} (${p.pos})`),
        ...(side.picks || []).map((p) => `${p.year} R${p.round}`),
      ].join(', ');
      return {
        proposing: t.teamProposing,
        receiving: t.teamReceiving,
        status: t.status,
        proposingSent: namesFor(offered),
        receivingSent: namesFor(requested),
      };
    });

  // Every newsletter before this one this season, oldest first and in full, so the next one
  // can pick up its threads, jokes and predictions.
  const previousNewsletters = (await fetchFrontPageRows())
    .filter((r) => r.season === CONFIG.SEASON)
    .map((r) => ({ week: parseInt(r.weekNumber, 10) || 0, headline: r.headline, story: r.storyText }))
    .filter((r) => r.week && r.week < week).sort((a, b) => a.week - b.week);
  const covered = new Set(previousNewsletters.map((r) => r.week));
  const firstCovered = previousNewsletters[0]?.week ?? week;
  const weeksWithNoNewsletter = Array.from({ length: Math.max(0, week - firstCovered) }, (_, i) => firstCovered + i).filter((w) => !covered.has(w));

  return {
    league: 'Woodson Clan Championship',
    format: '12-team dynasty, full PPR (TE 1.5 PPR), 6-pt passing TD, lineup 1QB/2RB/2WR/1TE/3FLEX',
    season: CONFIG.SEASON,
    recapWeek: week,
    currentWeek: cur,
    playoffSpots,
    matchups,
    highlights,
    storylines,
    playoffs,
    teamArcs,
    seasonResults,
    upcomingWeek: upcoming ? { week: nextWeek, matchups: upcoming } : null,
    recentTrades,
    previousNewsletters,
    weeksWithNoNewsletter,
  };
}

async function callAnthropic(apiKey, model, system, userPrompt) {
  // Direct browser access requires anthropic-dangerous-direct-browser-access: true
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model,
      max_tokens: 3000,
      system,
      messages: [{ role: 'user', content: userPrompt }],
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Anthropic ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = await res.json();
  return data.content?.[0]?.text || '';
}

/* The newsletter's writing rules. The season is one running story and each issue
 * is the next chapter: pick up old threads, move them forward, leave new ones. */
function newsletterPrompt(week, dump) {
  const first = !dump.previousNewsletters.length;
  const system = `You are the beat writer for the "Woodson Clan Championship", a dynasty fantasy league of family and friends. You have covered this league all season and you remember everything you wrote. The season is one long story, and each newsletter is its next chapter.

Your voice is sharp, witty and conversational. Light profanity is fine. You respect the in-jokes of the group and tease people with affection.

Always respond with valid JSON only, no markdown fences.`;
  const userPrompt = `Here is everything on Week ${week} and the season so far, as JSON:

${JSON.stringify(dump)}

What's in it:
- previousNewsletters: every issue you've written, oldest first. This is your memory.
- storylines: streaks, rematches, climbs and slides, biggest first.
- teamArcs: each team's place, record and results by week, and the shape of its season so far.
- playoffs: rounds and results, once the playoffs start.
- matchups, highlights, seasonResults, upcomingWeek, recentTrades: this week's details.

Write the Week ${week} newsletter as the next chapter of the season.

HOW TO TELL IT
1. Pick ONE main storyline for the week: the result that changed the season most, or the thread your readers are waiting on. Build the issue around it.
2. ${first ? 'This is the first issue. Introduce the main characters and set up two or three threads to follow.' : 'Open by picking up a thread from your last issue. Say what readers were left waiting on, then what happened.'}
3. ${first ? 'End on what each thread needs next.' : 'Check your last prediction. In a sentence, own it if you were wrong or gloat if you were right.'}
4. Carry two or three other running threads forward. For each: where it stood, what happened this week, what it means now.
5. Give results their history. "Their sixth straight, after sitting 11th in Week 8" beats "they won by 7".
6. Move from one game to the next with cause and contrast. One result should lead to the other. Never go game by game down a list.
7. Mention every matchup at least once. Minor games can share a sentence.
8. Call back to your own old jokes and nicknames when they still fit. Never repeat a line, a headline angle or an opening you've already used.
${dump.weeksWithNoNewsletter.length ? `9. There was no newsletter for Week ${dump.weeksWithNoNewsletter.join(', ')}. If something there matters to a thread, catch readers up in a clause.\n` : ''}${dump.playoffs ? 'PLAYOFFS: the bracket is the main story. Say whose season ended, and look back in a line at the road that got them there. Consolation games get a sentence or two.\n' : ''}
END WITH: what's at stake next week, one prediction from the upcoming matchups and projections, and the question readers should be asking until then.${dump.upcomingWeek ? '' : ' There is no upcoming week in the data, so skip the prediction and close the loop instead.'}

FACTS
- Use only the numbers, names and events in the data. Never invent a score, stat, quote, player or past event.
- Only refer back to something if it is in previousNewsletters, seasonResults, storylines or teamArcs.
- If an old issue disagrees with the data, trust the data.
- If a game's status isn't final, say it's still in progress.
- Work in the week's top performers, worst busts and painful bench points where they serve the story. Skip the ones that don't.

Respond as JSON with exactly two fields:
{
  "headline": "...short bold headline about the main storyline (max 10 words)",
  "storyText": "...350-450 words, plain text, paragraphs separated by \\n\\n"
}`;
  return { system, userPrompt };
}

async function handlePressGenerate() {
  const key = $('#press-key').value.trim();
  if (!key) { toast('Paste an Anthropic API key', 'error'); return; }
  pressSession.apiKey = key;
  pressSession.model = $('#press-model').value;
  pressSession.week = parseInt($('#press-week').value, 10) || 1;

  const btn = $('#press-generate');
  const regenBtn = $('#press-regen');
  [btn, regenBtn].forEach((b) => { if (b) b.disabled = true; });

  const oldBtnText = btn ? btn.textContent : null;
  if (btn) btn.textContent = 'Generating...';

  try {
    const dump = await generateWeeklyDataDump(pressSession.week);
    const { system, userPrompt } = newsletterPrompt(pressSession.week, dump);

    const out = await callAnthropic(key, pressSession.model, system, userPrompt);

    // Parse JSON (Claude can sometimes wrap in ```json fences; strip if present)
    const cleaned = out.replace(/```json\s*|```\s*$/g, '').trim();
    let parsed;
    try { parsed = JSON.parse(cleaned); }
    catch {
      // Fallback: try to extract a JSON block
      const match = cleaned.match(/\{[\s\S]*\}/);
      parsed = match ? JSON.parse(match[0]) : { headline: 'Week ' + pressSession.week, storyText: cleaned };
    }
    pressSession.draft = parsed;
    $('#press-headline').value = parsed.headline || '';
    $('#press-story').value = parsed.storyText || '';
    $('#press-step-key').hidden = true;
    $('#press-step-draft').hidden = false;
    toast('Newsletter draft ready', 'success');
  } catch (err) {
    console.error(err);
    toast('Generation failed: ' + (err.message || 'unknown'), 'error');
  } finally {
    [btn, regenBtn].forEach((b) => { if (b) b.disabled = false; });
    if (btn && oldBtnText) btn.textContent = oldBtnText;
  }
}

async function handlePressPublish() {
  const headline = $('#press-headline').value.trim();
  const storyText = $('#press-story').value.trim();
  if (!headline || !storyText) { toast('Headline and story required', 'error'); return; }

  const btn = $('#press-publish');
  btn.disabled = true;
  try {
    const row = {
      weekNumber: pressSession.week,
      headline,
      storyText,
      createdAt: new Date().toISOString(),
    };
    const res = await fetch(`${CONFIG.SHEETS_BASE}/newsletter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([row]),
    });
    if (!res.ok) {
      const body = await res.text();
      // Likely missing sheet
      if (body.includes('parse range')) {
        toast('Add a "newsletter" sheet first (see instructions)', 'error');
      } else {
        toast('Publish failed: ' + res.status, 'error');
      }
      return;
    }
    toast('🚀 Published to league!', 'success');
    if (typeof pushEvent === 'function') pushEvent('newsletter', null, headline);
    $('#press-modal').hidden = true;
    // Refresh front page
    loadFrontPage();
  } catch (err) {
    console.error(err);
    toast('Publish failed', 'error');
  } finally {
    btn.disabled = false;
  }
}

/* End V2.1 additions */

/* ===========================================================
 *  V2.2 ADDITIONS — Positional rankings, Player Profile Modal,
 *  Master Player Index, badge-year tooltips, PPG everywhere
 * =========================================================== */

/* -------- Dynamic Positional Rankings -------- *
 * Walks every player on every current roster, groups by position,
 * sorts by actual season points (falls back to projected when no actuals yet),
 * returns a lookup playerId → "WR13"-style label.
 */
let _posRankCache = null;
function buildPositionalRankings() {
  const byPos = {};
  state.teams.forEach((t) => {
    t.roster.forEach((p) => {
      if (!p.pos || p.pos === '—') return;
      const act = actualPoints(p);
      const proj = projectedPoints(p);
      const score = (act != null && act > 0) ? act : (proj != null ? proj : 0);
      (byPos[p.pos] = byPos[p.pos] || []).push({ id: p.id, name: p.name, score });
    });
  });
  const out = {};
  Object.entries(byPos).forEach(([pos, arr]) => {
    arr.sort((a, b) => b.score - a.score);
    arr.forEach((p, i) => { out[p.id] = `${pos}${i + 1}`; });
  });
  _posRankCache = out;
  return out;
}
function positionalRankFor(playerId) {
  if (!_posRankCache) buildPositionalRankings();
  return _posRankCache[playerId] || null;
}
// Invalidate cache when ESPN data reloads
const _origLoadLeagueData = loadLeagueData;
loadLeagueData = async function (...args) {
  const r = await _origLoadLeagueData(...args); // pass through (e.g. silent polling)
  _posRankCache = null;
  return r;
};

/* -------- Player Profile Modal -------- */

function performanceTier(pts) {
  if (pts < 5)  return 'tier-bust';
  if (pts < 10) return 'tier-low';
  if (pts < 18) return 'tier-mid';
  if (pts < 28) return 'tier-good';
  return 'tier-elite';
}

function ownerTeamOf(playerId) {
  for (const t of state.teams) {
    if (t.roster.some((p) => p.id === playerId)) return t;
  }
  return null;
}

// Standalone profile photo (no overlay pos-tag) — used in the modal header
// so the position badge can't mask the player's face.
function profilePhotoHTML(player) {
  if (!player || !player.id) {
    return `<div class="profile-photo-fallback">${escapeHtml(player?.pos || '?')}</div>`;
  }
  const src = `${CONFIG.ESPN_HEADSHOT}${player.id}.png`;
  return `
    <img class="profile-photo" src="${src}" alt="${escapeHtml(player.name || '')}"
         onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';" />
    <div class="profile-photo-fallback" style="display:none;">${escapeHtml(player.pos || '?')}</div>
  `;
}

function openPlayerProfile(playerId) {
  track('action', 'player_card');
  const player = findPlayerAnywhere(playerId);
  if (!player) { toast('Player not in any roster', 'error'); return; }
  const owner = ownerTeamOf(playerId);
  const rank = positionalRankFor(playerId);
  const ppg = ppgFor(player);
  const cons = consistencyScoreFor(player);
  const log = weeklyActualLog(player);

  // Clean modal header: photo lives alone in a circle; position tag is inline metadata
  $('#player-profile-header').innerHTML = `
    <button class="modal-close" id="player-profile-close" aria-label="Close">×</button>
    <div class="profile-photo-wrap clean">${profilePhotoHTML(player)}</div>
    <div style="min-width:0;flex:1;">
      <h2 class="profile-name">${escapeHtml(player.name)}</h2>
      <div class="profile-meta-line">
        <span class="pos-chip pos-${player.pos}">${escapeHtml(player.pos)}</span>
        ${rank ? `<span class="rank-chip">${escapeHtml(rank)}</span>` : ''}
        <span class="owner-chip">${escapeHtml(owner ? owner.name.toUpperCase() : player.waiver?.st === 'WA' ? 'ON WAIVERS' : 'FREE AGENT')}</span>
        ${player.injuryStatus && player.injuryStatus !== 'ACTIVE' ? `<span class="injury-chip">${escapeHtml(injuryLabel(player.injuryStatus))}</span>` : ''}
      </div>
      <button type="button" class="wl-star${typeof wlHas === 'function' && wlHas(playerId) ? ' on' : ''}" id="player-watch-btn">${typeof wlHas === 'function' && wlHas(playerId) ? '★ Watching' : '☆ Watch'}</button>
    </div>
  `;
  $('#player-profile-close').onclick = () => { $('#player-profile-modal').hidden = true; };
  $('#player-watch-btn').onclick = (e) => {
    if (typeof wlToggle !== 'function') return;
    const on = wlToggle(playerId);
    e.currentTarget.classList.toggle('on', on);
    e.currentTarget.textContent = on ? '★ Watching' : '☆ Watch';
    if (typeof RS !== 'undefined' && RS.sub === 'watch' && typeof rsRenderWatch === 'function') rsRenderWatch();
  };

  const body = $('#player-profile-body');
  if (!log.length) {
    body.innerHTML = `
      <div class="profile-stats">
        <div class="profile-stat"><div class="label">PPG</div><div class="val">—</div></div>
        <div class="profile-stat"><div class="label">Consistency</div><div class="val">—</div></div>
        <div class="profile-stat"><div class="label">Season Pts</div><div class="val">${(actualPoints(player) ?? projectedPoints(player) ?? 0).toFixed(1)}</div></div>
      </div>
      <p class="empty">No completed games yet this season. Weekly performance will populate here once games are played.</p>
    `;
  } else {
    const maxPts = Math.max(...log.map((w) => w.points), 1);
    body.innerHTML = `
      <div class="profile-stats">
        <div class="profile-stat"><div class="label">PPG</div><div class="val">${ppg != null ? ppg.toFixed(1) : '—'}</div></div>
        <div class="profile-stat"><div class="label">Consistency</div><div class="val">${cons != null ? cons + '%' : '—'}</div></div>
        <div class="profile-stat"><div class="label">Season Pts</div><div class="val">${(actualPoints(player) ?? 0).toFixed(1)}</div></div>
      </div>
      <div class="weekly-bars">
        ${log.map((w) => {
          const height = Math.max(4, (w.points / maxPts) * 100);
          return `<div class="weekly-bar ${performanceTier(w.points)}" style="height:${height}%;" title="Week ${w.week}: ${w.points.toFixed(1)} pts"><span class="v">${w.points.toFixed(0)}</span></div>`;
        }).join('')}
      </div>
      <div class="weekly-labels">
        ${log.map((w) => `<span>W${w.week}</span>`).join('')}
      </div>
      <div class="weekly-legend">
        <span><span class="swatch" style="background:#ff4d6d;"></span>Bust <5</span>
        <span><span class="swatch" style="background:#ffa500;"></span>Low <10</span>
        <span><span class="swatch" style="background:#4cc9f0;"></span>Mid <18</span>
        <span><span class="swatch" style="background:#a8ff3d;"></span>Good <28</span>
        <span><span class="swatch" style="background:linear-gradient(180deg,#f1c40f,#a8ff3d);"></span>Elite 28+</span>
      </div>
    `;
  }

  body.insertAdjacentHTML('afterbegin', rxBar('player', playerId, 'rx-profile'));
  // Append Historical Career Arc (scans state.history across all years)
  body.insertAdjacentHTML('beforeend', historicalCareerArcHTML(playerId));
  // Dynasty Outlook: trade values, contract, injuries (trade-calc.js)
  if (typeof tcEnhanceProfile === 'function') tcEnhanceProfile(playerId);
  // Latest news (research.js)
  if (typeof rsEnhanceProfile === 'function') rsEnhanceProfile(playerId);

  $('#player-profile-modal').hidden = false;

  // Lazy-load history if it isn't cached yet, then re-inject the arc table
  if (!state.historyLoaded) {
    ensureHistoryLoaded().then(() => {
      const existing = body.querySelector('.career-arc');
      if (existing) existing.outerHTML = historicalCareerArcHTML(playerId);
    });
  }
}

function historicalCareerArcHTML(playerId) {
  const pid = String(playerId);
  const rows = [];
  Object.keys(state.history).map(Number).sort().forEach((year) => {
    const season = state.history[year];
    if (!season) return;
    const meta = season.playerMap?.[pid];
    if (!meta) return;
    // Find the team that rostered this player at season end
    let ownerLabel = '—';
    if (season.rosters) {
      for (const [teamId, roster] of Object.entries(season.rosters)) {
        if (roster.some((p) => String(p.playerId) === pid)) {
          const memberId = season.teamToMemberId[teamId];
          const member = (season.members || []).find((m) => m.id === memberId);
          const team = (season.teams || []).find((t) => String(t.id) === String(teamId));
          const teamName = team ? (((team.location ? team.location + ' ' : '') + (team.nickname || '')).trim() || team.name) : `Team ${teamId}`;
          ownerLabel = member ? `${(member.firstName || '') + ' ' + (member.lastName || '')}`.trim() || teamName : teamName;
          ownerLabel = `${teamName}${member ? ` · ${ownerLabel}` : ''}`;
          break;
        }
      }
    }
    const weeks = meta.weeksPlayed || 0;
    const total = meta.seasonPoints ?? null;
    const ppg = (total != null && weeks > 0) ? total / weeks : null;
    rows.push({ year, owner: ownerLabel, total, weeks, ppg });
  });
  if (!rows.length) {
    return `
      <div class="career-arc">
        <h4>📜 Historical Career Arc</h4>
        <p class="empty" style="text-align:left;padding:14px 0;">No prior historical league entries found.</p>
      </div>
    `;
  }
  return `
    <div class="career-arc">
      <h4>📜 Historical Career Arc</h4>
      <table class="career-arc-table">
        <thead>
          <tr><th>Year</th><th>Team / Owner</th><th class="num">Pts</th><th class="num">Wks</th><th class="num">PPG</th></tr>
        </thead>
        <tbody>
          ${rows.map((r) => `
            <tr>
              <td><b>${r.year}</b></td>
              <td>${escapeHtml(r.owner)}</td>
              <td class="num">${r.total != null ? r.total.toFixed(1) : '—'}</td>
              <td class="num">${r.weeks || '—'}</td>
              <td class="num">${r.ppg != null ? r.ppg.toFixed(1) : '—'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

// Delegate clicks on any player row to open the profile modal.
// Action buttons inside the row (e.g. Trade For, Block) take priority and short-circuit.
document.addEventListener('click', (e) => {
  // Ignore if the click was on an actionable button or its descendants
  if (e.target.closest('.player-action, button, input, label, select, a')) return;
  const row = e.target.closest('.player-row, .prow[data-player-id]');
  if (!row) return;
  // Try several signals: data-player-id, the photo's player-id, or first checkbox value
  let pid = parseInt(row.dataset.playerId, 10);
  if (!pid) {
    const img = row.querySelector('.player-photo');
    if (img) {
      const m = img.src.match(/\/(\d+)\.png/);
      if (m) pid = parseInt(m[1], 10);
    }
  }
  if (pid) openPlayerProfile(pid);
});

/* -------- Master Player Index (Vault subview) -------- */

const playerIndexState = {
  sortKey: 'totalPts',
  sortDir: 'desc',
  posFilter: '',
  search: '',
};

function buildMasterPlayerIndex() {
  const agg = new Map();  // playerId → {name, pos, totalPts, weeksPlayed, high, low, seasons}
  Object.values(state.history).forEach((season) => {
    Object.entries(season.playerMap || {}).forEach(([pid, meta]) => {
      const cur = agg.get(pid) || { id: pid, name: meta.fullName || `#${pid}`, pos: meta.pos || '—', totalPts: 0, weeksPlayed: 0, high: -Infinity, low: Infinity, seasons: 0 };
      if (meta.seasonPoints != null) cur.totalPts += meta.seasonPoints;
      if (meta.weeksPlayed) cur.weeksPlayed += meta.weeksPlayed;
      if (meta.seasonHigh != null) cur.high = Math.max(cur.high, meta.seasonHigh);
      if (meta.seasonLow != null) cur.low = Math.min(cur.low, meta.seasonLow);
      cur.seasons += 1;
      // Prefer the most recent non-null name/pos
      if (meta.fullName) cur.name = meta.fullName;
      if (meta.pos) cur.pos = meta.pos;
      agg.set(pid, cur);
    });
  });
  return Array.from(agg.values()).map((r) => ({
    ...r,
    ppg: r.weeksPlayed ? r.totalPts / r.weeksPlayed : null,
    high: r.high === -Infinity ? null : r.high,
    low: r.low === Infinity ? null : r.low,
  }));
}

function renderPlayerIndex() {
  const body = $('#player-index-body');
  if (!body) return;
  let rows = buildMasterPlayerIndex();

  if (playerIndexState.posFilter) {
    rows = rows.filter((r) => r.pos === playerIndexState.posFilter);
  }
  if (playerIndexState.search) {
    const q = playerIndexState.search.toLowerCase();
    rows = rows.filter((r) => r.name.toLowerCase().includes(q));
  }
  const { sortKey, sortDir } = playerIndexState;
  rows.sort((a, b) => {
    const av = a[sortKey], bv = b[sortKey];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (typeof av === 'string') return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
    return sortDir === 'asc' ? av - bv : bv - av;
  });

  // Update header sort indicators
  $$('.player-index thead th').forEach((th) => {
    th.classList.remove('asc', 'desc');
    if (th.dataset.sort === sortKey) th.classList.add(sortDir);
  });

  body.innerHTML = rows.slice(0, 500).map((r) => `
    <tr data-player-id="${escapeHtml(r.id)}">
      <td>${escapeHtml(r.name)}</td>
      <td><span class="pos-tag pos-${r.pos}">${escapeHtml(r.pos)}</span></td>
      <td class="num">${r.totalPts.toFixed(1)}</td>
      <td class="num">${r.ppg != null ? r.ppg.toFixed(1) : '—'}</td>
      <td class="num">${r.high != null ? r.high.toFixed(1) : '—'}</td>
      <td class="num">${r.low != null ? r.low.toFixed(1) : '—'}</td>
      <td class="num">${r.seasons}</td>
    </tr>
  `).join('') || `<tr><td colspan="7" class="empty">No players match the current filter.</td></tr>`;

  // Row click opens the profile modal if the player is on a current roster
  body.querySelectorAll('tr').forEach((tr) => {
    tr.onclick = () => {
      const pid = parseInt(tr.dataset.playerId, 10);
      if (pid) openPlayerProfile(pid);
    };
  });
}

function wirePlayerIndexControls() {
  const search = $('#player-index-search');
  const filter = $('#player-index-pos-filter');
  if (search && !search.dataset.wired) {
    search.oninput = () => { playerIndexState.search = search.value; renderPlayerIndex(); };
    search.dataset.wired = '1';
  }
  if (filter && !filter.dataset.wired) {
    filter.onchange = () => { playerIndexState.posFilter = filter.value; renderPlayerIndex(); };
    filter.dataset.wired = '1';
  }
  $$('.player-index thead th').forEach((th) => {
    if (th.dataset.wired) return;
    th.onclick = () => {
      const key = th.dataset.sort;
      if (!key) return;
      if (playerIndexState.sortKey === key) {
        playerIndexState.sortDir = playerIndexState.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        playerIndexState.sortKey = key;
        playerIndexState.sortDir = ['totalPts', 'ppg', 'high', 'seasons'].includes(key) ? 'desc' : 'asc';
      }
      renderPlayerIndex();
    };
    th.dataset.wired = '1';
  });
}

/* End V2.2 additions */

/* ===========================================================
 *  V2.3 ADDITIONS — Historical Manager Index, Career Luck Matrix,
 *  Volatility Index, Rivalry Heatmap, All-Play Reality timeline,
 *  Historical Trauma Ledger, DNA Explainer
 * =========================================================== */

/* -------- Manager Ledger aggregation (lifetime metrics) -------- */
function computeManagerLedger() {
  const managers = getAllManagers();
  return managers.map((m) => {
    let wins = 0, losses = 0, ties = 0;
    let careerPF = 0, careerPA = 0;
    let fullPF = 0, fullPA = 0, fullSeasons = 0; // averages skip a season that just started
    let allTimeHigh = -Infinity, allTimeLow = Infinity;
    let weekly = [];  // every single-week score across all years
    let seasons = 0;
    let perYear = {};

    Object.values(state.history).forEach((season) => {
      const t = teamInSeasonByMember(season, m.id);
      if (!t) return;
      seasons++;
      const rec = t.record?.overall || {};
      const yrWins = rec.wins || 0, yrLosses = rec.losses || 0, yrTies = rec.ties || 0;
      wins += yrWins; losses += yrLosses; ties += yrTies;
      careerPF += rec.pointsFor || 0;
      careerPA += rec.pointsAgainst || 0;
      if (fullSeason(season)) { fullSeasons++; fullPF += rec.pointsFor || 0; fullPA += rec.pointsAgainst || 0; }

      let yrWeekly = [];
      (season.schedule || []).forEach((g) => {
        const isHome = g.home?.teamId === t.id;
        const isAway = g.away?.teamId === t.id;
        if (!isHome && !isAway) return;
        const mp = isHome ? (g.home?.totalPoints || 0) : (g.away?.totalPoints || 0);
        const op = isHome ? (g.away?.totalPoints || 0) : (g.home?.totalPoints || 0);
        if (mp === 0 && op === 0) return;
        weekly.push(mp);
        yrWeekly.push(mp);
        if (mp > allTimeHigh) allTimeHigh = mp;
        if (mp < allTimeLow)  allTimeLow  = mp;
      });
      const yrGames = yrWins + yrLosses + yrTies;
      perYear[season.seasonId] = {
        wins: yrWins, losses: yrLosses, ties: yrTies, games: yrGames,
        actualPct: yrGames ? (yrWins + 0.5 * yrTies) / yrGames : 0,
        weekly: yrWeekly,
      };
    });

    const games = wins + losses + ties;
    const winPct = games ? (wins + 0.5 * ties) / games : 0;
    const careerPPG = weekly.length ? weekly.reduce((s, x) => s + x, 0) / weekly.length : 0;

    return {
      id: m.id,
      name: memberLabel(m),
      seasons,
      wins, losses, ties,
      record: `${wins}-${losses}${ties ? '-' + ties : ''}`,
      winPct,
      careerPF, careerPA,
      careerPPG,
      avgPF: fullSeasons ? fullPF / fullSeasons : 0,
      avgPA: fullSeasons ? fullPA / fullSeasons : 0,
      allTimeHigh: allTimeHigh === -Infinity ? 0 : allTimeHigh,
      allTimeLow: allTimeLow === Infinity ? 0 : allTimeLow,
      weekly,
      perYear,
    };
  }).filter((row) => row.seasons > 0);
}

/* -------- Master Manager Ledger Table -------- */
const managerIndexState = { sortKey: 'winPct', sortDir: 'desc' };

function renderManagerLedger() {
  const body = $('#manager-index-body');
  if (!body) return;
  const rows = computeManagerLedger();
  const { sortKey, sortDir } = managerIndexState;
  rows.sort((a, b) => {
    const av = a[sortKey], bv = b[sortKey];
    if (typeof av === 'string') return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
    return sortDir === 'asc' ? av - bv : bv - av;
  });
  $$('.manager-index thead th').forEach((th) => {
    th.classList.remove('asc', 'desc');
    if (th.dataset.sort === sortKey) th.classList.add(sortDir);
  });
  body.innerHTML = rows.map((r) => `
    <tr>
      <td class="name">${escapeHtml(r.name)}</td>
      <td class="num">${r.seasons}</td>
      <td>${escapeHtml(r.record)}</td>
      <td class="num">${(r.winPct * 100).toFixed(1)}%</td>
      <td class="num">${r.careerPF.toFixed(0)}</td>
      <td class="num">${r.careerPPG.toFixed(1)}</td>
      <td class="num">${r.allTimeHigh.toFixed(1)}</td>
      <td class="num">${r.allTimeLow.toFixed(1)}</td>
    </tr>
  `).join('') || `<tr><td colspan="8" class="empty">No manager history available.</td></tr>`;
}

function wireManagerLedgerSorting() {
  $$('.manager-index thead th').forEach((th) => {
    if (th.dataset.wired) return;
    th.onclick = () => {
      const key = th.dataset.sort;
      if (!key) return;
      if (managerIndexState.sortKey === key) {
        managerIndexState.sortDir = managerIndexState.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        managerIndexState.sortKey = key;
        managerIndexState.sortDir = ['winPct', 'careerPF', 'careerPPG', 'seasons', 'allTimeHigh'].includes(key) ? 'desc' : 'asc';
      }
      renderManagerLedger();
    };
    th.dataset.wired = '1';
  });
}

/* -------- Career Luck Matrix Scatter (lifetime avg PF vs PA) -------- */
let _alltimeLuckChart = null;
function renderAllTimeLuckChart() {
  const canvas = $('#alltime-luck-chart');
  if (!canvas || typeof Chart === 'undefined') return;
  const data = _luckAllTimeData();
  if (!data.length) return;
  const medX = _median(data.map((d) => d.x));
  const medY = _median(data.map((d) => d.y));

  if (_alltimeLuckChart) _alltimeLuckChart.destroy();
  _alltimeLuckChart = new Chart(canvas.getContext('2d'), {
    type: 'scatter',
    data: {
      datasets: [{
        label: 'Managers',
        data,
        pointRadius: 0,
        pointHoverRadius: 0,
        pointHitRadius: 0,
        backgroundColor: 'rgba(0,0,0,0)',
        borderColor: 'rgba(0,0,0,0)',
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { position: 'ringAnchor', callbacks: { label: (ctx) => luckTooltip(ctx.raw, 'avg PF', 'avg PA') } },
      },
      scales: {
        x: { grace: '6%', title: { display: true, text: 'Lifetime Avg PF →', color: '#9bb8a9' }, ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        y: { grace: '6%', title: { display: true, text: 'Avg Points Against ↑', color: '#9bb8a9' }, ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
      },
    },
    plugins: [quadrantLinePlugin, teamRingPlugin],
  });
  _alltimeLuckChart.$medX = medX;
  _alltimeLuckChart.$medY = medY;
  _alltimeLuckChart.update();
}

/* -------- Volatility Index Floating Bar Chart -------- *
 * Horizontal bars: data = [low, high]. Custom plugin overlays a bright tick at PPG.
 */
let _volatilityChart = null;
const ppgTickPlugin = {
  id: 'ppgTick',
  afterDatasetsDraw(chart) {
    const ppgValues = chart.$ppg || [];
    const meta = chart.getDatasetMeta(0);
    if (!meta || !meta.data) return;
    const ctx = chart.ctx;
    ctx.save();
    meta.data.forEach((bar, i) => {
      const v = ppgValues[i];
      if (v == null) return;
      const x = chart.scales.x.getPixelForValue(v);
      const y = bar.y;
      const h = bar.height || 16;
      ctx.strokeStyle = '#f1c40f';
      ctx.lineWidth = 3;
      ctx.shadowColor = '#f1c40f';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(x, y - h / 2);
      ctx.lineTo(x, y + h / 2);
      ctx.stroke();
    });
    ctx.restore();
  },
};
function renderVolatilityChart() {
  const canvas = $('#volatility-chart');
  if (!canvas || typeof Chart === 'undefined') return;
  const rows = computeManagerLedger()
    .filter((r) => r.allTimeHigh > 0)
    .sort((a, b) => (b.allTimeHigh - b.allTimeLow) - (a.allTimeHigh - a.allTimeLow));

  if (_volatilityChart) _volatilityChart.destroy();
  _volatilityChart = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels: rows.map((r) => r.name),
      datasets: [{
        label: 'Single-game range',
        data: rows.map((r) => [r.allTimeLow, r.allTimeHigh]),
        backgroundColor: 'rgba(76, 201, 240, 0.45)',
        borderColor: '#4cc9f0',
        borderWidth: 1.5,
        borderRadius: 4,
        borderSkipped: false,
      }],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const r = rows[ctx.dataIndex];
              return `Low ${r.allTimeLow.toFixed(1)} · PPG ${r.careerPPG.toFixed(1)} · High ${r.allTimeHigh.toFixed(1)}`;
            },
          },
        },
      },
      scales: {
        x: { title: { display: true, text: 'Single-game score', color: '#9bb8a9' }, ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        y: { ticks: { color: '#9bb8a9', font: { size: 11, weight: '700' } }, grid: { display: false } },
      },
    },
    plugins: [ppgTickPlugin],
  });
  _volatilityChart.$ppg = rows.map((r) => r.careerPPG);
  _volatilityChart.update();
}

/* -------- 12x12 Rivalry Heatmap -------- */
function computeH2HMatrix() {
  // matrix[memberA.id][memberB.id] = {wins, losses, ties, ptsFor, ptsAgainst, lastGame}
  const managers = getAllManagers();
  const matrix = {};
  managers.forEach((a) => {
    matrix[a.id] = {};
    managers.forEach((b) => {
      matrix[a.id][b.id] = { wins: 0, losses: 0, ties: 0, ptsFor: 0, ptsAgainst: 0, lastGame: null };
    });
  });
  Object.values(state.history).forEach((season) => {
    (season.schedule || []).forEach((g) => {
      const h = g.home, a = g.away;
      if (!h || !a) return;
      const hp = h.totalPoints || 0, ap = a.totalPoints || 0;
      if (hp === 0 && ap === 0) return;
      const hMember = season.teamToMemberId[h.teamId];
      const aMember = season.teamToMemberId[a.teamId];
      if (!hMember || !aMember || hMember === aMember) return;
      // From hMember's POV
      const hCell = matrix[hMember]?.[aMember];
      const aCell = matrix[aMember]?.[hMember];
      if (!hCell || !aCell) return;
      hCell.ptsFor += hp; hCell.ptsAgainst += ap;
      aCell.ptsFor += ap; aCell.ptsAgainst += hp;
      if (hp > ap) { hCell.wins++; aCell.losses++; }
      else if (ap > hp) { aCell.wins++; hCell.losses++; }
      else { hCell.ties++; aCell.ties++; }
      const gameInfo = { season: season.seasonId, week: g.matchupPeriodId, hPts: hp, aPts: ap };
      if (!hCell.lastGame || gameInfo.season > hCell.lastGame.season || (gameInfo.season === hCell.lastGame.season && gameInfo.week > hCell.lastGame.week)) {
        hCell.lastGame = gameInfo;
        aCell.lastGame = gameInfo;
      }
    });
  });
  return { managers, matrix };
}
function abbrevOf(name) {
  return name.split(' ').map((p) => p[0]).join('').toUpperCase().slice(0, 3) || name.slice(0, 3).toUpperCase();
}
function _winPctColor(pct) {
  // 0 = red, 0.5 = gray, 1 = green. Lerp through gray.
  if (pct <= 0.5) {
    const t = pct / 0.5;
    const r = Math.round(231 - (231 - 100) * t);
    const g = Math.round(76 + (110 - 76) * t);
    const b = Math.round(96 + (110 - 96) * t);
    return `rgba(${r},${g},${b},0.82)`;
  } else {
    const t = (pct - 0.5) / 0.5;
    const r = Math.round(100 + (168 - 100) * t);
    const g = Math.round(110 + (255 - 110) * t);
    const b = Math.round(110 + (61 - 110) * t);
    return `rgba(${r},${g},${b},0.85)`;
  }
}
function renderRivalryHeatmap() {
  const grid = $('#rivalry-heatmap');
  if (!grid) return;
  const { managers, matrix } = computeH2HMatrix();
  // Limit to a sensible max (the league fluctuates between 10–12)
  const labels = managers;
  grid.style.gridTemplateColumns = `minmax(110px, max-content) repeat(${labels.length}, 44px)`;

  let html = `<div class="hm-cell corner">vs</div>`;
  labels.forEach((m) => { html += `<div class="hm-cell head" title="${escapeHtml(memberLabel(m))}">${escapeHtml(abbrevOf(memberLabel(m)))}</div>`; });
  labels.forEach((row) => {
    html += `<div class="hm-cell head-row" title="${escapeHtml(memberLabel(row))}">${escapeHtml(memberLabel(row))}</div>`;
    labels.forEach((col) => {
      if (row.id === col.id) {
        html += `<div class="hm-cell diag">—</div>`;
        return;
      }
      const cell = matrix[row.id]?.[col.id];
      const games = (cell.wins || 0) + (cell.losses || 0) + (cell.ties || 0);
      if (!games) {
        html += `<div class="hm-cell empty">·</div>`;
        return;
      }
      const pct = (cell.wins + 0.5 * cell.ties) / games;
      const bg = _winPctColor(pct);
      const label = `${cell.wins}-${cell.losses}${cell.ties ? '-' + cell.ties : ''}`;
      html += `<div class="hm-cell" style="background:${bg};color:${pct > 0.6 || pct < 0.4 ? '#0a1410' : '#fff'};"
        data-row-id="${escapeHtml(row.id)}" data-col-id="${escapeHtml(col.id)}">${label}</div>`;
    });
  });
  grid.innerHTML = html;

  // Tooltip on hover/click
  const tooltip = $('#heatmap-tooltip');
  grid.onmouseover = (e) => showHeatmapTip(e, matrix, managers);
  grid.onmousemove = (e) => positionHeatmapTip(e);
  grid.onmouseout = () => { tooltip.hidden = true; };
  grid.onclick = (e) => showHeatmapTip(e, matrix, managers);
}
function showHeatmapTip(e, matrix, managers) {
  const cell = e.target.closest('.hm-cell[data-row-id]');
  const tooltip = $('#heatmap-tooltip');
  if (!cell || !tooltip) { if (tooltip) tooltip.hidden = true; return; }
  const rowId = cell.dataset.rowId, colId = cell.dataset.colId;
  const row = managers.find((m) => m.id === rowId);
  const col = managers.find((m) => m.id === colId);
  const data = matrix[rowId]?.[colId];
  if (!data || !row || !col) { tooltip.hidden = true; return; }
  const games = data.wins + data.losses + data.ties;
  const avgF = games ? data.ptsFor / games : 0;
  const avgA = games ? data.ptsAgainst / games : 0;
  const last = data.lastGame
    ? `${data.lastGame.season} W${data.lastGame.week}: ${data.lastGame.hPts.toFixed(1)}–${data.lastGame.aPts.toFixed(1)}`
    : '—';
  tooltip.innerHTML = `
    <h5>${escapeHtml(memberLabel(row))} vs ${escapeHtml(memberLabel(col))}</h5>
    <div class="stat">Record: <b>${data.wins}-${data.losses}${data.ties ? '-' + data.ties : ''}</b></div>
    <div class="stat">Avg score: ${avgF.toFixed(1)} – ${avgA.toFixed(1)}</div>
    <div class="stat">Last game: ${last}</div>
  `;
  tooltip.hidden = false;
  positionHeatmapTip(e);
}
function positionHeatmapTip(e) {
  const tooltip = $('#heatmap-tooltip');
  if (!tooltip || tooltip.hidden) return;
  const x = Math.min(window.innerWidth - 280, e.clientX + 14);
  const y = Math.min(window.innerHeight - 120, e.clientY + 14);
  tooltip.style.left = x + 'px';
  tooltip.style.top = y + 'px';
}

/* -------- All-Play Reality Timeline -------- */
let _allplayChart = null;
function renderAllPlayRealityChart(memberId) {
  const canvas = $('#allplay-reality-chart');
  if (!canvas || typeof Chart === 'undefined') return;
  if (!memberId) return;
  // Compute, per year: actual win% AND all-play win% for this manager
  const years = Object.keys(state.history).map(Number).sort();
  const actual = [], allplay = [];
  years.forEach((yr) => {
    const season = state.history[yr];
    if (!season) { actual.push(null); allplay.push(null); return; }
    const myTeam = teamInSeasonByMember(season, memberId);
    if (!myTeam) { actual.push(null); allplay.push(null); return; }
    const rec = myTeam.record?.overall || {};
    const games = (rec.wins || 0) + (rec.losses || 0) + (rec.ties || 0);
    actual.push(games ? ((rec.wins + 0.5 * (rec.ties || 0)) / games) * 100 : null);

    // All-play: for each week, count # of teams with lower PF
    const weeklyScores = {};
    (season.schedule || []).forEach((m) => {
      [m.home, m.away].forEach((side) => {
        if (!side) return;
        const pts = side.totalPoints || 0;
        if (pts === 0) return;
        (weeklyScores[m.matchupPeriodId] = weeklyScores[m.matchupPeriodId] || []).push({ teamId: side.teamId, pts });
      });
    });
    let apW = 0, apTot = 0;
    Object.values(weeklyScores).forEach((week) => {
      const seen = new Map();
      week.forEach((row) => { if (!seen.has(row.teamId)) seen.set(row.teamId, row.pts); });
      const arr = Array.from(seen, ([teamId, pts]) => ({ teamId, pts }));
      const mine = arr.find((r) => r.teamId === myTeam.id);
      if (!mine) return;
      const beat = arr.filter((r) => r.teamId !== mine.teamId && mine.pts > r.pts).length;
      apW += beat;
      apTot += arr.length - 1;
    });
    allplay.push(apTot ? (apW / apTot) * 100 : null);
  });

  if (_allplayChart) _allplayChart.destroy();
  _allplayChart = new Chart(canvas.getContext('2d'), {
    type: 'line',
    data: {
      labels: years,
      datasets: [
        {
          label: 'Actual Win %',
          data: actual,
          borderColor: '#a8ff3d',
          backgroundColor: 'rgba(168,255,61,0.18)',
          borderWidth: 3,
          tension: 0.3,
          pointRadius: 5,
          spanGaps: true,
          fill: true,
        },
        {
          label: 'All-Play Win %',
          data: allplay,
          borderColor: '#4cc9f0',
          backgroundColor: 'rgba(76,201,240,0.12)',
          borderWidth: 3,
          borderDash: [6, 4],
          tension: 0.3,
          pointRadius: 5,
          spanGaps: true,
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom', labels: { color: '#9bb8a9', font: { size: 11, weight: '700' }, boxWidth: 12, padding: 8 } },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y != null ? ctx.parsed.y.toFixed(1) + '%' : '—'}` } },
      },
      scales: {
        x: { ticks: { color: '#9bb8a9' }, grid: { color: 'rgba(255,255,255,0.05)' } },
        y: { min: 0, max: 100, ticks: { color: '#9bb8a9', callback: (v) => v + '%' }, grid: { color: 'rgba(255,255,255,0.05)' } },
      },
    },
  });
}

function wireAllPlayManagerSelect() {
  const sel = $('#allplay-manager-select');
  if (!sel) return;
  if (sel.dataset.wired) return;
  const managers = getAllManagers();
  sel.innerHTML = managers.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(memberLabel(m))}</option>`).join('');
  const defaultId = myManagerId() || managers[0]?.id;
  sel.value = defaultId;
  sel.onchange = () => renderAllPlayRealityChart(sel.value);
  sel.dataset.wired = '1';
  renderAllPlayRealityChart(sel.value);
}

/* -------- Historical Trauma Ledger -------- */
function computeTraumaLedger() {
  const games = [];
  Object.values(state.history).forEach((season) => {
    const teamName = {};
    const teamMember = {};
    (season.teams || []).forEach((t) => {
      teamName[t.id] = ((t.location ? t.location + ' ' : '') + (t.nickname || '')).trim() || t.name || `Team ${t.id}`;
      teamMember[t.id] = season.teamToMemberId[t.id];
    });
    (season.schedule || []).forEach((m) => {
      const h = m.home, a = m.away;
      if (!h || !a) return;
      const hp = h.totalPoints || 0, ap = a.totalPoints || 0;
      if (hp === 0 && ap === 0) return;
      if (hp === ap) return; // skip ties for trauma ledger
      games.push({
        winnerId: hp > ap ? h.teamId : a.teamId,
        loserId:  hp > ap ? a.teamId : h.teamId,
        winnerScore: Math.max(hp, ap),
        loserScore: Math.min(hp, ap),
        season: season.seasonId,
        week: m.matchupPeriodId,
        teamName,
      });
    });
  });
  // Top 5 Bad Beats = highest loserScore
  const badBeats = [...games].sort((a, b) => b.loserScore - a.loserScore).slice(0, 5);
  // Top 5 Great Escapes = lowest winnerScore
  const escapes = [...games].sort((a, b) => a.winnerScore - b.winnerScore).slice(0, 5);
  return { badBeats, escapes };
}
function renderTraumaLedger() {
  const ledger = computeTraumaLedger();
  const bad = $('#trauma-bad-beats');
  const esc = $('#trauma-escapes');
  if (!bad || !esc) return;
  if (!ledger.badBeats.length) {
    bad.innerHTML = empty('No historical games found.');
    esc.innerHTML = empty('No historical games found.');
    return;
  }
  bad.innerHTML = ledger.badBeats.map((g) => `
    <div class="trauma-row bad">
      <div class="score">${g.loserScore.toFixed(1)}</div>
      <div>
        <div class="who">${escapeHtml(g.teamName[g.loserId])}</div>
        <div class="vs">fell to ${escapeHtml(g.teamName[g.winnerId])} (${g.winnerScore.toFixed(1)})</div>
      </div>
      <div class="when">${g.season}<br>W${g.week}</div>
    </div>
  `).join('');
  esc.innerHTML = ledger.escapes.map((g) => `
    <div class="trauma-row escape">
      <div class="score">${g.winnerScore.toFixed(1)}</div>
      <div>
        <div class="who">${escapeHtml(g.teamName[g.winnerId])}</div>
        <div class="vs">edged ${escapeHtml(g.teamName[g.loserId])} (${g.loserScore.toFixed(1)})</div>
      </div>
      <div class="when">${g.season}<br>W${g.week}</div>
    </div>
  `).join('');
}

/* -------- DNA Explainer (appended to resume card) -------- */
function dnaExplainerHTML() {
  return `
    <div class="dna-explainer">
      <h4>🧬 Understanding Your DNA</h4>
      <dl>
        <dt>Scoring</dt>      <dd>Career Points For, scaled against the all-time league high.</dd>
        <dt>Luck</dt>         <dd>Inverted Points Against — higher means catching opponents on their coldest weeks.</dd>
        <dt>Consistency</dt>  <dd>Inverted weekly variance — high = unshakeable floor, low = chaotic.</dd>
        <dt>Peak</dt>         <dd>Highest single-week output, normalized across all historic logs.</dd>
        <dt>Floor</dt>        <dd>Lowest single-week output, normalized — higher means rarely bottoms out.</dd>
      </dl>
    </div>
  `;
}

/* End V2.3 additions */

/* ===========================================================
 *  V2.5 ADDITIONS — Animated Luck Trajectories playback engine
 * =========================================================== */

const luckPlayback = {
  year: null,          // null = all-time view
  week: 14,
  playing: false,
  interval: null,
  STEP_MS: 400,
  MAX_WEEK: 14,
};

// Cumulative season data through a given week, formatted for the Career Luck scatter.
function _luckSeasonDataThrough(year, throughWeek) {
  const season = state.history[year];
  if (!season) return [];
  const accum = {};
  (season.teams || []).forEach((t) => {
    const name = ((t.location ? t.location + ' ' : '') + (t.nickname || '')).trim() || t.name || `Team ${t.id}`;
    accum[t.id] = { name, abbrev: t.abbrev || abbrevOf(name), pf: 0, pa: 0, n: 0 };
  });
  (season.schedule || []).forEach((m) => {
    if (!m.matchupPeriodId || m.matchupPeriodId > throughWeek) return;
    const h = m.home, a = m.away;
    if (!h || !a) return;
    const hp = h.totalPoints || 0, ap = a.totalPoints || 0;
    if (hp === 0 && ap === 0) return;
    if (accum[h.teamId]) { accum[h.teamId].pf += hp; accum[h.teamId].pa += ap; accum[h.teamId].n++; }
    if (accum[a.teamId]) { accum[a.teamId].pf += ap; accum[a.teamId].pa += hp; accum[a.teamId].n++; }
  });
  const luck = computeSeasonLuck(season.schedule, Math.min(throughWeek, regularSeasonWeeks(season.teams)));
  return Object.entries(accum)
    .filter(([, r]) => r.n > 0)
    .map(([id, r]) => ({ x: r.pf / r.n, y: r.pa / r.n, label: r.name, abbrev: r.abbrev, luck: luck[id] || null }));
}

// Rewrite the existing alltime-luck-chart data + medians and trigger a smooth update.
function _updateLuckChartFor(year, week) {
  if (!_alltimeLuckChart) return;
  const data = year ? _luckSeasonDataThrough(year, week) : _luckAllTimeData();
  if (!data.length) return;
  _alltimeLuckChart.data.datasets[0].data = data;
  _alltimeLuckChart.$medX = _median(data.map((d) => d.x));
  _alltimeLuckChart.$medY = _median(data.map((d) => d.y));
  _alltimeLuckChart.update('active');
}

function _luckAllTimeData() {
  const rows = computeManagerLedger();
  const luck = computeCareerLuck();
  return rows
    .filter((r) => r.avgPF > 0)
    .map((r) => ({
      x: r.avgPF, y: r.avgPA, label: r.name,
      abbrev: r.name.split(' ').map((p) => p[0]).join('').toUpperCase().slice(0, 3),
      luck: luck[r.id] || null,
    }));
}

function stopLuckPlayback() {
  if (luckPlayback.interval) clearInterval(luckPlayback.interval);
  luckPlayback.interval = null;
  luckPlayback.playing = false;
  const btn = $('#luck-playback-btn');
  if (btn) btn.textContent = '▶ Play';
}

function startLuckPlayback() {
  if (!luckPlayback.year) return;
  stopLuckPlayback();
  // If already at the end, restart from week 1
  if (luckPlayback.week >= luckPlayback.MAX_WEEK) luckPlayback.week = 1;
  luckPlayback.playing = true;
  const btn = $('#luck-playback-btn');
  if (btn) btn.textContent = '⏸ Pause';
  _updateLuckChartFor(luckPlayback.year, luckPlayback.week);
  _syncPlaybackUI();
  luckPlayback.interval = setInterval(() => {
    if (luckPlayback.week >= luckPlayback.MAX_WEEK) { stopLuckPlayback(); return; }
    luckPlayback.week += 1;
    _updateLuckChartFor(luckPlayback.year, luckPlayback.week);
    _syncPlaybackUI();
  }, luckPlayback.STEP_MS);
}

function _syncPlaybackUI() {
  const slider = $('#luck-playback-slider');
  const label = $('#luck-playback-label');
  if (slider) slider.value = String(luckPlayback.week);
  if (label) label.textContent = luckPlayback.year ? `Wk ${luckPlayback.week}` : 'Wk —';
}

function wireLuckPlayback() {
  const yearSel = $('#luck-playback-year');
  const btn = $('#luck-playback-btn');
  const slider = $('#luck-playback-slider');
  if (!yearSel || yearSel.dataset.wired) return;

  yearSel.onchange = () => {
    stopLuckPlayback();
    const v = yearSel.value;
    luckPlayback.year = v ? parseInt(v, 10) : null;
    if (luckPlayback.year) {
      luckPlayback.week = 1;
      btn.disabled = false;
      slider.disabled = false;
      _updateLuckChartFor(luckPlayback.year, 1);
    } else {
      btn.disabled = true;
      slider.disabled = true;
      _updateLuckChartFor(null);
    }
    _syncPlaybackUI();
  };

  btn.onclick = () => {
    if (luckPlayback.playing) stopLuckPlayback();
    else startLuckPlayback();
  };

  slider.oninput = () => {
    stopLuckPlayback();
    luckPlayback.week = parseInt(slider.value, 10);
    if (luckPlayback.year) _updateLuckChartFor(luckPlayback.year, luckPlayback.week);
    _syncPlaybackUI();
  };

  yearSel.dataset.wired = '1';
}

/* End V2.5 additions */

// Beta 1.7: build-ID bookkeeping so a fresh deploy self-heals stale localStorage schemas
const BUILD_ID = '1.57.0';
if (localStorage.getItem('app_build') !== BUILD_ID) {
  localStorage.setItem('app_build', BUILD_ID);
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js')
      .then((reg) => console.log('SW registered', reg.scope))
      .catch((err) => console.warn('SW registration failed', err));
  });
  // No reload when a new worker takes over: sw.js serves app code network-first, so
  // this page is already current. checkForAppUpdates covers the rare stale page.
}

boot();
