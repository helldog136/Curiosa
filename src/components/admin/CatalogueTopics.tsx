/**
 * "Adds settings to Alerts, Chat…" on a catalogue card: each page is a link that filters the catalogue by that page.
 *
 * The links are drawn as small tags, not as underlined words in a sentence: a tag is at least 32 px high (WCAG 2.5.8 asks 24 px), neighbours are
 * 8 px apart (12 px between two rows), and `tap-area` widens what a finger can reach to 44 x 44 px without moving anything on screen (R39). The words, the links and their
 * order are the same as before; the commas that separated them are the gaps now.
 */
export type CatalogueTopic = { id: string; href: string; title: string };

export function CatalogueTopics({ label, topics, testid }: { label: string; topics: CatalogueTopic[]; testid?: string }) {
  if (topics.length === 0) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-3 text-sm text-muted" data-testid={testid}>
      <span>{label}</span>
      {topics.map((x) => (
        <a key={x.id} href={x.href} className="tap-area inline-flex min-h-8 items-center rounded-full border border-line-strong px-3 text-accent-text hover:border-accent hover:text-accent">{x.title}</a>
      ))}
    </p>
  );
}
