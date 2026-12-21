// Offline calibration. See DATA-NOTICE.md for the upstream revision and licence.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Color } from '../vendor/spectral.js';

function source(file, expected) {
  const bytes = readFileSync(new URL(`../data/kimera/${file}.json`, import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, file);
  return JSON.parse(bytes);
}
const [pureGrid, ...pure] = source('masstone', 'af7fc06b7e0d308b5199cf454c22291d9e640717563f4c4cf374f01e2ef8adc3');
const [tintGrid, ...tints] = source('mix1', '7c57c731080870ed15b893b1efa5552c5f2440def9497fa917474367489fc38d');
const grid = Array.from({length: 38}, (_, i) => 380 + i*10);

function spectrum({values}, rows) {
  assert.equal(rows.length, 3);
  const means = values.map((_, i) => rows.reduce((sum, row) => sum + row.reflectance[i], 0) / 300);
  return grid.map(nm => {
    const hi = values.findIndex(x => x >= nm);
    if (hi < 0) return means.at(-1);
    if (!hi) return means[0];
    const fraction = (nm - values[hi-1]) / (values[hi] - values[hi-1]);
    return means[hi-1] + fraction * (means[hi] - means[hi-1]);
  });
}

const q = r => (1-r)**2 / (2*r);
const white = spectrum(pureGrid, pure.filter(row => row.name === 'white')).map(q);
export const raw = { white: { k: white, s: grid.map(() => 1) } };
for (const name of new Set(pure.map(row => row.name))) {
  if (name === 'white') continue;
  const base = spectrum(pureGrid, pure.filter(row => row.name === name)).map(q);
  const rows = tints.filter(row => Object.hasOwn(row.components, name));
  const tint = spectrum(tintGrid, rows).map(q);
  const weights = rows[0].components;
  for (const row of rows) assert.deepEqual(row.components, weights);
  const ratio = weights.white / weights[name];
  // q(tint) = (q(base)*S + ratio*q(white)) / (S + ratio).
  const s = tint.map((v, i) => ratio * (white[i] - v) / (v - base[i]));
  const k = s.map((v, i) => v * base[i]);
  assert.ok([...k, ...s].every(v => Number.isFinite(v) && v > 0), name);
  raw[name] = { k, s };
}

// Stable API handles, not pigment or chemical identifications. Ratios by mass.
export const rack = {
  cadyellow: { 'cold yellow': 1 },
  cadorange: { orange: 1, white: 2 },
  cadred: { red: 1 },
  processmagenta: { magenta: 1, white: 2 },
  cobaltviolet: { violet: 1, white: 4 },
  ultramarine: { 'blue red shade': 1 },
  cobaltblue: { 'blue green shade': 1, white: 3 },
  processcyan: { 'blue green shade': 1, green: 1, white: 16 },
  sapgreen: { green: 1, 'cold yellow': 5, white: 1 },
  phalogreen: { green: 2, white: 1 },
  burntsienna: { 'red oxide': 1, 'yellow oxide': 5 },
  titaniumwhite: { white: 1 },
  ivoryblack: { black: 1 },
  rose: { magenta: 1, white: 20 }
};
const aliases = {
  ...rack, hansayellow: { 'warm yellow': 1 }, quimageenta: { magenta: 1 }, phthaloblue: { 'blue green shade': 1 }
};

export function blend(paints, parts) {
  const mass = parts.reduce((sum, [, m]) => sum+m, 0);
  const band = key => grid.map((_, i) => parts.reduce((sum, [id, m]) => sum + paints[id][key][i]*m, 0) / mass);
  return { k: band('k'), s: band('s') };
}
export const pigments = { ...raw };
for (const [id, parts] of Object.entries(aliases)) pigments[id] = blend(raw, Object.entries(parts));

export function color(parts) {
  const {k, s} = blend(pigments, parts);
  return new Color(k.map((v, i) => {
    const q = v / s[i];
    return 1 / (1 + q + Math.sqrt(q*q + 2*q));
  }));
}
