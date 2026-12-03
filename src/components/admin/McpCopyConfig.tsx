import { CopyBlock } from "./CopyBlock";

/** The texts of the "Copy the configuration" block (resolved by the page, on the server). */
export const COPY_CONFIG_KEYS = [
  "mcp.config.title", "mcp.config.code.title", "mcp.config.code.text", "mcp.config.web.title", "mcp.config.web.text",
  "mcp.config.address", "mcp.config.header", "mcp.config.value", "mcp.guide.copy", "mcp.guide.copied",
] as const;
export type CopyConfigTexts = Record<(typeof COPY_CONFIG_KEYS)[number], string>;

/** The one header name that claude.ai accepts for a fixed credential without an approval (its support article lists `x-api-key` and `x-auth-token`); the server reads both. */
export const WEB_HEADER_NAME = "x-api-key";

/**
 * "Copy the configuration" (shown once, right after an access is created, because the code exists in clear only then): what to paste, per product, with the code already in it.
 * Only what is VERIFIED is offered: the Claude Code command (code.claude.com/docs/en/mcp) and the claude.ai custom connector with a request header (support.claude.com article
 * 11175166). The code never leaves this block except into the copy buttons of the person who just created it; nothing is stored or sent.
 */
export function McpCopyConfig({ texts, baseUrl, token }: { texts: CopyConfigTexts; baseUrl: string; token: string }) {
  const endpoint = `${baseUrl}/api/mcp`;
  const copy = { copyLabel: texts["mcp.guide.copy"], copiedLabel: texts["mcp.guide.copied"] };
  const card = "rounded-xl border border-line bg-surface/60 p-4";
  const summary = "cursor-pointer text-[15px] font-semibold";
  return (
    <section className="space-y-3" aria-label={texts["mcp.config.title"]} data-testid="mcp-copy-config">
      <h4 className="text-[15px] font-semibold">{texts["mcp.config.title"]}</h4>
      <details className={card} open data-testid="mcp-copy-claude-code">
        <summary className={summary}>{texts["mcp.config.code.title"]}</summary>
        <div className="mt-3 space-y-3">
          <p className="text-sm leading-6">{texts["mcp.config.code.text"]}</p>
          <CopyBlock text={`claude mcp add --transport http curiosa ${endpoint} --header "Authorization: Bearer ${token}"`} {...copy} />
        </div>
      </details>
      <details className={card} open data-testid="mcp-copy-claude-ai">
        <summary className={summary}>{texts["mcp.config.web.title"]}</summary>
        <div className="mt-3 space-y-3">
          <p className="text-sm leading-6">{texts["mcp.config.web.text"]}</p>
          <CopyBlock text={endpoint} label={texts["mcp.config.address"]} {...copy} />
          <CopyBlock text={WEB_HEADER_NAME} label={texts["mcp.config.header"]} {...copy} />
          <CopyBlock text={token} label={texts["mcp.config.value"]} {...copy} />
        </div>
      </details>
    </section>
  );
}
