"use client";

import { setEntrySwitch } from "@/app/admin/(panel)/entries/switch-actions";
import { Switch } from "./Switch";

/**
 * (core 0.66.0) The switch of ONE row of the entry list, for a switch a module adds (see core/modules/entrySwitches.ts). Row switch (R17, R37): it shows the state by position, colour
 * and shape, writes no state word, and keeps the entry, the switch and the state in its accessible name. The click asks the server for the state WANTED; the answer appears
 * next to the switch, and the switch goes back to where it was if the server refuses or fails.
 */
export function EntrySwitchCell({ instanceId, switchId, entryId, name, on, onText, offText, failedText }: {
  instanceId: string; switchId: string; entryId: string; name: string; on: boolean; onText: string; offText: string; failedText: string;
}) {
  return (
    <Switch quiet label={name} checked={on} onText={onText} offText={offText} failedText={failedText} testid="entry-switch"
      onToggle={async (next) => {
        const res = await setEntrySwitch(instanceId, switchId, entryId, next);
        return res.error ? { error: res.error } : { ok: res.ok };
      }} />
  );
}
