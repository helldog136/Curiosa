import { APPEARANCE_HREF } from "@/core/adminLinks";
import { HostedSections } from "@/components/admin/HostedSections";
import { plainQuery } from "@/core/modules/coreSections";
import { adminCtx } from "@/core/admin";
import { can } from "@/core/permissions";
import { accessState } from "@/core/gitAccess";
import { loadAppearanceView } from "@/core/skins/appearanceView";
import { pictureUsage } from "@/core/skins/customizeStore";
import { readRows } from "@/core/skins/registry";
import { peekSkinsReport } from "@/core/skins/updateStatus";
import { ui } from "@/components/admin/ui";
import { SETTINGS_HREF } from "@/core/adminLinks";
import Link from "next/link";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";
import { AppearanceHeader } from "./AppearanceHeader";
import { AppearanceLabelsProvider } from "./AppearanceLabels";
import type { PreviewPage } from "./PreviewDialog";
import { SkinsTab, type SkinsModel } from "./SkinsTab";
import { appearanceLabels } from "./labels";
import type { SkinLine, SkinOrigin } from "./skinsModel";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => `${t("nav.appearance")}, ${t("appearance.tab.skins")}`);
}

/** The Skins tab: the state of the updates and ONE table of the skins of the site (the one in use first). The adjustments and the options have their own tabs. */
export default async function AppearancePage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = (await searchParams) ?? {};
  const { t, config, user, locale: rawLocale } = await adminCtx("admin");
  const locale: "fr" | "en" = rawLocale === "fr" ? "fr" : "en";
  // « install » : peut installer des modules et des skins (droit `core:modules.install` : propriétaire, coordinateur technique). Sans lui : choisir et voir, rien d'autre.
  const install = can(user, "core:modules.install");
  const view = await loadAppearanceView();
  const labels = appearanceLabels(t);

  // Pages que l'aperçu peut montrer : l'accueil, puis les premières pages du menu (adresses du site seulement).
  const pages: PreviewPage[] = [{ label: t("appearance.preview.home"), path: "/" }];
  for (const n of config.nav) if (n.href.startsWith("/") && !n.href.startsWith("//") && pages.length < 6) pages.push({ label: n.label[locale] ?? n.label[config.defaultLocale] ?? n.href, path: n.href });

  const rows = await readRows();
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  // The saved report of the update check (never the network): only for a person who may act on it (R35).
  const report = install ? await peekSkinsReport().catch(() => null) : null;
  const reportOf = new Map((report?.skins ?? []).map((l) => [l.id, l] as const));
  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const short = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
  const when = (ms: number | null | undefined) => (ms ? fmt.format(ms) : "");
  const whenShort = (ms: number | null | undefined) => (ms ? short.format(ms) : "");

  const lines: SkinLine[] = await Promise.all(view.cards.map(async (c): Promise<SkinLine> => {
    const row = byId.get(c.id);
    const origin: SkinOrigin = c.source === "basic" ? "core" : row?.upload ? "file" : c.source === "personal" ? "address" : "catalogue";
    const repo = install && row?.repo ? row.repo : undefined;
    const access = repo && c.source === "personal" ? await accessState(repo) : undefined;
    const rep = reportOf.get(c.id);
    return {
      id: c.id, name: c.name[locale], version: c.source === "basic" ? "" : c.version, origin, active: c.active,
      usable: c.status === "ok", ...(c.status === "ok" ? {} : { problem: t(`appearance.status.${c.status}`) }),
      bothModes: c.modes.length === 2, ...(c.previousVersion ? { previousVersion: c.previousVersion } : {}),
      ...(c.active && view.snapshot ? { undo: { kind: view.snapshot.kind, name: view.snapshot.fromName?.[locale] ?? t("appearance.undo.unknown") } } : {}),
      ...(c.active && view.customizable ? { customizeHref: `${APPEARANCE_HREF}/customize` } : {}),
      pictures: c.source === "basic" ? 0 : (await pictureUsage(c.id)).files,
      ...(repo && access && access.state !== "none" ? { repo, access } : {}),
      ...(install && row?.upload ? { upload: { date: row.installedAt.slice(0, 10), print: row.upload.sha256.slice(0, 12) } } : {}),
      ...(rep && c.source !== "basic" ? { update: { status: rep.status, ...(rep.target ? { target: rep.target } : {}), ...(rep.level ? { level: rep.level } : {}), ...(rep.needsCore ? { needsCore: rep.needsCore } : {}), stale: rep.stale, checkedLabel: whenShort(rep.checkedAt), ...(rep.checkedAt ? { checkedTitle: when(rep.checkedAt) } : {}) } } : {}),
    };
  }));
  const model: SkinsModel = { lines, rights: { install, choose: true }, pages, lastCheck: when(report?.checkedAt) };

  return (
    <AppearanceLabelsProvider labels={labels}>
      <div className="space-y-6">
        <AppearanceHeader t={t} current="skins" />
        {view.activeProblem && <p role="alert" data-testid="active-problem" className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-sm">{t("appearance.activeProblem")}</p>}
        <SkinsTab model={model} locale={locale} />
        <p className={ui.help}><Link href={SETTINGS_HREF} className="text-accent hover:underline">{t("appearance.toSettings")}</Link></p>
      </div>
      {/* (0.34.0) Sections that modules add to this core page (docs/PLACES.md). */}
      <HostedSections page="site.appearance" base={APPEARANCE_HREF} query={plainQuery(sp)} />
    </AppearanceLabelsProvider>
  );
}
