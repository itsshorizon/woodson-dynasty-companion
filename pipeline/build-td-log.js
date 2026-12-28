/**
 * build-td-log.js
 *
 * Touchdown log for the Vault's Touchdown Luck card: every team's lineup and
 * bench, week by week, with each player's points, TDs and expected TDs.
 * Writes data/td-log-<season>.json, one file per season.
 *
 * Runs after build-values.js (expected TDs come from data/advanced.json).
 * Finished weeks already in the file are kept; only the latest two are pulled
 * again, for stat corrections. A failed week never replaces a good one.
 *
 * Run: node pipeline/build-td-log.js [--all]   (--all re-pulls every week)
 */
const fs = require('fs');
const path = require('path');

const LEAGUE_ID = '196674771';
const SEASON = Number(process.env.SEASON || require('../league').season);
const DATA_DIR = path.join(__dirname, '..', 'data');
const ESPN = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${SEASON}/segments/0/leagues/${LEAGUE_ID}`;
const POS = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'DST' };
const BENCH = 20, IR = 21;
// Every TD this league pays for: passing, rushing, receiving, then returns and recoveries.
const TD_STATS = [4, 25, 43, 63, 93, 101, 102, 103, 104];
const START_SLOTS = [0, 2, 4, 6, 23];   // QB, RB, WR, TE, FLEX
const RECHECK = 2;                      // finished weeks re-pulled for stat corrections
const MIN_X_COVERAGE = 0.9;             // share of TD-scoring starters that need an expected-TD row

const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;

/** One roster entry → [id, name, pos, slot, startSlots, points, TDs, expected TDs], or null to skip. */
function playerRow(entry, week, season, advPlayers) {
  const slot = entry.lineupSlotId;
  if (slot === IR) return null;
  const p = entry.playerPoolEntry?.player;
  if (!p) return null;
  const stat = (p.stats || []).find((s) => s.statSourceId === 0 && s.statSplitTypeId === 1 && s.scoringPeriodId === week && s.seasonId === season);
  // A benched player who didn't play says nothing; a starter who didn't play cost a slot.
  if (!stat && slot === BENCH) return null;
  const td = TD_STATS.reduce((n, id) => n + (stat?.stats?.[id] || 0), 0);
  const adv = (advPlayers[p.id]?.w || []).find((w) => w[0] === week);
  return [p.id, p.fullName, POS[p.defaultPositionId] || '?', slot,
    (p.eligibleSlots || []).filter((s) => START_SLOTS.includes(s)), round(stat?.appliedTotal || 0, 2), td, adv ? adv[9] : null];
}

/** ESPN box scores for one week → { final, x, teams }. x = expected TDs are in for the week. */
function parseWeek(raw, week, season, advPlayers) {
  const teams = {};
  let final = true, scorers = 0, covered = 0;
  for (const m of raw.schedule || []) {
    if (m.matchupPeriodId !== week || !m.home || !m.away) continue;
    if (!m.winner || m.winner === 'UNDECIDED') final = false;
    for (const [me, opp] of [[m.home, m.away], [m.away, m.home]]) {
      const players = (me.rosterForCurrentScoringPeriod?.entries || []).map((e) => playerRow(e, week, season, advPlayers)).filter(Boolean);
      players.forEach((r) => { if (r[3] !== BENCH && r[6] > 0) { scorers++; if (r[7] != null) covered++; } });
      teams[me.teamId] = { opp: opp.teamId, pts: round(me.totalPoints || 0, 2), p: players };
    }
  }
  const ok = Object.keys(teams).length > 0 && Object.values(teams).every((t) => t.p.length);
  return ok ? { final, x: scorers > 0 && covered / scorers >= MIN_X_COVERAGE, teams } : null;
}

async function fetchJSON(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'fantasy-companion' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (i >= tries) throw err;
      await new Promise((r) => setTimeout(r, 1500 * i));
    }
  }
}

async function main() {
  const file = path.join(DATA_DIR, `td-log-${SEASON}.json`);
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const old = before ? JSON.parse(before) : { weeks: {} };
  const adv = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'advanced.json'), 'utf8'));
  const advPlayers = adv.season === SEASON ? adv.players : {};

  const league = await fetchJSON(`${ESPN}?view=mSettings`);
  const regularWeeks = league.settings?.scheduleSettings?.matchupPeriodCount || 14;
  const last = Math.min(regularWeeks, league.scoringPeriodId || 1);

  const log = { season: SEASON, regularWeeks, weeks: {} };
  const pulled = [];
  for (let w = 1; w <= last; w++) {
    const had = old.weeks[w];
    if (had?.final && had.x && w <= last - RECHECK && !process.argv.includes('--all')) { log.weeks[w] = had; continue; }
    try {
      const week = parseWeek(await fetchJSON(`${ESPN}?view=mBoxscore&view=mMatchupScore&scoringPeriodId=${w}`), w, SEASON, advPlayers);
      // Never trade a finished week for a worse copy of it.
      const worse = had?.final && (!week?.final || (had.x && !week.x));
      if (week && !worse) { log.weeks[w] = week; pulled.push(w); } else if (had) log.weeks[w] = had;
    } catch (err) {
      console.warn(`  ! week ${w} unavailable: ${err.message}`);
      if (had) log.weeks[w] = had;
    }
  }
  const after = JSON.stringify(log);
  const finals = Object.values(log.weeks).filter((w) => w.final).length;
  console.log(`TD log ${SEASON}: ${finals} finished weeks, pulled ${pulled.join(', ') || 'none'}, ${after === before ? 'no changes' : `${Math.round(after.length / 1024)}KB`}`);
  if (after !== before && Object.keys(log.weeks).length) fs.writeFileSync(file, after);
}

module.exports = { parseWeek, playerRow };
if (require.main === module) main().catch((err) => { console.error(`FAILED: ${err.message}`); process.exit(1); });
