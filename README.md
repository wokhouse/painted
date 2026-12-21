# painted

[Play painted](https://wokhouse.github.io/painted/).

Match the color on the card. Tap a pigment to add paint. Drag the knife
through the paint to mix it.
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
