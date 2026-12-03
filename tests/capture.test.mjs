import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// capture.js is a classic service-worker script without exports.
const source = readFileSync(new URL('../public/capture.js', import.meta.url), 'utf8');
const { planSlices, isCapturable, fileName } = new Function(`${source}; return { planSlices, isCapturable, fileName };`)();

test('short page needs one slice', () => {
  assert.deepEqual(planSlices(500, 800), [{ scrollY: 0, skip: 0, height: 500 }]);
});

test('last slice overlaps and only its new part is used', () => {
  assert.deepEqual(planSlices(2000, 800), [
    { scrollY: 0, skip: 0, height: 800 },
    { scrollY: 800, skip: 0, height: 800 },
    { scrollY: 1200, skip: 400, height: 400 },
  ]);
});

test('slices cover the page exactly', () => {
  for (const [total, view] of [[1, 700], [700, 700], [701, 700], [12345, 913]]) {
    const parts = planSlices(total, view);
    assert.equal(parts.reduce((sum, p) => sum + p.height, 0), total);
  }
});

test('browser pages cannot be captured', () => {
  assert.equal(isCapturable('https://example.com/a'), true);
  assert.equal(isCapturable('http://localhost:3000'), true);
  assert.equal(isCapturable('chrome://settings'), false);
  assert.equal(isCapturable('https://chromewebstore.google.com/detail/x'), false);
  assert.equal(isCapturable(undefined), false);
});

test('file name uses host and time', () => {
  assert.equal(fileName('https://www.example.com/x', new Date(2026, 11, 3, 9, 5, 7)),
    'sayfa_www.example.com_20261203_090507.png');
});
