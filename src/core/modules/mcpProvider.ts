import { getInstanceLabeler } from "@/core/modules/labels";
import { asAssistant, buildContext } from "@/core/modules/context";
import { getActiveInstances } from "@/core/modules/registry";
import type { McpTool, McpToolProvider } from "@/core/services/mcp/types";
import { validateArgs } from "@/core/services/mcp/validate";
import { getSiteConfig } from "@/core/settings";
import { declaredRequirement } from "@/core/services/mcp/ownerCeiling";
import { moduleToolCategory, moduleToolLevel } from "@/core/services/mcp/categories";
import { rightFlags } from "@/core/services/mcp/rightAck";
import { readRightState } from "@/core/modules/mcpRightAck";
import { actionRight } from "@/core/auth/rights";
import { chain } from "@/core/i18n/audit.mjs";
import { bridgeToolRequirement, callBridged, servedBridges } from "@/core/modules/adminBridge";
import type { ToolLevel } from "@/core/services/mcp/categories";

/**
 * The description of a tool for the assistant: the plain string of the manifest is English; `i18n.<lang>["mcp.<tool>"]` translates it.
 * Requested language -> site main language -> the English string. Never another language by accident.
 */
export function toolDescription(manifest: { i18n?: Record<string, Record<string, string>> }, tool: string, english: string, locale: string, main: string): string {
  return toolDescriptionLang(manifest, tool, english, locale, main).text;
}

/** Same as `toolDescription`, and says which language the text is in (`en` when the module has no translation for the requested language or the site language). */
export function toolDescriptionLang(manifest: { i18n?: Record<string, Record<string, string>> }, tool: string, english: string, locale: string, main: string): { text: string; lang: string } {
  const translations: Record<string, string> = { en: english };
  for (const [lang, table] of Object.entries(manifest.i18n ?? {})) if (table[`mcp.${tool}`]) translations[lang] = table[`mcp.${tool}`]!;
  for (const lang of chain(locale, main) as string[]) if (translations[lang]?.trim()) return { text: translations[lang]!, lang };
  return { text: english, lang: "en" };
}

/** Granted by default to a new access? The module decides; otherwise read-only yes, writing no; a destructive action never. One rule, used by the tool list and by the catalogue sheets. */
export const toolGrantedByDefault = (decl: { readOnly?: boolean; default?: boolean; destructive?: boolean }): boolean => (decl.destructive ? false : (decl.default ?? decl.readOnly === true));

/** Clé du réglage qui retire une instance de l'API MCP (case « Proposer ses actions à l'API MCP »). */
export const mcpInstanceKey = (instanceId: string) => `instance.${instanceId}.__mcp`;

/**
 * FOURNISSEUR D'OUTILS MCP — les actions déclarées par les modules.
 * Pour chaque instance active, chaque `mcp` du manifeste implémentée par le code du module devient
 * l'outil `<clé de l'instance>__<action>`. Les arguments sont validés selon le schéma déclaré avant
 * d'atteindre le module : il reçoit toujours des données conformes.
 */
export const moduleActionProvider: McpToolProvider = {
  id: "modules",
  async list() {
    const config = await getSiteConfig();
    const tools: McpTool[] = [];
    const adminLocale = config.adminLocale ?? config.defaultLocale;
    const labeler = await getInstanceLabeler("en", config.defaultLocale);
    // (T-095) The baseline of declared rights and the owner's agreement to new ones (rightAck.ts): read once per list, closed when absent.
    const rights = await readRightState();
    for (const { instance, mod } of await getActiveInstances()) {
      const label = labeler.label(instance);
      for (const decl of mod.manifest.mcp ?? []) {
        const handler = mod.def.mcp?.[decl.name];
        if (!handler) continue;
        const text = toolDescriptionLang(mod.manifest, decl.name, decl.description, adminLocale, config.defaultLocale);
        tools.push({
          name: `${instance.key}__${decl.name}`,
          title: `${label}: ${decl.name}`,
          // (C-459-1) The short label the module declares, for the screens of assistant rights (toolLabels.ts). An older core ignores the key.
          ...(decl.label !== undefined ? { label: decl.label } : {}),
          description: `[${label}] ${text.text}`,
          descriptionLang: text.lang,
          readOnly: decl.readOnly === true,
          // Le module choisit ce qui est accordé d'office ; à défaut : la lecture seule oui, l'écriture non.
          default: toolGrantedByDefault(decl),
          destructive: decl.destructive === true,
          input: decl.input ?? { type: "object" },
          source: instance.key,
          instanceId: instance.id,
          call: async (args, actor) => handler(asAssistant(await buildContext(mod, instance, config.defaultLocale), actor.name, decl.uploads === true ? { tokenId: actor.tokenId } : undefined), validateArgs(decl.input, args), actor),
          moduleId: mod.manifest.id,
          // (0.46.0) `mcp[].right`: what a personal AI needs from its owner. Absent: the tool is hidden from personal AIs (ownerCeiling.ts).
          ...(decl.right !== undefined ? { requires: declaredRequirement(mod.manifest.id, decl.right, actionRight) } : {}),
          // (T-095 part 5) With its area and level in the areas now: a tool moved, or whose level changed, since the owner agreed waits again (`areaPending`).
          ...rightFlags(rights, mod.manifest.id, decl, actionRight(mod.manifest.id, decl.right), moduleToolCategory(decl, mod.manifest), moduleToolLevel(decl, mod.manifest)),
          // (T-095 part 2) The area and the declared level (read by `canUse` only for an access with levels by area, part 3).
          category: moduleToolCategory(decl, mod.manifest),
          ...(decl.level !== undefined ? { level: decl.level } : {}),
        });
      }
      // (T-095, the bridge) The admin buttons the module offers to assistants, one by one (assistantActions.ts), served as ordinary module tools: area, level,
      // guard flags and label as for `mcp[]`; never on by default; for an access that belongs to a person only, and only once the owner agreed (`ownerOnly`).
      for (const decl of servedBridges(mod)) {
        const requires = bridgeToolRequirement(mod.manifest.id, decl);
        const area = moduleToolCategory(decl, mod.manifest);
        const level = moduleToolLevel(decl, mod.manifest);
        tools.push({
          name: `${instance.key}__${decl.name}`,
          title: `${label}: ${decl.name}`,
          label: decl.label,
          description: `[${label}] ${decl.description}${decl.request ? " It creates a request the owner approves in Admin > AI assistants (poll maintenance_request_status), unless the owner chose to act without asking." : ""}`,
          descriptionLang: "en",
          readOnly: false, default: false, destructive: decl.destructive, ...(decl.request ? { request: true } : {}),
          input: decl.input,
          source: instance.key,
          instanceId: instance.id,
          moduleId: mod.manifest.id,
          // The journal line is the button's own (`module.<instance>.<action>`, written by adminActionRun.ts with the access as actor).
          audited: true,
          ownerOnly: true,
          requires,
          ...rightFlags(rights, mod.manifest.id, decl, requires.right, area, level),
          category: area,
          ...(decl.level !== undefined ? { level: decl.level as ToolLevel } : {}),
          call: (args, actor) => callBridged(instance.key, decl, args, actor),
        });
      }
    }
    return tools;
  },
};
