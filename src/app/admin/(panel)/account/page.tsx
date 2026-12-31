import { HelpTip } from "@/components/admin/HelpTip";
import { InstallApp } from "@/components/admin/InstallApp";
import { adminCtx } from "@/core/admin";
import { localeName } from "@/core/i18n/locales";
import { UI_LOCALES } from "@/core/i18n/dictionary";
import { ActionForm } from "@/components/admin/ActionForm";
import { Select, TextField } from "@/components/admin/Field";
import { UsernameHint } from "@/components/admin/UsernameHint";
import { Callout, DangerZone, PageHeader, Panel } from "@/components/admin/Page";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { PasskeysPanel } from "@/components/admin/PasskeysPanel";
import { TwoFactorPanel } from "@/components/admin/TwoFactorPanel";
import { listPasskeys } from "@/core/auth/passkeys";
import { remainingRecoveryCodes } from "@/core/auth/twoFactor";
import { getSetting } from "@/core/settings";
import { MyAccessesCard } from "./MyAccessesCard";
import { ConnectAssistantCard } from "./ConnectAssistantCard";
import { mayOwnAccess } from "@/core/personalAi/owners";
import { ownAccessStates } from "@/core/personalAi/service";
import { AdminPreferences } from "@/components/admin/AdminPreferences";
import { cookies } from "next/headers";
import { ADMIN_THEME_COOKIE, parseAdminTheme } from "@/core/adminTheme";
import { FESTIVE_COOKIE, FESTIVE_SETTING, festiveFor, parseFestivePreference } from "@/core/adminFestive";
import { siteTimezone } from "@/core/siteTime";
import { changePassword, confirmTwoFactor, disableMyTwoFactor, finishPasskeyRegistration, regenerateMyRecoveryCodes, removeMyPasskey, renameMyPasskey, signOutEverywhere, startPasskeyRegistration, startTwoFactor, updateProfile } from "./actions";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => t("nav.myAccount"));
}

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ need2fa?: string }> }) {
  const { t, locale, user, config, advanced } = await adminCtx("member", { allowUnenrolled: true });
  const jar = await cookies();
  const theme = parseAdminTheme(jar.get(ADMIN_THEME_COOKIE)?.value);
  // The festive choice exists only during its period and while the site has not turned the decoration off for everyone.
  const festive = festiveFor(new Date(), await siteTimezone()) && parseFestivePreference(await getSetting(FESTIVE_SETTING)) !== "off" ? parseFestivePreference(jar.get(FESTIVE_COOKIE)?.value) : null;
  const { need2fa } = await searchParams;
  const enforced = (await getSetting<boolean>("security.require2fa")) === true;
  const remaining = user.totp ? await remainingRecoveryCodes(user.id) : 0;
  const passkeys = (await listPasskeys(user.id)).map((k) => ({ id: k.id, name: k.name, createdAt: k.createdAt.toISOString(), lastUsedAt: k.lastUsedAt?.toISOString() ?? null }));
  const options = [
    { value: "", label: `${t("account.siteDefault")}` },
    ...[...new Set([...UI_LOCALES, ...config.locales])].map((l) => ({ value: l, label: `${localeName(l)}${UI_LOCALES.includes(l) ? "" : ` (${t("settings.fallbackEn")})`}` })),
  ];
  // Jump links to the sections of this long page (same order as the page); the AI accesses link only exists when the card is shown.
  const hasAccesses = (await mayOwnAccess(user.id)) || (await ownAccessStates(user.id)).length > 0;
  const sections = [
    { href: "#profile", label: t("account.profileTitle") }, { href: "#prefs", label: t("account.prefs.title") }, { href: "#password", label: t("account.password") }, { href: "#security", label: t("account.securityTitle") },
    ...(hasAccesses ? [{ href: "#my-accesses", label: t("myai.title") }] : []), { href: "#devices", label: t("account.devicesTitle") },
  ];
  const needs2fa = user.needsTwoFactor || need2fa === "1";
  return (
    <div className="space-y-10">
      <PageHeader title={t("nav.myAccount")} intro={t("account.intro")} />
      <nav aria-label={t("account.nav")} className="flex flex-wrap gap-2" data-testid="account-nav">
        {sections.map((s) => <a key={s.href} href={s.href} className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface px-4 text-sm font-medium hover:border-accent hover:text-accent">{s.label}</a>)}
      </nav>
      {needs2fa && !user.totp && <Callout tone="warn" testid="need-2fa">{t("account.twofa.need")} <a href="#security" className="font-medium underline">{t("account.goSecurity")}</a></Callout>}

      <Panel title={t("account.profileTitle")} id="profile" testid="profile-card">
        <ActionForm action={updateProfile} submitLabel={t("action.save")}>
          <TextField name="name" label={t("field.name")} defaultValue={user.name} required />
          <Select name="locale" label={t("account.language")} help={t("account.languageHelp")} defaultValue={user.locale ?? ""} options={options} />
        </ActionForm>
      </Panel>

      <AdminPreferences t={t} advanced={advanced} theme={theme} festive={festive} />

      <Panel title={t("account.password")} help={t("account.passwordHelp")} id="password" testid="password-card">
        <ActionForm action={changePassword} submitLabel={t("account.passwordButton")}>
          <UsernameHint value={user.email} />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField name="current" type="password" label={t("account.currentPassword")} required autoComplete="current-password" />
            <TextField name="next" type="password" label={t("account.newPassword")} required passwordMin={10} autoComplete="new-password" help={t("users.passwordHelp")} />
          </div>
        </ActionForm>
      </Panel>

      <section id="security" className="space-y-4 scroll-mt-6" aria-label={t("account.securityTitle")} data-testid="security-section">
        <div>
          <h2 className="flex items-center gap-1.5 text-xl font-semibold">{t("account.securityTitle")}<HelpTip help={t("account.securityHelp")} name={t("account.securityTitle")} always /></h2>
        </div>
      <TwoFactorPanel
        enabled={user.totp} remaining={remaining} enforced={enforced} needed={false}
        username={user.email} start={startTwoFactor} confirm={confirmTwoFactor} disable={disableMyTwoFactor} regenerate={regenerateMyRecoveryCodes}
        labels={{ title: t("account.twofa.title"), help: t("account.twofa.help"), enable: t("account.twofa.enable"), scan: t("account.twofa.scan"), key: t("account.twofa.key"), confirm: t("account.twofa.confirm"), confirmButton: t("account.twofa.confirmButton"), codesTitle: t("account.twofa.codesTitle"), codesHelp: t("account.twofa.codesHelp"), codesDone: t("account.twofa.codesDone"), enabled: t("account.twofa.enabled"), remaining: t("account.twofa.remaining"), disable: t("account.twofa.disable"), disableHelp: t("account.twofa.disableHelp"), password: t("field.password"), code: t("login.code"), regen: t("account.twofa.regen"), regenHelp: t("account.twofa.regenHelp"), required: t("account.twofa.required"), need: t("account.twofa.need"), cancel: t("floating.discard"), print: t("account.twofa.print") }}
      />
      <PasskeysPanel
        items={passkeys} username={user.email} start={startPasskeyRegistration} finish={finishPasskeyRegistration} remove={removeMyPasskey} rename={renameMyPasskey}
        labels={{ title: t("account.passkeys.title"), help: t("account.passkeys.help"), none: t("account.passkeys.none"), add: t("account.passkeys.add"), name: t("account.passkeys.name"), password: t("field.password"), created: t("account.passkeys.created"), lastUsed: t("account.passkeys.lastUsed"), never: t("account.passkeys.never"), remove: t("account.passkeys.remove"), removeHelp: t("account.passkeys.removeHelp"), cancel: t("floating.discard"), save: t("action.save"), unsupported: t("account.passkeys.unsupported"), cancelled: t("account.passkeys.cancelled"), rename: t("account.passkeys.rename") }}
      />
      </section>

      <MyAccessesCard t={t} userId={user.id} locale={locale} />
      <ConnectAssistantCard t={t} userId={user.id} />

      <InstallApp labels={{ title: t("app.install.title"), button: t("app.install.button"), ios: [t("app.install.ios1"), t("app.install.ios2"), t("app.install.ios3")] }} />

      <Panel title={t("account.devicesTitle")} help={t("account.sessionsHelp")} id="devices" testid="sessions-card">
        <DangerZone title={t("account.sessionsZone")}>
          <form action={signOutEverywhere}><ConfirmButton message={t("account.sessionsConfirm")}>{t("account.sessionsButton")}</ConfirmButton></form>
        </DangerZone>
      </Panel>
    </div>
  );
}
