import type { Translator } from "@/core/i18n/dictionary";
import type { StatsPayload } from "@/core/usageStats";

/**
 * What the message says, in plain words, read from the very object that would be sent (so the two can never differ).
 * One source for the three places that show it: the Statistics tab (the preview), and the "Getting started" step (before the yes).
 */
export function previewLines(p: StatsPayload, t: Translator): string[] {
  return [
    t("stats.preview.version", { version: p.core }),
    p.modules.length > 0 ? t("stats.preview.modules", { list: p.modules.map((m) => `${m.id} ${m.version}`).join(", ") }) : t("stats.preview.noModules"),
    t("stats.preview.code"),
  ];
}
