/**
 * Le skin du SITE PUBLIC, côté serveur (docs/SKINS.md §3, §12) : lit les réglages, compose les couches (`composeSkin`), écrit la feuille de jetons
 * (`renderSheet`) et la met en cache. Aucune requête réseau, aucun minuteur : le cache est une petite table bornée dont la clé contient TOUT ce qui compte
 * (skin et empreinte de ses fichiers, retouches, options, halo, fond, pièces de modules) ; changer un réglage ou un fichier change la clé, donc invalide.
 * Utilisé par `src/app/(site)/layout.tsx` seulement : l'administration, les overlays et les pages autonomes n'ont jamais de skin.
 */
import { createHash } from "node:crypto";
import { cache } from "react";
import { backgroundRules, BACKGROUND_BASE_CSS, effectiveLayers, type Layer } from "../background";
import { glowCss, isGlowLevel, type GlowLevel } from "../glow";
import { isHeaderLayout, type HeaderLayout } from "../header";
import { isDarkBackground } from "../logos";
import { getSetting, type SiteConfig } from "../settings";
import { BASIC } from "./basic";
import { composeSkin, type Composed } from "./compose";
import { toSkinDefinition } from "./folder";
import { invalidateSkinCache, onSkinInvalidate, skinCacheGeneration } from "./invalidate";
import { getModuleSkinLayer } from "./moduleParts";
import { MODE_SCRIPT_URL } from "./modeScript";
import { retouchesFrom, RETOUCH_READ_KEYS } from "./retouch";
import { loadInstalledSkin } from "./service";
import { renderSheet } from "./sheet";
import { loadStagedSkin } from "./uploadService";
import { loadResolved } from "./customizeStore";
import { exposeLayers, type ExposedLayer, type ThemeBackground } from "./pageBackground";
import type { SkinDefinition } from "./types";

export type SkinLook = {
  composed: Composed;
  /** Feuille à mettre dans le `<head>` : jetons, halo, fond, puis la feuille assainie du skin. */
  sheet: string;
  layers: Layer[];
  /** (after core 0.67.0) The skin's `pageBackground` as a module may read it (pictures at the address the skin's files are served at); never drawn by the core. */
  skinBackground: ExposedLayer[];
  headerLayout: HeaderLayout;
  /** Pour l'en-tête : fond effectif sombre (logo) et bascule clair/sombre. */
  appearance: { dark: boolean; modeSwitch: boolean };
  /** Adresse du script de bascule (avec empreinte), présente seulement si la bascule existe. */
  modeScriptUrl: string | null;
};

/**
 * Le skin actif (`skin.active`, absent = basic) tel qu'il est installé ; basic si absent, introuvable, modifié depuis son installation ou inutilisable.
 * Un site sans skin choisi ne lit ni base ni disque en plus. `moduleParts` : les pièces des modules installés (voir `loadInstalledSkin`).
 */
export async function activeSkin(moduleParts?: Readonly<Record<string, readonly string[]>>): Promise<{ skin: SkinDefinition; serial: string }> {
  const id = await getSetting<string>("skin.active");
  if (typeof id !== "string" || id === "" || id === BASIC.id) return { skin: BASIC, serial: "basic" };
  const loaded = await loadInstalledSkin(id, { moduleParts });
  if (!loaded.ok) return { skin: BASIC, serial: "basic" };
  // l'empreinte du contenu installé fait partie de la clé : une réinstallation ou une mise à jour donne une autre feuille
  const skin = toSkinDefinition(loaded);
  return { skin, serial: `${skin.id}@${skin.version}:${loaded.fingerprint}` };
}

type Cached = Omit<SkinLook, "modeScriptUrl">;
const CACHE = new Map<string, Cached>();
const MAX_ENTRIES = 24;

export { invalidateSkinCache };

/** Le skin d'un APERÇU (page Apparence) : celui qu'on demande, s'il est installé et intact ; sinon basic. Rien n'est enregistré. */
async function previewSkin(id: string, moduleParts: Readonly<Record<string, readonly string[]>>, staged = false): Promise<{ skin: SkinDefinition; serial: string }> {
  if (id === BASIC.id) return { skin: BASIC, serial: "basic" };
  let loaded = await loadInstalledSkin(id, { moduleParts });
  // (0.46.1) A skin dropped as a file and checked, not added yet: only a PREVIEW link may show it (never the site's skin, never a page's skin).
  if (!loaded.ok && staged) loaded = loadStagedSkin(id, { moduleParts });
  if (!loaded.ok) return { skin: BASIC, serial: "basic" };
  const skin = toSkinDefinition(loaded);
  return { skin, serial: `${skin.id}@${skin.version}:${loaded.fingerprint}` };
}

/**
 * Le rendu du skin pour la configuration localisée du site.
 * `previewSkinId` : aperçu d'un skin (docs/SKINS.md §10.3) : ce skin SANS les retouches de la personne ni ses options, c'est ce que donnerait « Utiliser ce skin ».
 */
export async function resolveLook(localized: SiteConfig, opts: { previewSkinId?: string; pageSkinId?: string } = {}): Promise<SkinLook> {
  const moduleLayer = await getModuleSkinLayer();
  // (0.45.0) `pageSkinId`: ONE page asks for an installed site skin other than the site's (docs/SKINS.md "Skin for this page"). It is rendered exactly like the preview of that
  // skin (the skin as shipped plus its own saved customization, never the retouches or options the owner made for the site's skin), and it is the only extra skin loaded
  // by the request. An unusable skin (removed, modified, invalid) falls back to the site's skin, never to basic. A preview link (Appearance page) wins over it.
  let forced = opts.previewSkinId !== undefined ? await previewSkin(opts.previewSkinId, moduleLayer.byModule, true) : opts.pageSkinId !== undefined ? await previewSkin(opts.pageSkinId, moduleLayer.byModule) : null;
  if (forced && opts.previewSkinId === undefined && forced.skin === BASIC) forced = null;
  const preview = forced !== null;
  const { skin, serial } = forced ?? await activeSkin(moduleLayer.byModule);
  const isBasic = skin === BASIC;
  const raw = new Map<string, unknown>();
  if (!preview) for (const key of RETOUCH_READ_KEYS) raw.set(key, await getSetting(key));
  const retouches = retouchesFrom((k) => raw.get(k));
  const optionsSetting = preview ? undefined : await getSetting<Record<string, string>>("skin.options");
  const options = optionsSetting && typeof optionsSetting === "object" && !Array.isArray(optionsSetting) ? optionsSetting : {};

  // halo, fond, en-tête : la valeur de la personne, sinon le départ du skin, sinon l'absence (comportement d'avant les skins)
  const glowRaw = preview ? undefined : await getSetting("theme.glow");
  const bgRaw = preview ? undefined : await getSetting("theme.bgPreset");
  const layoutRaw = preview ? undefined : await getSetting("header.layout");
  const glowLevel: GlowLevel = isGlowLevel(glowRaw) ? glowRaw : (!isBasic && skin.defaults.glow) || (preview ? "none" : localized.glow.level);
  let bg = preview ? { ...localized.bg, preset: "none" as const, custom: "", image: null, svg: { ...localized.bg.svg, markup: "" } } : localized.bg;
  if (!isBasic && bgRaw === undefined && skin.defaults.background !== undefined && skin.defaults.background !== "none") {
    const d = skin.defaults.background;
    bg = Array.isArray(d) ? { ...bg, preset: "custom", custom: JSON.stringify(d) } : { ...bg, preset: d as "dusk" | "grid" };
  }
  const headerLayout: HeaderLayout = isHeaderLayout(layoutRaw) ? layoutRaw : (!isBasic && skin.defaults.headerLayout) || (preview ? "classic" : localized.header.layout);

  // (0.44.0) the owner's customization of THIS skin (kept per skin, so a preview of the skin shows it too); a skin that declares none reads nothing
  const custom = isBasic ? null : await loadResolved(skin);
  const customKeyPart = custom ? [custom.stored, custom.resolved.missing] : null;

  const key = createHash("sha1").update(JSON.stringify([skinCacheGeneration(), serial, retouches, options, customKeyPart, moduleLayer.version, glowLevel, localized.glow.custom, bg, headerLayout, preview ? "p" : ""])).digest("hex");
  let hit = CACHE.get(key);
  if (!hit) {
    const composed = composeSkin({ skin, retouches, options, moduleTokens: moduleLayer.tokens, modulePairs: moduleLayer.pairs, custom: custom ? { tokens: custom.resolved.tokens, vars: custom.resolved.vars, stills: custom.resolved.stills } : undefined });
    const layers = effectiveLayers(bg.preset, bg.custom, bg.image, bg.svg);
    // Les règles `@font-face` des polices choisies (docs/POLICES.md) viennent AVANT la feuille ; sans police choisie, la feuille est strictement celle d'avant.
    const sheet = (retouches.fonts?.faces ?? "") + renderSheet(composed, {
      glow: (theme, scope) => glowCss(glowLevel, localized.glow.custom, theme.accent, scope),
      background: layers.length ? (theme, scope) => backgroundRules(layers, theme, scope) : undefined,
      backgroundBase: layers.length ? BACKGROUND_BASE_CSS : undefined,
    });
    const first = composed.modes[0]!;
    hit = {
      composed, sheet, layers, headerLayout,
      skinBackground: isBasic ? [] : exposeLayers(skin.pageBackground ?? [], `/skins/${skin.id}/${skin.version}/`),
      // le fond sombre : celui du mode unique ; avec la bascule, la variante de logo est choisie par le CSS du cœur (le mode « clair » sert de valeur de base)
      appearance: { dark: isBasic ? (preview ? true : isDarkBackground(localized.background)) : composed.modes.length === 1 ? first.darkBackground : false, modeSwitch: composed.switchAvailable },
    };
    CACHE.set(key, hit);
    while (CACHE.size > MAX_ENTRIES) CACHE.delete(CACHE.keys().next().value as string);
  }
  return { ...hit, modeScriptUrl: hit.composed.switchAvailable ? MODE_SCRIPT_URL : null };
}

/**
 * Short memo of `siteBackground` per language, for what runs OUTSIDE a page render (module API calls, scheduled tasks): there React's `cache` remembers nothing, so every module
 * context would read the settings and the module layer again (about 0.6 ms, a quarter of a context). An entry is used only while it is younger than `BACKGROUND_MEMO_MS` AND the
 * skin cache generation (`invalidateSkinCache`: install, update, rollback, removal of a skin or a module) has not moved; `onSkinInvalidate` also empties it. A change of the person's
 * own background setting can therefore show up to `BACKGROUND_MEMO_MS` late in a module context (the style sheet of the public page is never late: it reads the look directly, not this memo).
 * The stored value is never handed out: every read gets a copy. An error is never stored.
 */
export const BACKGROUND_MEMO_MS = 2000;
let memoMsOverride: number | null = null;
// no memo under the test runner (NODE_ENV is not always set there; `node --test` sets NODE_TEST_CONTEXT): tests write a setting and read it back at once
const underTests = (): boolean => process.env.NODE_ENV === "test" || process.env.NODE_TEST_CONTEXT !== undefined;
const memoMs = (): number => memoMsOverride ?? (underTests() ? 0 : BACKGROUND_MEMO_MS);
/** For tests: the memo duration in ms (0 = no memo); `null` = the default (0 under the test runner, else `BACKGROUND_MEMO_MS`). */
export function setBackgroundMemoMsForTests(ms: number | null): void { memoMsOverride = ms; BACKGROUND_MEMO.clear(); }
const BACKGROUND_MEMO = new Map<string, { at: number; generation: number; value: ThemeBackground }>();
const BACKGROUND_MEMO_MAX = 16;
onSkinInvalidate(() => BACKGROUND_MEMO.clear());

async function readSiteBackground(localized: SiteConfig): Promise<ThemeBackground> {
  const look = await resolveLook(localized);
  return { layers: exposeLayers(look.layers), skin: look.skinBackground.map((l) => structuredClone(l)) };
}

async function memoizedSiteBackground(localized: SiteConfig, locale: string): Promise<ThemeBackground> {
  const ms = memoMs();
  if (ms <= 0) return readSiteBackground(localized);
  const hit = BACKGROUND_MEMO.get(locale);
  if (hit && hit.generation === skinCacheGeneration() && Date.now() - hit.at < ms) return structuredClone(hit.value);
  // the generation is read BEFORE the read: an invalidation during it leaves a stale entry that the next call refuses
  const generation = skinCacheGeneration();
  const value = await readSiteBackground(localized);
  BACKGROUND_MEMO.set(locale, { at: Date.now(), generation, value: structuredClone(value) });
  while (BACKGROUND_MEMO.size > BACKGROUND_MEMO_MAX) BACKGROUND_MEMO.delete(BACKGROUND_MEMO.keys().next().value as string);
  return value;
}

/**
 * What `ctx.theme.background` gives a module: the layers `.cbg` draws (the person's setting, else the skin's `defaults.background`: the SAME `layers` the page computes) and the
 * `pageBackground` of the ACTIVE skin of the site, which the skin's style sheet paints on top. Read from the cached look of the public page (one source of truth), for the site's
 * skin as saved: never a preview, never a page's own skin. Per request when called while rendering a page; outside a page, briefly memoized per language (see above).
 * `locale`: the language of `localized` (the memo key).
 */
export const siteBackground = cache(async (localized: SiteConfig, locale: string): Promise<ThemeBackground> => memoizedSiteBackground(localized, locale));
