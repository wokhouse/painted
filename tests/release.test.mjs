import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../tools/release.mjs', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'wet-paint-release-'));
const read = path => readFileSync(join(root, path), 'utf8');
const put = (path, text) => writeFileSync(join(root, path), text);
const pages = () => [read('index.html'), read('gallery.html')];

function run(mode, error) {
  const result = spawnSync(process.execPath, [script, mode], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, error ? 1 : 0, result.stderr);
  if (error) assert.match(result.stderr, error);
}

try {
  for (const file of ['index.html', 'gallery.html']) copyFileSync(new URL(`../${file}`, import.meta.url), join(root, file));
  mkdirSync(join(root, 'vendor'));
  put('style.css', 'body {}');
  put('gallery.css', 'main {}');
  put('app.js', `import './scene.js';`);
  put('scene.js', `export * from './vendor/fluid-core.js';`);
  put('vendor/fluid-core.js', `import '../shared.js';`);
  put('gallery.js', `import './shared.js';`);
  put('shared.js', `throw Error('never execute browser code');`);
  run('--write');
  run('--check');
  const clean = pages();
  const version = clean[0].match(/app\.js\?v=(\w+)/)[1];
  for (const [i, assets] of [
    ['style.css', 'app.js', 'scene.js', 'vendor/fluid-core.js', 'shared.js'],
    ['style.css', 'gallery.css', 'gallery.js', 'shared.js']
  ].entries()) {
    const urls = [...clean[i].matchAll(/"\.\/([^"?]+)\?v=([^"]*)"/g)];
    assert.deepEqual(urls.map(m => m[1]).sort(), assets.sort());
    for (const url of urls) assert.equal(url[2], version);
  }

  for (const [i, before, after] of [
    [0, `scene.js?v=${version}`, 'scene.js?v=old'],
    [1, `shared.js?v=${version}`, 'shared.js'],
    [1, `gallery.css?v=${version}`, 'gallery.css'],
    [0, `app.js?v=${version}`, 'app.js'],
    [0, /^.*vendor\/fluid-core\.js.*\n/m, '']
  ]) {
    const page = i ? 'gallery.html' : 'index.html';
    const broken = clean[i].replace(before, after);
    assert.notEqual(broken, clean[i]);
    put(page, broken);
    run('--check', new RegExp(page));
    assert.equal(read(page), broken, 'check must not repair the page');
    run('--write');
    assert.deepEqual(pages(), clean);
  }
  console.log('stale, unversioned and missing URLs rejected; repairs byte-identical');

  put('shared.js', `import './new.js';`);
  run('--write', /new\.js/);
  assert.deepEqual(pages(), clean);
  put('new.js', '');
  run('--check', /index\.html/);
  run('--write');
  for (const page of pages()) {
    assert.ok(page.includes('"./new.js": "./new.js?v='));
    assert.ok(!page.includes(`?v=${version}`));
  }
  for (const file of ['new.js', 'gallery.css']) {
    const previous = pages();
    put(file, '/* content change only */');
    run('--check', /index\.html[\s\S]*gallery\.html/);
    assert.deepEqual(pages(), previous);
    run('--write');
    run('--check');
  }
  console.log('new imports and stale JS or CSS content detected on both pages');

  put('new.js', `import './app.js';`);
  run('--write');
  assert.ok(read('index.html').includes('"./app.js": "./app.js?v='), 'back edge to the entry must also be versioned');
  put('new.js', `import './shared.js?v=old';`);
  run('--check', /shared\.js\?v=old/);
  put('new.js', '');
  put('gallery.html', read('gallery.html').replace('<!-- /release -->', ''));
  const damaged = pages();
  run('--write', /gallery\.html/);
  assert.deepEqual(pages(), damaged, 'invalid markup must not cause a partial release');
} finally {
  rmSync(root, { recursive: true, force: true });
}
