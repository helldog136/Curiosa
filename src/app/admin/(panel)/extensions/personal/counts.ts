/** Small pure helpers of the page "Private repositories", shared by the server part (the table) and the client part (the form): neither imports the other's code. */
export type PersonalLabels = Record<string, string>;
export const fill = (text: string | undefined, vars: Record<string, string | number>) => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text ?? "");

/** "3 skins, 2 modules": only what is there, singular for one (the page gives both forms of each word). */
export const countsText = (labels: PersonalLabels, skins: number, modules: number): string =>
  [skins > 0 ? fill(labels[skins === 1 ? "personal.count.skins.one" : "personal.count.skins"], { n: skins }) : "", modules > 0 ? fill(labels[modules === 1 ? "personal.count.modules.one" : "personal.count.modules"], { n: modules }) : ""].filter(Boolean).join(", ");
