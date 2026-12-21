"use client";

import { useState, type ComponentProps } from "react";
import { Segmented } from "@/components/admin/Segmented";
import { useAL } from "./AppearanceLabels";
import { CataloguePanel } from "./CataloguePanel";
import { PersonalRepo } from "./PersonalRepo";
import { UploadSkin } from "./UploadSkin";
import type { SkinKind } from "./skinsModel";

type Way = "catalogue" | "address" | "file";
const WAYS: Way[] = ["catalogue", "address", "file"];

/**
 * "Add a skin": ONE entry with three ways, the catalogue (a compact list with a live search), an address (repository) or a file (.zip). The choice is three tabs side by side
 * (arrow keys move between them); only the panel of the chosen way is visible, the others keep what was typed or checked (hidden, not removed). Lives in a window above the page
 * (`AddSkinDialog`); `onDone` is told when a skin is installed from the catalogue (the window stays open: the row says "Use" or "Installed").
 */
export function AddSkin({ locale, onDone, kind: startKind = "site", initial }: {
  locale: "fr" | "en"; onDone?: () => void;
  /** The type the catalogue starts on (the link of an overlay page opens it on "overlay"). */
  kind?: SkinKind;
  /** The state the block starts in (render tests and screenshots): the way, and what each way starts with. */
  initial?: { way?: Way; catalogue?: ComponentProps<typeof CataloguePanel>["initial"]; address?: ComponentProps<typeof PersonalRepo>["initial"]; file?: ComponentProps<typeof UploadSkin>["initial"] };
}) {
  const al = useAL();
  const [way, setWay] = useState<Way>(initial?.way ?? "catalogue");
  const [kind, setKind] = useState<SkinKind>(startKind);
  const go = (next: Way) => { setWay(next); requestAnimationFrame(() => document.getElementById(`skin-way-${next}`)?.focus()); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : WAYS.length - 1;
    go(WAYS[(WAYS.indexOf(way) + step) % WAYS.length]!);
  };
  return (
    <section className="space-y-4" data-testid="add-skin" aria-label={al("appearance.add.title")}>
      <div role="tablist" aria-label={al("appearance.way.label")} className="flex flex-wrap gap-2 rounded-2xl border border-line bg-bg p-1" onKeyDown={onKey}>
        {WAYS.map((w) => (
          <button key={w} type="button" role="tab" id={`skin-way-${w}`} aria-selected={way === w} aria-controls={`skin-panel-${w}`} tabIndex={way === w ? 0 : -1} data-testid={`skin-way-${w}`}
            onClick={() => setWay(w)}
            className={`min-h-11 min-w-[6rem] flex-1 rounded-xl px-3 py-2 text-center text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${way === w ? "bg-accent text-accent-fg shadow-sm" : "hover:bg-surface"}`}>
            <span className="[overflow-wrap:anywhere]">{al(`appearance.way.${w}`)}</span>
          </button>
        ))}
      </div>
      <div hidden={way !== "catalogue"} data-way="catalogue" role="tabpanel" id="skin-panel-catalogue" aria-labelledby="skin-way-catalogue" className="space-y-4">
        <div onChange={(e) => { const v = (e.target as HTMLInputElement).value; if (v === "site" || v === "overlay") setKind(v); }} data-testid="skin-kind">
          <Segmented label={al("appearance.add.kind")} name="skin-kind" defaultValue={kind} equal options={[{ value: "site", label: al("appearance.type.site") }, { value: "overlay", label: al("appearance.type.overlay") }]} />
        </div>
        <CataloguePanel locale={locale} kind={kind} onInstalled={() => onDone?.()} onAddress={() => go("address")} initial={initial?.catalogue} />
      </div>
      <div hidden={way !== "address"} data-way="address" role="tabpanel" id="skin-panel-address" aria-labelledby="skin-way-address"><PersonalRepo locale={locale} initial={initial?.address} /></div>
      <div hidden={way !== "file"} data-way="file" role="tabpanel" id="skin-panel-file" aria-labelledby="skin-way-file"><UploadSkin bare initial={initial?.file} /></div>
    </section>
  );
}
