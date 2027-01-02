import { redirect } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { can } from "@/core/auth/access";
import { accessState } from "@/core/gitAccess";
import { EXTENSIONS_HREF } from "@/core/modules/extensionsLinks";
import { getRecognizedDetailed } from "@/core/modules/recognized";
import { installedFrom, installedSkinsFrom, listCatalogues, statusOf } from "@/core/modules/personalCatalogues";
import { savedScans, sourceKey } from "@/core/gitSources";
import { PersonalView } from "./PersonalView";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => `${t("nav.extensions")} \u00b7 ${t("hub.tab.personal")}`);
}

export default async function PersonalCataloguesPage() {
  const { t, user, advanced, locale } = await adminCtx("admin");
  if (!can(user, "core:modules.install")) redirect(EXTENSIONS_HREF);
  await getRecognizedDetailed().catch(() => null);   // reads every catalogue now, so each row says what its last reading found
  const scans = await savedScans().catch(() => ({}));
  const data = await Promise.all((await listCatalogues()).map(async (catalogue) => ({ catalogue, status: statusOf(catalogue.id), access: await accessState(catalogue.url), installed: (await installedFrom(catalogue)).length + (await installedSkinsFrom(catalogue)).length, scan: (scans as Record<string, import("@/core/gitSources").ScanRecord>)[sourceKey(catalogue.url)] ?? null })));
  return <PersonalView t={t} locale={locale} advanced={advanced} data={data} />;
}
