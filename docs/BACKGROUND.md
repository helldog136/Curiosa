# Page background: the description format

The site's background is set in **Settings → Appearance**. Three levels, from the simplest to the freest:

| Level | Where | For whom |
|---|---|---|
| **Colour glow** | the "Colour glow on the page background" list (+ fine settings in advanced mode: number of spots, size, size variation, maximum hue shift, intensity, layout) | everyone |
| **Background preset** | the "Page background" list: *Dawn glow*, *Fine grid* | everyone |
| **Custom description** | "Page background" → *Custom*, then the "Background description (JSON)" field | advanced mode |
| **Background image** | the "Background image" field (upload of a png, jpg, webp or gif file ≤ 5 MB) | everyone; it is placed **under** the other layers |

The glow, the presets, the custom description and the image **add up**: the image is the bottom layer, then the layers of the background, the glow being painted on the page itself.

The framework deliberately ships **neutral** presets only. The style of a site (its visual identity) is **site data**: you describe it in "Custom" or in the background image, it is part of the site's backup and is never shipped inside the framework.

## Why a format rather than CSS

The framework **accepts no raw CSS**: a background description is JSON, checked field by field, bounded, then translated into CSS by the framework. So nobody can break the site, slip code into it, or load anything other than an image. It is also a format that an AI assistant, a module or a theme can produce or change without risk.

## The format

A description is **a list of layers** (at most 6), from the lowest to the highest. You can also write `{ "layers": [ … ] }`. An omitted field takes its default value; an out-of-range value is brought back to the nearest limit; a structure error refuses the save with a precise message (nothing is saved then).

**Colours**: `"#rrggbb"` or a token of the site's theme — `accent`, `bg`, `fg`, `muted`, `surface`, `line`. With a token, the background **follows** the site's colours if you change them.
**Gradient stops** (`stops`, 2 to 6): `{ "color": …, "at": 0–100, "a": 0–100, "hue": -180–180 }` — `at` = position in %, `a` = opacity in %, `hue` = hue shift in degrees.
**All layers** accept `"opacity": 0–100` (100 by default).

| Type | What it draws | Fields (default values) |
|---|---|---|
| `linear` | linear gradient | `angle` 0–360 (180), `stops`; optional: `height` in rem 1–200 and `from` `top` / `bottom` (top): the gradient covers only that height from that edge (absent: the whole page) |
| `radial` | spot or radial gradient | `x`, `y` in % (50, 50); `w`, `h` in rem, 10–200 (60, 40); `stops` |
| `dots` | dot pattern | `color` (#ffffff), `size` = **radius** in px 1–12 (2), `gap` = step in px 8–80 (28), `stagger` (`false`), `side`, `span`, `edge` |
| `grid` | fine grid | `color` (fg), `gap` in px 16–160 (48), `opacity` (10), `side`, `span` |
| `stripes` | repeated lines | `angle` 0–360 (0 = horizontal lines, 90 = vertical), `pitch` = step in px 2–200 (4), `thickness` in px 1 to the pitch (1), `color` (fg), `a` = opacity of the colour in % (100), `opacity`, `side`, `span` |
| `spots` | glow of spots | `count` 1–8, `size` 30–120 (rem), `variance` 0–100, `hue` 0–180, `intensity` 5–50, `seed` 1–9999, `color` (`#rrggbb` or a token; absent = the accent) |
| `image` | a picture | `src` (an upload of the site `/uploads/…` or an address `https://…`), `fit` `cover` / `contain` / `tile` (cover), `position` (center) |

**Added after core 0.67.0**: `stripes` and the `height` / `from` fields of `linear` are new. An older core refuses a background that contains `stripes` (unknown type) and ignores `height` and `from`: a person's own background should use them only once the site runs a core that has them. A layer without these fields is exactly what it always was.

**Staggering** (`dots`): with `"stagger": true`, every other row of dots is shifted by half a step (halftone pattern); by default the dots form a regular grid.

**Fading** (`dots` and `grid`): `side` is `full` (everywhere, the default), `left`, `right`, `top` or `bottom`; with a side, the layer is full at the edge of that side and fades out completely at `span` % of the width (or of the height), 5–100. For dots, `"edge": "hard"` cuts the pattern sharply at `span` % instead of fading it (`"soft"`, the default).

## Examples

**A gradient and a dot pattern that fade out at the bottom of the page** (fixed colours, independent of the theme):

```json
[
  { "type": "linear", "angle": 180, "stops": [ { "color": "#10161c", "at": 0 }, { "color": "#1d2b3a", "at": 100 } ] },
  { "type": "dots", "color": "#ffffff", "size": 2, "gap": 30, "stagger": true, "opacity": 40, "side": "bottom", "span": 60 }
]
```

**Dawn glow: the accent rises from the bottom** (the *Dawn glow* preset):

```json
[
  { "type": "linear", "angle": 0, "stops": [ { "color": "accent", "at": 0, "a": 26 }, { "color": "accent", "at": 55, "a": 0 } ] },
  { "type": "radial", "x": 85, "y": 5, "w": 70, "h": 40, "stops": [ { "color": "accent", "hue": 40, "a": 16 }, { "color": "accent", "hue": 40, "at": 100, "a": 0 } ] }
]
```

**Spots of varied colours** (five spots of different sizes and hues around the accent):

```json
[ { "type": "spots", "count": 5, "size": 55, "variance": 50, "hue": 60, "intensity": 26, "seed": 12 } ]
```

**A drawing of your own**: upload the picture in "Background image", or reference it in a layer:

```json
[ { "type": "image", "src": "/uploads/<uploaded file>.webp", "fit": "cover", "position": "top" } ]
```

**Fine lines and a gradient over the first 26 rem**:

```json
[
  { "type": "linear", "angle": 180, "height": 26, "stops": [ { "color": "accent", "at": 0, "a": 38 }, { "color": "accent", "at": 100, "a": 0 } ] },
  { "type": "stripes", "angle": 0, "pitch": 3, "thickness": 1, "color": "fg", "a": 3 }
]
```

## For a module or a theme

The background is the site setting `theme.bgCustom` (JSON text), `theme.bgPreset` (`none`, `dusk`, `grid`, `custom`) and `theme.bgImage`. The validation is done by `parseBackground` (`src/core/background.ts`), which never throws and returns `{ ok, layers }` or `{ ok: false, error }`.
A module reads the effective layers (and the skin's `pageBackground`) with `ctx.theme.background`: see [MODULES.md](MODULES.md), "Theme of the site". A skin describes the background its style sheet paints with the `pageBackground` key (same format, pictures `skin:images/…`): see [SKINS.md](SKINS.md) §5.2.
The background is drawn by fixed `.cbg > i` elements placed **behind** the content: it gets in the way of neither reading nor clicks.
