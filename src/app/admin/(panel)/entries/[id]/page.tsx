import { notFound, redirect } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { panelRole } from "@/core/auth/access";
import { getInstanceById } from "@/core/instances";
import { prisma } from "@/core/db";
import { parseTags } from "@/core/content/entries";
import { entryState } from "@/core/content/state";
import { getInstanceLabeler } from "@/core/modules/labels";
import { getRefOptions } from "@/core/services/topics";
import { EntryForm } from "../EntryForm";
import { EntryDangerZone, EntryHeader } from "./EntryPageParts";
import { EntryPanels } from "@/components/admin/EntryPanels";
import { deleteEntry, deleteTranslation } from "../actions";
import { pageSkinOptions } from "@/core/skins/pageSkin";
import { entriesHref, entryHref } from "@/core/adminLinks";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "");

export async function generateMetadata({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ locale?: string }> }): Promise<Metadata> {
  const { id } = await params;
  const { locale: requested } = await searchParams;
  return adminTitle(async ({ t, config }) => {
    const entry = await prisma.entry.findUnique({ where: { id }, include: { translations: true } });
    if (!entry) return "";
    const locale = requested && config.locales.includes(requested) ? requested : entry.translations.some((tr) => tr.locale === config.defaultLocale) ? config.defaultLocale : (entry.translations[0]?.locale ?? config.defaultLocale);
    return entry.translations.find((tr) => tr.locale === locale)?.title || t("entries.edit");
  }, { need: "editor" });
}

export default async function EditEntryPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ c?: string; locale?: string; created?: string }>;
}) {
  const { t, locale: adminLocale, config, advanced, user } = await adminCtx("editor");
  const { id } = await params;
  const { c, locale: requested, created } = await searchParams;
  const entry = await prisma.entry.findUnique({ where: { id }, include: { translations: true } });
  if (!entry) notFound();
  const collection = await getInstanceById(entry.instanceId);
  if (!collection) notFound();
  // Le menu repère le contenu ouvert par `?c=` : on l'ajoute si l'adresse n'en porte pas (ou un autre).
  if (c !== collection.key) redirect(entryHref(id, { c: collection.key, ...(requested ? { locale: requested } : {}), ...(created ? { created } : {}) }));

  const locale =
    requested && config.locales.includes(requested)
      ? requested
      : entry.translations.some((tr) => tr.locale === config.defaultLocale) ? config.defaultLocale : (entry.translations[0]?.locale ?? config.defaultLocale);
  const exists = entry.translations.some((tr) => tr.locale === locale);
  const title = entry.translations.find((tr) => tr.locale === locale)?.title;
  const state = entryState(entry);
  const name = (await getInstanceLabeler(adminLocale, config.defaultLocale)).label(collection);

  let fields: Record<string, unknown> = {};
  try { fields = JSON.parse(entry.fields); } catch { /* champs libres illisibles : on repart de zéro */ }

  const refOptions: Record<string, { value: string; label: string }[]> = {};
  for (const f of collection.fieldSchema) if (f.type === "ref" && f.topic) refOptions[f.topic] = await getRefOptions(collection.id, f.topic, config.defaultLocale);
  return (
    <div className="space-y-6">
      <EntryHeader t={t} backHref={entriesHref(collection.key)} backName={name} title={title} stateKey={state} updatedAt={entry.updatedAt.toISOString()} adminLocale={adminLocale} />
      {created === "template" && <p role="status" className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 p-3 text-sm text-emerald-700" data-testid="created-from-template">{t("entries.createdFromTemplate")}</p>}
      {created === "1" && <p role="status" className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 p-3 text-sm text-emerald-700">{t("entries.created")}</p>}
      <EntryForm
        refOptions={refOptions} pageSkins={await pageSkinOptions(collection.features, adminLocale)} advanced={advanced} adminLocale={adminLocale} t={t} collection={collection} locales={config.locales} locale={locale}
        data={{
          id: entry.id, status: entry.status, cover: entry.cover, icon: entry.icon, skin: entry.skin, url: entry.url, code: entry.code,
          featured: entry.featured, tags: parseTags(entry.tags).join(", "), expiresAt: day(entry.expiresAt), publishedAt: day(entry.publishedAt), fields,
          translations: entry.translations.map((tr) => ({ locale: tr.locale, slug: tr.slug, title: tr.title, summary: tr.summary, body: tr.body })),
        }}
      />
      {/* Sections ajoutées par d'autres modules (hors du formulaire ci-dessus : chacune s'enregistre seule, sans quitter la page). */}
      <EntryPanels entryId={entry.id} locale={adminLocale} defaultLocale={config.defaultLocale} view={{ advanced, role: panelRole(user) }} viewer={user} t={t} />
      {/* Zone à part, loin du bouton d'enregistrement (voir EntryDangerZone). */}
      <EntryDangerZone t={t} title={title ?? ""}
        deleteVersion={exists && entry.translations.length > 1 ? deleteTranslation.bind(null, entry.id, locale) : undefined}
        deleteEntry={deleteEntry.bind(null, entry.id)} />
    </div>
  );
}
