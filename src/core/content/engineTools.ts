import { categoryOf, levelOf, type CategoryModule, type McpCategory, type ToolLevel } from "@/core/services/mcp/categories";
import { CONTENT_EDIT, CONTENT_PUBLISH } from "@/core/services/mcp/ownerCeiling";

/**
 * THE TOOLS THE CONTENT ENGINE BUILDS FOR EVERY CONTENT INSTANCE (content/mcp.ts), described once. Pure logic, no database.
 *
 * Used by the owner-agreement guard (services/mcp/rightAck.ts, ENGINE TOOLS): the engine's tools take their area from the module manifest (`mcpCategory`, or its type),
 * so an update of a content module can move them to another area; the guard records each one by (module, kind), never by instance. `engineToolLevel` is the level
 * the areas read on the served tool (`levelOf`): a test checks it against every tool content/mcp.ts serves.
 */
export type EngineToolKind = {
  kind: "list_entries" | "get_entry" | "create_draft" | "update_draft" | "publish" | "unpublish" | "update_published_meta" | "delete_entry";
  readOnly: boolean;
  /** The engine's default for the tool (content/mcp.ts `default`). */
  default: boolean;
  /** The tool creates a request the owner approves (`callLevel3`). */
  request?: true;
  /** Not built when the module declares its own action of this name. */
  yields?: true;
  /** (T-095) It deletes something (a level "manage" tool, never on by default). */
  destructive?: true;
  /**
   * (T-095) Added after the guard recorded the engine tools: never written into a baseline (rightAck.ts), so it waits for the owner's agreement on every site
   * before an area opens it, including a site whose baseline is written or completed later.
   */
  agreement?: true;
};

export const ENGINE_TOOL_KINDS: readonly EngineToolKind[] = [
  { kind: "list_entries", readOnly: true, default: true },
  { kind: "get_entry", readOnly: true, default: true },
  { kind: "create_draft", readOnly: false, default: true },
  { kind: "update_draft", readOnly: false, default: true },
  { kind: "publish", readOnly: false, default: false, request: true, yields: true },
  { kind: "unpublish", readOnly: false, default: false, request: true, yields: true },
  { kind: "update_published_meta", readOnly: false, default: false, yields: true },
  { kind: "delete_entry", readOnly: false, default: false, request: true, yields: true, destructive: true, agreement: true },
];

/** What the engine reads from a manifest: its id, its content block, its own actions, and what `categoryOf` reads. */
export type EngineModule = CategoryModule & { id: string; mcp?: readonly { name: string }[] };

/** The engine tools a module gets for each of its instances: none when it is not a content module. */
export function engineToolsOf(manifest: EngineModule): EngineToolKind[] {
  if (!manifest.content) return [];
  const own = new Set((manifest.mcp ?? []).map((m) => m.name));
  return ENGINE_TOOL_KINDS.filter((k) => !(k.yields && own.has(k.kind)));
}

/** Publishing tools need the right to publish; every other tool of the engine the right to write content (content/mcp.ts `requires`). */
export const engineToolRight = (kind: string): string => ((/^(publish|unpublish|update_published_meta)$/.test(kind) ? CONTENT_PUBLISH : CONTENT_EDIT).right as string);

/** The area of an engine tool: the area of its module (`categoryOf` on the short name, exactly as content/mcp.ts serves it). */
export const engineToolArea = (kind: string, manifest: EngineModule): McpCategory => categoryOf({ name: kind, instanceId: manifest.id }, manifest);

/** The level in the areas of an engine tool, computed as `levelOf` computes it on the served tool (`<instance>__<kind>`, an instance). */
export function engineToolLevel(k: EngineToolKind, moduleId: string): ToolLevel {
  return levelOf({ name: `${moduleId}__${k.kind}`, instanceId: moduleId, readOnly: k.readOnly, default: k.default, destructive: k.destructive === true, ...(k.request ? { request: true } : {}) });
}
