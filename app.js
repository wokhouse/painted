import { PAINT_BY_ID, hexOf, makeTarget } from './engine.js';
import { dailyAt, dailyResult, judge } from './daily.js';
import { bottles } from './bottles.js';
import { createScene } from './scene.js';
import { colorCard } from './target-card.js';

/** @import { PaintId, Recipe } from './engine.js' */
/** @import { Hex } from './vendor/spectral.js' */
/** @import { Counts, GameState, Masses, Result, RoundTarget, Undo } from './types/game.js' */

/** @template T @param {T | null | undefined} value @param {string} label @returns {T} */
function required(value,label) {
  if(value==null) throw new Error(`Missing ${label}`);
  return value;
}
/** @param {string} id */
const $ = id=>required(document.getElementById(id),id);
/** @template {HTMLElement} T @param {string} id @param {new () => T} kind */
function element(id,kind) {
  const el=$(id);
  if(!(el instanceof kind)) throw new Error(`Expected ${kind.name} for #${id}`);
  return el;
}
/** @param {string} id */
const button = id=>element(id,HTMLButtonElement);
const info = element('info',HTMLDialogElement);
const judgment = element('judgment',HTMLDialogElement);

const main = required(document.querySelector('main'),'main');
const meta = {round:1,best:0};
try {
  /** @type {unknown} */
  const saved=JSON.parse(localStorage.getItem('wetpaint.v1') ?? 'null');
  if(saved && typeof saved==='object') {
    if('round' in saved && typeof saved.round==='number' && Number.isSafeInteger(saved.round) && saved.round>0) meta.round=saved.round;
    if('best' in saved && typeof saved.best==='number' && Number.isInteger(saved.best) && saved.best>=0 && saved.best<=100) meta.best=saved.best;
  }
} catch {}
function save() {
  try { localStorage.setItem('wetpaint.v1',JSON.stringify(meta)); } catch {}
}

/** @type {string[]} */
const recentTargets = [];
/** @type {RoundTarget} */
let target = pickTarget();
/** @param {RoundTarget} [previous] */
function pickTarget(previous) {
  const next = required(makeTarget(meta.round, Math.random, previous, recentTargets),'target');
  recentTargets.push(next.name);
  if (recentTargets.length > 10) recentTargets.shift();
  return next;
}
let used = 0, drops = 0, mixed = false, progress = 0, armed = false;
/** @type {Result | null} */
let result = null;
/** @type {Counts} */
let pile = new Map();
/** @type {Counts} */
let scoops = new Map();
/** @type {Undo[]} */
const history = [];
/** @type {{day:string, free:{target:RoundTarget, mix:Undo, history:Undo[]}} | null} */
let daily = null;
const paint = createScene(element('palette',HTMLCanvasElement),$('area'),distance=>{
  if(!used || mixed || result) return;
  progress += distance;
  // Enough manual stirring arms the mix; the blend itself waits until the
  // knife is lifted so it never takes over while the player is still stirring.
  if(progress>=1.4) {
    progress=1.4;
    armed=true;
  }
  renderStir();
},()=>{
  if(!armed || mixed || result) return;
  armed=false;
  mixed=true;
  progress=0;
  // Fold the field to the engine's true mixed colour, so the colour you see
  // once the stir is done is the colour Submit scores.
  paint.homogenize(required(currentMixHex(),'mix'));
  render();
});

function currentMixHex() { return hexOf([...pile]); }
/** @returns {GameState} */
function state() {
  return structuredClone({
    ...meta, target, masses:Object.fromEntries(pile), used, drops, mixed, progress,
    settling:paint.settling, canUndo:!!history.length, result
  });
}
function capture() {
  // One tube at a time. Commit just the unsqueezed tail before saving
  // the actual field for undo, cutting, or mixing.
  paint.finishSqueeze();
  return {pile:new Map(pile),scoops:new Map(scoops),used,drops,mixed,progress,armed,
    cells:paint.snapshot()};
}
function snapshot() {
  history.push(capture());
}
function undo() {
  if(main.inert || result) return;
  const previous=history.pop();
  if(previous) restore(previous);
}
/** @param {Undo} previous */
function restore(previous) {
  ({pile,scoops,used,drops,mixed,progress,armed}=previous);
  paint.finishSqueeze(false);
  paint.reset(previous.cells);
  render();
}
/** @param {PaintId} id @param {HTMLButtonElement} [button] */
function squeeze(id,button) {
  if(main.inert || result || !Object.hasOwn(PAINT_BY_ID,id)) return;
  snapshot();
  used++;
  drops++;
  pile.set(id,(pile.get(id)||0)+1);
  scoops.set(id,(scoops.get(id)||0)+1);
  progress=0;
  mixed=false;
  armed=false;
  // Cross the first two ribbons through the working area. Subsequent
  // squeezes fan out around it, with alternating bends in the tail.
  const radius=used===1 ? 0 : used===2 ? .018 : .12;
  const angle=used*2.4;
  const offset=paint.offset(radius*Math.cos(angle),radius*Math.sin(angle));
  const deposit={
    id, hex:PAINT_BY_ID[id].hex,
    x:.5+offset.x, y:.5+offset.y,
    angle:used===1 ? 1.40 : used===2 ? 3.24 : angle,
    curl:[.024,-.022,.008][(used-1)%3]
  };
  // Acknowledge the selection before the tube starts its travel.
  render();
  if(button) paint.dispense(deposit,button);
  else paint.add(deposit);
}
function mix() {
  if(result || !used || mixed) return;
  snapshot();
  mixed=true;
  progress=0;
  paint.mix(required(currentMixHex(),'mix'));
  render();
}
function halve() {
  if(result || !used) return;
  snapshot();
  for(const [id,mass] of pile) pile.set(id,mass/2);
  drops=0;
  const split=paint.halve();
  render();
  return split;
}
function clear() {
  if(result || !used) return;
  snapshot();
  resetPalette();
}
function resetPalette() {
  paint.finishSqueeze(false);
  pile.clear();
  scoops.clear();
  used=drops=progress=0;
  mixed=false;
  armed=false;
  paint.reset();
  render();
}
async function submit() {
  if(main.inert || !used || result) return;
  paint.finishSqueeze();
  const hex=required(currentMixHex(),'mix');
  let scored;
  if(daily) {
    main.inert=true;
    try {
      scored=required(await dailyResult(daily.day,target.hex,hex),'Daily score');
    } catch {
      dailyError('Could not save or verify your Daily score. Your mix is still here.',button('submit'));
      return;
    } finally {
      main.inert=false;
    }
  } else {
    scored=judge(target.hex,hex);
    meta.best=Math.max(meta.best,scored.score);
    save();
  }
  // A competing tab may have claimed this day with a different mix.
  const replay=scored.hex!==hex;
  if(!replay) mix();
  result=scored;
  render();
  if(replay || paint.settled) showResult(); else paint.homogenize(hex,showResult);
}
function next() {
  result=null;
  if(daily) return leaveDaily();
  meta.round++;
  save();
  newColor();
}
function newColor() {
  if(daily || result) return;
  target=pickTarget(target);
  history.length=0;
  resetPalette();
}
// Public recipes must be displayable in the result sheet, not just mixable.
/** @param {unknown} pair @returns {pair is readonly [PaintId, number]} */
function isPart(pair) {
  return Array.isArray(pair) && pair.length===2 && typeof pair[0]==='string' &&
    Object.hasOwn(PAINT_BY_ID,pair[0]) && Number.isFinite(pair[1]);
}
/** @param {Recipe | Masses} recipe */
function setTarget(recipe) {
  if(daily) return;
  /** @type {unknown[]} */
  const parts=Array.isArray(recipe)?Array.from(recipe):Object.entries(recipe);
  if(!parts.every(isPart)) return;
  const hex=hexOf(parts);
  if(!hex) return;
  target={recipe:structuredClone(parts),hex,difficulty:parts.length};
  render();
}
const debug={inside:paint.inside,deposit:paint.add,samplePaintPixels:paint.samplePaintPixels,
  stirAt:paint.stir,halve,
  material:paint.material,snapshot:paint.snapshot,relief:paint.relief,
  events:paint.events,tilt:paint.tilt,glass:paint.glass};
window.WETPAINT={squeeze:id=>squeeze(id),mix,currentMixHex,setTarget,state,
  debug,__debug:debug};

const dock=bottles($('bottles'),squeeze);
/** @param {string} id @param {Hex} hex */
function swatch(id,hex) {
  const el=$(id);
  el.style.background=hex;
  el.setAttribute('aria-label',hex);
  required(el.nextElementSibling,'swatch label').textContent=hex;
}
function render() {
  $('hint').hidden=used>0;
  $('round').textContent=String(meta.round);
  renderBest();
  colorCard($('targetCard'),target.hex,daily?.day);
  paint.tintCard(target.hex);
  button('newColor').disabled=!!daily||!!result;
  button('newColor').hidden=!!daily;
  button('mode').disabled=!!result;
  renderDock();
  button('undo').disabled=!!result||!history.length;
  for(const id of ['halve','clear','submit']) button(id).disabled=!!result||!used;
  renderStir();
}
function renderBest() {
  $('best').textContent=meta.best+'%';
  button('resetBest').disabled=!meta.best;
}
function renderDock() {
  for(const {id,button,setScoops} of dock) {
    button.disabled=!!result;
    setScoops(scoops.get(id)||0);
  }
}
function renderStir() {
  $('stir').hidden=!used||mixed;
  const bar=$('stir').firstElementChild;
  if(bar instanceof HTMLElement) bar.style.width=100*progress/1.4+'%';
}
function showResult() {
  if(!result) return;
  scoops.clear();
  renderDock();
  $('score').textContent=String(result.score);
  $('gauge').style.setProperty('--score',result.score+'%');
  swatch('goal',target.hex);
  swatch('match',result.hex);
  $('difference').textContent='Color difference · ΔE₀₀ = '+result.delta.toFixed(2);
  $('recipe').replaceChildren(...target.recipe.map(([id,mass])=>{
    const item=document.createElement('span');
    const chip=document.createElement('i');
    chip.style.background=PAINT_BY_ID[id].hex;
    item.append(chip,mass+' × '+PAINT_BY_ID[id].name);
    return item;
  }));
  $('resultDay').hidden=!daily;
  $('resultDay').textContent=daily ? 'Daily · '+daily.day+' UTC' : '';
  $('share').hidden=!daily;
  $('shareText').hidden=true;
  $('shareValue').hidden=true;
  $('next').textContent=daily ? 'Free Play' : 'Next round';
  judgment.showModal();
  judgment.scrollTop=0;
}

/** @param {HTMLButtonElement} control @param {MouseEvent} event */
function keyboardActivation(control,event) {
  return event.detail===0 && document.activeElement===control;
}
function focusPigment() {
  dock.find(item=>!item.button.disabled)?.button.focus({preventScroll:true});
}
const mode=button('mode');
const modeIcon=$('modeIcon').querySelector('use'), modeLabel=$('modeLabel');
function renderMode() {
  modeIcon?.setAttribute('href',daily ? '#mode-calendar' : '#mode-infinity');
  modeLabel.textContent=daily ? 'Daily' : 'Free Play';
  mode.title=daily ? 'Switch to Free Play' : 'Switch to Daily';
  $('freeStats').hidden=!!daily;
  button('resetBest').hidden=!!daily;
  const url=new URL(location.href);
  url.searchParams.set('mode',daily ? 'daily' : 'free-play');
  if(url.href!==location.href) window.history.replaceState(window.history.state,'',url);
}
function leaveDaily() {
  if(!daily) return;
  const {free}=daily;
  daily=null;
  target=free.target;
  history.length=0;
  history.push(...free.history);
  renderMode();
  restore(free.mix);
}
/** @param {string} message @param {HTMLButtonElement} control */
function dailyError(message,control) {
  const dialog=element('dailyError',HTMLDialogElement);
  $('dailyMessage').textContent=message;
  dialog.addEventListener('close',()=>control.focus({preventScroll:true}),{once:true});
  dialog.showModal();
}
async function enterDaily() {
  // Do not consult the clock again during this visit, even on submit.
  const selection=dailyAt(Date.now());
  if(!selection) {
    renderMode();
    dailyError('Daily starts on 2026-12-21 UTC. Check your device clock.',mode);
    return;
  }
  main.inert=true;
  try {
    result=await dailyResult(selection.day,selection.target.hex);
  } catch {
    renderMode();
    dailyError('Daily needs browser storage to check your score. Free Play is still available.',mode);
    return;
  } finally {
    main.inert=false;
  }
  daily={day:selection.day,free:{target,mix:capture(),history:history.splice(0)}};
  target=selection.target;
  renderMode();
  resetPalette();
  if(result) showResult();
}
mode.addEventListener('click',async event=>{
  const keyboard=keyboardActivation(mode,event);
  if(main.inert || result) return;
  if(daily) leaveDaily();
  else await enterDaily();
  if(keyboard && !document.querySelector('dialog[open]')) focusPigment();
});
const shareButton=button('share');
const shareValue=element('shareValue',HTMLTextAreaElement);
shareButton.onclick=async ()=>{
  if(!daily || !result) return;
  const current=result;
  const [year,month,date]=daily.day.split('-');
  const text=`I painted ${result.score}/100 on ${Number(month)}/${Number(date)}/${year}!\nhttps://painted.fungj.net/?mode=daily`;
  let copied=false;
  if(navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      copied=true;
    } catch {} // Preview HTTP and browsers denying clipboard writes need a fallback.
  }
  if(result!==current) return;
  if(!copied) {
    // This field lives inside the dialog; an outside field cannot take focus.
    shareValue.value=text;
    shareValue.hidden=false;
    shareValue.focus();
    shareValue.select();
    try { copied=document.execCommand('copy'); } catch {}
  }
  if(copied) {
    if(document.activeElement===shareValue) shareButton.focus({preventScroll:true});
    shareValue.hidden=true;
  }
  $('shareText').textContent=copied ? 'Score copied' : 'Select and copy your score.';
  $('shareText').hidden=false;
};
for(const [id,action] of Object.entries({halve,undo,clear,submit,newColor})) {
  const control=button(id);
  control.onclick=event=>{
    const fromKeyboard=keyboardActivation(control,event);
    action();
    if(fromKeyboard && control.disabled && !result) focusPigment();
  };
}
$('help').onclick=()=>info.showModal();
$('resetBest').onclick=()=>{
  meta.best=0;
  save();
  renderBest();
  info.close();
};
judgment.addEventListener('cancel',e=>e.preventDefault());
const nextButton=button('next');
nextButton.addEventListener('click',event=>{
  const fromKeyboard=keyboardActivation(nextButton,event);
  judgment.close();
  next();
  if(fromKeyboard) focusPigment();
});
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey) && ['u','z'].includes(e.key) && !document.querySelector('dialog[open]')) {
    e.preventDefault();
    undo();
  }
});
render();
if(new URLSearchParams(location.search).get('mode')==='daily') void enterDaily();
