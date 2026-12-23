// Run: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const { compare, decide } = require('../update-check.js');

const at = (o) => decide({ running: '1.44.0', latest: '1.44.0', seen: '1.44.0', reloadedFor: null, ...o });

test('compares versions as numbers', () => {
  assert.ok(compare('1.9.0', '1.10.0') < 0);
  assert.ok(compare('2.0.0', '1.99.9') > 0);
  assert.equal(compare('1.44.0', '1.44.0'), 0);
});

test('a first visit is never told about an update', () => {
  assert.equal(at({ seen: null }), 'remember');
});

test('a new release is announced once', () => {
  assert.equal(at({ seen: '1.43.0' }), 'banner');
  assert.equal(at({ seen: '1.44.0' }), 'none');
});

test('old code reloads once per release, before any banner, and cannot loop', () => {
  const old = { running: '1.43.0', seen: '1.42.0' };
  assert.equal(at(old), 'reload');
  assert.equal(at({ ...old, reloadedFor: '1.44.0' }), 'none');
  assert.equal(at({ ...old, reloadedFor: '1.43.0' }), 'reload');
  assert.equal(at({ ...old, seen: null }), 'reload');
});

test('a lagging or missing version.json does nothing', () => {
  assert.equal(at({ latest: '1.43.0', seen: '1.43.0' }), 'none');
  assert.equal(at({ latest: undefined, seen: '1.43.0' }), 'none');
});
