import assert from 'node:assert/strict';
import { test } from 'node:test';

async function geometry() {
  const file = new URL('../knife.js', import.meta.url);
  const { knifeGeometry } = await import(file).catch(error => {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url === file.href) {
      assert.fail('the single-body knife geometry is missing');
    }
    throw error;
  });
  return knifeGeometry();
}

test('the knife is one closed, outward-facing surface with no loose vertices or seams', async () => {
  const g = await geometry();
  const { position, normal } = g.attributes;
  const index = g.index.array;
  const edges = new Map();
  const neighbors = Array.from({ length: position.count }, () => []);
  let volume = 0;
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    const ax = position.getX(a), ay = position.getY(a), az = position.getZ(a);
    const bx = position.getX(b), by = position.getY(b), bz = position.getZ(b);
    const cx = position.getX(c), cy = position.getY(c), cz = position.getZ(c);
    const nx = (by-ay)*(cz-az)-(bz-az)*(cy-ay);
    const ny = (bz-az)*(cx-ax)-(bx-ax)*(cz-az);
    const nz = (bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    assert.ok(Math.hypot(nx, ny, nz) > 1e-6, 'degenerate triangle');
    assert.ok(nx*normal.getX(a)+ny*normal.getY(a)+nz*normal.getZ(a) > 0, 'inverted surface normal');
    volume += (ax*nx+ay*ny+az*nz)/6;
    for (const [j, k] of [[a,b], [b,c], [c,a]]) {
      const key = `${Math.min(j,k)}:${Math.max(j,k)}`;
      const edge = edges.get(key) ?? [0,0];
      edge[0]++;
      edge[1] += Math.sign(k-j);
      edges.set(key, edge);
      neighbors[j].push(k);
      neighbors[k].push(j);
    }
  }
  assert.ok(volume > 0);
  assert.ok([...edges.values()].every(([count,winding]) => count === 2 && winding === 0));
  const visited = new Set([0]);
  for (const i of visited) for (const j of neighbors[i]) visited.add(j);
  assert.equal(visited.size, position.count);
  assert.equal(g.groups.length, 0);
});

test('the knife keeps the tip at the contact origin, with a thin blade and raised grip', async () => {
  const g = await geometry();
  g.computeBoundingBox();
  const {min,max} = g.boundingBox;
  const {position} = g.attributes;
  assert.ok(position.array.every(Number.isFinite));
  const cross = g.attributes.glassCross;
  assert.equal(cross.count, position.count);
  assert.ok(cross.array.every(v=>Number.isFinite(v) && Math.abs(v)<=1));
  assert.equal(cross.getX(0),0);
  assert.equal(min.x, 0);
  assert.ok(max.x >= 40 && max.x <= 50);
  const band = (start,end) => Array.from({length:position.count},(_,i)=>i)
    .filter(i=>position.getX(i)>=start && position.getX(i)<=end);
  const thickness = ids => Math.max(...ids.map(i=>position.getZ(i)))-Math.min(...ids.map(i=>position.getZ(i)));
  const tip = band(0,0);
  assert.equal(tip.length, 1);
  assert.equal(position.getY(tip[0]), 0);
  assert.equal(position.getZ(tip[0]), 0);
  assert.ok(thickness(band(4,12)) < 2);
  assert.ok(thickness(band(30,40)) > 3);
  assert.ok(Math.min(...band(30,40).map(i=>position.getZ(i))) > 1.5);
});

test('the blade widens toward its shoulder before a narrow, offset handle', async () => {
  const g = await geometry();
  const {position} = g.attributes;
  function section(x) {
    let front = -Infinity;
    for (let i = 0; i < position.count; i++) {
      if (position.getX(i) <= x) front = Math.max(front,position.getX(i));
    }
    const ys = [], zs = [];
    for (let i = 0; i < position.count; i++) {
      if (position.getX(i) === front) {
        ys.push(position.getY(i));
        zs.push(position.getZ(i));
      }
    }
    const min = Math.min(...ys), max = Math.max(...ys);
    return {x:front, width:max-min, center:(max+min)/2, height:(Math.min(...zs)+Math.max(...zs))/2};
  }
  const taper = section(6), shoulder = section(20);
  assert.ok(shoulder.width > 10 && shoulder.width > 2*taper.width, 'blade must broaden toward the heel');
  // The lateral offset peaks where the neck hands off to the grip.
  const stations = [...new Set(Array.from({length:position.count},(_,i)=>position.getX(i)))];
  const centers = stations.map(section);
  const foot = section(24), crown = centers.reduce((a,b)=>a.center>b.center ? a : b);
  const rise = Math.hypot(crown.center-foot.center,crown.height-foot.height);
  assert.ok(rise/(crown.x-foot.x) < .88, 'the neck should lean toward the grip');
  function arc(points) {
    return points.slice(1).reduce((sum,p,i)=>{
      const a = points[i];
      return sum + Math.hypot(p.x-a.x,p.center-a.center,p.height-a.height);
    },0);
  }
  const neck = arc(centers.filter(p=>p.x>=foot.x && p.x<=crown.x));
  const grip = arc(centers.filter(p=>p.x>=crown.x));
  assert.ok(neck > 4.9 && neck < 5.7, `expected about half the old neck length, got ${neck}`);
  assert.ok(grip/neck > 3.79 && grip/neck < 3.85, `expected a 50% longer grip, got a ${grip/neck}× grip`);
  assert.ok(crown.width < shoulder.width/3 && section(crown.x+5).width < shoulder.width/3);
  assert.ok(crown.center-shoulder.center > 2.8, 'missing offset in the silhouette');
  const transition = section(crown.x+1.5);
  assert.ok(crown.center-transition.center > .08 && crown.center-transition.center < .35,
    'the transition should turn gently back from the neck into the grip');
});

test('the paint film uses only the glass blade underside', async () => {
  const { knifeSoleGeometry, bladeFilmBox } = await import('../knife.js');
  assert.equal(typeof knifeSoleGeometry,'function','missing a separate underside for pigment');
  const body = await geometry();
  const film = knifeSoleGeometry(body);
  const {position} = body.attributes;
  const bounds = new Map();
  for(let i=0;i<position.count;i++) {
    const x=position.getX(i), z=position.getZ(i), [lo,hi]=bounds.get(x) ?? [Infinity,-Infinity];
    bounds.set(x,[Math.min(z,lo),Math.max(z,hi)]);
  }
  assert.equal(film.attributes.position,position,'film must conform to the glass mesh');
  assert.ok(film.index.count > 1000,'underside is empty or too sparse');
  let bottom=0;
  for(const i of film.index.array) {
    const x=position.getX(i), z=position.getZ(i), [lo,hi]=bounds.get(x);
    assert.ok(x<=bladeFilmBox.length,'film reaches the neck or grip');
    assert.ok(z<=(lo+hi)/2+1e-6,'film covers a top-face vertex');
    if(z<(lo+hi)/2-.1) bottom++;
  }
  assert.ok(bottom>100,'film must include the bottom face, not just the rim');
});
