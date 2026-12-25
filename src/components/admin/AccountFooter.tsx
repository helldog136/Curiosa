import { BugReportLink } from "./BugReportLink";
import { PendingButton } from "./PendingButton";
import { ui } from "./ui";

/**
 * The account block pinned at the bottom of the sidebar: who is signed in, then four quiet 44 px rows in a 2 × 2 grid (My account, View site, Report a bug, Sign out).
 * The four rows share ONE look (ui.rowLink): sign-out is no longer the only boxed control of the block. It stays a real `<button type="submit">` in its own form,
 * wired to the server action the layout passes in, with its own waiting label.
 */
export function AccountFooter({ label, initial, name, role, links, bug, signOut }: {
  /** Accessible name of the group (« Account »). */ label: string;
  initial: string; name: string; role: string;
  /** The account links already drawn by the layout (compact NavLink rows), in order. */ links: React.ReactNode;
  bug: { href: string; label: string; title: string; newTab: string };
  signOut: { action: () => Promise<void>; label: string; pendingLabel: string };
}) {
  return (
    <div role="group" aria-label={label}>
      <div className="flex items-center gap-3 px-2 py-1">
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-tint text-sm font-bold text-accent-text">{initial}</span>
        <p className="min-w-0 leading-tight"><span className="block truncate text-sm font-semibold">{name}</span><span className="block truncate text-xs text-muted">{role}</span></p>
      </div>
      {/* Two short rows of two (each still 44 px tall): the pinned block stays small so the menu keeps its height. */}
      <div className="grid grid-cols-2 gap-x-1">
        {links}
        <BugReportLink href={bug.href} className={ui.rowLink} title={bug.title}>{bug.label}<span className="sr-only"> ({bug.newTab})</span></BugReportLink>
        <form action={signOut.action}>
          <PendingButton variant="row" pendingLabel={signOut.pendingLabel}>{signOut.label}</PendingButton>
        </form>
      </div>
    </div>
  );
}
