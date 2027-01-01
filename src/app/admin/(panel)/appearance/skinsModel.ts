// The model of the Skins tab: what each row says, what the one button does, what "Update all" would do. Pure functions (no React, no database), so a test runs them as they are.
import type { BadgeTone } from "@/core/blocks";
import type { AccessState } from "@/core/gitAccess";
import type { SkinUpdateStatus } from "@/core/skins/updateStatus";

export type SkinOrigin = "core" | "catalogue" | "address" | "file" | "source";

/** What the saved report says about one skin (the report of lot 1: written by the 6-hourly timer and by "Check now"). */
export type SkinUpdateInfo = {
  status: SkinUpdateStatus;
  target?: string;
  level?: "major" | "minor" | "patch";
  needsCore?: string;
  /** The last attempt failed or was skipped: `status` is what the last good check said. */
  stale: boolean;
  /** Day of the last good check, short, already written for the person ("19 Dec"); empty: never checked. */
  checkedLabel: string;
  /** The same moment in full ("Dec 19, 2026, 2:40 PM"), for the tooltip. */
  checkedTitle?: string;
};

/** Site skin or overlay skin: the "Type" column of the one table (R30). */
export type SkinKind = "site" | "overlay";

export type SkinLine = {
  id: string;
  /** The kind of the skin: one table for both (R30), the chip of the "Type" column and the filter say it. */
  kind: SkinKind;
  name: string;
  version: string;
  origin: SkinOrigin;
  active: boolean;
  /** The files can be used (status "ok"); otherwise `problem` says why. */
  usable: boolean;
  problem?: string;
  bothModes: boolean;
  previousVersion?: string;
  /** The skin in use has settings to change: where. */
  customizeHref?: string;
  pictures: number;
  /** Private repository: its address and what is saved for it (never the code). */
  repo?: string;
  access?: AccessState;
  upload?: { date: string; print: string };
  /** The skin in use only, when the last change can still be taken back: what "Undo" brings back (the skin before, or the adjustments). */
  undo?: { kind: "choose" | "reset"; name: string };
  /** Only for a person who may install (the report is hidden from the others). */
  update?: SkinUpdateInfo;
};

/** The one chip of the state column: a word with a shape; `null` is the usual case (nothing is written, R14). */
export type SkinState = { tone: BadgeTone; key: string; vars?: Record<string, string>; title?: string };

export function stateOf(line: SkinLine): SkinState | null {
  if (!line.usable) return { tone: "danger", key: "appearance.state.broken" };
  if (line.access?.state === "reenter") return { tone: "warn", key: "appearance.state.reenter" };
  const u = line.update;
  if (!u) return null;
  if (u.status === "needsCore") return { tone: "warn", key: "appearance.state.needsCore", vars: { version: u.needsCore ?? "" } };
  if (u.status === "update") return u.level === "major"
    ? { tone: "warn", key: "appearance.state.major", vars: { version: u.target ?? "" } }
    : { tone: "warn", key: "appearance.state.update", vars: { version: u.target ?? "" } };
  if (u.status === "unchecked" || (u.stale && u.status !== "file")) return u.checkedLabel ? { tone: "neutral", key: "appearance.state.staleSince", vars: { date: u.checkedLabel }, ...(u.checkedTitle ? { title: u.checkedTitle } : {}) } : { tone: "neutral", key: "appearance.state.unchecked" };
  return null;   // up to date, or from a file: nothing to say
}

/** An update can be applied from the row (a new version is on offer and the core is recent enough). */
export const canUpdate = (l: SkinLine): boolean => l.update?.status === "update" && l.origin !== "file";
export const isMajor = (l: SkinLine): boolean => canUpdate(l) && l.update?.level === "major";

export type PlanItem = { id: string; kind: SkinKind; name: string; from: string; to: string; level?: string };
/** "Update all": the minor and patch updates go together; the major ones are never included, they are validated one by one. */
export function planUpdateAll(lines: readonly SkinLine[]): { auto: PlanItem[]; manual: PlanItem[] } {
  const item = (l: SkinLine): PlanItem => ({ id: l.id, kind: l.kind, name: l.name, from: l.version, to: l.update?.target ?? "", ...(l.update?.level ? { level: l.update.level } : {}) });
  const open = lines.filter(canUpdate);
  return { auto: open.filter((l) => !isMajor(l)).map(item), manual: open.filter(isMajor).map(item) };
}

/**
 * What the single button of a row does: update when a new version is on offer; "use" for a site skin that is not in use; nothing for the skin in use and for an overlay
 * skin without an update (an overlay skin is chosen page by page, on the page of the overlay).
 */
export function primaryOf(line: SkinLine, rights: { install: boolean }): "update" | "use" | null {
  if (rights.install && canUpdate(line)) return "update";
  if (line.kind === "site" && !line.active && line.usable) return "use";
  return null;
}

/** Every update on offer, both kinds, in the order of the table: the SAME rows feed the bar, the answer of "Check now" and "Update all" (one source). */
export const offersOf = (lines: readonly SkinLine[]): PlanItem[] => lines.filter(canUpdate).map((l) => ({ id: l.id, kind: l.kind, name: l.name, from: l.version, to: l.update?.target ?? "", ...(l.update?.level ? { level: l.update.level } : {}) }));

/** How many rows of each kind (the numbers of the quick filters Site / Overlay). */
export const countByKind = (lines: readonly SkinLine[]): Record<SkinKind, number> => ({ site: lines.filter((l) => l.kind === "site").length, overlay: lines.filter((l) => l.kind === "overlay").length });

/** The skins named in a summary: "Vitrail 2.2.2 → 2.3.0 ; Nuit 1.0.0 → 1.0.1", at most `max` of them, then "+ n". */
export function offersText(items: readonly { name: string; from: string; to: string }[], max = 3): string {
  const shown = items.slice(0, max).map((i) => `${i.name} ${i.from} → ${i.to}`).join(" ; ");
  return items.length > max ? `${shown} ; +${items.length - max}` : shown;
}

/** The order of the rows: the skin in use first, then the others as they come (stable: a skin does not jump when its state changes). */
export function orderLines(lines: readonly SkinLine[]): SkinLine[] {
  return [...lines.filter((l) => l.active), ...lines.filter((l) => !l.active)];
}
