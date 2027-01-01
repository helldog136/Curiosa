import crypto from "node:crypto";
import { defaultFaviconSvg } from "./favicon";
import { loadEngine, MAX_INPUT_PIXELS, slot } from "./imageDerive";
import { loadSiteIcon } from "./siteIcon";
import type { SiteConfig } from "./settings";
import type { AppIconFile } from "./pwa";

/**
 * The icons of the administration app, made on the server from the icon of the site (favicon, else square logo, else the icon generated from its colours):
 * PNG, because a phone wants a raster (iOS ignores an svg). `any` icons keep their transparency; the `maskable` one and the iPhone one sit on the site's background colour,
 * with a margin (the phone may crop the corners). Never an address fetched from elsewhere: an https icon that is not on this site is replaced by the generated one.
 */
const SPEC: Record<AppIconFile, { size: number; solid: boolean; inner: number }> = {
  "180.png": { size: 180, solid: true, inner: 0.84 },
  "192.png": { size: 192, solid: false, inner: 1 },
  "512.png": { size: 512, solid: false, inner: 1 },
  "512-maskable.png": { size: 512, solid: true, inner: 0.6 },
};

/** A drawing that only draws: no embedded picture, script, foreign object, link to another file or style import. Anything else is replaced by the generated icon. */
export function isPlainSvg(text: string): boolean {
  return /<svg[\s>]/i.test(text) && !/<\s*(image|script|foreignObject|iframe|object|embed|animate|set)\b/i.test(text) && !/@import|\bhref\s*=\s*["'](?!#)|url\(\s*["']?(?!#)/i.test(text);
}

/** Bump when the drawing changes: it is part of the ETag, so a phone never keeps an icon drawn the old way behind a "304". */
export const ICON_RENDER_VERSION = 1;
/** The ETag key of one icon: what it was made from, its file, its background and the way it is drawn. */
export const iconKey = (source: Uint8Array, file: string, background: string, version = ICON_RENDER_VERSION): string =>
  crypto.createHash("sha1").update(source).update(file).update(background).update(`v${version}`).digest("hex");
const HEX = /^#[0-9a-fA-F]{6}$/;
const cache = new Map<string, { body: Buffer; etag: string }>();
const MAX_CACHED = 12;

export type AppIcon = { body: Buffer; etag: string } | null;

/** The PNG of one icon file, or null when the image engine is not there (the route then answers 404: the phone falls back to its own default). */
export async function renderAppIcon(config: Pick<SiteConfig, "logos" | "accent" | "background">, file: AppIconFile): Promise<AppIcon> {
  const engine = await loadEngine();
  if (!engine) return null;
  const spec = SPEC[file];
  const generated = defaultFaviconSvg(config.accent, config.background);
  const icon = await loadSiteIcon(config).catch(() => null);
  let source: Buffer = Buffer.from(generated);
  if (icon && icon.kind === "bytes") {
    const bytes = Buffer.from(icon.body);
    if (icon.mime === "image/svg+xml" ? isPlainSvg(bytes.toString("utf8")) : /^image\/(png|jpeg|webp)$/.test(icon.mime)) source = bytes;
  }
  const background = HEX.test(config.background) ? config.background : "#121214";
  const key = iconKey(source, file, background);
  const hit = cache.get(key);
  if (hit) return hit;
  const made = await slot(async () => {
    const inner = Math.round(spec.size * spec.inner);
    const picture = await engine(source, { density: 384, limitInputPixels: MAX_INPUT_PIXELS }).resize(inner, inner, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    const canvas = engine({ create: { width: spec.size, height: spec.size, channels: 4, background: spec.solid ? background : { r: 0, g: 0, b: 0, alpha: 0 } } });
    const offset = Math.round((spec.size - inner) / 2);
    return canvas.composite([{ input: picture, left: offset, top: offset }]).png().toBuffer();
  }).catch(() => null);
  if (!made || made === "busy") return null;
  const value = { body: made, etag: `"${key.slice(0, 20)}"` };
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value as string);
  cache.set(key, value);
  return value;
}
