/**
 * THE BRIDGE FROM A MODULE'S ADMIN BUTTONS TO ASSISTANT TOOLS (T-095): the pure part (no database, no clock). The server part is `adminBridge.ts`.
 *
 * A module's `adminActions` (the forms and row buttons of its admin pages) are NEVER offered to assistants on their own. A module opts in, ONE action at a time, with
 * the manifest key `assistantActions`; each entry becomes a tool `<instance key>__<name>`, served next to its `mcp[]` tools and exactly as strict as the button:
 *  - the same right check (`decideAdminAction`: the action's declared `right`, or the administrators for the function form), made for the PERSON who owns the access;
 *  - the same server path (`performAdminAction`, the one the admin form posts to): period and gallery checks, the module's code, the journal line;
 *  - the fields are the ones of the admin form (`fields`, the same keys as an `adminForm` field), checked before the module sees them; the answer is the action's own
 *    message or its errors under each field, never a stack trace.
 *
 * What can never be bridged (refused when the manifest is read): a field that carries a FILE (`file`, `audio`, `image`, `gallery`), a SECRET (`secret`) or a split
 * (`shares`), and any action, tool or field whose name speaks of logging in, consent, OAuth, tokens, keys, passwords or connecting an account (`REFUSED_WORDS`).
 * Every bridged action declares `destructive` and `request` (true or false, never left out), a label in English and French, and is never on by default.
 */
import type { JsonSchemaLite, LocalizedString } from "./types";

/** The kinds of admin form field an assistant can fill (the same names as `AdminField.kind`, blocks.ts). */
export const BRIDGE_FIELD_KINDS = ["text", "textarea", "email", "url", "number", "date", "select", "hidden", "checkbox", "switch", "segmented", "period", "datetime", "duration"] as const;
export type BridgeFieldKind = (typeof BRIDGE_FIELD_KINDS)[number];
/** The kinds that carry a file, a secret or a split: an action with one of them is never offered to assistants. */
export const REFUSED_FIELD_KINDS = ["file", "audio", "image", "gallery", "shares", "secret"] as const;

/**
 * Words that name a login, a consent or an account connection (OAuth redirects, keys, passwords). An action, a tool or a field whose name contains one is refused: such a
 * flow needs the person in front of the other site, and its values are secrets. Matched in lower case, inside camelCase names too (`saveApiKey`).
 */
export const REFUSED_WORDS = /(oauth|login|logout|signin|sign_in|signout|sign_out|consent|authori[sz]|password|passwd|passcode|secret|token|credential|apikey|api_key|webhook|otp|twofactor|two_factor|2fa|connect)/i;

/** The marker the core adds before a period field's mode (adminkit/values.ts `PERIOD_MARK`), copied to keep this file free of imports. A test compares the two. */
const PERIOD_MARK = "__period";

/** At most this many characters in one text value (the admin form's own cap, gallery.ts `FIELD_MAX`). */
export const BRIDGE_TEXT_MAX = 20_000;
/** At most this many characters for all the values of one call together: a request keeps them until it is approved (requests.ts keeps short texts only). */
export const BRIDGE_VALUES_MAX = 16_000;

export type BridgeField = {
  name: string;
  kind?: string;
  label?: LocalizedString;
  help?: LocalizedString;
  required?: boolean;
  options?: { value: string; label?: LocalizedString }[];
  min?: number; max?: number; step?: number; maxLength?: number;
  openEnded?: boolean; optionalTime?: boolean;
};

/** One opt-in, as the manifest declares it (`assistantActions[]`). */
export type AssistantActionDecl = {
  /** The key of the action in the module's code (`adminActions.<action>`). */
  action: string;
  /** The tool's short name (`<instance key>__<name>`), like `mcp[].name`. */
  name: string;
  label: Record<string, string>;
  description: string;
  destructive: boolean;
  request: boolean;
  publishes?: boolean;
  right?: string;
  category?: string;
  level?: string;
  fields?: BridgeField[];
};

/** The tool names the content engine builds for a content instance: never a bridged name (content/mcp.ts). */
export const ENGINE_NAMES: ReadonlySet<string> = new Set(["list_entries", "get_entry", "create_draft", "update_draft", "publish", "unpublish", "update_published_meta"]);

/** Why one opt-in cannot be offered (messages for the manifest check), the cross-checks with the rest of the manifest excepted. */
export function bridgeDeclIssues(a: Pick<AssistantActionDecl, "action" | "name" | "fields">): { path: (string | number)[]; message: string }[] {
  const out: { path: (string | number)[]; message: string }[] = [];
  if (REFUSED_WORDS.test(a.action)) out.push({ path: ["action"], message: `"${a.action}" names a login, a consent, a key or an account connection: such an action needs the person and is never offered to assistants` });
  if (REFUSED_WORDS.test(a.name)) out.push({ path: ["name"], message: `"${a.name}" names a login, a consent, a key or an account connection: such an action is never offered to assistants` });
  if (ENGINE_NAMES.has(a.name)) out.push({ path: ["name"], message: `"${a.name}" is the name of a tool of the content engine: choose another name` });
  const seen = new Set<string>();
  for (const [i, f] of (a.fields ?? []).entries()) {
    const kind = f.kind ?? "text";
    if ((REFUSED_FIELD_KINDS as readonly string[]).includes(kind)) out.push({ path: ["fields", i, "kind"], message: `field "${f.name}" is of kind "${kind}": an assistant never sends files, secrets or splits, so this action cannot be offered to assistants` });
    else if (!(BRIDGE_FIELD_KINDS as readonly string[]).includes(kind)) out.push({ path: ["fields", i, "kind"], message: `field "${f.name}": unknown kind "${kind}" (one of ${BRIDGE_FIELD_KINDS.join(", ")})` });
    if (REFUSED_WORDS.test(f.name)) out.push({ path: ["fields", i, "name"], message: `field "${f.name}" names a login, a key or a secret: such an action is never offered to assistants` });
    if (seen.has(f.name)) out.push({ path: ["fields", i, "name"], message: `field "${f.name}" is listed twice` });
    seen.add(f.name);
    if ((kind === "select" || kind === "segmented") && !(f.options?.length)) out.push({ path: ["fields", i, "options"], message: `field "${f.name}" of kind "${kind}" needs its options` });
  }
  return out;
}

const plainText = (v: LocalizedString | undefined): string => (v === undefined ? "" : typeof v === "string" ? v : (v.en ?? Object.values(v)[0] ?? ""));

/**
 * The input schema of the tool, built from the fields of the admin form: what a person fills, the assistant fills, under the same names. Text fields are bounded
 * (`maxLength`, else 2 000 characters for a line and 20 000 for a text area), numbers by their `min` / `max`, choices by their options. Unknown arguments are refused
 * (validate.ts), so an assistant knows when a value was not taken.
 */
export function bridgeInput(fields: readonly BridgeField[] | undefined): JsonSchemaLite {
  const properties: NonNullable<JsonSchemaLite["properties"]> = {};
  const required: string[] = [];
  for (const f of fields ?? []) {
    const kind = (f.kind ?? "text") as BridgeFieldKind;
    const words = [plainText(f.label), plainText(f.help)].filter(Boolean).join(". ").slice(0, 400);
    const hint = (s: string) => (words ? `${words}. ${s}` : s).slice(0, 500);
    if (kind === "checkbox" || kind === "switch") properties[f.name] = { type: "boolean", description: hint("true: on; false or absent: off.") };
    else if (kind === "number") properties[f.name] = { type: "number", description: hint("A number."), ...(f.min !== undefined ? { minimum: f.min } : {}), ...(f.max !== undefined ? { maximum: f.max } : {}) };
    else if (kind === "duration") properties[f.name] = { type: "integer", description: hint("A duration in whole seconds."), ...(f.min !== undefined ? { minimum: f.min } : {}), ...(f.max !== undefined ? { maximum: f.max } : {}) };
    else if (kind === "select" || kind === "segmented") properties[f.name] = { type: "string", description: hint("One of the listed values."), enum: (f.options ?? []).map((o) => o.value).slice(0, 50) };
    else {
      const format = kind === "date" ? "A date, 2026-11-30." : kind === "datetime" ? `A date and time, 2026-11-30T18:30${f.optionalTime ? " (or a date alone)" : ""}.` : kind === "period" ? `A period: 11-01/11-30 every year, or 2026-11-01/2026-11-30${f.openEnded ? " (one end may be left out: 2026-12-01/ or /2026-12-24)" : ""}.` : kind === "email" ? "An e-mail address." : kind === "url" ? "An address (https://…)." : "Text.";
      properties[f.name] = { type: "string", description: hint(format), maxLength: Math.min(f.maxLength ?? (kind === "textarea" ? BRIDGE_TEXT_MAX : 2_000), BRIDGE_TEXT_MAX) };
    }
    if (f.required === true) required.push(f.name);
  }
  return { type: "object", properties, ...(required.length ? { required } : {}) };
}

/**
 * The values the admin action receives, from the checked arguments: what the browser would post for the same form (`values[name]` as text; a box that is on is
 * `"on"` and absent when off; a period carries its mode as the form does, so that the core checks it the same way). Throws a plain `Error` with a sentence for the
 * assistant when the whole is too long to be kept for an approval.
 */
export function bridgeValues(fields: readonly BridgeField[] | undefined, args: Record<string, unknown>): Record<string, string> {
  const values: Record<string, string> = {};
  for (const f of fields ?? []) {
    const v = args[f.name];
    const kind = f.kind ?? "text";
    if (kind === "period") values[`${f.name}${PERIOD_MARK}`] = f.openEnded ? "open" : "closed";
    if (v === undefined || v === null) continue;
    if (kind === "checkbox" || kind === "switch") { if (v === true) values[f.name] = "on"; continue; }
    values[f.name] = String(v);
  }
  const size = Object.entries(values).reduce((n, [k, v]) => n + k.length + v.length, 0);
  if (size > BRIDGE_VALUES_MAX) throw new Error(`the values are too long together (${size} characters, at most ${BRIDGE_VALUES_MAX})`);
  return values;
}

/** The tool a bridged action is served as, in the shape of a manifest `mcp[]` entry (what the area, level, guard and label helpers read). Never read-only, never on by default. */
export type BridgedToolDecl = {
  name: string; description: string; readOnly: false; default: false; destructive: boolean; request: boolean; publishes?: boolean;
  right?: string; category?: string; level?: string; label: LocalizedString; input: JsonSchemaLite;
  /** The admin action it runs, and its fields. */
  bridge: { action: string; fields: BridgeField[] };
};

export function bridgedDecl(a: AssistantActionDecl): BridgedToolDecl {
  return {
    name: a.name, description: a.description, readOnly: false, default: false, destructive: a.destructive === true, request: a.request === true,
    ...(a.publishes === true ? { publishes: true } : {}), ...(a.right !== undefined ? { right: a.right } : {}), ...(a.category !== undefined ? { category: a.category } : {}),
    ...(a.level !== undefined ? { level: a.level } : {}), label: a.label, input: bridgeInput(a.fields), bridge: { action: a.action, fields: a.fields ?? [] },
  };
}

/** Every bridged tool of a manifest (none when it declares no `assistantActions`). */
export const bridgedDecls = (m: { assistantActions?: readonly AssistantActionDecl[] }): BridgedToolDecl[] => (m.assistantActions ?? []).map(bridgedDecl);

/**
 * The right the owner of an access must hold for a bridged tool, as the button checks it: `<module>:<right>` for an action declared `{ right, run }`; the module's
 * `open` plus the administrator level for a plain function (the administrators' buttons). `toRight` is `actionRight` (auth/rights.ts), passed in to keep this file pure.
 */
export function bridgeRequirement(moduleId: string, right: string | undefined, toRight: (moduleId: string, right: unknown) => string | null): { right: string; tier?: "admin" } {
  if (right === undefined) return { right: `${moduleId}:open`, tier: "admin" };
  return { right: toRight(moduleId, right) ?? "" };
}

/**
 * Does the CODE of the module match what the manifest says of this action? The action must exist; a plain function (administrators) when no `right` is declared, the
 * object form `{ right, run }` with exactly the declared right otherwise. A mismatch is never served: the manifest would describe a check the button does not make.
 */
export function bridgeMatchesCode(moduleId: string, decl: Pick<BridgedToolDecl, "right" | "bridge">, actions: Record<string, unknown> | undefined, toRight: (moduleId: string, right: unknown) => string | null): boolean {
  const code = actions && Object.hasOwn(actions, decl.bridge.action) ? actions[decl.bridge.action] : undefined;
  if (typeof code === "function") return decl.right === undefined;
  if (!code || typeof code !== "object" || typeof (code as { run?: unknown }).run !== "function") return false;
  const right = toRight(moduleId, (code as { right?: unknown }).right);
  return decl.right !== undefined && right !== null && right === toRight(moduleId, decl.right);
}
