import { PIGMENTS } from './data/pigment-ks.js';
import { PAINTS, paintColor } from './engine.js';
import * as THREE from './vendor/three/three.module.js';
import { FluidCore, gridSize, depthScale, filmWidth, filmHeight, filmStamps } from './vendor/fluid-core.js';
import { paintDomain } from './palette.js';

// The two WebGL contexts share one upload. Texel fetches address the packed
// height strip exactly, while shading stays linearly filtered in the square.
const vertexShader = `
  uniform sampler2D surface;
  uniform vec4 bounds;
  uniform float heightScale;
  varying vec2 vUv;
  varying float wall;
  varying float shadow;
  void main(){
    const float size = ${gridSize}.0;
    // One vertex per cell center plus two rings at the cut. The outer
    // ring drops to the glass, closing the sides of both halves.
    vec2 grid = round(uv * (size + 3.0)) - 1.5;
    vec2 edge = clamp(grid, bounds.xy * size, bounds.zw * size);
    vec2 cell = clamp(floor(edge), bounds.xy * size, bounds.zw * size - 1.0);
    int i = int(cell.y * size + cell.x);
    int width = textureSize(surface, 0).x;
    vec3 data = texelFetch(surface, ivec2(i % width, width + i / width), 0).rgb;
    vUv = edge / size;
    #ifdef CONTACT_SHADOW
    shadow = data.b;
    float z = 0.0;
    #else
    wall = any(lessThan(grid, vec2(-1.0))) || any(greaterThan(grid, vec2(size+1.0))) ? 1.0 : 0.0;
    float z = dot(data.rg, vec2(255.0, 1.0)) * heightScale * (1.0 - wall);
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * vec4(edge / size - 0.5, z, 1.0);
  }
`;

const fragmentShader = `
  ${paintDomain}
  uniform sampler2D surface;
  uniform vec4 bounds;
  varying vec2 vUv;
  varying float wall;
  void main(){
    vec2 dims = vec2(textureSize(surface, 0));
    // Clamp after interpolation. MSAA samples can straddle the height strip
    // or the empty side of a cut, especially on steep, subpixel triangles.
    vec2 p = clamp(vUv * dims.x, bounds.xy * dims.x + 0.5, bounds.zw * dims.x - 0.5);
    vec4 paint = texture2D(surface, p / dims);
    if(paint.a == 0.0 || fieldDistance(vUv) > 0.0) discard;
    float shade = wall > 0.0 ? mix(0.68, 0.28, wall) : 1.0;
    gl_FragColor = vec4(paint.rgb * shade / paint.a, paint.a);
    #include <colorspace_fragment>
  }
`;


const mixDuration = 3.36, finishDuration = 3.0;
// The submit reveal folds the pile with real spatula passes; the ordinary
// mix/settle blend never draws strokes of its own.
const passes = [
  [.28,.48,.72,.48],
  [.74,.42,.30,.42],
  [.53,.19,.49,.69],
  [.35,.28,.65,.57]
];
const contactTime = .82;

export function createPaint() {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  const final = new THREE.Color();
  const fluid = new FluidCore(canvas);
  const gl = canvas.getContext('webgl2');
  const surface = new THREE.CanvasTexture(canvas);
  surface.generateMipmaps = false;
  surface.minFilter = THREE.LinearFilter;
  surface.premultiplyAlpha = true;
  // A separate, blade-local film. It never feeds the palette solver or
  // recipe masses: the paint stuck to the knife is visual only.
  const filmBytes = new Uint8Array(4*filmWidth*filmHeight);
  const knifeFilm = new THREE.DataTexture(filmBytes,filmWidth,filmHeight);
  knifeFilm.magFilter = knifeFilm.minFilter = THREE.LinearFilter;
  knifeFilm.needsUpdate = true;
  const pickupBytes = new Uint8Array(filmStamps*filmBytes.length);
  const pickupPath = new Float32Array(8*filmStamps);
  const filmSpacing = 2.2;
  let pickups = 0, pickupTravel = filmSpacing, hasKnifeFilm = false;
  const bounds = new THREE.Vector4(0,0,1,1);
  const boardSize = {value:new THREE.Vector2(100,100)};
  const uniforms = {boardSize, surface:{value:surface}, bounds:{value:bounds}, heightScale:{value:1}};
  const geometry = new THREE.PlaneGeometry(1,1,gridSize+3,gridSize+3);
  // Blend the shadow and relief in the opaque pass so glass tools refract both.
  const blend = {blending:THREE.CustomBlending, blendSrcAlpha:THREE.OneFactor};
  const mesh = new THREE.Mesh(geometry,new THREE.ShaderMaterial({
    uniforms, ...blend, depthWrite:true, fragmentShader, vertexShader
  }));
  const shadow = new THREE.Mesh(geometry,new THREE.ShaderMaterial({
    uniforms:{boardSize, surface:uniforms.surface, bounds:{value:bounds.clone()}},
    defines:{CONTACT_SHADOW:1}, ...blend, depthWrite:false, vertexShader,
    fragmentShader:`
      ${paintDomain}
      varying vec2 vUv;
      varying float shadow;
      void main(){
        float edge = -fieldDistance(vUv);
        float mask = smoothstep(0.0, fwidth(edge), edge);
        gl_FragColor = vec4(0.055, 0.050, 0.048, 0.40 * shadow * mask);
        #include <colorspace_fragment>
      }`
  }));
  shadow.renderOrder = 2;
  mesh.add(shadow);
  mesh.renderOrder = 3;
  mesh.visible = false;

  const slab = new THREE.Mesh(mesh.geometry,mesh.material.clone());
  const pixels = new Uint8Array(4*canvas.width*canvas.height);
  const lifted = new THREE.DataTexture(pixels,canvas.width,canvas.height);
  lifted.magFilter = lifted.minFilter = THREE.LinearFilter;
  slab.material.uniforms.surface.value = lifted;
  slab.material.uniforms.boardSize = boardSize;
  slab.material.uniforms.heightScale = uniforms.heightScale;
  slab.renderOrder = 4;
  slab.visible = false;
  // Undo the mesh stretch before rotating the lifted half in board space.
  const liftFrame = new THREE.Group();
  mesh.add(liftFrame);
  liftFrame.add(slab);

  let dirty = false, remaining = 0, settle = 0, cut = null, span = 0;
  let onFinish = null;

  function add(drop, from=0, to=1) {
    bounds.set(0,0,1,1);
    // Debug deposits also accept arbitrary CSS hexes without a tube ID.
    const id = drop.id ?? PAINTS.find(p=>p.hex===drop.hex.toUpperCase())?.id;
    const pigment = PIGMENTS[id] ?? {k:paintColor(drop.hex).KS, s:new Array(38).fill(1)};
    fluid.deposit(drop,pigment,from,to);
    mesh.visible = dirty = true;
    remaining = 0;
    settle = 0;
  }

  function canStir() {
    // Only the submit reveal locks the spatula. A running mix/settle blend
    // must not swallow the player's strokes.
    if(onFinish) return false;
    return mesh.visible;
  }

  const events = {received:0,applied:0};
  let contactCells, contactVersion;
  function touchesPaint(x,y,blade,dx=0,dy=0) {
    if(!canStir()) return false;
    // While a stroke is dry, share one solver readback across all its samples.
    refresh();
    if(contactVersion!==surface.version) {
      contactCells=fluid.snapshot();
      contactVersion=surface.version;
    }
    const {w,h}=fluid.domain;
    const sx=w/gridSize, sy=h/gridSize, margin=.65;
    const end=fluid.domain.clampBlade(x,y), start=dx||dy ? fluid.domain.clampBlade(x-dx,y-dy) : end;
    const px=end.x*w, py=end.y*h, travelX=(end.x-start.x)*w, travelY=(end.y-start.y)*h;
    const length=Math.hypot(travelX,travelY);
    const sideX=length ? -travelY/length : 0, sideY=length ? travelX/length : 0;
    let left=0,right=0,bottom=0,top=0,lo=0,hi=0;
    for(let k=0;k<blade.length;k+=2) {
      left=Math.min(left,blade[k]); right=Math.max(right,blade[k]);
      bottom=Math.min(bottom,blade[k+1]); top=Math.max(top,blade[k+1]);
      const across=blade[k]*sideX+blade[k+1]*sideY;
      lo=Math.min(lo,across); hi=Math.max(hi,across);
    }
    left-=Math.max(0,travelX); right-=Math.min(0,travelX);
    bottom-=Math.max(0,travelY); top-=Math.min(0,travelY);
    // Same swept hull as the shader: expand edge planes by the travel
    // support and cap the two perpendicular edges it adds.
    for(let j=Math.max(0,Math.floor((py+bottom-margin)/sy));j<=Math.min(gridSize-1,Math.floor((py+top+margin)/sy));j++) {
      for(let i=Math.max(0,Math.floor((px+left-margin)/sx));i<=Math.min(gridSize-1,Math.floor((px+right+margin)/sx));i++) {
        if(contactCells[4*(j*gridSize+i)+3]<=.008) continue;
        const u=(i+.5)*sx-px, v=(j+.5)*sy-py;
        const across=u*sideX+v*sideY;
        if(across<lo-margin || across>hi+margin) continue;
        let inside=true;
        for(let k=0;k<blade.length;k+=2) {
          const l=(k+2)%blade.length, nx=blade[l+1]-blade[k+1], ny=blade[k]-blade[l];
          const swept=Math.max(0,-(travelX*nx+travelY*ny));
          if(nx*(u-blade[k])+ny*(v-blade[k+1])>swept+margin*Math.hypot(nx,ny)) {
            inside=false;
            break;
          }
        }
        if(inside) return true;
      }
    }
    return false;
  }

  function trackPickup(x,y,dx,dy,projection) {
    if(!projection) return;
    pickupTravel+=Math.hypot(dx*fluid.domain.w,dy*fluid.domain.h);
    if(pickupTravel<filmSpacing) return;
    pickupTravel%=filmSpacing;
    // Preserve the first contacts on fast swipes, plus the latest pose.
    const i=Math.min(filmStamps-1,pickups)*8;
    pickupPath[i]=x;
    pickupPath[i+1]=y;
    pickups=Math.min(filmStamps,pickups+1);
    pickupPath.set(projection,i+2);
  }

  function collectPickup() {
    if(!pickups) return;
    // One small readback per active frame, not one per pointer sample.
    fluid.sampleKnife(pickupPath,pickups,final,settle,pickupBytes);
    let touched=false;
    for(let i=0;i<pickups*filmBytes.length;i+=4) {
      const alpha=pickupBytes[i+3]/255*.48;
      if(alpha<.02) continue;
      const j=i%filmBytes.length;
      for(let c=0;c<3;c++) filmBytes[j+c]=Math.round(filmBytes[j+c]*(1-alpha)+pickupBytes[i+c]*alpha);
      filmBytes[j+3]=Math.round(filmBytes[j+3]*(1-alpha)+255*alpha);
      touched=true;
    }
    pickups=0;
    if(touched) {
      hasKnifeFilm=true;
      knifeFilm.needsUpdate=true;
    }
  }

  function stir(x,y,dx,dy,blade,projection) {
    if(!dx && !dy) return false;
    events.received++;
    if(!canStir()) return false;
    bounds.set(0,0,1,1);
    fluid.stir(x,y,dx,dy,undefined,blade);
    trackPickup(x,y,dx,dy,projection);
    events.applied++;
    dirty = true;
    return true;
  }

  function mix(hex) {
    if(hex) final.set(hex);
    remaining = span = mixDuration;
  }

  function homogenize(hex,done) {
    final.set(hex);
    onFinish = done || null;
    remaining = span = finishDuration;
  }

  function reset(state) {
    pickups=0;
    pickupTravel=filmSpacing;
    if(state?.film) filmBytes.set(state.film);
    else filmBytes.fill(0);
    hasKnifeFilm=filmBytes.some(Boolean);
    knifeFilm.needsUpdate=true;
    if(state) {
      fluid.restore(state.fields,state.width!==fluid.domain.w || state.height!==fluid.domain.h);
      bounds.copy(state.bounds);
      final.fromArray(state.color);
      ({remaining,settle,span}=state);
    } else {
      fluid.clearAll();
      bounds.set(0,0,1,1);
      remaining = settle = span = 0;
    }
    mesh.visible = dirty = !!state;
    cut = onFinish = null;
    slab.visible = false;
  }

  function refresh() {
    if(!dirty) return;
    fluid.render(final,settle);
    surface.needsUpdate = true;
    dirty = false;
  }

  function readSurface(rgba) {
    refresh();
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.readPixels(0,0,canvas.width,canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
  }

  function halve() {
    if(!canStir()) return;
    readSurface(pixels);
    const split = fluid.halve();
    if(!split) return;
    // A slice changes the volume, not the displayed blend of the retained paint.
    const {axis,line} = split;
    // Each copy ends exactly at the cut, sampling its last interior texel.
    slab.material.uniforms.bounds.value.copy(bounds).setComponent(axis,line);
    bounds.setComponent(axis+2,line);
    lifted.needsUpdate = true;
    surface.needsUpdate = true;
    slab.visible = true;
    slab.position.set(0,0,0);
    slab.rotation.set(0,0,0);
    cut = {...split,time:0};
    return split;
  }

  function lift(dt) {
    cut.time += dt;
    const {axis,line,time} = cut;
    const sweep = THREE.MathUtils.smoothstep(time,0,.28);
    const t = Math.max(0,(time-.28)/.55);
    const travel = 3*t*t;
    const {w,h}=fluid.domain;
    slab.position.set(w*(axis ? .4*t : travel),h*(axis ? travel : .4*t),24*t);
    slab.rotation.z = .25*t;
    if(t>=1) {
      slab.visible = false;
      cut = null;
      return;
    }
    const tip = axis ? new THREE.Vector3(sweep-.5,line-.5,0) : new THREE.Vector3(line-.5,sweep-.5,0);
    return slab.localToWorld(tip);
  }

  function resize(w,h) {
    if(mesh.scale.x===w && mesh.scale.y===h) return;
    fluid.resize(w,h);
    boardSize.value.set(w,h);
    mesh.scale.set(w,h,1);
    liftFrame.scale.set(1/w,1/h,1);
    slab.scale.copy(mesh.scale);
    uniforms.heightScale.value = w * depthScale;
    dirty = mesh.visible;
  }

  // Drop offsets and automated passes are specified in units of the
  // working tool, independently of the aspect of the slab.
  function offset(dx,dy) {
    const {w,h,toolSize}=fluid.domain;
    return {x:dx*toolSize/w,y:dy*toolSize/h};
  }
  function pass(i) {
    const [x0,y0,x1,y1]=passes[i];
    const a=offset(x0-.5,y0-.5), b=offset(x1-.5,y1-.5);
    return [.5+a.x,.5+a.y,.5+b.x,.5+b.y];
  }

  // Clip each frame to the contact part of each pass. A long frame
  // crossing a lift must never drag a diagonal between the endpoints.
  function fold(start,end,duration,blade,projection) {
    passes.forEach((_,i)=>{
      const [x0,y0,x1,y1]=pass(i);
      const a=THREE.MathUtils.smoothstep(start*passes.length-i,0,contactTime);
      const b=THREE.MathUtils.smoothstep(end*passes.length-i,0,contactTime);
      if(b<=a) return;
      const dx=x1-x0, dy=y1-y0;
      fluid.stir(x0+b*dx,y0+b*dy,(b-a)*dx,(b-a)*dy,(end-start)*duration,blade);
      trackPickup(x0+b*dx,y0+b*dy,(b-a)*dx,(b-a)*dy,projection);
    });
  }

  function bladeTip(t) {
    const i=Math.min(passes.length-1,Math.floor(t*passes.length));
    const phase=t*passes.length-i;
    const [x0,y0,x1,y1]=pass(i);
    const [nextX,nextY]=passes[i+1] ? pass(i+1) : [x1,y1];
    const a=THREE.MathUtils.smoothstep(phase,0,contactTime);
    const b=THREE.MathUtils.smoothstep(phase,contactTime,1);
    const lift=i===passes.length-1 ? b : Math.sin(Math.PI*b);
    return mesh.localToWorld(new THREE.Vector3(
      x0+(x1-x0)*a+(nextX-x1)*b-.5,
      y0+(y1-y0)*a+(nextY-y1)*b-.5,
      2+8*lift
    ));
  }

  function update(dt,blade,projection) {
    if(!mesh.visible) return;
    let tip;
    if(remaining>0) {
      const duration=span || mixDuration;
      const start=1-remaining/duration;
      remaining=Math.max(0,remaining-dt);
      const t=1-remaining/duration;
      bounds.set(0,0,1,1);
      dirty = true;
      // Only the submit reveal folds with the knife; a running mix/settle
      // blend is the pigment only and leaves the spatula where the player
      // left it.
      if(onFinish) {
        fold(start,t,duration,blade,projection);
        if(remaining>0) tip=bladeTip(t);
      }
      settle=Math.max(settle,THREE.MathUtils.smoothstep(t,0,1));
    }
    refresh();
    collectPickup();
    if(onFinish && !remaining) {
      const done=onFinish;
      onFinish=null;
      done();
    }
    return cut ? lift(dt) : tip;
  }

  function samplePaintPixels(points) {
    points ??= [[0,-.22],[.22,0],[0,.22],[-.22,0]].map(([dx,dy])=>{
      const {x,y}=offset(dx,dy);
      return [.5+x,.5+y];
    });
    const rgba=new Uint8Array(pixels.length);
    readSurface(rgba);
    return points.map(([u,v])=>{
      if(u<0 || u>=1 || v<0 || v>=1) return [0,0,0];
      const i=4*(Math.floor(v*canvas.width)*canvas.width+Math.floor(u*canvas.width));
      return Array.from(rgba.subarray(i,i+3));
    });
  }

  function relief() {
    refresh();
    const w = canvas.width;
    const strip = new Uint8Array(4*w*(canvas.height-w));
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.readPixels(0,w,w,canvas.height-w,gl.RGBA,gl.UNSIGNED_BYTE,strip);
    return Float32Array.from({length:gridSize*gridSize},(_,i)=>
      (strip[4*i]+strip[4*i+1]/255)*uniforms.heightScale.value);
  }

  return {mesh,knifeFilm,add,canStir,touchesPaint,stir,events,mix,homogenize,reset,resize,update,samplePaintPixels,halve,
    get hasKnifeFilm(){return hasKnifeFilm;},
    get revealing(){return onFinish!==null;},
    offset,
    inside:(x,y)=>fluid.domain.inside(x,y),
    clampBlade:(x,y)=>fluid.domain.clampBlade(x,y),
    clampPoint:(x,y)=>fluid.domain.clampPoint(x,y),
    relief, material:()=>mesh.visible ? fluid.snapshot() : null,
    snapshot:()=>{
      if(!mesh.visible) return null;
      collectPickup();
      return {fields:fluid.save(),bounds:bounds.clone(),width:fluid.domain.w,height:fluid.domain.h,
        color:final.toArray(),remaining,settle,span,film:filmBytes.slice()};
    },
    get surfaceVersion(){ return mesh.visible ? surface.version : -1; },
    get settling(){ return remaining>0; },
    get settled(){ return settle>=1; }};
}
