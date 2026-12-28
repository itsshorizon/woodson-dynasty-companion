/**
 * build-season.js
 *
 * Saves this season as it happens, so the Vault stays current and nothing is
 * lost when ESPN closes the season to public requests (2025 and earlier
 * already answer "not authorized").
 *
 *   data/seasons/{year}.json           the season in the Vault's shape (season-lib.js)
 *   data/seasons/index.json            which years are saved this way
 *   data/seasons/{year}/week-NN.json   every lineup, bench and IR with points and raw
 *                                      stats, plus that week's moves. The app doesn't load these.
 *   data/seasons/{year}/league.json    scoring, roster and schedule rules
 *
 * Runs in the daily Action. A failed or refused request never replaces a saved
 * file. Finished weeks are kept; the latest two are pulled again for stat
 * corrections (--all re-pulls every week).
 *
 * Run: node pipeline/build-season.js [--all]      SEASON=2027 to change year
 */
const fs = require('fs');
const path = require('path');
const L = require('./season-lib.js');

const LEAGUE_ID = '196674771';
const SEASON = Number(process.env.SEASON || require('../league').season);
const OUT = path.join(__dirname, '..', 'data', 'seasons');
const ESPN = `${L.API}/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}`;
const RECHECK = 2;
const SCORED = [3, 4, 19, 20, 24, 25, 26, 42, 43, 44, 53, 63, 72, 101, 102, 103, 104];

const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
function writeIfChanged(file, data) {
  const next = JSON.stringify(data);
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === next) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  return true;
}

/** One finished week: { week, games, teams: { id: [[id, name, pos, slotId, points, { statId: n }]] }, moves }. Null if not finished. */
function parseWeek(raw, week) {
  const games = (raw.schedule || []).filter((m) => m.matchupPeriodId === week);
  const real = games.filter((m) => m.home && m.away);
  if (!real.length || real.some((m) => !m.winner || m.winner === 'UNDECIDED')) return null;
  const teams = {};
  games.forEach((m) => [m.home, m.away].filter(Boolean).forEach((t) => {
    teams[t.teamId] = (t.rosterForCurrentScoringPeriod?.entries || []).map((e) => {
      const p = e.playerPoolEntry?.player || {};
      const s = (p.stats || []).find((x) => x.seasonId === SEASON && x.statSourceId === 0 && x.statSplitTypeId === 1 && x.scoringPeriodId === week);
      return [p.id, p.fullName, L.POS[p.defaultPositionId] || null, e.lineupSlotId, s ? L.round(s.appliedTotal || 0) : null,
        Object.fromEntries(SCORED.filter((id) => s?.stats?.[id]).map((id) => [id, s.stats[id]]))];
    });
  }));
  if (Object.values(teams).some((t) => !t.length)) return null;
  // A lineup that doesn't add up to its score is a half-updated copy: try again next run.
  const side = (t) => t && [t.teamId, t.totalPoints, ...(t.adjustment ? [t.adjustment] : [])];
  const wrong = games.flatMap((m) => [side(m.home), side(m.away)]).filter(Boolean).filter(([id, pts, adj = 0]) =>
    Math.abs(teams[id].filter((p) => p[3] !== 20 && p[3] !== 21).reduce((n, p) => n + (p[4] || 0), adj) - pts) >= 0.05);
  if (wrong.length) { console.warn(`  ! week ${week}: lineup and score disagree for team ${wrong.map((x) => x[0]).join(', ')}, not saved`); return null; }
  return {
    week,
    games: games.map((m) => ({ home: side(m.home), away: side(m.away), winner: m.winner })),
    teams,
    moves: (raw.transactions || []).filter((t) => t.status === 'EXECUTED' && t.type !== 'ROSTER')
      .map((t) => ({ type: t.type, team: t.teamId, at: t.processDate || t.proposedDate, items: (t.items || []).map((i) => [i.type, i.playerId, i.fromTeamId, i.toTeamId]) })),
  };
}

async function main() {
  let raw;
  try {
    raw = await L.getJSON(`${ESPN}?${['mTeam', 'mSettings', 'mMatchup', 'mDraftDetail', 'mRoster'].map((v) => `view=${v}`).join('&')}`);
  } catch (err) {
    if (err.status === 401 || err.status === 404) { console.log(`ESPN has closed ${SEASON} (${err.message}). Keeping the saved copy.`); return; }
    throw err;
  }
  const season = L.slimSeason(raw, SEASON);
  if (!season.teams.length) throw new Error('no teams in the response');
  const file = path.join(OUT, `${SEASON}.json`);
  const had = readJSON(file);
  if (had && had.schedule.length > season.schedule.length) throw new Error(`fewer finished games than already saved (${season.schedule.length} < ${had.schedule.length})`);

  // Player totals only count finished weeks once the season is being compared, so ask for all of them.
  const { matched, off } = L.enrich(season, await L.playerWeeks(SEASON, L.seasonIds(season)));
  const tolerated = Math.max(5, matched * 0.05); // stat corrections land in one feed before the other
  if (off.length > tolerated) throw new Error(`${off.length} player totals disagree with ESPN, for example ${JSON.stringify(off[0])}. Did the scoring rules change? See RULES in season-lib.js`);

  const wrote = [];
  if (writeIfChanged(file, season)) wrote.push(`${SEASON}.json`);
  const years = [...new Set([...(readJSON(path.join(OUT, 'index.json')) || []), SEASON])].sort();
  if (writeIfChanged(path.join(OUT, 'index.json'), years)) wrote.push('index.json');
  const { scoringSettings, rosterSettings, scheduleSettings, tradeSettings, acquisitionSettings, draftSettings, name } = raw.settings;
  if (writeIfChanged(path.join(OUT, String(SEASON), 'league.json'), { name, scoringSettings, rosterSettings, scheduleSettings, tradeSettings, acquisitionSettings, draftSettings })) wrote.push('league.json');

  for (let w = 1; w <= season.throughWeek; w++) {
    const f = path.join(OUT, String(SEASON), `week-${String(w).padStart(2, '0')}.json`);
    if (fs.existsSync(f) && w <= season.throughWeek - RECHECK && !process.argv.includes('--all')) continue;
    try {
      const week = parseWeek(await L.getJSON(`${ESPN}?view=mBoxscore&view=mMatchupScore&view=mTransactions2&scoringPeriodId=${w}`), w);
      if (week && writeIfChanged(f, week)) wrote.push(`week ${w}`);
    } catch (err) { console.warn(`  ! week ${w} unavailable: ${err.message}`); }
  }
  console.log(`Season ${SEASON}: ${season.schedule.length} finished games through week ${season.throughWeek}, ${matched} player totals match ESPN${off.length ? `, ${off.length} off` : ''}. ${wrote.length ? `Saved ${wrote.join(', ')}` : 'No changes'}.`);
}

module.exports = { parseWeek };
if (require.main === module) main().catch((err) => { console.error(`FAILED: ${err.message}`); process.exit(1); });
