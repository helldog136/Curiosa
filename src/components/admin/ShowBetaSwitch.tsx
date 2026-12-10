"use client";

import { useRouter } from "next/navigation";
import { Switch } from "./Switch";

/**
 * (0.59.0) The « Show the modules in beta (n) » switch of the catalogue, a copy of ShowInstalledSwitch: the modules in beta are hidden by default. The page is rendered by the
 * server from `?beta=1`, so the switch only moves to the other address; it follows what the page says. The page draws it only when there is at least one beta.
 */
export function ShowBetaSwitch({ on, onHref, offHref, label }: { on: boolean; onHref: string; offHref: string; label: string }) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2" data-testid="show-beta">
      <Switch label={label} checked={on} quiet onToggle={(next) => { router.replace(next ? onHref : offHref, { scroll: false }); }} testid="show-beta-switch" />
      <span className="text-sm" aria-hidden="true">{label}</span>
    </div>
  );
}
