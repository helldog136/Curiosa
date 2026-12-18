"use server";

import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { listMcpToolCatalogue } from "@/core/platform";
import { ALWAYS_LISTED, defaultFor, withinCeiling, type Grants } from "@/core/services/mcp/access";
import { applyGrantChanges, setGrantInModel, type GrantRejection } from "@/core/services/mcp/grantChanges";
import { allowedCount, proposeAreas } from "@/core/services/mcp/areaConversion";
import { areaRows, levelsToWrite, newlyManaged, screenFingerprint } from "@/core/services/mcp/areaScreen";
import { isMcpLevel, levelRank, type McpLevel } from "@/core/services/mcp/categories";
import { BLOCK_TEXT, CHOICE_TEXT, KEPT_TEXT } from "./areaLabels";
import { createAccess, maintenanceAccessRights } from "@/core/mcpAccess";
import { convertTokenToAreas, getTokenGrants, saveAreaLevelsIfUnchanged, saveGrantsIfUnchanged, saveTokenGrants, setUrlAccess, type TokenScope } from "@/core/services/mcp/tokens";
import { exceptionToolOf, grantsWithChoice, isExceptionState } from "@/core/services/mcp/toolExceptions";
import { audit } from "@/core/permissions";
import { setNotifyMode } from "@/core/maintenance/settings";
import { setSetting } from "@/core/settings";
import { agreeToPending } from "@/core/modules/mcpRightAck";
import { prisma } from "@/core/db";
import { setPersonOverride, isOverride } from "@/core/personalAi/policy";
import { revokeAccess } from "@/core/personalAi/revoke";
import { pausePersonalAccessById, revokePersonalAccessById } from "@/core/personalAi/service";
import { actorMayGiveTo, mayOwnAccess } from "@/core/personalAi/owners";
import { accessHref, ASSISTANTS_HREF, TEAM_HREF } from "@/core/services/mcp/assistantsLinks";
import { addTrustedSource, MAX_SOURCES, parseSource, PRESET_SOURCE, removeTrustedSource, sourceLabel } from "@/core/trustedImageSources";
import type { ActionState } from "@/components/admin/ActionForm";

/** Résultat de la création d'un jeton : le seul moment où le texte en clair (et l'adresse secrète) existe. Jamais relu depuis la base. */
export type CreateTokenState = { error?: string; created?: { name: string; token: string; byUrl: boolean } } | null;

export async function setMcpEnabled(enabled: boolean): Promise<void> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  await setSetting("mcp.enabled", enabled);
  await audit(user.email, enabled ? "mcp.enable" : "mcp.disable");
  revalidatePath(ASSISTANTS_HREF);
  revalidatePath(TEAM_HREF);
}

export async function createTokenAction(_prev: CreateTokenState, formData: FormData): Promise<CreateTokenState> {
  const { user, t } = await adminCtx({ right: "core:mcp.tokens" });
  // `accessLabel`: not `name`, which password managers read as the person's own name (the old field name is still accepted).
  const name = String(formData.get("accessLabel") ?? formData.get("name") ?? "").trim();
  const maintenance = formData.get("profile") === "maintenance";
  // Profil « Maintenance » : le plafond est « écriture » (sinon on ne pourrait jamais accorder une action sans risque), mais SEULS les outils de maintenance
  // sont proposés, et seule la lecture est active ; le reste se coche plus tard, action par action (voir access.ts, MAINTENANCE_PROFILE).
  const scope: TokenScope = maintenance || formData.get("scope") === "write" ? "write" : "read";
  // (0.47.0) Every access belongs to a person: the signed-in one by default; a holder of `core:mcp.tokens` may name another person who may own one. No secret address for a new access.
  const byUrl = false;
  if (!name) return { error: t("assistants.error.name") };
  const askedOwner = String(formData.get("owner") ?? "").trim();
  const ownerId = askedOwner || user.id;
  if (!(await mayOwnAccess(ownerId)) || !(await actorMayGiveTo(user.id, ownerId))) return { error: t("assistants.error.owner") };
  // (T-095 part 7) « Maintenance » is born by area (its preset, never wider than the marker it had); « Standard » stays in the old model: it starts from the modules'
  // defaults, which no preset reproduces without widening. Its page offers « Régler par domaine » (same rights) afterwards.
  const rights = maintenance ? await maintenanceAccessRights(ownerId, await listMcpToolCatalogue()) : null;
  const { token } = await createAccess({ name, scope, actorEmail: user.email, ownerId, ...(rights ? { grants: rights.grants, ...(rights.categoryLevels ? { categoryLevels: rights.categoryLevels } : {}) } : {}), note: maintenance ? (rights?.categoryLevels ? "maintenance, by area" : "maintenance") : undefined });
  if (maintenance) {
    // Validation humaine par défaut. (T-038 review) A new access is always a strict personal one: "act without asking" is never stored at creation, whatever the form says;
    // the person it belongs to chooses it afterwards on their own screen (setOwnPersonalApproval), with its confirmation.
    const notify = formData.get("notify") === "email" ? "email" : "admin";
    await setNotifyMode(notify);
    await audit(user.email, "mcp.maintenance.notify", notify);
  }
  revalidatePath(ASSISTANTS_HREF);
  revalidatePath(TEAM_HREF);
  return { created: { name, token, byUrl } };
}

/** Autorise ou retire la connexion par adresse secrète d'un jeton existant (propriétaire seulement). Le journal ne garde jamais l'adresse ni le jeton. */
export async function setUrlAccessAction(tokenId: string, enabled: boolean): Promise<void> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  const row = await prisma.apiToken.findUnique({ where: { id: tokenId } });
  if (!row || row.revokedAt) return;
  await setUrlAccess(tokenId, enabled);
  if (enabled) await audit(user.email, "mcp.token.url.on", row.name);
  else await audit(user.email, "mcp.token.url.off", row.name);
  revalidatePath(ASSISTANTS_HREF);
  revalidatePath(TEAM_HREF);
  revalidatePath(accessHref(tokenId));
  revalidatePath(TEAM_HREF);
}

export async function revokeTokenAction(id: string): Promise<void> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  await revokeAccess(id);
  await audit(user.email, "mcp.token.revoke", id);
  revalidatePath(ASSISTANTS_HREF);
  revalidatePath(TEAM_HREF);
  revalidatePath(accessHref(id));
  revalidatePath(TEAM_HREF);
}

/**
 * Accorde ou retire UNE action à UN jeton. Effet immédiat : le serveur relit les accès à chaque
 * requête, le jeton n'a pas à être regénéré ni le site redéployé.
 */
export async function setGrantAction(tokenId: string, toolName: string, enabled: boolean): Promise<{ ok: boolean }> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  const [token, catalogue] = await Promise.all([getTokenGrants(tokenId), listMcpToolCatalogue()]);
  const tool = catalogue.find((t) => t.name === toolName);
  // An access without an owner can only lose rights until someone owns it (0.47.0); an owned one is bounded by its owner at every request.
  if (!token || !tool || (enabled && !token.ownerId)) return { ok: false };
  // Plafond : on n'accorde pas une action qui écrit à un jeton « lecture seule ».
  if (enabled && !withinCeiling(tool, token.scope)) return { ok: false };
  await saveTokenGrants(tokenId, setGrantInModel(token.grants, tool, enabled, token.categoryLevels !== undefined));
  await audit(user.email, `mcp.grant.${enabled ? "on" : "off"}`, `${tokenId}:${toolName}`);
  revalidatePath(accessHref(tokenId));
  revalidatePath(TEAM_HREF);
  return { ok: true };
}

/**
 * Applies the changes made on the rights page in one go (after the owner reviewed the summary). Same rules as one single change; refused changes
 * come back with their reason. The journal gets one line with the counts and the names of the tools, never a value.
 */
export async function applyGrantsAction(tokenId: string, changes: Record<string, boolean>): Promise<{ ok: boolean; applied: string[]; rejected: GrantRejection[] }> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  const [token, catalogue] = await Promise.all([getTokenGrants(tokenId), listMcpToolCatalogue()]);
  if (!token) return { ok: false, applied: [], rejected: [] };
  // No owner: turning rights OFF only (0.47.0).
  const clean = Object.fromEntries(Object.entries(changes ?? {}).slice(0, 500).filter(([, v]) => typeof v === "boolean" && (token.ownerId || v === false)));
  const result = applyGrantChanges(token.grants, token.scope, catalogue, clean, token.categoryLevels !== undefined);
  if (result.applied.length) {
    await saveTokenGrants(tokenId, result.grants);
    const on = result.applied.filter((n) => clean[n]);
    const off = result.applied.filter((n) => !clean[n]);
    await audit(user.email, "mcp.grants.apply", `${tokenId}: +${on.length} -${off.length} (${result.applied.slice(0, 20).join(", ")})`);
  }
  revalidatePath(accessHref(tokenId));
  revalidatePath(TEAM_HREF);
  return { ok: result.rejected.length === 0, applied: result.applied, rejected: result.rejected };
}

/** Remet les actions d'une instance (ou de tout le jeton) aux défauts de leurs modules, ou les retire toutes. */
export async function resetGrantsAction(tokenId: string, instanceKey: string | null, mode: "defaults" | "none"): Promise<ActionState> {
  const { user, t } = await adminCtx({ right: "core:mcp.tokens" });
  const [token, catalogue] = await Promise.all([getTokenGrants(tokenId), listMcpToolCatalogue()]);
  if (!token || (!token.ownerId && mode === "defaults")) return { error: t("myai.error.missing") };
  // (T-095 part 4) An access set by area has no module defaults to go back to: its areas decide. Turning everything off stays possible (exceptions "refused").
  const byArea = token.categoryLevels !== undefined;
  if (byArea && mode === "defaults") return { error: t("assistants.areas.noDefaults") };
  let grants: Grants = token.grants;
  // (T-095 part 8) By area, « Never » on a tool listed whatever the rights (`ALWAYS_LISTED`) now refuses it: « turn everything off » leaves them as they are, so that an
  // assistant can still say what it lacks (in the old model a `false` there never did anything).
  for (const tool of catalogue.filter((t) => (instanceKey === null || t.source === instanceKey) && !(byArea && mode === "none" && ALWAYS_LISTED.has(t.name)))) grants = setGrantInModel(grants, tool, mode === "defaults" ? defaultFor(tool, grants) : false, byArea);
  await saveTokenGrants(tokenId, grants);
  await audit(user.email, `mcp.grants.${mode}`, `${tokenId}:${instanceKey ?? "all"}`);
  revalidatePath(accessHref(tokenId));
  revalidatePath(TEAM_HREF);
  // (T-073) Said next to the button that was clicked.
  return { ok: t(mode === "defaults" ? "mcp.done.defaults" : "mcp.done.none") };
}


/**
 * Trusted image sources (docs/MAINTENANCE-IA.md): the only places an assistant may make the site import an image from (`media_import`).
 * The list is written HERE, by the owner or the technical coordination: no MCP tool changes it. Every addition and removal goes to the journal.
 */
export async function addTrustedSourceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx({ right: "core:mcp.tokens" });
  const parsed = parseSource(String(formData.get("source") ?? ""));
  if (!parsed.ok) return { errors: { source: t(`trusted.err.${parsed.problem}`, { max: MAX_SOURCES }) } };
  const added = await addTrustedSource(parsed.source);
  if (!added.ok) return { errors: { source: t(`trusted.err.${added.problem}`, { max: MAX_SOURCES }) } };
  await audit(user.email, "mcp.trusted.add", sourceLabel(parsed.source));
  revalidatePath(ASSISTANTS_HREF);
  return { ok: t("trusted.added") };
}

/** One click: the suggested source (the project's public images). Already there: nothing changes. */
export async function addPresetSourceAction(): Promise<void> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  const added = await addTrustedSource(PRESET_SOURCE);
  if (added.ok) await audit(user.email, "mcp.trusted.add", sourceLabel(PRESET_SOURCE));
  revalidatePath(ASSISTANTS_HREF);
}

export async function removeTrustedSourceAction(label: string): Promise<void> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  const removed = await removeTrustedSource(String(label));
  if (removed) await audit(user.email, "mcp.trusted.remove", sourceLabel(removed));
  revalidatePath(ASSISTANTS_HREF);
}


/** Per-person override (inherit, allow, deny): `core:mcp.tokens` only, never a person for themselves through a form field (the target id is checked against the team). */
export async function setPersonAiOverrideAction(userId: string, value: string): Promise<boolean> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  if (!isOverride(value)) return false;
  const target = await prisma.user.findUnique({ where: { id: String(userId) }, select: { id: true, email: true } });
  if (!target || !(await setPersonOverride(target.id, value))) return false;
  await audit(user.email, "mcp.personal.policy", `${target.email}: ${value}`);
  revalidatePath(TEAM_HREF);
  return true;
}

/** Remove one person's AI access (revoked for good). */
export async function revokePersonalAccessAction(tokenId: string): Promise<boolean> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  const done = await revokePersonalAccessById(String(tokenId), user.email);
  revalidatePath(ASSISTANTS_HREF);
  return done;
}

/** Pause an owned access (a holder of `core:mcp.tokens`). Resuming is the owner's: the password is asked again. */
export async function pauseAccessAction(tokenId: string): Promise<void> {
  const { user } = await adminCtx({ right: "core:mcp.tokens" });
  await pausePersonalAccessById(String(tokenId), user.email);
  revalidatePath(ASSISTANTS_HREF);
}

/**
 * (T-095, guard C-9-1) The owner agrees to the module actions whose declared right waits for an agreement (services/mcp/rightAck.ts). Right `core:mcp.tokens`, like
 * every rights change on this page. Only the list the page showed is agreed to (`fingerprint`): a module updated in between writes nothing and says so.
 */
export async function agreeToPendingAction(fingerprint: string): Promise<ActionState> {
  const { user, t } = await adminCtx({ right: "core:mcp.tokens" });
  const agreed = await agreeToPending(String(fingerprint ?? ""));
  revalidatePath(ASSISTANTS_HREF);
  revalidatePath(TEAM_HREF);
  if (!agreed) return { error: t("assistants.ack.changed") };
  // (T-095 part 6) A tool of the content engine is written `content:<kind>`, as it is keyed (never mistaken for a module's own action of that name).
  // (T-095) A guarded core tool is written `core/<tool>` (no module, no version).
  await audit(user.email, "mcp.categories.ack", agreed.map((d) => (d.core ? `core/${d.name}` : `${d.moduleId}@${d.version}/${d.engine ? `content:${d.name}` : d.name}`)).join(", ").slice(0, 1000));
  return { ok: t("assistants.ack.done", { n: agreed.length }) };
}

/**
 * (T-095 part 4) Converts an access of the old model to rights BY AREA, with the same rights (services/mcp/areaConversion.ts). Right `core:mcp.tokens`, checked here
 * again. The proposal is computed again on the server from the row and the catalogue of NOW; it is written only if it is the one the preview showed (`fingerprint`),
 * and in one statement that also checks the row did not change in between. Already converted: nothing written, said as done (idempotent). An access whose rights do
 * not go through the boxes (full powers, legacy, no owner) is never converted. The approval setting of the access is not touched.
 */
export async function convertToAreasAction(tokenId: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx({ right: "core:mcp.tokens" });
  const id = String(tokenId ?? "");
  const row = await prisma.apiToken.findUnique({ where: { id } });
  if (!row || row.revokedAt || !row.ownerId) return { error: t("assistants.areas.kept.noOwner") };
  const [token, catalogue] = await Promise.all([getTokenGrants(id), listMcpToolCatalogue()]);
  if (!token) return { error: t("myai.error.missing") };
  if (token.categoryLevels !== undefined) return { ok: t("assistants.areas.done") };
  const proposal = proposeAreas(token, catalogue);
  if (!proposal.ok) return { error: t(KEPT_TEXT[proposal.reason]) };
  if (proposal.fingerprint !== String(formData.get("fingerprint") ?? "")) return { error: t("assistants.areas.changed") };
  const written = await convertTokenToAreas(id, { scope: row.scope, grants: row.grants, ownerId: row.ownerId }, proposal.levels, proposal.grants);
  if (!written) return { error: t("assistants.areas.changed") };
  const levels = Object.entries(proposal.levels).map(([area, level]) => `${area}=${level}`).join(", ") || "none";
  await audit(user.email, "mcp.areas.convert", `${row.name}: ${proposal.before} allowed before, ${proposal.after} after; ${levels}; exceptions +${proposal.allowedApart.length} -${proposal.refusedApart.length}`.slice(0, 1000));
  revalidatePath(accessHref(id));
  revalidatePath(TEAM_HREF);
  return { ok: t("assistants.areas.done") };
}

/**
 * (T-095 part 5) Saves the levels by area of an access ALREADY in the new model (the screen « By area » of its page). Right `core:mcp.tokens`, checked here again.
 *  - The rows are computed again on the server from the row and the catalogue of NOW (services/mcp/areaScreen.ts); the form is accepted only if they are the ones
 *    the page showed (`fingerprint`, bound by the page), and the write is one statement that also checks the row did not change in between. Nothing takes effect before this.
 *  - Each level is clipped (`clipLevel`): never raised above what the owner may give or above "read" for a read-only access; an access without owner only goes down.
 *  - Raising an area to "manage" needs the confirmation the page asks (`confirmManage` names the area), when it opens actions that cannot be undone.
 *  - The exceptions per tool (`grants`) and the approval setting are never touched: publishing by area still waits for a person exactly as before.
 *  - Journal `mcp.areas.set`: the actions allowed before and after, and each area that changed.
 */
export async function setAreaLevelsAction(tokenId: string, fingerprint: string, _prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx({ right: "core:mcp.tokens" });
  const id = String(tokenId ?? "");
  const row = await prisma.apiToken.findUnique({ where: { id } });
  if (!row || row.revokedAt || row.categoryLevels === null) return { error: t("myai.error.missing") };
  const [token, catalogue] = await Promise.all([getTokenGrants(id), listMcpToolCatalogue()]);
  if (!token || token.categoryLevels === undefined) return { error: t("myai.error.missing") };
  const access = { ...token, categoryLevels: token.categoryLevels };
  const rows = areaRows(access, catalogue);
  if (screenFingerprint(access, rows) !== String(fingerprint ?? "")) return { error: t("assistants.areas.screen.changed") };
  const wanted: Record<string, McpLevel> = {};
  for (const r of rows) { const v = formData.get(`level.${r.area}`); if (isMcpLevel(v)) wanted[r.area] = v; }
  const next = levelsToWrite(access, rows, wanted);
  const confirmed = new Set(String(formData.get("confirmManage") ?? "").split(",").filter(Boolean));
  for (const r of rows) {
    if (next[r.area] === "manage" && levelRank(r.level) < levelRank("manage") && newlyManaged(r).length > 0 && !confirmed.has(r.area)) return { error: t("assistants.areas.screen.confirmNeeded", { area: t(`aim.area.${r.area}`) }) };
  }
  const changed = rows.filter((r) => (next[r.area] ?? "none") !== r.level);
  const before = allowedCount(access, catalogue);
  if (!changed.length) return { ok: t("assistants.areas.screen.saved", { n: before }) };
  const written = await saveAreaLevelsIfUnchanged(id, { scope: row.scope, grants: row.grants, categoryLevels: row.categoryLevels }, next);
  if (!written) return { error: t("assistants.areas.screen.changed") };
  const after = allowedCount({ ...access, categoryLevels: next }, catalogue);
  const what = changed.map((r) => `${r.area}=${r.level}>${next[r.area] ?? "none"}`).join(", ");
  await audit(user.email, "mcp.areas.set", `${row.name}: ${before} allowed before, ${after} after; ${what}`.slice(0, 1000));
  revalidatePath(accessHref(id));
  revalidatePath(TEAM_HREF);
  return { ok: t("assistants.areas.screen.saved", { n: after }) };
}

/**
 * (T-095 part 6) ONE choice of the advanced editor of an access in the new model (services/mcp/toolExceptions.ts): « Follows the area », « Always » or « Never » for
 * one action. Right `core:mcp.tokens`, checked here again.
 *  - The tool is computed again on the server from the row and the catalogue of NOW; the choice is accepted only if it is the one the page showed (`fingerprint`),
 *    and the write is one statement that also checks the row did not change in between.
 *  - A choice the page did not offer is refused with its reason, whatever is sent: « Always » on a tool no area may open (a reserved right), on a tool the owner's
 *    ceiling or the read-only scope would refuse anyway, or on an access without owner; « Follows the area » that would drop a `false` protecting an old core (C3).
 *  - Only `grants[tool]` changes: the levels by area and the approval setting are never touched (a request still waits for a person exactly as before).
 *  - Journal `mcp.areas.exception`: the access, the tool, the choice before and after.
 */
export async function setToolExceptionAction(tokenId: string, toolName: string, fingerprint: string, state: string): Promise<ActionState> {
  const { user, t } = await adminCtx({ right: "core:mcp.tokens" });
  const id = String(tokenId ?? "");
  const name = String(toolName ?? "");
  if (!isExceptionState(state)) return { error: t("assistants.areas.tools.unknown") };
  const row = await prisma.apiToken.findUnique({ where: { id } });
  if (!row || row.revokedAt || row.categoryLevels === null) return { error: t("myai.error.missing") };
  const [token, catalogue] = await Promise.all([getTokenGrants(id), listMcpToolCatalogue()]);
  if (!token || token.categoryLevels === undefined) return { error: t("myai.error.missing") };
  const access = { ...token, categoryLevels: token.categoryLevels };
  const tool = exceptionToolOf(access, catalogue, name);
  if (!tool) return { error: t("assistants.areas.tools.unknown") };
  if (tool.fingerprint !== String(fingerprint ?? "")) return { error: t("assistants.areas.screen.changed") };
  const label = tool.title;
  if (tool.state === state) return { ok: t(CHOICE_TEXT[state].done, { action: label }) };
  const block = tool.blocked[state];
  if (block) return { error: t(BLOCK_TEXT[block]) };
  const written = await saveGrantsIfUnchanged(id, { scope: row.scope, grants: row.grants, categoryLevels: row.categoryLevels }, grantsWithChoice(token.grants, name, state));
  if (!written) return { error: t("assistants.areas.screen.changed") };
  await audit(user.email, "mcp.areas.exception", `${row.name}: ${name} ${tool.state}>${state}`.slice(0, 1000));
  revalidatePath(accessHref(id));
  revalidatePath(TEAM_HREF);
  return { ok: t(CHOICE_TEXT[state].done, { action: label }) };
}
