import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const releaseFile = name => new URL(`../${name}`, import.meta.url);

for (const page of ['index.html', 'gallery.html']) {
  test(`${page} links the knife favicon`, () => {
    const html = readFileSync(releaseFile(page), 'utf8');
    const link = html.match(/<link rel="icon" type="image\/svg\+xml" href="(\.\/favicon\.svg)">/);
    assert.ok(link, 'the knife favicon is not linked');
    const icon = readFileSync(new URL(link[1],releaseFile(page)), 'utf8');
    assert.match(icon, /^<svg\b[^>]*viewBox="0 0 64 64"/);
  });

  test(`${page} uses the background-free favicon artwork in every heading`, () => {
    const html = readFileSync(releaseFile(page), 'utf8');
    const headings = [...html.matchAll(/<h1>(.*?)<\/h1>/gs)];
    assert.ok(headings.length);
    for (const [,heading] of headings) {
      assert.match(heading, /<img class="brand-mark" src="\.\/knife-mark\.svg" alt="">painted/);
    }
  });
}

test('the heading mark is the exact favicon without its tile', () => {
  const favicon = readFileSync(releaseFile('favicon.svg'), 'utf8');
  const bare = readFileSync(releaseFile('knife-mark.svg'), 'utf8');
  assert.equal(bare.trimEnd(), favicon.replace(/^  <rect[^\n]*\n/m, '').trimEnd());
});
