/**
 * (core 0.59.0) What "Add a module" shows of the modules in beta. Pure, so the rule is tested without a server:
 *   - no beta in the list: the entries are the list as it is and no switch is drawn (the screen is the one of the cores before 0.59.0);
 *   - betas, switch off: they are left out, and the switch says how many there are;
 *   - betas, switch on (`?beta=1`): they are shown with the rest.
 */
export function betaListing<T extends { channel: "stable" | "beta" }>(listed: T[], rawBeta: string | undefined): { entries: T[]; betaCount: number; showBeta: boolean; switchShown: boolean } {
  const betaCount = listed.filter((e) => e.channel === "beta").length;
  const showBeta = betaCount > 0 && rawBeta === "1";
  return { entries: showBeta || betaCount === 0 ? listed : listed.filter((e) => e.channel !== "beta"), betaCount, showBeta, switchShown: betaCount > 0 };
}
