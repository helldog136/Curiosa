import { prisma } from "@/core/db";
import { record } from "@/core/auditRecord";

/**
 * DELETING AN ENTRY of a content instance: the ONE implementation, called by the admin's delete button (entries/actions.ts `deleteEntry`) and by the assistant's
 * request (maintenance/deletions.ts `entry_delete`, tool `<instance>__delete_entry`). The entry and every language version go (the database cascades the
 * translations, nothing else). Same rule for both: taking a PUBLISHED entry off the site needs the right to publish (`mayPublish`), a draft only the right to edit.
 * Same journal line for both: `entry.delete` with the entry id; only the actor differs (the person's e-mail, or `mcp:<access name>` for an assistant).
 */
export type EntryDeleteResult = { ok: true; instanceKey: string; status: string } | { ok: false; reason: "notFound" | "publishRight" };

export async function deleteEntryRecord(entryId: string, who: { actor: string; mayPublish: boolean; /** Only an entry of this instance (the assistant's tool belongs to one). */ instanceId?: string }): Promise<EntryDeleteResult> {
  const entry = await prisma.entry.findUnique({ where: { id: entryId }, include: { instance: true } });
  if (!entry || (who.instanceId !== undefined && entry.instanceId !== who.instanceId)) return { ok: false, reason: "notFound" };
  if (entry.status === "published" && !who.mayPublish) return { ok: false, reason: "publishRight" };
  await prisma.entry.delete({ where: { id: entryId } });
  await record({ actor: who.actor, action: "entry.delete", target: entryId });
  return { ok: true, instanceKey: entry.instance.key, status: entry.status };
}
