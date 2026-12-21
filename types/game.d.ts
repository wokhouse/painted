import type { PaintId, Recipe, Target, tierFor } from '../engine.js';
import type { Hex } from './vendor/spectral.js';
import type { PaintScene } from './scene.js';

export type Masses = Partial<Record<PaintId, number>>;
export type Counts = Map<PaintId, number>;
// setTarget supplies an unnamed recipe, not necessarily a catalogue difficulty.
export type RoundTarget = Target | { name?: never; hex: Hex; recipe: Recipe; difficulty: number };
export type Result = { score: number; delta: number; hex: Hex; tier: ReturnType<typeof tierFor> };

interface Mix {
  used: number;
  drops: number;
  mixed: boolean;
  progress: number;
}

export interface Undo extends Mix {
  pile: Counts;
  scoops: Counts;
  armed: boolean;
  cells: ReturnType<PaintScene['snapshot']>;
}

export interface GameState extends Mix {
  round: number;
  best: number;
  target: RoundTarget;
  masses: Masses;
  settling: boolean;
  canUndo: boolean;
  result: Result | null;
}

type Debug = Pick<PaintScene, 'inside' | 'samplePaintPixels' | 'halve' | 'material' |
  'snapshot' | 'relief' | 'events' | 'tilt' | 'glass'> & {
  deposit: PaintScene['add'];
  stirAt: PaintScene['stir'];
  scrapeAt: PaintScene['scrape'];
};

declare global {
  interface Window {
    WETPAINT: {
      squeeze(id: PaintId): void;
      mix(): void;
      currentMixHex(): Hex | null;
      setTarget(recipe: Recipe | Masses): void;
      state(): GameState;
      debug: Debug;
      __debug: Debug;
    };
  }
}
