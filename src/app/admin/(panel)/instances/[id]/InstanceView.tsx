import { CopyText } from "@/components/site/CopyText";
import { floatingLabels } from "@/components/admin/floating";
import { notFound, redirect } from "next/navigation";
import { can, deniedPath, hasRole, rememberDenied } from "@/core/auth/access";
import { auditDenied } from "@/core/permissions";
import { adminCtx } from "@/core/admin";
import { DISPLAYS, FEATURES, getInstanceById } from "@/core/instances";
import { localeName } from "@/core/i18n/locales";
import { buildContext, forViewer, instanceSettingKey } from "@/core/modules/context";
import { hasPage } from "@/core/modules/manifest";
import { menuEligible, suggestsMenu } from "@/core/modules/menuEligibility";
import { isInstanceInMenu } from "@/core/menuStore";
import { overlayUrl } from "@/core/modules/overlayUrl";
import { defaultPlacement, placementSettingKey, placementsFor, resolvePlacement } from "@/core/modules/menuPlacement";
import { missingLinks, missingSettings } from "@/core/modules/missingSettings";
import { MissingBox } from "@/components/admin/MissingBox";
import { getModule } from "@/core/modules/registry";
import { localized } from "@/core/modules/types";
import { buildTheme } from "@/core/color";
import { getSetting, getSettingByLocale, getSiteConfig, themeExtraOf } from "@/core/settings";
import { effectiveSort, SORTS, sortSettingKey } from "@/core/content/sort";
import { effectiveSearch, searchSettingKey } from "@/core/content/search";
import { mcpInstanceKey } from "@/core/modules/mcpProvider";
import { getInstanceLabeler } from "@/core/modules/labels";
import { pageIsOn, pageSettingStorageKey } from "@/core/modules/publicPage";
import { Blocks } from "@/components/site/Blocks";
import * as adminKit from "@/components/site/adminKit";
import { siteUrl } from "@/core/config";
import { effectiveType } from "@/core/modules/manifest";
import { getSources, isOwnTopic, providersOf } from "@/core/services/topics";
import { InstanceTabs } from "@/components/admin/InstanceTabs";
import { ActionForm } from "@/components/admin/ActionForm";
import { KeptData } from "@/components/admin/KeptData";
import { listRetired } from "@/core/modules/retired";
import { RemoveWindow } from "@/components/admin/RemoveWindow";
import { removeWindowLabels } from "@/components/admin/removalLabels";
import { HelpTip } from "@/components/admin/HelpTip";
import { instanceRemovalImpact, moduleRemovalImpact } from "@/core/modules/removalImpact";
import { Checkbox, Select, TextArea, TextField } from "@/components/admin/Field";
import { ModuleSettings } from "@/components/admin/ModuleSettings";
import { ui } from "@/components/admin/ui";
import { dataStatusOf } from "@/core/modules/dataMigrations";
import { taskStateOf } from "@/core/services/scheduler";
import { uninstallModuleAction } from "../../modules/actions";
import { removalScope } from "@/core/modules/removal";
import { deleteInstanceAction, retryMigrationAction, saveInstance, saveInstanceSettings, saveSources } from "../actions";
import { EXTENSIONS_ADD_HREF } from "@/core/modules/extensionsLinks";
import { SuggestNotices } from "@/components/admin/SuggestInstall";
import { choiceAdminView, isChoiceField, viewCountsAsFilled, type ChoiceView } from "@/core/modules/choice";
import { FILLED_MARK } from "@/core/modules/choiceValues";
import { PendingButton } from "@/components/admin/PendingButton";
import { PageTabs, TabPanel } from "@/components/admin/PageTabs";
import { HISTORY_TAB, groupTabs, initialTab, panelTab, planTabs, settingArea, settingTab, visibleTabs } from "@/core/modules/tabs";
import { JournalView } from "@/components/admin/JournalView";
import { Panel } from "@/components/admin/Page";
import { AUDIT_HREF, entriesHref } from "@/core/adminLinks";
import { WhereSettings } from "@/components/admin/PlacedNotice";
import { moduleSections } from "@/core/modules/places";
import { currentVocabulary } from "@/core/modules/placesLoad";

const PLACE_LABEL = { menu: "placement.pin", integrations: "placement.park", overlays: "placement.parkOverlays" } as const;

/**
 * Les réglages d'une instance : la page entière (/admin/instances/<id>) et la fenêtre par-dessus Extensions (route interceptée) montrent EXACTEMENT ce contenu,
 * rangé en onglets (0.2.2 : Utiliser · Réglages · [onglets du module] · Sources · Général ; voir core/modules/tabs.ts et components/admin/PageTabs.tsx).
 * `query` : les paramètres d'adresse (le panneau d'un module peut en lire ; `tab` choisit l'onglet). `inModal` : affichée dans la fenêtre par-dessus une liste.
 */
export async function InstanceView({ id, query: sp, inModal = false }: { id: string; query: Record<string, string | string[] | undefined>; inModal?: boolean }) {
  // Entrée : tout accès ; puis le droit d'ouvrir CE module (`<module>:open` : tout administrateur l'a, comme avant ; un éditeur non).
  const { t, locale, config, user, advanced } = await adminCtx("member");
  const instance = await getInstanceById(id);
  const mod = instance ? await getModule(instance.moduleId) : null;
  if (!instance || !mod) notFound();
  if (!can(user, `${mod.manifest.id}:open`)) {
    await auditDenied(user, `${mod.manifest.id}:open`);
    rememberDenied(user.id, { right: `${mod.manifest.id}:open` });
    redirect(deniedPath(user));
  }
  // Réglages, retrait, données gardées : administrateurs (comme avant). Un rôle personnalisé qui ouvre le module ne voit que son panneau.
  const manage = hasRole(user, "admin");
  const L = (v: Parameters<typeof localized>[0]) => localized(v, locale, config.defaultLocale);
  const content = mod.manifest.content;
  const labeler = await getInstanceLabeler(locale, config.defaultLocale);
  // Page facultative (`pageSetting`) : l'adresse n'existe pour les visiteurs que si la case du réglage est cochée.
  const pageKey = hasPage(mod.manifest) ? mod.manifest.pageSetting : undefined;
  const pageLabel = pageKey ? L(mod.manifest.settings.find((f) => f.key === pageKey)?.label ?? pageKey) : "";
  const pageOn = pageKey ? pageIsOn(mod.manifest, await getSetting(pageSettingStorageKey(instance.id, pageKey))) : true;
  const showNickname = labeler.hasSiblings(instance.moduleId);
  const inMenu = await isInstanceInMenu(instance.id);
  const moduleName = L(mod.manifest.name);
  // Le propriétaire qui retire la SEULE instance de son module retire le module lui-même ; sinon, seulement cette instance (le module reste installé).
  const scope = removalScope({ isOwner: can(user, "core:modules.install"), otherInstances: labeler.siblingsOf(instance).length });

  let panel: Awaited<ReturnType<NonNullable<typeof mod.def.adminPanel>>> = []; // blocs d'un panneau : chacun peut viser un onglet (`tab`, 0.2.5)
  if (mod.def.adminPanel) {
    try {
      const query = Object.fromEntries(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])));
      panel = await mod.def.adminPanel(forViewer(await buildContext(mod, instance, locale), user), { query });
    } catch (error) {
      console.error(`[modules] ${instance.key} adminPanel failed:`, error);
    }
  }

  // Réglages « choix parmi » : ce que chacun montre (la conversion d'une valeur texte `fromText` se fait ici, à l'ouverture, au nom de la personne).
  const choices: Record<string, ChoiceView> = {};
  if (manage) {
    for (const f of mod.manifest.settings) if (isChoiceField(f)) choices[f.key] = await choiceAdminView({ mod, instance }, f, { locale, actor: user.email });
  }
  const stored: Record<string, Record<string, unknown>> = {};
  for (const f of mod.manifest.settings) stored[f.key] = await getSettingByLocale(instanceSettingKey(id, f.key));
  // Pour « à configurer » : un choix compte comme rempli s'il est choisi, unique, remplacé, ou non vérifiable alors qu'une valeur existe (voir viewCountsAsFilled).
  const fillable: Record<string, Record<string, unknown>> = { ...stored };
  for (const [key, view] of Object.entries(choices)) fillable[key] = viewCountsAsFilled(view) ? { "": FILLED_MARK } : {};

  const mcpOn = (await getSetting<boolean>(mcpInstanceKey(instance.id))) !== false;
  const sort = effectiveSort(await getSetting(sortSettingKey(instance.id)), instance.display);
  const searchOn = effectiveSearch(await getSetting(searchSettingKey(instance.id)), instance.display, mod.manifest.content?.search);
  const dataStatus = await dataStatusOf(instance.id);
  const taskRows = await Promise.all(Object.entries(mod.def.tasks ?? {}).map(async ([name, task]) => ({ name, every: task.everyMinutes, state: await taskStateOf(instance.id, name) })));
  const visibleSettings = mod.manifest.settings.filter((f) => advanced || !f.advanced);
  const siteConfig = await getSiteConfig();
  const theme = buildTheme(siteConfig.background, siteConfig.accent, siteConfig.font, themeExtraOf(siteConfig));

  const siteByLocale = Object.fromEntries(await Promise.all(config.locales.map(async (l) => { const c = await getSiteConfig(l); return [l, { name: c.name, tagline: c.tagline }] as const; })));

  // Un réglage à remplir (clé, adresse, identifiant… encore vide, sans valeur par défaut) : son onglet s'ouvre d'office plutôt que de le cacher.
  const grouped = new Set((mod.manifest.optionalGroups ?? []).flatMap((g) => g.fields));
  const missingFields = missingSettings(mod.manifest.settings, grouped, fillable);
  // R33.7: one place says what is missing. A module that shows a connection card owns its state (the card says "not configured", why and what to do, or "configured"
  // when the value comes from elsewhere, e.g. a channel carried over from another module): the core adds neither the box nor the "to fill" flag next to it.
  // Without a card, one missing field is already flagged on the field itself (its tab opens first): the box is only a shortcut for two or more.
  const ownsState = panel.some((b) => b.type === "connection");
  const flagged = ownsState ? [] : missingFields;
  const missingItems = flagged.length > 1 ? missingLinks(flagged, (key) => L(mod.manifest.settings.find((f) => f.key === key)?.label ?? key)) : [];
  const placement = resolvePlacement(mod.manifest, await getSetting(placementSettingKey(id)));
  const placementIsDefault = placement === defaultPlacement(mod.manifest);

  // ── Onglets (0.2.2) : Utiliser · Réglages · [onglets du module] · Sources · Général ; un onglet sans contenu n'est pas affiché (voir core/modules/tabs.ts). ──
  const plan = planTabs(mod.manifest.tabs);
  // Les réglages réellement montrés (un « choix parmi » à une seule option est masqué en mode simple, comme dans ModuleSettings).
  const shownSettings = visibleSettings.filter((f) => !(f.type === "choice" && choices[f.key]?.mode === "only" && !advanced));
  // A topic the core provides alone (`core.user`) has no source to choose: it never makes a « Sources » tab.
  const consumed = (mod.manifest.consumes ?? []).filter((decl) => !isOwnTopic(decl.topic));
  const showSources = manage && advanced && consumed.length > 0;
  // R33.4: the address is only needed to paste it into OBS once: one compact « OBS address » fold (the copy button stays inside), no permanent box.
  const overlayNode = mod.def.overlay ? (
    <details className="group rounded-lg border border-line bg-surface text-sm" data-testid="overlay-address">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 font-medium [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="inline-block text-xs text-muted transition-transform group-open:rotate-90">▶</span>{t("instances.overlayUrl")}
      </summary>
      <div className="flex items-center gap-3 border-t border-line px-3 py-2">
        <code className="min-w-0 flex-1 break-all font-mono text-xs">{overlayUrl(siteUrl, instance.key)}</code>
        <CopyText text={overlayUrl(siteUrl, instance.key)} copyLabel={t("overlays.copy")} copiedLabel={t("overlays.copied")} />
      </div>
    </details>
  ) : null;
  const filled = new Set<string>();
  if (overlayNode) filled.add("use");
  for (const b of panel) filled.add(panelTab(plan, b, manage)); // un bloc vise son onglet (`tab`) ; sans `tab` : Utiliser
  if (manage) {
    for (const f of shownSettings) filled.add(settingArea(f));
    if (showSources) filled.add("sources");
    filled.add("general");
  }
  // « Historique » (cœur 0.6.0) : ajouté par le cœur à chaque module, en dernier, pour qui a le droit `<module>:history` (Administration par défaut, réglable dans un rôle).
  const canHistory = can(user, `${mod.manifest.id}:history`);
  // (core 0.12.0) Two groups in the row: what the module shows (Use and its own tabs) first, then the tabs of the module as a whole (Settings, Sources, General, History).
  const { tabs: visible, split } = groupTabs([...visibleTabs(plan, filled), ...(canHistory ? [{ id: HISTORY_TAB, builtin: true, label: undefined }] : [])]);
  const tabLabel = (tab: (typeof visible)[number]) => (tab.label !== undefined ? L(tab.label) : t(`moduleTabs.${tab.id}`));
  const requested = typeof sp.tab === "string" ? sp.tab : null;
  const toFillTab = manage && flagged[0] ? settingTab(plan, flagged[0]) : null;
  const firstTab = initialTab(visible, { requested, toFill: toFillTab }) ?? "general";

  /** Les blocs du panneau qui s'affichent dans l'onglet `tab` (dans l'ordre du panneau), au-dessus du reste de l'onglet. */
  const panelFor = (tab: string) => {
    const mine = panel.filter((b) => panelTab(plan, b, manage) === tab);
    return mine.length > 0 ? <Blocks blocks={mine} locale={locale} kit={adminKit} adminInstanceId={instance.id} /> : null;
  };

  /** Les réglages du module affichés dans l'onglet `tab` : un formulaire par onglet (il n'enregistre que les siens), la barre « Enregistrer » les enregistre tous. */
  const settingsForm = (tab: string) => {
    const fields = shownSettings.filter((f) => settingTab(plan, f) === tab);
    if (!fields.length) return null;
    return (
      <ActionForm action={saveInstanceSettings} floating={floatingLabels(t)} key={`settings-${tab}`} submitLabel={t("action.save")} className="space-y-8 [&>div[aria-hidden]]:hidden">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="__tab" value={tab} />
        {advanced && <input type="hidden" name="__adv" value="1" />}
        <ModuleSettings t={t} locale={locale} defaultLocale={config.defaultLocale} locales={config.locales} fields={fields} allFields={mod.manifest.settings}
          groups={mod.manifest.optionalGroups ?? []} stored={stored} siteByLocale={siteByLocale} theme={theme} missing={new Set(flagged.map((f) => f.key))}
          instanceId={instance.id} choices={choices} advanced={advanced} tabbed />
      </ActionForm>
    );
  };

  const sourcesForm = showSources && (
    <ActionForm action={saveSources} floating={floatingLabels(t)} key="sources" submitLabel={t("action.save")} className="space-y-4 [&>div[aria-hidden]]:hidden">
      <input type="hidden" name="id" value={id} />
      {advanced && <input type="hidden" name="__adv" value="1" />}
      <div>
        <h2 className="text-lg font-semibold">{t("sources.title")}</h2>
        <p className="mt-1 text-sm text-muted">{t("sources.intro")}</p>
      </div>
      {await Promise.all(consumed.map(async (decl, i) => {
        const providers = await providersOf(decl.topic);
        const current = await getSources(id, decl.topic);
        return (
          <fieldset key={decl.topic} className={`${ui.card} space-y-3`}>
            <legend className="px-2 text-sm font-medium">{L(decl.label)}{advanced && <span className="ml-2 font-mono text-xs text-muted">{decl.topic}</span>}</legend>
            {providers.length === 0 && (
              <p className="text-sm text-muted">{t("sources.none")} <a href={EXTENSIONS_ADD_HREF} className="underline hover:text-accent">{t("sources.addModule")}</a></p>
            )}
            {providers.length > 0 && <p className="text-[13px] text-muted">{current.instances === null ? t("sources.allUsed") : t("sources.onlyChecked")}</p>}
            {providers.map((p) => (
              <Checkbox key={p.instance.key} name={`sources_${i}`} value={p.instance.key}
                label={`${p.mod.manifest.icon ?? "🧩"} ${labeler.label(p.instance)}${labeler.hasSiblings(p.instance.moduleId) ? ` (${L(p.mod.manifest.name)})` : ""}`}
                defaultChecked={current.instances === null || current.instances.includes(p.instance.key)} />
            ))}
            {advanced && decl.tags && (
              <details open={current.tags.length > 0} className="pt-1">
                <summary className="cursor-pointer text-sm font-medium">{t("sources.filter")}</summary>
                <div className="mt-3"><TextField name={`tags_${i}`} label={t("sources.tags")} help={t("sources.tagsHelp")} defaultValue={current.tags.join(", ")} /></div>
              </details>
            )}
          </fieldset>
        );
      }))}
    </ActionForm>
  );

  const generalForm = (
    <ActionForm action={saveInstance} floating={floatingLabels(t)} key="general" submitLabel={t("action.save")} className="space-y-8 [&>div[aria-hidden]]:hidden">
      <input type="hidden" name="id" value={id} />
      {advanced && <input type="hidden" name="__adv" value="1" />}
      <section className="space-y-3">
        <h2 className="sr-only">{t("instances.general")}</h2>
        <div className={`${ui.card} grid grid-cols-1 items-start gap-4 min-[1100px]:grid-cols-2`}>
          {/* Le surnom ne sert qu'à distinguer plusieurs instances du même module : superflu (donc absent) s'il n'y en a qu'une. */}
          {showNickname && (
            <TextField name="nickname" label={t("instances.nickname")} help={t("instances.nicknameAdminHelp", { module: L(mod.manifest.name) })} required defaultValue={instance.nickname ?? ""} />
          )}

          {advanced ? (
            <div className="space-y-3 min-[1100px]:col-span-2">
              {config.locales.map((l) => (
                <div key={l} className="grid gap-3 sm:grid-cols-2">
                  <TextField name={`name_${l}`} label={`${t("field.name")} — ${localeName(l)}`} defaultValue={instance.names[l] ?? ""} required={l === config.defaultLocale} />
                  <TextField name={`description_${l}`} label={`${t("field.description")} — ${localeName(l)}`} defaultValue={instance.descriptions[l] ?? ""} />
                </div>
              ))}
            </div>
          ) : (
            <>
              {/* Version simple : un seul nom, dans la langue du site ; les traductions déjà saisies sont conservées telles quelles. */}
              <TextField name={`name_${config.defaultLocale}`} label={t("instances.displayName")} help={t("instances.displayNameHelp")} defaultValue={instance.names[config.defaultLocale] ?? ""} required />
              <input type="hidden" name={`description_${config.defaultLocale}`} value={instance.descriptions[config.defaultLocale] ?? ""} />
              {config.locales.filter((l) => l !== config.defaultLocale).map((l) => (
                <span key={l} className="hidden">
                  <input type="hidden" name={`name_${l}`} value={instance.names[l] ?? ""} />
                  <input type="hidden" name={`description_${l}`} value={instance.descriptions[l] ?? ""} />
                </span>
              ))}
            </>
          )}

          {menuEligible(mod.manifest) && !!instance.basePath && (
            <div className="flex flex-wrap gap-x-8 gap-y-2 min-[1100px]:col-span-2">
              <input type="hidden" name="nav_was" value={inMenu ? "1" : "0"} />
              <Checkbox name="showInNav" label={t("instances.showInNav")} defaultChecked={inMenu} help={`${t("instances.showInNavHelp")}${!inMenu && suggestsMenu(mod.manifest) ? ` ${t("instances.suggestsNav")}` : ""}`} />
            </div>
          )}
          {/* Où la retrouver : dans le menu, ou rangée dans la page Intégrations (réglée une fois). Le choix l'emporte sur la règle par défaut. */}
          <input type="hidden" name="placement_was" value={placement} />
          <Select name="placement" label={t("placement.title")} help={placementIsDefault ? t("placement.helpDefault") : t("placement.helpChosen")} defaultValue={placement}
            options={placementsFor(mod.manifest).map((value) => ({ value, label: t(PLACE_LABEL[value]) }))} />
          {content && (
            <Select name="sort" label={t("instances.sort")} help={t("instances.sortHelp")} defaultValue={sort}
              options={SORTS.map((s) => ({ value: s, label: t(`sort.${s}`) }))} />
          )}
          {content && (
            <div className="min-[1100px]:col-span-2">
              <input type="hidden" name="search_was" value={searchOn ? "1" : "0"} />
              <Checkbox name="search" label={t("instances.search")} help={t("instances.searchHelp")} defaultChecked={searchOn} />
            </div>
          )}
          {advanced && (mod.manifest.mcp?.length || mod.manifest.assistantActions?.length || content) && (
            <div className="min-[1100px]:col-span-2"><Checkbox name="mcp" label={t("instances.mcp")} help={t("instances.mcpHelp")} defaultChecked={mcpOn} /></div>
          )}
          {hasPage(mod.manifest) && !advanced && (
            <p className="text-sm text-muted min-[1100px]:col-span-2">{t("instances.address")} : <code className="font-mono">/{instance.basePath}</code></p>
          )}
          {pageKey && (
            <p className="text-sm text-muted min-[1100px]:col-span-2" data-testid="page-setting-hint">{t(pageOn ? "instances.pageState.on" : "instances.pageState.off")} <HelpTip always help={t(pageOn ? "instances.pageOn" : "instances.pageOff", { setting: pageLabel })} name={t("instances.address")} /></p>
          )}
          {hasPage(mod.manifest) && advanced && (
            <div className="grid gap-4 sm:grid-cols-2 min-[1100px]:col-span-2">
              <TextField name="basePath" label={t("instances.basePath")} help={t("instances.basePathHelp")} defaultValue={instance.basePath ?? ""} />
            </div>
          )}
        </div>
      </section>

      {content && advanced && (
        <>
          <h2 className="text-lg font-semibold">{t("instances.presentation")}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Select name="display" label={t("instances.display")} defaultValue={instance.display}
              options={DISPLAYS.map((d) => ({ value: d, label: t(`display.${d}`) }))} />
            <Select name="clickAction" label={t("instances.clickAction")} defaultValue={instance.clickAction}
              options={[{ value: "detail", label: t("click.detail") }, { value: "external", label: t("click.external") }]} />
          </div>
          <fieldset className={`${ui.card} space-y-2`}>
            <legend className="px-2 text-sm font-medium">{t("instances.features")}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {FEATURES.map((f) => <Checkbox key={f} name={`feature_${f}`} label={t(`feature.${f}`)} defaultChecked={instance.features.includes(f)} />)}
            </div>
          </fieldset>
          <TextArea name="fieldSchema" label={t("instances.customFields")} help={t("instances.customFieldsHelp")} rows={4} mono
            defaultValue={instance.fieldSchema.map((f) => `${f.key} | ${f.label} | ${f.type === "ref" ? `ref:${f.topic}` : f.type}`).join("\n")} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Checkbox name="fallbackToDefault" label={t("instances.fallback")} help={t("instances.fallbackHelp")} defaultChecked={instance.fallbackToDefault} />
            <Checkbox name="allowGoLinks" label={t("instances.goLinks")} help={t("instances.goLinksHelp")} defaultChecked={instance.allowGoLinks} />
            <Checkbox name="exposed" label={t("instances.exposed")} help={t("instances.exposedHelp")} defaultChecked={instance.exposed} />
          </div>
        </>
      )}
    </ActionForm>
  );

  const tasksNode = advanced && taskRows.length > 0 && (
    <div className={`${ui.card} space-y-1 text-sm`}>
      <p className="font-medium">{t("tasks.title")}</p>
      <ul className="space-y-0.5">
        {taskRows.map((r) => (
          <li key={r.name}>
            <code className="font-mono">{r.name}</code> · {t("tasks.every", { n: r.every })} ·{" "}
            {r.state ? <span className={r.state.status === "ok" ? "" : "text-red-500"}>{t(r.state.status === "ok" ? "tasks.ok" : "tasks.failed")} · {r.state.lastRun.slice(0, 16).replace("T", " ")} UTC{r.state.error ? ` · ${r.state.error}` : ""}</span> : t("tasks.never")}
          </li>
        ))}
      </ul>
    </div>
  );

  // Danger zone: at the bottom of General, in a red-bordered box of its own (never in a content tab, never next to the data actions). One button opens a
  // confirmation window that names what is removed and what is lost; nothing is sent from the page itself.
  const removeName = scope === "module" ? moduleName : labeler.label(instance);
  const removeImpact = !manage ? { instances: 0, items: 0, files: 0 } : scope === "module" ? await moduleRemovalImpact(instance.moduleId) : await instanceRemovalImpact(instance.id);
  const dangerZone = (
    <section className="space-y-4 rounded-2xl border-2 border-danger/50 bg-danger/[0.04] p-5 sm:p-6" data-testid="danger-zone" aria-labelledby="danger-zone-title">
      <h2 id="danger-zone-title" className="text-lg font-semibold text-danger"><span aria-hidden>⚠ </span>{t("instances.dangerZone")}</h2>
      <KeptData t={t} locale={locale} name={moduleName} kept={await listRetired(instance.moduleId)} />
      <RemoveWindow labels={removeWindowLabels(t, { scope, name: removeName, impact: removeImpact })} name={removeName}
        keep={scope === "module" ? uninstallModuleAction.bind(null, mod.manifest.id, true) : deleteInstanceAction.bind(null, instance.id, true)}
        erase={scope === "module" ? uninstallModuleAction.bind(null, mod.manifest.id, false) : deleteInstanceAction.bind(null, instance.id, false)} />
    </section>
  );

  // Onglet « Historique » : ce qui s'est passé dans CE module (liens relatifs : ils restent dans la page ou la fenêtre où l'on est).
  const historyPanel = canHistory && (
    <Panel title={t("moduleTabs.history")} help={<>{t("journal.history.intro", { name: moduleName })} <HelpTip always help={t("journal.history.keep")} name={t("moduleTabs.history")} /></>} testid="module-history">
      <JournalView t={t} locale={locale} defaultLocale={config.defaultLocale} advanced={advanced} sp={{ ...Object.fromEntries(Object.entries(sp).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : []))), tab: HISTORY_TAB }} path="" prefix="h" moduleId={mod.manifest.id} testid="module-history-list" />
      {can(user, "core:security") && <p className="text-sm"><a href={AUDIT_HREF} className="underline hover:text-accent">{t("journal.history.global")} →</a></p>}
    </Panel>
  );

  /** Ce que montre l'onglet `tab` : les zones qui y aboutissent (un onglet par défaut retiré verse la sienne dans un autre), dans un ordre fixe. */
  const tabContent = (tab: string) => {
    if (tab === HISTORY_TAB) return historyPanel;
    const here = (area: string) => plan.target(area) === tab;
    const sourcesFirst = tab === "sources";
    return (
      <>
        {manage && tab === toFillTab && <MissingBox title={t("missing.title")} items={missingItems} />}
        {here("use") && overlayNode}
        {panelFor(tab)}
        {manage && sourcesFirst && here("sources") && sourcesForm}
        {manage && settingsForm(tab)}
        {manage && !sourcesFirst && here("sources") && sourcesForm}
        {manage && here("general") && <>{generalForm}{tasksNode}{dangerZone}</>}
      </>
    );
  };

  // Module à contenu : « Contenu » (la liste des entrées, une autre page) se place devant les onglets, dans la même rangée.
  const lead = content && manage ? { href: entriesHref(instance.key), label: t("tabs.content") } : undefined;
  const tabsLabels = { modified: t("moduleTabs.modified"), error: t("moduleTabs.error"), leave: t("moduleTabs.leaveConfirm"), list: t("moduleTabs.list", { name: labeler.label(instance) }) };

  return (
    // `--tabs-top` : hauteur de ce qui reste collé au-dessus de la rangée d'onglets (barre du menu sur téléphone, barre « Fermer » d'une fenêtre).
    <div className={`space-y-8 ${inModal ? "[--tabs-top:3.8rem]" : "[--tabs-top:4.5rem] md:[--tabs-top:0px]"}`} data-testid="instance-view">
      <div className="space-y-3">
        <InstanceTabs t={t} id={instance.id} keyName={instance.key} name={labeler.label(instance)} icon={mod.manifest.icon ?? "🧩"} active="settings" content={!!content} canConfigure={manage} titleOnly />
        {(advanced || labeler.label(instance) !== L(mod.manifest.name)) && (
          <p className="text-sm text-muted">
            {L(mod.manifest.name)}{advanced && <> · {t(`type.${effectiveType(mod.manifest)}`)} · v{mod.manifest.version} · {t("instances.technicalId")} <span className="font-mono">{instance.key}</span></>}
          </p>
        )}
        <p className="max-w-[70ch]">{L(mod.manifest.description)}</p>
        {/* (0.31.0) Per-module view: where this module's settings now live (places), each with a direct link. */}
        <WhereSettings t={t} locale={locale} sections={moduleSections(mod.manifest, currentVocabulary().aliases)} instanceKey={instance.key} />
        {manage && dataStatus && (
          <div role="alert" className="space-y-2 rounded-lg border border-red-500/50 bg-red-500/10 p-3 text-sm">
            <p>{dataStatus.error === "floor" ? t("migration.floor", { from: dataStatus.from ?? "?", floor: dataStatus.floor ?? "?" }) : dataStatus.error === "timeout" ? t("migration.timeout") : t(dataStatus.status === "newer" ? "migration.newer" : "migration.failed")}</p>
            {dataStatus.error && dataStatus.error !== "floor" && dataStatus.error !== "timeout" && <p className="font-mono text-xs">{dataStatus.error}</p>}
            <form action={retryMigrationAction.bind(null, instance.id)}><PendingButton pendingLabel={t("progress.retrying")}>{t("migration.retry")}</PendingButton></form>
          </div>
        )}
        <SuggestNotices instanceId={instance.id} query={sp} t={t} isOwner={can(user, "core:modules.install")} />
      </div>

      {visible.length > 1 || lead ? (
        <PageTabs tabs={visible.map((tab) => ({ id: tab.id, label: tabLabel(tab), group: tab.group }))} initial={firstTab} labels={tabsLabels} history={inModal ? "replace" : "push"} surface={inModal ? "modal" : "page"} lead={lead}
          split={split || (!!lead && visible.length > 0)} groupLabel={t("moduleTabs.group")}>
          {visible.map((tab) => <TabPanel key={tab.id} id={tab.id}>{tabContent(tab.id)}</TabPanel>)}
          {/* Place pour la barre « Enregistrer » flottante sous le dernier champ. */}
          <div aria-hidden="true" className="h-12" />
        </PageTabs>
      ) : (
        <div className="space-y-8">
          {visible[0] && tabContent(visible[0].id)}
          <div aria-hidden="true" className="h-12" />
        </div>
      )}
    </div>
  );
}
