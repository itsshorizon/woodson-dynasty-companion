// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const B = require('../scripts/backup-sheet.js');

const ROOT = path.join(__dirname, '..');
const NOW = new Date('2027-01-05T12:30:00Z');
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
function tmp(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sheet-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('covers every tab the app uses', () => {
  const src = fs.readdirSync(ROOT).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  const used = new Set([...src.matchAll(/SHEETS_BASE\}\/(\w+)/g)].map((m) => m[1]));
  assert.deepEqual([...used].sort(), [...B.TABS].sort());
  assert.match(B.sheetBase(), /^https:\/\//);
});

test('saves an exact copy plus a CSV per tab, and never writes over one', async (t) => {
  const dest = tmp(t);
  const fetcher = async (url) => answer([{ tab: url.split('/').pop(), note: 'a, "b"\nc', blank: null }]);
  const run = () => B.backup({ dest, base: 'https://x.test/s', fetcher, now: NOW });
  const { dir, counts } = await run();
  assert.equal(path.basename(dir), '2027-01-05T12-30-00');
  assert.deepEqual(counts, Object.fromEntries(B.TABS.map((x) => [x, 1])));
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8'));
  assert.deepEqual(saved.tabs.trades, [{ tab: 'trades', note: 'a, "b"\nc', blank: null }]);
  assert.equal(fs.readFileSync(path.join(dir, 'trades.csv'), 'utf8'), 'tab,note,blank\r\ntrades,"a, ""b""\nc",\r\n');
  await assert.rejects(run(), /EEXIST/);
});

test('one unreadable tab means nothing is saved', async (t) => {
  const dest = tmp(t);
  const bad = (reply) => B.backup({ dest, base: 'https://x.test/s', now: NOW, fetcher: async (u) => (u.endsWith('/newsletter') ? reply : answer([])) });
  await assert.rejects(bad(answer(null, 429)), /newsletter: HTTP 429/);
  await assert.rejects(bad(answer({ error: 'no' })), /newsletter: expected a list/);
  assert.deepEqual(fs.readdirSync(dest), []);
});

test('refuses to save inside the public repo', async () => {
  const never = () => { throw new Error('should not ask the network'); };
  for (const dest of [ROOT, path.join(ROOT, 'data', 'x')]) {
    await assert.rejects(B.backup({ dest, base: 'x', fetcher: never }), /public repo/);
  }
  assert.equal(B.isInside(path.join(ROOT, '..', 'elsewhere'), ROOT), false);
  assert.equal(B.isInside(`${path.resolve(ROOT)}-backups`, ROOT), false);
});
