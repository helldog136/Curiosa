import { approvalContext } from "@/core/maintenance/approval";
import { resolvePersonalOwner } from "@/core/personalAi/owner";
import type { Translator } from "@/core/i18n/dictionary";

/**
 * AN OLDER ACCESS THAT ACTS ALONE, as the person it belongs to sees it on My account (list and page of the access). An older access (from before every access had an owner) set to
 * "act without asking" runs its risky actions whatever the site switch says. The mode is the one a run reads (`approvalContext`), never a guess of this screen. Nothing for a personal
 * access: it follows the switch and has its own choice. Nothing either once the person may no longer have an access, paused or not: it does nothing, and the server would refuse a change.
 * Reading only: the one change offered to the person is "ask first" (`setMyAccessApprovalAction`). `approvalView` is not used here: its "admin" control stands for an action that
 * asks for the right to manage the accesses, which this person may not hold.
 */
export async function oldAccessActsAlone(userId: string, accessId: string): Promise<boolean> {
  const { strict, mode } = await approvalContext(accessId);
  return !strict && mode === "direct" && (await resolvePersonalOwner(userId)).active;
}

/** The words of the full powers pill: the usual ones say that every request waits, which is not true of an access that acts alone. */
export const fullPowersWhy = (t: Translator, actsAlone: boolean): string => t(actsAlone ? "myai.old.powersWhy" : "myai.fullpowers.why");
