/**
 * build-td-odds.js
 *
 * One-time job (re-run each offseason): how often does a player score 0, 1, 2...
 * TDs, given the chances he got? Counts every player game since 2018 in
 * ffopportunity's weekly files and writes data/td-odds.json, which the
 * Touchdown Luck card uses for its "1 in N week" lines.
 *
 * Counting real games matters: a textbook Poisson curve predicts about twice
 * as many 3-TD games by RBs, WRs and TEs as really happen.
 *
 * Run: node pipeline/build-td-odds.js   (also prints a check on the last season)
 */
const fs = require('fs');
const path = require('path');

const FIRST = 2018;
const LAST = Number(process.env.LAST || 2025);
const URL_OF = (y) => `https://github.com/ffverse/ffopportunity/releases/download/latest-data/ep_weekly_${y}.csv`;
const MAX_TD = 6;            // last bucket is "6 or more"
const MIN_GAMES = { QB: 250, SKILL: 400 };
const STEP = { QB: 0.25, SKILL: 0.1 };

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

async function season(y) {
  const res = await fetch(URL_OF(y), { headers: { 'User-Agent': 'fantasy-companion' } });
  if (!res.ok) throw new Error(`${y}: HTTP ${res.status}`);
  const [head, ...lines] = (await res.text()).trim().split(/\r?\n/);
  const cols = head.split(',').map((c) => c.replace(/"/g, ''));
  const at = (c) => { const i = cols.indexOf(c); if (i < 0) throw new Error(`${y}: no ${c} column`); return i; };
  const [pos, td, xtd] = [at('position'), at('total_touchdown'), at('total_touchdown_exp')];
  const rows = [];
  for (const line of lines) {
    const f = line.split(',').map((c) => c.replace(/"/g, ''));
    if (f.length !== cols.length) throw new Error(`${y}: a row has ${f.length} fields, expected ${cols.length}`);
    if (['QB', 'RB', 'WR', 'TE'].includes(f[pos])) rows.push({ g: f[pos] === 'QB' ? 'QB' : 'SKILL', td: Math.max(0, Math.round(num(f[td]))), x: Math.max(0, num(f[xtd])) });
  }
  return rows;
}

/** [{ to, n, p: [P(0), P(1), ... P(6+)] }], narrow expected-TD ranges pooled until each has enough games. */
function table(rows, group) {
  const list = rows.filter((r) => r.g === group).sort((a, b) => a.x - b.x);
  const bins = [];
  let cur = [], edge = STEP[group];
  const close = (to) => { bins.push({ to, rows: cur }); cur = []; };
  for (const r of list) {
    while (r.x > edge) { if (cur.length >= MIN_GAMES[group]) close(Number(edge.toFixed(2))); edge += STEP[group]; }
    cur.push(r);
  }
  if (cur.length >= MIN_GAMES[group] || !bins.length) close(null);
  else { bins[bins.length - 1].rows.push(...cur); bins[bins.length - 1].to = null; }
  return bins.map(({ to, rows: rs }) => {
    const c = Array(MAX_TD + 1).fill(0);
    rs.forEach((r) => c[Math.min(MAX_TD, r.td)]++);
    return { to, n: rs.length, p: c.map((v) => Number((v / rs.length).toFixed(5))) };
  });
}
const build = (rows) => ({ QB: table(rows, 'QB'), SKILL: table(rows, 'SKILL') });

async function main() {
  const years = Array.from({ length: LAST - FIRST + 1 }, (_, i) => FIRST + i);
  const all = {};
  for (const y of years) all[y] = await season(y);

  const test = all[LAST];
  const trained = build(years.filter((y) => y !== LAST).flatMap((y) => all[y]));
  console.log(`Check: odds from ${FIRST}-${LAST - 1}, tested on ${LAST}`);
  for (const g of ['QB', 'SKILL']) {
    const rows = test.filter((r) => r.g === g);
    for (const k of [1, 2, 3, 4]) {
      const pred = rows.reduce((s, r) => s + trained[g].find((b) => b.to == null || r.x <= b.to).p.slice(k).reduce((a, b) => a + b, 0), 0);
      const real = rows.filter((r) => r.td >= k).length;
      console.log(`  ${g} ${k}+ TDs: predicted ${pred.toFixed(0)}, real ${real} (${((pred / real - 1) * 100).toFixed(0)}%)`);
    }
  }
  const out = { seasons: [FIRST, LAST], games: years.reduce((n, y) => n + all[y].length, 0), ...build(years.flatMap((y) => all[y])) };
  fs.writeFileSync(path.join(__dirname, '..', 'data', 'td-odds.json'), JSON.stringify(out));
  console.log(`Wrote td-odds.json: ${out.games} player games, ${out.QB.length} QB and ${out.SKILL.length} skill ranges`);
}
main().catch((err) => { console.error(`FAILED: ${err.message}`); process.exit(1); });
