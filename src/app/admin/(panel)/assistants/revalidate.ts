import { revalidatePath } from "next/cache";
import { ASSISTANT_TABS, assistantsTabHref } from "@/core/services/mcp/assistantsLinks";

/** After a change in this area: every view of it is read again (each has its own address, and `revalidatePath` covers one address). */
export function revalidateAssistants(): void {
  for (const tab of ASSISTANT_TABS) revalidatePath(assistantsTabHref(tab));
}
