"use server";
import { SETTINGS_HREF } from "@/core/adminLinks";

import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { audit } from "@/core/permissions";
import { getMailConfig, saveMailConfig, sendCoreMail } from "@/core/services/mail";
import type { ActionState } from "@/components/admin/ActionForm";

const FROM_RE = /^(?:[^<>@\r\n]*<)?[^@\s<>",;]+@[^@\s<>",;]+\.[^@\s<>",;]+>?$/;

export async function saveMail(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const { user, t } = await adminCtx("owner");
  const str = (k: string) => String(formData.get(k) ?? "").trim();
  const host = str("mailHost");
  const from = str("mailFrom");
  // R22: each problem is written under its own field, with an example.
  const errors: Record<string, string> = {};
  if (!host || /[\s/]/.test(host)) errors.mailHost = t("settings.mailHostError");
  if (!FROM_RE.test(from)) errors.mailFrom = t("settings.mailFromError");
  if (Object.keys(errors).length > 0) return { errors };
  await saveMailConfig({
    host,
    port: Number(str("mailPort")) || 587,
    secure: formData.get("mailSecure") === "on",
    user: str("mailUser"),
    pass: String(formData.get("mailPass") ?? ""),
    from,
  });
  await audit(user.email, "settings.mail");
  revalidatePath(SETTINGS_HREF);
  return { ok: t("action.saved") };
}

/** Envoie un e-mail de test à l'adresse de la personne connectée. Un échec dit sa cause en une phrase et ce qu'il faut vérifier (jamais le texte du serveur). */
export async function sendTestMail(): Promise<ActionState> {
  const { user, t, config } = await adminCtx("owner");
  if (!(await getMailConfig())) return { error: t("settings.mailStatusOff") };
  const result = await sendCoreMail({ to: user.email, subject: t("settings.mailTestSubject", { site: config.name }), text: t("settings.mailTestBody") }, "notice");
  if (result.ok) return { ok: t("settings.mailTestOk", { email: user.email }) };
  if (result.reason === "rate_limited") return { error: t("settings.mailTestFailRate") };
  const cause = "cause" in result ? result.cause : "unknown";
  return { error: t(cause === "login" ? "settings.mailTestFailLogin" : cause === "unreachable" ? "settings.mailTestFailUnreachable" : cause === "refused" ? "settings.mailTestFailRefused" : "settings.mailTestFail") };
}
