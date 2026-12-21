import * as THREE from './vendor/three/three.module.js';
import { aeroSky, airbrush, environment, sceneBackdrop, texture } from './scenery.js';
import { createPaint } from './paint.js';
import { glass, paletteGlass } from './glass.js';
import { createTilt, knifeAim } from './tilt.js';

function rounded(w,h,r) {
  const x = w/2, y = h/2;
  const path = new THREE.Shape();
  path.moveTo(x-r,y);
  path.lineTo(-x+r,y);
  path.quadraticCurveTo(-x,y,-x,y-r);
  path.lineTo(-x,-y+r);
  path.quadraticCurveTo(-x,-y,-x+r,-y);
  path.lineTo(x-r,-y);
  path.quadraticCurveTo(x,-y,x,-y+r);
  path.lineTo(x,y-r);
  path.quadraticCurveTo(x,y,x-r,y);
  return path;
}

function extrude(path,material,depth,bevel) {
  return new THREE.Mesh(new THREE.ExtrudeGeometry(path,{
    depth, bevelSize:bevel, bevelThickness:bevel, bevelSegments:12, curveSegments:20
  }),material);
}

function overlay(parent,w,h,z,order,draw) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w*9);
  c.height = Math.ceil(h*9);
  const ctx = c.getContext('2d');
  ctx.scale(9,9);
  ctx.translate(w/2,h/2);
  draw(ctx);
  const layer = new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({
    map:texture(ctx),transparent:true,depthWrite:false
  }));
  layer.renderOrder=order;
  layer.position.z=z;
  parent.add(layer);
  return layer;
}

function palette(w,h,environment) {
  const board=new THREE.Group();
  const {outline,bevel,material,shadow}=paletteGlass(w,h,environment);
  // Keep the top at z=3 so the paint sits just above the lens.
  board.add(extrude(outline,material,.8,bevel),shadow);
  return {board,material,press:shadow.material.uniforms.press};
}

function spatula() {
  const tool = new THREE.Group();
  const blade = new THREE.Shape();
  blade.moveTo(1,-2);
  blade.quadraticCurveTo(-.5,0,1,2);
  blade.lineTo(14,4);
  blade.quadraticCurveTo(18,4,20,0);
  blade.quadraticCurveTo(18,-4,14,-4);
  blade.closePath();
  tool.add(extrude(blade,glass(0x74c4de,2.6,.06,14,.35),.65,.78));
  const handle=extrude(rounded(23,3.8,1.9),glass(0x5c999b,4,.32,9,.25),1.5,1.18);
  handle.position.set(34,0,.5);
  tool.add(handle);
  const metal = new THREE.MeshStandardMaterial({color:0xe6eeef,metalness:.64,roughness:.36});
  for(const [x,w,h] of [[21,6,1.5],[24,2,5.2],[26,.5,5.2],[44,.66,5.1]]){
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(h/2,h/2,w,24),metal);
    ring.rotation.z=Math.PI/2;
    ring.position.set(x,0,1);
    tool.add(ring);
  }
  const highlights=overlay(tool,98,14,4,5,c=>{
    c.strokeStyle='#ffffff94';
    const bevel=c.createLinearGradient(0,-4,0,4);
    for(const [p,color] of [[0,'#ffffff98'],[1,'#ffffff00']]) bevel.addColorStop(p,color);
    c.fillStyle=bevel;
    c.lineWidth=.33;
    c.stroke(new Path2D('M1 -2L14 -4Q17 -4 19.5 0Q17 4 14 4L1 2Q-.5 0 1 -2Z'));
    c.fill(new Path2D('M1 -1.9L15 -3.9L17 -3L1 1ZM27 -1.85L43 -1.85L43 -1.3L27 -.8Z'));
    c.shadowColor='#183e4f66';
    c.shadowOffsetY=12;
    c.shadowBlur=10;
    c.strokeStyle='#2148517a';
    c.stroke(new Path2D('M1 2.65L14 4.65Q18 4.5 20 0M25 2.9H44'));
  });
  // Integrate just the reflections over a fast sweep for one frame.
  // The solid blade always stays at the latest contact.
  const blur=new THREE.InstancedMesh(highlights.geometry,highlights.material.clone(),96);
  blur.material.opacity=.15;
  blur.frustumCulled=false;
  blur.count=0;
  const pose=new THREE.Matrix4();
  highlights.updateMatrix();
  function trace() {
    if(blur.count>=blur.instanceMatrix.count) return;
    tool.updateMatrix();
    blur.setMatrixAt(blur.count++,pose.multiplyMatrices(tool.matrix,highlights.matrix));
  }
  return {tool,blur,trace};
}

// The pigment core is opaque so it appears in the glass transmission pass.
function pigmentTube() {
  const tube=new THREE.Group();
  const pigment=new THREE.MeshStandardMaterial({roughness:.35});
  function lathe(profile,material) {
    const points=profile.map(([r,y])=>new THREE.Vector2(r,y));
    tube.add(new THREE.Mesh(new THREE.LatheGeometry(points,40),material));
  }
  lathe([[0,0],[1.6,0],[1.8,.35],[1.8,4],[2.2,4.5],[5.8,6.5],[6.3,7.4],
    [6.4,8],[6.4,23],[6,24],[4.8,25],[0,25]],glass(0x74c4de,3,.055,30,.35));
  lathe([[0,0],[1,0],[1,5],[4.9,7.5],[5.1,8],[5.1,20],[4.6,20.7],[0,21]],pigment);
  const collar=new THREE.MeshStandardMaterial({color:0xcfe0d2,metalness:.78,roughness:.18});
  lathe([[1.8,2],[2.3,2.3],[2.3,4.2],[1.8,4.4]],collar);
  lathe([[5.9,22],[6.6,22.3],[6.6,23],[6,23.3]],collar);
  const seal=extrude(rounded(14,2.4,1),glass(0x54b3c1,2,.48,8,.2),1.5,.55);
  seal.position.set(0,25,-.75);
  tube.add(seal);
  overlay(tube,16,56,7,5,c=>{
    c.fillStyle='#ffffffb8';
    c.fill(new Path2D('M-5 -8Q-4 -6 -2 -6L-3.5 -8L-3.8 -21H-5Z M4 -8L5 -21H5.5Z'));
    c.fillStyle='#ffffffa6';
    for(let x=-6;x<=6;x++) c.fillRect(x,-26,.34,1.8);
  });
  tube.visible=false;
  return {tube,pigment};
}

export function createScene(canvas,area,onStir,onRelease) {
  const card=document.getElementById('targetCard');
  const renderer = new THREE.WebGLRenderer({canvas,antialias:true,alpha:true,premultipliedAlpha:true});
  const mobile=matchMedia('(pointer: coarse), (max-width: 820px)').matches;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  renderer.setPixelRatio(Math.min(devicePixelRatio,2));
  renderer.transmissionResolutionScale=mobile ? .5 : 1;

  const scene=new THREE.Scene(), live=new THREE.Scene();
  const source=environment(), pmrem=new THREE.PMREMGenerator(renderer);
  scene.environment=live.environment=pmrem.fromEquirectangular(source).texture;
  scene.environmentIntensity=live.environmentIntensity=1.45;
  source.dispose();
  pmrem.dispose();
  const camera=new THREE.OrthographicCamera(-1,1,1,-1,1,2200);
  camera.position.z=1000;
  const sun=new THREE.DirectionalLight(0xffffff,2);
  sun.position.set(-4,7,5);
  // The sky carries the chip's color to the slab's transmission pass.
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(),aeroSky());
  sky.position.z=-300;
  const cardLight=sky.material.uniforms;
  let cardHex;
  const paint=createPaint(), {tool,blur,trace}=spatula();
  const {tube,pigment}=pigmentTube();
  scene.add(sky,sun,tool);
  live.add(sun.clone(),tube,blur);

  // Bake the slab behind the live tools. They can then refract the slab
  // through the shared transmission buffer, even though it's glass too.
  const still = new THREE.WebGLRenderTarget(1,1,{samples:4,colorSpace:THREE.SRGBColorSpace});
  sky.onBeforeRender=renderer=>{
    // The backdrop is also rendered into Three's separate glass buffer.
    // Make that input opaque; only the final still needs a DOM cutout.
    cardLight.throughGlass.value=renderer.getRenderTarget()!==still;
    sky.material.uniformsNeedUpdate=true;
  };
  live.add(sceneBackdrop(still.texture));
  const coating=new THREE.Group();
  coating.add(paint.mesh);
  live.add(coating);
  let parked=true, dirty=true, squeeze;

  // The palette slab is the only physical glass; the UI sits on the page.
  // Keep both groups so the tilt debug API keeps its shape. Neither
  // inherits board tilt.
  const ui=new THREE.Group(), floating=new THREE.Group();
  scene.add(ui);
  live.add(floating);
  function disposeGroup(group) {
    group.removeFromParent();
    group.traverse(o=>{
      o.geometry?.dispose();
      o.material?.dispose();
    });
  }
  function disableDispersion(group) {
    group.traverse(({material})=>{
      if(material?.transmission) material.dispersion=0;
    });
  }

  paint.tintCard=hex=>{
    if(hex===cardHex) return;
    cardHex=hex;
    cardLight.cardColor.value.set(hex);
    dirty=true;
  };

  paint.dispense=(drop,button)=>{
    if(reduced.matches) return paint.add(drop);
    pigment.color.set(drop.hex);
    const splat=button.querySelector('.splat');
    const rect=splat.getBoundingClientRect();
    const bead=document.createElement('div');
    bead.className='bead';
    bead.style.setProperty('--color',drop.hex);
    const daubWidth=Math.min(rect.width,rect.height*splat.width/splat.height);
    bead.style.width=bead.style.height=daubWidth*.15+'px';
    document.body.append(bead);
    squeeze={drop,elapsed:0,travel:0,bead,x:rect.left+rect.width/2,y:rect.top+rect.height/2};
    bead.style.transform=`translate(${squeeze.x}px,${squeeze.y}px) translate(-50%,-50%)`;
  };
  paint.finishSqueeze=(apply=true)=>{
    if(!squeeze) return;
    if(apply && squeeze.travel<1) paint.add(squeeze.drop,squeeze.travel,1);
    squeeze.bead.remove();
    squeeze=null;
    tube.visible=false;
  };
  function updateTube(dt) {
    if(!squeeze) return;
    const {drop,travel}=squeeze;
    // The bead meets the nozzle as it touches down, before extrusion.
    squeeze.elapsed+=dt;
    const flight=.36;
    const elapsed=squeeze.elapsed-flight+.10;
    if(elapsed>=.64 || reduced.matches) return paint.finishSqueeze();
    const t=THREE.MathUtils.clamp((elapsed-.10)/.40,0,1);
    if(t>travel) paint.add(drop,travel,t);
    squeeze.travel=t;

    // Trace the same bent axis as the deposit shader, from the rounded
    // head to the torn end. Keep the tip on the tilted board during contact.
    const along=.62*t-.30;
    const bend=drop.curl*Math.sin(2*Math.PI*THREE.MathUtils.clamp((along+.16)/.43,0,1));
    const c=Math.cos(drop.angle), s=Math.sin(drop.angle);
    const offset=paint.offset(c*along-s*bend,s*along+c*bend);
    const pos=new THREE.Vector3(drop.x-.5+offset.x,drop.y-.5+offset.y,0);
    const lift=1-THREE.MathUtils.smoothstep(elapsed,0,.10)+THREE.MathUtils.smoothstep(elapsed,.5,.64);
    tube.position.copy(paint.mesh.localToWorld(pos));
    const {bead,x,y}=squeeze;
    if(elapsed<.10) {
      const t=squeeze.elapsed/flight;
      const f=THREE.MathUtils.smoothstep(t,.3,1);
      const pull=Math.sin(Math.PI*Math.min(t*1.7,1));
      const left=x+(width/2+tube.position.x-x)*f;
      const top=y+(height/2-tube.position.y-y)*f-14*pull-38*Math.sin(Math.PI*f);
      bead.style.transform=`translate(${left}px,${top}px) translate(-50%,-50%) scale(${1-.4*pull},${1+.8*pull})`;
    } else if(bead.isConnected) bead.remove();
    tube.position.y+=lift*unit*9;
    tube.position.z=unit*35;
    tube.rotation.z=-.48-.14*lift;
    const scale=unit*(1-lift);
    tube.scale.set(scale*(1-.16*Math.sin(Math.PI*t)),scale,scale);
    tube.visible=elapsed>0;
  }

  let board, slabMaterial, press, unit, width, height, size, drag;
  const tilt=createTilt(reduced);
  // Keep both positive-axis cut faces visible at the resting angle.
  const base=new THREE.Euler(.23,-.20,.083);
  coating.rotation.copy(base);
  function applyTilt(offset,force=false) {
    const x=base.x+offset.x, y=base.y+offset.y;
    const rotation=coating.rotation;
    if(x===rotation.x && y===rotation.y) return false;
    // Keep the transmission cache for sub-pixel sensor noise.
    const change=Math.max(Math.abs(x-rotation.x),Math.abs(y-rotation.y));
    if(!force && change<.00025 && !reduced.matches) return false;
    rotation.set(x,y,base.z);
    board?.rotation.copy(rotation);
    dirty=true;
    return true;
  }
  paint.tilt=(tx,ty)=>{
    if(tx!==undefined) applyTilt(tilt.snap(tx,ty),true);
    const {x,y,z}=board?.rotation ?? coating.rotation;
    const uiRotation=ui.getWorldQuaternion(new THREE.Quaternion()).toArray();
    const floatingRotation=floating.getWorldQuaternion(new THREE.Quaternion()).toArray();
    return {x,y,z,uiRotation,floatingRotation};
  };
  paint.glass=()=>{
    if(!slabMaterial) return null;
    const {roughness,clearcoatRoughness,dispersion,envMap,envMapIntensity}=slabMaterial;
    return {roughness,clearcoatRoughness,dispersion,envMapIntensity:envMap===live.environment ? envMapIntensity : 0};
  };
  function dimensions(rect) {
    const ratio=THREE.MathUtils.clamp(rect.width/rect.height,.86,1.55);
    return {w:100,h:100/ratio};
  }
  // A synchronous squeeze can precede the first ResizeObserver callback.
  const initial=dimensions(area.getBoundingClientRect());
  paint.resize(initial.w,initial.h);
  function fit() {
    width=innerWidth;
    height=innerHeight;
    renderer.setSize(width,height,false);
    still.setSize(canvas.width,canvas.height);
    Object.assign(camera,{left:-width/2,right:width/2,top:height/2,bottom:-height/2});
    camera.updateProjectionMatrix();
    const rect=area.getBoundingClientRect();
    if(sky.scale.x!==width || sky.scale.y!==height) {
      const wash=sky.material.uniforms.wash;
      wash.value?.dispose();
      wash.value=airbrush(width,height,document.querySelector('.tools').getBoundingClientRect(),rect);
    }
    sky.scale.set(width,height,1);
    cardLight.screenSize.value.set(width,height);
    if(board) disposeGroup(board);
    const {w,h}=dimensions(rect);
    unit=Math.min(rect.width/(w+12),rect.height/(h+14));
    size=Math.min(w,h);
    paint.resize(w,h);
    ({board,material:slabMaterial,press}=palette(w,h,live.environment));
    // Transmission distance is measured in world units after mesh scaling.
    for(const object of [board,tool,tube]) object.traverse(({material})=>{
      if(!material?.transmission) return;
      material.userData.distance ??= material.attenuationDistance;
      material.attenuationDistance=material.userData.distance*unit;
      if(lowQuality) material.dispersion=0;
    });
    board.scale.setScalar(unit);
    board.position.set(rect.left+rect.width/2-width/2,height/2-rect.top-rect.height/2,0);
    if(card) {
      // Anchor to the resting slab, so a knife press moves the glass, not the chip.
      const lip=new THREE.Vector3(0,h/2,2).applyEuler(base).multiplyScalar(unit).add(board.position);
      const header=area.parentElement.querySelector('header').getBoundingClientRect();
      const style=getComputedStyle(card);
      const tuck=parseFloat(style.getPropertyValue('--target-tuck'));
      const left=rect.left+(rect.width-card.offsetWidth)/2;
      const top=Math.max(header.bottom+4,height/2-lip.y-card.offsetHeight+tuck);
      card.style.setProperty('--card-left',left+'px');
      card.style.setProperty('--card-top',top+'px');
      const chip=card.getBoundingClientRect();
      const shadow=16;
      cardLight.cardWindow.value.set(
        (chip.left-shadow)/width,1-(chip.bottom+shadow)/height,
        (chip.right+shadow)/width,1-(chip.top-shadow)/height);
      cardLight.cardBox.value.set((chip.left+chip.right)/2,height-(chip.top+chip.bottom)/2,
        chip.width/2,chip.height/2);
      cardLight.cardRadius.value=parseFloat(style.borderTopLeftRadius);
    }
    board.rotation.copy(coating.rotation);
    coating.position.copy(board.position);
    coating.scale.copy(board.scale);
    dirty=true;
    paint.mesh.position.set(0,0,3.3);
    scene.add(board);
    tool.scale.setScalar(unit*.97);
    rest();
  }
  function rest() {
    parked=true;
    tool.position.copy(board.position).add(new THREE.Vector3(23*unit,-size*.35*unit,unit*35));
    tool.rotation.z=.96;
    canvas.style.cursor='';
  }
  // Intersect the orthographic pointer ray with the tilted paint plane.
  // This also puts the tube, blade tip and the solver in the same UVs.
  const plane=new THREE.Plane(new THREE.Vector3(0,0,1),0);
  function point(e) {
    if(!board) return null;
    const p = new THREE.Vector3(e.clientX-width/2,height/2-e.clientY,camera.position.z);
    paint.mesh.updateWorldMatrix(true,false);
    const ray=new THREE.Ray(p,new THREE.Vector3(0,0,-1));
    ray.applyMatrix4(paint.mesh.matrixWorld.clone().invert());
    const local=ray.intersectPlane(plane,new THREE.Vector3());
    // A captured swipe can cross the edge in one sample. Finish its
    // swath at the paint boundary instead of dropping the entire segment.
    if(!local || (!drag && (Math.abs(local.x)>.5 || Math.abs(local.y)>.5))) {
      rest();
      return null;
    }
    parked=false;
    canvas.style.cursor='none';
    if(drag) return paint.clampBlade(.5+local.x,.5+local.y);
    const uv={x:.5+local.x,y:.5+local.y};
    placeBlade(uv.x,uv.y);
    return uv;
  }
  function placeBlade(x,y,angle=.74) {
    tool.position.set(x-.5,y-.5,0).applyMatrix4(paint.mesh.matrixWorld);
    // Orthographic projection keeps the tip at the contact point while
    // the handle clears tall banks on the raised side of the glass.
    tool.position.z=35*unit;
    tool.rotation.z=angle;
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary) return;
    const p=point(e);
    const mode=p && paint.begin(p.x,p.y);
    if(!mode) return;
    drag={...paint.clampBlade(p.x,p.y),mode};
    placeBlade(drag.x,drag.y);
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(!e.isPrimary) return;
    if(!drag) {
      point(e);
      return;
    }
    if(!canvas.hasPointerCapture(e.pointerId)) return;
    const samples=e.getCoalescedEvents?.();
    const scale=paint.mesh.scale;
    let distance=0;
    for(const sample of samples?.length ? samples : [e]) {
      const p=point(sample);
      if(!p) break;
      const {x,y,mode}=drag;
      const dx=p.x-x, dy=p.y-y;
      // At most about one solver cell per contact. Consume every bend
      // now, without replaying input or easing behind the pointer.
      const steps=Math.ceil(Math.hypot(dx*scale.x,dy*scale.y)/size/.013);
      const m=paint.mesh.matrixWorld.elements;
      const angle=mode==='scrape' ? Math.atan2(m[1]*dx+m[5]*dy,m[0]*dx+m[4]*dy)+Math.PI : .74;
      for(let i=1;i<=steps;i++) {
        const u=x+dx*i/steps, v=y+dy*i/steps;
        paint.stroke(mode,u,v,u-drag.x,v-drag.y);
        placeBlade(u,v,angle);
        if(!reduced.matches) trace();
        drag.x=u;
        drag.y=v;
      }
      if(mode==='stir') distance+=Math.hypot(dx*scale.x,dy*scale.y);
    }
    if(distance) onStir(distance/size);
  };
  canvas.onpointerleave=canvas.onlostpointercapture=canvas.onpointercancel=()=>{
    const held=drag;
    drag=null;
    rest();
    if(held) onRelease?.();
  };
  // Only time continuous live transmission, never startup or cached frames.
  let lowQuality=false;
  const samples=[];
  function adapt(elapsed) {
    if(!mobile || lowQuality) return;
    samples.push(elapsed);
    if(samples.length<30) return;
    const median=samples.sort((a,b)=>a-b)[15];
    samples.length=0;
    if(median<=22) return;
    if(renderer.getPixelRatio()>1.5) {
      renderer.setPixelRatio(1.5);
      still.setSize(canvas.width,canvas.height);
    } else {
      lowQuality=true;
      renderer.transmissionResolutionScale=.4;
      for(const object of [board,tool,tube,ui,floating]) disableDispersion(object);
    }
    dirty=true;
  }
  const resize = new ResizeObserver(fit);
  resize.observe(area);
  resize.observe(canvas);
  if(card) resize.observe(card);
  const lastPosition=new THREE.Vector3();
  let scripted=false, released=true, last=performance.now(), lastSurface, lastAngle, wasAnimating=false;
  function frame(now){
    const elapsed=now-last;
    const dt=Math.max(0,elapsed/1000);
    last=now;
    if(!board) return requestAnimationFrame(frame);
    // Pressing the knife in a corner leans the glass down toward it;
    // lifting the knife lets the palette settle back level.
    if(drag) {
      tilt.aim(...knifeAim(drag.x,drag.y));
      released=false;
    } else if(!released) {
      tilt.aim(0,0);
      released=true;
    }
    const tilting=applyTilt(tilt.update(dt));
    updateTube(Math.min(.05,dt));
    const tip=paint.update(Math.min(.05,dt));
    if(tip && parked) {
      tool.position.copy(tip);
      tool.position.z+=unit;
      tool.rotation.z=.74;
    }
    if(!tip && scripted && parked) rest();
    scripted=!!tip;
    // Edge paint can overlap the parked handle. Keep the knife above
    // the live surface even at rest while there is paint on the board.
    const parent=!parked || scripted || paint.mesh.visible ? live : scene;
    if(tool.parent!==parent) {
      parent.add(tool);
      dirty=true;
    }
    // Only invalidate the cached glass on a change of contact.
    const contact=drag ? 1 : 0;
    if(press.value!==contact) {
      press.value=contact;
      dirty=true;
    }
    // A hovering or held knife can stay in the live scene without moving.
    // Compare the actual pose, not pointer ownership, before paying for glass.
    const moved=!tool.position.equals(lastPosition) || tool.rotation.z!==lastAngle;
    const moving=scripted || (!parked && moved);
    if(tilting || (moving && !dirty)) adapt(elapsed);
    else samples.length=0;
    // The flying bead is DOM-only. Draw the tube, cut and swipe reflections
    // through their last visible frame, then once more to clear them.
    blur.visible=!!drag && blur.count>=4;
    const animating=scripted || tube.visible || blur.visible;
    const redraw=dirty || moved || animating || wasAnimating || paint.surfaceVersion!==lastSurface;
    wasAnimating=animating;
    lastPosition.copy(tool.position);
    lastAngle=tool.rotation.z;
    lastSurface=paint.surfaceVersion;
    if(dirty) {
      renderer.setRenderTarget(still);
      renderer.render(scene,camera);
      renderer.setRenderTarget(null);
      dirty=false;
    }
    if(blur.visible) blur.instanceMatrix.needsUpdate=true;
    if(redraw) renderer.render(live,camera);
    blur.count=0;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  return paint;
}
