// Board units. The glass bevel grows outwards from the cap outline.
export const bevel = 2.2, thumbOffset = 13, thumbRadius = 5.6;
export const exponent = 4.5;
const hole = thumbRadius + 0.4; // Allow for the glass's small surface warp.
const toolSpan = 0.82;

// Normalize the superellipse by its analytic gradient, as in the glass lens.
// The returned normal points out of the paintable face, including into the hole.
export const paletteEdge = `
    vec3 paletteDistance (vec2 p, vec2 halfSize, vec3 thumb, float inset) {
        vec2 local = max(abs(p), vec2(0.01));
        vec2 q = local / halfSize;
        vec2 a = q*q*q*sqrt(q);
        float radius = pow(dot(q,a), 1.0/${exponent});
        vec2 g = normalize(a / halfSize);
        float d = (1.0 - 1.0/radius) * dot(local, g) + inset;
        vec2 hole = thumb.xy - p;
        float h = thumb.z - length(hole);
        if (h > d) return vec3(hole / max(length(hole), 0.001), h);
        return vec3(sign(p)*g, d);
    }
`;

export const paintDomain = `
    uniform vec2 boardSize;
    ${paletteEdge}
    vec3 paintEdge (vec2 uv) {
        vec2 halfSize = boardSize * 0.5;
        vec3 thumb = vec3(vec2(${thumbOffset}.0) - halfSize, ${hole.toFixed(2)});
        return paletteDistance((uv - 0.5)*boardSize, halfSize, thumb, ${bevel});
    }
    float fieldDistance (vec2 uv) { return paintEdge(uv).z; }
    float toolSize () { return ${toolSpan} * min(boardSize.x, boardSize.y); }
`;

export function paletteDomain(w,h) {
  // Distance along the ray from the center, expressed as a fraction of
  // the inset radius. The gradient direction is constant along this ray.
  function radius(x,y) {
    const u=Math.abs(2*x-1), v=Math.abs(2*y-1);
    const r=(u**exponent+v**exponent)**(1/exponent);
    if(r===0) return 0;
    const gradient=2*Math.hypot((u/r)**(exponent-1)/w,(v/r)**(exponent-1)/h);
    return r/(1-bevel*gradient);
  }
  function inside(x,y) {
    return radius(x,y)<=1 && Math.hypot(x*w-thumbOffset,y*h-thumbOffset)>=hole;
  }
  // A swept blade can straddle the hole. Clamp only its outer travel so
  // the tip follows the pointer continuously while the solver masks contact.
  function clampBlade(x,y) {
    const r=radius(x,y);
    if(r<=1) return {x,y};
    const scale=(1-1e-10)/r;
    return {x:.5+(x-.5)*scale,y:.5+(y-.5)*scale};
  }
  function clampPoint(x,y) {
    const p=clampBlade(x,y);
    const dx=p.x*w-thumbOffset, dy=p.y*h-thumbOffset;
    const r=Math.hypot(dx,dy);
    if(r>=hole) return p;
    const k=hole+1e-8;
    const rim={x:(thumbOffset+k*(r ? dx/r : 1))/w,y:(thumbOffset+k*(r ? dy/r : 0))/h};
    if(inside(rim.x,rim.y)) return rim;
    // On tall palettes the outer inset can intersect the lower arc.
    return dx<dy ? {x:(thumbOffset-k)/w,y:thumbOffset/h}
                 : {x:thumbOffset/w,y:(thumbOffset-k)/h};
  }
  return {w,h,toolSize:toolSpan*Math.min(w,h),inside,clampPoint,clampBlade};
}
