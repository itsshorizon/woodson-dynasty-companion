/**
 * enrich-history.js
 *
 * One-time repair for history.json (2022 to 2025): real games played, high and
 * low for every player, and names and points for drafted players nobody kept.
 * Safe to run again. Uses ESPN's public player feed, so no cookies.
 *
 * Run: node pipeline/enrich-history.js
 */
const fs = require('fs');
const path = require('path');
const L = require('./season-lib.js');

const FILE = path.join(__dirname, '..', 'history.json');
(async () => {
  const history = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  for (const [year, season] of Object.entries(history)) {
    const { matched, off } = L.enrich(season, await L.playerWeeks(year, L.seasonIds(season)));
    season.complete = true;
    if (off.length) throw new Error(`${year}: ${off.length} totals disagree, for example ${JSON.stringify(off[0])}. Nothing written.`);
    console.log(`${year}: ${matched} player totals match, ${season.draftDetail.picks.filter((p) => !p.playerName).length} picks still unnamed`);
  }
  fs.writeFileSync(FILE, JSON.stringify(history));
})().catch((err) => { console.error(`FAILED: ${err.message}`); process.exit(1); });
