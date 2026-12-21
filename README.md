# wet paint

[Play wet paint](https://wokhouse.github.io/wet-paint/).

Match the color on the card. Tap a pigment to add paint. Drag the knife
through paint to mix it, or start on bare glass to scrape it into a pile.
Halve keeps the color but makes the next drop count for more.

Submit shows your score and the target recipe. The game has 351 original
paint chips. Each target has a recipe you can make with whole drops.
New color skips a target without changing
your score or advancing the round.

## Run locally

Use a browser with WebGL 2 and support for rendering to half-float textures.
Serve the files over HTTP from the project root. You do not need a build step.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open the server address in your browser. Open `gallery.html` at the same
address to see the palette and controls in isolation.

## How the paint works

The game uses the Kubelka–Munk model to mix paint by mass. It adds the
absorption and scattering of each pigment separately at each wavelength.
CIEDE2000 measures the color difference between your mix and the target.
A smaller difference gives you a higher score.

The preview uses five wavelengths on a 64 × 64 grid. Each stroke moves paint
and mixes adjacent pigments. When you submit, the paint settles to the
full spectral result and keeps the ridges from your strokes.

See the [paint data and attribution](DATA-NOTICE.md), [game license](LICENSE)
and [third-party notices](THIRD-PARTY.md).

## Check a change

Use Node 24 and Python 3.12. For browser tests, install the pinned packages
in a virtual environment. On Linux, use `playwright install --with-deps`
if you also need system libraries.

```sh
npm ci --ignore-scripts --no-audit
npm run typecheck
node --test tests/*.test.mjs
node tools/paint-data.mjs --check
node tools/release.mjs --check

python -m pip install playwright==1.66.1 pillow==13.0.0
python -m playwright install chromium webkit
python tests/browser.py
python tests/browser.py --webkit
bash tests/smoke.sh
```

The browser tests start a loopback server on port 8666. The smoke test uses
port 8655. Set `WET_PAINT_TEST_PORT` to use another free port. For the smoke
test, set `CH` to the `chrome-headless-shell` executable if the script cannot
find a single Linux installation. Full Chrome changes the viewport size.

## Package the site

Keep module imports relative and unversioned. After you change HTML, CSS or
JavaScript, refresh both pages and commit them with the change:

```sh
node tools/release.mjs --write
node tools/release.mjs --check
```

Both pages share a version based on the HTML, stylesheets and static module
imports. The tool does not follow dynamic imports or CSS `@import` rules.

Run `bash tools/stage-pages.sh site` to copy the site and notices from `HEAD`
into a new directory. Check redistribution rights for all files and history
before you publish. Pages requires passing checks on `main` and the repository
variable `PAGES_DATA_CLEARED` set to `true`. The gate does not prevent a
source upload.
