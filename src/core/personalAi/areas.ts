import { prisma } from "@/core/db";
import { listMcpToolCatalogue } from "@/core/platform";
import { proposeAreas, type AreaProposalResult } from "@/core/services/mcp/areaConversion";
import { areaRows, screenFingerprint, type AreaRow, type ScreenAccess } from "@/core/services/mcp/areaScreen";
import { exceptionAreas, type ExceptionArea } from "@/core/services/mcp/toolExceptions";
import { getTokenGrants } from "@/core/services/mcp/tokens";
import type { OwnerState } from "@/core/services/mcp/ownerCeiling";
import { writeAreaLevels, writeConversion, writeToolException, type ConversionWrite, type ExceptionWrite, type LevelsWrite } from "@/core/mcpAreaWrites";
import { resolvePersonalOwner } from "./owner";

/**
 * (T-095 part 10) THE RIGHTS BY AREA OF A PERSON'S OWN ACCESS (Account › My AI accesses › one access). Every function takes the user id of the SIGNED-IN person (read
 * from the session by the caller, never from a form) and the id of an access; it acts only when that person OWNS the access (the owner is part of the query: someone
 * else's access is "missing", exactly like one that does not exist).
 *
 * THE CEILING IS THE PERSON. The screen and the writes use the access as `canUse` reads it, with its owner resolved NOW (`resolvePersonalOwner`: the person's current
 * level and rights). The pause of the access is ignored here (a pause stops the access, it does not narrow what it may be given): the counts say what the access does
 * once resumed. So the levels offered, the actions « Always » can give and the conversion are all bounded by what the person holds; a reserved right is never offered.
 *
 * Writing needs a person who may still have an AI access (`owner.active`): an access whose owner lost the right is inert, it can be paused or removed, not changed.
 *
 * THE CONVERSION RULE (part 4 asks `core:mcp.tokens` on the page Assistants IA). A person converts THEIR OWN access without that right, because the conversion is
 * proved to change nothing: it is proposed only when, for every action of the catalogue, the new rule answers what the old one did (`sameRights` in areaConversion.ts,
 * under the person's own ceiling), it is written only if the same proposal is computed again and the row did not change, and it is never proposed for an access whose
 * rights do not go through the boxes (full powers, a legacy access). Nothing widens, so nothing needs an administrator; anything else is not offered.
 */
export type OwnFailure = "missing" | "not_allowed";

type OwnRow = NonNullable<Awaited<ReturnType<typeof ownRow>>>;
async function ownRow(userId: string, tokenId: string) {
  return prisma.apiToken.findFirst({ where: { id: String(tokenId ?? ""), ownerId: String(userId ?? ""), revokedAt: null } });
}

/** The access as the person's own screen reads it: the owner is the person as resolved now, the pause aside. `null`: not theirs, revoked, or a connection that ended. */
async function ownAccess(userId: string, tokenId: string): Promise<{ row: OwnRow; token: NonNullable<Awaited<ReturnType<typeof getTokenGrants>>>; owner: OwnerState } | null> {
  const row = await ownRow(userId, tokenId);
  if (!row) return null;
  const [token, owner] = await Promise.all([getTokenGrants(row.id), resolvePersonalOwner(row.ownerId!)]);
  if (!token) return null;
  return { row, token: { ...token, personal: owner }, owner };
}

export type OwnAreaScreen =
  | { kind: "areas"; row: OwnRow; owner: OwnerState; access: ScreenAccess; rows: AreaRow[]; fingerprint: string; tools: ExceptionArea[]; fullPowers: boolean }
  | { kind: "old"; row: OwnRow; owner: OwnerState; conversion: AreaProposalResult };

/** What the person's page draws for one of their accesses, computed exactly as the writes below compute it again. `null`: not theirs. */
export async function ownAreaScreen(userId: string, tokenId: string): Promise<OwnAreaScreen | null> {
  const own = await ownAccess(userId, tokenId);
  if (!own) return null;
  const catalogue = await listMcpToolCatalogue();
  const { row, token, owner } = own;
  if (token.categoryLevels === undefined) return { kind: "old", row, owner, conversion: proposeAreas(token, catalogue) };
  const access: ScreenAccess = { ...token, categoryLevels: token.categoryLevels };
  const rows = areaRows(access, catalogue);
  return { kind: "areas", row, owner, access, rows, fingerprint: screenFingerprint(access, rows), tools: exceptionAreas(access, catalogue), fullPowers: token.keyPowers === true };
}

/** Is there anything to do on the person's page for this access? (the « Set by area » entry of its menu) An access by area, or one that converts with the same rights. */
export async function ownAreaEntry(userId: string, tokenId: string, catalogue?: Awaited<ReturnType<typeof listMcpToolCatalogue>>): Promise<boolean> {
  const own = await ownAccess(userId, tokenId);
  if (!own || !own.owner.active) return false;
  if (own.token.categoryLevels !== undefined) return own.token.keyPowers !== true;
  return proposeAreas(own.token, catalogue ?? (await listMcpToolCatalogue())).ok;
}

type Own<T> = T | { ok: false; reason: OwnFailure };

async function writable(userId: string, tokenId: string) {
  const own = await ownAccess(userId, tokenId);
  if (!own) return { fail: "missing" as const };
  if (!own.owner.active) return { fail: "not_allowed" as const };
  const user = await prisma.user.findUnique({ where: { id: own.row.ownerId! }, select: { email: true } });
  if (!user) return { fail: "missing" as const };
  return { own, actor: user.email };
}

/** A write of the person on their own access: the "raise" refusal (raise.ts) cannot happen there, the person being the owner. */
type OwnWrite<T> = Exclude<T, { ok: false; reason: "raise" }>;

/** The person saves the levels by area of their own access (see `writeAreaLevels`): clipped to what they hold, journal `mcp.areas.set` in their name. */
export async function setOwnAreaLevels(userId: string, tokenId: string, fingerprint: string, form: FormData): Promise<Own<OwnWrite<LevelsWrite>>> {
  const w = await writable(userId, tokenId);
  if ("fail" in w) return { ok: false, reason: w.fail! };
  const { row, token } = w.own;
  if (row.categoryLevels === null || token.categoryLevels === undefined) return { ok: false, reason: "missing" };
  const r = await writeAreaLevels({ id: row.id, row: { name: row.name, scope: row.scope, grants: row.grants, categoryLevels: row.categoryLevels }, access: { ...token, categoryLevels: token.categoryLevels }, catalogue: await listMcpToolCatalogue(), fingerprint, form, actor: w.actor, actorId: userId });
  return r.ok === false && r.reason === "raise" ? { ok: false, reason: "missing" } : (r as Own<OwnWrite<LevelsWrite>>); // the person owns this access: a raise is theirs, never refused
}

/** The person makes one choice of the advanced editor on their own access (see `writeToolException`): « Always » only for an action they hold, never a reserved one. */
export async function setOwnToolException(userId: string, tokenId: string, tool: string, fingerprint: string, state: unknown): Promise<Own<OwnWrite<ExceptionWrite>>> {
  const w = await writable(userId, tokenId);
  if ("fail" in w) return { ok: false, reason: w.fail! };
  const { row, token } = w.own;
  if (row.categoryLevels === null || token.categoryLevels === undefined) return { ok: false, reason: "missing" };
  const r = await writeToolException({ id: row.id, row: { name: row.name, scope: row.scope, grants: row.grants, categoryLevels: row.categoryLevels }, access: { ...token, categoryLevels: token.categoryLevels }, catalogue: await listMcpToolCatalogue(), tool, fingerprint, state, actor: w.actor, actorId: userId });
  return r.ok === false && r.reason === "raise" ? { ok: false, reason: "missing" } : (r as Own<OwnWrite<ExceptionWrite>>);
}

/** The person converts their own access to rights by area, with the same rights (the rule at the top of this file). */
export async function convertOwnAccess(userId: string, tokenId: string, fingerprint: string): Promise<Own<ConversionWrite>> {
  const w = await writable(userId, tokenId);
  if ("fail" in w) return { ok: false, reason: w.fail! };
  const { row, token } = w.own;
  return writeConversion({ id: row.id, row: { name: row.name, scope: row.scope, grants: row.grants, ownerId: row.ownerId! }, access: token, catalogue: await listMcpToolCatalogue(), fingerprint, actor: w.actor });
}
