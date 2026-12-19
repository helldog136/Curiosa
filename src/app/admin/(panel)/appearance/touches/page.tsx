import { adminCtx } from "@/core/admin";
import { floatingLabels } from "@/components/admin/floating";
import { ActionForm } from "@/components/admin/ActionForm";
import { StatusPill } from "@/components/admin/StatusPill";
import { Select, TextArea, TextField, Checkbox } from "@/components/admin/Field";
import { Segmented, fitsSegmented } from "@/components/admin/Segmented";
import { MoreOptions } from "@/components/admin/MoreOptions";
import { HeaderLayoutPicker } from "@/components/admin/HeaderLayoutPicker";
import { ImageField } from "@/components/admin/ImageField";
import { ShowWhen } from "@/components/admin/ShowWhen";
import { previewFaces } from "@/core/fonts/css";
import { choiceValue, parseChoice, UPLOAD_LIMITS } from "@/core/fonts/types";
import { HelpTip } from "@/components/admin/HelpTip";
import { ui } from "@/components/admin/ui";
import { NAVIGATION_HEADER_HREF } from "@/core/adminLinks";
import { CUSTOM_PALETTE, THEME_PRESETS, matchPalette } from "@/core/palettes";
import { loadAppearanceView } from "@/core/skins/appearanceView";
import { AppearanceLabelsProvider } from "../AppearanceLabels";
import { ColorSection } from "../ColorSection";
import { FontField, FontPreview, FontsProvider, FontsUploadBox } from "../FontPickers";
import { FontUpload } from "../FontUpload";
import { fontModel } from "../fontModel";
import { appearanceLabels } from "../labels";
import { resetSkinAction, saveAppearance } from "../actions";
import { AccentQuick, ColorsBridgeProvider, QuickCard, SavedPulseProvider, TouchesForm } from "../touchesParts";
import { FONTS_MORE_ID, TOUCHES_FORM_ID } from "../touchesIds";
import { AppearanceHeader } from "../AppearanceHeader";
import { UndoBanner } from "../Banners";
import type { Metadata } from "next";
import { adminTitle } from "@/core/adminTitle";

/** Exemple affiché tant qu'aucune description personnalisée n'est enregistrée : le format est décrit dans docs/BACKGROUND.md. */
const BG_EXAMPLE = JSON.stringify([
  { type: "radial", x: 50, y: 0, w: 80, h: 50, stops: [{ color: "accent", a: 22 }, { color: "accent", at: 100, a: 0 }] },
  { type: "grid", color: "fg", gap: 48, opacity: 6, side: "top", span: 80 },
], null, 2);

/** Une couche de l'arrière-plan : numéro (du bas vers le haut), titre, ce qu'elle fait, puis ses réglages. */
function LayerRow({ n, title, note, children }: { n: number; title: string; note?: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden="true" className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line text-xs font-semibold text-muted">{n}</span>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex items-center gap-1.5">
          <p className="font-medium">{title}</p>
          {note && <HelpTip help={note} name={title} always />}
        </div>
        {children}
      </div>
    </li>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  return adminTitle(({ t }) => `${t("nav.appearance")}, ${t("appearance.tab.touches")}`);
}

export default async function AppearanceTouchesPage() {
  const { t, config, advanced, locale: rawLocale } = await adminCtx("admin");
  const locale: "fr" | "en" = rawLocale === "fr" ? "fr" : "en";
  const view = await loadAppearanceView();
  const legacy = view.activeId === "basic";
  const labels = appearanceLabels(t);

  const headerLayout = (view.raw.headerLayout ?? (legacy ? config.header.layout : view.skinDefaults.headerLayout)) as typeof config.header.layout;
  const glowLevel = legacy ? config.glow.level : (view.raw.glow ?? "skin");
  const bgPreset = legacy ? config.bg.preset : (view.raw.bgPreset ?? "skin");
  // Polices (docs/POLICES.md) : l'ancien réglage `theme.font` est repris comme choix du texte tant qu'aucun nouveau choix n'existe ; un choix qui vise une police disparue s'affiche « celle du skin ».
  const fontUi = fontModel(t, view.fonts.uploads);
  const known = new Set(fontUi.options.map((o) => o.value));
  const asKnown = (v: string | undefined) => { const c = choiceValue(parseChoice(v)); return known.has(c) ? c : ""; };
  const fontBodyValue = asKnown(view.raw.fontBody ?? view.raw.font);
  const fontHeadingValue = asKnown(view.raw.fontHeading);
  const glowOptions = [
    ...(legacy ? [] : [{ value: "skin", label: t("appearance.fromSkin") }]),
    { value: "none", label: t("settings.glow.none") }, { value: "soft", label: t("settings.glow.soft") }, { value: "strong", label: t("settings.glow.strong") },
    ...(advanced ? [{ value: "custom", label: t("settings.glow.custom") }] : []),
  ];
  const bgOptions = [
    ...(legacy ? [] : [{ value: "skin", label: t("appearance.fromSkin") }]),
    { value: "none", label: t("settings.bg.none") }, { value: "dusk", label: t("settings.bg.dusk") }, { value: "grid", label: t("settings.bg.grid") },
    ...(advanced ? [{ value: "svg", label: t("settings.bg.svg") }, { value: "custom", label: t("settings.bg.custom") }] : []),
  ];
  const baseValues = (m: "light" | "dark" | undefined) => view.skinColors[m ?? "dark"];
  const pickerLabels = {
    background: t("settings.background"), accent: t("settings.accent"), accent2: t("settings.accent2"), surface: t("settings.surface"), text: t("settings.text"),
    addSecond: t("settings.accent2.add"), removeSecond: t("settings.accent2.remove"), optionalHint: t("settings.colorOptionalHint"), invalid: t("settings.colorInvalid"),
    resetField: t("appearance.resetField"),
    advice: { tryOne: t("appearance.advice.try"), keep: t("appearance.advice.keep"), use: t("appearance.advice.use"), proposal: t("appearance.advice.proposal", { color: "{color}" }), kept: t("appearance.advice.kept"), review: t("appearance.advice.review") },
  };
  const names = Object.fromEntries([...THEME_PRESETS.map((p) => p.id), CUSTOM_PALETTE].map((id) => [id, t(`theme.${id}`)]));
  // Les champs « un seul mode » montrent la sauvegarde du site (comme avant les skins) sur basic, les valeurs effectives sinon.
  const single = legacy ? { background: config.background, accent: config.accent, accent2: config.accent2, surface: config.surface, text: config.textColor } : view.single;

  // What is set in the background group, in one line: only what is on (a glow, a pattern, an image); nothing on = "None", nothing touched = the skin's own.
  const layersOn = [
    glowLevel !== "none" && glowLevel !== "skin" ? glowOptions.find((o) => o.value === glowLevel)?.label : undefined,
    bgPreset !== "none" && bgPreset !== "skin" ? bgOptions.find((o) => o.value === bgPreset)?.label : undefined,
    config.bg.image ? t("settings.layer.image") : undefined,
  ].filter(Boolean);
  const layersSummary = layersOn.length ? layersOn.join(" · ") : glowLevel === "skin" && bgPreset === "skin" ? t("appearance.fromSkin") : t("settings.glow.none");
  const layers = (
  <ol className="space-y-5">
    <LayerRow n={1} title={t("settings.layer.glow")} note={t("settings.layer.glowNote")}>
      {fitsSegmented(glowOptions.length)
        ? <Segmented name="glow" label={t("settings.glow")} defaultValue={glowLevel} options={glowOptions} />
        : <Select name="glow" label={t("settings.glow")} defaultValue={glowLevel} options={glowOptions} />}
      {advanced && (
        <ShowWhen field="glow" equals="custom" initial={glowLevel}>
          <fieldset className="space-y-3 rounded-2xl border border-line p-4">
            <legend className="px-2 text-sm font-medium">{t("settings.glow.tuning")}</legend>
            <p className={ui.help}>{t("settings.glow.tuningHelp")}</p>
            <div className="space-y-2">
              <Checkbox name="glow_followAccent" label={t("settings.glow.followAccent")} defaultChecked={!config.glow.custom.color} />
              <TextField name="glow_color" type="color" label={t("settings.glow.color")} help={t("settings.glow.colorHelp")} defaultValue={config.glow.custom.color || single.accent} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField name="glow_count" type="number" label={t("settings.glow.count")} help={t("settings.glow.countHelp")} defaultValue={String(config.glow.custom.count)} />
              <TextField name="glow_size" type="number" label={t("settings.glow.size")} help={t("settings.glow.sizeHelp")} defaultValue={String(config.glow.custom.size)} />
              <TextField name="glow_variance" type="number" label={t("settings.glow.variance")} help={t("settings.glow.varianceHelp")} defaultValue={String(config.glow.custom.variance)} />
              <TextField name="glow_hue" type="number" label={t("settings.glow.hue")} help={t("settings.glow.hueHelp")} defaultValue={String(config.glow.custom.hue)} />
              <TextField name="glow_intensity" type="number" label={t("settings.glow.intensity")} help={t("settings.glow.intensityHelp")} defaultValue={String(config.glow.custom.intensity)} />
              <TextField name="glow_seed" type="number" label={t("settings.glow.seed")} help={t("settings.glow.seedHelp")} defaultValue={String(config.glow.custom.seed)} />
            </div>
          </fieldset>
        </ShowWhen>
      )}
    </LayerRow>
    <LayerRow n={2} title={t("settings.layer.image")}>
      <div data-setting="bgImage"><ImageField name="bgImage" label={t("settings.bgImage")} defaultValue={config.bg.image} uploadLabel={t("action.upload")} /></div>
    </LayerRow>
    <LayerRow n={3} title={t("settings.layer.pattern")} note={t("settings.layer.patternNote")}>
      {fitsSegmented(bgOptions.length)
        ? <Segmented name="bgPreset" label={t("settings.bg")} defaultValue={bgPreset} options={bgOptions} />
        : <Select name="bgPreset" label={t("settings.bg")} defaultValue={bgPreset} options={bgOptions} />}
      {advanced && (
        <ShowWhen field="bgPreset" equals="svg" initial={bgPreset}>
          <div className="space-y-3">
            <TextArea name="bgSvg" label={t("settings.bgSvg")} help={t("settings.bgSvgHelp")} rows={12} mono defaultValue={config.bg.svg.markup} />
            <Select name="bgSvgFit" label={t("settings.bgSvgFit")} defaultValue={config.bg.svg.fit}
              options={[{ value: "cover", label: t("settings.bgSvgFit.cover") }, { value: "contain", label: t("settings.bgSvgFit.contain") }, { value: "tile", label: t("settings.bgSvgFit.tile") }]} />
            <Select name="bgSvgAlign" label={t("settings.bgSvgAlign")} help={t("settings.bgSvgAlignHelp")} defaultValue={config.bg.svg.align}
              options={[{ value: "center", label: t("settings.bgSvgAlign.center") }, { value: "left", label: t("settings.bgSvgAlign.left") }, { value: "right", label: t("settings.bgSvgAlign.right") }]} />
            <ShowWhen field="bgSvgFit" equals="tile" initial={config.bg.svg.fit}>
              <TextField name="bgSvgTile" type="number" label={t("settings.bgSvgTile")} help={t("settings.bgSvgTileHelp")} defaultValue={String(config.bg.svg.tile)} />
            </ShowWhen>
          </div>
        </ShowWhen>
      )}
      {advanced && (
        <ShowWhen field="bgPreset" equals="custom" initial={bgPreset}>
          <TextArea name="bgCustom" label={t("settings.bgCustom")} help={t("settings.bgCustomHelp")} rows={10} mono defaultValue={config.bg.custom || BG_EXAMPLE} />
        </ShowWhen>
      )}
    </LayerRow>
  </ol>
  );

  const two = view.modes.length === 2;
  const palette0: "single" | "both" = two ? view.palette : "single";
  const firstMode = view.modes[0] ?? "dark";
  const skinAccent = legacy ? undefined : view.skinColors[firstMode]?.accent;
  const accentMode = legacy ? undefined : two ? null : firstMode;
  const sameSet = (a: Record<string, string> | undefined, b: Record<string, string> | undefined) => !!a && !!b && Object.keys(a).every((k) => (a[k] ?? "").toLowerCase() === (b[k] ?? "").toLowerCase());
  const colorsFromSkin = !legacy && (palette0 === "both" ? view.modes.every((m) => sameSet(view.both[m], view.skinColors[m])) : sameSet(single, view.skinColors[firstMode]));
  const colorsSummary = colorsFromSkin ? t("appearance.fromSkin") : palette0 === "both" ? t("appearance.palette.both") : names[matchPalette(single.background, single.accent, single.accent2, single.surface, single.text)];
  const headingName = fontUi.options.find((o) => o.value === fontHeadingValue)?.label ?? t("appearance.font.skin");
  const fontsSummary = [t("appearance.touch.fonts.summary", { font: headingName }), view.fonts.uploads.length ? t("appearance.touch.fonts.mine", { n: view.fonts.uploads.length }) : ""].filter(Boolean).join(" · ");
  const headerSummary = t(`settings.header.${headerLayout}`);
  // The form is rebuilt when the skin or its undo point changes (back to the skin, undo), not when the adjustments are saved: the "Saved" answer stays next to the button.
  const formKey = JSON.stringify([view.activeId, view.snapshot?.at ?? ""]);
  const skinName = view.active.name[locale];

  return (
    <AppearanceLabelsProvider labels={labels}>
      <div className="space-y-6">
        <AppearanceHeader t={t} current="touches" />

        {view.notices.length > 0 && (
          <div role="status" data-testid="adjusted-notice" className="flex flex-wrap items-center gap-2">
            <StatusPill tone="warn">{t("appearance.adjusted")}</StatusPill>
            <HelpTip help={[...view.notices.map((n) => n[locale]), view.retouched ? t("appearance.adjusted.hint") : ""].filter(Boolean).join(" ")} name={t("appearance.adjusted")} always />
          </div>
        )}
        <UndoBanner view={view} t={t} locale={locale} />

        <div key={formKey} className="space-y-4" data-testid="retouches">
          <ColorsBridgeProvider palette={palette0} single={single}>
            <FontsProvider groups={fontUi.groups} options={fontUi.options} headingValue={fontHeadingValue} bodyValue={fontBodyValue} skin={view.fonts.skin} faces={previewFaces(view.fonts.uploads)} formId={TOUCHES_FORM_ID}>
              <SavedPulseProvider>
                <QuickCard>
                  <h2 id="touch-quick" className="sr-only">{t("appearance.touch.quick")}</h2>
                  <div id="polices" data-testid="fonts-card"><FontField role="body" /></div>
                  <AccentQuick label={t("settings.accent")} skinAccent={skinAccent} mode={accentMode} locale={locale} />
                  <FontPreview />
                </QuickCard>

                <MoreOptions id={FONTS_MORE_ID} title={t("appearance.font.title")} summary={fontsSummary}>
                  <FontField role="heading" />
                  <FontsUploadBox uploadSlot={<FontUpload t={t} count={view.fonts.uploads.length} />} uploadCount={view.fonts.uploads.length} maxFiles={UPLOAD_LIMITS.maxFiles} />
                </MoreOptions>

                <TouchesForm action={saveAppearance} floating={floatingLabels(t)} submitLabel={t("appearance.touch.save")} pendingLabel={t("appearance.touch.saving")}>
                  {advanced && <input type="hidden" name="__adv" value="1" />}
                  <MoreOptions id="couleurs" title={t("appearance.touch.colors")} summary={colorsSummary}>
                    <ColorSection locale={locale} modes={view.modes} palette={view.palette} legacy={legacy} advanced={advanced} single={single}
                      both={{ light: view.both.light, dark: view.both.dark }} skinColors={{ light: baseValues("light"), dark: baseValues("dark") }}
                      skinBackgrounds={{ light: view.skinColors.light?.background, dark: view.skinColors.dark?.background }} names={names} labels={pickerLabels} />
                  </MoreOptions>
                  <MoreOptions title={t("settings.header")} summary={headerSummary}>
                    <HeaderLayoutPicker name="headerLayout" value={headerLayout}
                      labels={{ classic: { title: t("settings.header.classic"), help: t("settings.header.classicHelp") }, twoRows: { title: t("settings.header.twoRows"), help: t("settings.header.twoRowsHelp") },
                        centered: { title: t("settings.header.centered"), help: t("settings.header.centeredHelp") }, minimal: { title: t("settings.header.minimal"), help: t("settings.header.minimalHelp") } }} />
                    <a href={NAVIGATION_HEADER_HREF} className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline underline-offset-2" data-testid="header-links">{t("appearance.header.links", { page: t("nav.homeMenu") })} →</a>
                  </MoreOptions>
                  <MoreOptions id="arriere-plan" title={t("settings.layers")} summary={layersSummary}>
                    <div className="space-y-5" data-testid="bg-layers">{layers}</div>
                  </MoreOptions>
                </TouchesForm>
              </SavedPulseProvider>
            </FontsProvider>
          </ColorsBridgeProvider>

          {!legacy && view.retouched && (
            <section className="space-y-3 rounded-2xl border border-red-500/40 bg-surface p-5" data-testid="reset-card" aria-labelledby="reset-title">
              <h2 id="reset-title" className="font-semibold">{t("appearance.reset.title")}</h2>
              <p className={ui.help}>{t("appearance.reset.help", { name: skinName })}</p>
              <ActionForm action={resetSkinAction} submitLabel={t("appearance.reset.button")} danger pendingLabel={t("appearance.reset.doing")} confirm={t("appearance.reset.confirm", { name: skinName })} className="space-y-1"><input type="hidden" name="what" value="reset" /></ActionForm>
            </section>
          )}
        </div>
      </div>
    </AppearanceLabelsProvider>
  );
}
