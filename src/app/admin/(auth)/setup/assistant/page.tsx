import { adminCtx } from "@/core/admin";
import { siteUrl } from "@/core/config";
import { ASSISTANTS_HREF } from "@/core/services/mcp/assistantsLinks";
import { ACCESS_PROFILES, type AccessProfile } from "@/core/services/mcp/profiles";
import { listMcpToolCatalogue } from "@/core/platform";
import { resolvePersonalOwner } from "@/core/personalAi/owner";
import { isAreaPreset } from "@/core/services/mcp/categories";
import { areasPresent, presetLevels } from "@/core/services/mcp/presets";
import { PRESET_TITLE_KEY, presetSummary } from "@/core/services/mcp/presetTexts";
import { profileLines } from "@/core/services/mcp/profileTexts";
import { GUIDE_KEYS, type GuideTexts } from "@/components/admin/McpConnectGuide";
import { AssistantStep } from "./AssistantStep";
import { ADMIN_HREF } from "@/core/adminLinks";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => t("setup.ai.title"));
}

/** Last, optional step of the setup: right after the account exists (an access needs an owner), the person can connect an AI assistant. Skipping creates nothing. */
export default async function SetupAssistantPage({ searchParams }: { searchParams: Promise<{ modules?: string }> }) {
  const { t, user } = await adminCtx({ right: "core:mcp.tokens" });
  // (T-095 part 7) « What this access can do », by area, for the profiles that are born by area (« Full setup » stays action by action: no bubble).
  const catalogue = await listMcpToolCatalogue();
  const owner = await resolvePersonalOwner(user.id);
  const areas = areasPresent(catalogue);
  const summaryOf = (p: AccessProfile) => (isAreaPreset(p) ? presetSummary(t, presetLevels(p, catalogue, { personal: owner }), areas) : undefined);
  const { modules } = await searchParams;
  // The dashboard notice about modules is carried over (a closed list, nothing else goes into the address).
  const back = `${ADMIN_HREF}?welcome=1${modules === "partial" || modules === "failed" ? `&modules=${modules}` : ""}`;
  const guide = Object.fromEntries(GUIDE_KEYS.map((k) => [k, t(k)])) as GuideTexts;
  const text = (keys: readonly string[]) => keys.map((k) => t(k));
  return (
    <AssistantStep
      baseUrl={siteUrl}
      backHref={back}
      manageHref={ASSISTANTS_HREF}
      guide={guide}
      profiles={ACCESS_PROFILES.map((p) => { const areasText = summaryOf(p); return { id: p, name: t(`ai.profile.${p}`), lines: text(profileLines(p)), ...(areasText ? { areas: areasText } : {}) }; })}
      areasTitle={t(PRESET_TITLE_KEY)}
      texts={Object.fromEntries(
        ["title", "optional", "intro", "name", "nameExample", "nameDefault", "profile", "allows", "create", "skip", "created", "address", "code", "once", "remove",
          "how.title", "how.l1", "how.l2", "how.l3", "how.l4", "how.ready", "reconnect", "next.title", "next", "dashboard", "manage"].map((k) => [k, t(`setup.ai.${k}`)]),
      )}
      always={t("ai.profile.always")}
      copy={{ copy: t("mcp.guide.copy"), copied: t("mcp.guide.copied") }}
    />
  );
}
