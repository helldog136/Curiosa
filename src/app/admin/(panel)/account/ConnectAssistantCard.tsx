import type { Translator } from "@/core/i18n/dictionary";
import { ActionForm } from "@/components/admin/ActionForm";
import { TextField } from "@/components/admin/Field";
import { Panel } from "@/components/admin/Page";
import { Segmented } from "@/components/admin/Segmented";
import { OAUTH_CARD_READY } from "@/core/oauth/ready";
import { IDENTITIES } from "@/core/oauth/flow";
import { mayOwnAccess } from "@/core/personalAi/owners";
import { isOAuthOn } from "@/core/services/mcp/oauthSwitch";
import { armConnectionAction } from "./actions";

/** The label of an identity of the allow-list (claude.ai, chatgpt.com, a program on this computer): the same words on the account page and on the approval screen. */
export const identityKey = (identity: string): string => `connect.identity.${identity === "claude.ai" ? "claude" : identity === "chatgpt.com" ? "chatgpt" : "loopback"}`;

/**
 * (T-022 part 2) "Connect an assistant" on the account page: arms the 10-minute window of ONE connection (src/core/oauth/flow.ts). Shown only when part 3 shows OAuth
 * (`OAUTH_CARD_READY`), the owner turned it on, and the person may own a personal access: nothing at all otherwise (R33, R35).
 * Short path (R2): two fields (the assistant expected, the password), one click. After it, the address to paste is the answer next to the button (R23).
 */
export async function ConnectAssistantCard({ t, userId }: { t: Translator; userId: string }) {
  if (!OAUTH_CARD_READY || !(await isOAuthOn()) || !(await mayOwnAccess(userId))) return null;
  return (
    <Panel title={t("connect.title")} help={t("connect.arm.help")} id="connect-assistant" testid="connect-assistant-card">
      <ActionForm action={armConnectionAction} submitLabel={t("connect.arm.submit")} reset>
        <Segmented label={t("connect.arm.identity")} name="identity" options={IDENTITIES.map((i) => ({ value: i, label: t(identityKey(i)) }))} defaultValue="claude.ai" />
        <TextField name="confirmPassword" type="password" label={t("myai.password")} required autoComplete="current-password" />
      </ActionForm>
    </Panel>
  );
}
