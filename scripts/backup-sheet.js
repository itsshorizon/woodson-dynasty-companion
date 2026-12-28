#!/usr/bin/env node
/**
 * Private backup of the league's Google Sheet (trades, picks, trade block,
 * newsletters, trade feedback). Only reads; it never changes the sheet.
 *
 *   npm run backup:sheet                 saves to ~/woodson-dynasty-backups/
 *   npm run backup:sheet -- /some/folder saves there instead
 *
 * Each run makes its own dated folder: backup.json is the exact copy, and one
 * .csv per tab can be imported back into Google Sheets. This repo is public,
 * so it refuses to save anywhere inside it. If any tab can't be read, nothing
 * is saved: half a backup looks too much like a whole one.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TABS = ['trades', 'draft_picks', 'trade_block', 'newsletter', 'feedback'];

/** The sheet's address, read from app.js so there is one copy to keep right. */
function sheetBase(src = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8')) {
  const m = src.match(/SHEETS_BASE:\s*'([^']+)'/);
  if (!m) throw new Error('SHEETS_BASE not found in app.js');
  return m[1];
}

function isInside(dir, parent) {
  const rel = path.relative(parent, path.resolve(dir));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Rows to CSV, with every column any row has. */
function toCSV(rows) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v) => {
    const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols, ...rows.map((r) => cols.map((c) => r[c]))].map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
}

async function readTab(base, tab, fetcher) {
  const res = await fetcher(`${base}/${tab}`);
  if (!res.ok) throw new Error(`${tab}: HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error(`${tab}: expected a list of rows`);
  return rows;
}

async function backup({ dest, base = sheetBase(), fetcher = fetch, now = new Date() }) {
  if (isInside(dest, ROOT)) throw new Error('That folder is inside the public repo. Pick one outside it.');
  // One at a time: the sheet service limits how fast it can be asked.
  const tabs = {};
  for (const tab of TABS) tabs[tab] = await readTab(base, tab, fetcher);

  const dir = path.join(path.resolve(dest), now.toISOString().slice(0, 19).replace(/:/g, '-'));
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.mkdirSync(dir);   // fails rather than write over an older backup
  fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify({ savedAt: now.toISOString(), tabs }, null, 2));
  for (const tab of TABS) fs.writeFileSync(path.join(dir, `${tab}.csv`), toCSV(tabs[tab]));
  return { dir, counts: Object.fromEntries(TABS.map((t) => [t, tabs[t].length])) };
}

if (require.main === module) {
  backup({ dest: process.argv[2] || path.join(os.homedir(), 'woodson-dynasty-backups') }).then(({ dir, counts }) => {
    console.log(`Saved to ${dir}`);
    Object.entries(counts).forEach(([t, n]) => console.log(`  ${t}: ${n} rows${n ? '' : '  <- empty, is that right?'}`));
  }).catch((err) => {
    console.error(`Backup failed, nothing complete was saved: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { TABS, sheetBase, isInside, toCSV, backup };
