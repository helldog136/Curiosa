import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { adminTitle } from "@/core/adminTitle";
import { ACCOUNT_HREF } from "@/core/adminLinks";
import { prisma } from "@/core/db";
import { ARM_COOKIE, DEFAULT_DAYS, LIFETIMES, pendingApproval } from "@/core/oauth/flow";
import { OAUTH_CARD_READY } from "@/core/oauth/ready";
import { ActionForm } from "@/components/admin/ActionForm";
import { EmptyState } from "@/components/admin/EmptyState";
import { HelpTip } from "@/components/admin/HelpTip";
import { Callout, PageHeader, Panel } from "@/components/admin/Page";
import { Segmented } from "@/components/admin/Segmented";
import { StatusPill } from "@/components/admin/StatusPill";
import { ui } from "@/components/admin/ui";
import { identityKey } from "../ConnectAssistantCard";
import { approveConnectionAction, refuseConnectionAction } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => t("connect.title"));
}

const ERRORS = new Set(["window", "identity", "client", "request", "busy"]);

/**
 * (T-022 part 2) THE APPROVAL SCREEN of an assistant connection. Reached only from /api/oauth/authorize (an opaque request id; the parameters stay on the server).
 * What it shows (note §15 points 2 and 3, review C1, C3): the assistant as recognised by the allow-list (never the name the application gave itself, which comes second, quoted),
 * the destination host (MCP 2025-11-25, "MUST clearly display the redirect URI hostname"), for whom, how old the request is, whether another request replaced one,
 * the SAME level selector as a new access ("read" preselected; a higher level is an explicit choice; never tool by tool), the life of the access (90 days by default).
 * Never in a frame, no referrer, not cached (next.config.mjs). "Not found" until part 3 shows OAuth.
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
  const v = pending.view;
  const hidden = <><input type="hidden" name="req" value={v.requestId} /><input type="hidden" name="csrf" value={v.csrf} /></>;
  return (
    <div className="space-y-6">
      {header}
      {v.replaced > 0 && <Callout tone="warn" role="alert" testid="connect-replaced">{t("connect.approve.replaced")}</Callout>}
      <Panel testid="connect-approve">
        <h2 className="flex items-center gap-1.5 text-xl font-semibold" data-testid="connect-identity">{t(identityKey(v.identity))}<HelpTip help={t("connect.approve.tip")} name={t(identityKey(v.identity))} always /></h2>
        <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
          <dt className="text-muted">{t("connect.approve.destination")}</dt><dd className="break-all font-medium" data-testid="connect-destination">{v.destinationHost}</dd>
          <dt className="text-muted">{t("connect.approve.forWhom")}</dt><dd className="font-medium">{user.name}</dd>
          {v.clientName && <><dt className="text-muted">{t("connect.approve.named")}</dt><dd className="break-all">« {v.clientName} »</dd></>}
          <dt className="text-muted">{t("connect.approve.age")}</dt><dd>{t("connect.approve.seconds", { seconds: v.ageSeconds })}</dd>
        </dl>
        <p className="flex flex-wrap gap-2">
          {v.firstTime && <StatusPill tone="warn">{t("connect.approve.first")}</StatusPill>}
          <StatusPill tone="info">{t("connect.approve.human")}</StatusPill>
        </p>
        <ActionForm action={approveConnectionAction} submitLabel={t("connect.approve.allow")}>
          {hidden}
          <Segmented label={t("myai.level")} name="level" options={v.levels.map((l) => ({ value: l, label: t(`myai.level.${l}`) }))} defaultValue="read" />
          <Segmented label={t("connect.approve.days")} name="days" options={LIFETIMES.map((d) => ({ value: String(d), label: t(`connect.approve.days.${d}`) }))} defaultValue={String(DEFAULT_DAYS)} />
        </ActionForm>
        <ActionForm action={refuseConnectionAction} submitLabel={t("connect.approve.refuse")} secondary>
          {hidden}
        </ActionForm>
      </Panel>
    </div>
  );
}
