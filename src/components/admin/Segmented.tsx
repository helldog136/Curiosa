import { HelpBelow, HelpTip } from "./HelpTip";
import { FieldErrorText } from "./FieldErrors";
import { isLongHelp } from "./helpRule";
import { ui } from "./ui";

/** Au plus 4 choix en boutons côte à côte (règle R19) : au-delà, la liste ou la recherche conviennent mieux. */
export const SEGMENTED_MIN = 2;
export const SEGMENTED_MAX = 4;
/** The `form` of a radio that belongs to no form: no form has this id, so the radio is sent by none (a view switch, not a value). */
const UNSENT_FORM = "curiosa-not-sent";
export const fitsSegmented = (count: number): boolean => count >= SEGMENTED_MIN && count <= SEGMENTED_MAX;

/**
 * BOUTONS SEGMENTÉS : 2 à 4 choix visibles d'un coup, un seul à la fois. De vrais boutons radio du navigateur (clavier : flèches, Tab ; lecteur d'écran :
 * « 2 sur 3 ») posés sous un habillage de bouton : aucun JavaScript, le choix part avec le formulaire sous `name`. Les libellés ne sont JAMAIS tronqués ni coupés au milieu d'un mot : chaque bouton prend au moins la largeur de son plus long mot, et c'est
 * le bouton entier qui passe à la ligne quand la place manque. Chaque bouton fait au moins 44 px.
 */
export function Segmented({ label, name, options, defaultValue, help, example, error, required, labelHidden, helpTip, equal, value, onChange, unsent, showCheck }: {
  label: string; name: string; defaultValue?: string; help?: string; example?: string; error?: string; required?: boolean;
  /**
   * A choice that is NOT a form value (a view switch: which language is shown). `value` + `onChange` make it controlled (client components only); `unsent` keeps the
   * radios out of every form (they stay one keyboard group, arrows included) so the surrounding form sends exactly what it sent before. `showCheck` draws a ✓ in front
   * of the chosen one (the shape says it, not only the colour).
   */
  value?: string; onChange?: (value: string) => void; unsent?: boolean; showCheck?: boolean;
  /** The help goes in the "?" bubble of the title even when it is short (nothing written under the control). */
  helpTip?: boolean;
  /** Equal columns, one row, never wrapping (the choices are short words): a `title` of each choice says what it does. */
  equal?: boolean;
  /**
   * `tip` (optional): what this one choice means, in the "?" bubble right after its button (R32), never inside the button (a button in a label would pick the choice).
   * `disabled` (T-095 part 6): a choice that cannot do what it says is shown but not offered (R24: never an impossible choice); its `tip` says why.
   */
  options: { value: string; label: string; tip?: string; title?: string; disabled?: boolean; /** A word and a shape after the label (« ⚠ to fix »): an exception of this choice, never a state every choice has. */ mark?: { text: string; tone: "warn" | "danger" } }[];
  /** The name stays for screen readers only: the row around the choice already shows it (a list where each row has its own choice). */
  labelHidden?: boolean;
}) {
  // `defaultValue: ""`: no choice is selected at first (a starting point that the current values match none of); otherwise the first one is.
  const current = options.some((o) => o.value === defaultValue) ? defaultValue : defaultValue === "" ? undefined : options[0]?.value;
  const controlled = value !== undefined;
  const tip = helpTip || isLongHelp(help) ? help : undefined;
  const note = [!tip ? help : undefined, example].filter(Boolean).join(" ");
  return (
    <fieldset id={`${name}__group`} tabIndex={-1} data-segmented="" aria-describedby={[note ? `${name}__note` : "", error ? `err-${name}` : ""].filter(Boolean).join(" ") || undefined} className="min-w-0">
      <legend className={labelHidden ? "sr-only" : `${ui.label} max-w-full`}>{label}<HelpTip help={tip} name={label} always={helpTip} /></legend>
      <div className={equal ? "grid gap-1.5 rounded-2xl border border-line-strong bg-bg p-1" : "flex flex-wrap gap-1.5 rounded-2xl border border-line-strong bg-bg p-1"} style={equal ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined} role="presentation">
        {options.map((o) => {
          const choice = (
            <label key={o.value} title={o.title} className={`relative flex min-h-11 max-w-full ${equal ? "min-w-0" : "min-w-fit flex-auto"} cursor-pointer items-center justify-center rounded-xl px-4 py-2 text-center text-sm font-medium hover:bg-surface has-[:checked]:bg-accent has-[:checked]:text-accent-fg has-[:checked]:shadow-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent has-[:disabled]:cursor-not-allowed has-[:disabled]:text-muted has-[:disabled]:line-through has-[:disabled]:decoration-1 has-[:disabled]:hover:bg-transparent`}>
              <input type="radio" name={name} value={o.value} form={unsent ? UNSENT_FORM : undefined} {...(controlled ? { checked: o.value === value, onChange: () => onChange?.(o.value) } : { defaultChecked: o.value === current })} required={required} disabled={o.disabled || undefined} aria-describedby={o.title ? `${name}__${o.value}__d` : undefined} className="peer sr-only" />
              {showCheck && <span aria-hidden="true" className="mr-1.5 hidden peer-checked:inline">✓</span>}
              <span className="[overflow-wrap:break-word] [hyphens:none]">{o.label}</span>
              {o.mark && <span className={`${o.mark.tone === "danger" ? ui.chipDanger : ui.chipWarn} ml-2 shrink-0`} data-segmented-mark=""><span aria-hidden="true">{o.mark.tone === "danger" ? "⚠" : "○"}</span>{o.mark.text}</span>}
              {o.title && <span id={`${name}__${o.value}__d`} className="sr-only">{o.title}</span>}
            </label>
          );
          return o.tip ? <span key={o.value} className="flex min-w-fit max-w-full flex-auto items-center gap-0.5" data-segmented-tip="">{choice}<HelpTip help={o.tip} name={o.label} always /></span> : choice;
        })}
      </div>
      {note && <p id={`${name}__note`} className={ui.help}>{note}</p>}
      {!helpTip && <HelpBelow help={tip} className={ui.help} />}
      <FieldErrorText id={`err-${name}`} message={error ?? null} />
    </fieldset>
  );
}
