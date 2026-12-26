import { makeTranslator } from "@/core/i18n/dictionary";
import { canUse } from "@/core/services/mcp/access";
import { refusalOf } from "@/core/services/mcp/areaReasons";
import { categoryOf, levelOf } from "@/core/services/mcp/categories";
import { getTokenGrants } from "@/core/services/mcp/tokens";
import type { McpTool } from "@/core/services/mcp/types";
import { getSiteConfig } from "@/core/settings";
import { approvalOf, areasView, areaWords, plainTool } from "./operations";
import { alwaysAskedTools, isStrictPersonal } from "./approval";
import { reconnectView } from "./reconnect";
import { remainingSlots } from "./slots";
import { prisma } from "@/core/db";
import { mediaLimitsNow } from "@/core/services/mcp/uploadLift";
import { DAILY_BYTES as FILES_DAILY_BYTES, DAILY_FILES as FILES_DAILY } from "@/core/services/assistantUploads";

/**
 * `maintenance_my_access` (level 1, read): what THIS access can and cannot do, so that an assistant never assumes a tool does not exist.
 *
 *  - the tools granted, and the tools NOT granted with the right to tick in plain words (the same sentence as the rights page) and the reason (the access is read only,
 *    or the box is not ticked);
 *  - the ceiling of the access, the approval setting ("ask me first" / "act without asking"), and the requests that always wait for the owner;
 *  - the reconnection notice: the server is stateless, it recomputes the list of tools at every request but it cannot tell a connected client that the list changed
 *    (`listChanged` is false and there is no stream, see docs/MAINTENANCE-IA.md). A client keeps the list it received at connection time.
 * Names and sentences only: no setting value, no secret, nothing about other accesses.
 */
export const RECONNECT_NOTICE = "Tools the owner grants after you connected, and modules installed after you connected, only appear in your tool list after you reconnect (close and reopen the connection). The site cannot tell a connected assistant that its list changed. A tool that is granted but missing from your list can still be called by its name.";

const kindOf = (t: Pick<McpTool, "readOnly" | "destructive" | "request">): "read" | "request" | "destructive" | "write" => (t.readOnly ? "read" : t.destructive ? "destructive" : t.request ? "request" : "write");

export async function myAccess(actor: { name: string; tokenId?: string }): Promise<unknown> {
  // Loaded when called: platform.ts imports the tool definitions, which import this file.
  const { listMcpTools } = await import("@/core/platform");
  const token = actor.tokenId ? await getTokenGrants(actor.tokenId) : null;
  const config = await getSiteConfig();
  // Every sentence returned here follows the site language (English and French in step), like the rights page.
  const t = makeTranslator(config.adminLocale ?? config.defaultLocale, config.defaultLocale);
  if (!token) return { error: t("aim.my.inactive") };
  const tools = await listMcpTools();

  const plain = (tool: McpTool): string => plainTool(tool, t);

  // (T-095 part 8) An access set by AREA: each entry also says its area and the level it needs, in words, and the reasons by area (areaReasons.ts). An access of the
  // OLD model (`categoryLevels` absent) gets exactly the answer it always got.
  const byArea = token.categoryLevels !== undefined;
  const words = areaWords(t);
  const where = (tool: McpTool) => (byArea ? { area: words.area(categoryOf(tool)), level: words.level(levelOf(tool)) } : {});
  type Why = "access_is_read_only" | "box_not_ticked" | "above_owner_rights" | "awaiting_owner_ack" | "never_for_this_access" | "no_area_opens" | "area_level_too_low" | "personal_access_only";
  const granted: { tool: string; kind: string; summary: string; area?: string; level?: string }[] = [];
  const notGranted: { tool: string; kind: string; why: Why; rightToTick: string; area?: string; level?: string; pendingReason?: "new_right" | "area_or_level_changed" }[] = [];
  const refuse = (tool: McpTool, why: Why, rightToTick: string, extra: { pendingReason?: "new_right" | "area_or_level_changed" } = {}) => notGranted.push({ tool: tool.name, kind: kindOf(tool), why, rightToTick, ...where(tool), ...extra });
  for (const tool of tools) {
    if (canUse(tool, token)) { granted.push({ tool: tool.name, kind: kindOf(tool), summary: plain(tool), ...where(tool) }); continue; }
    // The same reason as maintenance_available_operations (areaReasons.ts `refusalOf`), with the sentence to tell the owner.
    const r = refusalOf(tool, token);
    if (r.why === "never_for_this_access") refuse(tool, r.why, t("aim.my.area.never"));
    else if (r.why === "awaiting_owner_ack") refuse(tool, r.why, byArea && r.pending === "area_or_level_changed" ? t("aim.my.awaitingAck.area", { area: words.area(categoryOf(tool)), level: words.level(levelOf(tool)) }) : t("aim.my.awaitingAck"), byArea ? { pendingReason: r.pending } : {});
    else if (r.why === "above_owner_rights") refuse(tool, r.why, t("aim.my.aboveOwner"));
    else if (r.why === "access_is_read_only") refuse(tool, r.why, byArea ? t("aim.my.area.readOnly") : plain(tool));
    else if (r.why === "no_area_opens") refuse(tool, r.why, t("aim.my.area.reserved"));
    else if (r.why === "area_level_too_low") refuse(tool, r.why, t("aim.my.area.give", { level: words.level(r.level), area: words.area(r.area) }));
    else if (r.why === "personal_access_only") refuse(tool, r.why, t("aim.my.personalOnly"));
    else refuse(tool, "box_not_ticked", plain(tool));
  }
  // Module tools whose text is not in the site language (the module has no translation): shown in English, and said so, so that nobody blames the site.
  const wanted = (config.adminLocale ?? config.defaultLocale).split("-")[0]!;
  const inEnglish = tools.filter((x) => x.descriptionLang && x.descriptionLang.split("-")[0] !== wanted).map((x) => x.name);
  // A new personal access acts without asking only when the site policy allows it; a legacy one keeps its stored mode.
  const approval = await approvalOf(token, actor.tokenId);
  const readOnly = token.scope === "read";
  const slots = await remainingSlots(actor.tokenId);
  const media = await mediaLimitsNow();
  // Top level, first thing the assistant reads: did the rights or the features change after its list was sent?
  const reconnect = await reconnectView(actor.tokenId, token, t, granted.map((g) => g.tool));
  return {
    ...reconnect,
    access: {
      name: actor.name, ceiling: token.scope, ceilingMeaning: t(readOnly ? "aim.my.ceiling.read" : "aim.my.ceiling.write"),
      // (0.47.0) Every access belongs to a person: the name of the owner (never an e-mail or a secret), or the plain fact that nobody owns this one yet.
      owner: token.ownerId ? { name: await ownerDisplayName(token.ownerId) } : { name: null, meaning: t("aim.my.noOwner") },
    },
    approvalSetting: {
      value: approval === "direct" ? "act_without_asking" : "ask_first",
      meaning: t(approval !== "direct" ? "aim.my.approval.ask" : isStrictPersonal(token) ? "aim.my.approval.personalDirect" : "aim.my.approval.direct"),
      alwaysAskedWhateverTheSetting: alwaysAskedTools(isStrictPersonal(token)),
    },
    hourlyLimits: {
      meaning: t("aim.my.limits.meaning"),
      risky: { ...slots.risky, covers: t("aim.my.limits.risky") },
      content: { ...slots.content, covers: t("aim.my.limits.content") },
    },
    // (0.28.0) Read only: whether the owner lifted the upload limits, and until when. No tool can change it.
    imageUploads: {
      liftedUntil: media.until === null ? null : new Date(media.until).toISOString(),
      maxImageMB: media.imageBytes / 1024 / 1024,
      dailyQuotaApplies: media.daily,
      meaning: t(media.until === null ? "aim.my.uploads.normal" : "aim.my.uploads.lifted"),
    },
    // (0.28.2) The files a module tool receives (ctx.api.files.upload): the same lift and the same "start over"; the byte caps per kind are never raised.
    fileUploads: {
      liftedUntil: media.until === null ? null : new Date(media.until).toISOString(),
      dailyQuotaApplies: media.until === null,
      dailyQuota: { files: FILES_DAILY, mb: FILES_DAILY_BYTES / 1024 / 1024 },
      meaning: t(media.until === null ? "aim.my.files.normal" : "aim.my.files.lifted"),
    },
    granted,
    notGranted: notGranted.slice(0, 300),
    // (0.35.0) Present only when the owner gave this access full powers: every tool of the catalogue is granted, now and later, except what is kept out (accesses, secrets).
    ...(token.fullPowers || token.keyPowers ? { fullPowers: { on: true, meaning: t(token.keyPowers ? "aim.my.fullPowers.personal" : "aim.my.fullPowers"), keptOut: t("aim.my.fullPowers.out") } } : {}),
    ...(token.personal ? { personalAssistant: { meaning: t("aim.my.personal"), ownerRightsFingerprint: token.personal.fingerprint } } : {}),
    // (T-095 part 8) Set by area: the level of each area in words (« Content: Prepare »), and how many of its actions this access gets.
    ...(byArea ? { areas: areasView(tools, token, t) } : {}),
    howToGetMore: notGranted.length ? t(byArea ? "aim.my.howToGetMore.areas" : token.personal ? "aim.my.howToGetMore.personal" : "aim.my.howToGetMore") : t("aim.my.nothingMissing"),
    ...(inEnglish.length ? { textsNotInYourLanguage: { count: inEnglish.length, tools: inEnglish.slice(0, 10), note: t("aim.my.lang.gap", { n: inEnglish.length, lang: wanted }) } } : {}),
    reconnect: t("aim.my.reconnect"),
    discover: t("aim.my.discover"),
  };
}

/** The display name of the owner of an access (name only; null when the person does not exist). */
async function ownerDisplayName(ownerId: string): Promise<string | null> {
  return (await prisma.user.findUnique({ where: { id: ownerId }, select: { name: true } }))?.name ?? null;
}
