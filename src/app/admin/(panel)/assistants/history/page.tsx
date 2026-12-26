import type { Metadata } from "next";
import { adminCtx } from "@/core/admin";
import { adminTitle } from "@/core/adminTitle";
import { markSeen } from "@/core/maintenance/settings";
import { HistoryTab } from "../HistoryTab";
import { AssistantsShell } from "../AssistantsShell";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => `${t("assistants.title")} \u00b7 ${t("assistants.tab.history")}`);
}

/** AI assistants, « History »: the requests answered and what the assistants did directly. */
export default async function AssistantsHistoryPage() {
  const ctx = await adminCtx({ right: "core:mcp.tokens" });
  await markSeen(); // seeing the requests or the history is having seen what the assistants did: the badge of the menu starts again (requests that wait stay counted)
  return <AssistantsShell ctx={ctx} current="history"><HistoryTab t={ctx.t} locale={ctx.locale} defaultLocale={ctx.config.defaultLocale} advanced={ctx.advanced} /></AssistantsShell>;
}
