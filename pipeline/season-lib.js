/* Turns ESPN's season payload into the shape the Vault reads (history.json,
 * data/seasons/{year}.json) and works out real weekly stats for players.
 *
 * ESPN only returns one week per player from the league feed, which is why the
 * Vault used to show a season total as points per game. The public player feed
 * has every week's raw stats, so we score them with each season's own rules.
 * Those rules were worked out from the league's published totals: all 702
 * player-seasons from 2022 to 2025 match exactly (tests/season.test.js).
 */
const API = 'https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl';
const POS = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'DST' };
const SKILL = new Set(['QB', 'RB', 'WR', 'TE']);

// ESPN stat id → points, the same every season so far.
const BASE = { 3: 0.04, 19: 2, 20: -2, 24: 0.1, 25: 6, 26: 2, 42: 0.1, 43: 6, 44: 2, 63: 6, 72: -2, 101: 6, 102: 6, 103: 6, 104: 6 };
// What changed: points per passing TD, per catch, and per tight end catch.
const RULES = {
  2022: { passTd: 4, rec: 0.5, recTE: 0.5 },
  2023: { passTd: 4, rec: 0.5, recTE: 1 },
  2024: { passTd: 6, rec: 1, recTE: 1.5 },
  2025: { passTd: 6, rec: 1, recTE: 1.5 },
};
const rulesFor = (year) => RULES[year] || RULES[2025];
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function scoreWeek(stats, pos, year) {
  const r = rulesFor(year);
  const w = { ...BASE, 4: r.passTd, 53: pos === 'TE' ? r.recTE : r.rec };
  return Object.entries(stats || {}).reduce((sum, [id, n]) => sum + (w[id] || 0) * n, 0);
}

async function getJSON(url, headers = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'fantasy-season-archive', ...headers } });
  if (!res.ok) { const e = new Error(`HTTP ${res.status} from ${url.split('?')[0]}`); e.status = res.status; throw e; }
  return res.json();
}

/** Weekly points for these players: { [id]: { name, pos, weeks: { week: pts } } }. Public feed, no login. */
async function playerWeeks(year, ids, lastWeek = 18) {
  const out = {};
  const list = [...new Set(ids.map(Number))].filter(Boolean).sort((a, b) => a - b);
  for (let i = 0; i < list.length; i += 200) {
    const filter = { players: { filterIds: { value: list.slice(i, i + 200) } } };
    const raw = await getJSON(`${API}/seasons/${year}/segments/0/leaguedefaults/3?view=kona_player_info&scoringPeriodId=${lastWeek}`, { 'x-fantasy-filter': JSON.stringify(filter) });
    (raw.players || []).forEach(({ id, player: p }) => {
      const pos = POS[p.defaultPositionId] || null;
      const weeks = {};
      if (SKILL.has(pos)) {
        (p.stats || []).forEach((s) => {
          if (s.seasonId !== Number(year) || s.statSourceId !== 0 || s.statSplitTypeId !== 1) return;
          if (s.scoringPeriodId > lastWeek || !Object.keys(s.stats || {}).length) return;
          weeks[s.scoringPeriodId] = round(scoreWeek(s.stats, pos, year));
        });
      }
      out[id] = { name: p.fullName || null, pos, weeks };
    });
  }
  return out;
}

/** Games, high, low and total from a { week: pts } map. Null when there is nothing to go on. */
function weekSummary(weeks) {
  const pts = Object.values(weeks || {});
  if (!pts.length) return null;
  return { games: pts.length, total: round(pts.reduce((a, b) => a + b, 0)), high: Math.max(...pts), low: Math.min(...pts) };
}

/**
 * Add real weekly numbers to one season (mutates and returns it). Players keep
 * ESPN's own season total; drafted players nobody kept get their name, position
 * and points filled in. Returns { season, matched, off } for checking.
 */
function enrich(season, players) {
  let matched = 0;
  const off = [];
  Object.entries(season.playerMap || {}).forEach(([id, m]) => {
    const s = weekSummary(players[id]?.weeks);
    if (!s) { Object.assign(m, { weeksPlayed: null, seasonHigh: null, seasonLow: null }); return; }
    if (m.seasonPoints != null) {
      if (Math.abs(s.total - m.seasonPoints) < 0.15) matched++;
      else off.push({ id, name: m.fullName, espn: m.seasonPoints, ours: s.total });
    }
    Object.assign(m, { weeksPlayed: s.games, seasonHigh: s.high, seasonLow: s.low });
  });
  (season.draftDetail?.picks || []).forEach((p) => {
    const x = players[p.playerId];
    if (!x) return;
    if (!p.playerName) p.playerName = x.name;
    if (!p.playerPos) p.playerPos = x.pos;
    if (p.seasonPoints == null) p.seasonPoints = weekSummary(x.weeks)?.total ?? (SKILL.has(x.pos) ? 0 : null);
  });
  return { season, matched, off };
}

/** Every player id a season mentions. */
const seasonIds = (s) => [...Object.keys(s.playerMap || {}).map(Number), ...(s.draftDetail?.picks || []).map((p) => p.playerId)];

/**
 * ESPN's league payload → one Vault season. Only finished games are kept, so a
 * week in progress never sets a record. `complete` turns true once ESPN
 * publishes final places; until then nobody has a finish.
 */
function slimSeason(raw, year) {
  const playerMap = {};
  const rosters = {};
  (raw.teams || []).forEach((t) => {
    rosters[t.id] = ((t.roster && t.roster.entries) || []).map((e) => {
      const p = e.playerPoolEntry?.player;
      if (!p) return null;
      const total = (p.stats || []).find((s) => s.seasonId === year && s.statSourceId === 0 && s.statSplitTypeId === 0)?.appliedTotal;
      const row = { fullName: p.fullName || null, pos: POS[p.defaultPositionId] || null, seasonPoints: total ?? null };
      playerMap[p.id] = playerMap[p.id] || { ...row, weeksPlayed: null, seasonHigh: null, seasonLow: null };
      return { playerId: p.id, ...row };
    }).filter(Boolean);
  });
  const teams = (raw.teams || []).map((t) => ({
    id: t.id, location: t.location, nickname: t.nickname, name: t.name, abbrev: t.abbrev,
    owners: t.owners || [], playoffSeed: t.playoffSeed, rankCalculatedFinal: t.rankCalculatedFinal,
    record: { overall: t.record?.overall ? (({ wins, losses, ties, pointsFor, pointsAgainst }) => ({ wins, losses, ties, pointsFor, pointsAgainst }))(t.record.overall) : null },
  }));
  const side = (x) => (x ? { teamId: x.teamId, totalPoints: x.totalPoints } : null);
  const schedule = (raw.schedule || [])
    .filter((m) => m.home && m.away && m.winner && m.winner !== 'UNDECIDED')
    .map((m) => ({ matchupPeriodId: m.matchupPeriodId, winner: m.winner, home: side(m.home), away: side(m.away) }));
  const picks = (raw.draftDetail?.picks || []).filter((p) => p.playerId > 0).map((p) => ({
    roundId: p.roundId, roundPickNumber: p.roundPickNumber, overallPickNumber: p.overallPickNumber, teamId: p.teamId,
    playerId: p.playerId, playerName: playerMap[p.playerId]?.fullName || null, playerPos: playerMap[p.playerId]?.pos || null,
    seasonPoints: playerMap[p.playerId]?.seasonPoints ?? null,
  }));
  return {
    seasonId: year,
    complete: teams.length > 0 && teams.every((t) => t.rankCalculatedFinal > 0),
    throughWeek: Math.max(0, ...schedule.map((m) => m.matchupPeriodId)),
    members: (raw.members || []).map(({ id, displayName, firstName, lastName }) => ({ id, displayName, firstName, lastName })),
    teams, schedule, draftDetail: { picks }, rosters, playerMap,
    teamToMemberId: Object.fromEntries(teams.map((t) => [t.id, t.owners[0] || null])),
  };
}

module.exports = { API, POS, RULES, scoreWeek, getJSON, playerWeeks, weekSummary, enrich, seasonIds, slimSeason, round };
