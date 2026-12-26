import type { Prisma } from "@prisma/client";
import { prisma } from "@/core/db";
import { setSetting } from "@/core/settings";
import { PERSONAL_AI_RIGHT } from "@/core/auth/rights";

/**
 * POLICY OF PERSONAL AI ASSISTANTS (core 0.46.0): who may have an AI that belongs to them.
 *
 *   allowed(person) = override is not "deny"  AND  (override is "allow"  OR  the person holds the right `core:ai.personal`)
 *
 * (0.47.0) Every AI access belongs to a person, so the old master switch ("personal assistants on/off") is gone: the global AI switch is `mcp.enabled` (setMcpEnabled). The stored
 * `enabled` flag is ignored and always read as true; only `allowDirect` is still a real option.
 * - `core:ai.personal` is a delegable right of the roles system (administrators, the coordinator and the owner hold it; editors do not; a custom role can carry it).
 * - The per-person override is the column `User.personalAi` (`inherit` | `allow` | `deny`). "allow" never raises the rights of the person: the ceiling still bounds the AI.
 * - `allowDirect` (default off): a person may choose "act without asking" for their own AI only when the policy allows it.
 * Stored as ONE core setting, `mcp.personalPolicy`, read straight from the database (never from the cache): a change is effective on the next request, in any process.
 * Changed only by holders of `core:mcp.tokens` (the admin actions check it; no MCP tool can).
 */
export const PERSONAL_POLICY_KEY = "mcp.personalPolicy";
export type PersonalPolicy = { enabled: boolean; allowDirect: boolean };
export const DEFAULT_POLICY: PersonalPolicy = { enabled: true, allowDirect: false };
export type Override = "inherit" | "allow" | "deny";
export const isOverride = (v: unknown): v is Override => v === "inherit" || v === "allow" || v === "deny";

/** Anything unreadable gives the safe default (switched off). Only the literal `true` switches a flag on. `client`: the open transaction of a caller that must read it there. */
export async function getPersonalPolicy(client: Pick<Prisma.TransactionClient, "setting"> = prisma): Promise<PersonalPolicy> {
  return policyOf((await client.setting.findUnique({ where: { key_locale: { key: PERSONAL_POLICY_KEY, locale: "" } } }))?.value);
}
function policyOf(text: string | undefined): PersonalPolicy {
  if (text === undefined) return { ...DEFAULT_POLICY };
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? { enabled: true, allowDirect: v.allowDirect === true } : { ...DEFAULT_POLICY };
  } catch { return { ...DEFAULT_POLICY }; }
}

/** The raw write. The site switch is turned ON by `turnAllowDirectOn` only (direct.ts), never by this function: it does not put the stored choices back on "ask first". */
export async function setPersonalPolicy(patch: Partial<PersonalPolicy>): Promise<PersonalPolicy> {
  const now = await getPersonalPolicy();
  const next: PersonalPolicy = { enabled: true, allowDirect: patch.allowDirect === undefined ? now.allowDirect : patch.allowDirect === true };
  await setSetting(PERSONAL_POLICY_KEY, next);
  return next;
}

const SWITCH_TRIES = 60;
/**
 * Turns `allowDirect` from off to ON, with `also` in the SAME transaction: both are stored or neither is. The row of the policy is written first, and only if it still holds the text
 * that said "off"; the write lock is then held, so `also` (through `tx` only) sees a state that nobody changes before the commit. Returns what `also` returned, or null when the
 * switch was already on: nothing is written and `also` does not run.
 */
export async function turnAllowDirectOn<T>(also: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T | null> {
  const key = PERSONAL_POLICY_KEY, value = JSON.stringify({ enabled: true, allowDirect: true } satisfies PersonalPolicy);
  for (let i = 1; i <= SWITCH_TRIES; i++) {
    const text = (await prisma.setting.findUnique({ where: { key_locale: { key, locale: "" } } }))?.value;
    if (policyOf(text).allowDirect) return null;
    try {
      const done = await prisma.$transaction(async (tx) => {
        if (text === undefined) await tx.setting.create({ data: { key, locale: "", value } });
        else if ((await tx.setting.updateMany({ where: { key, locale: "", value: text }, data: { value } })).count !== 1) return null;
        return { result: await also(tx) };
      });
      if (done) return done.result;
    } catch (e) {
      if ((e as { code?: string })?.code !== "P2002") throw e; // P2002: someone else created the row first
    }
    await new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(2 * i, 40)));
  }
  throw new Error("The site switch kept changing while it was being written: nothing was changed. Try again.");
}

/**
 * Turns `allowDirect` OFF inside the transaction that restores a backup (backup/restore.ts), which may just have written it as on: the restored site is never seen with the switch on.
 * Nothing is written when it is already off. The stored choices of the accesses stay as they are: `turnAllowDirectOn` puts the strict ones back on "ask first". True when it was on;
 * throws (so nothing of the restore is stored) if it is still on after the write.
 */
export async function turnAllowDirectOffIn(tx: Prisma.TransactionClient): Promise<boolean> {
  if (!(await getPersonalPolicy(tx)).allowDirect) return false;
  await tx.setting.updateMany({ where: { key: PERSONAL_POLICY_KEY, locale: "" }, data: { value: JSON.stringify(DEFAULT_POLICY) } });
  if ((await getPersonalPolicy(tx)).allowDirect) throw new Error("acting without asking could not be turned off");
  return true;
}

/** Pure: may this person have a personal AI under this policy? `holdsRight`: the person holds `core:ai.personal` (and is not locked: see `can`). */
export function personalAiAllowed(policy: PersonalPolicy, override: string, holdsRight: boolean): boolean {
  if (override === "deny") return false;
  return override === "allow" || holdsRight;
}

export { PERSONAL_AI_RIGHT };

/** Per-person override (a holder of `core:mcp.tokens` decides; the caller checked it). Unknown person: false. */
export async function setPersonOverride(userId: string, value: Override): Promise<boolean> {
  if (!isOverride(value)) return false;
  const r = await prisma.user.updateMany({ where: { id: String(userId ?? "") }, data: { personalAi: value } });
  // (T-022 part 2) "deny" ends the person's OAuth accesses (revoked, not inert); keys keep their behaviour (inert until allowed again).
  if (r.count === 1 && value === "deny") await (await import("@/core/oauth/lifecycle")).sweepOAuthOfLostOwners().catch(() => 0);
  return r.count === 1;
}
