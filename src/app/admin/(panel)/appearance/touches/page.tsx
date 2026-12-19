import { adminCtx } from "@/core/admin";
import { floatingLabels } from "@/components/admin/floating";
import { ActionForm } from "@/components/admin/ActionForm";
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
import { CUSTOM_PALETTE, THEME_PRESETS } from "@/core/palettes";
import { loadAppearanceView } from "@/core/skins/appearanceView";
import { AppearanceLabelsProvider } from "../AppearanceLabels";
import { ColorSection } from "../ColorSection";
import { FontPickers } from "../FontPickers";
import { FontUpload } from "../FontUpload";
import { fontModel } from "../fontModel";
import { appearanceLabels } from "../labels";
import { resetSkinAction, saveAppearance } from "../actions";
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
  const formKey = JSON.stringify([view.activeId, view.retouches, view.palette, view.raw]);

  const layersSummary = [glowOptions.find((o) => o.value === glowLevel)?.label, bgOptions.find((o) => o.value === bgPreset)?.label].filter(Boolean).join(" · ");
  const layers = (
  <ol className="space-y-5">
    <LayerRow n={1} title={t("settings.layer.color")}>
      <span className="inline-flex items-center gap-2 text-sm"><span aria-hidden="true" className="h-5 w-5 rounded-md border border-line" style={{ background: single.background }} />{single.background}</span>
    </LayerRow>
    <LayerRow n={2} title={t("settings.layer.glow")} note={t("settings.layer.glowNote")}>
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
    <LayerRow n={3} title={t("settings.layer.image")}>
      <ImageField name="bgImage" label={t("settings.bgImage")} defaultValue={config.bg.image} uploadLabel={t("action.upload")} />
    </LayerRow>
    <LayerRow n={4} title={t("settings.layer.pattern")} note={t("settings.layer.patternNote")}>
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

  return (
    <AppearanceLabelsProvider labels={labels}>
      <div className="space-y-8">
        <AppearanceHeader t={t} current="touches" />

        {view.notices.length > 0 && (
          <div role="status" data-testid="adjusted-notice" className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-4 text-sm">
            <p className="font-medium">{t("appearance.adjusted")}</p>
            <ul className="list-disc pl-5">{view.notices.map((n, i) => <li key={i}>{n[locale]}</li>)}</ul>
            {view.retouched && <p>{t("appearance.adjusted.hint")}</p>}
          </div>
        )}
        <UndoBanner view={view} t={t} locale={locale} />

        <section aria-labelledby="touch-title" className="space-y-4" data-testid="retouches">
          <div>
            <h2 id="touch-title" className="text-lg font-semibold">{t("appearance.touch.title")}</h2>
            <p className={ui.help}>{legacy ? t("appearance.touch.helpBasic") : t("appearance.touch.help", { name: view.active.name[locale] })}</p>
          </div>
          <div className={`${ui.card} space-y-4`} data-testid="fonts-card" id="polices">
            <h3 className="font-semibold">{t("appearance.font.title")}</h3>
            <FontPickers groups={fontUi.groups} options={fontUi.options} headingValue={fontHeadingValue} bodyValue={fontBodyValue} skin={view.fonts.skin} faces={previewFaces(view.fonts.uploads)}
              uploadSlot={<FontUpload t={t} count={view.fonts.uploads.length} />} uploadCount={view.fonts.uploads.length} maxFiles={UPLOAD_LIMITS.maxFiles} formId="retouches-form" />
          </div>
          <ActionForm id="retouches-form" key={formKey} action={saveAppearance} floating={floatingLabels(t)} submitLabel={t("action.save")} className="space-y-6">
            {advanced && <input type="hidden" name="__adv" value="1" />}
            <div className={`${ui.card} space-y-4`}>
              <h3 className="font-semibold">{t("settings.header")}</h3>
              <HeaderLayoutPicker name="headerLayout" value={headerLayout}
                labels={{ classic: { title: t("settings.header.classic"), help: t("settings.header.classicHelp") }, twoRows: { title: t("settings.header.twoRows"), help: t("settings.header.twoRowsHelp") },
                  centered: { title: t("settings.header.centered"), help: t("settings.header.centeredHelp") }, minimal: { title: t("settings.header.minimal"), help: t("settings.header.minimalHelp") } }} />
              <p className={ui.help}>{t("appearance.header.links", { page: t("nav.homeMenu") })}</p>
            </div>
            <div className={`${ui.card} space-y-4`}>
              <h3 className="font-semibold">{t("settings.colors")}</h3>
              <ColorSection locale={locale} modes={view.modes} palette={view.palette} legacy={legacy} advanced={advanced} single={single}
                both={{ light: view.both.light, dark: view.both.dark }} skinColors={{ light: baseValues("light"), dark: baseValues("dark") }}
                skinBackgrounds={{ light: view.skinColors.light?.background, dark: view.skinColors.dark?.background }} names={names} labels={pickerLabels} />
            </div>
            {advanced ? (
              <div className={`${ui.card} space-y-5`} data-testid="bg-layers">
                <h3 className="flex items-center gap-1.5 font-semibold">{t("settings.layers")}<HelpTip help={t("settings.layersHelp")} name={t("settings.layers")} always /></h3>
                {layers}
              </div>
            ) : (
              <MoreOptions title={t("settings.layers")} summary={layersSummary} defaultOpen={view.retouched || glowLevel !== "skin" || bgPreset !== "skin" || Boolean(config.bg.image)}>
                <div className="space-y-5" data-testid="bg-layers">{layers}</div>
              </MoreOptions>
            )}
          </ActionForm>

          {!legacy && (
            <div className={`${ui.card} space-y-3`} data-testid="reset-card">
              <h3 className="font-semibold">{t("appearance.reset.title")}</h3>
              <p className={ui.help}>{view.retouched ? t("appearance.reset.help", { name: view.active.name[locale] }) : t("appearance.reset.none", { name: view.active.name[locale] })}</p>
              {view.retouched && <ActionForm action={resetSkinAction} submitLabel={t("appearance.reset.button")} secondary pendingLabel={t("appearance.reset.doing")} confirm={t("appearance.reset.confirm", { name: view.active.name[locale] })} className="space-y-1"><input type="hidden" name="what" value="reset" /></ActionForm>}
            </div>
          )}
        </section>

      </div>
    </AppearanceLabelsProvider>
  );
}
