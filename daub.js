// A squeeze path carries [x, y, width, height]. The body pools where the
// nozzle pauses, then curls or narrows as it lifts off. No radial spikes.
const gestures = [
  [[-.53,.12,.18,.12],[-.24,-.06,.44,.44],[.21,.06,.35,.39],[.54,.21,.24,.24],[.80,.02,.033,.014]],
  [[-.41,.22,.18,.11],[-.28,-.09,.42,.43],[.09,-.23,.35,.47],[.48,-.08,.23,.29],[.59,.25,.033,.015]],
  [[-.61,-.10,.16,.09],[-.35,.10,.35,.30],[.02,.21,.42,.47],[.41,.10,.29,.29],[.78,-.23,.030,.015]],
  [[-.49,.13,.26,.19],[-.20,.12,.43,.42],[.13,-.12,.35,.42],[.44,-.24,.25,.22],[.77,-.12,.043,.018]],
  [[-.36,.20,.24,.22],[-.27,-.19,.37,.40],[.07,-.23,.35,.48],[.37,.01,.31,.43],[.65,.26,.043,.012]],
  [[-.59,.03,.18,.09],[-.24,-.13,.33,.35],[.12,.07,.39,.46],[.50,.23,.24,.21],[.79,.15,.023,.011]],
];
const angles = [-.23,.25,.44,-.48,-.18,-.37,.34,-.56,-.06,.29,.52,-.37,-.29,.37];
const scoopSites = [.44,.29,.60,.36,.71,.50,.24,.56];
const width = 192, height = 128, scale = height/2;
const clamp = (n,lo,hi) => Math.min(hi,Math.max(lo,n));

function sample(points,t) {
  const section=Math.min(points.length-2,Math.floor(t));
  const s=t-section, a=points[Math.max(0,section-1)], b=points[section];
  const c=points[section+1], d=points[Math.min(points.length-1,section+2)];
  return b.map((v,i)=>v+.5*s*(c[i]-a[i]+s*(2*a[i]-5*v+4*c[i]-d[i]+s*(3*v-a[i]-3*c[i]+d[i]))));
}

// The gallery mounts the same dock twice. Share the fixed bake, never the
// canvas or its scoop count. Drawing is synchronous, so one scratch set serves
// every pigment; no draw relies on the previous scratch contents.
const bakes=[];
const surface=new Float32Array(width*height), dirty=new Uint8Array(width*height);
const leftBehind=new Float32Array(width*height), lip=new Float32Array(width*height);

function shape(index) {
  const relief=new Float32Array(width*height), coverage=new Float32Array(width*height);
  const points=gestures[index%gestures.length];
  const cos=Math.cos(angles[index]), sin=Math.sin(angles[index]);
  const flip=index>=gestures.length ? -1 : 1;

  // max commutes with the positive power: accumulate h^(1/.62) * (1-d²/r²)
  // in doubles, then apply .62 once per pixel instead of once per overlapping dome.
  const peaks=new Float64Array(width*height);
  function dome(x,y,r,h,flat=1) {
    const cx=(x*cos-y*sin)*scale+width/2, cy=flip*(x*sin+y*cos)*scale+height/2;
    const radius=r*scale, extent=radius+1;
    const peak=Math.max(0,h)**(1/.62), slope=peak/(radius*radius);
    for(let j=Math.max(1,Math.floor(cy-extent));j<=Math.min(height-2,Math.ceil(cy+extent));j++) {
      for(let i=Math.max(1,Math.floor(cx-extent));i<=Math.min(width-2,Math.ceil(cx+extent));i++) {
        const dx=i+.5-cx, dy=j+.5-cy;
        const u=dx*cos+dy*sin*flip, v=(-dx*sin+dy*cos*flip)/flat;
        const d2=u*u+v*v;
        if(d2>=extent*extent) continue;
        const p=j*width+i;
        if(coverage[p]<1) coverage[p]=Math.max(coverage[p],clamp((extent-Math.sqrt(d2))*.7,0,1));
        peaks[p]=Math.max(peaks[p],peak-slope*d2);
      }
    }
  }

  for(let n=0;n<=92;n++) {
    const t=n/92;
    const [x,y,r,h]=sample(points,t*(points.length-1));
    const fold=Math.sin(Math.PI*t)**1.4;
    const pressed = index%3===2;
    // A wide contact skirt supports the fold and sometimes trails away as a wipe.
    dome(x-.02,y+.035,r*(pressed ? 1.12 : 1.03),h*(pressed ? .37 : .52),.89);
    const roll=(.031*Math.sin(11*t+index)+.012*Math.sin(27*t+index))*fold;
    dome(x,y-.035*fold,r*.85,h+roll,pressed ? .70 : .82);
    if(index%3!==1) dome(x+.035,y+.16*fold,r*.68,h*.68,.75);
  }
  const [tipX,tipY]=points.at(-1);
  // Any throw-off stays by the lifted tip, rather than orbiting the whole dab.
  if(index%5!==2) dome(tipX+.19,tipY-.02+(index%4)*.036,.041+(index%3)*.009,.027,.82);
  dome(tipX+.30,tipY-.16+(index%3)*.022,.029+(index%4)*.004,.016,.72);
  if(index%3===0) dome(tipX+.13,tipY+.21,.035,.024,.89);

  for(let p=0;p<peaks.length;p++) if(peaks[p]) relief[p]=peaks[p]**.62;
  let left=width, top=height, right=0, bottom=0;
  for(let p=0;p<coverage.length;p++) if(coverage[p]) {
    const i=p%width, j=Math.floor(p/width);
    left=Math.min(left,i); top=Math.min(top,j);
    right=Math.max(right,i); bottom=Math.max(bottom,j);
  }
  const pockets=scoopSites.map((t,k)=>{
    const [x,y]=sample(points,t*(points.length-1));
    const bend=Math.sin((k+1)*2.4+index*.83);
    const turn=angles[index]+flip*(.9+bend*.65);
    return {x:(x*cos-y*sin)*scale+width/2,y:flip*(x*sin+y*cos)*scale+height/2+3*bend,
      dx:Math.cos(turn),dy:Math.sin(turn),bend};
  });
  return {relief,coverage,pockets,left,top,right,bottom};
}

function bake(hex,index) {
  const rgb=hex.match(/[\da-f]{2}/gi).map(c=>parseInt(c,16));
  const {relief,coverage,pockets,left,top,right,bottom}=shape(index);
  // Keep this footprint fixed as the wet surface changes under it.
  const pad=2;
  const fresh=new ImageData(right-left+1+2*pad,bottom-top+1+2*pad);

  function sculpt(count) {
    lip.fill(0);
    dirty.fill(0);
    // Different passes cut across the crest. Revisiting a pocket deepens
    // it toward a thin film rather than deleting the selectable daub.
    pockets.forEach(({x,y,dx,dy,bend},k)=>{
      const visits=Math.floor(count/pockets.length)+clamp(count%pockets.length-k,0,1);
      if(!visits) return;
      const pressure=1-.33**visits;
      for(let j=Math.max(top,Math.floor(y-23));j<=Math.min(bottom,Math.ceil(y+23));j++) {
        for(let i=Math.max(left,Math.floor(x-23));i<=Math.min(right,Math.ceil(x+23));i++) {
          const p=j*width+i;
          if(relief[p]<.045) continue;
          const u=((i-x)*dx+(j-y)*dy)/(13+3*bend);
          const v=(-(i-x)*dy+(j-y)*dx)/9+bend*.27*u*u;
          const q=u*u+v*v;
          if(q>=1.64) continue;
          if(q<1) leftBehind[p]*=1-.96*pressure*clamp((1-q)*1.3,0,1)**.78;
          // The lifted edge collects a low crescent of displaced paint.
          if(u>.05 && q>.64) {
            const rim=pressure*.045*(1-Math.abs(q-1.14)/.5)*clamp(u*2,0,1);
            lip[p]=Math.max(lip[p],rim);
          }
          surface[p]=relief[p]*Math.max(.035,leftBehind[p])+lip[p]*leftBehind[p];
          // Relight only the scoop, its four normal samples, and the three
          // shadow receivers downstream of each changed height.
          dirty[p]=dirty[p-1]=dirty[p+1]=dirty[p-width]=dirty[p+width]=1;
          for(let k=1;k<=3;k++) dirty[p+k*(3*width+2)]=1;
        }
      }
    });
  }

  function draw(count,image) {
    const data=image.data;
    surface.set(relief);
    leftBehind.fill(1);
    if(count) {
      data.set(fresh.data);
      sculpt(count);
    }
    for(let j=top;j<=bottom;j++) for(let i=left;i<=right;i++) {
      const p=j*width+i;
      if(!coverage[p] || (count && !dirty[p])) continue;
      const z=surface[p];
      const dx=(surface[p-1]-surface[p+1])*scale/2;
      const dy=(surface[p-width]-surface[p+width])*scale/2;
      const norm=Math.sqrt(dx*dx+dy*dy+1);
      let occlusion=0;
      for(let k=1;k<=3;k++) {
        const neighbor=surface[(j-3*k)*width+i-2*k]||0;
        occlusion=Math.max(occlusion,neighbor-z-.046*k);
      }
      const shade=clamp(1-1.7*occlusion,.55,1);
      const lit=Math.max(0,(.76-.40*dx-.51*dy)/norm);
      const gloss=Math.max(0,(.945-.20*dx-.26*dy)/norm);
      // Window-shaped reflection: long along the fold, tight across its wall.
      const strip=Math.exp(-4*(dx+.23)**2-17*(dy+.28)**2);
      const sheen=(.12*gloss**12+.24*strip)*clamp(z*6,0,1)*shade;
      const offset=4*((j-top+pad)*image.width+i-left+pad);
      for(let c=0;c<3;c++) data[offset+c]=rgb[c]*(.49+.58*lit)*shade*(1-sheen)+255*sheen;
      const film=leftBehind[p]<.5 ? clamp(z/.12,.25,1) : 1;
      data[offset+3]=255*coverage[p]*film;
    }
  }
  draw(0,fresh);
  return {hex,fresh,draw};
}

export function createDaub(hex,index) {
  if(bakes[index]?.hex!==hex) bakes[index]=bake(hex,index);
  const {fresh,draw}=bakes[index];
  const canvas=document.createElement('canvas');
  canvas.width=fresh.width;
  canvas.height=fresh.height;
  const ctx=canvas.getContext('2d');
  // A fractional press previews a cut. Keep the last committed image intact
  // for pointerup/cancel and undo after clear, without caching the history.
  let shown=-1, saved=-1, committed, preview;
  function setScoops(count) {
    if(shown===count) return;
    let image=fresh;
    if(count && Number.isInteger(count)) {
      committed ??= ctx.createImageData(fresh);
      if(count!==saved) draw(count,committed);
      saved=count;
      image=committed;
    } else if(count) {
      preview ??= ctx.createImageData(fresh);
      draw(count,preview);
      image=preview;
    }
    ctx.putImageData(image,0,0);
    shown=count;
  }
  setScoops(0);
  return {canvas,setScoops};
}
