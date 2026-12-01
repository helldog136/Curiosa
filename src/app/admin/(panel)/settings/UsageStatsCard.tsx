import { ActionForm } from "@/components/admin/ActionForm";
import { HelpTip } from "@/components/admin/HelpTip";
import { SwitchField } from "@/components/admin/Switch";
import { ui } from "@/components/admin/ui";
import type { Translator } from "@/core/i18n/dictionary";
import type { StatsPayload } from "@/core/usageStats";
import { previewLines } from "@/core/usageStatsPreview";
import { saveUsageStats } from "./stats-actions";

/** Settings card: one switch, the readable preview, and the exact message folded under "Details". Off = nothing is sent and the code is erased. */
export function UsageStatsCard({ enabled, payload, t }: { enabled: boolean; payload: StatsPayload; t: Translator }) {
  // Before the person says yes, no code exists yet: the message shows where it would go instead of a code that would not be the one sent.
  const shown = enabled ? payload : { ...payload, id: t("stats.preview.codeLater") };
  return (
    <ActionForm action={saveUsageStats} submitLabel={t("action.save")} className="space-y-5">
      <div className={`${ui.card} space-y-4`} data-testid="stats-card">
        <SwitchField name="statsEnabled" label={t("stats.switch")} defaultChecked={enabled} onText={t("stats.on")} offText={t("stats.off")} />
        <div>
          <h3 className="flex items-center gap-1 font-semibold">{t(enabled ? "stats.preview.titleOn" : "stats.preview.titleOff")}<HelpTip help={t("stats.help")} name={t("stats.preview.titleOn")} always /></h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px]" data-testid="stats-preview">
            {previewLines(payload, t).map((l) => <li key={l}>{l}</li>)}
          </ul>
        </div>
        <details>
          <summary className="cursor-pointer text-[15px] font-medium">{t("stats.details")}</summary>
          <pre className="mt-2 overflow-x-auto rounded-xl border border-line bg-bg p-3 text-sm" data-testid="stats-json">{JSON.stringify(shown, null, 2)}</pre>
          <p className={`${ui.help} mt-2`} data-testid="stats-ip">{t("stats.details.ip")}</p>
        </details>
      </div>
    </ActionForm>
  );
}
