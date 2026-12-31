import type { Translator } from "@/core/i18n/dictionary";
import type { MailConfig, MailTest } from "@/core/services/mail";
import { MAIL_TEST_FAIL_KEY } from "@/core/services/mail";
import { ActionForm } from "@/components/admin/ActionForm";
import { Badge } from "@/components/admin/Badge";
import { Checkbox, TextField } from "@/components/admin/Field";
import { DialogLink } from "@/components/admin/EditDialog";
import { MoreOptions } from "@/components/admin/MoreOptions";
import { ui } from "@/components/admin/ui";
import { STATE_TONE, type ConnectionState } from "@/core/adminkit/connection";
import { SETTINGS_HREF } from "@/core/adminLinks";
import { sendTestMail } from "./mail-actions";

/** Where the "Edit" button leads: the same tab, with the window open (the window IS the address, "Back" closes it). */
export const MAIL_EDIT_HREF = `${SETTINGS_HREF}?edit=mail#mail`;
export const MAIL_CLOSE_HREF = `${SETTINGS_HREF}#mail`;

/** The fields of the e-mail server, in the order they are filled in. Shared by the first set-up (in the page) and the edit window. */
export function MailFields({ t, mail, advanced }: { t: Translator; mail: MailConfig | null; advanced: boolean }) {
  return (
    <>
      <div className={`${ui.card} space-y-4`}>
        <h3 className="font-semibold">{t("settings.mailServer")}</h3>
        {/* Simple mode: the server alone; the port and the secure connection (already set to the usual values) are under "More options". The folded fields are sent with the form. */}
        {advanced ? (
          <>
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <TextField name="mailHost" label={t("settings.mailHost")} example={t("settings.mailHostExample")} defaultValue={mail?.host ?? ""} placeholder="smtp.example.com" autoComplete="off" />
              <TextField name="mailPort" type="number" label={t("settings.mailPort")} defaultValue={mail?.port ?? 587} />
            </div>
            <Checkbox name="mailSecure" label={t("settings.mailSecure")} defaultChecked={mail?.secure ?? false} />
          </>
        ) : (
          <>
            <TextField name="mailHost" label={t("settings.mailHost")} help={t("settings.mailHostHelp")} example={t("settings.mailHostExample")} defaultValue={mail?.host ?? ""} placeholder="smtp.example.com" autoComplete="off" />
            <MoreOptions title={t("settings.mailMore")} summary={mail ? t("settings.mailMoreSummary", { port: mail.port ?? 587 }) : undefined} defaultOpen={Boolean(mail && ((mail.port ?? 587) !== 587 || mail.secure))}>
              <TextField name="mailPort" type="number" label={t("settings.mailPort")} defaultValue={mail?.port ?? 587} />
              <Checkbox name="mailSecure" label={t("settings.mailSecure")} defaultChecked={mail?.secure ?? false} />
            </MoreOptions>
          </>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="mailUser" label={t("settings.mailUser")} example={t("settings.mailUserExample")} defaultValue={mail?.user ?? ""} autoComplete="off" />
          <TextField name="mailPass" type="password" noManager label={t("settings.mailPass")} help={mail?.pass ? t("settings.mailPassHelp") : undefined} placeholder={mail?.pass ? "••••••••" : undefined} autoComplete="new-password" />
        </div>
      </div>
      <div className={`${ui.card} space-y-4`}>
        <h3 className="font-semibold">{t("settings.mailSender")}</h3>
        <TextField name="mailFrom" label={t("settings.mailFrom")} help={t("settings.mailFromHelp")} defaultValue={mail?.from ?? ""} />
      </div>
    </>
  );
}

/**
 * Once the server is set up (R33.3): ONE card with the state in the person's words (Configured, Degraded), what is configured on one line, the reason when the
 * last test failed, ONE "Edit" button that opens the window with the fields, and the test e-mail. When the state is degraded the fix (Edit) is the main button;
 * otherwise the test is.
 */
export function MailCard({ t, locale, mail, state, test }: { t: Translator; locale: string; mail: MailConfig; state: Exclude<ConnectionState, "notConfigured">; test: MailTest | null }) {
  const degraded = state === "degraded" && test && !test.ok ? test : null;
  const when = (at: number) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(at));
  return (
    <section data-testid="mail-card" data-state={state} aria-labelledby="mail-card-title" className={`${ui.card} space-y-3`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 id="mail-card-title" className="min-w-0 break-words text-base font-semibold">{t("settings.mailCardTitle")}</h3>
        <Badge tone={STATE_TONE[state]} testid="mail-state">{t(`connection.state.${state}`)}</Badge>
      </div>
      <p className="break-words text-sm" data-testid="mail-summary">{mail.host} · {mail.from}</p>
      {degraded && <p className="break-words text-sm text-muted" data-testid="mail-reason">{t(MAIL_TEST_FAIL_KEY[degraded.cause])} · {t("settings.mailTestAt", { date: when(degraded.at) })}</p>}
      <div className="flex flex-wrap items-start gap-3">
        <DialogLink href={MAIL_EDIT_HREF} className={`${degraded ? ui.btnPrimary : ui.btn} min-h-11`}>{t("connection.edit")}</DialogLink>
        <ActionForm action={sendTestMail} submitLabel={t("settings.mailTest")} pendingLabel={t("progress.sending")} secondary={Boolean(degraded)} className="space-y-3">{null}</ActionForm>
      </div>
    </section>
  );
}
