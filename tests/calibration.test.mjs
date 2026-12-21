import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { colorOf, deOfColors, PAINTS, paintColor, hexOf, catalog, makeTarget } from '../engine.js';
import { PIGMENTS } from '../data/pigment-ks.js';
import { rack } from '../tools/kimera.mjs';

test('fourteen distinct daubs, including white and unscaled black', () => {
  assert.equal(PAINTS.length, 14);
  assert.ok(PAINTS.some(p => p.name === 'black'));
  assert.ok(PAINTS.some(p => p.name === 'white'));
  let min = Infinity;
  for (const a of PAINTS) for (const b of PAINTS) if (a !== b) {
    min = Math.min(min, deOfColors(paintColor(a.hex), paintColor(b.hex)));
  }
  console.log(`closest daubs: ΔE00 ${min.toFixed(2)}`);
  assert.ok(min > 12);
});

test('raw curves reproduce all 25 calibration patches, not a holdout', () => {
  // Independently interpolate each reading before averaging. Check the full
  // spectra, not just the three display channels or the fitted five bands.
  for (const file of ['masstone', 'mix1']) {
    const [grid, ...rows] = JSON.parse(readFileSync(new URL(`../data/kimera/${file}.json`, import.meta.url)));
    const names = new Set(rows.map(r => r.name));
    assert.equal(names.size, file === 'masstone' ? 13 : 12);
    for (const name of names) {
      const readings = rows.filter(r => r.name === name);
      assert.equal(readings.length, 3);
      const recipe = Object.entries(readings[0].components ?? { [name]: 1 });
      const model = colorOf(recipe).R;
      assert.equal(model.length, 38);
      model.forEach((r, i) => {
        const nm = Math.min(grid.values.at(-1), Math.max(grid.values[0], 380 + i*10));
        const hi = Math.max(1, grid.values.findIndex(w => w >= nm));
        const t = (nm - grid.values[hi-1]) / (grid.values[hi] - grid.values[hi-1]);
        const mean = readings.reduce((sum, {reflectance: y}) => sum + y[hi-1]*(1-t) + y[hi]*t, 0) / 300;
        assert.ok(Math.abs(r - mean) < 1e-9, `${name} at ${nm} nm`);
      });
    }
  }
  assert.deepEqual(PIGMENTS.ivoryblack, PIGMENTS.black);
});

test('each premix contributes one drop by mass with any other daub', () => {
  assert.deepEqual(PAINTS.map(p => p.id), Object.keys(rack));
  for (const [id, recipe] of Object.entries(rack)) {
    const parts = Object.entries(recipe);
    const mass = parts.reduce((sum, [,m]) => sum+m, 0);
    for (const other of PAINTS) {
      assert.equal(hexOf([[id,1],[other.id,1]]), hexOf([...parts,[other.id,mass]]));
    }
  }
});

test('brightness and warmth variations stay reachable at the same difficulty', () => {
  const variations = [0, .25, .5, .75, .9999];
  for (const [round, count] of [[1,2],[2,3],[4,4]]) {
    const names = Object.keys(catalog[count]);
    for (const [i,name] of names.entries()) {
      for (const v of variations) for (const w of variations) {
        const draws = [(i+.5)/names.length, v, w];
        const target = makeTarget(round, () => draws.shift());
        assert.equal(target.name, name);
        assert.equal(target.hex, hexOf(target.recipe));
        assert.equal(new Set(target.recipe.map(([id]) => id)).size, count);
        assert.ok(target.recipe.every(([,m]) => Number.isInteger(m) && m > 0));
        assert.ok(target.recipe.reduce((sum,[,m]) => sum+m,0) <= 16);
      }
    }
  }
});

test('pinned source bytes regenerate the shipping data offline', () => {
  execFileSync(process.execPath, ['tools/paint-data.mjs', '--check'], { cwd: new URL('../', import.meta.url) });
});
