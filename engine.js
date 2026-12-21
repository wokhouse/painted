// Wet Paint uses paint mass as the concentration proxy for opaque blends.
import * as SP from './vendor/spectral.js';
import { PIGMENTS, chips } from './data/pigment-ks.js';

// Derive dock masstones from the same spectra used for scoring.
/** @import { PigmentId } from './data/pigment-ks.js' */
/** @import { Hex } from './vendor/spectral.js' */
/** @satisfies {ReadonlyArray<readonly [PigmentId, string]>} */
const dock = /** @type {const} */ ([
  // Historical IDs are API handles only. See DATA-NOTICE.md for each mix.
  ['cadyellow', 'cold yellow'],
  ['cadorange', 'orange tint'],
  ['cadred', 'red'],
  ['processmagenta', 'magenta tint'],
  ['cobaltviolet', 'violet tint'],
  ['ultramarine', 'blue red shade'],
  ['cobaltblue', 'blue green tint'],
  ['processcyan', 'lagoon mix'],
  ['sapgreen', 'leaf mix'],
  ['phalogreen', 'green tint'],
  ['burntsienna', 'oxide mix'],
  ['titaniumwhite', 'white'],
  ['ivoryblack', 'black'],
  ['rose', 'rose tint'],
]);

/**
 * @typedef {typeof dock[number][0]} PaintId
 * @typedef {ReadonlyArray<readonly [PigmentId, number]>} Mixture
 * @typedef {ReadonlyArray<readonly [PaintId, number]>} Recipe
 * @typedef {readonly [number, number, number]} Lab
 * @typedef {2 | 3 | 4} Difficulty
 * @typedef {{ name: string, hex: Hex, recipe: Recipe, difficulty: Difficulty }} Target
 */
export const PAINTS = dock.map(([id, name]) => ({ id, name, hex: recipeColor([[id, 1]]).toString() }));
// fromEntries loses the literal keys; the map visits every dock entry once.
export const PAINT_BY_ID = /** @type {Record<PaintId, typeof PAINTS[number]>} */ (
  Object.fromEntries(PAINTS.map(p => [p.id, p]))
);
// Retained for API compatibility. Squeezes are unlimited.
export const MAX_ADDS = Infinity;

/** @type {Map<Hex, SP.Color>} */
const _colorCache = new Map();
/** @param {Hex} hex */
export function paintColor(hex) {
  let color = _colorCache.get(hex);
  if (!color) {
    color = new SP.Color(hex);
    _colorCache.set(hex, color);
  }
  return color;
}

// ------------------------------------------------------------- mixing core
// Two-constant Kubelka–Munk. Sum absorption and scattering separately
// before dividing (the common mass normalization cancels at each band).
/** @param {Mixture} parts @returns {SP.Color | null} */
export function colorOf(parts) {
  /** @type {number[]} */
  const K = new Array(38).fill(0);
  /** @type {number[]} */
  const S = new Array(38).fill(0);
  let total = 0;
  for (const [id, mass] of parts) {
    const { k, s } = PIGMENTS[id];
    total += mass;
    for (let i = 0; i < 38; i++) {
      K[i] += mass * k[i];
      S[i] += mass * s[i];
    }
  }
  if (total <= 0) return null;
  // The calibration uses external reflectance directly, including for black.
  const R = K.map((absorption, i) => {
    const ratio = absorption / S[i];
    return 1 / (1 + ratio + Math.sqrt(ratio * ratio + 2 * ratio));
  });
  return new SP.Color(R);
}
// Dock and chip recipes always have positive mass.
/** @param {Recipe} parts */
function recipeColor(parts) {
  const color = colorOf(parts);
  if (!color) throw new Error('Expected a positive-mass recipe');
  return color;
}
/** @param {Mixture} parts */
export const mixParts = (parts) => colorOf(parts);
/** @param {Mixture} parts */
export const hexOf = (parts) => { const c = colorOf(parts); return c ? c.toString() : null; };

// ------------------------------------------------------------- colorimetry
/** @param {SP.Color} color @returns {Lab} */
export function labOf(color) { // XYZ -> CIELAB (D65)
  const [X, Y, Z] = color.XYZ;
  /** @param {number} t */
  const f = (t) => t > 0.008856451679 ? Math.cbrt(t) : (903.2962962 * t + 16) / 116;
  const fx = f(X / 0.95047), fy = f(Y), fz = f(Z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** @param {Lab} l1 @param {Lab} l2 */
export function deltaE00(l1, l2) { // CIEDE2000 (Sharma et al.)
  const [L1, a1, b1] = l1, [L2, a2, b2] = l2;
  const rad = Math.PI / 180, deg = 180 / Math.PI;
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
  const Cb = (C1 + C2) / 2;
  const Cb7 = Cb ** 7;
  const G = 0.5 * (1 - Math.sqrt(Cb7 / (Cb7 + 6103515625)));
  const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
  const h1p = (Math.atan2(b1, a1p) * deg + 360) % 360;
  const h2p = (Math.atan2(b2, a2p) * deg + 360) % 360;
  const dLp = L2 - L1, dCp = C2p - C1p;
  /** @type {number} */
  let dhp;
  if (C1p * C2p === 0) dhp = 0;
  else if (Math.abs(h2p - h1p) <= 180) dhp = h2p - h1p;
  else if (h2p - h1p > 180) dhp = h2p - h1p - 360;
  else dhp = h2p - h1p + 360;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lbp = (L1 + L2) / 2, Cbp = (C1p + C2p) / 2;
  /** @type {number} */
  let hbp;
  if (C1p * C2p === 0) hbp = h1p + h2p;
  else if (Math.abs(h1p - h2p) <= 180) hbp = (h1p + h2p) / 2;
  else if (h1p + h2p < 360) hbp = (h1p + h2p + 360) / 2;
  else hbp = (h1p + h2p - 360) / 2;
  const T = 1 - 0.17 * Math.cos((hbp - 30) * rad) + 0.24 * Math.cos(2 * hbp * rad)
    + 0.32 * Math.cos((3 * hbp + 6) * rad) - 0.20 * Math.cos((4 * hbp - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hbp - 275) / 25) ** 2));
  const Cbp7 = Cbp ** 7;
  const Rc = 2 * Math.sqrt(Cbp7 / (Cbp7 + 6103515625));
  const Sl = 1 + (0.015 * (Lbp - 50) ** 2) / Math.sqrt(20 + (Lbp - 50) ** 2);
  const Sc = 1 + 0.045 * Cbp;
  const Sh = 1 + 0.015 * Cbp * T;
  const Rt = -Math.sin(2 * dTheta * rad) * Rc;
  return Math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh));
}
/** @param {SP.Color} ca @param {SP.Color} cb */
export const deOfColors = (ca, cb) => deltaE00(labOf(ca), labOf(cb));

/** @param {number} dE */
export function scoreFor(dE) {
  if (dE <= 1.2) return 100;
  return Math.max(0, Math.round(100 * (1 - (dE - 1.2) / 38.8)));
}
/** @param {number} score */
export function tierFor(score) {
  if (score >= 97) return 'master mixer';
  if (score >= 90) return 'gallery ready';
  if (score >= 80) return 'the studio would buy it';
  if (score >= 70) return 'solid — keep layering';
  if (score >= 50) return 'a bit muddy';
  if (score >= 30) return 'the tube is judging you';
  return 'that is not a color, that is a mood';
}

// ------------------------------------------------------------ target maker
// Each chip starts with a whole-drop recipe, not an external colour reference.
/** @param {Difficulty} count @returns {Record<string, Hex>} */
function swatches(count) {
  return Object.fromEntries(chips[count].map(([name, parts]) => [name, recipeColor(parts).toString()]));
}
export const catalog = { 2: swatches(2), 3: swatches(3), 4: swatches(4) };

// Keep slight value/warmth variation, choosing only attainable shades.
// Try one step from the base recipe or a larger equivalent pile.
/** @param {Recipe} parts @param {Hex} base @param {number} value @param {number} warmth */
function vary(parts, base, value, warmth) {
  if (!value && !warmth) return parts;
  const rgb = paintColor(base).sRGB.map((c,j) =>
    Math.max(0, Math.min(255, Math.round(c + value + (1-j)*warmth))));
  const goal = new SP.Color(rgb);
  let best = parts, distance = deOfColors(paintColor(base), goal);
  const drops = parts.reduce((sum,[,m]) => sum+m,0);
  const scale = Math.floor(15/drops);
  for (const factor of scale > 1 ? [1,scale] : [1]) {
    for (const [id,m] of parts) for (const step of [-1,1]) {
      if (m*factor+step < 1 || drops*factor+step > 16) continue;
      /** @type {Recipe} */
      const trial = parts.map(([key,n]) => [key, n*factor + (key === id ? step : 0)]);
      const error = deOfColors(paintColor(recipeColor(trial).toString()), goal);
      if (error < distance) {
        best = trial;
        distance = error;
      }
    }
  }
  return best;
}

/**
 * @param {number} round
 * @param {() => number} [rand]
 * @param {{name?: string, hex: Hex}} [previous]
 * @param {readonly string[]} [recent]
 * @returns {Target | undefined} No target if all remaining recipes repeat the previous shade.
 */
export function makeTarget(round, rand = Math.random, previous, recent = []) {
  const difficulty = round < 2 ? 2 : round < 4 ? 3 : 4;
  const all = chips[difficulty];
  const byPrevious = all.filter(([name]) => name !== previous?.name);
  // Draw without replacement from the colours not shown recently, so a few
  // taps of New colour never land back on the same swatch.
  const colors = byPrevious.filter(([name]) => !recent.includes(name));
  if (!colors.length) colors.push(...byPrevious);
  const start = Math.floor(rand() * colors.length);
  const value = 10 * (rand() - .5), warmth = 8 * (rand() - .5);
  // Adjacent swatches can occasionally resolve to the same whole-drop mix.
  for (let i = 0; i < colors.length; i++) {
    const [name, parts] = colors[(start+i) % colors.length];
    const recipe = vary(parts, catalog[difficulty][name], value, warmth);
    // Show the attainable color so the recipe always scores 100.
    const hex = recipeColor(recipe).toString();
    if (hex !== previous?.hex) return { name, hex, recipe, difficulty };
  }
}
