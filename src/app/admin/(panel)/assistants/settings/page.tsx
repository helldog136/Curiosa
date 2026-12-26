import type { Metadata } from "next";
import { adminCtx } from "@/core/admin";
import { adminTitle } from "@/core/adminTitle";
import { isOwner } from "@/core/permissions";
import { AccessTab } from "../AccessTab";
import { AssistantsShell } from "../AssistantsShell";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => `${t("assistants.title")} \u00b7 ${t("assistants.tab.settings")}`);
}

/** AI assistants, « Settings »: what is common to all the assistants. */
export default async function AssistantsSettingsPage() {
  const ctx = await adminCtx({ right: "core:mcp.tokens" });
  return <AssistantsShell ctx={ctx} current="settings"><AccessTab t={ctx.t} locale={ctx.locale} advanced={ctx.advanced} owner={isOwner(ctx.user)} /></AssistantsShell>;
}
