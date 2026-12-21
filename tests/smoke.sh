#!/usr/bin/env bash
# Run from the repo root. Override CH for Chromium and SMOKE_VTIME for CI.
set -euo pipefail
# Full Chrome changes the viewport even with --window-size. This fixture
# needs the headless shell and its exact 390 x 844 content area.
if [[ -z ${CH:-} ]]; then
  browsers=${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}
  shells=("$browsers"/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell)
  if [[ ${#shells[@]} != 1 || ! -x ${shells[0]} ]]; then
    printf 'Set CH to the path of one chrome-headless-shell executable.\n' >&2
    exit 1
  fi
  CH=${shells[0]}
fi
port=${WET_PAINT_TEST_PORT:-8655}
page=$(mktemp ./smoke-XXXXXXXX.html)
python3 -m http.server "$port" --bind 127.0.0.1 > /dev/null 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true; wait "$server" || true; unlink "$page"' EXIT
cat index.html > "$page"
cat >> "$page" <<'HTML'
<script>
  const errors = [];
  addEventListener('error', e => errors.push(e.message));
  addEventListener('unhandledrejection', e => errors.push(String(e.reason)));
  const report = console.error;
  console.error = (...args) => { errors.push(args.join(' ')); report(...args); };
</script>
<script type="module">
  import { hexOf, paintColor } from './engine.js';
  if (innerWidth !== 390 || innerHeight !== 844 || devicePixelRatio !== 1) {
    document.title = `SMOKE-FAIL viewport=${innerWidth}x${innerHeight} dpr=${devicePixelRatio}`;
    throw new Error(document.title);
  }
  const game = window.WETPAINT;
  const recipe = [['cadyellow',1], ['cobaltblue',1]];
  const expected = hexOf(recipe);
  game.setTarget(recipe);
  game.squeeze('cadyellow');
  const rope = checkRope(game.debug.material());
  game.squeeze('cobaltblue');

  // The first extrusion runs up the board. Follow its curved crest,
  // ignoring the little flecks when measuring its width and taper.
  function checkRope(cells) {
    const profile = [], widths = [];
    for(let y=0;y<64;y++) {
      const row = Array.from({length:64},(_,x)=>cells[4*(64*y+x)+3]);
      if(Math.max(...row)<.3) continue;
      profile.push(Math.max(...row));
      widths.push(row.filter(h=>h>.3).length);
    }
    let ribs = 0;
    for(let i=1;i<profile.length-1;i++) {
      if(profile[i]>profile[i-1]+.015 && profile[i]>profile[i+1]+.015) ribs++;
    }
    return profile.length>2*Math.max(...widths) && ribs>=2 &&
      Math.max(...widths.slice(0,12))>1.5*Math.max(...widths.slice(-7));
  }

  const {samplePaintPixels,stirAt,tilt} = game.debug;
  const base=tilt();
  const degrees=({x,y})=>Math.hypot(x-base.x,y-base.y)*180/Math.PI;
  // Check both cached trays and the live chip/sheet layer in world space.
  const level=pose=>['uiRotation','floatingRotation'].every(key=>
    [0,0,0,1].every((value,i)=>pose[key]?.[i]===value && base[key]?.[i]===value));
  let tilted=false;
  // The same interior patch spans the two deposits and their overlap.
  const probes = Array.from({length:21},(_,j)=>Array.from({length:11},(_,i)=>
    [.41+.02*i,.20+.021*j])).flat();
  function measure() {
    const pixels = samplePaintPixels(probes);
    // Red minus blue rejects most of the white specular from the ridges.
    const chroma = pixels.map(([r,,b])=>r-b);
    const mean = chroma.reduce((sum,c)=>sum+c,0)/pixels.length;
    const variance = chroma.reduce((sum,c)=>sum+(c-mean)**2,0)/pixels.length;
    const covered = pixels.filter(([r,g,b])=>r+g+b>5).length/pixels.length;
    const rgb = [0,1,2].map(j=>pixels.reduce((sum,p)=>sum+p[j],0)/pixels.length);
    return {mean,variance,covered,rgb};
  }
  const before = measure();
  const initial = game.currentMixHex();
  game.mix();

  // Check every cell, including the cut boundary and the outside of the pile.
  const grid = Array.from({length:64*64},(_,i)=>[(i%64+.5)/64,(Math.floor(i/64)+.5)/64]);
  // Read the packed vertex heights, independently of the float solver.
  // Require slopes in both directions inside the paint, away from dry glass.
  function checkRelief(z,cells) {
    let rising = 0, falling = 0, peak = 0;
    for (let i=65; i<grid.length-65; i++) {
      if (i%64===0 || i%64===63 || cells[4*i+3]<.3) continue;
      peak = Math.max(peak,z[i]);
      const slope = z[i+1]-z[i-1];
      if (slope>.1) rising++;
      if (slope<-.1) falling++;
    }
    return peak>1 && rising>20 && falling>20;
  }
  function checkSlice(masses) {
    const {material:cells,bands,scatter,skin} = game.debug.snapshot().fields;
    const colors = samplePaintPixels(grid);
    const heights = game.debug.relief();
    const split = game.debug.halve();
    if (!split) return false;
    const {material:remaining,bands:keptBands,scatter:keptScatter,skin:keptSkin} = game.debug.snapshot().fields;
    const kept = samplePaintPixels(grid);
    const cutHeights = game.debug.relief();
    const after = game.state().masses;
    let volume = 0, left = 0;
    for (let i=0; i<grid.length; i++) {
      const keep = grid[i][split.axis] < split.line;
      if (cutHeights[i] !== (keep ? heights[i] : 0)) return false;
      volume += cells[4*i+3];
      left += remaining[4*i+3];
      for (let j=0; j<4; j++) {
        if (remaining[4*i+j] !== (keep ? cells[4*i+j] : 0)) return false;
        if (keptBands[4*i+j] !== (keep ? bands[4*i+j] : 0)) return false;
        if (keptScatter[4*i+j] !== (keep ? scatter[4*i+j] : 0)) return false;
        if (keptSkin[4*i+j] !== (keep ? skin[4*i+j] : 0)) return false;
        if (j<3 && kept[i][j] !== (keep ? colors[i][j] : 0)) return false;
      }
    }
    return volume>0 && Math.abs(left/volume-.5)<.03 &&
      Object.entries(masses).every(([id,mass])=>after[id]===mass/2);
  }

  // Run immediately after slicing the two-drop recipe.
  function checkDrops() {
    const count = n => game.state().drops===n;
    if (!count(0) || game.state().used!==2 || document.getElementById('submit').disabled) return false;
    document.getElementById('undo').click();
    if (!count(2)) return false;
    for (let i=0; i<10; i++) game.squeeze('cadyellow');
    if (!count(12) || game.state().masses.cadyellow!==11 || document.querySelector('#bottles button:disabled')) return false;
    document.getElementById('clear').click();
    return count(0) && !game.state().used;
  }

  // Bulk K and S must follow the same conservative flux as volume.
  function totals() {
    const {material,bands,scatter} = game.debug.snapshot().fields;
    return [material,bands,scatter].flatMap(cells=>{
      const sums = [0,0,0,0];
      cells.forEach((value,i)=>sums[i%4]+=value);
      return sums;
    });
  }
  function checkLoad() {
    game.squeeze('cadyellow');
    const {material,scrapeAt} = game.debug;
    const heights = ()=>material().filter((_,i)=>i%4===3);
    const start = totals();
    let peak = 0;
    for(let i=0;i<12;i++) {
      stirAt(.46+i*.025,.45,.025,0);
      peak = Math.max(peak,...heights());
    }
    const stirBounded = peak<=1.66;
    for(let i=0;i<8;i++) {
      scrapeAt(.65+i*.045,.45,.4,0);
      peak = Math.max(peak,...heights());
    }
    const conserved = totals().every((x,i)=>Math.abs(x-start[i])<=.001*start[i]);
    document.getElementById('clear').click();
    return stirBounded && peak<=1.86 && conserved;
  }

  // Compute the cap independently of the solver and the JS hit test.
  // Check all four attachments, the packed heights and shaded texels.
  function checkMask(h=100) {
    const {inside,snapshot,relief}=game.debug;
    const fields=Object.values(snapshot().fields), z=relief();
    const dry=[];
    for(const [i,[x,y]] of grid.entries()) {
      const u=Math.abs(2*x-1), v=Math.abs(2*y-1);
      const r=(u**4.5+v**4.5)**(1/4.5);
      const depth=(1-r)/Math.hypot((u/r)**3.5/50,(v/r)**3.5*2/h);
      const thumb=Math.hypot(100*x-13,h*y-13);
      const valid=depth>=2.2 && thumb>=6;
      if(inside(x,y)!==valid || fields.some(f=>!Number.isFinite(f[4*i+3]))) return false;
      if(valid) continue;
      if(z[i] || fields.some(f=>f.subarray(4*i,4*i+4).some(c=>c!==0))) return false;
      // The nearest shaded texel center can be half a pixel away.
      if(depth<2 || thumb<5.6) dry.push([x,y]);
    }
    return samplePaintPixels(dry).flat().every(c=>c===0);
  }

  function checkArea() {
    const {deposit,inside} = game.debug;
    const outside = [[.99,.99],[.94,.94],[.005,.5],[.13,.13]];
    const interior = [[.89,.89],[.11,.89],[.89,.11],[.08,.21],
      [.03,.5],[.97,.5],[.5,.03],[.5,.97],[.5,.5]];
    for (const [x,y] of [...outside,...interior]) deposit({hex:'#ffffff',x,y});
    if (outside.some(p=>inside(...p)) || samplePaintPixels(outside).flat().some(Boolean)) return false;
    stirAt(1,1,.15,.15);
    return interior.every(p=>inside(...p)) && samplePaintPixels(interior).every(rgb=>rgb.some(Boolean)) &&
      checkMask();
  }

  function checkHole() {
    document.getElementById('newColor').click();
    const {deposit,material,scrapeAt}=game.debug;
    deposit({hex:'#ff6600',x:.20,y:.13,angle:0,curl:0});
    const before=material(), start=totals();
    if(!checkMask()) return false;
    for(let i=1;i<=20;i++) stirAt(.26-i*.01,.13,-.01,0);
    const after=material();
    const sides=[[.063,.13],[.21,.13],[.13,.204]];
    const wet=samplePaintPixels(sides).every(rgb=>rgb.some(Boolean));
    const moved=grid.some(([x,y],i)=>Math.hypot(x-.13,y-.13)<.10 &&
      Math.abs(after[4*i+3]-before[4*i+3])>.05);
    if(!checkMask()) return false;
    // A single long scrape must leave the disconnected near bank in place.
    scrapeAt(.05,.13,-.27,0);
    const scraped=material();
    return wet && moved && checkMask() && grid.every(([x,y],i)=>
      y<.11 || y>.15 || x<.19 || x>.31 || scraped[4*i+3]===after[4*i+3]) &&
      totals().every((v,i)=>Math.abs(v-start[i])<=.001*start[i]);
  }

  function checkReach() {
    // Contact the right shoulder in screen coordinates. Even an internally
    // correct mask on a small, centered mesh would miss the start of this drag.
    document.getElementById('newColor').click();
    const canvas=document.getElementById('palette');
    const {left,top,width,height}=document.getElementById('area').getBoundingClientRect();
    const pointer=f=>({isPrimary:true,pointerId:1,clientX:left+width*f,clientY:top+height*.48});
    const {deposit,events,material}=game.debug;
    deposit({hex:'#00ccee',x:.91,y:.5});
    const before=material(), applied=events.applied;
    canvas.setPointerCapture=()=>{};
    canvas.hasPointerCapture=()=>true;
    canvas.onpointerdown(pointer(.85));
    canvas.onpointermove(pointer(.95));
    canvas.onlostpointercapture();
    delete canvas.setPointerCapture;
    delete canvas.hasPointerCapture;
    const after=material();
    return events.mode==='stir' && events.applied>applied && checkMask() &&
      grid.some(([x],i)=>x>.95 && after[4*i+3]>before[4*i+3]+.01);
  }

  async function checkWide() {
    // Move the hole through a wet patch, then restore the old field by
    // undoing a squeeze. The hole must stay circular in board units.
    const {deposit,inside}=game.debug;
    const h=100/1.55;
    deposit({hex:'#ffffff',x:.13,y:13/h});
    game.squeeze('cadyellow');
    const area=document.getElementById('area');
    area.style.width='310px';
    area.style.height='190px';
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    if(!checkMask(h)) return false;
    document.getElementById('undo').click();
    if(!checkMask(h)) return false;
    deposit({hex:'#ff7700',x:.21,y:13/h,angle:0,curl:0});
    for(let i=1;i<=15;i++) stirAt(.23-i*.01,13/h,-.01,0);
    const sides=[[.06,13/h],[.21,13/h],[.13,20/h]];
    return !inside(.13,13/h) && inside(.13,6/h) && checkMask(h) &&
      samplePaintPixels(sides).every(rgb=>rgb.some(Boolean));
  }

  function checkScrape() {
    document.getElementById('newColor').click();
    game.debug.deposit({hex:'#ffffff',x:.5,y:.5});
    const {material,scrapeAt,inside} = game.debug;
    const height = (cells,x,y)=>cells[4*(64*y+x)+3];
    const volume = cells=>cells.reduce((sum,v,i)=>i%4===3 ? sum+v : sum,0);
    const before = material();
    scrapeAt(.65,.5,.55,0);
    const bank = material();
    // Clear the swath ten lanes off center and verify the first seven cells of the taper.
    if (!height(before,32,42) || height(bank,32,42)!==0) return false;
    let previous = Infinity;
    for (let x=41; x<48; x++) {
      const added = height(bank,x,32)-height(before,x,32);
      if (!(added>0 && added<previous)) return false;
      previous = added;
    }
    scrapeAt(1,1,.4,.5);
    const after = material();
    return Math.abs(volume(after)/volume(before)-1)<.001 &&
      grid.every(([x,y],i)=>inside(x,y) || after[4*i+3]===0);
  }

  function hasScatteredDrops(canvas) {
    const {width, height} = canvas;
    const {data} = canvas.getContext('2d').getImageData(0,0,width,height);
    const wet = Uint8Array.from({length:width*height},(_,i)=>data[4*i+3]>128);
    const patches = [];
    for(let i=0;i<wet.length;i++) {
      if(!wet[i]) continue;
      wet[i] = 0;
      const stack = [i];
      let size = 0;
      while(stack.length) {
        const p = stack.pop();
        size++;
        for(const n of [p-width,p+width,p%width>0?p-1:-1,p%width<width-1?p+1:-1]) {
          if(!wet[n]) continue;
          wet[n] = 0;
          stack.push(n);
        }
      }
      patches.push(size);
    }
    const specks=patches.filter(size=>size>=8 && size<500).length;
    return Math.max(...patches)>1500 && specks>=1 && specks<=3;
  }

  function checkAssets() {
    const entry = new URL(document.querySelector('script[type="module"][src]').src);
    const version = entry.searchParams.get('v');
    const assets = performance.getEntriesByType('resource').map(r=>new URL(r.name)).filter(url=>
      url.origin===location.origin && /\.(js|css)$/.test(url.pathname) &&
      !/\/vendor\/(three\/|spectral\.js$)/.test(url.pathname));
    return !!version && ['app.js','style.css','scene.js','scenery.js','data/pigment-ks.js'].every(path=>
      assets.some(url=>url.pathname===new URL(path,location.href).pathname)) &&
      assets.every(url=>url.searchParams.get('v')===version);
  }

  function checkCard() {
    const element = document.getElementById('targetCard');
    const card = element.getBoundingClientRect();
    const area = document.getElementById('area').getBoundingClientRect();
    const inside = rect=>rect.left>=card.left && rect.right<=card.right &&
      rect.top>=card.top && rect.bottom<=card.bottom;
    return Math.abs(card.width-card.height)<1 && parseFloat(getComputedStyle(element).borderRadius)>=8 &&
      Math.abs((card.left+card.right-area.left-area.right)/2)<1 && card.top<area.top && card.bottom>area.top &&
      ['targetLabel','targetCode'].every(id=>inside(document.getElementById(id).getBoundingClientRect()));
  }

  function checkDockSpacing(buttons) {
    const bounds=Array.from(buttons,b=>{
      const canvas=b.querySelector('canvas.splat');
      const {width,height}=canvas;
      const box=canvas.getBoundingClientRect();
      const {data}=canvas.getContext('2d').getImageData(0,0,width,height);
      let left=width, right=-1;
      for(let p=0;p<width*height;p++) if(data[p*4+3]>128) {
        left=Math.min(left,p%width);
        right=Math.max(right,p%width);
      }
      const scale=getComputedStyle(canvas).objectFit==='contain'
        ? Math.min(box.width/width,box.height/height) : box.width/width;
      const origin=box.left+(box.width-width*scale)/2;
      return {row:b.offsetTop,left:origin+left*scale,right:origin+(right+1)*scale};
    });
    const gaps=bounds.slice(1).flatMap((b,i)=>b.row===bounds[i].row?[b.left-bounds[i].right]:[]);
    return gaps.length>0 && gaps.every(gap=>gap>=1) && gaps.filter(gap=>gap<=12).length>=gaps.length/2;
  }

  function checkDock() {
    const buttons = document.querySelectorAll('#bottles .bottle[data-pid]');
    const submit = document.querySelector('#submit.glass');
    const skip = document.getElementById('newColor');
    const actions = document.querySelector('.controls');
    const best = document.getElementById('best');
    if (buttons.length!==14 || !submit || !skip || submit.closest('.tools') ||
        !actions.contains(skip) || !actions.contains(submit) ||
        document.querySelector('#count, #used, .stats svg') || best.textContent!==game.state().best+'%' ||
        ![skip,submit].every(b=>b.offsetWidth>=44 && b.offsetHeight>=44) ||
        !Array.from(buttons).every(b=>{
          const canvas = b.querySelector('canvas.splat');
          const {width,height} = b.getBoundingClientRect();
          return b.getAttribute('aria-label') && !b.textContent.trim() && !b.querySelector('svg') &&
            width>=44 && height>=44 && canvas && hasScatteredDrops(canvas);
        })) return false;
    const close = checkDockSpacing(buttons);
    const hint=document.getElementById('hint');
    const hintVisible=()=>getComputedStyle(hint).display!=='none';
    skip.click();
    const start = game.state(), showedHint = hintVisible();
    buttons[0].click();
    const split = game.state().used===1 && document.querySelector('.bead') && !hintVisible();
    skip.click();
    const end = game.state();
    return close && showedHint && split && hintVisible() && !document.querySelector('.bead') && end.target.name!==start.target.name &&
      end.target.hex!==start.target.hex && end.best===start.best && end.round===start.round &&
      !end.result && !end.used && !end.drops && !end.canUndo && !game.currentMixHex() &&
      game.debug.material()===null && submit.disabled;
  }

  async function checkScoops() {
    const press=id=>document.getElementById(id).click();
    const yellow=document.querySelector('.bottle[data-pid="cadyellow"]');
    const red=document.querySelector('.bottle[data-pid="cadred"]');
    const pixels=b=>b.querySelector('canvas').toDataURL();
    press('newColor');
    const fresh=pixels(yellow), unused=pixels(red);
    yellow.dispatchEvent(new PointerEvent('pointerdown',{isPrimary:true,button:0}));
    const preview=pixels(yellow)!==fresh;
    yellow.dispatchEvent(new PointerEvent('pointercancel'));
    const canceled=pixels(yellow)===fresh && game.state().used===0;
    yellow.click();
    const first=pixels(yellow);
    yellow.click();
    const second=pixels(yellow);
    if(!preview || !canceled || new Set([fresh,first,second]).size!==3 || pixels(red)!==unused) return false;
    press('halve');
    if(pixels(yellow)!==second) return false;
    press('undo');
    press('undo');
    if(pixels(yellow)!==first || game.state().masses.cadyellow!==1) return false;
    press('clear');
    if(pixels(yellow)!==fresh) return false;
    press('undo');
    if(pixels(yellow)!==first) return false;
    press('newColor');
    if(pixels(yellow)!==fresh) return false;
    game.setTarget([['cadyellow',1]]);
    yellow.click();
    press('submit');
    const dialog=document.getElementById('judgment');
    for(let i=0;i<170 && !dialog.open;i++) await new Promise(requestAnimationFrame);
    if(!dialog.open || pixels(yellow)!==fresh) return false;
    press('next');
    return !dialog.open && pixels(yellow)===fresh && !game.state().used;
  }

  function checkResetBest() {
    const help=document.getElementById('help');
    const info=document.getElementById('info');
    const reset=document.getElementById('resetBest');
    game.squeeze('rose');
    const {best,...before}=game.state();
    help.click();
    if(best!==100 || !info.open || !reset || !info.contains(reset) || reset.disabled) return false;
    reset.click();
    const {best:cleared,...after}=game.state();
    const stored=JSON.parse(localStorage.getItem('wetpaint.v1'));
    return !info.open && reset.disabled && cleared===0 && stored?.best===0 && stored.round===before.round &&
      document.getElementById('best').textContent==='0%' && JSON.stringify(before)===JSON.stringify(after);
  }

  function checkSwipe() {
    const canvas=document.getElementById('palette');
    const {left,top,width,height}=document.getElementById('area').getBoundingClientRect();
    const center={isPrimary:true,pointerId:1,clientX:left+width/2,clientY:top+height/2};
    const right={...center,clientX:center.clientX+width*.18};
    const {events,material}=game.debug;
    // Synthetic pointers have no browser capture. Exercise the actual
    // handlers with both an empty sample list and a coalesced reversal.
    canvas.setPointerCapture=()=>{};
    canvas.hasPointerCapture=()=>true;
    function run(moves) {
      game.squeeze('cadyellow');
      canvas.onpointerdown(center);
      const start=events.applied;
      for(const move of moves) canvas.onpointermove(move);
      canvas.onlostpointercapture();
      const result={steps:events.applied-start,progress:game.state().progress,cells:material()};
      document.getElementById('clear').click();
      return result;
    }
    const fast=run([{...right,getCoalescedEvents:()=>[]},center]);
    const batch=run([{...center,getCoalescedEvents:()=>[right,center]}]);
    const slow=run(Array.from({length:fast.steps},(_,i)=>{
      const t=1-Math.abs(1-2*(i+1)/fast.steps);
      return {...center,clientX:center.clientX+t*(right.clientX-center.clientX)};
    }));
    delete canvas.setPointerCapture;
    delete canvas.hasPointerCapture;
    return events.mode==='stir' && fast.steps>=30 && fast.progress>.39 && fast.progress<.43 &&
      [batch,slow].every(({steps,progress,cells})=>steps===fast.steps &&
        Math.abs(progress-fast.progress)<1e-6 && cells.every((value,i)=>value===fast.cells[i]));
  }

  // Enough stirring arms the mix but must not settle while the knife is down;
  // the blend starts on release.
  function checkArmed() {
    const canvas=document.getElementById('palette');
    const {left,top,width,height}=document.getElementById('area').getBoundingClientRect();
    const center={isPrimary:true,pointerId:1,clientX:left+width/2,clientY:top+height/2};
    const right={...center,clientX:center.clientX+width*.18};
    canvas.setPointerCapture=()=>{}; canvas.hasPointerCapture=()=>true;
    game.squeeze('cadyellow');
    canvas.onpointerdown(center);
    for(let k=0;k<4;k++) {
      canvas.onpointermove({...right,getCoalescedEvents:()=>[]});
      canvas.onpointermove({...center,getCoalescedEvents:()=>[]});
    }
    const holding=game.state();
    const armed=holding.progress>=1.4 && !holding.mixed && !holding.settling;
    canvas.onlostpointercapture();
    const released=game.state();
    const ok=armed && released.mixed && released.settling;
    document.getElementById('clear').click();
    delete canvas.setPointerCapture;
    delete canvas.hasPointerCapture;
    return ok;
  }

  let stopped, restingCells, drift = 0, synced = true;
  function checkPaper() {
    const canvas = document.getElementById('palette');
    const gl = canvas.getContext('webgl2');
    const px = new Uint8Array(4);
    gl.readPixels(canvas.width-5,canvas.height-5,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);
    return px.every((channel,i)=>channel===[245,242,233,255][i]) &&
      getComputedStyle(document.documentElement).backgroundColor==='rgb(245, 242, 233)' &&
      document.querySelector('meta[name="theme-color"]').content==='#f5f2e9';
  }

  async function checkChip() {
    const card = document.getElementById('targetCard');
    const canvas = document.getElementById('palette');
    const gl = canvas.getContext('webgl2');
    const behindGlass = [];
    let edgeContrast=0, exposedClear=true;
    for(const id of ['ivoryblack','titaniumwhite']) {
      game.setTarget([[id,1]]);
      const hex = game.state().target.hex;
      const [r,g,b] = hex.slice(1).match(/../g).map(channel=>parseInt(channel,16));
      const ink = id==='ivoryblack' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)';
      if(getComputedStyle(card).backgroundColor!==`rgb(${r}, ${g}, ${b})` ||
          !['targetLabel','targetCode'].every(id=>getComputedStyle(document.getElementById(id)).color===ink)) return false;
      await new Promise(resolve=>requestAnimationFrame(()=>{
        const rect = card.getBoundingClientRect();
        const x = Math.floor((rect.left+rect.width/2)*canvas.width/innerWidth);
        const y = canvas.height-1-Math.floor((rect.bottom-12)*canvas.height/innerHeight);
        const pixel = new Uint8Array(4);
        gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        behindGlass.push([...pixel]);
        const exposedY=canvas.height-1-Math.floor((rect.top+8)*canvas.height/innerHeight);
        gl.readPixels(x,exposedY,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        exposedClear &&= pixel.every(v=>v===0);
        if(id==='titaniumwhite') {
          const green=[];
          for(let dy=-2;dy<=20;dy++) {
            const edgeY=canvas.height-1-Math.floor((rect.bottom+dy)*canvas.height/innerHeight);
            gl.readPixels(x,edgeY,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
            green.push(pixel[1]);
          }
          edgeContrast=green.at(-1)-Math.min(...green);
        }
        resolve();
      }));
    }
    console.log('through-glass chip pixels',JSON.stringify(behindGlass),'white edge contrast',edgeContrast);
    // The chip must show through the shaded, opaque glass pass, not a
    // hole in the canvas or the white background behind the palette.
    return exposedClear && behindGlass.every(p=>p[3]===255) &&
      behindGlass[1][1]-behindGlass[0][1]>80 && edgeContrast>=15;
  }

  let frames = 0, paper = false, marbling = false, pressDx = null, releaseDx = null;
  let strokes = 0, rest = 0, done = false;
  const path = i=>[.51+.11*Math.sin(i*Math.PI/8),.41+.20*Math.cos(i*Math.PI/16)];
  async function count() {
    if(frames===2) {
      paper = checkPaper();
      const start=tilt(), half=tilt(.5,0), full=tilt(-1,1);
      tilted=degrees(start)===0 && Math.abs(degrees(half)-3.5)<1e-6 &&
        Math.abs(degrees(full)-7)<1e-6 && [start,half,full].every(level);
    }
    if(frames===3) {
      const held=tilt(), reset=tilt(0,0);
      tilted &&= Math.abs(degrees(held)-7)<1e-6 && held.z===base.z &&
        degrees(reset)===0 && level(held) && level(reset);
    }
    // Pressing the knife near the top edge leans the far edge down;
    // lifting it must settle the glass back level.
    if(frames===4) {
      const canvas=document.getElementById('palette');
      canvas.setPointerCapture=()=>{}; canvas.hasPointerCapture=()=>true;
      const {left,top,width,height}=document.getElementById('area').getBoundingClientRect();
      canvas.onpointerdown({isPrimary:true,pointerId:1,clientX:left+width*.5,clientY:top+height*.32});
    }
    if(frames===30) {
      pressDx = tilt().x-base.x;
      document.getElementById('palette').onlostpointercapture();
    }
    if(frames===60) releaseDx = tilt().x-base.x;
    // Sample the pigment surface away from the meniscus during the stir.
    if (++frames === 18 && game.state().settling) {
      const samples = samplePaintPixels();
      marbling = samples.length===4 && samples.every(p=>p.some(c=>c>0)) &&
        samples.some(([r,g,b])=>samples.some(([x,y,z])=>Math.hypot(r-x,g-y,b-z)>30)) &&
        measure().variance>500;
    }
    if (game.state().settling) return requestAnimationFrame(count);
    // Sweep three figure eights through the patch without submitting.
    if (strokes < 96) {
      const [px,py] = path(strokes++);
      const [x,y] = path(strokes);
      stirAt(x,y,x-px,y-py);
      const {received,applied} = game.debug.events;
      synced &&= received===strokes && applied===strokes;
      if (strokes === 96) {
        stopped = samplePaintPixels(grid);
        restingCells = game.debug.material();
      }
      return requestAnimationFrame(count);
    }
    // Bound peak per-channel drift over the entire rest, including frame one.
    samplePaintPixels(grid).forEach((rgb,i)=>rgb.forEach((c,j)=>{
      drift = Math.max(drift,Math.abs(c-stopped[i][j]));
    }));
    if (++rest < 30) return requestAnimationFrame(count);
    const inertia = drift <= 1 && game.debug.material().every((c,i)=>c===restingCells[i]);
    const after = measure();
    // Require a strong reduction without clearing the patch or pushing
    // either pure pigment across all probes.
    const expectedRGB = paintColor(expected).lRGB.map(v=>255*v);
    const contrast = expectedRGB[0]-expectedRGB[2];
    const blend = before.variance>3000 && after.variance<before.variance*.12 &&
      after.covered>.95 && Math.abs(after.mean-contrast)<8 && game.currentMixHex()===initial;
    console.log('paint probes', JSON.stringify({before,after,drift,synced}));
    const actual = game.currentMixHex();
    const state = game.state();
    const color = expected === '#589964' && actual === expected && state.target.hex === expected;
    // Auto-mix has settled to the scoring colour. Bound the difference on
    // the lit, worked surface; browser.py also checks the fresh shader film.
    const errorsRGB = expectedRGB.map((v,i)=>Math.abs(v-after.rgb[i]));
    const play = errorsRGB.every(error=>error<8);
    const relief = checkRelief(game.debug.relief(),restingCells);
    const slice = checkSlice(state.masses);
    const drops = checkDrops();
    const load = checkLoad();
    const area = checkArea();
    const hole = checkHole();
    const reach = checkReach();
    const scrape = checkScrape();
    const slab = game.debug.glass();
    const glass = slab && slab.roughness>=.25 && slab.roughness<=.30 &&
      slab.clearcoatRoughness<=.06 && slab.envMapIntensity===1.8 && slab.dispersion===.5;
    const dock = checkDock();
    const assets = checkAssets();
    const card = checkCard();
    const swipe = checkSwipe();
    const armed = checkArmed();
    // Sample the resting card on the normal viewport before stretching the
    // slab or adding paint at the same screen position for the other probes.
    const chip = await checkChip();
    const wide = await checkWide();
    const scoops = await checkScoops();
    const reset = checkResetBest();
    done = true;
    tilted &&= pressDx!==null && pressDx<-.02 && releaseDx!==null && Math.abs(releaseDx)<.002;
    const ok = swipe && armed && dock && scoops && reset && assets && card && paper && chip && rope && load && play && glass && color && marbling && blend && inertia && slice && relief && tilted &&
      area && hole && reach && wide && drops && scrape && synced && state.mixed && !state.settling && !errors.length;
    document.title = (ok ? 'SMOKE-OK' : 'SMOKE-FAIL') +
      ' frames=' + frames + ' color=' + (color ? 'PASS' : 'FAIL') +
      ' actual=' + actual + ' expected=' + expected +
      ' playMax=' + Math.max(...errorsRGB).toFixed(2) +
      ' playMean=' + (errorsRGB.reduce((a,b)=>a+b)/3).toFixed(2) +
      ' rope=' + (rope ? 'PASS' : 'FAIL') +
      ' load=' + (load ? 'PASS' : 'FAIL') +
      ' play=' + (play ? 'PASS' : 'FAIL') +
      ' marbling=' + (marbling ? 'PASS' : 'FAIL') +
      ' blend=' + (blend ? 'PASS' : 'FAIL') +
      ' inertia=' + (inertia ? 'PASS' : 'FAIL') +
      ' slice=' + (slice ? 'PASS' : 'FAIL') +
      ' relief=' + (relief ? 'PASS' : 'FAIL') +
      ' tilt=' + (tilted ? 'PASS' : 'FAIL') +
      ' area=' + (area ? 'PASS' : 'FAIL') +
      ' hole=' + (hole ? 'PASS' : 'FAIL') +
      ' reach=' + (reach ? 'PASS' : 'FAIL') +
      ' wide=' + (wide ? 'PASS' : 'FAIL') +
      ' drops=' + (drops ? 'PASS' : 'FAIL') +
      ' scrape=' + (scrape ? 'PASS' : 'FAIL') +
      ' synced=' + (synced ? 'PASS' : 'FAIL') +
      ' glass=' + (glass ? 'PASS' : 'FAIL') +
      ' dock=' + (dock ? 'PASS' : 'FAIL') +
      ' scoops=' + (scoops ? 'PASS' : 'FAIL') +
      ' reset=' + (reset ? 'PASS' : 'FAIL') +
      ' assets=' + (assets ? 'PASS' : 'FAIL') +
      ' card=' + (card ? 'PASS' : 'FAIL') +
      ' paper=' + (paper ? 'PASS' : 'FAIL') +
      ' chip=' + (chip ? 'PASS' : 'FAIL') +
      ' swipe=' + (swipe ? 'PASS' : 'FAIL') +
      ' armed=' + (armed ? 'PASS' : 'FAIL') +
      ' errors=' + errors.length;
  }
  requestAnimationFrame(count);
  // Local requests keep virtual time from racing past compositor frames.
  while (!done) {
    await new Promise(resolve => setTimeout(resolve,10));
    await fetch('./package.json',{cache:'no-store'});
  }
</script>
HTML
sleep .3
kill -0 "$server"
# Idle frames skip WebGL draws, so Chromium can advance virtual time
# much faster during the 30-frame rest than during the strokes.
dom=$("$CH" --headless=new --no-sandbox --enable-unsafe-swiftshader --window-size=390,844 \
  --dump-dom --virtual-time-budget="${SMOKE_VTIME:-60000}" "http://127.0.0.1:$port/${page#./}")
title=$(grep -o '<title>[^<]*</title>' <<< "$dom")
echo "$title"
[[ "$title" == '<title>SMOKE-OK frames='*' color=PASS '*" rope=PASS load=PASS play=PASS marbling=PASS blend=PASS inertia=PASS slice=PASS relief=PASS tilt=PASS area=PASS hole=PASS reach=PASS wide=PASS drops=PASS scrape=PASS synced=PASS glass=PASS dock=PASS scoops=PASS reset=PASS assets=PASS card=PASS paper=PASS chip=PASS swipe=PASS armed=PASS errors=0</title>" ]]
