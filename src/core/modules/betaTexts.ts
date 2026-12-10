/**
 * (core 0.59.0) Every text shown about a module in beta, in ONE place: the keys of src/locales/{en,fr}.json (same keys, exact parity). Pages and components read the keys
 * from here, so a wording can be replaced in the language files without changing any code.
 */
export const BETA_TEXT = {
  /** The pill on a card, on the module page and on an update line (shape and word, never the colour alone). */
  pill: "catalogue.beta.pill",
  /** The switch of the catalogue, with the number of modules in beta. */
  show: "catalogue.beta.show",
  // TO CONFIRM: the label of the box is a provisional, factual wording ("I want to install this beta module"), with no legal meaning. The final text is decided by a
  // person and replaced in the language files only. No promise, no disclaimer and no legal statement is made by the code.
  confirm: "catalogue.beta.confirm",
  /** The one main button of the install bar. */
  install: "catalogue.beta.install",
  /** The box was not ticked. */
  required: "catalogue.beta.required",
  /** An installed module that left the beta: said on its update line, never a silent change. */
  graduated: "catalogue.beta.graduated",
  graduatedTip: "catalogue.beta.graduatedTip",
} as const;
