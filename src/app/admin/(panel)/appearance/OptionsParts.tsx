"use client";

import { ActionForm } from "@/components/admin/ActionForm";
import type { ActionState } from "@/components/admin/ActionForm";
import type { FloatingLabels } from "@/components/admin/floating";
import { usePulse } from "@/components/admin/usePulse";
import { ui } from "@/components/admin/ui";

/** The animations form: ONE choice, the sticky bar (Save / Cancel) while it is changed, and one pulse on this card once saved (the written "Saved" stays in the bar). */
export function MotionCard({ action, floating, submitLabel, pendingLabel, children }: {
  action: (prev: ActionState, formData: FormData) => Promise<ActionState>; floating: FloatingLabels; submitLabel: string; pendingLabel: string; children: React.ReactNode;
}) {
  const { ref, pulse } = usePulse<HTMLElement>();
  return (
    <section ref={ref} data-testid="motion-card" className={`${ui.card} motion-pulse`}>
      <ActionForm action={action} floating={floating} submitLabel={submitLabel} pendingLabel={pendingLabel} className="space-y-3 [&>[aria-hidden=true].h-20]:hidden" onSaved={pulse}>
        {children}
      </ActionForm>
    </section>
  );
}
