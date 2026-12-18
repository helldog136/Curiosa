import type { CeilingReason } from "@/core/services/mcp/areaScreen";
import type { ChoiceBlock, NoEffect } from "@/core/services/mcp/toolExceptions";
import { BLOCK_TEXT, NO_EFFECT_TEXT } from "../assistants/areaLabels";

/**
 * (T-095 part 10) The texts of the screens by area that change on the person's OWN page: the ceiling is « you », and an action waiting for an agreement is agreed to by
 * the Administration (a person without `core:mcp.tokens` cannot open the page Assistants IA, R35: say who can help). Every other text is the one of the page of an access.
 */
export const MY_LIMIT_TEXT: Record<CeilingReason, string> = {
  scope: "assistants.areas.screen.limit.scope",
  owner: "myai.areas.limit.owner",
  noOwner: "assistants.areas.screen.limit.noOwner",
};

export const MY_BLOCK_TEXT: Record<ChoiceBlock, string> = { ...BLOCK_TEXT, owner: "myai.areas.block.owner", pending: "myai.areas.block.pending" };

export const MY_NO_EFFECT_TEXT: Record<NoEffect, string> = { ...NO_EFFECT_TEXT, owner: "myai.areas.noEffect.owner", pending: "myai.areas.noEffect.pending" };
