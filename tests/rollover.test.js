// Run: node --test tests/
// The season lives in seven files, and the in-app checklist has to name them all.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SEASON_RE = /^\s*(?:const )?SEASON(?::| =) (?:Number\(process\.env\.SEASON \|\| )?(\d{4})\)?[,;]/m;
const FILES = ['.', 'functions', 'pipeline', 'scripts'].flatMap((d) => fs.readdirSync(path.join(ROOT, d))
  .filter((f) => f.endsWith('.js')).map((f) => path.posix.join(d, f))).filter((f) => SEASON_RE.test(read(f)));
const html = read('index.html');
const from = html.indexOf('End-of-Season Rollover Checklist');
const checklist = html.slice(from, html.indexOf('</section>', from));

test('every file that sets the season agrees', () => {
  const years = Object.fromEntries(FILES.map((f) => [f, read(f).match(SEASON_RE)[1]]));
  assert.equal(new Set(Object.values(years)).size, 1, JSON.stringify(years));
});

test('the rollover checklist names every file that sets the season', () => {
  assert.equal(FILES.length, 7, FILES.join(', '));
  assert.ok(checklist.includes('all 7 files'));
  FILES.forEach((f) => assert.ok(checklist.includes(`<code>${f}</code>`), f));
});

test('the rollover checklist backs the sheet up and keeps every tab', () => {
  const { TABS } = require('../scripts/backup-sheet.js');
  const keep = checklist.match(/never clear[^.]*\./)?.[0] || '';
  TABS.forEach((t) => assert.ok(keep.includes(`<code>${t}</code>`), t));
  const cmd = checklist.match(/npm run ([\w:]+)/)[1];
  assert.ok(JSON.parse(read('package.json')).scripts[cmd], cmd);
});
