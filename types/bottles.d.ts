import type { PaintId } from '../engine.js';

export function bottles(container: HTMLElement, choose?: (id: PaintId, button: HTMLButtonElement) => void): {
  id: PaintId;
  button: HTMLButtonElement;
  setScoops(count: number): void;
}[];
