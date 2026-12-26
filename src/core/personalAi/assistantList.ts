import { prisma } from "@/core/db";
import { connectionsOf } from "@/core/oauth/connections";
import { listMcpToolCatalogue } from "@/core/platform";
import { ALWAYS_LISTED, canUse, dangerousUnderFullPowers, type AccessToken } from "@/core/services/mcp/access";
import { accessOfRow, OAUTH_KIND } from "@/core/services/mcp/tokens";
import { approvalView, type ApprovalView } from "./approvalView";
import { sweepOrphanedAccesses } from "./lifecycle";
import { resolvePersonalOwner } from "./owner";
import { levelOfRow, type AccessLevel } from "./service";

/**
 * THE ONE LIST of the AI assistants for the people who manage them (ADR 0013, decision 1): every access that is not removed, whoever it belongs to and whatever it may do,
 * once. It changes no right and no setting, but reading it starts the safety sweep first (`sweepOrphanedAccesses`): an access whose person no longer exists is revoked then.
 * The caller has checked `core:mcp.tokens`.
 */
export type AssistantState = "active" | "paused" | "stopped" | "ended" | "none";
export type AssistantRow = {
  id: string; name: string; level: AccessLevel;
  owner: { id: string; name: string; email: string } | null;
  /** none: it never had an owner; paused; stopped: its person may no longer have one; ended: a connection past its end; active. */
  state: AssistantState;
  /** A pause does something: the access is neither paused nor a connection past its end, and its person may have one. */
  pausable: boolean;
  /** It has at least one upkeep action, or one that asks (the two actions every access has do not count). */
  upkeep: boolean;
  /** It has at least one action that deletes, publishes or asks. */
  risky: boolean;
  approval: ApprovalView;
};

/** Oldest first. The rights read are the real ones (levels by area, ceiling of the person); a pause does not hide what the access comes back with. */
export async function assistantList(viewerId: string): Promise<AssistantRow[]> {
  await sweepOrphanedAccesses().catch(() => []); // an access whose person is gone is revoked before the list is read
  const [rows, catalogue, users] = await Promise.all([
    prisma.apiToken.findMany({ where: { revokedAt: null }, orderBy: { createdAt: "asc" } }),
    listMcpToolCatalogue(),
    prisma.user.findMany({ select: { id: true, name: true, email: true } }),
  ]);
  const connections = await connectionsOf(rows);
  const people = new Map(users.map((u) => [u.id, u]));
  const states = new Map<string, Awaited<ReturnType<typeof resolvePersonalOwner>>>();
  for (const { ownerId } of rows) if (ownerId && !states.has(ownerId)) states.set(ownerId, await resolvePersonalOwner(ownerId));
  const tools = catalogue.filter((x) => !x.instanceOptedOut && !ALWAYS_LISTED.has(x.name));
  const out: AssistantRow[] = [];
  for (const row of rows) {
    const person = row.ownerId ? states.get(row.ownerId) : undefined;
    // `personal` as the person is now, the pause aside; left out when the person may no longer have an access (their ceiling is then empty, not lower).
    const token: AccessToken = { ...(await accessOfRow(row)), personal: person?.active ? person : undefined };
    const has = tools.filter((x) => canUse(x, token));
    const ended = row.kind === OAUTH_KIND && connections.get(row.id)?.live !== true;
    const pausable = !!row.ownerId && !ended && !row.pausedAt && person?.active === true;
    out.push({
      id: row.id, name: row.name, level: levelOfRow(row), owner: (row.ownerId && people.get(row.ownerId)) || null, pausable,
      state: !row.ownerId ? "none" : ended ? "ended" : row.pausedAt ? "paused" : pausable ? "active" : "stopped",
      upkeep: has.some((x) => x.source === "maintenance" || x.request), risky: has.some(dangerousUnderFullPowers),
      approval: await approvalView(viewerId, row),
    });
  }
  return out;
}
