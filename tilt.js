import { Vector2 } from './vendor/three/three.module.js';

const limit=7*Math.PI/180;

// Knife position (u right, v up, both 0..1) -> lean in units of the full
// stop: pressing the top edge gives x=-1 (far edge dips), the right edge
// gives y=+1 (right edge dips), and the center gives (0,0).
export const knifeAim=(u,v)=>[(.5-v)*2,(u-.5)*2];

// The palette leans toward the corner the knife is pressing. aim(x,y) takes
// the offset in units of the full 7 degree stop: negative x turns the far
// (top) edge down, positive y turns the right edge down. Releasing the knife
// aims back at (0,0), and the critically damped spring settles the glass
// level again.
export function createTilt(reduced) {
  const target=new Vector2(), lead=new Vector2(), offset=new Vector2();

  function aim(x,y) {
    if(reduced.matches || !Number.isFinite(x) || !Number.isFinite(y)) return target.set(0,0);
    return target.set(x,y).clampLength(0,1).multiplyScalar(limit);
  }
  function update(dt) {
    if(reduced.matches) {
      target.set(0,0);
      lead.set(0,0);
      return offset.set(0,0);
    }
    if(offset.equals(target) && lead.equals(target)) return offset;
    // The exact critically damped spring uses two low-pass stages with
    // 120 ms of combined lag. Integrate both from the previous frame.
    const t=2*dt/.12, decay=Math.exp(-t);
    offset.multiplyScalar(decay).addScaledVector(lead,t*decay)
      .addScaledVector(target,1-(1+t)*decay);
    lead.lerp(target,1-decay);
    return offset;
  }
  function snap(x,y) {
    if(reduced.matches) return update(0);
    if(Number.isFinite(x) && Number.isFinite(y)) {
      aim(x,y);
      lead.copy(target);
      offset.copy(target);
    }
    return offset;
  }
  return {aim,update,snap};
}
