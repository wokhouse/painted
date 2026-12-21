import { BufferGeometry, Float32BufferAttribute } from './vendor/three/three.module.js';

// Axial sections: distance from tip, half-width, lateral offset, center height,
// half-thickness. The neck sweeps back from the broad heel toward the grip.
const sections = [
  [0, 0, 0, 0, 0], [.35, .48, 0, .12, .15], [1.2, .88, -.01, .22, .24],
  [5, 2, -.26, .34, .38], [10, 3.25, -.55, .41, .47],
  [15, 4.65, -.84, .46, .54], [18.5, 5.46, -.45, .54, .58],
  [20, 5.59, -.54, .68, .65], [21, 5.17, -.98, .88, .71],
  [22.5, 3.3, -1.35, 1.32, .8], [24, 2.13, -.17, 2.13, .95],
  [25.4, 1.49, 1.01, 2.71, 1.05], [27.075, 1.43, 2.07, 3.265, 1.28],
  [28.1, 1.37, 2.785, 3.605, 1.55], [29.5, 1.3, 2.64, 3.75, 1.72],
  [37.65, 1.21, 2.14, 3.86, 1.69], [46.25, 1.13, 1.65, 3.85, 1.48],
  [47.45, .91, 1.55, 3.83, 1.14], [48.05, .51, 1.52, 3.81, .65],
  [48.25, 0, 1.52, 3.8, 0]
];

// Convex footprint of the working blade, not the neck or handle. Derive
// it from the same cross sections that generate the drawn knife.
const edge = ([x,width,center,height],sign)=>[x,center+sign*width,height];
export const bladeOutline = [sections[0].slice(0,3),edge(sections[4],-1),
  edge(sections[8],-1),edge(sections[8],1),edge(sections[4],1)];
export const bladeFilmBox = {length:bladeOutline[2][0],low:bladeOutline[2][1],high:bladeOutline[3][1]};

// Limit tangent slopes at each turning point so interpolation cannot pinch
// the neck, overshoot the blade edge or flatten the inside of a rounded cap.
function slope(i, column) {
  const b = sections[i];
  const a = sections[i-1], c = sections[i+1];
  const left = a && (b[column]-a[column])/(b[0]-a[0]);
  const right = c && (c[column]-b[column])/(c[0]-b[0]);
  if (!a) return right;
  if (!c) return left;
  return left*right > 0 ? 2*left*right/(left+right) : 0;
}

function profile(i, column, t) {
  const a = sections[i], b = sections[i+1], dx = b[0]-a[0];
  return (1-t)**2*((1+2*t)*a[column]+t*dx*slope(i,column)) +
    t*t*((3-2*t)*b[column]+(t-1)*dx*slope(i+1,column));
}

export function knifeGeometry() {
  const positions = [0,0,0], thickness = [.15], crossSection = [0], underside = [0], triangles = [];
  const sides = 32, count = 5;
  const rings = (sections.length-1)*count-1;
  const signedPow = (value, power) => Math.sign(value)*Math.abs(value)**power;
  for (let j=1; j<=rings; j++) {
    const i = Math.floor(j/count), t = j/count-i;
    const x = sections[i][0]+t*(sections[i+1][0]-sections[i][0]);
    const w = profile(i,1,t), y = profile(i,2,t), z = profile(i,3,t), h = profile(i,4,t);
    // A nearly flat blade rolls into an oval grip. Both catch the same light.
    const power = .68+.32*Math.min(1,Math.max(0,(x-20)/10));
    for (let k=0; k<sides; k++) {
      const angle = k*2*Math.PI/sides;
      const across = signedPow(Math.cos(angle),power);
      const up = k===0 || k===sides/2 ? 0 : signedPow(Math.sin(angle),power);
      positions.push(x, y+w*across, z+h*up);
      crossSection.push(across);
      underside.push(-up);
      // The tint and refraction follow the glass thickness, including the bevel.
      thickness.push(.15+2*h*Math.abs(Math.sin(angle))**power);
    }
  }
  const [end,,offset,height] = sections.at(-1);
  positions.push(end,offset,height);
  thickness.push(.15);
  crossSection.push(0);
  underside.push(0);
  const tail = 1+rings*sides;
  for (let k=0; k<sides; k++) {
    const next = (k+1)%sides;
    triangles.push(0,1+next,1+k);
    for (let j=0; j<rings-1; j++) {
      const a=1+j*sides+k, b=1+j*sides+next;
      triangles.push(a,b,a+sides,b,b+sides,a+sides);
    }
    triangles.push(tail,tail-sides+k,tail-sides+next);
  }
  const geometry = new BufferGeometry();
  geometry.setIndex(triangles);
  geometry.setAttribute('position',new Float32BufferAttribute(positions,3));
  geometry.setAttribute('glassDepth',new Float32BufferAttribute(thickness,1));
  geometry.setAttribute('glassCross',new Float32BufferAttribute(crossSection,1));
  geometry.setAttribute('glassUnderside',new Float32BufferAttribute(underside,1));
  geometry.computeVertexNormals();
  return geometry;
}

export function knifeSoleGeometry(body) {
  const {position,normal,glassUnderside}=body.attributes;
  const src=body.index.array, sole=[];
  for(let i=0;i<src.length;i+=3) {
    const a=src[i], b=src[i+1], c=src[i+2];
    if(Math.min(glassUnderside.getX(a),glassUnderside.getX(b),glassUnderside.getX(c))<0) continue;
    if(Math.max(position.getX(a),position.getX(b),position.getX(c))>bladeFilmBox.length) continue;
    sole.push(a,b,c);
  }
  const geometry=new BufferGeometry();
  geometry.setIndex(sole);
  geometry.setAttribute('position',position);
  geometry.setAttribute('normal',normal);
  geometry.setAttribute('glassUnderside',glassUnderside);
  return geometry;
}
