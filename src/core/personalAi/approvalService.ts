import type { Prisma } from "@prisma/client";
import { prisma } from "@/core/db";
import { record } from "@/core/auditRecord";
import { approvalSubject, directRefusal, isStrictPersonal } from "@/core/maintenance/approval";
import { askFirstIn, changeApprovalModes, getApprovalMode, getApprovalModes, setApprovalMode, type ApprovalMode } from "@/core/maintenance/settings";
import { isStrictPersonalToken } from "@/core/services/mcp/tokens";
import { resolvePersonalOwner } from "./owner";
import { getPersonalPolicy } from "./policy";
import { mayRaise } from "./raise";
import type { PersonalResult } from "./service";

/**
 * THE ONE DOOR to the setting "ask me first / act without asking" of an access (ADR 0013, step 2). Nothing else in `src` writes it: `maintenance/settings.ts` only holds the
 * stored value, and a test reads the source tree. What the setting MEANS is not decided here: that is the rule of `maintenance/approval.ts`, which reads the stored value itself.
 *
 *   who                                            what                                                            function
 *   the person the access belongs to               "ask first" always; "act" for a key, while the site switch is on  setOwnPersonalApproval
 *                                                  (never for an older access: `direct_old`; one that already acts is left as it is)
 *   a holder of `core:mcp.tokens` (caller checks)   "ask first" always; "act" only for a legacy or independent         setApprovalAsManager
 *                                                  access that this person may raise (raise.ts)
 *   the site switch turned off (direct.ts)          every strict personal access back on "ask first"                  resetPersonalApprovals
 *   the site switch turned on (direct.ts)           the same reset, in the transaction that turns it on              resetPersonalApprovalsIn
 *   an access without owner gets one (owners.ts)    that access back on "ask first", in the same transaction         askFirstForNewOwner
 *   a new OAuth connection                         "ask first"                                                     startAskingFirst
 *
 * Simultaneous changes never undo one another (`changeApprovalModes`), and "act" on a strict access is written only while the switch is on AT THE WRITE, in the same transaction:
 * the switch is stored as off before the reset runs, so an "act" is either written before (the reset sees it) or refused.
 *
 * An "act" never comes back by itself (step 3c): what a strict access holds when the switch goes from off to on, or what an access held before it had a person, was not chosen by that
 * person with the switch on, so it is taken away in the same transaction. Legacy and independent accesses keep theirs when the switch moves.
 *
 * No function stores "act" without one of these checks. An unreadable stored value counts as "ask first" (settings.ts). The password is asked where it always was: by the site
 * switch (direct.ts), not here.
 */
export { getApprovalMode, getApprovalModes, type ApprovalMode };

/**
 * "Ask me first" (default) or "act without asking" for one of the person's own accesses. "Act without asking" needs ALL of: the site switch is on (`allowDirect`, set only by the
 * owner of the site: ./direct.ts), the access is a KEY (an OAuth connection always asks: `direct_oauth`), and the person is
 * still allowed to have one (an inert access changes nothing). "Ask first" is always possible for an active access.
 */
export async function setOwnPersonalApproval(userId: string, tokenId: string, mode: ApprovalMode): Promise<PersonalResult> {
  const user = await prisma.user.findUnique({ where: { id: String(userId ?? "") }, select: { id: true, name: true, email: true } });
  // Never another person's access: the owner is part of the query.
  const row = user ? await prisma.apiToken.findFirst({ where: { id: String(tokenId ?? ""), ownerId: user.id, revokedAt: null } }) : null;
  if (!user || !row) return { ok: false, reason: "missing" };
  if (!(await resolvePersonalOwner(user.id)).active) return { ok: false, reason: "not_allowed" };
  if (mode === "direct") {
    const subject = await approvalSubject(row.id);
    // An OLDER access (it has an owner but predates owners: not strict) never goes from "ask first" to "act" by this door: the screen never offers it, and the server says the same. One that already
    // acts is not touched (nothing is taken away, nothing is written). The refusal is in the journal in plain words.
    if (!isStrictPersonal(subject)) {
      if ((await getApprovalMode(row.id)) === "direct") return { ok: true };
      await record({ actor: user.email, kind: "person", action: "mcp.personal.approval", target: `${user.name}: ${row.name} is an older access: it cannot be set to act without asking` }, { max: { target: 300 } });
      return { ok: false, reason: "direct_old" };
    }
    const refusal = directRefusal(subject, (await getPersonalPolicy()).allowDirect);
    if (refusal) return { ok: false, reason: refusal };
    // Asked again at the write: the switch may have been turned off since the line above.
    if (!(await setApprovalMode(row.id, "direct", async (tx) => !directRefusal(subject, (await getPersonalPolicy(tx)).allowDirect)))) return { ok: false, reason: "direct_off" };
  } else await setApprovalMode(row.id, "human");
  await record({ actor: user.email, kind: "person", action: "mcp.personal.approval", target: `${user.name}: ${row.name} ${mode === "direct" ? "now acts without asking" : "now asks first"}` }, { max: { target: 300 } });
  return { ok: true };
}

/**
 * The same setting for someone who manages the accesses (the caller has checked `core:mcp.tokens`). "Ask first" is accepted for every access that is not removed. "Act without
 * asking" is refused for a strict personal access whoever asks, the owner of the site included (`owner_chooses`: it is the choice of the person it belongs to, on their own
 * screen, with its confirmation); for a legacy or independent one it is a raise (`raise`: raise.ts). A refusal writes nothing.
 */
export async function setApprovalAsManager(actor: { id: string; email: string }, tokenId: string, mode: ApprovalMode): Promise<{ ok: true } | { ok: false; reason: "missing" | "owner_chooses" | "raise" }> {
  const row = await prisma.apiToken.findUnique({ where: { id: String(tokenId ?? "") }, select: { id: true, name: true, revokedAt: true, ownerId: true } });
  if (!row || row.revokedAt) return { ok: false, reason: "missing" };
  const next: ApprovalMode = mode === "direct" ? "direct" : "human";
  if (next === "direct") {
    if (await isStrictPersonalToken(row.id)) return { ok: false, reason: "owner_chooses" };
    if (!(await mayRaise(actor.id, row.id))) return { ok: false, reason: "raise" };
    // Asked again at the write: the access may have been given an owner since the lines above, and it is then another question. An owner is set once, so this starts again once at most.
    const same = async (tx: Prisma.TransactionClient) => (await tx.apiToken.findUnique({ where: { id: row.id }, select: { ownerId: true } }))?.ownerId === row.ownerId;
    if (!(await setApprovalMode(row.id, "direct", same))) return setApprovalAsManager(actor, tokenId, mode);
  } else await setApprovalMode(row.id, next);
  await record({ actor: actor.email, action: "mcp.maintenance.mode", target: `${row.name}: ${next}` });
  return { ok: true };
}

const strictAmong = async (client: Pick<Prisma.TransactionClient, "apiToken">, ids: string[]): Promise<string[]> =>
  (await client.apiToken.findMany({ where: { id: { in: ids }, ownerId: { not: null }, coarseCeiling: false }, select: { id: true } })).map((r) => r.id);

/** The site switch was turned off: every strict personal access goes back to "ask first". Legacy and independent accesses keep their stored mode. Returns how many changed. */
export async function resetPersonalApprovals(): Promise<number> {
  let count = 0;
  await changeApprovalModes(async (modes) => {
    const direct = Object.keys(modes);
    const strict = direct.length ? await strictAmong(prisma, direct) : [];
    for (const id of strict) delete modes[id];
    count = strict.length;
    return count ? modes : null;
  });
  return count;
}

/** The same reset inside the transaction that turns the switch on (it holds the write lock): no "act" stored before that moment is ever read with the switch on. */
export async function resetPersonalApprovalsIn(tx: Prisma.TransactionClient): Promise<number> {
  return askFirstIn(tx, (direct) => strictAmong(tx, direct));
}

/**
 * Inside the transaction that gives an owner to an access that had none (it holds the write lock): the "act" chosen before was not the choice of that person, so the access asks first,
 * whatever the site switch says and whatever the age of the access. True when it did act. The 0.49 migration does not call it: it moves no setting.
 */
export async function askFirstForNewOwner(tx: Prisma.TransactionClient, tokenId: string): Promise<boolean> {
  return (await askFirstIn(tx, async () => [tokenId])) > 0;
}

/** A new OAuth connection is born on "ask first", whatever an earlier access may have left behind. */
export async function startAskingFirst(tokenId: string): Promise<void> {
  await setApprovalMode(tokenId, "human");
}
