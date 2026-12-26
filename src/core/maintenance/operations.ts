import { makeTranslator, type Translator } from "@/core/i18n/dictionary";
import { canUse, type AccessToken } from "@/core/services/mcp/access";
import { areaLines, refusalOf } from "@/core/services/mcp/areaReasons";
import { categoryLabelKey, categoryOf, levelLabelKey, levelOf, type McpCategory, type McpLevel } from "@/core/services/mcp/categories";
import { COARSE_FALLBACK, requirementOf, type ToolRequirement } from "@/core/services/mcp/ownerCeiling";
import { getTokenGrants } from "@/core/services/mcp/tokens";
import { SETUP_TOOLS } from "@/core/services/mcp/profileTexts";
import type { McpTool } from "@/core/services/mcp/types";
import { validateArgs } from "@/core/services/mcp/validate";
import { moduleNames } from "@/core/modules/updateStatus";
import { getActiveInstances } from "@/core/modules/registry";
import { getPersonalPolicy } from "@/core/personalAi/policy";
import { toolAlwaysAsks, approvalSubject, isStrictPersonal, resolveApproval } from "./approval";
import { getSiteConfig } from "@/core/settings";
import { getApprovalMode } from "@/core/personalAi/approvalService";

/**
 * `maintenance_available_operations` (level 1, read): EVERY operation this site could offer to this access, the ones its rights do not allow included, so that an assistant can say
 * "if you grant me this right, I could do it myself". Always listed (access.ts `ALWAYS_LISTED`), never asks for approval, writes nothing.
 *
 * It is a sibling of `maintenance_my_access`, not an extension: that one describes the ACCESS (ceiling, approval, limits, uploads, reconnection) and keeps its shape; this one is the catalogue
 * of OPERATIONS, grouped by module, filterable and bounded (the first one cannot be bounded without hiding rights). Both read the same rules (`canUse`, `ownerCeilingAllows`).
 * The list is the live one (`listMcpTools`): installed and enabled modules and instances only. Names, one-line texts and flags only: no schema, no setting value, no secret, nothing about other accesses.
 */
export const OPERATION_STATUSES = ["allowed", "needs_approval", "not_granted", "above_owner_ceiling"] as const;
export type OperationStatus = (typeof OPERATION_STATUSES)[number];
export type OperationKind = "read" | "draft" | "write" | "publish" | "request" | "delete";

export const DESCRIPTION_MAX = 120;
export const LIMIT_DEFAULT = 150;
export const LIMIT_MAX = 300;

export const OPERATIONS_INPUT = {
  type: "object",
  properties: {
    module: { type: "string", maxLength: 64, description: "Only one module: its identifier (blog) or the key of one of its instances (blog-news); core for the tools of the site itself." },
    status: { type: "string", maxLength: 24, enum: [...OPERATION_STATUSES], description: "Only the operations in this state for your access." },
    limit: { type: "integer", minimum: 1, maximum: LIMIT_MAX, description: `At most this many operations (default ${LIMIT_DEFAULT}).` },
    offset: { type: "integer", minimum: 0, maximum: 5000, description: "Skip this many operations (the answer says the next offset when it is cut)." },
  },
} as const;

/** The first sentence of a text, without the leading `[label]`, cut to `max` characters. */
export function oneLine(text: string, max = DESCRIPTION_MAX): string {
  const s = text.replace(/^\[[^\]]*\]\s*/, "").replace(/\s+/g, " ").split(/(?<=[.!?])\s/)[0]!.trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

/** The plain sentence of a tool: the one of the rights page when the core has it, otherwise the first sentence of its description. */
export function plainTool(tool: McpTool, t: Translator): string {
  const short = tool.name.includes("__") ? tool.name.split("__")[1]! : SETUP_TOOLS.includes(tool.name) ? tool.name : tool.name.replace(/^maintenance_/, "");
  const key = `aim.tool.${short}`;
  const text = t(key, { name: tool.source });
  if (text && text !== key && (tool.source === "maintenance" || SETUP_TOOLS.includes(tool.name) || (!!tool.instanceId && /^(publish|unpublish|update_published_meta)$/.test(short)))) return text;
  return tool.description.replace(/^\[[^\]]*\]\s*/, "").split(/(?<=[.!?])\s/)[0]!.slice(0, 200);
}

export function operationKind(tool: Pick<McpTool, "name" | "readOnly" | "destructive" | "request" | "instanceId">): OperationKind {
  if (tool.readOnly) return "read";
  if (tool.destructive) return "delete";
  if (/__(publish|unpublish|update_published_meta)$/.test(tool.name)) return "publish";
  if (tool.request) return "request";
  if (/__(create_draft|update_draft)$/.test(tool.name)) return "draft";
  return "write";
}

/** What the tool needs, in a few words: `admin`, `editor`, `owner`, a right (`core:updates`), `none`; `assumed` when the module declared nothing (the coarse fallback of ownerCeiling.ts). */
export function needsOf(tool: McpTool): { needs: string; assumed: boolean } {
  const declared = requirementOf(tool);
  const req: ToolRequirement = declared ?? COARSE_FALLBACK;
  const text = req.none && !req.right && !req.tier ? "none" : [req.tier, req.right].filter(Boolean).join(" + ") || "nobody";
  return { needs: text, assumed: declared === undefined };
}

/** "ask_first" unless the owner chose "act without asking" for this access AND the site policy lets a personal access do so (the same rule as callLevel3). */
export async function approvalOf(token: { personal?: unknown; coarse?: boolean; oauth?: boolean }, tokenId: string | undefined): Promise<"human" | "direct"> {
  // The same rule as the run (approval.ts): the facts come from the access row and the settings, not from what the caller passed.
  return resolveApproval(tokenId ? await approvalSubject(tokenId) : token, (await getPersonalPolicy()).allowDirect, await getApprovalMode(tokenId));
}

/** (T-095 part 8) The names of areas and levels in the site language (« Contenu », « Préparer »), the words of the screen. */
export function areaWords(t: Translator): { area: (a: McpCategory) => string; level: (l: McpLevel) => string } {
  return { area: (a) => t(categoryLabelKey(a)), level: (l) => t(levelLabelKey(l)) };
}

/**
 * (T-095 part 8) For an access set by area: one line per area that has tools on this site, with its level in words (« Contenu : Préparer ») and how many of its
 * actions the access gets now (`canUse`). The same for both description tools.
 */
export function areasView(tools: readonly McpTool[], token: AccessToken, t: Translator): { meaning: string; levels: { area: McpCategory; name: string; level: McpLevel; levelName: string; says: string; allowed: number; of: number }[] } {
  const w = areaWords(t);
  return {
    meaning: t("aim.my.area.meaning"),
    levels: areaLines(tools, token, (tool) => canUse(tool, token)).map((l) => ({ area: l.area, name: w.area(l.area), level: l.level, levelName: w.level(l.level), says: t("aim.my.area.says", { area: w.area(l.area), level: w.level(l.level) }), allowed: l.allowed, of: l.total })),
  };
}

type Operation = { tool: string; kind: OperationKind; status: OperationStatus; needs: string; needsAssumed?: true; why?: string; what: string; area?: string; level?: string; ask?: string };
type Group = { module: string; name: string; operations: Operation[]; howToGrant?: string };

export async function availableOperations(actor: { name: string; tokenId?: string }, rawArgs: Record<string, unknown> = {}): Promise<unknown> {
  const args = validateArgs(OPERATIONS_INPUT as never, rawArgs);
  const moduleFilter = typeof args.module === "string" ? args.module : undefined;
  const statusFilter = typeof args.status === "string" ? (args.status as OperationStatus) : undefined;
  const limit = typeof args.limit === "number" ? args.limit : LIMIT_DEFAULT;
  const offset = typeof args.offset === "number" ? args.offset : 0;

  // Loaded when called: platform.ts imports the tool definitions, which import this file.
  const { listMcpTools } = await import("@/core/platform");
  const token = actor.tokenId ? await getTokenGrants(actor.tokenId) : null;
  const config = await getSiteConfig();
  const locale = config.adminLocale ?? config.defaultLocale;
  const t = makeTranslator(locale, config.defaultLocale);
  if (!token) return { error: t("aim.my.inactive") };

  const tools = await listMcpTools();
  const names = await moduleNames(locale, config.defaultLocale).catch(() => new Map<string, string>());
  const approval = await approvalOf(token, actor.tokenId);
  // The content tools of an instance do not carry their module: it is read from the live instances (the same ones that built the list).
  const moduleOfInstance = new Map((await getActiveInstances()).map(({ instance, mod }) => [instance.id, mod.manifest.id]));

  // (T-095 part 8) An access set by AREA: every operation also says its area and the level it needs, a refusal says why by area, and `ask` is the sentence to tell the
  // owner (« Donner le niveau Préparer au domaine Contenu »). An access of the OLD model gets exactly the answer it always got.
  const byArea = token.categoryLevels !== undefined;
  const words = areaWords(t);
  const statusOf = (tool: McpTool): { status: OperationStatus; why?: string; ask?: string } => {
    if (canUse(tool, token)) {
      // A request (level 3, publishing) waits for the owner unless the access acts without asking; installing code or adding an instance always waits.
      const asks = tool.request === true && (approval === "human" || toolAlwaysAsks(tool.name, isStrictPersonal(token)));
      return { status: asks ? "needs_approval" : "allowed" };
    }
    // The same reason as maintenance_my_access (areaReasons.ts `refusalOf`). By area, `ask` is the sentence to tell the owner.
    const r = refusalOf(tool, token);
    if (r.why === "above_owner_rights") return { status: "above_owner_ceiling", ...(requirementOf(tool) === undefined && !token.coarse ? { why: "module_declares_no_right" } : {}) };
    if (r.why === "never_for_this_access") return { status: "not_granted", why: r.why, ask: t("aim.my.area.never") };
    if (r.why === "awaiting_owner_ack") return { status: "not_granted", why: r.why, ...(byArea ? { ask: r.pending === "area_or_level_changed" ? t("aim.my.awaitingAck.area", { area: words.area(categoryOf(tool)), level: words.level(levelOf(tool)) }) : t("aim.my.awaitingAck") } : {}) };
    if (r.why === "no_area_opens") return { status: "not_granted", why: r.why, ask: t("aim.my.area.reserved") };
    if (r.why === "area_level_too_low") return { status: "not_granted", why: r.why, ask: t("aim.my.area.give", { level: words.level(r.level), area: words.area(r.area) }) };
    return { status: "not_granted", why: r.why };
  };

  const counts: Record<OperationStatus, number> = { allowed: 0, needs_approval: 0, not_granted: 0, above_owner_ceiling: 0 };
  const groups = new Map<string, Group>();
  const matches: { group: string; op: Operation }[] = [];
  for (const tool of tools) {
    const modId = tool.moduleId ?? (tool.instanceId ? moduleOfInstance.get(tool.instanceId) : undefined) ?? "core";
    if (moduleFilter && moduleFilter !== modId && moduleFilter !== tool.source) continue;
    const { status, why, ask } = statusOf(tool);
    counts[status]++;
    if (statusFilter && statusFilter !== status) continue;
    const { needs, assumed } = needsOf(tool);
    if (!groups.has(modId)) groups.set(modId, { module: modId, name: modId === "core" ? t("aim.ops.core") : names.get(modId) ?? modId, operations: [] });
    matches.push({ group: modId, op: { tool: tool.name, kind: operationKind(tool), status, needs, ...(assumed ? { needsAssumed: true as const } : {}), ...(why ? { why } : {}), what: oneLine(plainTool(tool, t)), ...(byArea ? { area: words.area(categoryOf(tool)), level: words.level(levelOf(tool)) } : {}), ...(ask ? { ask } : {}) } });
  }
  const page = matches.slice(offset, offset + limit);
  for (const { group, op } of page) groups.get(group)!.operations.push(op);
  const shown = [...groups.values()].filter((g) => g.operations.length > 0).sort((a, b) => (a.module === "core" ? -1 : b.module === "core" ? 1 : a.name.localeCompare(b.name)));
  // One sentence per group that has something the owner could change, or nothing they can: the assistant repeats it as is.
  for (const g of shown) {
    const present = new Set(g.operations.map((o) => o.status));
    const parts: string[] = [];
    if (g.operations.some((o) => o.status === "not_granted" && (byArea && !token.personal ? o.why === "box_not_ticked" : o.why !== "awaiting_owner_ack"))) parts.push(t(token.personal ? "aim.ops.how.personal" : "aim.ops.how.box"));
    // (T-095 part 8) A personal access says where its owner changes it, whatever its model (Account > My AI accesses); by area, an independent one says the areas below.
    // (T-095 part 8) By area: the distinct sentences to tell the owner, once each.
    const raise = [...new Set(g.operations.filter((o) => o.why === "area_level_too_low" && o.ask).map((o) => o.ask!))];
    if (raise.length) parts.push(t("aim.ops.how.areas", { list: raise.join(" ; ") }));
    if (g.operations.some((o) => o.why === "never_for_this_access")) parts.push(t("aim.ops.how.never"));
    if (g.operations.some((o) => o.why === "no_area_opens")) parts.push(t("aim.ops.how.reserved"));
    if (g.operations.some((o) => o.why === "awaiting_owner_ack")) parts.push(t("aim.ops.how.ack"));
    if (g.operations.some((o) => o.why === "access_is_read_only")) parts.push(t("aim.ops.how.readOnly"));
    if (present.has("needs_approval")) parts.push(t("aim.ops.how.approval"));
    if (present.has("above_owner_ceiling")) parts.push(t("aim.ops.how.ceiling"));
    if (parts.length) g.howToGrant = parts.join(" ");
  }
  const next = offset + page.length < matches.length ? offset + page.length : undefined;
  return {
    meaning: t("aim.ops.meaning"),
    access: { name: actor.name, ceiling: token.scope, approvalSetting: approval === "direct" ? "act_without_asking" : "ask_first", ...(token.personal ? { personal: true } : {}), ...(byArea ? { areas: areasView(tools, token, t) } : {}) },
    counts: { total: counts.allowed + counts.needs_approval + counts.not_granted + counts.above_owner_ceiling, ...counts },
    ...(moduleFilter || statusFilter || offset ? { filter: { ...(moduleFilter ? { module: moduleFilter } : {}), ...(statusFilter ? { status: statusFilter } : {}), ...(offset ? { offset } : {}) } } : {}),
    ...(moduleFilter && matches.length === 0 && counts.allowed + counts.needs_approval + counts.not_granted + counts.above_owner_ceiling === 0 ? { note: t("aim.ops.noModule", { module: moduleFilter }) } : {}),
    modules: shown,
    ...(next !== undefined ? { truncated: { shown: page.length, matching: matches.length, nextOffset: next, note: t("aim.ops.truncated") } } : {}),
    reconnect: t("aim.my.reconnect"),
  };
}
