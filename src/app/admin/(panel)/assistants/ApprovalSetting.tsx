import { assistantsTabHref } from "@/core/services/mcp/assistantsLinks";
import type { ApprovalView } from "@/core/personalAi/approvalView";
import type { Translator } from "@/core/i18n/dictionary";
import { ApprovalChoice } from "@/components/admin/ApprovalChoice";
import { ui } from "@/components/admin/ui";
import { setMyAccessApprovalAction } from "../account/actions";
import { approvalLabels, personalApprovalLabels } from "./[id]/grantsLabels";
import { setApprovalAction } from "./requestsActions";

/** Where the site switch "Let personal accesses act without asking" is, above the list (owner of the site only). */
export const ACT_ALONE_ANCHOR = "act-alone";

/**
 * The choice "ask me first / act without asking" of one access, for the viewer who may make it: the person's own key goes through the action of their account page, a
 * legacy or independent access through the one of this section. Nothing is drawn for anyone else: the caller shows the state.
 */
export function ApprovalSetting({ t, id, name, view }: { t: Translator; id: string; name: string; view: ApprovalView }) {
  if (view.control === "own") return <ApprovalChoice current={view.mode} onChange={setMyAccessApprovalAction.bind(null, id)} labels={personalApprovalLabels(t, name)} />;
  if (view.control === "admin") return <ApprovalChoice current={view.mode} onChange={setApprovalAction.bind(null, id)} labels={approvalLabels(t, name)} />;
  return null;
}

/** One line while the site switch is off: what is off, and who turns it on (a link for the owner of the site, a name for anyone else). `here`: the switch is right above. */
export function ActAloneOff({ t, owner, ownerName, here = false }: { t: Translator; owner: boolean; ownerName: string | null; here?: boolean }) {
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm" data-testid="act-alone-off">
      <span>{t("actalone.off.state")}</span>
      {owner ? !here && <a href={`${assistantsTabHref("list")}#${ACT_ALONE_ANCHOR}`} className={`${ui.touch} text-accent underline underline-offset-2`}>{t("actalone.off.open")}</a>
        : ownerName && <span>{t("actalone.off.ask", { name: ownerName })}</span>}
    </p>
  );
}
