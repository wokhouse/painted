// Offline only. Never reshuffle an edition that has shipped.
import { readFileSync, writeFileSync } from 'node:fs';
import { PAINTS, hexOf, paintColor } from '../engine.js';

const mode = process.argv[2];
if (!['--check', '--create'].includes(mode)) throw Error('Expected --check or --create');
const file = new URL('../data/daily-1.js', import.meta.url);

// Visit smaller recipes first, keeping a single witness per displayed hex.
function* recipes(count, budget = 8, start = 0, parts = []) {
  if (!count) {
    yield parts;
    return;
  }
  for (let i = start; i <= PAINTS.length - count; i++) {
    for (let mass = 1; mass <= budget - count + 1; mass++) {
      yield* recipes(count - 1, budget - mass, i + 1, [...parts, [PAINTS[i].id, mass]]);
    }
  }
}
const gcd = (a, b) => b ? gcd(b, a % b) : a;
const pool = new Map();
for (const count of [2, 3, 4]) for (const parts of recipes(count)) {
  if (parts.reduce((g, [, n]) => gcd(g, n), 0) !== 1) continue;
  const hex = hexOf(parts);
  if (!pool.has(hex)) pool.set(hex, parts);
}

// Farthest-point sampling in display OKLab. Give the much smaller pair
// pool first pick, then alternate triples and fours across the gamut.
const candidates = Array.from(pool, ([hex, parts]) => ({ hex, parts, lab: paintColor(hex).OKLab }));
const nearest = new Float64Array(candidates.length).fill(Infinity);
function mark([l, a, b]) {
  for (let i = 0; i < candidates.length; i++) {
    const lab = candidates[i].lab;
    nearest[i] = Math.min(nearest[i], (lab[0]-l)**2 + (lab[1]-a)**2 + (lab[2]-b)**2);
  }
}
for (const { hex } of PAINTS) mark(paintColor(hex).OKLab);
const selected = [];
while (selected.length < 1000) {
  const count = selected.length < 250 ? 2 : 3 + selected.length % 2;
  let best = -1;
  for (let i = 0; i < candidates.length; i++) {
    if (candidates[i].parts.length === count && (best < 0 || nearest[i] > nearest[best])) best = i;
  }
  if (best < 0 || nearest[best] < .02**2) throw Error(`Not enough ${count}-paint colors at ${selected.length}`);
  const { hex, parts, lab } = candidates[best];
  mark(lab);
  const [light, , hue] = paintColor(hex).OKLCh;
  selected.push({ row: [hex, parts], hue: Math.floor(hue / 60), light: Math.floor(light * 6), count });
}

// Seeded Fisher-Yates, then require a change of hue, value and difficulty
// from yesterday. Only the final order ships; no random draw in the app.
let seed = 20261221;
for (let i = selected.length - 1; i > 0; i--) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  const j = Math.floor((i + 1) * seed / 2**32);
  [selected[i], selected[j]] = [selected[j], selected[i]];
}
const differs = (a, b) => a.hue !== b.hue && a.light !== b.light && a.count !== b.count;
const ordered = [selected.shift()];
while (selected.length) {
  const i = selected.findIndex(p => differs(p, ordered.at(-1)));
  if (i >= 0) ordered.push(...selected.splice(i, 1));
  else {
    // Place a stranded color between two compatible earlier days.
    const p = selected.shift();
    const gap = ordered.findIndex((q, j) => differs(p, q) && differs(p, ordered.at(j - 1)));
    if (gap < 0) throw Error('No compatible gap');
    ordered.splice(gap, 0, p);
  }
}
// Close the cycle by reversing a prefix if the endpoints clash.
if (!differs(ordered[0], ordered.at(-1))) {
  const end = ordered.findIndex((p, i) => differs(p, ordered[0]) && differs(ordered[i-1], ordered.at(-1)));
  if (end < 0) throw Error('No compatible seam');
  ordered.unshift(...ordered.splice(0, end).reverse());
}
const rows = ordered.map(p => `  ${JSON.stringify(p.row)},`);
const text = [
  '// Frozen Daily edition 1. Verify with node tools/daily-deck.mjs --check.',
  '// Kimera measurements by miciwan (CC BY 4.0), adapted; see DATA-NOTICE.md.',
  "/** @type {ReadonlyArray<readonly [import('../vendor/spectral.js').Hex, import('../engine.js').Recipe]>} */",
  'export const deck = [', ...rows, '];', ''
].join('\n');
if (mode === '--create') writeFileSync(file, text, { flag: 'wx' });
else if (readFileSync(file, 'utf8') !== text) throw Error('Frozen Daily edition 1 differs');
console.log(`Daily: ${pool.size} unique candidates, ${rows.length} assignments`);
