/**
 * OWNER AGREEMENT FOR NEWLY DECLARED MODULE RIGHTS (T-095, guard C-9-1). Pure logic, no dependency.
 *
 * Until a module declares `mcp[].right`, its tool is HIDDEN from a strict personal access and given to a legacy (`coarse`) one through the admin fallback
 * (ownerCeiling.ts). Declaring a right would therefore open the tool to every existing personal access (keys, OAuth connections, personal keys with full powers)
 * whose owner holds that right, without anybody choosing it. This file closes that door:
 *
 *   a module tool whose declared right the owner has not agreed to is "pending": it behaves AT MOST as if the module had declared nothing.
 *
 *  - Strict personal access (key, OAuth, full-powers personal key): a pending tool stays hidden and refused, whatever its level (reads included: a read may return
 *    data about people, and nothing here can tell which reads do).
 *  - Legacy (`coarse`) access: a pending tool needs BOTH the admin fallback it had before and the declared right (the guard never adds anything).
 *  - Independent accesses never read `right`: nothing changes for them.
 *
 * The agreement is ONE site-wide setting (`ACK_KEY`), written only by the admin action behind `core:mcp.tokens`. It records, per `<module>/<tool>`, the right and the
 * level the owner agreed to, and the version of the module at that time. A tool is pending when it is new, when its right changed, or when its level went up
 * (read < write < irreversible). A new version that keeps the same tools with the same rights and levels needs no new agreement.
 * Since the agreement is global and not per access, an access created after the agreement is simply unaffected, and one created before it is held back like the
 * older ones (creating an access never showed these tools, so it is not an agreement to them).
 * The setting is closed by default (absent, unreadable or malformed = no agreement), is never written in a backup and is dropped by a restore (backup/export.ts,
 * backup/conversion/stage.ts): an agreement given on one site never travels to another.
 */

export const ACK_KEY = "mcp.categoryAck";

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

/**
 * The module tools that declared `right` BEFORE this guard existed (official catalogue, curiosa-extras dev at the time of the guard). They were already open to
 * personal accesses, so holding them back now would be an outage. Frozen: a test fails if this list grows. A change of right or a higher level of one of them
 * needs the owner's agreement like any other tool.
 */
export const DECLARED_BEFORE_GUARD: Readonly<Record<string, { right: string; level: AckLevel }>> = Object.freeze({
  "cv/cv_read": { right: "cv:open", level: 1 },
  "cv/cv_row_add": { right: "cv:open", level: 2 },
  "cv/cv_row_update": { right: "cv:open", level: 2 },
  "cv/cv_row_publish": { right: "cv:open", level: 3 },
  "cv/cv_row_move": { right: "cv:open", level: 2 },
  "cv/cv_row_remove": { right: "cv:open", level: 3 },
  "discord-connector/connector_discord_status": { right: "discord-connector:open", level: 1 },
  "sponsor-ticker/sponsor_shares_read": { right: "sponsor-ticker:open", level: 1 },
  "sponsor-ticker/sponsor_shares_set": { right: "sponsor-ticker:shares.edit", level: 2 },
});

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

/**
 * Is this module tool waiting for the owner's agreement? `right` is the FULL right the module declared (`<module>:<id>`), or null/undefined when it declared none
 * (or an invalid one: such a tool is never met anyway, an agreement could not help). Only a valid declared right can be pending.
 */
export function isAckPending(ack: AckState, moduleId: string, tool: { name: string; readOnly?: boolean; destructive?: boolean }, right: string | null | undefined): boolean {
  if (typeof right !== "string" || right.length === 0) return false;
  const key = ackToolKey(moduleId, tool.name);
  const level = ackLevelOf(tool);
  if (covers(Object.hasOwn(DECLARED_BEFORE_GUARD, key) ? DECLARED_BEFORE_GUARD[key] : undefined, right, level)) return false;
  return !covers(Object.hasOwn(ack.tools, key) ? ack.tools[key] : undefined, right, level);
}

/** A tool declared by a module, as the agreement card and the admin action see it. */
export type DeclaredTool = { moduleId: string; version: string; name: string; readOnly?: boolean; destructive?: boolean; right: string };

/** The tools still waiting, sorted (module, then tool), each once even if the module has several instances. */
export function pendingOf(ack: AckState, declared: readonly DeclaredTool[]): DeclaredTool[] {
  const seen = new Map<string, DeclaredTool>();
  for (const d of declared) if (isAckPending(ack, d.moduleId, d, d.right)) seen.set(ackToolKey(d.moduleId, d.name), d);
  return [...seen.values()].sort((a, b) => a.moduleId.localeCompare(b.moduleId) || a.name.localeCompare(b.name));
}

/** A short fingerprint of a pending list: the admin action refuses to agree to a list that changed after the page was drawn. */
export function pendingFingerprint(pending: readonly DeclaredTool[]): string {
  return pending.map((d) => `${ackToolKey(d.moduleId, d.name)}=${d.right}#${ackLevelOf(d)}@${d.version}`).join("|");
}

/** The new agreement after the owner agreed to `pending`: every other entry is kept as it is. */
export function withAgreed(ack: AckState, pending: readonly DeclaredTool[]): AckState {
  const tools = { ...ack.tools };
  for (const d of pending) tools[ackToolKey(d.moduleId, d.name)] = { right: d.right, level: ackLevelOf(d), version: d.version };
  return { tools };
}
