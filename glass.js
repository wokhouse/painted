import * as THREE from './vendor/three/three.module.js';
import { bevel, thumbOffset, thumbRadius, exponent, paletteEdge } from './palette.js';

const params=new URLSearchParams(location.search);
function tuning(name,fallback) {
  const value=Number(params.get(name) ?? fallback);
  return Number.isFinite(value) ? THREE.MathUtils.clamp(value,0,1) : fallback;
}
const prismGain=tuning('prism',1);

export function glass(tint,thickness,roughness=.04,distance=40,dispersion=.4) {
  return new THREE.MeshPhysicalMaterial({
    color:0xffffff, transmission:1, roughness, thickness, ior:1.5,
    dispersion:tuning('dispersion',dispersion),
    clearcoat:1, clearcoatRoughness:.05,
    attenuationColor:tint, attenuationDistance:distance
  });
}

// Thin, blazed micrograting approximation in view space. The first order
// adds wavelength/pitch to the tangential component of the reflected ray.
// Integrate three spectral bands against the actual scene lighting. A flat
// environment gives the same energy in every direction, hence no fringe.
const bevelDiffraction = `
  uniform float prismGain;
  vec3 bevelRadiance(vec3 ray) {
    vec3 light = vec3(0.0);
    #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
      vec3 worldRay = transformDirectionByInverseViewMatrix(ray, viewMatrix);
      // Sample the studio's window edges without the flat face's frost blur.
      light += textureLod(envMap, envMapRotation * worldRay, roughnessToMip(0.045)).rgb * envMapIntensity;
    #endif
    #if NUM_DIR_LIGHTS > 0
      float spot = pow(max(0.0, dot(ray, directionalLights[0].direction)), 420.0);
      light += directionalLights[0].color * spot;
    #endif
    return light;
  }

  vec3 firstOrder(vec3 along, vec3 normal, vec3 across, float wavelength, float pitch, vec3 zero) {
    vec3 tangent = along + across * (wavelength/pitch);
    float normalSq = 1.0 - dot(tangent, tangent);
    if (normalSq <= 0.0) return zero;
    vec3 ray = tangent + normal * sqrt(normalSq);
    return mix(zero, bevelRadiance(ray), smoothstep(0.0, 0.10, normalSq));
  }

  vec3 diffractBevel(vec3 view, vec3 normal, vec3 across, float coverage, float pitch) {
    float amount = coverage * prismGain;
    if (amount < 0.002) return vec3(0.0);
    vec3 mirror = reflect(-view, normal);
    vec3 along = mirror - dot(mirror, normal)*normal;
    vec3 zero = bevelRadiance(mirror);
    vec3 first = vec3(firstOrder(along, normal, across, 630.0, pitch, zero).r,
                     firstOrder(along, normal, across, 545.0, pitch, zero).g,
                     firstOrder(along, normal, across, 460.0, pitch, zero).b);
    // Transfer part of the specular reflection into the first order.
    return amount * (first-zero);
  }

  vec3 internalRay(vec3 view, vec3 surface, vec3 wall, float ior) {
    vec3 entered = refract(-view, surface, 1.0/ior);
    vec3 bounced = reflect(entered, wall);
    // Near the critical angle, fade into the returning reflection. Hard
    // switches at this boundary alias into colored specks at phone size.
    float cosExit = max(0.0, dot(bounced, surface));
    float exitSq = 1.0 - ior*ior*(1.0-cosExit*cosExit);
    vec3 exitRay = ior*(bounced-cosExit*surface) + sqrt(max(0.0, exitSq))*surface;
    return normalize(mix(bounced, exitRay, smoothstep(0.02,0.24,exitSq)));
  }

  vec3 ribbonFilter(vec3 view, vec3 surface, vec3 wall, float coverage) {
    float amount = prismGain*coverage;
    if (amount < 0.002) return vec3(1.0);
    // One internal bounce, estimated from the curvature at the bevel. The
    // large IOR spread is art-directed, not a measured glass formulation.
    vec3 center = bevelRadiance(internalRay(view,surface,wall,1.54));
    vec3 spectrum = vec3(bevelRadiance(internalRay(view,surface,wall,1.38)).r, center.g,
                         bevelRadiance(internalRay(view,surface,wall,1.74)).b);
    vec3 contrast = (spectrum-center) / (0.28 + max(max(center.r,center.g),center.b));
    // Let the separated return light take over part of the transmitted
    // signal. Pure white light with no features still gives unity here.
    float signal = max(abs(contrast.r),abs(contrast.b));
    // Replacing some transmitted light leaves dark gaps between the colored
    // returns, rather than adding every highlight on top of white paper.
    float occlusion = 1.0 - 0.40*smoothstep(0.035,0.38,signal);
    return mix(vec3(1.0),clamp(occlusion + 3.8*contrast,0.08,2.25),amount);
  }
`;

export function knifeGlass() {
  const mat=glass(0x82c9d2,1,.09,5.5,.3);
  mat.customProgramCacheKey=()=>'prism-knife';
  mat.onBeforeCompile=shader=>{
    shader.uniforms.prismGain={value:prismGain};
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float glassDepth, glassCross;
        varying float vGlassDepth, vKnifeFace, vGlassCross;
        varying vec2 vKnifeLocal;
        varying vec3 vKnifePlane, vKnifeSide;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGlassDepth = glassDepth;
        vKnifeFace = abs(normal.z);
        vGlassCross = glassCross;
        vKnifeLocal = position.xy;
        vKnifePlane = normalize(mat3(modelViewMatrix)*vec3(0.0, 0.0, 1.0));
        vKnifeSide = normalize(mat3(modelViewMatrix)*vec3(0.0, 1.0, 0.0));`);
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vGlassDepth, vKnifeFace, vGlassCross;
        varying vec2 vKnifeLocal;
        varying vec3 vKnifePlane, vKnifeSide;`)
      .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>
        ${bevelDiffraction}`)
      .replace('#include <transmission_fragment>', `
        ${THREE.ShaderChunk.transmission_fragment.replace('material.thickness = thickness;',
          'material.thickness = vGlassDepth;')}
        float bevelFace = 1.0 - smoothstep(0.24, 0.86, vKnifeFace);
        // Grooves follow the edge; project across them in the tangent plane.
        vec3 across = vKnifePlane - dot(normal, vKnifePlane)*normal;
        across /= max(length(across), 0.001);
        // The return path bends through the rounded shoulder before exiting.
        float wave = 0.06*sin(vKnifeLocal.x*0.39 + vGlassCross*2.2);
        float castCurve = 0.42*vGlassCross + wave;
        vec3 wall = normalize(normal + across * 0.26 + vKnifeSide * castCurve);
        float shoulder = smoothstep(0.12,0.49,abs(vGlassCross)) * smoothstep(0.13,0.42,vKnifeFace);
        totalDiffuse *= ribbonFilter(geometryViewDir, normal, wall, 0.95*shoulder);
        totalSpecular = max(vec3(0.0), totalSpecular + diffractBevel(geometryViewDir, normal, across, 0.92*bevelFace, 1350.0));`);
  };
  return mat;
}

export function knifePaint(film,{length,low,high}) {
  // Like the paint relief, this blends in the opaque pass so the glass's
  // transmission buffer sees it. Only the underside has these triangles.
  return new THREE.ShaderMaterial({
    side:THREE.DoubleSide, depthWrite:false,
    blending:THREE.CustomBlending, blendSrcAlpha:THREE.OneFactor,
    uniforms:{bladePaint:{value:film}, bladePaintSize:{value:new THREE.Vector3(length,low,high-low)}},
    vertexShader:`
      attribute float glassUnderside;
      varying float underside;
      varying vec2 local;
      varying vec3 filmNormal;
      void main(){
        underside = glassUnderside;
        local = position.xy;
        filmNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
      }`,
    fragmentShader:`
      varying float underside;
      varying vec2 local;
      varying vec3 filmNormal;
      uniform sampler2D bladePaint;
      uniform vec3 bladePaintSize;
      void main(){
        vec2 uv = (local-vec2(0.0,bladePaintSize.y))/bladePaintSize.xz;
        uv.y += 0.009*sin(local.x*2.0 + local.y*6.0);
        vec4 coat = texture2D(bladePaint,uv);
        float shoulder = (1.0-smoothstep(0.92,1.0,uv.x))*smoothstep(0.08,0.45,underside);
        float amount = 0.94*smoothstep(0.035,0.89,coat.a)*shoulder;
        if(amount < 0.003) discard;
        vec3 n = normalize(filmNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        float light = 0.72 + 0.26*max(0.0,dot(n,vec3(-0.32,0.57,0.76)));
        gl_FragColor = vec4((coat.rgb/max(coat.a,0.001))*light,amount);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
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
    Object.assign(shader.uniforms,shape,{
      bend:{value:tuning('lens',.7)},prismGain:{value:prismGain}
    });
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
      .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>
        ${bevelDiffraction}`)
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
        vec3 planeNormal = normalize(mat3(viewMatrix)*mat3(modelMatrix)*vec3(0.0, 0.0, 1.0));
        vec3 across = cross(cross(planeNormal, outward), normal);
        across /= max(length(across), 0.001);
        float diffractionZone = (1.0-smoothstep(-0.46,0.38,depthIn)) * smoothstep(-${bevel},-1.82,depthIn);
        totalSpecular = max(vec3(0.0), totalSpecular + diffractBevel(geometryViewDir, normal, across, 0.82*diffractionZone, 1750.0));
        float lens = (1.0 - smoothstep(0.0, 5.2, depthIn)) *
                     smoothstep(-${bevel}, 0.0, depthIn);
        vec3 surfaceNormal = normal;
        vec3 lensNormal = normalize(normal + outward * lens * bend);
        normal = lensNormal;
        #include <transmission_fragment>
        // The curved inner shoulder yields a wider reflected ribbon than
        // the outer diffraction glint. Only the dry rim feeds this lobe.
        float turn = smoothstep(-${bevel},3.3,depthIn);
        float ribbon = smoothstep(-1.95,-0.7,depthIn) * (1.0-smoothstep(1.45,4.1,depthIn));
        float roll = mix(0.19,0.60,turn) + 0.06*sin(dot(vLocal,vec2(0.14,0.23)));
        vec3 wall = normalize(lensNormal - outward*roll);
        totalDiffuse *= ribbonFilter(geometryViewDir, surfaceNormal, wall, 0.82*ribbon);
        // The frosted slab covers paper underneath it; only the scene's
        // uncovered backdrop needs to stay transparent to the page.
        material.transmissionAlpha = 1.0;
        // Ink catches in the tooth of the frosted face.
        float tooth = grain * 0.06;
        totalDiffuse *= 1.0 + tooth * body;
        float inkEdge = depthIn - 1.6;
        totalDiffuse *= 1.0 - .16 * exp(-inkEdge*inkEdge*3.5);
        float lip = depthIn + 0.78;
        float band = exp(-lip*lip*8.0);
        vec3 key = directionalLights[0].direction;
        float facing = dot(outward, key);
        totalDiffuse *= mix(vec3(0.56,0.74,0.72), vec3(1.0), smoothstep(-1.8,0.9,depthIn));
        totalSpecular += vec3(band * (0.15 + 0.43*facing*facing));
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
