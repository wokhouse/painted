# painted

[Play painted](https://wokhouse.github.io/painted/).

Match the color on the card. Tap a pigment to add paint. Drag the knife
through the paint to mix it.
Halve keeps the color but makes the next drop count for more.

Submit shows your score and the target recipe. In **Free Play**, New color
skips a target without changing your score or advancing the round. There
are 351 original chips. You can make each one with whole drops.

The button in the center of the header shows your current mode. Tap it
to switch between **Free Play** and **Daily**. Refreshing keeps your mode.

**Daily** gives everyone the same color for each UTC date. Your device
clock picks the date when you open Daily. The color changes at midnight UTC,
but an open challenge keeps its date until you submit or leave. Switch to
Free Play and back for the new day. Free Play keeps its own round, best and
palette. Leaving Daily or reloading clears unsubmitted paint.

You can clear and undo until you submit. Only the first Daily score counts
in this browser on this site. Open Daily again to see it. Copy score shares
the date, score and a link to play Daily, without the color or recipe.
There’s no account or server check: clearing site
data or using another browser resets the limit. Changing the clock changes
which day you open.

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
