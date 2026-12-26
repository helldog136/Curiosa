import type { Prisma } from "@prisma/client";
import { prisma } from "@/core/db";

/**
 * Réglages de la maintenance par IA, tous modifiables par le propriétaire seulement (voir app/admin/(panel)/assistants).
 *  - validation : par jeton, « human » (DÉFAUT : une demande en attente, un humain approuve) ou « direct » (l'action s'exécute tout de suite) ;
 *  - avertissement : « admin » (DÉFAUT : pastille et encadrés dans l'admin) ou « email » (aussi un e-mail au propriétaire) ;
 *  - dernière visite des vues « Demandes à valider » et « Historique » de la page Assistants IA (pour savoir ce que le propriétaire n'a pas encore vu).
 * Lus directement en base (pas via le cache de requête) : un réglage change d'effet à la requête suivante.
 */
export type ApprovalMode = "human" | "direct";
export type NotifyMode = "admin" | "email";

const KEYS = { approval: "maintenance.approval", notify: "maintenance.notify", seen: "maintenance.seenAt" } as const;

async function read<T>(key: string): Promise<T | undefined> {
  const row = await prisma.setting.findUnique({ where: { key_locale: { key, locale: "" } } });
  if (!row) return undefined;
  try { return JSON.parse(row.value) as T; } catch { return undefined; }
}
async function write(key: string, value: unknown): Promise<void> {
  const json = JSON.stringify(value);
  await prisma.setting.upsert({ where: { key_locale: { key, locale: "" } }, create: { key, locale: "", value: json }, update: { value: json } });
}

/** The stored text of the approval setting, read as a list of the accesses set to "direct". Anything unreadable is an empty list: "ask first" for everyone. */
function approvalModesOf(text: string | undefined): Record<string, ApprovalMode> {
  let v: unknown;
  try { v = text === undefined ? undefined : JSON.parse(text); } catch { v = undefined; }
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).filter(([, m]) => m === "direct")) as Record<string, ApprovalMode>;
}

const approvalText = async (): Promise<string | undefined> => (await prisma.setting.findUnique({ where: { key_locale: { key: KEYS.approval, locale: "" } } }))?.value;

export async function getApprovalModes(): Promise<Record<string, ApprovalMode>> {
  return approvalModesOf(await approvalText());
}

/** Sans réglage explicite : validation humaine. */
export async function getApprovalMode(tokenId: string | undefined): Promise<ApprovalMode> {
  return tokenId && (await getApprovalModes())[tokenId] === "direct" ? "direct" : "human";
}

/** How many times a change starts again when someone else wrote the setting in between. Each round lets at least one writer through. */
const APPROVAL_TRIES = 60;
class NotAllowed extends Error {}

/**
 * THE ONLY WRITE of the approval setting (ADR 0013, step 3a). The setting is ONE row for every access, so a change is a read, a computation and a write that must not lose what
 * another request, or another process, wrote in between: the row is written only if it still holds exactly the text the change was computed from; otherwise the change
 * starts again from the new text.
 *  - `change` gets the current list and returns the new one, or null when there is nothing to write. It may run several times.
 *  - `allowed` is asked in the same transaction, AFTER the write: the database lock is then held, so what it reads (through `tx` only) cannot change before the commit. "No" undoes the write.
 * Returns false when `allowed` said no. Throws when the row never stopped changing: in both cases nothing was written.
 */
export async function changeApprovalModes(change: (modes: Record<string, ApprovalMode>) => Promise<Record<string, ApprovalMode> | null>, allowed?: (tx: Prisma.TransactionClient) => Promise<boolean>): Promise<boolean> {
  const key = KEYS.approval;
  for (let i = 1; i <= APPROVAL_TRIES; i++) {
    const text = await approvalText();
    const next = await change(approvalModesOf(text));
    if (!next) return true;
    const value = JSON.stringify(next);
    try {
      const written = await prisma.$transaction(async (tx) => {
        if (text === undefined) await tx.setting.create({ data: { key, locale: "", value } });
        else if ((await tx.setting.updateMany({ where: { key, locale: "", value: text }, data: { value } })).count !== 1) return false;
        if (allowed && !(await allowed(tx))) throw new NotAllowed();
        return true;
      });
      if (written) return true;
    } catch (e) {
      if (e instanceof NotAllowed) return false;
      if ((e as { code?: string })?.code !== "P2002") throw e; // P2002: someone else created the row first
    }
    await new Promise((resolve) => setTimeout(resolve, Math.random() * Math.min(2 * i, 40)));
  }
  throw new Error("The approval setting kept changing while it was being written: nothing was changed. Try again.");
}

/**
 * The same setting, inside a transaction of the caller that ALREADY HOLDS the write lock (its first statement was a write): puts the accesses that `which` picks among the ones on
 * "act" back on "ask first" and returns how many. It can only take an "act" away. Everything goes through `tx`; an error undoes the whole transaction of the caller.
 */
export async function askFirstIn(tx: Prisma.TransactionClient, which: (direct: string[]) => Promise<string[]>): Promise<number> {
  const key = KEYS.approval;
  const text = (await tx.setting.findUnique({ where: { key_locale: { key, locale: "" } } }))?.value;
  const modes = approvalModesOf(text);
  const direct = Object.keys(modes);
  const back = direct.length ? (await which(direct)).filter((id) => id in modes) : [];
  if (!back.length) return 0;
  for (const id of back) delete modes[id];
  if ((await tx.setting.updateMany({ where: { key, locale: "", value: text }, data: { value: JSON.stringify(modes) } })).count !== 1) throw new Error("The approval setting could not be written: nothing was changed. Try again.");
  return back.length;
}

/** One access. False: `allowed` said no and nothing was written. */
export async function setApprovalMode(tokenId: string, mode: ApprovalMode, allowed?: (tx: Prisma.TransactionClient) => Promise<boolean>): Promise<boolean> {
  return changeApprovalModes(async (all) => {
    if (mode === "direct") all[tokenId] = "direct"; else delete all[tokenId];
    return all;
  }, allowed);
}

export async function getNotifyMode(): Promise<NotifyMode> {
  return (await read<string>(KEYS.notify)) === "email" ? "email" : "admin";
}
export async function setNotifyMode(mode: NotifyMode): Promise<void> {
  await write(KEYS.notify, mode === "email" ? "email" : "admin");
}

export async function getSeenAt(): Promise<number> {
  return Number(await read<number>(KEYS.seen)) || 0;
}
export async function markSeen(now = Date.now()): Promise<void> {
  await write(KEYS.seen, now);
}
