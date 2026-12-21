// Physics checks use displayed colours for painter judgements and scoring.
import * as g from '../engine.js';
import * as SP from '../vendor/spectral.js';
import { heldOut } from '../tools/display-fit.mjs';
import { PIGMENTS } from '../data/pigment-ks.js';
import { displayBands, displayFit } from '../vendor/fluid-core.js';

let fails = 0;
function check(name, pass, detail) {
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
  if (!pass) fails++;
}
const hex = (...parts) => g.hexOf(parts);
check('14 unique paints with spectral coefficients and matching swatches',
  Object.keys(g.PAINT_BY_ID).length === 14 && g.PAINTS.length === 14 &&
  g.PAINTS.every(({id,hex}) => g.hexOf([[id,1]]) === hex &&
    ['k','s'].every(key => PIGMENTS[id][key].length === 38 &&
      PIGMENTS[id][key].every(v => Number.isFinite(v) && v >= 0))));
check('black and a distinct light rose are available as single squeezes',
  g.PAINT_BY_ID.ivoryblack?.hex === '#323130' && g.PAINT_BY_ID.rose?.hex === '#E5A1D3' &&
  g.PAINTS.every(p=>p.id==='rose' || g.deOfColors(g.paintColor(p.hex),g.paintColor('#E5A1D3'))>=20));
check('a rose squeeze adds one drop of premixed paint by mass',
  hex(['rose',1],['ivoryblack',1]) === hex(['magenta',1/21],['white',20/21],['black',1]));
check('empty or nonpositive mass has no colour', g.colorOf([]) === null &&
  g.colorOf([['cadred',0]]) === null && g.colorOf([['cadred',-1]]) === null);
check('scale, order and zero mass leave the mix unchanged',
  hex(['ultramarine',.5],['cadred',0],['cadyellow',.5]) === hex(['cadyellow',1],['ultramarine',1]));

function anchor(a,m,b,n,expected,test) {
  const h = hex([a,m],[b,n]);
  const color = new SP.Color(h);
  const [L,C,H] = color.OKLCh;
  check(`${m} ${a} + ${n} ${b}`, h===expected && test(H,C,L,color.luminance),
    `${h} h=${H.toFixed(0)}° C=${C.toFixed(3)}`);
}
const hue = (min,max,floor) => (h,c)=>h>min && h<max && c>floor;
// Model regression values, not separate physical measurements.
anchor('cadyellow',1,'cobaltblue',1,'#589964',hue(140,160,.09));
anchor('cadyellow',3,'cobaltblue',1,'#88A849',hue(115,135,.11));
anchor('cadyellow',1,'cobaltblue',3,'#279182',hue(170,190,.08));
anchor('cadyellow',1,'ultramarine',1,'#445148',hue(145,165,.02));
anchor('cadyellow',3,'ultramarine',1,'#606D45',hue(110,140,.05));
anchor('cadyellow',1,'phthaloblue',1,'#3B5548',hue(150,175,.03));
anchor('cadyellow',1,'phalogreen',1,'#4D914D',hue(135,155,.11));
anchor('cadred',1,'cadyellow',1,'#D14434',hue(25,40,.16));
anchor('cadred',1,'cadyellow',3,'#E06136',hue(32,50,.15));
anchor('processmagenta',3,'cobaltblue',1,'#715D9D',hue(285,310,.09));
anchor('cadred',1,'phthaloblue',1,'#3F3135',(h,c,l,y)=>c<.05 && y<.1);
anchor('cadred',1,'titaniumwhite',2,'#D45E77',(h,c,l)=>hue(0,20,.13)(h,c) && l>.6);
anchor('ivoryblack',8,'titaniumwhite',1,'#353435',(h,c,l,y)=>c<.01 && y<.04);
anchor('ivoryblack',1,'titaniumwhite',8,'#78818A',(h,c,l,y)=>c<.03 && y>.2 && y<.25);
anchor('ivoryblack',1,'titaniumwhite',1,'#44474C',(h,c,l)=>c<.02 && l>.35 && l<.45);
anchor('cadorange',1,'sapgreen',1,'#A48753',hue(70,90,.07));
anchor('cadorange',1,'phalogreen',1,'#4D6F64',hue(160,180,.04));
const blackRamp=[0,1,2,4,8].map(n=>g.paintColor(hex(['titaniumwhite',1],['ivoryblack',n])).luminance);
check('adding successive black drops progressively darkens white',
  blackRamp.slice(1).every((l,i)=>l<blackRamp[i]) && blackRamp.at(-1)>g.paintColor(g.PAINT_BY_ID.ivoryblack.hex).luminance);
anchor('burntsienna',1,'ultramarine',1,'#363D43',(h,c,l,y)=>c<.04 && y<.1);
anchor('sapgreen',1,'titaniumwhite',3,'#A0D990',hue(130,150,.1));
anchor('processcyan',1,'cadyellow',1,'#8CBC60',hue(120,145,.12));
anchor('processmagenta',1,'ultramarine',1,'#34457F',hue(255,285,.09));
anchor('processcyan',1,'processmagenta',1,'#806EA8',hue(285,310,.08));

// Check the shader's five-band approximation independently of lighting.
// Same linear sRGB to XYZ (D65) conversion as the display fit.
function displayColor(color) {
  const features = [...displayBands.map(i=>color.R[i]),1];
  const [r,g,b] = [0,1,2].map(j=>Math.max(0,Math.min(1,
    features.reduce((sum,x,i)=>sum+x*displayFit[i][j],0))));
  return { XYZ: [
    .4123908*r + .3575843*g + .1804808*b,
    .2126390*r + .7151687*g + .0721923*b,
    .0193308*r + .1191948*g + .9505322*b
  ] };
}
// Compare the unlit preview to the same gamut-mapped hex used for scoring.
for (const [a,b] of heldOut) {
  const errors = [3,1,1/3].map(m => {
    const exact = g.colorOf([[a,m],[b,1]]);
    return g.deOfColors(g.paintColor(exact.toString()),displayColor(exact));
  });
  check(`held-out ${a} + ${b} at 3:1, 1:1, 1:3`, Math.max(...errors)<3,
    `ΔE00 ${errors.map(e=>e.toFixed(2)).join(', ')}`);
}
let seed = 127;
function random() {
  seed = (Math.imul(seed,1664525)+1013904223)>>>0;
  return seed/2**32;
}
const errors = Array.from({length:500},(_,i)=>{
  const paints = [...g.PAINTS];
  const recipe = Array.from({length:2+i%3},()=>
    [paints.splice(Math.floor(random()*paints.length),1)[0].id,1+Math.floor(4*random())]);
  const exact = g.colorOf(recipe);
  return g.deOfColors(exact,displayColor(exact));
}).sort((a,b)=>a-b);
const mean = errors.reduce((a,b)=>a+b)/errors.length;
const p95 = errors[474];
check('five-band display vs 38-band engine over 500 recipes', mean<3 && p95<8,
  `ΔE00 mean=${mean.toFixed(2)} p95=${p95.toFixed(2)} max=${errors.at(-1).toFixed(2)}`);

// dE00 sanity: self=0, black vs white huge
check('dE00(x,x)=0', g.deltaE00(g.labOf(new SP.Color('#123456')), g.labOf(new SP.Color('#123456'))) < 1e-9);
const bw = g.deltaE00(g.labOf(new SP.Color('#000000')), g.labOf(new SP.Color('#ffffff')));
check('dE00(black,white) ~ 100', bw > 95 && bw < 105, `dE=${bw.toFixed(1)}`);

// score mapping
check('score: dE0 -> 100, dE 40 -> 0, monotonic',
  g.scoreFor(0) === 100 && g.scoreFor(1.1) === 100 && g.scoreFor(40) === 0 &&
  g.scoreFor(3) > g.scoreFor(10));

// target round-trip: matching the recipe reproduces the displayed target
let worstRT = 0;
for (let i = 0; i < 40; i++) {
  const t = g.makeTarget(1 + (i % 6), random);
  const reproduced = g.hexOf(t.recipe);
  const dE = g.deltaE00(g.labOf(new SP.Color(t.hex)), g.labOf(new SP.Color(reproduced)));
  worstRT = Math.max(worstRT, dE);
}
check('target round-trip (recipe -> same displayed color)', worstRT < 1.0, `worst ΔE00=${worstRT.toFixed(2)}`);

// Exercise every catalog entry with a deterministic midpoint jitter.
const swatches = new Map(), ingredients = new Set();
let ramp = true, reachable = true;
const sizes = Object.fromEntries([2,3,4].map(k=>[k,Object.keys(g.catalog[k]).length]));
for (const [round,count] of [[1,2],[2,3],[3,3],[4,4],[50,4]]) {
  for (let i = 0; i < sizes[count]; i++) {
    const draws = [(i+.5)/sizes[count],.5,.5];
    const t = g.makeTarget(round, () => draws.shift());
    swatches.set(t.name,t.hex);
    t.recipe.forEach(([id])=>ingredients.add(id));
    ramp &&= t.difficulty === count && t.recipe.length === count &&
      new Set(t.recipe.map(([id]) => id)).size === count;
    reachable &&= t.recipe.every(([id,m]) => g.PAINT_BY_ID[id] && Number.isInteger(m) && m > 0) &&
      t.recipe.reduce((sum,[,m]) => sum+m,0) <= 16 && g.hexOf(t.recipe) === t.hex;
  }
}
const totalTargets = sizes[2] + sizes[3] + sizes[4];
check('catalog has ' + totalTargets + ' distinct names and midpoint shades',
  swatches.size === totalTargets && new Set(swatches.values()).size === totalTargets, `names=${swatches.size} shades=${new Set(swatches.values()).size}`);
check('all rack paints are used and all midpoint chips match their recipes',
  ingredients.size === g.PAINTS.length && sizes[2] === 111 && sizes[3] === 120 && sizes[4] === 120 &&
  Object.values(g.catalog).every(group=>Object.entries(group).every(([name,base])=>
    name.length <= 18 && swatches.get(name) === base)));
check('difficulty ramps from two to three to four distinct pigments', ramp);
check('catalog uses reproducible whole-drop recipes', reachable);
const pick = (value,previous) => {
  const draws = [0,value,.5];
  return g.makeTarget(1, () => draws.shift(), previous);
};
const cool = pick(.1), warm = pick(.9), skipped = pick(.1,cool);
check('injected randomness is deterministic', JSON.stringify(cool) === JSON.stringify(pick(.1)));
check('variation keeps the swatch but changes its shade', cool.name === warm.name && cool.hex !== warm.hex);
check('skip changes the target even with repeated draws', skipped.name !== cool.name && skipped.hex !== cool.hex);

// The app passes the last ten names so New colour never repeats them.
const seenNames = [], draws8 = [];
for (let i = 0; i < 8; i++) {
  const draws = [0, .3, .6];
  const t = g.makeTarget(1, () => draws.shift(), draws8.at(-1), seenNames);
  seenNames.push(t.name);
  draws8.push(t);
}
check('recent targets never repeat within ten presses',
  new Set(draws8.map(t => t.name)).size === 8, draws8.map(t => t.name).join(', '));


// Compare pigment mixing with a naive average of the display bytes.
const yb = hex(['cadyellow',1],['ultramarine',1]);
const rgb = id => g.paintColor(g.PAINT_BY_ID[id].hex).sRGB;
const ybRGB = new SP.Color(rgb('cadyellow').map((c,i)=>Math.round((c+rgb('ultramarine')[i])/2))).toString();
check('yellow+ultramarine diverges hard from RGB average',
  g.deltaE00(g.labOf(new SP.Color(yb)), g.labOf(new SP.Color(ybRGB))) > 15,
  `game says ${yb}, RGB soup would say ${ybRGB}`);

// discarding half then adding the same paint shifts the mix MORE than
// adding without halving (the mechanic exists)
const a = hex(['cadyellow', 1], ['ultramarine', 1]);
const b = hex(['cadyellow', 1], ['ultramarine', 1], ['cadyellow', 1]);
const c = hex(['cadyellow', 0.5], ['ultramarine', 0.5], ['cadyellow', 1]); // after halving
const dAB = g.deltaE00(g.labOf(new SP.Color(a)), g.labOf(new SP.Color(b)));
const dAC = g.deltaE00(g.labOf(new SP.Color(a)), g.labOf(new SP.Color(c)));
check('discard-half makes the next squeeze hit harder', dAC > dAB * 1.5,
  `dE no-half=${dAB.toFixed(1)} dE after-half=${dAC.toFixed(1)}`);

console.log(fails ? `\n${fails} FAILURES` : '\nall physics checks passed');
process.exit(fails ? 1 : 0);
