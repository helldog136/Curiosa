"use client";

import { EditDialog } from "./EditDialog";
import { ActionForm, type ActionState } from "./ActionForm";
import { useModalWindow, type DiscardGuard } from "./ModalWindow";

function CloseButton({ label }: { label: string }) {
  const win = useModalWindow();
  return <button type="button" onClick={() => win?.close()} className="inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm text-muted underline-offset-2 hover:text-fg hover:underline" data-testid="edit-dialog-cancel">{label}</button>;
}

function ConvertForm({ action, fingerprint, submitLabel }: { action: (prev: ActionState, data: FormData) => Promise<ActionState>; fingerprint: string; submitLabel: string }) {
  const win = useModalWindow();
  return (
    <ActionForm action={action} submitLabel={submitLabel} onSaved={() => { win?.markClean(); win?.close(true); }}>
      <input type="hidden" name="fingerprint" value={fingerprint} />
    </ActionForm>
  );
}

/**
 * (T-095 part 4) The preview of the conversion of an access to rights by area, in the edit window of the core (`EditDialog`): what the server computed (children),
 * then ONE main button that converts. Without `action` (an access that stays set action by action) the window only says why, with nothing to click but "Cancel".
 * It closes by itself once the conversion is written; the page then shows the access as set by area.
 */
export function AreaConversionDialog({ title, closeLabel, cancelLabel, closeHref, guard, action, fingerprint, submitLabel, children }: {
  title: string; closeLabel: string; cancelLabel: string; closeHref: string; guard: DiscardGuard;
  action?: (prev: ActionState, data: FormData) => Promise<ActionState>; fingerprint?: string; submitLabel: string; children: React.ReactNode;
}) {
  return (
    <EditDialog title={title} closeLabel={closeLabel} closeHref={closeHref} guard={guard} footer={<div className="flex justify-end"><CloseButton label={cancelLabel} /></div>} testid="area-conversion" wrapTitle>
      <div className="space-y-4">
        {children}
        {action && fingerprint ? <ConvertForm action={action} fingerprint={fingerprint} submitLabel={submitLabel} /> : null}
      </div>
    </EditDialog>
  );
}
