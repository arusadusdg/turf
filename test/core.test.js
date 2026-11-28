import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schedule, retrievability } from '../server/fsrs.js';
import { parseNumber, checkNumber, GENERATORS } from '../server/calc.js';

test('retrievability is 0.9 at t = stability and decays', () => {
  assert.ok(Math.abs(retrievability(3, 3 * 86400000) - 0.9) < 1e-9);
  assert.ok(retrievability(3, 86400000) > retrievability(3, 5 * 86400000));
  assert.equal(retrievability(0, 1000), 0);
});

test('a good review grows stability, a lapse shrinks it', () => {
  const t0 = Date.parse('2026-11-20T10:00:00Z');
  const first = schedule(null, 3, t0);
  const good = schedule({ ...first, last: t0 }, 3, t0 + 4 * 86400000);
  const again = schedule({ ...first, last: t0 }, 1, t0 + 4 * 86400000);
  assert.ok(good.stability > first.stability);
  assert.ok(again.stability < first.stability);
  assert.ok(again.due - (t0 + 4 * 86400000) <= 15 * 60000);
});

test('due dates are capped before the exam', () => {
  const t0 = Date.parse('2026-11-28T10:00:00Z');
  const exam = t0 + 2 * 86400000;
  const s = schedule(null, 4, t0, exam);
  assert.ok(s.due <= t0 + 86400000 + 1);
});

test('numbers parse the way students type them', () => {
  assert.equal(parseNumber('12.5%'), 12.5);
  assert.equal(parseNumber('€1,200'), 1200);
  assert.equal(parseNumber('12,5'), 12.5);
  assert.equal(parseNumber('-30'), -30);
  assert.ok(Number.isNaN(parseNumber('about 12')));
  assert.equal(parseNumber('4.99 × 10^2'), 499);
  assert.equal(parseNumber('6.32x10^4'), 63200);
  assert.equal(parseNumber('2e-3'), 0.002);
  assert.equal(parseNumber('3/4'), 0.75);
  assert.equal(parseNumber('x = 7'), 7);
  assert.ok(checkNumber('3.50', '3.5', 0.01));
  assert.ok(!checkNumber('3.6', '3.5', 0.01));
});

test('generators produce self-consistent answers', () => {
  for (const [name, gen] of Object.entries(GENERATORS)) {
    for (let i = 0; i < 50; i++) {
      const g = gen();
      assert.ok(Number.isFinite(Number(g.answer)), `${name} answer`);
      assert.ok(g.prompt.length > 20 && g.explain.replace(/,/g, '').includes(g.answer.slice(0, 3)), `${name} explain`);
    }
  }
});
