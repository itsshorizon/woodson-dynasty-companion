// Run: node --test tests/
// Every section in the five tabs has to point at a screen that exists.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('app.js');
const html = read('index.html');
const { SECTIONS, TAB_TITLES, VIEW_ORDER } = vm.runInNewContext(
  `${app.slice(app.indexOf('const TAB_TITLES'), app.indexOf('const LIVE_VIEWS'))};({ SECTIONS, TAB_TITLES, VIEW_ORDER })`);

test('the tab bar and the tab list agree, in the same order', () => {
  assert.deepEqual([...html.matchAll(/data-tab="(\w+)"/g)].map((m) => m[1]), Object.keys(TAB_TITLES));
});

test('every screen exists, and every section opens one', () => {
  [...VIEW_ORDER].forEach((v) => assert.ok(html.includes(`id="view-${v}"`), v));
  Object.values(SECTIONS).flat().forEach((s) => {
    assert.ok([...VIEW_ORDER].includes(s.view), s.id);
    if (s.rs || s.ts) assert.ok(html.includes(`data-pane="${s.rs || s.ts}"`), s.id);
  });
});

test('no screen or pane is left without a way in', () => {
  const all = Object.values(SECTIONS).flat();
  [...VIEW_ORDER].filter((v) => !(v in TAB_TITLES)).forEach((v) => assert.ok(all.some((s) => s.view === v), v));
  [...html.matchAll(/data-pane="(\w+)"/g)].forEach((m) => assert.ok(all.some((s) => s.rs === m[1] || s.ts === m[1]), m[1]));
});

test('notifications open screens the app has', () => {
  [...read('functions/jobs.js').matchAll(/\?view=(\w+)/g)].forEach((m) => assert.ok([...VIEW_ORDER].includes(m[1]), m[1]));
});
