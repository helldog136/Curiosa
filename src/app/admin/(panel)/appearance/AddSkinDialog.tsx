"use client";

import { useState } from "react";
import { ModalWindow } from "@/components/admin/ModalWindow";
import { ui } from "@/components/admin/ui";
import { useAL } from "./AppearanceLabels";
import { AddSkin } from "./AddSkin";
import type { SkinKind } from "./skinsModel";

/** The ONE "Add a skin" button of the page and the window it opens (focus window: plain veil, focus kept inside, Esc closes, focus goes back to the button). */
export function AddSkinDialog({ locale, primary, initialOpen = false, initialKind }: { locale: "fr" | "en"; /** The main button of the page (no update waits): else a plain button. */ primary: boolean; initialOpen?: boolean; /** The type the catalogue starts on. */ initialKind?: SkinKind }) {
  const al = useAL();
  const [open, setOpen] = useState(initialOpen);
  return (
    <>
      <button type="button" className={`${primary ? ui.btnPrimary : ui.btn} min-h-11`} aria-haspopup="dialog" onClick={() => setOpen(true)} data-testid="add-skin-open">{al("appearance.add.title")}</button>
      {open && (
        <ModalWindow size="form" title={al("appearance.add.title")} closeLabel={al("modal.close")} testid="add-skin-window" onClose={() => setOpen(false)}>
          <AddSkin locale={locale} kind={initialKind} />
        </ModalWindow>
      )}
    </>
  );
}
