import type { AccessSearchLabels, ConnectionView } from "@/components/admin/MyAccesses";
import { identityKey } from "./identity";
import type { Translator } from "@/core/i18n/dictionary";

/** (T-022 part 3) How a connection made without an access code reads in a list: the same words on the account page and in the Team list. */
export function connectionView(t: Translator, locale: string, c: { identity: string; endsAt: Date }): ConnectionView {
  const assistant = t(identityKey(c.identity));
  const date = c.endsAt.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
  return { pill: t("myai.oauth.pill"), assistant, ends: t("myai.oauth.ends", { date }), endsIso: c.endsAt.toISOString(), remove: t("myai.oauth.remove"), removeConfirm: t("myai.oauth.removeConfirm", { name: assistant }) };
}
export const searchLabels = (t: Translator): AccessSearchLabels => ({ placeholder: t("search.placeholder"), none: t("search.none"), clear: t("search.clear"), count: t("search.count") });
