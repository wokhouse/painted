// Select five reflectance bands for the unlit WebGL preview. Train only on
// daubs, pairs and equal-mass triples. Exclude every mixture containing
// either member together with its listed partner, at any concentration.
import { Color } from '../vendor/spectral.js';
import { color, rack } from './kimera.mjs';

export const heldOut = [
  ['cadyellow', 'cobaltblue'], ['cadyellow', 'processcyan'],
  ['cadyellow', 'sapgreen'], ['cadyellow', 'phalogreen'],
  ['cadorange', 'sapgreen'], ['cadorange', 'phalogreen'],
  ['cadorange', 'titaniumwhite'], ['cadred', 'cadyellow'],
  ['processmagenta', 'cadyellow'], ['ivoryblack', 'titaniumwhite']
];

// Accumulate weighted normal equations for all 38 bands + intercept + RGB.
// Fit to the actual display gamut and give shadows more weight.
function moments() {
  const m = Array.from({length:42}, () => Array(42).fill(0));
  function add(parts, weight) {
    const c = color(parts);
    const rgb = new Color(c.toString()).lRGB;
    const row = [...c.R, 1, ...rgb];
    const w = weight / (.05 + Math.max(...rgb));
    for (let i=0; i<42; i++) {
      for (let j=0; j<42; j++) m[i][j] += w * row[i] * row[j];
    }
  }
  const ids = Object.keys(rack);
  for (const [i,a] of ids.entries()) {
    add([[a,1]], 6);
    for (const b of ids.slice(i+1)) {
      if (heldOut.some(pair => pair.includes(a) && pair.includes(b))) continue;
      for (const n of [1/9, 1/4, 1/2, 1, 2, 4, 9]) add([[a,1],[b,n]], 1);
      for (const c of ids.slice(ids.indexOf(b)+1)) {
        if (heldOut.some(pair => pair.includes(c) && (pair.includes(a) || pair.includes(b)))) continue;
        add([[a,1],[b,1],[c,1]], 3);
      }
    }
  }
  return m;
}

// Eliminate the six predictor columns. The remaining RGB diagonal gives
// the weighted residual sum of squares, without rescanning all recipes.
function solve(m, bands) {
  const indices = [...bands, 38, 39, 40, 41];
  const rows = indices.map(i => indices.map(j => m[i][j]));
  for (let i=0; i<6; i++) {
    const pivot = rows[i][i];
    if (!(pivot > 1e-9)) throw Error('Singular display fit');
    for (let j=i; j<9; j++) rows[i][j] /= pivot;
    for (let r=0; r<9; r++) if (r !== i) {
      const scale = rows[r][i];
      for (let j=i; j<9; j++) rows[r][j] -= scale * rows[i][j];
    }
  }
  const loss = rows[6][6] + rows[7][7] + rows[8][8];
  return { bands, loss, fit: rows.slice(0,6).map(row => row.slice(6).map(v => +v.toFixed(9))) };
}

export function displayModel() {
  const m = moments();
  let best;
  // One wavelength in each window from 420 through 660 nm.
  for (let a=4; a<9; a++) for (let b=9; b<14; b++) for (let c=14; c<19; c++) {
    for (let d=19; d<24; d++) for (let e=24; e<29; e++) {
      const model = solve(m, [a,b,c,d,e]);
      if (!best || model.loss < best.loss) best = model;
    }
  }
  return best;
}
