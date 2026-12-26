import type { Metadata } from "next";
import { adminCtx } from "@/core/admin";
import { adminTitle } from "@/core/adminTitle";
import { markSeen } from "@/core/maintenance/settings";
import { REQUEST_NOTICES, type RawQuery } from "@/core/services/mcp/assistantsLinks";
import { RequestsTab } from "../RequestsTab";
import { AssistantsShell } from "../AssistantsShell";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => `${t("assistants.title")} \u00b7 ${t("assistants.tab.requests")}`);
}

/** AI assistants, « Requests to approve »: what waits for an agreement, and how to be told about it. */
export default async function AssistantsRequestsPage({ searchParams }: { searchParams: Promise<RawQuery> }) {
  const ctx = await adminCtx({ right: "core:mcp.tokens" });
  const query = await searchParams;
  const notice = REQUEST_NOTICES.find((n) => n === query.notice);
  await markSeen(); // seeing the requests or the history is having seen what the assistants did: the badge of the menu starts again (requests that wait stay counted)
  return <AssistantsShell ctx={ctx} current="requests"><RequestsTab t={ctx.t} locale={ctx.locale} defaultLocale={ctx.config.defaultLocale} notice={notice} /></AssistantsShell>;
}
