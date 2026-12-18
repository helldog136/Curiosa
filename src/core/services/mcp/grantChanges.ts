import { setGrant, withinCeiling, type Grants, type Scope, type ToolAccessInfo } from "./access";

export type GrantRejection = { name: string; reason: "unknown" | "ceiling" };

/**
 * One change on one tool. In the OLD model, a change equal to the module's default removes the box (`setGrant`). (T-095 part 4) For an access set BY AREA
 * (`byArea`), the change is an exception written in so many words, never removed: removing a `false` would let an old core reading the row fall back to the
 * module's default (condition C3), and removing either would hand the tool back to its area, which is not what was clicked.
 */
export function setGrantInModel(grants: Grants, tool: ToolAccessInfo, enabled: boolean, byArea: boolean): Grants {
  return byArea ? { ...grants, [tool.name]: enabled } : setGrant(grants, tool, enabled);
}

/**
 * Applies several on/off changes at once with the SAME rules as one single change (setGrantAction): an unknown tool is refused, and a tool that writes is
 * never granted to a read-only access (the ceiling). Nothing fails silently: every refused change is returned with its reason.
 */
export function applyGrantChanges(grants: Grants, scope: Scope, catalogue: ToolAccessInfo[], changes: Record<string, boolean>, byArea = false): { grants: Grants; applied: string[]; rejected: GrantRejection[] } {
  let next = grants;
  const applied: string[] = [];
  const rejected: GrantRejection[] = [];
  for (const [name, enabled] of Object.entries(changes)) {
    const tool = catalogue.find((t) => t.name === name);
    if (!tool || typeof enabled !== "boolean") { rejected.push({ name, reason: "unknown" }); continue; }
    if (enabled && !withinCeiling(tool, scope)) { rejected.push({ name, reason: "ceiling" }); continue; }
    next = setGrantInModel(next, tool, enabled, byArea);
    applied.push(name);
  }
  return { grants: next, applied, rejected };
}
