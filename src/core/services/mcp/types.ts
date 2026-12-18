import type { JsonSchemaLite, LocalizedString } from "@/core/modules/types";
import type { McpCategory, ToolLevel } from "./categories";
import type { ToolRequirement } from "./ownerCeiling";

/** Qui appelle : le nom du jeton et son identifiant (pour les réglages propres à un jeton). */
export type McpActor = { name: string; tokenId?: string; /** (0.46.0) The user who owns the calling access (a personal AI); absent for an independent access. Resolved from the access row, never from the request. */ ownerId?: string };

export type McpTool = {
  name: string;
  title: string;
  /** (C-459-1, toolLabels.ts) The short label a module declares (`mcp[].label`), shown as the title of the action on the screens of assistant rights. Never sent to the assistant. */
  label?: LocalizedString;
  /** (C-459-1) The core locale key of the label (the tools of the content engine). */
  labelKey?: string;
  description: string;
  readOnly: boolean;
  /** Accordée par défaut aux nouveaux jetons (le module décide) ; l'admin peut accorder/retirer, jeton par jeton. */
  default: boolean;
  /** Défaut pour un jeton « maintenance » (access.ts). Seuls les outils de maintenance le déclarent. */
  profileDefault?: boolean;
  /**
   * (0.46.0) What a PERSONAL AI needs from the person who owns it to see and call this tool (ownerCeiling.ts). Core tools are classified by name in `CORE_REQUIREMENTS`;
   * a tool of a module declares it with `mcp[].right`. No requirement = the tool is hidden from personal AIs. Independent accesses ignore it.
   */
  requires?: ToolRequirement;
  /** (T-095, rightAck.ts) The right declared by the module waits for the owner's agreement: personal accesses get exactly what an undeclared tool gets. Set by the module providers only. */
  ackPending?: boolean;
  /** (T-095, rightAck.ts) The declared right is newer than the baseline of the site: a legacy access keeps the admin fallback as well. Set by the module providers only. */
  rightIsNew?: boolean;
  /** (T-095 part 5, rightAck.ts) The tool moved to another area, or its level in the areas changed, since the owner agreed to it: no AREA grants it until the owner agrees again (`grantedByAreas`). Set by the module providers only. */
  areaPending?: boolean;
  /** L'outil consigne lui-même son action dans l'audit : le serveur n'ajoute pas sa ligne générique. */
  audited?: boolean;
  /** Irreversible (deletion...): never granted by default, confirmation when granted. */
  destructive: boolean;
  /**
   * The tool does not act by itself: it creates a request the owner approves (or, when the owner chose "act without asking" for this access, acts at once).
   * Distinct from `destructive`: a request is not a deletion. Profiles, the rights page and the confirmations read this field.
   */
  request?: boolean;
  /** Language of `description` when the tool comes from a module (`en` when the module has no text in the site language): maintenance_my_access reports the gaps. */
  descriptionLang?: string;
  input: JsonSchemaLite;
  /** D'où vient l'outil : « core », ou la clé d'une instance (affiché dans l'admin). */
  source: string;
  /** Si l'outil appartient à une instance : permet au cœur de respecter son retrait du MCP. */
  instanceId?: string;
  /** Journal central : le module de l'instance (pour ranger la ligne d'audit dans son historique). */
  moduleId?: string;
  /**
   * (T-095 part 2) The area of a module tool, resolved from its manifest (`moduleToolCategory`: forced `people`, the tool's `category`, the module's `mcpCategory`,
   * then the defaults by type), so that `categoryOf(tool)` needs no manifest. Absent on a core tool: its row in coreTools.ts decides. Read by `canUse` only for an access with levels by area (access.ts, `grantedByAreas`).
   */
  category?: McpCategory;
  /** (T-095 part 2) The level the module declares (`mcp[].level`): `levelOf` keeps the higher of it and the computed level. Absent: the computed level. */
  level?: ToolLevel;
  /** (T-095, the bridge) A module's admin button: only for an access that belongs to a person, and only once the owner agreed to it (access.ts `canUse`). */
  ownerOnly?: boolean;
  call: (args: Record<string, unknown>, actor: McpActor) => Promise<unknown>;
};

/**
 * Un fournisseur d'outils MCP. Le MÉCANISME MCP (serveur, jetons, validation) ne sait pas d'où
 * viennent les outils : il appelle les fournisseurs qu'on lui donne (voir src/core/platform.ts).
 */
export type McpToolProvider = { id: string; list(): Promise<McpTool[]> };
