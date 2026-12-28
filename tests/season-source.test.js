// Run: node --test tests/
// The season is set once, in league.js, and newsletters sort by season.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');
const LEAGUE = require('../league.js');
const { datedIssues } = require('../story-engine.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const app = read('app.js');

test('no other file sets the season to a year', () => {
  assert.ok(Number.isInteger(LEAGUE.season));
  const files = ['.', 'functions', 'pipeline', 'scripts'].flatMap((d) => fs.readdirSync(path.join(ROOT, d))
    .filter((f) => f.endsWith('.js')).map((f) => path.posix.join(d, f)));
  const set = files.filter((f) => /^(?!\s*(?:\*|\/\/)).*\bSEASON\b['"]?\s*(?::|=(?!=)|\|\||\?\?)[^;\n]*\b20\d\d\b/m.test(read(f)));
  assert.deepEqual(set, []);
});

test('the app reads the season from league.js, which loads first', () => {
  const src = app.slice(app.indexOf('const CONFIG = {'), app.indexOf('const POSITION_MAP'));
  assert.equal(vm.runInNewContext(`${src};CONFIG.SEASON`, { LEAGUE: { season: 2031 } }), 2031);
  const html = read('index.html');
  const at = (f) => html.indexOf(`<script src="${f}?`);
  assert.ok(at('league.js') > 0 && at('league.js') < at('story-engine.js') && at('story-engine.js') < at('app.js'));
});

test('the functions read it from the copy made before a deploy', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'season-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tmp, 'functions'));
  ['push-engine.js', 'activity-engine.js', 'usage-engine.js', 'league.js', 'functions/config.js', 'functions/copy-engines.js']
    .forEach((f) => fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f)));
  execFileSync(process.execPath, [path.join(tmp, 'functions/copy-engines.js')]);
  assert.equal(require(path.join(tmp, 'functions/config.js')).SEASON, LEAGUE.season);
});

test('the data job reads it too, and SEASON still overrides it', () => {
  for (const f of ['build-news', 'build-season', 'build-td-log', 'build-values', 'cache-logos']) {
    const line = read(`pipeline/${f}.js`).match(/^const SEASON = (.*);$/m)[1];
    const run = (env) => vm.runInNewContext(line, {
      process: { env }, require: (m) => require(path.join(ROOT, 'pipeline', m)),
    });
    assert.equal(run({}), LEAGUE.season, f);
    assert.equal(run({ SEASON: '2019' }), 2019, f);
  }
});

const rows = (...weeks) => weeks.map((w) => ({ weekNumber: w == null ? w : String(w), headline: `W${w}` }));
const seasons = (...weeks) => datedIssues(rows(...weeks), 2026).map((r) => r.season - 2026);
const THIS_YEAR = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15];

test('today every newsletter is from the first season', () => {
  assert.ok(seasons(...THIS_YEAR).every((s) => s === 0));
});

test('a new season starts when the week number falls a long way', () => {
  assert.deepEqual(seasons(...THIS_YEAR, 1, 2).slice(-3), [0, 1, 1]);
  assert.deepEqual(seasons(1, 16, 4, 14, 1), [0, 0, 1, 1, 2]);
});

test('late, repeated and blank rows do not start a season', () => {
  assert.deepEqual(seasons(13, 15, 12, 15, null, '', 16), [0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(seasons(15, 1, null, 3), [0, 1, 1, 1]);
  assert.deepEqual(datedIssues([], 2026), []);
});

// The real functions from app.js, with the sheet stubbed.
function page(weeks, season) {
  const src = app.slice(app.indexOf('async function fetchFrontPageRows'), app.indexOf('async function loadFrontPage'));
  return vm.runInNewContext(`${src};({ fetchFrontPageRows, issueLabel, issueRxBar })`, {
    CONFIG: { SHEETS_BASE: 'x', SEASON: season }, LEAGUE, StoryEngine: { datedIssues },
    fetchJSON: async () => rows(...weeks), rxBar: (kind, id) => `${kind}:${id}`,
  });
}

test('the front page leads with the new Week 1, and old issues are labelled', async () => {
  const p = page([...THIS_YEAR, 1], LEAGUE.newsletterSince + 1);
  const list = await p.fetchFrontPageRows();
  assert.deepEqual([...list.slice(0, 3).map(p.issueLabel)], ['Week 1', '2026 Week 15', '2026 Week 14']);
  assert.deepEqual([...list.slice(0, 2).map((r) => p.issueRxBar(r))], ['news:1', '']);
});

test('this season looks the same as before', async () => {
  const p = page(THIS_YEAR, LEAGUE.newsletterSince);
  const list = await p.fetchFrontPageRows();
  assert.deepEqual([...list.map(p.issueLabel)], [...THIS_YEAR].reverse().map((w) => `Week ${w}`));
  assert.equal(p.issueRxBar(list[0]), 'news:15');
});
