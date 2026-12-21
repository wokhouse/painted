// The spectral.js surface used by the engine. The default formatter emits hex.
export type Hex = `#${string}`;
type Triple = readonly [number, number, number];
export class Color {
  constructor(input: Hex | number[]);
  readonly XYZ: Triple;
  readonly OKLab: Triple;
  readonly OKLCh: Triple;
  readonly lRGB: Triple;
  readonly sRGB: Triple;
  readonly luminance: number;
  readonly R: readonly number[];
  readonly KS: readonly number[];
  toString(): Hex;
}
