// Only the app-facing boundary. The renderer and solver are not checked here.
import type { PaintId } from '../engine.js';
import type { Hex } from './vendor/spectral.js';

type Point = { x: number; y: number };
type Drop = Point & { hex: Hex; id?: PaintId; angle?: number; curl?: number };
type Stroke = (x: number, y: number, dx: number, dy: number) => void;
type Quaternion = [number, number, number, number];
type Snapshot = {
  fields: Record<'material' | 'bands' | 'scatter' | 'skin', Float32Array>;
  bounds: Point & { z: number; w: number };
  width: number;
  height: number;
  color: [number, number, number];
  remaining: number;
  settle: number;
  span: number;
};

export interface PaintScene {
  readonly settled: boolean;
  readonly settling: boolean;
  tintCard(hex: Hex): void;
  finishSqueeze(apply?: boolean): void;
  offset(dx: number, dy: number): Point;
  add(drop: Drop): void;
  dispense(drop: Required<Drop>, button: HTMLButtonElement): void;
  mix(hex: Hex): void;
  homogenize(hex: Hex, done?: () => void): void;
  reset(state?: Snapshot | null): void;
  snapshot(): Snapshot | null;
  halve(): { axis: 0 | 1; line: number } | undefined;
  inside(x: number, y: number): boolean;
  samplePaintPixels(points?: [number, number][]): [number, number, number][];
  stir: Stroke;
  scrape: Stroke;
  material(): Float32Array | null;
  relief(): Float32Array;
  events: { received: number; applied: number; mode: 'stir' | 'scrape' | null };
  tilt(...args: [] | [number, number]): Point & {
    z: number; uiRotation: Quaternion; floatingRotation: Quaternion;
  };
  glass(): { roughness: number; clearcoatRoughness: number; dispersion: number; envMapIntensity: number } | null;
}

export function createScene(canvas: HTMLCanvasElement, area: HTMLElement,
  onStir: (distance: number) => void, onRelease: () => void): PaintScene;
