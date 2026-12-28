// Run: node --test tests/
// The in-app checklist has to match how the season really rolls over (see season-source.test.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('index.html');
const from = html.indexOf('End-of-Season Rollover Checklist');
const checklist = html.slice(from, html.indexOf('</section>', from));

test('the rollover checklist points at the one season setting', () => {
  const step = checklist.match(/<b>Change the season<\/b>.*?<\/li>/s)?.[0] || '';
  assert.ok(step.includes('<code>league.js</code>') && step.includes('<code>season</code>'));
  assert.match(read('league.js'), /^ {2}season: \d{4},/m);
  assert.ok(!checklist.includes('CONFIG.SEASON'));
});

test('the rollover checklist backs the sheet up and keeps every tab', () => {
  const { TABS } = require('../scripts/backup-sheet.js');
  const keep = checklist.match(/never clear[^.]*\./)?.[0] || '';
  TABS.forEach((t) => assert.ok(keep.includes(`<code>${t}</code>`), t));
  const cmd = checklist.match(/npm run ([\w:]+)/)[1];
  assert.ok(JSON.parse(read('package.json')).scripts[cmd], cmd);
});
