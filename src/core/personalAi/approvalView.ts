import { prisma } from "@/core/db";
import { approvalContext, approvalSubject, directRefusal } from "@/core/maintenance/approval";
import { OAUTH_KIND } from "@/core/services/mcp/tokens";
import type { ApprovalMode } from "./approvalService";
import { resolvePersonalOwner } from "./owner";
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
