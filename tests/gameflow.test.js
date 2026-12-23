// Run: node --test tests/
// The Game Flow chart's lines have to be valid SVG with any number of points.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const start = app.indexOf('function smoothPath(');
const smoothPath = vm.runInNewContext(`${app.slice(start, app.indexOf('const teamTag', start))};smoothPath`);

test('one point (before kickoff) still starts a path, so the shading under it is valid', () => {
  assert.equal(smoothPath([[0, 162]]), 'M0.0,162.0');
});

test('no points is no path', () => {
  assert.equal(smoothPath([]), '');
});

test('two or more points draw a curve through the last one', () => {
  const d = smoothPath([[0, 162], [100, 120], [200, 80]]);
  assert.match(d, /^M0\.0,162\.0 C/);
  assert.match(d, /200\.0,80\.0$/);
  assert.doesNotMatch(d, /NaN|undefined|Infinity/);
});
