import { prisma } from "@/core/db";
import { approvalContext, approvalSubject, directRefusal } from "@/core/maintenance/approval";
import { connectionsOf } from "@/core/oauth/connections";
import { listMcpToolCatalogue } from "@/core/platform";
import { ALWAYS_LISTED, canUse, type AccessToken } from "@/core/services/mcp/access";
import { accessOfRow, OAUTH_KIND } from "@/core/services/mcp/tokens";
import type { ApprovalMode } from "./approvalService";
import { sweepOrphanedAccesses } from "./lifecycle";
import { resolvePersonalOwner } from "./owner";
import { ownerNames } from "./owners";
import { getPersonalPolicy } from "./policy";
import { mayRaise } from "./raise";

/**
 * WHAT THE SCREENS SHOW OF "ask me first / act without asking". Reading only: nothing here decides or changes a right. The mode comes from the rule the run reads
 * (`approvalContext`), and `control` only says which existing server action would accept this viewer, so that no screen draws a choice that is refused (R35):
 *   - "own": the viewer owns this strict personal key, the site switch is on and the viewer may still have an access: `setMyAccessApprovalAction` (`setOwnPersonalApproval`);
 *   - "admin": a legacy or independent access that the viewer may raise, or may at least put back on "ask first": `setApprovalAction` (`setApprovalAsManager`);
 *   - "read": nobody else chooses here; the state is shown.
 * Each action checks everything again.
 */
export type ApprovalControl = "own" | "admin" | "read";
export type ApprovalView = { /** The mode that applies NOW. */ mode: ApprovalMode; strict: boolean; oauth: boolean; /** The site switch is what keeps this access on "ask first". */ switchedOff: boolean; control: ApprovalControl };

export async function approvalView(viewerId: string, access: { id: string; ownerId: string | null; kind: string }): Promise<ApprovalView> {
  const { strict, mode } = await approvalContext(access.id);
  const oauth = access.kind === OAUTH_KIND;
  if (!strict) return { mode, strict, oauth, switchedOff: false, control: mode === "direct" || (await mayRaise(viewerId, access.id)) ? "admin" : "read" };
  const refusal = directRefusal(await approvalSubject(access.id), (await getPersonalPolicy()).allowDirect);
  const own = refusal === null && access.ownerId === viewerId && (await resolvePersonalOwner(viewerId)).active;
  return { mode, strict, oauth, switchedOff: refusal === "direct_off", control: own ? "own" : "read" };
}

/** The name of the owner of the site (the oldest account of level "owner"): who to ask to turn the site switch on. */
export async function siteOwnerName(): Promise<string | null> {
  return (await prisma.user.findFirst({ where: { role: "owner" }, orderBy: { createdAt: "asc" }, select: { name: true } }))?.name ?? null;
}

export type UpkeepAccess = { id: string; name: string; ownerId: string | null; ownerName: string | null; state: "active" | "paused" | "stopped"; /** It has at least one action that deletes or asks. */ risky: boolean; approval: ApprovalView };

/**
 * Every access, WHOEVER IT BELONGS TO, that is neither removed nor an ended connection and that has at least one upkeep action or one action that asks. The rights are the
 * real ones (levels by area, ceiling of the person). A pause does not hide an access, and neither does a person who may no longer have one: it comes back with what it had.
 * The two actions every access has (`ALWAYS_LISTED`) do not count. The caller has checked `core:mcp.tokens`.
 */
export async function upkeepAccesses(viewerId: string): Promise<UpkeepAccess[]> {
  await sweepOrphanedAccesses().catch(() => []);
  const [rows, catalogue, names] = await Promise.all([prisma.apiToken.findMany({ where: { revokedAt: null }, orderBy: { createdAt: "desc" } }), listMcpToolCatalogue(), ownerNames()]);
  const connections = await connectionsOf(rows);
  const tools = catalogue.filter((x) => (x.source === "maintenance" || x.request) && !x.instanceOptedOut && !ALWAYS_LISTED.has(x.name));
  const out: UpkeepAccess[] = [];
  for (const row of rows) {
    if (row.kind === OAUTH_KIND && connections.get(row.id)?.live !== true) continue;
    const owner = row.ownerId ? await resolvePersonalOwner(row.ownerId) : null;
    // `personal` as the person is now, the pause aside; left out when the person may no longer have an access (their ceiling is then empty, not lower).
    const token: AccessToken = { ...(await accessOfRow(row)), personal: owner?.active ? owner : undefined };
    const has = tools.filter((x) => canUse(x, token));
    if (has.length === 0) continue;
    out.push({
      id: row.id, name: row.name, ownerId: row.ownerId, ownerName: row.ownerId ? names.get(row.ownerId) ?? null : null,
      state: owner && !owner.active ? "stopped" : owner && row.pausedAt ? "paused" : "active",
      risky: has.some((x) => x.destructive || x.request), approval: await approvalView(viewerId, row),
    });
  }
  return out;
}
