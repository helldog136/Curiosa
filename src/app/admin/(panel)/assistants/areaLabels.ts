import type { ConversionRefusal } from "@/core/services/mcp/areaConversion";

/** (T-095 part 4) Why an access stays set action by action: one sentence per reason (written out, so that every key is found by the text tests). */
export const KEPT_TEXT: Record<ConversionRefusal, string> = {
  converted: "assistants.areas.kept.converted",
  fullPowers: "assistants.areas.kept.fullPowers",
  keyPowers: "assistants.areas.kept.keyPowers",
  coarse: "assistants.areas.kept.coarse",
  noOwner: "assistants.areas.kept.noOwner",
  notSame: "assistants.areas.kept.notSame",
};
