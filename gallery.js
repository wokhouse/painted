// Render the game components in isolation, with a 3D glass palette.
import * as THREE from './vendor/three/three.module.js';
import { aeroSky, airbrush, environment } from './scenery.js';
import { paletteGlass } from './glass.js';
import { bottles } from './bottles.js';
import { colorCard } from './target-card.js';
import { PAINT_BY_ID, makeTarget, hexOf, paintColor, deOfColors, scoreFor } from './engine.js';

const $ = id => document.getElementById(id);
const canvas = $('backdrop');
const mobile = matchMedia('(pointer: coarse), (max-width: 820px)').matches;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.transmissionResolutionScale = mobile ? .5 : 1;

const scene = new THREE.Scene();
const source = environment();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromEquirectangular(source).texture;
scene.environmentIntensity = 1.45;
source.dispose();
pmrem.dispose();

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2200);
camera.position.z = 1000;
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(-4, 7, 5);
const sky = new THREE.Mesh(new THREE.PlaneGeometry(), aeroSky());
sky.position.z = -300;
scene.add(sky, sun);

const ui = new THREE.Group();
scene.add(ui);

function extrude(path, material, depth, bevel) {
  return new THREE.Mesh(new THREE.ExtrudeGeometry(path, {
    depth, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 12, curveSegments: 20
  }), material);
}

const base = new THREE.Euler(.23, -.20, .083);

function disposeGroup(group) {
  group.removeFromParent();
  group.traverse(o => {
    o.geometry?.dispose();
    o.material?.dispose();
  });
}

function disableDispersion(group) {
  group.traverse(({ material }) => {
    if (material?.transmission) material.dispersion = 0;
  });
}

let width = innerWidth, height = innerHeight;
let dirty = true, layoutChanged = true, lowQuality = false;

const slabSlot = $('slab');
let slab = null, slabW = 0, slabH = 0;

function paletteBoard(w, h) {
  const board = new THREE.Group();
  const { outline, bevel, material, shadow } = paletteGlass(w, h, scene.environment);
  board.add(extrude(outline, material, .8, bevel), shadow);
  return board;
}

function layoutSlab() {
  const rect = slabSlot.getBoundingClientRect();
  const visible = rect.bottom > -80 && rect.top < height + 80;
  if (!visible) { if (slab) slab.visible = false; return; }
  const ratio = THREE.MathUtils.clamp(rect.width / rect.height, .86, 1.55);
  const w = 100, h = 100 / ratio;
  if (!slab || slabW !== w || slabH !== h) {
    if (slab) disposeGroup(slab);
    slab = paletteBoard(w, h);
    slabW = w; slabH = h;
    if (lowQuality) disableDispersion(slab);
    ui.add(slab);
  }
  const unit = Math.min(rect.width / (w + 12), rect.height / (h + 14));
  slab.visible = true;
  slab.scale.setScalar(unit);
  slab.position.set(rect.left + rect.width / 2 - width / 2, height / 2 - rect.top - rect.height / 2, 0);
  slab.rotation.copy(base);
  slab.traverse(({ material }) => {
    if (!material?.transmission) return;
    material.userData.distance ??= material.attenuationDistance;
    material.attenuationDistance = material.userData.distance * unit;
  });
}

function layout() {
  layoutSlab();
  layoutChanged = false;
  dirty = true;
}

function fit() {
  width = innerWidth; height = innerHeight;
  renderer.setSize(width, height, false);
  Object.assign(camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 });
  camera.updateProjectionMatrix();
  sky.scale.set(width, height, 1);
  const wash = sky.material.uniforms.wash;
  wash.value?.dispose();
  wash.value = airbrush(width, height,
    { left: width * .08, top: height * .80, width: width * .5, height: 56 },
    { left: width * .10, top: height * .20, width: width * .80, height: height * .60 });
  layoutChanged = true;
  dirty = true;
}

function frame() {
  if (layoutChanged) layout();
  if (dirty) {
    dirty = false;
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- demo state
const demo = makeTarget(2, () => .5);
const mix = hexOf([...demo.recipe, ['titaniumwhite', 1]]);
const delta = deOfColors(paintColor(demo.hex), paintColor(mix));
const score = scoreFor(delta);

colorCard($('targetCard'), demo.hex);
$('targetLabel').textContent = demo.name;
$('targetCode').textContent = 'WP 5893';
const gauge = $('gauge');
gauge.style.setProperty('--score', score + '%');
$('score').textContent = score;
$('goal').style.background = demo.hex;
$('match').style.background = mix;
$('goal').nextElementSibling.textContent = demo.hex;
$('match').nextElementSibling.textContent = mix;
$('difference').textContent = 'Color difference · ΔE₀₀ = ' + delta.toFixed(2);
$('recipe').replaceChildren(...demo.recipe.map(([id, mass]) => {
  const item = document.createElement('span');
  const chip = document.createElement('i');
  chip.style.background = PAINT_BY_ID[id].hex;
  item.append(chip, mass + ' × ' + PAINT_BY_ID[id].name);
  return item;
}));

document.querySelectorAll('.bead-stage .bead').forEach((bead, i) => {
  const id = ['processmagenta', 'cobaltblue', 'cadyellow'][i];
  bead.style.setProperty('--color', PAINT_BY_ID[id].hex);
});

bottles($('bottles'));
const scratch = document.createElement('div');
const all = bottles(scratch);
for (const id of ['cadyellow', 'cadred', 'cobaltblue', 'processcyan']) {
  const item = all.find(p => p.id === id);
  if (item) $('tiles').append(item.button);
}

// --------------------------------------------------------------------- wiring
fit();
addEventListener('resize', fit);
addEventListener('scroll', () => { layoutChanged = true; }, { passive: true });
new ResizeObserver(() => { layoutChanged = true; }).observe(document.querySelector('.gallery'));
document.fonts?.ready.then(() => { layoutChanged = true; });
requestAnimationFrame(frame);

// let a probe jump straight to a station: gallery.html?y=1200
const y = Number(new URLSearchParams(location.search).get('y'));
if (y) addEventListener('load', () => scrollTo(0, y));

window.GALLERY = { panels: () => 0, layout, state: () => ({ width, height, scrollY }) };
