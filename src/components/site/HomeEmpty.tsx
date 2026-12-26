/**
 * The home page of a site with no section shown, for the one person who can fix it (I15, R18/R35): one sentence and ONE button to the page that sets the sections.
 * The page only draws it for someone who may open that page (`emptyHomeHref`); the public gets nothing from here.
 */
export function HomeEmpty({ text, button, href }: { text: string; button: string; href: string }) {
  return (
    <div data-home-empty="" className="w-full space-y-4 py-16 text-center">
      <p data-skin-part="lead" className="text-muted">{text}</p>
      <a href={href} data-skin-part="button" data-btn="primary" className="inline-flex min-h-target items-center justify-center rounded-button border-token-strong border-accent bg-accent px-6 py-2.5 font-semibold text-accent-fg hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2">{button}</a>
    </div>
  );
}
