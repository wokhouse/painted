import assert from 'node:assert/strict';
import { createTilt, knifeAim } from '../tilt.js';

const reduced={matches:false};
const tilt=createTilt(reduced);
const deg=rad=>rad*180/Math.PI;
const near=(rad,d)=>assert.ok(Math.abs(deg(rad)-d)<1e-6,`${deg(rad)} != ${d}`);

// Resting palette is level.
near(tilt.update(2).length(),0);

// A half press leans 3.5 degrees toward that corner.
tilt.aim(.5,0);
near(tilt.update(2).x,3.5);
tilt.aim(0,-.5);
near(tilt.update(2).y,-3.5);

// Snapping applies the offset immediately and clamps diagonals to 7 degrees.
near(tilt.snap(1,1).length(),7);
near(tilt.update(0).length(),7);
near(tilt.snap(0,0).length(),0);

// The spring eases toward the aim instead of jumping, and settles exactly.
tilt.aim(-1,0);
const first=tilt.update(.12).x;
near(first,-7*(1-3*Math.exp(-2)));
near(tilt.update(2).x,-7);
// Twelve small steps cover the same 120 ms as one big step.
tilt.snap(0,0);
tilt.aim(-1,0);
for(let i=0;i<12;i++) tilt.update(.01);
near(tilt.update(0).x,deg(first));

// Knife pressure maps to a lean toward that corner.
assert.deepEqual(knifeAim(.5,.5),[0,0]);
assert.deepEqual(knifeAim(.5,1),[-1,0]);   // top edge: far edge dips
assert.deepEqual(knifeAim(.5,0),[1,0]);    // bottom edge
assert.deepEqual(knifeAim(1,.5),[0,1]);    // right edge
assert.deepEqual(knifeAim(0,.5),[0,-1]);   // left edge
tilt.aim(...knifeAim(1,1));
near(tilt.update(2).length(),7);           // corner press clamps to 7°

// Releasing the knife (aim 0,0) returns the glass to perfectly level.
tilt.aim(0,0);
near(tilt.update(2).length(),0);

// Reduced motion disables the lean entirely.
tilt.snap(1,1);
reduced.matches=true;
near(tilt.update(.01).length(),0);
tilt.aim(1,0);
near(tilt.update(2).length(),0);
reduced.matches=false;

console.log('All tilt checks passed');
