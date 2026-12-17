import type { ConversionRefusal } from "@/core/services/mcp/areaConversion";
import type { StartingPoint } from "@/core/services/mcp/categories";

/** (T-095 part 4) Why an access stays set action by action: one sentence per reason (written out, so that every key is found by the text tests). */
export const KEPT_TEXT: Record<ConversionRefusal, string> = {
  converted: "assistants.areas.kept.converted",
  fullPowers: "assistants.areas.kept.fullPowers",
  keyPowers: "assistants.areas.kept.keyPowers",
  coarse: "assistants.areas.kept.coarse",
  noOwner: "assistants.areas.kept.noOwner",
  notSame: "assistants.areas.kept.notSame",
};

/** (T-095 part 5) The starting points of the screen by area: the name of each choice and its "?" (written out, so that every key is found by the text tests). */
export const START_TEXT: Record<StartingPoint, { label: string; tip: string }> = {
  readAll: { label: "assistants.areas.screen.start.readAll", tip: "assistants.areas.screen.start.readAll.tip" },
  assistant: { label: "assistants.areas.screen.start.assistant", tip: "assistants.areas.screen.start.assistant.tip" },
  prepare: { label: "assistants.areas.screen.start.prepare", tip: "assistants.areas.screen.start.prepare.tip" },
  none: { label: "assistants.areas.screen.start.none", tip: "assistants.areas.screen.start.none.tip" },
};
