"use server";
import { SETTINGS_HREF } from "@/core/adminLinks";

import { revalidatePath } from "next/cache";
import { adminCtx } from "@/core/admin";
import { audit } from "@/core/permissions";
import { getMailConfig, MAIL_TEST_FAIL_KEY, recordMailTestFor, saveMailConfig, sendCoreMail, type MailTestCause } from "@/core/services/mail";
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
  const sentWith = await getMailConfig();
  if (!sentWith) return { error: t("settings.mailStatusOff") };
  const result = await sendCoreMail({ to: user.email, subject: t("settings.mailTestSubject", { site: config.name }), text: t("settings.mailTestBody") }, "test");
  if (result.ok) {
    await recordMailTestFor(sentWith, { ok: true });
    revalidatePath(SETTINGS_HREF);
    return { ok: t("settings.mailTestOk", { email: user.email }) };
  }
  const cause: MailTestCause = result.reason === "rate_limited" ? "rate_limited" : "cause" in result ? result.cause : "unknown";
  // A test refused only because of the hourly limit says nothing about the server: it is not recorded.
  if (cause === "rate_limited") return { error: t(MAIL_TEST_FAIL_KEY.rate_limited) };
  // The card says WHY (R33.7: said once); the button only says that it failed.
  await recordMailTestFor(sentWith, { ok: false, cause });
  revalidatePath(SETTINGS_HREF);
  return { error: t("settings.mailTestFailed") };
}

