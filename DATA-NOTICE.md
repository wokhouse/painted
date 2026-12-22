# Paint data and licence

Painted uses Kimera acrylic reflectance measurements by **miciwan**,
from [PaintMixing](https://github.com/miciwan/PaintMixing/tree/d14a2d10f72c78f8338e2bb5a34773affb377796),
revision `d14a2d10f72c78f8338e2bb5a34773affb377796`.
The measurements and Painted’s adaptations of them use
[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).
Keep this credit, the source, the licence link and a record of changes when you share the data.
The MIT licence for game code does not replace the data licence.

In [“License and image credits”](https://github.com/miciwan/PaintMixing/blob/d14a2d10f72c78f8338e2bb5a34773affb377796/README.md#L456-L458),
the author states that “all the data in the depot are licensed under Creative Commons BY 4.0”.
This project uses only the two data files below, not the online mixer or its assets.

## Source files and SHA-256

The source distribution includes byte-for-byte copies in `data/kimera/`.

- [data/masstone.json](https://raw.githubusercontent.com/miciwan/PaintMixing/d14a2d10f72c78f8338e2bb5a34773affb377796/data/masstone.json), 13 paints straight from the bottle:
  `af7fc06b7e0d308b5199cf454c22291d9e640717563f4c4cf374f01e2ef8adc3`
- [data/mix1.json](https://raw.githubusercontent.com/miciwan/PaintMixing/d14a2d10f72c78f8338e2bb5a34773affb377796/data/mix1.json), 12 tints with white:
  `7c57c731080870ed15b893b1efa5552c5f2440def9497fa917474367489fc38d`
- [Upstream README](https://raw.githubusercontent.com/miciwan/PaintMixing/d14a2d10f72c78f8338e2bb5a34773affb377796/README.md), licence and methods, for reference:
  `0b514335a6accbcd984e779d295867756d1b5b195466628b087c23aa37e44e58`

## How Painted adapts the measurements

`tools/kimera.mjs` checks both JSON digests. It averages three readings per patch
and converts percentages to fractions. Each reading has 170 samples from
381.2148 to 719.8746 nm. Linear interpolation gives 38 bands from 380 to
750 nm in 10 nm steps. Outside the measured range, the nearest endpoint applies.

At each band, the model uses `q(R) = (1-R)²/(2R)` for reflectance `R`.
White sets the relative scale: `S_w = 1`, `K_w = q(white)`.
For each other paint, `n` is the ratio of white mass to paint mass from
`components` in the tint file. The two-constant Kubelka–Munk fit gives
`S = n × (K_w - q(tint)) / (q(tint) - q(paint))` and `K = S × q(paint)`.
All bands must give positive, finite values. Black uses the same fit as every other paint.
The model uses the measured reflectance directly, without a surface correction.

This is an approximation. One white tint per paint determines the fit.
Reproducing those patches checks the calculation, not the accuracy of other physical mixtures.
The author reports incomplete opacity on some yellow samples.
Independent weighed mixtures would be needed to measure prediction error.

## Rack recipes

The IDs keep the game API stable. They are aliases, not claims about a paint’s
chemical composition. Each recipe gives parts by mass, using the source names.
Painted divides both coefficient sums by the total mass so each daub adds one drop.

| ID | In the game | Kimera recipe |
| --- | --- | --- |
| `cadyellow` | cold yellow | cold yellow |
| `cadorange` | orange tint | 1 orange + 2 white |
| `cadred` | red | red |
| `processmagenta` | magenta tint | 1 magenta + 2 white |
| `cobaltviolet` | violet tint | 1 violet + 4 white |
| `ultramarine` | blue red shade | blue red shade |
| `cobaltblue` | blue green tint | 1 blue green shade + 3 white |
| `processcyan` | lagoon mix | 1 blue green shade + 1 green + 16 white |
| `sapgreen` | leaf mix | 1 green + 5 cold yellow + 1 white |
| `phalogreen` | green tint | 2 green + 1 white |
| `burntsienna` | oxide mix | 1 red oxide + 5 yellow oxide |
| `titaniumwhite` | white | white |
| `ivoryblack` | black | black |
| `rose` | rose tint | 1 magenta + 20 white |

The engine also accepts the 13 source names and three data-only aliases:
`hansayellow` means warm yellow, `quimageenta` means magenta and `phthaloblue`
means blue green shade. The dock does not list these as additional paints.

## Reproduce the browser data offline

From the repository root, run `node tools/paint-data.mjs --check` to check
the inputs and compare the entire generated `data/pigment-ks.js` byte for byte.
Use `node tools/paint-data.mjs --write` to regenerate it.
Then run `node tools/release.mjs --write` to refresh both page versions.

`tools/display-fit.mjs` fits five bands and a bias to the engine’s display RGB
in linear light. It tries one band from each of five wavelength ranges.
The fit uses single daubs, pairs and equal-mass triples. It excludes recipes
containing any of ten test pairs. Those checks compare the preview to the
engine, not to physical paint.

`tools/paint-data.mjs` selects 351 recipes by spacing their display colours
in OKLab. It combines original waterfront and colour words for the chip names.
Each chip uses two, three or four distinct daubs. The count describes its
recipe, not the minimum needed for a similar shade. At play time the game
can vary the weights in whole drops. It displays and scores the resulting mix.

## Daily assignments

`data/daily-1.js` contains 1,000 unnamed mixes derived from the same Kimera
measurements under CC BY 4.0. `node tools/daily-deck.mjs --check` reproduces
the file offline. It enumerates two to four distinct dock paints and up to
eight whole drops, removes equivalent ratios and duplicate display hexes,
and spaces the colors at least 0.02 apart in OKLab, including from the dock.
The seeded shuffle (20261221) separates adjacent hue and lightness bands
and recipe sizes. The stored hex and recipe, not a live search, set the target.

Row one is 2026-12-21 UTC. Each subsequent row is the next UTC date.
Never regenerate a published edition in place. To extend, freeze a separate
1,000-row file, include it in the Pages package and append it to `editions`
in `daily.js` **before** its block starts. The second block starts on
2029-09-16 UTC. Without an extension, the first edition repeats. If a block
has already started that way, keep its slot pointing at edition one forever.
The fixed block size keeps earlier assignments independent of library growth.
