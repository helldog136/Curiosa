import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { adminTitle } from "@/core/adminTitle";
import { ACCOUNT_HREF } from "@/core/adminLinks";
import { prisma } from "@/core/db";
import { ARM_COOKIE, pendingApproval } from "@/core/oauth/flow";
import { OAUTH_CARD_READY } from "@/core/oauth/ready";
import { EmptyState } from "@/components/admin/EmptyState";
import { PageHeader } from "@/components/admin/Page";
import { ui } from "@/components/admin/ui";
import { approveConnectionAction, refuseConnectionAction } from "./actions";
import { ApprovalView } from "./ApprovalView";
import { listMcpToolCatalogue } from "@/core/platform";
import { personalLevelAreas } from "@/core/personalAi/service";
import { areasPresent } from "@/core/services/mcp/presets";
import { presetSummary } from "@/core/services/mcp/presetTexts";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => t("connect.title"));
}

const ERRORS = new Set(["window", "identity", "client", "request", "busy"]);

/**
 * (T-022 part 2) THE APPROVAL SCREEN of an assistant connection. Reached only from /api/oauth/authorize (an opaque request id; the parameters stay on the server).
 * What it shows (note §15 points 2 and 3, review C1, C3): the assistant as recognised by the allow-list (never the name the application gave itself, which comes second, quoted),
 * the destination host (MCP 2025-11-25, "MUST clearly display the redirect URI hostname"), for whom, how old the request is, whether another request replaced one,
 * the SAME level selector as a new access ("read" preselected; a higher level is an explicit choice; never tool by tool), the life of the access (90 days by default).
 * Never in a frame, no referrer, not cached (next.config.mjs). "Not found" whenever `OAUTH_CARD_READY` is set back to false. The screen itself: ApprovalView.tsx.
 */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<{ req?: string; error?: string }> }) {
  if (!OAUTH_CARD_READY) notFound();
  const { t, user } = await adminCtx("member");
  const { req, error } = await searchParams;
  const back = <a href={ACCOUNT_HREF} className={ui.btnPrimary}>{t("connect.back")}</a>;
  const header = <PageHeader title={t("connect.title")} intro={t("connect.intro")} />;
  if (error || !req) {
    return <div className="space-y-6">{header}<EmptyState title={t(`connect.err.${ERRORS.has(String(error)) ? error : "window"}`)} action={back} testid="connect-error" /></div>;
  }
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { sessionVersion: true } });
  const pending = await pendingApproval({ userId: user.id, sessionVersion: row?.sessionVersion ?? -1, cookie: (await cookies()).get(ARM_COOKIE)?.value ?? null, requestId: String(req) });
  if (!pending.ok) {
    return <div className="space-y-6">{header}<EmptyState title={t(pending.reason === "not_allowed" ? "myai.error.notAllowed" : pending.reason === "off" ? "connect.err.off" : "connect.err.window")} action={back} testid="connect-error" /></div>;
  }
  // (T-095 part 7) What each level gives the connection, by area, as computed for a new access of that level (clipped to this person).
  const present = areasPresent(await listMcpToolCatalogue());
  const areas = Object.fromEntries(await Promise.all(pending.view.levels.map(async (l) => [l, presetSummary(t, await personalLevelAreas(user.id, l), present)] as const)));
  return (
    <div className="space-y-6">
      {header}
      <ApprovalView t={t} view={pending.view} personName={user.name} approve={approveConnectionAction} refuse={refuseConnectionAction} areas={areas} />
    </div>
  );
}
