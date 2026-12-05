"use server";
import { ADMIN_HREF } from "@/core/adminLinks";

import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";
import { prisma } from "@/core/db";
import { makeTranslator } from "@/core/i18n/dictionary";
import { isKnownLocale } from "@/core/i18n/locales";
import { createSampleDrafts, installChosenModules } from "@/core/modules/starter";
import type { ParsedManifest } from "@/core/modules/manifest";
import { addInstance } from "@/core/instanceLifecycle";
import { audit } from "@/core/permissions";
import { createEntry } from "@/core/content/service";
import type { HomeSection } from "@/core/settings";
import { isSafeExternalUrl } from "@/core/url";
import { slugify } from "@/core/slug";
import { MOTION_KEY, MOTION_NEW_SITE } from "@/core/motionConfig";
import type { ActionState } from "@/components/admin/ActionForm";

/** Where the new owner lands: the dashboard, whose "Getting started" list carries the optional steps (modules, AI assistant…). */
const SETUP_NEXT = `${ADMIN_HREF}?welcome=1`;

function localizedText(v: string | Record<string, string> | undefined, locale: string): string {
  if (!v) return "";
  return typeof v === "string" ? v : (v[locale] ?? v.en ?? "");
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export async function completeSetup(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const str = (k: string) => String(formData.get(k) ?? "").trim();
  const defaultLocale = str("defaultLocale");
  const t = makeTranslator(isKnownLocale(defaultLocale) ? defaultLocale : "en");

  if (!isKnownLocale(defaultLocale)) return { error: t("setup.error.generic") };

  const email = str("ownerEmail").toLowerCase();
  const password = String(formData.get("ownerPassword") ?? "");
  if (!str("ownerName") || !str("siteName")) return { error: t("setup.error.generic") };
  // Chaque problème est dit sous SON champ (le premier reçoit le focus), tous ensemble : on ne fait pas corriger une erreur à la fois.
  const errors: Record<string, string> = {};
  if (process.env.SETUP_TOKEN && !safeEqual(str("setupToken"), process.env.SETUP_TOKEN)) errors.setupToken = t("setup.error.token");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) errors.ownerEmail = t("setup.error.email");
  if (password.length < 10) errors.ownerPassword = t("setup.error.password");
  else if (formData.has("ownerPasswordConfirm") && String(formData.get("ownerPasswordConfirm")) !== password) errors.ownerPasswordConfirm = t("choosePassword.mismatch");
  if (Object.keys(errors).length) return { errors };

  const extra = formData.getAll("extraLocales").map(String).filter((l) => isKnownLocale(l) && l !== defaultLocale);
  const locales = [defaultLocale, ...new Set(extra)];
  const presetIds = formData.getAll("presets").map(String);
  // Pages d'exemple cochées (« <extension>:<modèle> ») : relues plus bas dans le manifeste de l'extension installée, jamais prises telles quelles.
  const sampleRefs = formData.getAll("samples").map(String);
  const passwordHash = await bcrypt.hash(password, 12);

  const linkLabels = formData.getAll("linkLabel").map(String);
  const linkUrls = formData.getAll("linkUrl").map(String);
  const linkIcons = formData.getAll("linkIcon").map(String);
  const shortcutRows = new Set(formData.getAll("linkShortcut").map(String));

  const afterCommit: (() => Promise<void>)[] = [];
  // Les modules choisis (parmi ceux que le catalogue suggère : une valeur envoyée à la main n'en ajoute aucun) sont installés avant la transaction
  // (leur ligne est ce qu'attendent les instances), depuis le catalogue, version épinglée. Jamais de copie locale : catalogue injoignable → le site
  // se crée quand même, sans ces modules, et le tableau de bord le dit.
  const { installed: wanted, failed } = await installChosenModules(presetIds);
  try {
    await prisma.$transaction(async (tx) => {
      // Garde contre une double soumission ou un second visiteur : un seul propriétaire, une seule fois.
      if ((await tx.user.count()) > 0) throw new Error("already-configured");

      const owner = await tx.user.create({
        data: { email, name: str("ownerName"), role: "owner", passwordHash, locale: defaultLocale },
      });

      const settings: [string, unknown, string?][] = [
        ["i18n.default", defaultLocale],
        ["i18n.enabled", locales],
        ["i18n.adminDefault", defaultLocale],
        ["site.name", str("siteName"), defaultLocale],
        ["setup.completed", true],
        // A NEW site starts with soft animations; a site that existed before the setting has none (the value is simply absent).
        [MOTION_KEY, MOTION_NEW_SITE],
      ];
      if (str("tagline")) settings.push(["site.tagline", str("tagline"), defaultLocale]);

      // Le cœur ne connaît aucun module en particulier : chaque manifeste dit s'il est créé d'office,
      // quelle section il place sur l'accueil, s'il a une entrée d'exemple ou s'il reçoit les liens saisis.
      const home: HomeSection[] = [];
      const created: { manifest: ParsedManifest; instance: { id: string; key: string } }[] = [];
      for (const manifest of wanted) {
        const { instance, afterCommit: hook } = await addInstance(manifest, {
          tx,
          locales,
          descriptions: Object.fromEntries(locales.map((l) => [l, localizedText(manifest.description, l)])),
          // Le menu de départ du site : les pages que leur module suggère d'y mettre (ensuite, plus rien n'y entre sans la décision de la personne).
          menu: "suggested",
        });
        created.push({ manifest, instance });
        afterCommit.push(hook);
        const h = manifest.onboarding?.home;
        if (h) home.push({ id: manifest.id, instance: instance.key, section: h.section, options: h.count ? { count: h.count } : {} });
      }

      for (const [key, value, locale] of settings) {
        const json = JSON.stringify(value);
        await tx.setting.upsert({
          where: { key_locale: { key, locale: locale ?? "" } },
          create: { key, locale: locale ?? "", value: json },
          update: { value: json },
        });
      }
      const homeJson = JSON.stringify(home);
      await tx.setting.upsert({
        where: { key_locale: { key: "home.sections", locale: "" } },
        create: { key: "home.sections", locale: "", value: homeJson },
        update: { value: homeJson },
      });

      // Premiers liens saisis : des entrées du module qui les collecte, avec raccourci /<nom> optionnel.
      const linksTarget = created.find((c) => c.manifest.onboarding?.collectsLinks);
      if (linksTarget) {
        for (const [i, label] of linkLabels.entries()) {
          const url = linkUrls[i]?.trim() ?? "";
          if (!label.trim() || !isSafeExternalUrl(url)) continue;
          const entry = await createEntry(tx, {
            instanceId: linksTarget.instance.id, locale: defaultLocale, title: label.trim(), status: "published",
            url, icon: linkIcons[i]?.trim() || null, position: i, authorId: owner.id,
          });
          const path = slugify(label);
          if (shortcutRows.has(String(i)) && path) {
            const taken = await tx.redirect.findUnique({ where: { path } });
            if (!taken) await tx.redirect.create({ data: { path, targetUrl: url, entryId: entry.id } });
          }
        }
      }

      // Pages d'exemple proposées par le profil et gardées par la personne : toujours des BROUILLONS (rien n'est publié sans elle), à modifier ou supprimer.
      await createSampleDrafts(tx, sampleRefs, created, defaultLocale, owner.id);

      // Entrées d'exemple déclarées par les modules, pour que le site ne soit pas vide.
      for (const { manifest, instance } of created) {
        const sample = manifest.onboarding?.sample;
        if (!sample) continue;
        await createEntry(tx, {
          instanceId: instance.id, locale: defaultLocale, status: "published", authorId: owner.id,
          title: localizedText(sample.title, defaultLocale), summary: localizedText(sample.summary, defaultLocale), body: localizedText(sample.body, defaultLocale),
        });
      }
    });
  } catch (error) {
    if (error instanceof Error && error.message === "already-configured") return { error: t("setup.error.done") };
    console.error("[setup] failed:", error);
    return { error: t("setup.error.generic") };
  }

  for (const run of afterCommit) await run();
  await audit(email, "setup.completed", failed.length ? `modules not installed (catalogue): ${failed.join(", ")}` : "");
  try {
    await signIn("credentials", { email, password, redirectTo: !failed.length ? SETUP_NEXT : wanted.length ? `${SETUP_NEXT}&modules=partial` : `${SETUP_NEXT}&modules=failed` });
  } catch (error) {
    if (error instanceof AuthError) return { error: t("setup.error.generic") };
    throw error;
  }
  return null;
}
