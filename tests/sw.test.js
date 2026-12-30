// Run: node --test tests/
// Runs the real sw.js with a stand-in network and cache.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
const SITE = 'https://example.test/app/';
const API = 'https://api.steinhq.com/v1/storages/x/trades';
const strip = (u) => u.split('?')[0];

function worker(network) {
  const handlers = {}, store = new Map();
  const cache = { put: async (req, res) => { store.set(req.url, res); } };
  vm.runInNewContext(SRC, {
    URL, Request, Response,
    fetch: async (req) => network(req),
    caches: {
      open: async () => cache,
      match: async (req, o = {}) => {
        const key = [...store.keys()].find((k) => (o.ignoreSearch ? strip(k) === strip(req.url) : k === req.url));
        return key && store.get(key).clone();
      },
    },
    self: { location: new URL(`${SITE}sw.js`), addEventListener: (type, fn) => { handlers[type] = fn; } },
  });
  const get = async (url) => {
    let answer;
    handlers.fetch({ request: new Request(url), respondWith: (p) => { answer = p; } });
    const res = await answer;
    await new Promise(setImmediate);   // let the cache write land
    return res;
  };
  return { get, store };
}
const offline = () => { throw new TypeError('Failed to fetch'); };

for (const [what, url] of [['sheet data', API], ['trade values', `${SITE}data/values.json`], ['app code', `${SITE}app.js?v=1`]]) {
  test(`offline with nothing saved: ${what} gets a network error, not undefined`, async () => {
    const res = await worker(offline).get(url);
    assert.ok(res instanceof Response);
    assert.equal(res.type, 'error');
  });

  test(`${what}: a failed answer never replaces the good copy`, async () => {
    let network = () => new Response('good');
    const sw = worker((req) => network(req));
    assert.equal(await (await sw.get(url)).text(), 'good');
    network = () => new Response('down', { status: 503 });
    assert.equal((await sw.get(url)).status, 503);
    network = offline;
    assert.equal(await (await sw.get(url)).text(), 'good');
  });
}

test('a failed answer is not saved when there is no copy yet', async () => {
  const sw = worker(() => new Response('slow down', { status: 429 }));
  await sw.get(API);
  assert.equal(sw.store.size, 0);
});

test('play-by-play goes straight to the network and is never stored', async () => {
  const handlers = {};
  vm.runInNewContext(SRC, { URL, Request, Response, caches: {}, fetch: () => { throw new Error('not here'); }, self: { location: new URL(`${SITE}sw.js`), addEventListener: (type, fn) => { handlers[type] = fn; } } });
  let answered = false;
  handlers.fetch({ request: new Request('https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=1'), respondWith: () => { answered = true; } });
  assert.equal(answered, false);
});
