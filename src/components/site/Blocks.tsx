import { loadMeasureMap } from "@/core/redirectMeasure";
import { getMotion } from "@/core/motion";
import { revealAttrs } from "@/core/motionConfig";
import { HeroVideo } from "./HeroVideo";
import { Panel, HeroButton } from "./Panel";
import type { Block } from "@/core/blocks";
import { jsonLd, moduleJsonLd } from "@/core/seo";
import { getInstanceByKey } from "@/core/instances";
import { withLocale } from "@/core/links";
import { listEntries, MAX_PER_PAGE } from "@/core/content/entries";
import { isSafeExternalUrl, safeHref } from "@/core/url";
import { getSiteConfig } from "@/core/settings";
import { makeTranslator } from "@/core/i18n/dictionary";
import { describeNetHealth } from "@/core/netHealthText";
import { connectionView } from "@/core/adminkit/connection";
import { EntryList } from "./EntryList";
import { Markdown } from "./Markdown";
import { CoverImage } from "./CoverImage";
import { EntryIcon } from "./EntryIcon";
import { ModuleForm } from "./ModuleForm";
import { CopyCode } from "./CopyCode";
import { CopyText } from "./CopyText";
import type { FileLabels } from "../admin/AdminBlocks";
import { TableView } from "../admin/TableView";
import type { AdminKit } from "./adminKit";
import { dialogIdentity, dialogsLast, opensInDialog } from "@/core/adminkit/dialog";
import { ui } from "../admin/ui";
import { floatingLabels } from "../admin/floating";
import { mayShowDownload } from "@/core/modules/downloadAccess";
import { isEnhancedTable } from "@/core/adminkit/table";
import { sanitizeTableImages } from "@/core/adminkit/image";
import { sanitizeFormShares } from "@/core/adminkit/shares";
import { imageHostsOfInstance } from "@/core/modules/imageHosts";
import { connectionLabels, formLabels, tableLabels } from "../admin/kitLabels";

const TONES = {
  info: "bg-accent text-accent-fg",
  success: "bg-success text-success-fg",
  warning: "bg-warning text-warning-fg",
};


/** Rend les blocs renvoyés par les modules. Les blocs "head" sont traités à part (voir HeadTags). */
/** `n` éléments au hasard, sans répétition. */
function pickRandom<T>(items: T[], n: number): T[] {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, Math.max(1, n));
}

/**
 * `adminInstanceId` : blocs du panneau d'admin d'une instance (formulaires et boutons actifs). `adminEntry` : blocs d'une section ajoutée à l'éditeur d'une entrée —
 * les formulaires et boutons passent par les actions de la section (voir core/modules/entryPanels.ts) ; l'éditeur de grille n'y existe pas.
 *
 * `reveal` (PUBLIC pages only, docs/SITE-MOTION.md): when the site animations are on, cards, panels and content blocks carry `data-reveal` so they appear while the visitor scrolls.
 * "all" marks every block; "after-first" leaves the first block of the page alone (top of the screen: no delay for the largest paint). Never with `kit`, an admin panel or an entry section.
 */
export async function Blocks({ blocks, locale, adminInstanceId: panelInstanceId, adminEntry, kit, reveal }: { blocks: Block[]; locale: string; kit?: AdminKit; adminInstanceId?: string; adminEntry?: { instanceId: string; panelId: string; entryId: string }; reveal?: "all" | "after-first" }) {
  const adminInstanceId = adminEntry?.instanceId ?? panelInstanceId;
  const entryScope = adminEntry ? { panelId: adminEntry.panelId, entryId: adminEntry.entryId } : undefined;
  const config = await getSiteConfig();
  const out: React.ReactNode[] = [];
  const motionOn = Boolean(reveal) && !kit && !panelInstanceId && !adminEntry && (await getMotion()) !== "none";
  // The admin components come from `kit`, given by the admin pages only (see adminKit.ts). Each use below sits in a branch that needs an admin panel (`adminInstanceId`),
  // which only those pages set, so the names are defined whenever they are reached.
  const { AdminBlockForm, RowActionButton, DialogLink, GridEditor, SuggestInstall, RefreshWhile, ConnectionCard, NetHealthNote } = kit ?? ({} as AdminKit);
  // Admin pages get the table with its row buttons and switches; public pages get the same view without them (search, pills, pages, badges).
  const Table = kit?.AdminTable ?? TableView;
  // An edit dialog (`presentation: "dialog"`) comes last: opening it does not shift the position (so the identity and the state, search and filter) of the list under it.
  // How many windows of each identity came before (two windows that are the same thing still get two keys).
  const dialogSeen = new Map<string, number>();
  for (const [i, block] of dialogsLast(blocks, { admin: Boolean(adminInstanceId), entry: Boolean(entryScope) }).entries()) {
    // Revealed while scrolling? (not the first block of the page when `reveal` is "after-first")
    const rv = motionOn && (reveal === "all" || i > 0);
    switch (block.type) {
      case "markdown":
        out.push(rv ? <div key={i} {...revealAttrs()}><Markdown text={block.text} /></div> : <Markdown key={i} text={block.text} />);
        break;
      case "html":
        out.push(<div key={i} data-skin-part="module-html" dangerouslySetInnerHTML={{ __html: block.html }} />);
        break;
      case "panel": {
        const t = makeTranslator(locale);
        out.push(<Panel key={i} block={block} reveal={rv} labels={{ play: t("site.video.play"), pause: t("site.video.pause"), soundOn: t("site.video.soundOn"), soundOff: t("site.video.soundOff") }} />);
        break;
      }
      case "hero":
        if (block.video) {
          const t = makeTranslator(locale);
          out.push(<HeroVideo key={i} src={block.video} poster={block.videoPoster} sound={!!block.videoSound} title={block.title} text={block.text} logo={block.image} eyebrow={block.eyebrow} button={block.button}
            labels={{ play: t("site.video.play"), pause: t("site.video.pause"), soundOn: t("site.video.soundOn"), soundOff: t("site.video.soundOff") }} />);
          break;
        }
        out.push(
          <section key={i} data-skin-part="hero" data-variant="plain" className="space-y-4 py-8 text-center">
            {block.image && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={block.image} alt="" data-skin-part="avatar" className="mx-auto h-28 w-28 rounded-avatar object-cover" />
            )}
            {block.eyebrow && <p data-skin-part="eyebrow" className="text-sm font-semibold uppercase tracking-wide text-muted">{block.eyebrow}</p>}
            <h1 data-skin-part="heading" data-level="1" className="text-4xl font-bold tracking-tight sm:text-5xl">{block.title}</h1>
            {block.text && <p data-skin-part="lead" className="mx-auto max-w-[var(--sk-prose-width,42rem)] text-lg text-muted">{block.text}</p>}
            {block.button && <p><HeroButton button={block.button} /></p>}
          </section>,
        );
        break;
      case "swatches": {
        const t = makeTranslator(locale);
        out.push(
          <ul key={i} data-skin-part="list" data-kind="swatches" className="grid gap-3 sm:grid-cols-2">
            {block.items.filter((c) => /^#[0-9a-fA-F]{6}$/.test(c.hex)).map((c, n) => (
              <li key={c.name + c.hex} data-card="" data-skin-part="card" {...(rv ? revealAttrs(n) : {})} className="flex items-center gap-4 rounded-card border-token border-line bg-surface p-[calc(var(--sk-card-pad,calc(var(--spacing)*4))*.75)]">
                <span className="h-14 w-14 shrink-0 rounded-media border-token border-line" style={{ backgroundColor: c.hex }} aria-hidden="true" />
                <div className="flex min-w-0 flex-col items-start gap-1">
                  <span className="text-sm font-semibold">{c.name}</span>
                  {c.role && <span className="text-xs text-muted">{c.role}</span>}
                  <CopyCode code={c.hex.toUpperCase()} copyLabel={t("site.copy")} copiedLabel={t("site.copied")} />
                </div>
              </li>
            ))}
          </ul>,
        );
        break;
      }
      case "downloads": {
        const t = makeTranslator(locale);
        out.push(
          <ul key={i} data-skin-part="list" data-kind="downloads" className="grid gap-4 sm:grid-cols-2">
            {block.items.filter((d) => d.src.startsWith("/") || /^https?:\/\//.test(d.src)).map((d, n) => (
              <li key={d.src} data-card="" data-skin-part="card" {...(rv ? revealAttrs(n) : {})} className="flex flex-col gap-3 rounded-card border-token border-line bg-surface p-[var(--sk-card-pad,calc(var(--spacing)*4))]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={d.src} alt={d.label} data-skin-part="image" className="h-40 w-full object-contain" />
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span>{d.label}{d.detail && <span className="block text-xs text-muted">{d.detail}</span>}</span>
                  <a href={d.src} download data-skin-part="button" data-btn="primary" className="rounded-button bg-accent px-3 py-1 text-xs font-semibold text-accent-fg hover:opacity-90">{t("site.download")}</a>
                </div>
              </li>
            ))}
          </ul>,
        );
        break;
      }
      case "copy": {
        const t = makeTranslator(locale);
        out.push(
          <div key={i} data-card="" data-skin-part="card" {...(rv ? revealAttrs() : {})} className="space-y-2 rounded-card border-token border-line bg-surface p-[var(--sk-card-pad,calc(var(--spacing)*4))]">
            {block.label && <p data-skin-part="eyebrow" className="text-xs uppercase tracking-wide text-muted">{block.label}</p>}
            <p className="text-sm">{block.text}</p>
            <CopyText text={block.text} copyLabel={t("site.copy")} copiedLabel={t("site.copied")} touch={block.touch === true} />
          </div>,
        );
        break;
      }
      case "heading":
        out.push(<h2 key={i} data-skin-part="heading" data-level="2" className="mt-6 text-xl font-semibold">{block.text}</h2>);
        break;
      case "banner": {
        const tone = TONES[block.tone ?? "info"];
        const inner = <span className="font-medium">{block.text}</span>;
        out.push(
          <div key={i} data-skin-part="notice" data-tone={block.tone ?? "info"} className={`px-4 py-2 text-center text-sm ${tone}`} role="status">
            {block.href && (block.href.startsWith("/") || isSafeExternalUrl(block.href)) ? (
              <a href={safeHref(block.href)} data-skin-part="link" className="underline-offset-2 hover:underline">{inner}</a>
            ) : inner}
          </div>,
        );
        break;
      }
      case "links":
        out.push(
          <ul key={i} data-skin-part="list" data-kind="links" className="flex flex-wrap gap-3">
            {block.items.map((item) => (
              <li key={`${item.href}-${item.label}`} data-skin-part="list-item">
                {item.presentation === "dialog" && adminInstanceId && !entryScope
                  ? <DialogLink chip href={item.href.startsWith("?") ? item.href : safeHref(item.href)} className={`rounded-chip border-token border-line px-4 py-2 text-sm hover:border-accent hover:text-accent${block.touch === true ? " min-w-target justify-center" : ""}`}>{item.label}</DialogLink>
                  : (
                    <a href={safeHref(item.href)} data-chip="" data-skin-part="chip" className={`rounded-chip border-token border-line px-4 py-2 text-sm hover:border-accent hover:text-accent${block.touch === true ? " inline-flex min-h-target min-w-target items-center justify-center" : ""}`}>
                      {item.label}
                    </a>
                  )}
              </li>
            ))}
          </ul>,
        );
        break;
      case "entryContent": {
        // Same formatting as the entry page (title, summary, cover, body in Markdown, sanitised by Markdown), without the page chrome. A fallback language is announced like there.
        const t = makeTranslator(locale);
        out.push(
          <article key={i} lang={block.lang} {...(rv ? revealAttrs() : {})} className="mx-auto max-w-[var(--sk-prose-width-wide,48rem)] space-y-4">
            {block.fallback && <p data-skin-part="notice" data-tone="info" className="rounded-card border-token border-line bg-surface p-3 text-sm text-muted">{t("site.fallbackNotice", { lang: block.lang.toUpperCase() })}</p>}
            {block.cover && <CoverImage src={block.cover} variant="article" />}
            <header className="space-y-2">
              <h2 data-skin-part="heading" data-level="2" className="flex items-center gap-3 text-2xl font-semibold"><EntryIcon icon={block.icon ?? null} className="h-6 w-6" />{block.title}</h2>
              {block.summary && <p data-skin-part="lead" className="text-lg text-muted">{block.summary}</p>}
            </header>
            {block.body && <Markdown text={block.body} />}
          </article>,
        );
        break;
      }
      case "entries": {
        const instance = await getInstanceByKey(block.instance);
        if (!instance) break;
        // Toujours borné : la base trie et tronque (jamais toutes les entrées). Tirage au hasard : parmi les 100 premières, non expirées.
        const wanted = block.limit && block.limit > 0 ? block.limit : MAX_PER_PAGE;
        let entries = await listEntries({ instance, locale, limit: block.pick === "random" ? 100 : wanted });
        if (block.pick === "random") entries = pickRandom(entries.filter((e) => !e.expired), block.limit ?? 1);
        if (block.link && entries.length === 0) break;
        const seeAll = block.link && instance.basePath ? withLocale(`/${instance.basePath}`, locale, config.defaultLocale) : null;
        out.push(
          <section key={i} data-skin-part="entries" className="space-y-4">
            {(block.title || seeAll) && (
              <div className="flex items-baseline justify-between gap-4">
                {block.title && <h2 data-skin-part="heading" data-level="2" data-marker="" className="text-2xl font-semibold">{block.title}</h2>}
                {seeAll && <a href={seeAll} data-skin-part="link" className="text-sm text-link hover:underline">{makeTranslator(locale)("site.seeAll")}</a>}
              </div>
            )}
            <EntryList entries={entries} collection={instance} locale={locale} defaultLocale={config.defaultLocale} measure={await loadMeasureMap()} reveal={rv} />
          </section>,
        );
        break;
      }
      case "embed":
        if (!block.src.startsWith("https://")) break;
        out.push(
          <div key={i} data-skin-part="media" {...(rv ? revealAttrs() : {})} className="overflow-hidden rounded-card border-token border-line" style={{ aspectRatio: block.ratio ?? "16 / 9" }}>
            <iframe src={block.src} title={block.title} className="h-full w-full" allowFullScreen loading="lazy" />
          </div>,
        );
        break;
      case "form":
        out.push(
          <ModuleForm key={i} action={block.action} fields={block.fields} submitLabel={block.submitLabel} successText={block.successText} />,
        );
        break;
      case "adminForm":
        // Les formulaires d'admin n'existent que dans le panneau d'admin (jamais sur le site public).
        if (adminInstanceId) {
          // Textes du champ fichier (envoi par la route du cœur, pas par une action serveur) : seulement si le formulaire en a un.
          const t = makeTranslator(locale);
          const fileLabels: FileLabels | undefined = block.fields.some((f) => f.kind === "file")
            ? { tooBig: t("transfer.file.tooLarge"), sending: t("transfer.sending"), failed: t("transfer.failed"), done: t("transfer.done") }
            : undefined;
          // (core 0.57.0) The items (and logos) of a `shares` field are checked here, on the server, like the thumbnails of a table.
          const safeBlock = block.fields.some((f) => f.kind === "shares") ? sanitizeFormShares(block, await imageHostsOfInstance(adminInstanceId)) : block;
          // An edit window keeps ONE identity while it is open, whatever the blocks above it become: a save that changes the page behind (a setup step done, a banner
          // added) must not draw the window anew, which would forget the answer of the save and leave the window open. Its key is what it is (action and edited item, see
          // `dialogIdentity`), not its place in the page: another window drawn in its place gets another key and starts afresh.
          let key: string | number = i;
          if (opensInDialog(block, { admin: true, entry: Boolean(entryScope) })) {
            const identity = dialogIdentity(block);
            const n = dialogSeen.get(identity) ?? 0;
            dialogSeen.set(identity, n + 1);
            key = `dialog:${identity}:${n}`;
          }
          out.push(<AdminBlockForm key={key} instanceId={adminInstanceId} block={safeBlock} entry={entryScope} fileLabels={fileLabels} labels={formLabels(t, locale, safeBlock)} />);
        }
        break;
      case "download":
        // Téléchargement d'administration : un petit formulaire POST (le navigateur envoie alors l'en-tête Origin, que la route du cœur contrôle). Jamais sur le site public.
        if (panelInstanceId && !entryScope && /^[A-Za-z0-9_-]{1,64}$/.test(block.name) && (await mayShowDownload(panelInstanceId, block.name))) {
          out.push(
            <form key={i} method="post" action={`/api/admin/modules/${encodeURIComponent(panelInstanceId)}/download/${encodeURIComponent(block.name)}`} className="flex">
              {Object.entries(block.params ?? {}).slice(0, 20).map(([k, v]) => <input key={k} type="hidden" name={k} value={String(v).slice(0, 1000)} />)}
              <button type="submit" className={ui.btn}>{block.label}</button>
            </form>,
          );
        }
        break;
      case "gridEditor":
        if (adminInstanceId && !entryScope) out.push(<GridEditor key={i} instanceId={adminInstanceId} block={block} floating={floatingLabels(makeTranslator(locale))} />);
        break;
      case "table":
        // (0.6.0) Tableau enrichi (recherche en direct, pastilles, interrupteur, menu « ⋯ », cartes sur téléphone) : seulement si le module a demandé l'une de ces choses.
        if (isEnhancedTable(block)) {
          // Les vignettes (`image`) sont validées ICI, côté serveur : pages du site, ou hôtes déclarés dans le manifeste du module (jamais d'autre hôte). Sur le site public : pages du site seulement.
          const safe = sanitizeTableImages(block, await imageHostsOfInstance(adminInstanceId));
          out.push(<Table key={i} block={safe} instanceId={adminInstanceId} entry={entryScope} labels={tableLabels(makeTranslator(locale))} />);
          break;
        }
        out.push(
          <div key={i} className="relative overflow-x-auto">
            <table data-skin-part="table" className="w-full text-left text-sm">
              <thead data-skin-part="table-head" className="text-muted">
                <tr data-skin-part="table-row">
                  {block.columns.map((c) => <th key={c} data-skin-part="table-cell" className="px-3 py-2 font-medium">{c}</th>)}
                  {adminInstanceId && block.rowActions && <th><span className="sr-only">{makeTranslator(locale)("table.actions")}</span></th>}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r} data-skin-part="table-row" className="border-t-token border-line align-top">
                    {row.map((cell, c) => <td key={c} data-skin-part="table-cell" className="whitespace-pre-wrap px-3 py-2">{cell as string}</td>)}
                    {adminInstanceId && block.rowActions && (
                      <td className="whitespace-nowrap px-3 py-2">
                        <div className="flex items-start gap-2">
                          {block.rowActions.map((a) => (
                            <RowActionButton key={a.label} instanceId={adminInstanceId} label={a.label} action={a.action}
                              href={a.href?.replace("{id}", encodeURIComponent(block.rowIds?.[r] ?? ""))} id={block.rowIds?.[r]} confirm={a.confirm} danger={a.danger} entry={entryScope} presentation={a.presentation} touch={block.touch === true} />
                          ))}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        break;
      case "netHealth": {
        // Santé des services externes : panneau d'admin uniquement (jamais sur le site public : l'état des fournisseurs ne regarde pas les visiteurs).
        // R33 : quand tout répond, rien n'est affiché ; seuls les services en difficulté ont une ligne (une seule pour des hôtes qui ont le même problème depuis la même heure).
        if (!adminInstanceId) break;
        const view = describeNetHealth(block.items, locale);
        if (view.lines.length === 0) break;
        if (NetHealthNote) out.push(<NetHealthNote key={i} view={view} />);
        break;
      }
      case "connection": {
        // R33 : l'état d'une application, d'une connexion ou d'une fonction sur UNE ligne ; panneau d'admin d'une instance seulement (ni site public, ni éditeur d'entrée).
        if (!panelInstanceId || entryScope || !ConnectionCard) break;
        const view = connectionView(block, block.net ? describeNetHealth(block.net, locale).lines : []);
        if (!view) break;
        const setup = view.setup.length > 0 ? <Blocks blocks={view.setup.filter((b) => b.type !== "connection")} locale={locale} kit={kit} adminInstanceId={panelInstanceId} /> : undefined;
        out.push(<ConnectionCard key={i} view={view} instanceId={panelInstanceId} labels={connectionLabels(makeTranslator(locale))} locale={locale} setup={setup} />);
        break;
      }
      case "suggestInstall":
        // Panneau d'admin d'une instance seulement (jamais sur le site public, ni dans une section de l'éditeur d'entrée).
        if (panelInstanceId && !entryScope) out.push(<SuggestInstall key={i} instanceId={panelInstanceId} service={block.service} min={block.min} reason={block.reason} locale={locale} />);
        break;
      case "refreshWhile":
        // Panneau d'admin d'une instance seulement (cœur 0.14.0) : rafraîchit le panneau tant que le module dit qu'une chose est en attente.
        if (RefreshWhile && panelInstanceId && !entryScope && block.pending === true) {
          const t = makeTranslator(locale);
          out.push(<RefreshWhile key={i} everySeconds={typeof block.everySeconds === "number" ? block.everySeconds : undefined} labels={{ waiting: t("refresh.waiting"), stopped: t("refresh.stopped"), again: t("refresh.again") }} />);
        }
        break;
      case "head":
        break;
    }
  }
  if (out.length === 0) return null;
  return <div className="space-y-[var(--sk-stack-gap,1.5rem)]">{out}</div>;
}

export function HeadTags({ blocks }: { blocks: Block[] }) {
  const tags = blocks.flatMap((b) => (b.type === "head" ? b.tags : []));
  return (
    <>
      {tags.map((tag, i) => {
        if (tag.tag === "meta") return <meta key={i} name={tag.name} property={tag.property} content={tag.content} />;
        if (tag.tag === "link") return <link key={i} rel={tag.rel} href={tag.href} type={tag.type} title={tag.title} />;
        if (tag.jsonLd) {
          const data = moduleJsonLd(tag.jsonLd);
          return data ? <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(data) }} /> : null;
        }
        if (tag.inline) return <script key={i} dangerouslySetInnerHTML={{ __html: tag.inline }} />;
        return <script key={i} src={tag.src} defer={tag.defer} />;
      })}
    </>
  );
}
