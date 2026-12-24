import type { GoneLink } from "@/core/content/goneLink";

/** The "gone link" page (core/content/goneLink): one heading, one sentence, one button to the instance's list (none when it has no public list page). Same body for every case. */
export function GoneLinkPage({ view }: { view: GoneLink }) {
  return (
    <div data-testid="gone-link" data-not-found="" className="space-y-4 py-16 text-center">
      <h1 data-skin-part="heading" data-level="1" className="text-page-title font-bold">{view.title}</h1>
      <p data-skin-part="lead" className="text-muted">{view.message}</p>
      {view.button !== null && <a href={view.href} data-skin-part="button" data-btn="primary" className="inline-flex min-h-target items-center justify-center rounded-button border-token-strong border-accent bg-accent px-6 py-2.5 font-semibold text-accent-fg hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2">{view.button}</a>}
    </div>
  );
}
