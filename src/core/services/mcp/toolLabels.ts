/**
 * THE SHORT NAME OF AN ACTION, AS A PERSON READS IT (pure logic: no database, no clock). Condition C-459-1 (R12, R16, R33): the screens of assistant rights title
 * every action with a short label in plain words, never its code name (« En direct: scenes_list ») nor its long description cut with « … » (that one stays in the
 * « ? »).
 *
 * Where the label comes from, in this order:
 *  1. a tool of the content engine (`list_entries`, `publish`…, built per content instance): the core's locale key `aim.label.entries.<kind>` (`labelKey`);
 *  2. a core tool (no `__` in its name): the core's locale key `aim.label.<name>` (EN and FR in src/locales, a catalogue test checks every core tool has one);
 *  3. a module tool: the `label` its manifest declares on `mcp[]` (`{ "en": "…", "fr": "…" }`, 40 characters at most, no colon, no underscore), in the admin language;
 *  4. otherwise a readable form of the action name (`scenes_list` → « Scenes list »): never the raw code name, never the description. The module checks warn
 *     (`mcp.labelled`, testsupport).
 */
import { localized, type LocalizedString } from "@/core/modules/types";
import { shortToolName } from "./categories";

/** At most this many characters (R10: a label fits on a row at 390 px). */
export const TOOL_LABEL_MAX = 40;

/** The locale key of the label of a core tool (`maintenance_status` → `aim.label.maintenance_status`). */
export const coreToolLabelKey = (name: string): string => `aim.label.${name}`;
/** The locale key of the label of a tool of the content engine, by kind (`create_draft` → `aim.label.entries.create_draft`). */
export const engineToolLabelKey = (kind: string): string => `aim.label.entries.${kind}`;

/** Why a label cannot be used (null when it can): empty, too long, a colon, an underscore (a code name), or the action name itself. */
export function toolLabelProblem(text: string, name?: string): string | null {
  const s = text.trim();
  if (!s) return "is empty";
  if (s.length > TOOL_LABEL_MAX) return `is longer than ${TOOL_LABEL_MAX} characters`;
  if (s.includes(":")) return "contains a colon";
  if (s.includes("_")) return "contains an underscore (a code name)";
  if (name !== undefined && s.toLowerCase() === name.toLowerCase()) return "is the action name itself";
  return null;
}

/** A readable form of an action name, when nothing better exists: `scenes_list` → « Scenes list », `blog__create_draft` → « Create draft ». */
export function humanizeToolName(name: string): string {
  const words = shortToolName(name).replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

/** What the label is computed from: the tool's full name, and what its provider set (`label`: the module's, `labelKey`: the engine's). */
export type LabelledTool = { name: string; label?: LocalizedString; labelKey?: string };
type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** The label a module declares, in the admin language (requested → site main language → English), or "" when it has none usable. */
export function declaredLabel(label: LocalizedString | undefined, name: string, locale: string, defaultLocale: string): string {
  if (label === undefined) return "";
  const text = localized(label, locale, defaultLocale).trim();
  return text && toolLabelProblem(text, shortToolName(name)) === null ? text : "";
}

/** THE label of an action for a person (see the order above). `t` returns the key itself when it does not exist. */
export function toolLabel(tool: LabelledTool, t: Translate, locale: string, defaultLocale: string): string {
  const keys = [tool.labelKey, !tool.name.includes("__") ? coreToolLabelKey(tool.name) : undefined].filter((k): k is string => !!k);
  for (const key of keys) { const words = t(key); if (words && words !== key) return words; }
  return declaredLabel(tool.label, tool.name, locale, defaultLocale) || humanizeToolName(tool.name);
}

