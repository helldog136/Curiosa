import { prisma } from "@/core/db";

export const NAME_MAX = 80;

/**
 * (T-132 PR 1b) A name no access has had. The journal and the history attribute what an access did BY ITS NAME: a name is never reused, whether the access using it is
 * live, removed, or was renamed since. Taken: the names of every access row and the former names found in the rename lines of the journal. `ignoreId`: the access being renamed.
 */
export async function freeAccessName(base: string, ignoreId?: string): Promise<string> {
  const clean = base.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
  const taken = new Set((await prisma.apiToken.findMany({ where: ignoreId ? { id: { not: ignoreId } } : {}, select: { name: true } })).map((r) => r.name));
  for (const line of await prisma.auditLog.findMany({ where: { action: "mcp.personal.rename" }, select: { target: true } })) taken.add(line.target.split(" -> ")[0] ?? "");
  let name = clean;
  for (let n = 2; taken.has(name); n++) name = `${clean.slice(0, NAME_MAX - 5)} (${n})`;
  return name;
}

/**
 * Creations of a named access run one after the other in this process (a site is one process on one SQLite file): the name is chosen and the row written before the next
 * creation looks at the names, so two simultaneous creations never share one. Limit, written: two server processes on the same file are not serialised by this.
 */
let queue: Promise<unknown> = Promise.resolve();
export function inNameOrder<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}
