import type { ConversionRefusal } from "@/core/services/mcp/areaConversion";
import type { StartingPoint } from "@/core/services/mcp/categories";
import type { ChoiceBlock, ExceptionState, NoEffect, ToolEffect } from "@/core/services/mcp/toolExceptions";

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

/** (T-095 part 6) Why a choice of the advanced editor is not offered (written out, so that every key is found by the text tests). */
export const BLOCK_TEXT: Record<ChoiceBlock, string> = {
  reserved: "assistants.areas.tools.block.reserved",
  scope: "assistants.areas.tools.block.scope",
  pending: "assistants.areas.tools.block.pending",
  owner: "assistants.areas.tools.block.owner",
  paused: "assistants.areas.tools.block.paused",
  noOwner: "assistants.areas.tools.block.noOwner",
  protects: "assistants.areas.tools.block.protects",
};

/** (T-095 part 6) Why « Always », the current choice, gives nothing (the "?" next to the pill). */
export const NO_EFFECT_TEXT: Record<NoEffect, string> = {
  scope: "assistants.areas.tools.noEffect.scope",
  pending: "assistants.areas.tools.noEffect.pending",
  owner: "assistants.areas.tools.noEffect.owner",
  paused: "assistants.areas.tools.noEffect.paused",
};

/** (T-095 part 6) The three choices of a tool, and what is said next to them once saved. */
export const CHOICE_TEXT: Record<ExceptionState, { label: string; done: string }> = {
  area: { label: "assistants.areas.tools.choice.area", done: "assistants.areas.tools.done.area" },
  always: { label: "assistants.areas.tools.choice.always", done: "assistants.areas.tools.done.always" },
  never: { label: "assistants.areas.tools.choice.never", done: "assistants.areas.tools.done.never" },
};

/** (T-095 part 6) The pill of a tool: what the assistant gets now. */
export const EFFECT_TEXT: Record<ToolEffect, string> = {
  allowed: "assistants.areas.tools.state.allowed",
  refused: "assistants.areas.tools.state.refused",
  pending: "assistants.areas.tools.state.pending",
};
