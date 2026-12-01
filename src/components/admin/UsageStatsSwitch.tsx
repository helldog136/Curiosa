"use client";

import { Switch } from "./Switch";
import { setUsageStats } from "@/app/admin/(panel)/settings/stats-actions";

/** The "Count this site" switch: shows the state, applies at once (no "Save") and flips back if it fails. */
export function UsageStatsSwitch({ label, enabled, onText, offText, failedText }: { label: string; enabled: boolean; onText: string; offText: string; failedText: string }) {
  return <Switch label={label} checked={enabled} onText={onText} offText={offText} failedText={failedText} testid="stats-switch" onToggle={(next) => setUsageStats(next)} />;
}
