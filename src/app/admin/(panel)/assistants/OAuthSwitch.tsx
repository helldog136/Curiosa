import type { Translator } from "@/core/i18n/dictionary";
import { oauthOrigin, oauthSwitchedOn } from "@/core/services/mcp/oauthSwitch";
import { ActionForm } from "@/components/admin/ActionForm";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { TextField } from "@/components/admin/Field";
import { HelpTip } from "@/components/admin/HelpTip";
import { MoreOptions } from "@/components/admin/MoreOptions";
import { turnOAuthOffAction, turnOAuthOnAction } from "./oauthActions";

/**
 * (T-022) "Connection without an access code" (OAuth), Admin > AI assistants > Settings, OWNER only. A rare setting, folded (R7) with its state in the one-line summary.
 * Off by default. Off: one password field and one button (R2: one field, one click). On: one button to turn it off, confirmed. When the site address cannot serve it
 * (SITE_URL not https), the reason is the only content (R33.6: the state, not a conditional instruction). What becomes public is in the "?" (R32).
 */
export async function OAuthSwitch({ t }: { t: Translator }) {
  const on = await oauthSwitchedOn();
  const usable = oauthOrigin() !== null;
  return (
    <div data-testid="oauth-switch" data-state={on ? "on" : "off"}>
      <MoreOptions title={t("oauth.title")} summary={on ? t("oauth.summary.on") : t("oauth.summary.off")}>
        <p className="flex items-center gap-1 text-sm" data-testid="oauth-state">{on ? t("oauth.summary.on") : t("oauth.summary.off")}<HelpTip help={t("oauth.help")} name={t("oauth.title")} always /></p>
        {!usable ? (
          <p className="text-sm" role="status" data-testid="oauth-unavailable">{t("oauth.siteUrl")}</p>
        ) : on ? (
          <form action={turnOAuthOffAction}>
            <ConfirmButton message={t("oauth.off.confirm")} confirmLabel={t("oauth.off")}>{t("oauth.off")}</ConfirmButton>
          </form>
        ) : (
          <ActionForm action={turnOAuthOnAction} submitLabel={t("oauth.on")} className="space-y-3" secondary>
            <TextField name="confirmPassword" type="password" label={t("oauth.password")} required autoComplete="current-password" />
          </ActionForm>
        )}
      </MoreOptions>
    </div>
  );
}
