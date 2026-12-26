import { siteUrl } from "@/core/config";
import { listMcpTools } from "@/core/platform";
import { isMcpEnabled } from "@/core/services/mcp/tokens";
import type { Translator } from "@/core/i18n/dictionary";
import { GUIDE_KEYS, McpConnectGuide, type GuideTexts } from "@/components/admin/McpConnectGuide";
import { Panel } from "@/components/admin/Page";
import { TrustedSources } from "./TrustedSources";
import { UploadLiftBanner, UploadLimits } from "./UploadLimits";
import { OAuthSwitch } from "./OAuthSwitch";
import { OAUTH_CARD_READY } from "@/core/oauth/ready";
import { isOAuthOn } from "@/core/services/mcp/oauthSwitch";
import { ACCOUNT_HREF } from "@/core/adminLinks";


/**
 * "Settings" view: what is common to all AI assistants (the upload limits and the connection without an access code (owner only), the trusted image sources, technical details in
 * advanced mode). The master switch is on every view (MasterSwitch.tsx); the site switch "act without asking" is above the list it applies to (AssistantList.tsx).
 */
export async function AccessTab({ t, locale, advanced, owner }: { t: Translator; locale: string; advanced: boolean; owner: boolean }) {
  const enabled = await isMcpEnabled();
  const oauthOn = OAUTH_CARD_READY && (await isOAuthOn());
  const guide = Object.fromEntries(GUIDE_KEYS.map((k) => [k, t(k)])) as GuideTexts;

  return (
    <div className="space-y-8" data-testid="assistants-access">
      {owner && <UploadLiftBanner t={t} />}
      {owner && <UploadLimits t={t} locale={locale} />}

      {owner && OAUTH_CARD_READY && <OAuthSwitch t={t} />}

      <TrustedSources t={t} />

      {advanced && (
        <Panel title={t("assistants.tech.title")} help={t("assistants.tech.help")} testid="assistants-tech">
          <p className="text-sm">{t("mcp.endpoint")} : <code className="select-all break-all rounded bg-line px-1.5 py-0.5 font-mono text-[13px]">{siteUrl}/api/mcp</code></p>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">{t("mcp.safetyTitle")}</summary>
            <p className="mt-2 leading-6 text-muted">{t("mcp.safety")}</p>
          </details>
          <details className="rounded-xl border border-line bg-bg p-4" data-testid="mcp-connect">
            <summary className="cursor-pointer text-[15px] font-semibold">{t("mcp.connect.title")}</summary>
            <div className="mt-3 space-y-3">
              <p className="text-sm leading-6 text-muted">{t("mcp.connect.intro")}</p>
              <McpConnectGuide texts={guide} baseUrl={siteUrl} advanced={advanced} oauth={oauthOn ? { accountHref: `${ACCOUNT_HREF}#connect-assistant` } : undefined} />
            </div>
          </details>
          {enabled && <ToolsList t={t} />}
        </Panel>
      )}
    </div>
  );
}

/** The list of actions the modules offer to assistants (advanced mode). */
async function ToolsList({ t }: { t: Translator }) {
  const tools = await listMcpTools();
  return (
    <details className="rounded-xl border border-line bg-bg p-4">
      <summary className="cursor-pointer text-[15px] font-semibold">{t("mcp.tools")} ({tools.length})</summary>
      <p className="mt-2 text-sm text-muted">{t("mcp.toolsHelp")}</p>
      <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
        {tools.map((tool) => (
          <li key={tool.name} className="space-y-0.5 px-4 py-3 text-sm">
            <p className="break-all"><span className="font-mono">{tool.name}</span> <span className={`ml-2 rounded px-1.5 py-0.5 text-xs ${tool.readOnly ? "bg-surface" : "bg-amber-500/20"}`}>{tool.readOnly ? t("mcp.scope.read") : t("mcp.scope.write")}</span></p>
            <p className="text-muted">{tool.description}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}
