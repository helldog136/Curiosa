# Fonts: choose, upload, understand

This page describes what the person who manages the site can do in **Appearance > My adjustments > Fonts**, and how the core does it.

## What the person sees

- **Two lists**: "Title font" and "Text font". Each has a live search, groups (System fonts, Sans-serif, Serif, Handwriting, Titles and posters, Monospace, Easy to read, My fonts), a preview of each name in its own font and a shared preview (a title, a paragraph, bold, italic).
- **Starting value: "The skin's own"**. Whoever touches nothing keeps exactly the appearance they had before.
- **A tip, never a block.** A font without a bold version, a poster or handwriting font chosen for the text, a monospace font for a long text: a "Tip" box says so. The chosen font is **always** applied.
- **Upload your own font**, in the "Fonts" section, under the two lists: each list ends with "Use my own font…", which opens the form in the same place (the file field has the focus). A `.woff2`, `.otf` or `.ttf` file (500 KB at most) and the mandatory box "I have the right to use this font"; the name is optional, under "More options". Uploaded fonts are in both lists, group "My fonts" first, with "Delete" on the row. A file that is too heavy: convert it to `.woff2` (lighter), with an online "ttf to woff2" converter or the `woff2_compress` command. From Settings, the link "Go to Appearance" leads to `#polices`.

Buttons (forms, menus) inherit the text font. The code keeps the skin's monospace font (`--sk-font-mono`): it is not offered here.

## The built-in library

Twenty free families (SIL Open Font License 1.1), shipped in the core's `fonts/` folder and listed in the release archive. Only families **without a reserved name** are in it (the reserved name of an OFL licence forbids calling a modified version of Lora "Lora"; subsetting a file is a modification).

| Group | Families |
|---|---|
| Sans-serif | Inter, DM Sans, Nunito, Work Sans |
| Serif | Bitter, Crimson Pro, Libre Baskerville, Cormorant Garamond |
| Handwriting | Kalam, Patrick Hand, Pacifico |
| Titles and posters | Bebas Neue, Oswald, Anton, Fredoka |
| Monospace | JetBrains Mono, IBM Plex Mono, Space Mono |
| Easy to read | Atkinson Hyperlegible, Lexend |

- **Files**: `fonts/files/<family>-<weight>-<latin|latin-ext>.woff2` (weights 400 and 700; 400 only for Pacifico, Patrick Hand, Bebas Neue, Anton), 72 files, 36 KB at most each, **1.2 MB in total** (of which 0.8 MB of latin). No italic: italic text is slanted by the browser.
- **Origin**: the files come from the `@fontsource/<family>` packages (version 5.3.0), themselves taken from Google Fonts, already split into latin and extended latin. `fonts/library.json` keeps the inventory (author, source, licence, size and SHA-256 fingerprint of each file); `fonts/LICENSES/` keeps the licence text of each family; `fonts/CREDITS.md` credits them.
- **Loaded only when a font is chosen**: the site's page writes `@font-face` rules only for the chosen fonts, with `unicode-range` (extended latin is downloaded only if a page needs it) and `font-display: swap`. The Appearance page loads the previews when a list is opened.

## Served by the site itself

`GET|HEAD /fonts/<file>.woff2`, two forms only:

- `/fonts/<family>-<weight>-<subset>.<10 characters of fingerprint>.woff2`: the library (the fingerprint must be the one of the inventory);
- `/fonts/u-<16 characters of fingerprint>.woff2`: an uploaded font (the name is the fingerprint of the content).

Headers: `Content-Type: font/woff2` (fixed, never guessed), `Cache-Control: public, max-age=31536000, immutable` (the address changes with the content), `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'`, `Cross-Origin-Resource-Policy: same-origin`. No other file of the folder is served. `fonts` is a reserved path (`RESERVED_PATHS`). **No third-party site**: neither Google Fonts nor a CDN.

The site has no global content security policy (its pages carry styles and scripts of the core); the day it has one, it will have to contain `font-src 'self'`. Overlay pages have their own (`font-src 'none'`): they keep the system fonts. The standalone pages of modules and the `ctx.theme.font` value of modules stay on the system stacks.

A module can list this library, with these addresses, using `ctx.api.fonts.library()` (core after 0.67.0, read only, no permission, absent on an older core; see [MODULES.md](MODULES.md)): `[{ id, family, weights, files: [{ weight, subset, url }] }]`. It lists the library only, never a font a person uploaded (`/fonts/u-…`), never a disk path.

## Uploaded fonts

**Conversion** (`src/core/fonts/sfnt.ts`): the `.ttf` or `.otf` file is really read (signature, table directory inside the file and without overlap, required tables, `head` with its magic number). Refused: collections, old WOFF, SVG drawings and bitmap fonts, CFF2 variable fonts (dedicated message: export them as `.ttf` or `.woff2`), inconsistent TrueType outlines (`loca` decreasing or longer than `glyf`). `COLR`/`CPAL` colour fonts are accepted (they are data, without script). A WOFF2 is then written (`glyf` and `loca` tables in "null transform", allowed by the standard; Brotli stream, font mode, quality 11, by Node's thread pool (without blocking the server, one upload at a time)), which goes through the check below again, like a WOFF2 upload. Extra bytes after the last table are not copied. Verified in Chromium: a converted font is displayed through `@font-face`.

| Rule | Value |
|---|---|
| Format | `.woff2`, `.otf` or `.ttf`; an `.otf` or `.ttf` is **converted to WOFF2** on upload, only WOFF2 is kept |
| Size | 500 KB at most on upload; **150 KB at most for the kept WOFF2** (after conversion) |
| Number | 4 files at most per site (weights and styles of one family) |
| Licence | the box "I have the right to use this font" is mandatory (the person vouches for their licence) |
| Who | the human administration (Appearance page). **Never** an AI assistant |

**Byte check** (`src/core/fonts/woff2.ts`): `wOF2` signature, announced length equal to the real length, consistent header, table directory read to the end, Brotli stream **decompressed with a ceiling** (a bomb is refused), decompressed size equal to the exact sum of the announced tables, required tables present (`cmap`, `head` with its magic number, `hhea`, `hmtx`, `maxp`, `name`, `glyf`+`loca` or `CFF `). Refused: collections, private data, embedded SVG drawings, and any byte after the font ("polyglot" file: the stream ends where the metadata begins, otherwise at the end of the file, give or take 3 bytes of padding). A name record of odd length is ignored. Nothing is executed. The family name, the weight (or the range of a variable font) and the style are read from the file; the "Font name" field replaces them.

**Storage**: `DATA_DIR/fonts/u-<fingerprint>.woff2` (written through a temporary file then renamed); the list is the setting `theme.fontFiles`. **Backup**: the files go into the archive under `fonts/` (and into `backup.json`: `counts.fonts`, fingerprints included), the list follows with the settings. **Restore**: the site's fonts are replaced by those of the backup, each file is checked again, an entry without a valid file is removed, a file without an entry is erased, a choice that pointed to a vanished family goes back to "the skin's own". A backup from before the fonts restores as before.

**Deletion**: the file and the entry go; if the deleted family was chosen, the titles or the text go back to "the skin's own".

## Settings

| Setting | Values | Meaning |
|---|---|---|
| `theme.fontHeading` | absent, `sys:sans\|serif\|mono`, `lib:<family>`, `up:<name>` | title font (`--sk-font-heading`) |
| `theme.fontBody` | same | text font (`--v-font`) |
| `theme.fontFiles` | list | uploaded fonts (identifier, name, weight, style, size, date) |
| `theme.font` | `sans\|serif\|mono` | **old setting, still read** |

**Compatibility**: a site that only uses `theme.font` has nothing to do. `theme.fontBody` wins over `theme.font` when it exists; otherwise `theme.font` applies as before. The Appearance page shows the old setting as the text choice (for example "System serif"); saving it writes `theme.fontBody` and removes `theme.font`, without changing what the public sees. A choice that points to a vanished font (unknown `lib:`, deleted `up:`) is read as "the skin's own": never an error.

**Skins**: a skin keeps its fonts as long as the person does not adjust. An adjustment wins: `theme.fontBody` replaces `--v-font`; `theme.fontHeading` replaces `--sk-font-heading` (if the person only chooses the text and the skin makes its titles follow the text, the titles follow). Choosing another skin sets the fonts aside with the other adjustments ("Undo" brings them back); "Reset to the skin" erases them. Uploaded fonts stay. The `skin:check` kit and the official skins do not change. **The word "Curiosa" of the credit keeps its brand font**: `BRAND_MARK_CSS` comes after everything, with `!important`, and does not read `--v-font`.

## For AI assistants

- `maintenance_skin_status` (level 1, read): `fonts` field with the choice of titles and text, the tips and the list of what can be chosen (`fonts.available`).
- `maintenance_font_set` (level 3, by default **a request that the owner approves**; if they set the token to "direct" execution, the tool runs without approval, like `maintenance_skin_activate`): `titles` and/or `text` = `skin` or a value of `fonts.available`. The same writes as the page; the tips come back in the answer, without blocking anything.
- Uploading a file and deleting a font stay reserved to the human administration.

## Cache

Uploaded fonts are served with `Cache-Control: immutable` for a year. A deleted font can therefore stay in the cache of people who already visited the site, for up to a year; the address changes with the content, so a new font is never mistaken for the old one.
