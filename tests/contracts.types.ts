// Compile only. Losing a constraint must fail the gate (unused @ts-expect-error).
import {
  PAINT_BY_ID, colorOf, hexOf, mixParts, paintColor, labOf, deOfColors,
  deltaE00, scoreFor, tierFor, makeTarget,
} from '../engine.js';

const archived = [['magenta', 1 / 21], ['white', 20 / 21]] as const;
const rose = paintColor(PAINT_BY_ID.rose.hex);
const mix = colorOf(archived);
if (mix) {
  const lab: readonly [number, number, number] = labOf(mix);
  const tier: string = tierFor(scoreFor(deltaE00(lab, labOf(rose))));
  scoreFor(deOfColors(rose, mix));
}
// @ts-expect-error no color for empty or nonpositive mass
mixParts([]).XYZ;
// @ts-expect-error nullable hex must be narrowed before scoring
paintColor(hexOf(archived));
// @ts-expect-error display name, not an id
colorOf([['lemon', 1]]);
// @ts-expect-error mass must be numeric
hexOf([['rose', '1']]);
// @ts-expect-error a pair cannot be missing a mass
mixParts([['cadred']]);
// @ts-expect-error Lab requires exactly three channels
deltaE00([0, 1], [0, 0, 0]);
// @ts-expect-error a hex string is not a spectral color
deOfColors(rose, PAINT_BY_ID.rose.hex);
// @ts-expect-error score takes a numeric difference
scoreFor('1.5');
// @ts-expect-error injected random source must return numbers
makeTarget(2, () => '0');

const game = window.WETPAINT;
const target = makeTarget(1);
if (target) {
  const difficulty: 2 | 3 | 4 = target.difficulty;
  game.setTarget(target.recipe);
  for (const [id] of target.recipe) game.squeeze(id);
}
game.setTarget({ rose: 1, ivoryblack: .5 });
game.setTarget([['cadyellow', 1], ['cobaltblue', 1]]);
const state = game.state();
const mass: number | undefined = state.masses.rose;
const progress: number = state.progress;
if (state.result) tierFor(state.result.score);
// @ts-expect-error data-only pigments cannot be squeezed
game.squeeze('hansayellow');
// @ts-expect-error cannot display a data-only pigment on the result sheet
game.setTarget([['quimageenta', 1]]);
// @ts-expect-error unknown id in object format
game.setTarget({ cobaltblue: 1, typo: 1 });
// @ts-expect-error the pile may be empty
game.currentMixHex().toUpperCase();
// @ts-expect-error no score before submission
state.result.score;
// @ts-expect-error the snapshot has sparse masses, not a complete record
state.masses.rose.toFixed();
// @ts-expect-error no such dock pigment
state.masses.lemon;
