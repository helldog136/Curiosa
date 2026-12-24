import { audit } from "@/core/permissions";
import { mayRaise, raisesRights } from "@/core/personalAi/raise";
import { allowedCount, proposeAreas, type AreaProposal, type ConversionAccess, type ConversionRefusal, type ConversionTool } from "@/core/services/mcp/areaConversion";
import { areaRows, levelsToWrite, newlyManaged, screenFingerprint, type ScreenAccess, type ScreenTool } from "@/core/services/mcp/areaScreen";
import { isMcpLevel, levelRank, type McpCategory, type McpLevel } from "@/core/services/mcp/categories";
import { convertTokenToAreas, saveAreaLevelsIfUnchanged, saveGrantsIfUnchanged } from "@/core/services/mcp/tokens";
import { exceptionToolOf, grantsWithChoice, isExceptionState, type ChoiceBlock, type ExceptionState } from "@/core/services/mcp/toolExceptions";

/**
 * (T-095 part 10) THE THREE WRITES OF THE RIGHTS BY AREA, shared by the page of an access (Assistants IA, right `core:mcp.tokens`) and by the page of a person's own
 * access (Account › My AI accesses, the person who owns it). The caller decides WHO may write and builds the access as its own screen drew it (`access`); everything
 * after that is here, once: the screen computed again from the row and the catalogue of NOW, the stale-screen refusal (`fingerprint`), the clipping, the confirmation of
 * « Manage », the single conditional statement, and the journal line. The approval setting of the access is never touched.
 *
 * The ceiling is the one the access carries: `access.personal`, the owner as the caller resolved it. For a person's own access the caller resolves the person themself,
 * so a level, an action or a conversion is never given above what that person holds now (`ownerMax`, `canUse`), and a reserved right never (`isThemeDelegable`).
 */

/** The row as stored: the write happens only if it is still exactly this. */
export type AreaRowText = { name: string; scope: string; grants: string; categoryLevels: string };

export type LevelsWrite = { ok: true; after: number; changed: boolean } | { ok: false; reason: "changed" } | { ok: false; reason: "raise" } | { ok: false; reason: "confirm"; area: McpCategory };

/**
 * Saves the levels by area that a form sent (`level.<area>` and `confirmManage`), for an access already in the new model. Journal `mcp.areas.set`: the actions allowed
 * before and after, and each area that changed. Nothing changed: no line, said saved.
 */
export async function writeAreaLevels(input: { id: string; row: AreaRowText; access: ScreenAccess; catalogue: readonly ScreenTool[]; fingerprint: string; form: FormData; actor: string; /** The person who writes: only the owner of the access, or the site owner, may raise it (raise.ts). */ actorId: string }): Promise<LevelsWrite> {
  const { id, row, access, catalogue, actor } = input;
  const rows = areaRows(access, catalogue);
  if (screenFingerprint(access, rows) !== String(input.fingerprint ?? "")) return { ok: false, reason: "changed" };
  const wanted: Record<string, McpLevel> = {};
  for (const r of rows) { const v = input.form.get(`level.${r.area}`); if (isMcpLevel(v)) wanted[r.area] = v; }
  const next = levelsToWrite(access, rows, wanted);
  const confirmed = new Set(String(input.form.get("confirmManage") ?? "").split(",").filter(Boolean));
  for (const r of rows) {
    if (next[r.area] === "manage" && levelRank(r.level) < levelRank("manage") && newlyManaged(r).length > 0 && !confirmed.has(r.area)) return { ok: false, reason: "confirm", area: r.area };
  }
  const changed = rows.filter((r) => (next[r.area] ?? "none") !== r.level);
  if (changed.length && !(await mayRaise(input.actorId, id)) && raisesRights(access, { ...access, categoryLevels: next }, catalogue)) return { ok: false, reason: "raise" };
  const before = allowedCount(access, catalogue);
  if (!changed.length) return { ok: true, after: before, changed: false };
  if (!(await saveAreaLevelsIfUnchanged(id, row, next))) return { ok: false, reason: "changed" };
  const after = allowedCount({ ...access, categoryLevels: next }, catalogue);
  const what = changed.map((r) => `${r.area}=${r.level}>${next[r.area] ?? "none"}`).join(", ");
  await audit(actor, "mcp.areas.set", `${row.name}: ${before} allowed before, ${after} after; ${what}`.slice(0, 1000));
  return { ok: true, after, changed: true };
}

export type ExceptionWrite = { ok: true; state: ExceptionState; title: string } | { ok: false; reason: "unknown" | "changed" } | { ok: false; reason: "raise" } | { ok: false; reason: "blocked"; block: ChoiceBlock };

/** ONE choice of the advanced editor (« Follows the area », « Always », « Never »). Only `grants[tool]` changes. Journal `mcp.areas.exception`. */
export async function writeToolException(input: { id: string; row: AreaRowText; access: ScreenAccess; catalogue: readonly ScreenTool[]; tool: string; fingerprint: string; state: unknown; actor: string; actorId: string }): Promise<ExceptionWrite> {
  const { id, row, access, catalogue, actor } = input;
  const name = String(input.tool ?? "");
  if (!isExceptionState(input.state)) return { ok: false, reason: "unknown" };
  const state = input.state;
  const tool = exceptionToolOf(access, catalogue, name);
  if (!tool) return { ok: false, reason: "unknown" };
  if (tool.fingerprint !== String(input.fingerprint ?? "")) return { ok: false, reason: "changed" };
  if (tool.state === state) return { ok: true, state, title: tool.title };
  const block = tool.blocked[state];
  if (block) return { ok: false, reason: "blocked", block };
  const grants = grantsWithChoice(access.grants, name, state);
  if (!(await mayRaise(input.actorId, id)) && raisesRights(access, { ...access, grants }, catalogue)) return { ok: false, reason: "raise" };
  if (!(await saveGrantsIfUnchanged(id, row, grants))) return { ok: false, reason: "changed" };
  await audit(actor, "mcp.areas.exception", `${row.name}: ${name} ${tool.state}>${state}`.slice(0, 1000));
  return { ok: true, state, title: tool.title };
}

export type ConversionWrite = { ok: true; already: boolean } | { ok: false; reason: "changed" } | { ok: false; reason: "kept"; why: ConversionRefusal };

/**
 * Converts an access of the old model to rights by area, with the same rights (areaConversion.ts): written only if the proposal computed again is the one the preview
 * showed, in one statement that also checks the row did not change. Already converted: nothing written, said done. Journal `mcp.areas.convert`.
 */
export async function writeConversion(input: { id: string; row: { name: string; scope: string; grants: string; ownerId: string }; access: ConversionAccess; catalogue: readonly ConversionTool[]; fingerprint: string; actor: string }): Promise<ConversionWrite> {
  const { id, row, access, catalogue, actor } = input;
  if (access.categoryLevels !== undefined) return { ok: true, already: true };
  const proposal = proposeAreas(access, catalogue);
  if (!proposal.ok) return { ok: false, reason: "kept", why: proposal.reason };
  if (proposal.fingerprint !== String(input.fingerprint ?? "")) return { ok: false, reason: "changed" };
  if (!(await convertTokenToAreas(id, row, proposal.levels, proposal.grants))) return { ok: false, reason: "changed" };
  await audit(actor, "mcp.areas.convert", conversionLine(row.name, proposal));
  return { ok: true, already: false };
}

function conversionLine(name: string, p: AreaProposal): string {
  const levels = Object.entries(p.levels).map(([area, level]) => `${area}=${level}`).join(", ") || "none";
  return `${name}: ${p.before} allowed before, ${p.after} after; ${levels}; exceptions +${p.allowedApart.length} -${p.refusedApart.length}`.slice(0, 1000);
}
