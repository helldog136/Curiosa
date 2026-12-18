"use server";
import { ADMIN_HREF, entriesHref, entryHref } from "@/core/adminLinks";

import { redirect } from "next/navigation";
import { adminCtx } from "@/core/admin";
import { getInstanceById, getInstanceByKey } from "@/core/instances";
import { getActiveInstances } from "@/core/modules/registry";
import { pickLocalized } from "@/core/modules/profiles";
import { createEntry } from "@/core/content/service";
import { deleteEntryRecord } from "@/core/content/deleteEntry";
import { prisma } from "@/core/db";
import { uniqueSlug } from "@/core/content/entries";
import { audit, can } from "@/core/permissions";
import { checkPageSkin } from "@/core/skins/pageSkinCheck";
import { offeredSiteSkinIds } from "@/core/skins/pageSkin";
import { slugify } from "@/core/slug";
import { isSafeExternalUrl, normalizeLinkInput } from "@/core/url";
import type { ActionState } from "@/components/admin/ActionForm";

const opt = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").trim();
  return s === "" ? null : s;
};

export async function saveEntry(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t, config } = await adminCtx("editor");
  const id = String(formData.get("id") ?? "");
  const collection = await getInstanceById(String(formData.get("instanceId") ?? ""));
  const locale = String(formData.getAll("locale").at(-1) ?? "");
  if (!collection || !config.locales.includes(locale)) return { error: t("error.generic") };

  // La version simplifiée n'envoie pas les champs techniques : on ne les modifie alors pas.
  const adv = formData.get("__adv") === "1";
  const title = String(formData.get("title") ?? "").trim();
  if (!title) return { error: t("error.titleRequired") };

  const url = opt(formData.get("url")) ? normalizeLinkInput(opt(formData.get("url"))) : null;
  if (url && !isSafeExternalUrl(url)) return { errors: { url: t("error.badLink") } };
  const cover = opt(formData.get("cover"));
  if (cover && !(cover.startsWith("/uploads/") || cover.startsWith("https://") || cover.startsWith("http://"))) {
    return { errors: { cover: t("error.badImage") } };
  }
  const icon = opt(formData.get("icon"))?.slice(0, 40) ?? null;
  const code = opt(formData.get("code"))?.slice(0, 200) ?? null;

  const date = (k: string) => {
    const v = opt(formData.get(k));
    const d = v ? new Date(`${v}T00:00:00Z`) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  };
  const status = formData.get("status") === "published" ? "published" : "draft";
  // Publier (ou toucher un contenu déjà publié) demande `core:entries.publish` : éditeurs, administrateurs et propriétaire l'ont (comme avant) ;
  // un rôle personnalisé peut ne donner que l'écriture de brouillons.
  const mayPublish = can(user, "core:entries.publish");
  if (status === "published" && !mayPublish) return { error: t("entries.error.publish") };

  // (0.45.0) "Skin for this page": only when the field was on screen (`__skin`) and the instance has the feature; checked against the installed site skins, whoever sent it.
  // The value already stored is always accepted back unchanged (a skin removed since then must not block other changes).
  let skin: string | null | undefined;
  if (formData.get("__skin") === "1" && collection.features.includes("skin")) {
    const stored = id ? (await prisma.entry.findUnique({ where: { id }, select: { skin: true } }))?.skin ?? null : null;
    const checked = checkPageSkin(String(formData.get("skin") ?? ""), await offeredSiteSkinIds(), stored);
    if (!checked.ok) return { errors: { skin: t("error.pageSkin") } };
    skin = checked.skin;
  }

  const fields: Record<string, unknown> = {};
  for (const f of collection.fieldSchema) {
    const raw = formData.get(`field_${f.key}`);
    if (f.type === "boolean") fields[f.key] = raw === "on";
    else if (f.type === "ref") { if (raw !== null && String(raw).trim() !== "") fields[f.key] = String(raw).trim().slice(0, 200); }
    else if (raw !== null && String(raw).trim() !== "") fields[f.key] = f.type === "number" ? Number(raw) : String(raw).trim().slice(0, 2000);
  }

  const shared: Record<string, unknown> = {
    status,
    cover,
    icon,
    url,
    code,
    expiresAt: date("expiresAt"),
    fields: JSON.stringify(fields),
    ...(skin !== undefined ? { skin } : {}),
  };
  if (adv) {
    shared.featured = formData.get("featured") === "on";
    shared.tags = JSON.stringify(
      String(formData.get("tags") ?? "")
        .split(",")
        .map((x) => x.trim().toLowerCase().slice(0, 40))
        .filter(Boolean)
        .slice(0, 20),
    );
  }
  const text = {
    title,
    summary: String(formData.get("summary") ?? "").trim(),
    body: String(formData.get("body") ?? "").trim(),
  };
  const wantedSlug = slugify(String(formData.get("slug") ?? "") || title);
  const keepSlug = !adv; // simplifié : le lien d'une entrée existante ne change jamais en douce

  let entryId = id;
  if (id) {
    const entry = await prisma.entry.findUnique({ where: { id } });
    if (!entry || entry.instanceId !== collection.id) return { error: t("error.generic") };
    if (entry.status === "published" && !mayPublish) return { error: t("entries.error.publish") };
    // La date de publication saisie prime ; sinon on garde l'existante, ou on pose "maintenant" à la première publication.
    const publishedAt = (adv ? date("publishedAt") : null) ?? entry.publishedAt ?? (status === "published" ? new Date() : null);
    await prisma.entry.update({ where: { id }, data: { ...shared, publishedAt } });
  } else {
    const created = await prisma.entry.create({
      data: { ...shared, instanceId: collection.id, sourceLocale: locale, authorId: user.id, publishedAt: (adv ? date("publishedAt") : null) ?? (status === "published" ? new Date() : null) },
    });
    entryId = created.id;
  }

  const existingTr = keepSlug ? await prisma.entryTranslation.findUnique({ where: { entryId_locale: { entryId, locale } } }) : null;
  const slug = existingTr ? existingTr.slug : await uniqueSlug(prisma, collection.id, locale, wantedSlug, entryId);
  await prisma.entryTranslation.upsert({
    where: { entryId_locale: { entryId, locale } },
    create: { entryId, instanceId: collection.id, locale, slug, ...text },
    update: { slug, ...text },
  });

  await audit(user.email, id ? "entry.update" : "entry.create", `${collection.key}/${slug}${skin ? ` skin:${skin}` : ""}`);
  if (!id) redirect(entryHref(entryId, { locale, created: "1" }));
  return { ok: t("action.saved") };
}

export async function deleteTranslation(entryId: string, locale: string): Promise<void> {
  const { user } = await adminCtx("editor");
  const count = await prisma.entryTranslation.count({ where: { entryId } });
  if (count < 2) return; // on ne laisse jamais une entrée sans texte
  await prisma.entryTranslation.deleteMany({ where: { entryId, locale } });
  await audit(user.email, "entry.deleteTranslation", `${entryId}/${locale}`);
  redirect(entryHref(entryId));
}

/** Deleting an entry: the ONE implementation is `deleteEntryRecord` (content/deleteEntry.ts), shared with the assistant's request `entry_delete`. */
export async function deleteEntry(entryId: string): Promise<void> {
  const { user } = await adminCtx("editor");
  // Taking a published entry off the site needs the right to publish (checked inside, the same rule for the assistant).
  const r = await deleteEntryRecord(entryId, { actor: user.email, mayPublish: can(user, "core:entries.publish") });
  if (!r.ok) return;
  redirect(entriesHref(r.instanceKey));
}

/**
 * « Partir d'un modèle » : crée un BROUILLON prérempli depuis un modèle que le module déclare (`content.templates`), dans la langue par défaut du site, puis ouvre l'éditeur.
 * Le modèle est relu côté serveur dans le manifeste (une valeur envoyée à la main n'en invente aucun) ; rien n'est publié.
 */
export async function createFromTemplate(formData: FormData): Promise<void> {
  const { user, config } = await adminCtx("editor");
  const collection = await getInstanceByKey(String(formData.get("instanceKey") ?? ""));
  if (!collection) redirect(ADMIN_HREF);
  const templates = (await getActiveInstances()).find((a) => a.instance.id === collection.id)?.mod.manifest.content?.templates ?? [];
  const tpl = templates.find((x) => x.id === String(formData.get("template") ?? ""));
  if (!tpl) redirect(entriesHref(collection.key));
  const locale = config.defaultLocale;
  const entry = await createEntry(prisma, {
    instanceId: collection.id, locale, status: "draft", authorId: user.id,
    title: pickLocalized(tpl.title, locale), summary: pickLocalized(tpl.summary, locale), body: pickLocalized(tpl.body, locale),
  });
  await audit(user.email, "entry.create", `${collection.key}/template:${tpl.id}`);
  redirect(entryHref(entry.id, { locale, created: "template" }));
}
