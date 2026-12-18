import { toolDescriptionLang, toolGrantedByDefault } from "@/core/modules/mcpProvider";
import type { ParsedManifest } from "@/core/modules/manifest";
import { MAINTENANCE_PROFILE, neverUnderFullPowers, withinCeiling, type Grants, type Scope } from "@/core/services/mcp/access";
import type { Translator } from "@/core/i18n/dictionary";
import { canUse, type AccessToken } from "@/core/services/mcp/access";
import { areaRefusalOf } from "@/core/services/mcp/areaReasons";
import { categoryLabelKey, levelLabelKey } from "@/core/services/mcp/categories";
import type { ReachTool } from "@/core/modules/mcpReach";
import { bridgedDecls } from "@/core/modules/assistantActions";

/**
 * The AI tools a module ADDS, read from its manifest (`mcp` + the `i18n` overlay): no data entry per module. Used by the catalogue sheet and plan, so that an assistant can say
 * "installing X would let me do Y; you would need to tick Z".
 *
 *  - `kind`: read / write / destructive (the same words as maintenance_my_access);
 *  - `summary`: the first sentence of the description, in the site language when the module provides it, else in English (`textLanguage: "en"`);
 *  - `grantedByDefault`: what a new access gets, as the module declared it;
 *  - `forYourAccess` (when the caller's access is known): `granted_once_installed`, `owner_must_tick` or `access_is_read_only`;
 *  - `rightToTick`: the plain sentence the owner finds on the rights page (the same text as the summary), only when a box has to be ticked.
 * Names, sentences and flags only: no setting value, no secret.
 */
export type DeclaredTool = {
  name: string;
  readOnly: boolean;
  kind: "read" | "write" | "destructive";
  summary: string;
  grantedByDefault: boolean;
  forYourAccess?: "granted_once_installed" | "owner_must_tick" | "access_is_read_only" | "awaiting_owner_ack";
  rightToTick?: string;
  /** (T-095 part 8) For an access set by area: the area of the tool and the level it needs, in words. */
  area?: string; level?: string;
  textLanguage?: string;
};

const firstSentence = (text: string, max: number): string => {
  const s = text.replace(/^\[[^\]]*\]\s*/, "").split(/(?<=[.!?])\s/)[0]!.trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** `access`: the caller's ceiling and grants, when known. `wanted`: the site language (a text found in another language is flagged). */
export function declaredTools(manifest: Pick<ParsedManifest, "mcp" | "i18n"> & Partial<Pick<ParsedManifest, "assistantActions">>, opts: { locale: string; main: string; access?: { scope: Scope; grants: Grants; fullPowers?: boolean; keyPowers?: boolean } | null; instanceKey?: string }): DeclaredTool[] {
  const own = declaredMcpTools(manifest, opts);
  // (T-095, the bridge) The admin buttons the module offers to assistants: never on by default, and each one waits for the owner's agreement once installed.
  const bridged = bridgedDecls(manifest).slice(0, Math.max(0, 40 - own.length)).map((decl): DeclaredTool => {
    const summary = firstSentence(decl.description, 140);
    const access = opts.access;
    const forYourAccess: DeclaredTool["forYourAccess"] | undefined = !access ? undefined : access.scope === "read" ? "access_is_read_only" : "awaiting_owner_ack";
    return {
      name: decl.name, readOnly: false, kind: decl.destructive ? "destructive" : "write", summary, grantedByDefault: false,
      ...(forYourAccess ? { forYourAccess } : {}),
      ...(opts.locale.split("-")[0] !== "en" ? { textLanguage: "en" } : {}),
    };
  });
  return [...own, ...bridged];
}

function declaredMcpTools(manifest: Pick<ParsedManifest, "mcp" | "i18n">, opts: { locale: string; main: string; access?: { scope: Scope; grants: Grants; fullPowers?: boolean; keyPowers?: boolean } | null; instanceKey?: string }): DeclaredTool[] {
  return (manifest.mcp ?? []).slice(0, 40).map((decl) => {
    const { text, lang } = toolDescriptionLang(manifest, decl.name, decl.description, opts.locale, opts.main);
    const readOnly = decl.readOnly === true;
    const byDefault = toolGrantedByDefault(decl);
    const summary = firstSentence(text, 140);
    // A token with the "maintenance" marker never has module tools on by default; every other token follows the module.
    const access = opts.access;
    const explicit = access && opts.instanceKey ? access.grants[`${opts.instanceKey}__${decl.name}`] : undefined;
    const enabledByDefault = (access?.fullPowers === true || access?.keyPowers === true) && !neverUnderFullPowers({ name: `${opts.instanceKey ?? "x"}__${decl.name}` }) ? true : explicit ?? (access && access.grants[MAINTENANCE_PROFILE] === true ? false : byDefault);
    const forYourAccess: DeclaredTool["forYourAccess"] | undefined = !access ? undefined : !withinCeiling({ readOnly }, access.scope) ? "access_is_read_only" : enabledByDefault ? "granted_once_installed" : "owner_must_tick";
    return {
      name: decl.name,
      readOnly,
      kind: decl.destructive ? "destructive" : readOnly ? "read" : "write",
      summary,
      grantedByDefault: byDefault,
      ...(forYourAccess ? { forYourAccess } : {}),
      ...(forYourAccess === "owner_must_tick" ? { rightToTick: summary } : {}),
      ...(lang.split("-")[0] !== opts.locale.split("-")[0] ? { textLanguage: lang } : {}),
    };
  });
}

/**
 * (T-095 part 8) For an access set by AREA (`categoryLevels`), `forYourAccess` comes from `canUse` on the tool as the module providers would serve it (mcpReach.ts): granted
 * right after the install, after the owner's agreement only (`awaiting_owner_ack`: installing is never an agreement), or not granted, with the sentence that would open it
 * (« Donner le niveau Préparer au domaine Contenu », or the reason no level helps). An access of the old model keeps `declaredTools` as it is.
 */
export function withAreas(tools: DeclaredTool[], reach: readonly ReachTool[], access: AccessToken, t: Translator): DeclaredTool[] {
  if (access.categoryLevels === undefined) return tools;
  const byName = new Map(reach.filter((r) => !r.engine).map((r) => [r.name, r]));
  return tools.map((tool) => {
    const r = byName.get(tool.name);
    if (!r) return tool;
    const rest: DeclaredTool = { ...tool };
    delete rest.rightToTick;
    delete rest.forYourAccess;
    const words = { area: t(categoryLabelKey(r.area)), level: t(levelLabelKey(r.level)) };
    if (canUse(r.now, access)) return { ...rest, forYourAccess: "granted_once_installed", ...words };
    if (canUse(r.after, access)) return { ...rest, forYourAccess: "awaiting_owner_ack", rightToTick: t("aim.mod.area.ack"), ...words };
    if (access.scope === "read" && r.level !== "read") return { ...rest, forYourAccess: "access_is_read_only", ...words };
    const why = areaRefusalOf(r.after, access);
    const say = why?.why === "area_level_too_low" ? t("aim.my.area.give", { level: t(levelLabelKey(why.level)), area: t(categoryLabelKey(why.area)) }) : why?.why === "no_area_opens" ? t("aim.my.area.reserved") : why?.why === "never_for_this_access" ? t("aim.my.area.never") : t("aim.my.aboveOwner");
    return { ...rest, forYourAccess: "owner_must_tick", rightToTick: say, ...words };
  });
}

/** The whole block for a sheet: the tools, how many lack a text in the site language, and one sentence ready to tell the owner. Empty when the module adds no tool. */
export function toolsBlock(name: string, tools: DeclaredTool[], t: Translator, wantedLanguage: string): { tools: DeclaredTool[]; note: string; languageGap?: string; sayToTheOwner?: string } | null {
  if (!tools.length) return null;
  const shown = (list: DeclaredTool[]) => list.slice(0, 4).map((x) => x.summary.replace(/[.!?]$/, "")).join("; ") + (list.length > 4 ? "…" : "");
  const now = tools.filter((x) => x.forYourAccess === "granted_once_installed");
  const tick = tools.filter((x) => x.forYourAccess === "owner_must_tick" && !x.area);
  // (T-095 part 8) By area: the distinct sentences to tell the owner, and the actions that open only after the owner's agreement.
  const raise = [...new Set(tools.filter((x) => x.forYourAccess === "owner_must_tick" && x.area && x.rightToTick).map((x) => x.rightToTick!))];
  const waits = tools.filter((x) => x.forYourAccess === "awaiting_owner_ack");
  const blocked = tools.filter((x) => x.forYourAccess === "access_is_read_only");
  const untranslated = tools.filter((x) => x.textLanguage).length;
  const say = [
    now.length ? t("aim.mod.say.now", { name, list: shown(now) }) : "",
    tick.length ? t("aim.mod.say.tick", { list: shown(tick) }) : "",
    raise.length ? t("aim.mod.say.areas", { list: raise.slice(0, 4).join(" ; ") }) : "",
    waits.length ? t("aim.mod.say.ack", { list: shown(waits) }) : "",
    blocked.length ? t("aim.mod.say.readonly", { n: blocked.length }) : "",
  ].filter(Boolean).join(" ");
  return {
    tools,
    note: t("aim.mod.tools.note"),
    ...(untranslated ? { languageGap: t("aim.mod.lang.gap", { n: untranslated, lang: wantedLanguage }) } : {}),
    ...(say ? { sayToTheOwner: say } : {}),
  };
}
