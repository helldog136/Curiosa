import { buildTheme, themeRef } from "@/core/color";
import { makeTranslator } from "@/core/i18n/dictionary";
import { pickName, type InstanceView } from "@/core/instances";
import { currentVisit } from "@/core/visit";
import { getSetting, getSettingByLocale, getSiteConfig, themeExtraOf } from "@/core/settings";
import { can, type AdminUser } from "@/core/auth/access";
import { makeApi, type CallerRef } from "./api";
import { makeLegacy } from "./legacySettings";
import type { LoadedModule } from "./registry";
import { siteTimezone } from "@/core/siteTime";
import { followsSite, readMulti, resolveDefault } from "./settingValues";
import type { ModuleContext } from "./types";
import { overlayKit } from "@/core/overlays/moduleKit";
import { searchKit } from "./searchKit";
import { instanceSettingKey } from "@/core/instanceKeys";

export { instanceSettingKey };

/** Qui, parmi les contextes construits, porte les droits d'une personne pour `asCaller` (rempli par `forViewer` avec l option carryRights seulement). */
const CALLERS = new WeakMap<object, CallerRef>();

/** One server log line a minute at most when the site background cannot be read for a module context (never a flood: every context asks for it). */
const BACKGROUND_TRACE_EVERY_MS = 60_000;
let lastBackgroundTrace = 0;
function traceBackgroundFailure(error: unknown): void {
  const now = Date.now();
  if (lastBackgroundTrace !== 0 && now - lastBackgroundTrace < BACKGROUND_TRACE_EVERY_MS) return;
  lastBackgroundTrace = now;
  console.error("[modules] site background unavailable:", error instanceof Error ? error.message : String(error));
}
/** For tests: forget when the last trace was written. */
export function resetBackgroundTraceForTests(): void { lastBackgroundTrace = 0; }

/** Contexte d'exécution d'un module pour une instance donnée. */
export async function buildContext(mod: LoadedModule, instance: InstanceView, locale?: string, lastVisit?: Date): Promise<ModuleContext> {
  const config = await getSiteConfig();
  const loc = locale ?? config.defaultLocale;

  const localized = await getSiteConfig(loc);
  const theme = buildTheme(localized.background, localized.accent, localized.font, themeExtraOf(localized));
  // (after core 0.67.0) the site's background as the page paints it: read from the same cached look as the page (skins/render.ts); a failure leaves it out (one log line a minute at most), never breaks a module
  const { siteBackground } = await import("@/core/skins/render");
  const background = await siteBackground(localized, loc).catch((error: unknown) => { traceBackgroundFailure(error); return undefined; });

  const values: Record<string, unknown> = {};
  for (const field of mod.manifest.settings) {
    // Un défaut qui suit le site (« site:name ») : la valeur propre à CETTE langue, sinon le nom / l'accroche du site dans cette langue
    // (pas la valeur d'une autre langue, ce qui masquerait le nom du site).
    if (followsSite(field)) {
      const own = (await getSettingByLocale(instanceSettingKey(instance.id, field.key)))[field.translatable ? loc : ""];
      values[field.key] = typeof own === "string" && own !== "" ? own : resolveDefault(field, localized);
      continue;
    }
    const stored = await getSetting(instanceSettingKey(instance.id, field.key), loc);
    // (0.2.14) Plusieurs choix : toujours une liste, ramenée aux options actuelles du module (jamais une valeur inconnue).
    if (field.type === "multichoice") { values[field.key] = readMulti(field, stored); continue; }
    // Une couleur vide (ou jamais réglée) suit le thème du site quand son défaut est « theme:<jeton> ».
    const token = field.type === "color" ? themeRef(field.default) : null;
    values[field.key] = token ? (typeof stored === "string" && stored !== "" ? stored : theme[token]) : (stored ?? field.default);
  }

  const dict = (code: string) => mod.locales[code] ?? {};
  const ui = makeTranslator(loc);
  const caller: CallerRef = { person: null };
  const ctx: ModuleContext = {
    moduleId: mod.manifest.id,
    instance: { id: instance.id, key: instance.key, basePath: instance.basePath, name: pickName(instance, loc, config.defaultLocale) },
    locale: loc,
    defaultLocale: config.defaultLocale,
    locales: config.locales,
    // Fuseau du site (réglage `site.timezone`, sinon celui du serveur) : toujours un nom valide (voir siteTime.ts).
    timezone: await siteTimezone(),
    setting: <T = string>(key: string) => values[key] as T | undefined,
    theme: background ? { ...theme, background: structuredClone(background) } : theme,
    visit: { lastVisit: lastVisit ?? (await currentVisit().catch(() => ({ lastVisit: new Date(0) }))).lastVisit },
    t(key, vars) {
      let text = dict(loc)[key] ?? dict(config.defaultLocale)[key] ?? dict("en")[key];
      if (text === undefined) return ui(key, vars);
      for (const [name, value] of Object.entries(vars ?? {})) text = text.replaceAll(`{${name}}`, String(value));
      return text;
    },
    api: makeApi(instance, loc, mod.manifest.permissions, caller, mod.manifest.social),
    // (core 0.19.0) The composition engine and its checker, pure functions (compose/kit.ts).
    // (core 0.24.0) ... and the shared helpers of overlay elements (tokens, TV factor): overlays/moduleKit.ts.
    overlay: overlayKit,
    // (core 0.38.0) The matching rule of the live search, for a module that filters its own paginated list (`table` with `searchable: "server"`).
    search: searchKit,
    // Réglages hérités (0.2.0) : seulement les clés déclarées dans `legacySettings`, pour cette instance.
    legacy: makeLegacy(mod.manifest, instance.id),
    // Refus par défaut : seul un contexte d'administration d'un humain (voir `forViewer`) répond autre chose que « non ».
    can: () => false,
    // (core 0.66.0) Nobody by default: `forViewer` names the person in an administration context of a human, and nowhere else.
    viewer: null,
    // Réglage « choix parmi » (0.2.0) : résolu à la demande, borné, jamais écrit ici (voir choice.ts).
    async resolveChoice(key: string) {
      const field = mod.manifest.settings.find((f) => f.key === key);
      if (!field || field.type !== "choice") return { status: "none" as const };
      const { resolveChoiceFor } = await import("./choice");
      return resolveChoiceFor({ mod, instance }, field, values[key], { locale: loc });
    },
  };
  CALLERS.set(ctx, caller);
  return ctx;
}

/** Journal central : ce contexte sert l'appel d'un assistant IA (action MCP du module) ; ses lignes porteront « assistant ». Aucun droit n'est ouvert. */
export function asAssistant<T extends ModuleContext>(ctx: T, tokenName: string, uploads?: { tokenId?: string }): T {
  const c = CALLERS.get(ctx);
  if (c) c.assistant = String(tokenName).slice(0, 80);
  // (core 0.18.0) Only for an action that declares `"uploads": true` (mcpProvider.ts): opens ctx.api.files.upload for THIS access, nothing else.
  if (c && uploads?.tokenId) c.uploadsFor = { tokenId: uploads.tokenId, tokenName: String(tokenName).slice(0, 80) };
  return ctx;
}

/**
 * Le même contexte, pour une personne qui regarde l'administration (`adminPanel`, `adminActions`, `entryPanels`) : `ctx.can("email.view")` vérifie
 * « <ce module>:email.view » pour elle (relue en base à cette requête). Le préfixe est imposé : un module ne teste jamais le droit d'un autre.
 */
export function forViewer<T extends ModuleContext>(ctx: T, viewer: AdminUser | null, opts: { carryRights?: boolean; carryUploads?: boolean; identify?: boolean } = {}): T {
  // `carryUploads` (core 0.14.0): ONLY dependencies.ts passes it, on the provider side of a service call that carried the caller's rights (`asCaller` + `callerRights`).
  // `ctx.api.files.claim` of that provider may then keep a file the SAME person just uploaded (the uploader is still checked by services/files.ts). Nothing else is carried.
  if (opts.carryUploads === true && viewer) { const c = CALLERS.get(ctx); if (c) c.uploader = viewer; }
  // `carryRights` : SEULEMENT pour l'exécution d'une `adminAction` par la personne qui l'a déclenchée (jamais un panneau, jamais un service).
  // Les appels `ctx.api.services.call(…, { asCaller: true })` de cette action portent alors ses droits jusqu'au fournisseur (voir dependencies.ts).
  if (opts.carryRights === true) { const c = CALLERS.get(ctx); if (c) c.person = viewer; }
  const prefix = `${ctx.moduleId}:`;
  // (core 0.66.0) Who looks: `id` and `name` only (never the e-mail, the level or the rights: `ctx.can` answers for those).
  // `identify: false` (dependencies.ts, the PROVIDER of a service called `asCaller`): the provider learns what the person may do (`ctx.can`), never who they are.
  ctx.viewer = viewer && opts.identify !== false ? Object.freeze({ id: viewer.id, name: viewer.name }) : null;
  ctx.can = (rightId: string) => typeof rightId === "string" && rightId !== "" && !rightId.includes(":") && can(viewer, prefix + rightId);
  return ctx;
}
