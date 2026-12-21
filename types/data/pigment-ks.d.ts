import type { Recipe, Difficulty } from '../../engine.js';

// Source names and API aliases. Only the dock subset may be squeezed.
export type PigmentId =
  | 'white' | 'cold yellow' | 'warm yellow' | 'yellow oxide' | 'orange'
  | 'red' | 'red oxide' | 'magenta' | 'violet' | 'blue red shade'
  | 'blue green shade' | 'green' | 'black'
  | 'cadyellow' | 'hansayellow' | 'cadorange' | 'cadred' | 'quimageenta'
  | 'cobaltviolet' | 'ultramarine' | 'cobaltblue' | 'phthaloblue' | 'phalogreen'
  | 'sapgreen' | 'burntsienna' | 'titaniumwhite' | 'ivoryblack' | 'processcyan'
  | 'processmagenta' | 'rose';

export const PIGMENTS: Record<PigmentId, { k: readonly number[]; s: readonly number[] }>;
export const chips: Record<Difficulty, ReadonlyArray<readonly [string, Recipe]>>;
export const displayBands: readonly number[];
export const displayFit: ReadonlyArray<readonly [number, number, number]>;
