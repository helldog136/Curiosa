import type { Translator } from "@/core/i18n/dictionary";
import type { FullPowersLabels } from "@/components/admin/FullPowersWindow";

/** The texts of the full powers window, translated on the server. */
export function fullPowersLabels(t: Translator, name: string, opts: { password?: boolean } = {}): FullPowersLabels {
  return {
    open: t("fullpowers.open"),
    title: t("fullpowers.dialog.title", { name }),
    warning: t("fullpowers.dialog.warning"),
    allowsTitle: t("fullpowers.dialog.allowsTitle"),
    allows: [1, 2, 3, 4].map((n) => (n === 4 && opts.password ? t("fullpowers.dialog.allows.personal") : t(`fullpowers.dialog.allows.${n}`))),
    outsideTitle: t("fullpowers.dialog.outsideTitle"),
    outside: [1, 2, 3, 4, 5].map((n) => t(`fullpowers.dialog.outside.${n}`)),
    typeName: t("fullpowers.dialog.typeName"),
    example: t("fullpowers.dialog.example", { name }),
    ...(opts.password ? { password: t("fullpowers.dialog.password") } : {}),
    submit: t("fullpowers.dialog.submit"),
    cancel: t("fullpowers.dialog.cancel"),
    close: t("fullpowers.dialog.close"),
  };
}
