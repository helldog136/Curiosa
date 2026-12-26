import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { adminCtx } from "@/core/admin";
import { adminTitle } from "@/core/adminTitle";
import { isOwner } from "@/core/permissions";
import { oldTabTarget, type RawQuery } from "@/core/services/mcp/assistantsLinks";
import { AssistantList } from "./AssistantList";
import { AssistantsShell } from "./AssistantsShell";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => t("assistants.title"));
}

/**
 * AI assistants, the list: every access of the site and what happens to its risky actions, for the owner and the technical coordination. The other views have their own address
 * (requests, history, settings); the old `?tab=` ones are sent there, after the gate, so that no bookmark and no e-mail already sent is a dead link.
 */
export default async function AssistantsPage({ searchParams }: { searchParams: Promise<RawQuery> }) {
  const ctx = await adminCtx({ right: "core:mcp.tokens" });
  const query = await searchParams;
  const moved = oldTabTarget(query);
  if (moved) redirect(moved);
  return (
    <AssistantsShell ctx={ctx} current="list">
      <AssistantList t={ctx.t} viewerId={ctx.user.id} owner={isOwner(ctx.user)} state={typeof query.state === "string" ? query.state : undefined} />
    </AssistantsShell>
  );
}
