#!/usr/bin/env bash
# Package the verified, committed site, not the checkout or its local files.
set -euo pipefail
if [[ $# -ne 1 ]]; then
  printf 'usage: bash tools/stage-pages.sh NEW_OUTPUT_DIRECTORY\n' >&2
  exit 2
fi
output=$1
mkdir -- "$output"
repo=$(git rev-parse --show-toplevel)
files=(
  index.html gallery.html style.css gallery.css
  app.js bottles.js daily.js data/daily-1.js daub.js engine.js gallery.js glass.js knife.js paint.js palette.js
  scene.js scenery.js target-card.js tilt.js
  favicon.svg knife-mark.svg manifest.webmanifest icon-180.png icon-192.png icon-512.png
  data/pigment-ks.js vendor/fluid-core.js vendor/spectral.js vendor/LICENSE-spectral.txt
  vendor/fonts/OFL.txt
  vendor/fonts/nunito-{normal,italic}-{latin,latin-ext}.woff2
  vendor/three/three.core.js vendor/three/three.module.js vendor/three/LICENSE-three.txt
  LICENSE DATA-NOTICE.md THIRD-PARTY.md
)
git -C "$repo" archive --format=tar HEAD -- "${files[@]}" | tar -x -C "$output"
# Pages dereferences links. Require every entry, including notices, to be a file.
for file in "${files[@]}"; do
  if [[ ! -f "$output/$file" || -L "$output/$file" ]]; then
    printf 'Expected a regular file: %s\n' "$file" >&2
    exit 1
  fi
done
touch -- "$output/.nojekyll"
