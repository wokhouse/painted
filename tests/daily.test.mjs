import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { PAINTS, PAINT_BY_ID, hexOf, paintColor, catalog } from '../engine.js';

const file = new URL('../data/daily-1.js', import.meta.url);

test('the static deck contains 1,000 distinct reachable colors, not names or single daubs', async () => {
  assert.ok(existsSync(file), 'missing frozen Daily assignments');
  const { deck } = await import(file);
  assert.equal(deck.length, 1000);
  assert.equal(Object.values(catalog).flatMap(Object.keys).length, 351);
  const seen = new Set();
  const labs = PAINTS.map(p => paintColor(p.hex).OKLab);
  const counts = [0, 0, 0], hues = Array(6).fill(0), lights = [0, 0, 0];
  for (const row of deck) {
    assert.equal(row.length, 2);
    const [hex, recipe] = row;
    assert.ok(!seen.has(hex), hex);
    seen.add(hex);
    assert.ok(recipe.length >= 2 && recipe.length <= 4);
    assert.equal(new Set(recipe.map(([id]) => id)).size, recipe.length);
    for (const [id, n] of recipe) {
      assert.ok(Object.hasOwn(PAINT_BY_ID, id));
      assert.ok(Number.isInteger(n) && n > 0);
    }
    assert.ok(recipe.reduce((total, [, n]) => total + n, 0) <= 8);
    assert.equal(hexOf(recipe), hex);
    const lab = paintColor(hex).OKLab;
    for (const other of labs) {
      assert.ok(Math.hypot(...lab.map((x, i) => x - other[i])) >= .02, hex);
    }
    labs.push(lab);
    const [l, , h] = paintColor(hex).OKLCh;
    counts[recipe.length - 2]++;
    hues[Math.floor(h / 60)]++;
    lights[l < .5 ? 0 : l < .7 ? 1 : 2]++;
  }
  console.log({ counts, hues, lights });
  assert.ok(counts.every(n => n >= 200));
  assert.ok(hues.every(n => n >= 70));
  assert.ok(lights.every(n => n >= 150));
});

test('the shuffle varies hue, value and recipe size across adjacent dates, including wrap', async () => {
  const { deck } = await import(file);
  const bands = deck.map(([hex, recipe]) => {
    const [light, , hue] = paintColor(hex).OKLCh;
    return [Math.floor(hue / 60), Math.floor(light * 6), recipe.length];
  });
  for (const [i, band] of bands.entries()) {
    const previous = bands.at(i - 1);
    assert.ok(band.every((v, j) => previous[j] !== v), `repeat at ${i}: ${previous}, ${band}`);
  }
});

test('edition 1 and its UTC start are immutable; a new edition cannot remap earlier dates', async () => {
  assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),
    '5fcf5010bfd29de7cd98e3c23a58bbeb6923488dc04eca7a9dbf00231380ebc0');
  const module = new URL('../daily.js', import.meta.url);
  assert.ok(existsSync(module), 'missing UTC selector');
  const { dailyAt } = await import(module);
  const { deck } = await import(file);
  const start = Date.parse('2026-12-21T00:00:00Z');
  assert.equal(dailyAt(start - 1), null);
  assert.equal(dailyAt(NaN), null);
  const extended = [deck, deck.toReversed()];
  for (const [i, [hex, recipe]] of deck.entries()) {
    const instant = start + i * 86400000;
    const expected = { day: new Date(instant).toISOString().slice(0, 10),
      target: { hex, recipe, difficulty: recipe.length } };
    assert.deepEqual(dailyAt(instant), expected);
    assert.deepEqual(dailyAt(instant + 86399999, extended), expected);
  }
  assert.deepEqual(dailyAt(Date.parse('2026-12-21T16:00:00-08:00')),
    dailyAt(Date.parse('2026-12-22T14:00:00+14:00')));
  const boundary = Date.parse('2029-09-16T00:00:00Z');
  assert.equal(dailyAt(boundary, [deck]).target.hex, deck[0][0]);
  assert.equal(dailyAt(boundary, extended).target.hex, extended[1][0][0]);
});

test('Pages includes Daily and the frozen assignments', () => {
  const stage = readFileSync(new URL('../tools/stage-pages.sh', import.meta.url), 'utf8');
  for (const path of ['daily.js', 'data/daily-1.js']) assert.ok(stage.split(/\s+/).includes(path), path);
});
