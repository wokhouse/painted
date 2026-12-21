import * as THREE from './vendor/three/three.module.js';
import { bevel, thumbOffset, thumbRadius, exponent, paletteEdge } from './palette.js';

const params=new URLSearchParams(location.search);
function tuning(name,fallback) {
  const value=Number(params.get(name) ?? fallback);
  return Number.isFinite(value) ? THREE.MathUtils.clamp(value,0,1) : fallback;
}

export function glass(tint,thickness,roughness=.04,distance=40,dispersion=.4) {
  return new THREE.MeshPhysicalMaterial({
    color:0xffffff, transmission:1, roughness, thickness, ior:1.5,
    dispersion:tuning('dispersion',dispersion),
    clearcoat:1, clearcoatRoughness:.05,
    attenuationColor:tint, attenuationDistance:distance
  });
}

// Warp the slab and its shadow together, keeping the original coordinates
// for the distance field. The uneven edge stays within the dry paint margin.
const wornShape = `
  uniform float warp;
  vec2 worn(vec2 p) {
    vec2 q = p * warp;
    return p + (0.24*sin(q.yx*vec2(0.19, 0.16) + 0.06*q)
             + 0.07*sin(q.yx*vec2(0.33, 0.37) - 0.13*q)) / warp;
  }
`;

const slabEdge = `
  ${paletteEdge}
  uniform vec3 thumb;
  vec3 slabEdge(vec2 p) {
    return paletteDistance(p, halfSize, thumb, 0.0);
  }
`;

// UI caps follow the CSS border radius. Use the same signed distance
// and outward normal for both the transmission band and contact shadow.
const panelEdge = `
  uniform float radius;
  vec3 slabEdge(vec2 p) {
    vec2 q = abs(p) - halfSize + radius;
    vec2 corner = max(q, 0.0);
    float d = length(corner) + min(max(q.x, q.y), 0.0) - radius;
    vec2 g = max(q.x, q.y) > 0.0 ? normalize(corner)
             : (q.x > q.y ? vec2(1.0,0.0) : vec2(0.0,1.0));
    return vec3(sign(p)*g, d);
  }
`;
function edgeShader(shape) {
  return `
    varying vec2 vLocal;
    uniform vec2 halfSize;
    ${shape.radius ? panelEdge : slabEdge}
  `;
}

// One glass recipe for every lens surface in the scene: the palette slab and
// every ui pane use these exact params and the same shader path.
function lensMaterial(shape,environment) {
  const mat=glass(0x9edbd2,7.5,.25,63,.5);
  // r187 otherwise substitutes scene.environmentIntensity for this material.
  mat.envMap=environment;
  mat.envMapIntensity=1.8;
  mat.customProgramCacheKey=()=>shape.radius ? 'panel-lens' : 'palette-lens';
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,shape,{bend:{value:tuning('lens',.7)}});
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>', `#include <common>
        ${wornShape}
        varying vec2 vLocal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLocal = position.xy;
        transformed.xy = worn(vLocal);`);
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${edgeShader(shape)}
        uniform float bend;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec3 edge = slabEdge(vLocal);
        float depthIn = -edge.z;
        float body = smoothstep(0.7, 4.5, depthIn);
        // Static, local grain modulates the transmission mip, never the clearcoat.
        vec2 cell = fract(floor(vLocal*4.0) * vec2(0.1234, 0.4567));
        cell += dot(cell, cell + 45.32);
        float grain = fract(cell.x * cell.y) - 0.5;
        roughnessFactor = mix(0.06, roughnessFactor + grain * 0.035, body);`)
      .replace('#include <transmission_fragment>', `
        // Lighting already used the physical surface. Tilt only the normal
        // passed to r187's refract(), fading into the real extruded bevel.
        vec3 outward = mat3(viewMatrix) * mat3(modelMatrix) * vec3(edge.xy, 0.0);
        outward /= length(modelMatrix[0].xyz);
        float lens = (1.0 - smoothstep(0.0, 5.2, depthIn)) *
                     smoothstep(-${bevel}, 0.0, depthIn);
        vec3 lensNormal = normalize(normal + outward * lens * bend);
        normal = lensNormal;
        #include <transmission_fragment>
        // The frosted slab covers paper underneath it; only the scene's
        // uncovered backdrop needs to stay transparent to the page.
        material.transmissionAlpha = 1.0;
        // Ink catches in the tooth of the frosted face. Offset the
        // cyan and warm impressions slightly across the inner rim.
        float tooth = grain * 0.06;
        totalDiffuse *= 1.0 + tooth * body;
        vec3 inkEdge = depthIn - 1.6 + dot(edge.xy, vec2(.48,-.28)) * vec3(-1.0,0.0,1.0);
        totalDiffuse *= 1.0 - vec3(.24,.09,.18) * exp(-inkEdge*inkEdge*3.5);
        // Resolve the thin refracted band per channel. The native IOR
        // spread alone is subpixel against a low-contrast sky.
        vec3 lip = vec3(depthIn + 0.78);
        #ifdef USE_DISPERSION
          lip += vec3(-1.0, 0.0, 1.0) * material.dispersion * 0.24;
        #endif
        vec3 band = exp(-lip*lip*8.0);
        vec3 key = directionalLights[0].direction;
        float facing = dot(outward, key);
        totalDiffuse *= mix(vec3(0.56,0.74,0.72), vec3(1.0), smoothstep(-1.8,0.9,depthIn));
        totalSpecular += band * (0.15 + 0.43*facing*facing);
        // Narrow key and counter reflection, with a darker inner thickness line.
        float rim = 1.0 - smoothstep(0.1, 1.15, abs(depthIn));
        vec3 halfKey = normalize(key + geometryViewDir);
        vec3 halfFill = normalize(vec3(-key.xy, key.z) + geometryViewDir);
        float spec = pow(max(dot(lensNormal, halfKey), 0.0), 60.0);
        float fill = pow(max(dot(lensNormal, halfFill), 0.0), 96.0);
        totalSpecular += vec3(0.88, 1.0, 1.0) * rim * (0.75*spec + 0.4*fill);
        totalDiffuse *= 1.0 - 0.14 * smoothstep(0.0, 0.8, depthIn) *
                        (1.0 - smoothstep(0.8, 2.5, depthIn));`);
  };
  return mat;
}

function contactShadow(w,h,shape) {
  const material=new THREE.ShaderMaterial({
    transparent:true, depthWrite:false,
    uniforms:{...shape,press:{value:0}},
    vertexShader:`
      ${wornShape}
      varying vec2 vLocal;
      void main() {
        vLocal = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(worn(vLocal), position.z, 1.0);
      }`,
    fragmentShader:`
      ${edgeShader(shape)}
      uniform float press;
      void main() {
        vec3 edge = slabEdge(vLocal);
        float d = edge.z - ${bevel};
        float offset = dot(edge.xy, vec2(1.4, -2.8));
        float soft = 1.0 - smoothstep(-2.0, 5.5, d - offset);
        float tight = 1.0 - smoothstep(-0.6, 1.9, d - offset*0.25);
        float alpha = (0.55*soft + 0.45*tight) * 0.3;
        gl_FragColor = vec4(0.001, 0.095, 0.19, alpha * (1.0 + 0.5*press));
        #include <colorspace_fragment>
      }`
  });
  const segments=shape.radius ? 24 : 48;
  const shadow=new THREE.Mesh(new THREE.PlaneGeometry(w+24,h+24,segments,segments),material);
  shadow.position.z=-2.6;
  shadow.renderOrder=-1;
  return shadow;
}

export function paletteGlass(w,h,environment) {
  const holeX=-w/2+thumbOffset, holeY=-h/2+thumbOffset, holeR=thumbRadius;
  const shape={
    halfSize:{value:new THREE.Vector2(w/2,h/2)},
    thumb:{value:new THREE.Vector3(holeX,holeY,holeR)},
    warp:{value:1}
  };
  // Sample the same n=4.5 squircle as the paint field.
  const points=Array.from({length:192},(_,i)=>{
    const angle=i*Math.PI*2/192, x=Math.cos(angle), y=Math.sin(angle);
    const r=(Math.abs(x)**exponent+Math.abs(y)**exponent)**(-1/exponent);
    return new THREE.Vector2(w/2*x*r,h/2*y*r);
  });
  const outline=new THREE.Shape(points);
  const hole=new THREE.Path();
  hole.absarc(holeX,holeY,holeR,0,Math.PI*2,true);
  outline.holes.push(hole);
  return {outline,bevel,material:lensMaterial(shape,environment),shadow:contactShadow(w,h,shape)};
}

export function panelGlass(width,height,corner,environment) {
  // ExtrudeGeometry adds the bevel outside the cap. Inset both the
  // outline and its SDF so the finished silhouette fits the border box.
  // Same lens recipe as the palette slab. Bigger panes get the slab's thicker
  // edge, small chips keep a delicate rim.
  const unit=THREE.MathUtils.clamp(height/95,1.5,2.6);
  const w=width/unit-2*bevel, h=height/unit-2*bevel;
  const r=Math.min(corner/unit-bevel,Math.min(w,h)/2);
  // Same uneven hand-poured edge as the slab. warp maps pane units into
  // slab units so the wobble matches the palette's in pixels.
  const shape={halfSize:{value:new THREE.Vector2(w/2,h/2)},radius:{value:r},
    warp:{value:unit/2.84}};
  const outline=new THREE.Shape();
  const x=w/2-r, y=h/2-r;
  const quarter=Math.PI/2;
  [[x,y],[-x,y],[-x,-y],[x,-y]].forEach(([cx,cy],i)=>{
    outline.absarc(cx,cy,r,i*quarter,(i+1)*quarter,false);
  });
  const material=lensMaterial(shape,environment);
  material.attenuationDistance*=unit;
  const panel=new THREE.Group();
  panel.scale.setScalar(unit);
  panel.add(new THREE.Mesh(new THREE.ExtrudeGeometry(outline,{
    depth:.8, bevelSize:bevel, bevelThickness:bevel, bevelSegments:12, curveSegments:20
  }),material),contactShadow(w,h,shape));
  return panel;
}
