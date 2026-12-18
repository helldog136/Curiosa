import { ADMIN_HREF } from "@/core/adminLinks";
import { loadAdminUserById } from "@/core/auth/access";
import { actionRight } from "@/core/auth/rights";
import { makeTranslator } from "@/core/i18n/dictionary";
import { decideAdminAction } from "@/core/modules/adminActionAccess";
import { performAdminAction } from "@/core/modules/adminActionRun";
import { bridgedDecls, bridgeMatchesCode, bridgeRequirement, bridgeValues, type BridgedToolDecl } from "@/core/modules/assistantActions";
import { getActiveInstances, type ActiveInstance } from "@/core/modules/registry";
import { boundFormValues } from "@/core/gallery";
import { sanitizeFieldErrors } from "@/core/fieldErrors";
import { getSiteConfig } from "@/core/settings";
import { ownerOfToken } from "@/core/services/mcp/tokens";
import { resolveOwner } from "@/core/services/mcp/ownerResolver";
import { McpToolError, validateArgs } from "@/core/services/mcp/validate";
import { declaredLabel } from "@/core/services/mcp/toolLabels";
import type { McpActor } from "@/core/services/mcp/types";
import { defineLevel3, type Params } from "@/core/maintenance/level3";
import type { Outcome } from "@/core/maintenance/background";
import type { Plan } from "@/core/maintenance/requests";

/**
 * THE BRIDGE FROM A MODULE'S ADMIN BUTTONS TO ASSISTANT TOOLS (T-095), the server part. What a module may offer and what is refused is in assistantActions.ts; the tools
 * are listed by mcpProvider.ts next to the module's `mcp[]` tools. This file runs them, and nothing here re-implements a button:
 *
 *   assistant call ─▶ arguments checked against the fields of the form ─▶ [request: a level 3 request, the owner approves] ─▶ the owner of the access, read now
 *     ─▶ performAdminAction (adminActionRun.ts): the button's own right check for that person, period and gallery checks, the module's code, the journal line
 *     ─▶ the module's message, or its errors by field (never a stack trace)
 *
 * The access is the actor of the journal line (`mcp:<name>`), the person who owns it is the one whose rights are checked: an assistant never does what its owner
 * could not do with the button, and an access without an owner never gets the tool (access.ts `ownerOnly`).
 */

/** The bridged tools of a module that its code really offers (the action exists, with exactly the right the manifest declares). A mismatch is never served. */
export function servedBridges(mod: ActiveInstance["mod"]): BridgedToolDecl[] {
  return bridgedDecls(mod.manifest).filter((d) => {
    const ok = bridgeMatchesCode(mod.manifest.id, d, mod.def.adminActions as Record<string, unknown> | undefined, actionRight);
    if (!ok) warnOnce(`${mod.manifest.id}/${d.name}`, `[modules] ${mod.manifest.id}: assistantActions "${d.name}" does not match adminActions.${d.bridge.action} in the code (missing, or another right): not offered to assistants`);
    return ok;
  });
}
const warned = ((globalThis as unknown as { curiosaBridgeWarned?: Set<string> }).curiosaBridgeWarned ??= new Set<string>());
function warnOnce(key: string, message: string): void { if (!warned.has(key)) { warned.add(key); console.warn(message); } }

/** What the owner of the access must hold for the list (ownerCeiling.ts). The call checks the button itself again, for that person, every time. */
export const bridgeToolRequirement = (moduleId: string, d: Pick<BridgedToolDecl, "right">) => bridgeRequirement(moduleId, d.right, actionRight);

/** The fields' errors as one sentence for the assistant: « title: Write a title, for example Spring sale. » (the module's own words, bounded). */
function errorsText(error: string | undefined, errors: Record<string, string> | undefined): string {
  const fields = Object.entries(sanitizeFieldErrors(errors) ?? {}).map(([k, v]) => `${k}: ${v}`);
  return [error, ...fields].filter((s): s is string => typeof s === "string" && s.trim() !== "").join(" ").slice(0, 2000) || "The module refused the values.";
}

/**
 * Runs one bridged action for the person who owns the access, by the button's own path. Throws `McpToolError` with the module's words when it refuses; returns the
 * module's message when it is done. `values` are the ones of the form (assistantActions.ts `bridgeValues`).
 */
export async function runBridged(instanceKey: string, tool: string, values: Record<string, string>, actor: { name: string; ownerId?: string | null }): Promise<{ status: "done"; message: string }> {
  if (!actor.ownerId) throw new McpToolError("This action runs as the person who owns the access, and this access belongs to nobody.");
  const active = (await getActiveInstances()).find((a) => a.instance.key === instanceKey);
  const decl = active ? servedBridges(active.mod).find((d) => d.name === tool) : undefined;
  if (!active || !decl) throw new McpToolError("This action is no longer offered by the module.");
  const found = await loadAdminUserById(actor.ownerId);
  if (!found) throw new McpToolError("The person who owns this access is gone: nothing was done.");
  const config = await getSiteConfig();
  const locale = config.adminLocale ?? config.defaultLocale;
  const t = makeTranslator(locale, config.defaultLocale);
  // The same bounds as a posted form (20 000 characters a field).
  const run = await performAdminAction(active, decl.bridge.action, boundFormValues(Object.entries(values)), { person: found.user, assistant: { tokenName: actor.name } }, locale, t);
  if (run.kind === "missing") throw new McpToolError("This action is no longer offered by the module.");
  if (run.kind === "denied") throw new McpToolError("Refused: the person who owns this access may not do this action now. Nothing was done.");
  if (run.kind === "invalid") throw new McpToolError(errorsText(undefined, run.errors));
  if (run.kind === "failed") throw new McpToolError("The action failed. Nothing was saved; try again later, or ask the owner to look at the module.");
  // The admin pages show the change on their next view, as after a click.
  try { (await import("next/cache")).revalidatePath(ADMIN_HREF, "layout"); } catch { /* outside a request (tests, a background run): nothing is cached */ }
  const { ok, error, errors } = run.result;
  if ((typeof error === "string" && error.trim()) || (errors && Object.keys(errors).length)) throw new McpToolError(errorsText(error, errors));
  return { status: "done", message: typeof ok === "string" && ok.trim() ? ok.slice(0, 2000) : "Done." };
}

/** The tool's call: the arguments are checked against the fields, then the action runs now, or a request waits for the owner (`request: true`). */
export async function callBridged(instanceKey: string, decl: BridgedToolDecl, args: Record<string, unknown>, actor: McpActor): Promise<unknown> {
  let values: Record<string, string>;
  try { values = bridgeValues(decl.bridge.fields, validateArgs(decl.input, args)); } catch (error) { throw error instanceof McpToolError ? error : new McpToolError((error as Error).message); }
  if (!decl.request) return runBridged(instanceKey, decl.name, values, { name: actor.name, ownerId: actor.ownerId });
  const { callLevel3 } = await import("@/core/maintenance/actions");
  return callLevel3("module_admin_action", { instance: instanceKey, adminAction: decl.name, values }, actor);
}

/** May the person who owns a request still press this button now? Read when the owner approves (maintenance/actions.ts), before anything runs. */
export async function bridgeOwnerMayRun(ownerId: string, plan: Plan): Promise<boolean> {
  const a = plan.admin;
  if (!a) return false;
  const owner = await resolveOwner(ownerId);
  if (!owner.active) return false;
  const found = await loadAdminUserById(ownerId);
  const active = (await getActiveInstances()).find((x) => x.instance.key === a.instance);
  const decl = active ? servedBridges(active.mod).find((d) => d.name === a.tool) : undefined;
  if (!found || !active || !decl) return false;
  const decision = decideAdminAction(found.user, active.mod.manifest.id, active.mod.def.adminActions, decl.bridge.action);
  return !!decision && "handler" in decision;
}

/** The plan of a request: the instance, the tool and the values, frozen; the label in the language of the admin, for the owner's list. */
async function prepareBridge(args: Params): Promise<Plan> {
  const key = typeof args.instance === "string" ? args.instance : "";
  const tool = typeof args.adminAction === "string" ? args.adminAction : "";
  const active = (await getActiveInstances()).find((a) => a.instance.key === key);
  const decl = active ? servedBridges(active.mod).find((d) => d.name === tool && d.request) : undefined;
  if (!active || !decl) throw new McpToolError("This action is no longer offered by the module.");
  const values = Object.fromEntries(Object.entries(args.values ?? {}).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  const config = await getSiteConfig();
  const label = declaredLabel(decl.label, `${key}__${decl.name}`, config.adminLocale ?? config.defaultLocale, config.defaultLocale) || decl.name;
  return { module: active.mod.manifest.id, admin: { instance: key, tool: decl.name, action: decl.bridge.action, label, values, destructive: decl.destructive } };
}

async function executeBridge(plan: Plan, by: string, tokenId: string | undefined): Promise<Outcome> {
  const a = plan.admin!;
  const ownerId = tokenId ? await ownerOfToken(tokenId) : null;
  if (!ownerId || !(await resolveOwner(ownerId)).active) return { ok: false, message: "Not done: the person who owns this access may no longer act." };
  try {
    const done = await runBridged(a.instance, a.tool, { ...a.values }, { name: by.replace(/^mcp:/, ""), ownerId });
    return { ok: true, message: done.message };
  } catch (error) {
    if (error instanceof McpToolError) return { ok: false, message: `Not done: ${error.message}` };
    throw error;
  }
}

/**
 * (level 3) A bridged admin button declared as a request: prepared (the action is still offered), approved by the owner (who must still be able to press the button:
 * `bridgeOwnerMayRun`), prepared again and compared, then run by `runBridged`, the same path as a direct call.
 */
export const moduleAdminAction = defineLevel3({
  name: "module_admin_action", input: { type: "object" }, slot: "content",
  prepare: (args) => prepareBridge(args),
  recheck: (plan) => ({
    kind: "again", args: { instance: plan.admin?.instance, adminAction: plan.admin?.tool, values: plan.admin?.values }, gated: false,
    same: (fresh) => (fresh.admin?.action === plan.admin?.action && fresh.admin?.destructive === plan.admin?.destructive ? null : "Not done: the module changed this action since the request. Ask again."),
  }),
  execute: ({ plan, by, tokenId }) => executeBridge(plan, by, tokenId),
  audit: (plan) => `${plan.admin?.instance ?? "?"}/${plan.admin?.tool ?? "?"}`,
  // The owner approves what will be sent: every value is shown (each cut at 80 characters, 400 in all), the period marks of the form left out.
  summarize: (p, t, name) => {
    const head = t("aim.req.module_admin_action", { name: name(p.module ?? ""), action: p.admin?.label ?? "?" });
    const list = Object.entries(p.admin?.values ?? {}).filter(([k]) => !k.endsWith("__period")).map(([k, v]) => `${k} "${v.length > 80 ? `${v.slice(0, 79)}…` : v}"`).join(", ");
    return list ? `${head} ${t("aim.req.module_admin_action.values", { list: list.length > 400 ? `${list.slice(0, 399)}…` : list })}` : head;
  },
});

