/**
 * `pageBackground` of a site skin (docs/SKINS.md) and what a module may read of it (`ctx.theme.background`, docs/MODULES.md). PURE (no file, database or network access).
 *
 * The key DESCRIBES the background that the skin's style sheet paints on the page region; the core never draws it (the style sheet stays the one source of the look).
 * It uses the layer format of `core/background.ts` (the same parser as `defaults.background`), with one difference for pictures: `src` is `skin:images/<file>`, a file the
 * skin DECLARES in `assets` (same path rule as `url(skin:…)` in its style sheet). At exposure the core rewrites it to the address the skin's files are served at.
 */
import { MAX_LAYERS, parseBackground, type Layer } from "../background";
import { sanitizeSvg } from "../svg";
import { IMAGE_PATH_RE } from "./allowlist";

export type PageBackgroundRead = { ok: true; layers: Layer[] } | { ok: false; where: string };

/** Reads and checks the `pageBackground` of a manifest: an array of at most 6 layers. The error carries WHERE (never author text), for the issue message. */
export function readPageBackground(raw: unknown): PageBackgroundRead {
  if (!Array.isArray(raw)) return { ok: false, where: "pageBackground" };
  if (raw.length > MAX_LAYERS) return { ok: false, where: "pageBackground" };
  const parsed = parseBackground(raw, { images: "skin" });
  if (parsed.ok) return { ok: true, layers: parsed.layers };
  const at = /^couche (\d+)((?:\.[A-Za-z]+|\[\d+\])*)/.exec(parsed.error);
  return { ok: false, where: at ? `pageBackground.${Number(at[1]) - 1}${at[2] ?? ""}`.slice(0, 50) : "pageBackground" };
}

/** The files (`images/<file>`) a list of layers needs from the skin. */
export function pageBackgroundFiles(layers: readonly Layer[]): string[] {
  const out: string[] = [];
  for (const l of layers) if (l.type === "image" && l.src.startsWith("skin:")) out.push(l.src.slice(5));
  return out;
}
export const isSkinImagePath = (p: string): boolean => IMAGE_PATH_RE.test(p);

/** A layer as a module reads it: the layers of the page, with a picture that cannot be used by a canvas marked `external` and given WITHOUT `src`. */
export type ExposedLayer = Layer | (Omit<Extract<Layer, { type: "image" }>, "src"> & { external: true });
/** What `ctx.theme.background` holds. Painting order of the page: the `bg` colour, then `layers`, then `skin` on top. */
export type ThemeBackground = { layers: ExposedLayer[]; skin: ExposedLayer[] };

// The drawing tokens are put back after the check: the checker replaces `{accent}`… by colours, so each token is given an unlikely colour that is turned back into the token.
const SENTINELS = { accent: "#fe0a01", bg: "#fe0a02", fg: "#fe0a03", muted: "#fe0a04", surface: "#fe0a05", line: "#fe0a06" } as const;

/** The drawing as the core's checker rewrites it (nothing the checker drops reaches a module), with `{accent}`-style tokens kept. Null: not usable (the layer is left out). */
function checkedSvg(l: Extract<Layer, { type: "svg" }>): string | null {
  if (Object.values(SENTINELS).some((c) => l.svg.toLowerCase().includes(c))) return null;
  const r = sanitizeSvg(l.svg, SENTINELS, l.fit, l.align);
  if (!r.ok) return null;
  let svg = r.svg;
  for (const [token, c] of Object.entries(SENTINELS)) svg = svg.replaceAll(new RegExp(c, "gi"), `{${token}}`);
  return svg;
}

/**
 * The layers for a module: a COPY (the cached layers of the page are never handed out), pictures made safe, drawings rewritten by the checker.
 * `assetBase`: `/skins/<id>/<version>/` for the layers of a skin (`skin:images/x.png` becomes `<assetBase>images/x.png`); a `skin:` picture without it is left out.
 * An `https://` picture is never exposed (a canvas cannot export a picture loaded without CORS): the layer stays in the list, without `src`, with `external: true`.
 */
export function exposeLayers(layers: readonly Layer[], assetBase?: string): ExposedLayer[] {
  const out: ExposedLayer[] = [];
  for (const l of layers) {
    const copy = structuredClone(l);
    if (copy.type === "svg") {
      const svg = checkedSvg(copy);
      if (svg === null) continue;
      copy.svg = svg;
    } else if (copy.type === "image") {
      if (copy.src.startsWith("skin:")) {
        if (!assetBase) continue;
        copy.src = assetBase + copy.src.slice(5);
      } else if (!/^\/uploads\//.test(copy.src)) {
        const { src: _external, ...rest } = copy;
        void _external;
        out.push({ ...rest, external: true });
        continue;
      }
    }
    out.push(copy);
  }
  return out;
}
