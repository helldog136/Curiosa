/**
 * OWNER AGREEMENT FOR NEWLY DECLARED MODULE RIGHTS (T-095, guard C-9-1). Pure logic, no dependency.
 *
 * Until a module declares `mcp[].right`, its tool is HIDDEN from a strict personal access and given to a legacy (`coarse`) one through the admin fallback
 * (ownerCeiling.ts). Declaring a right would open the tool to every existing personal access whose owner holds it, without anybody choosing it. The rule:
 *
 *   a right declared BEFORE this guard first ran on the site keeps its behaviour exactly; until the owner agrees, a tool with a NEW right gets exactly what
 *   a tool without a declared right gets (hidden from keys and connections, the admin fallback for a legacy access).
 *
 * Two site-wide settings, both shaped `{ tools: { "<module>/<tool>": { right, level, version } } }` (level 1 read, 2 write, 3 irreversible):
 *  - THE BASELINE (`BASELINE_KEY`): what the installed modules declared when the guard first ran on this site. Written ONCE (at start-up, and before any module
 *    install or update if start-up could not), never by a person, never by a module. A restore keeps the site's own baseline and never reads one from a file.
 *  - THE AGREEMENT (`ACK_KEY`): what a holder of `core:mcp.tokens` agreed to on the AI assistants page.
 * A declaration is "covered" by an entry with the same right and a level at least as high. Not covered by the baseline = a NEW right (`rightIsNew`); new and not
 * covered by the agreement = PENDING (`ackPending`). So a new tool, a changed right or a higher level waits; a new version with the same tools does not.
 *
 * Effect (ownerCeiling.ts), for a new right:
 *  - pending: a strict personal access (key, OAuth, personal key with full powers) does not see it, reads included; a legacy (`coarse`) access keeps exactly the
 *    admin fallback it had before the right existed.
 *  - agreed: a strict access needs the declared right; a legacy access keeps the fallback OR the declared right (the agreement never takes the fallback away).
 * Independent accesses never read `right`: nothing changes for them.
 *
 * Fail closed: an absent, unreadable or malformed setting covers nothing (every declared right is then pending, until the owner agrees). Neither setting is ever
 * written in a backup (backup/export.ts); a restore drops the agreement carried by a file and keeps the site's own baseline (backup/conversion/stage.ts).
 */

export const ACK_KEY = "mcp.categoryAck";
export const BASELINE_KEY = "mcp.rightBaseline";

/** 1 read, 2 write, 3 irreversible. The same order as the levels of the audit (read < prepare/publish < manage), kept coarse on purpose. */
export type AckLevel = 1 | 2 | 3;
export type AckEntry = { right: string; level: AckLevel; version: string };
export type AckState = { tools: Record<string, AckEntry> };

export const EMPTY_ACK: AckState = { tools: {} };

export const ackToolKey = (moduleId: string, tool: string): string => `${moduleId}/${tool}`;

export function ackLevelOf(tool: { readOnly?: boolean; destructive?: boolean }): AckLevel {
  if (tool.destructive === true) return 3;
  return tool.readOnly === true ? 1 : 2;
}

const isLevel = (v: unknown): v is AckLevel => v === 1 || v === 2 || v === 3;

/** Never throws. Anything unexpected gives NO agreement (fail closed); a malformed entry is dropped on its own. */
export function parseAck(raw: unknown): AckState {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return { tools: {} }; } }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { tools: {} };
  const tools = (v as { tools?: unknown }).tools;
  if (!tools || typeof tools !== "object" || Array.isArray(tools)) return { tools: {} };
  const out: Record<string, AckEntry> = {};
  for (const [key, e] of Object.entries(tools as Record<string, unknown>)) {
    if (!key.includes("/") || !e || typeof e !== "object") continue;
    const { right, level, version } = e as Record<string, unknown>;
    if (typeof right !== "string" || right.length === 0 || !isLevel(level)) continue;
    out[key] = { right, level, version: typeof version === "string" ? version : "" };
  }
  return { tools: out };
}

const covers = (e: { right: string; level: AckLevel } | undefined, right: string, level: AckLevel): boolean => !!e && e.right === right && e.level >= level;

/** Does this state cover the tool as declared now (same right, a level at least as high)? `right` is the FULL right (`<module>:<id>`). */
export function isAckPending(ack: AckState, moduleId: string, tool: { name: string; readOnly?: boolean; destructive?: boolean }, right: string | null | undefined): boolean {
  if (typeof right !== "string" || right.length === 0) return false;
  const key = ackToolKey(moduleId, tool.name);
  return !covers(Object.hasOwn(ack.tools, key) ? ack.tools[key] : undefined, right, ackLevelOf(tool));
}

/** The baseline of the site and the owner's agreement, as read on each list. */
export type RightState = { baseline: AckState; ack: AckState };
export const EMPTY_RIGHT_STATE: RightState = { baseline: EMPTY_ACK, ack: EMPTY_ACK };

/**
 * The flags a module tool carries for the owner ceiling. Nothing for a tool with no valid declared right (an invalid one is never met: an agreement could not help)
 * or with a right of the baseline; `rightIsNew` for a new right; `ackPending` too while the owner has not agreed to it.
 */
export function rightFlags(state: RightState, moduleId: string, tool: { name: string; readOnly?: boolean; destructive?: boolean }, right: string | null | undefined): { rightIsNew?: true; ackPending?: true } {
  if (!isAckPending(state.baseline, moduleId, tool, right)) return {};
  return isAckPending(state.ack, moduleId, tool, right) ? { rightIsNew: true, ackPending: true } : { rightIsNew: true };
}

/** A tool declared by a module, as the agreement card and the admin action see it. */
export type DeclaredTool = { moduleId: string; version: string; name: string; readOnly?: boolean; destructive?: boolean; right: string };

/** The tools still waiting, sorted (module, then tool), each once even if the module has several instances. */
export function pendingOf(state: RightState, declared: readonly DeclaredTool[]): DeclaredTool[] {
  const seen = new Map<string, DeclaredTool>();
  for (const d of declared) if (rightFlags(state, d.moduleId, d, d.right).ackPending) seen.set(ackToolKey(d.moduleId, d.name), d);
  return [...seen.values()].sort((a, b) => a.moduleId.localeCompare(b.moduleId) || a.name.localeCompare(b.name));
}

/** A short fingerprint of a pending list: the admin action refuses to agree to a list that changed after the page was drawn. */
export function pendingFingerprint(pending: readonly DeclaredTool[]): string {
  return pending.map((d) => `${ackToolKey(d.moduleId, d.name)}=${d.right}#${ackLevelOf(d)}@${d.version}`).join("|");
}

/** The new agreement after the owner agreed to `pending` (also the baseline built from what is declared at the first run): every other entry is kept as it is. */
export function withAgreed(ack: AckState, pending: readonly DeclaredTool[]): AckState {
  const tools = { ...ack.tools };
  for (const d of pending) tools[ackToolKey(d.moduleId, d.name)] = { right: d.right, level: ackLevelOf(d), version: d.version };
  return { tools };
}
