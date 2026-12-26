import { isMcpEnabled } from "@/core/services/mcp/tokens";
import type { Translator } from "@/core/i18n/dictionary";
import { AttentionCard } from "@/components/admin/AttentionCard";
import { ConfirmButton } from "@/components/admin/ConfirmButton";
import { PendingButton } from "@/components/admin/PendingButton";
import { StatusPill } from "@/components/admin/StatusPill";
import { ui } from "@/components/admin/ui";
import { setMcpEnabled } from "./actions";

/**
 * The master switch of all the assistants, on every view of the area (R24: an emergency stop is seen without scrolling). One block (R33.7): when everything is paused the card
 * carries the one action that resumes it; when it runs, the pill and the pause button.
 */
export async function MasterSwitch({ t }: { t: Translator }) {
  if (!(await isMcpEnabled())) return (
    <AttentionCard tone="warn" title={t("assistants.off.title")} reason={t("assistants.off.help")} testid="assistants-off"
      action={<form action={setMcpEnabled.bind(null, true)}><PendingButton variant="primary">{t("assistants.off.resume")}</PendingButton></form>} />
  );
  return (
    <section className={`${ui.card} flex flex-wrap items-center justify-between gap-3 !py-3`} data-testid="assistants-master">
      <h2 className="flex flex-wrap items-center gap-2 font-semibold">{t("assistants.master.title")}<StatusPill tone="ok">{t("assistants.master.onChip")}</StatusPill></h2>
      <form action={setMcpEnabled.bind(null, false)}><ConfirmButton message={t("assistants.master.confirm")}>{t("assistants.master.suspend")}</ConfirmButton></form>
    </section>
  );
}
