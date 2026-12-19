import { runScheduledCheck } from "./service";

const EVERY = 6 * 60 * 60_000;
const FIRST = 5 * 60_000;
const g = globalThis as unknown as { curiosaUpdateScheduler?: boolean };

/** What one tick does, in this order. Each step is isolated: a failure is logged and never stops the next one. */
export type TickSteps = { core: () => Promise<unknown>; skins: () => Promise<unknown>; sweep: () => Promise<unknown> };

const defaultSteps = (): TickSteps => ({
  core: () => runScheduledCheck(),
  // Skin updates are only DETECTED here (saved report, read by the menu and the dashboard); nothing is installed.
  skins: async () => (await import("../skins/updateStatus")).runSkinsCheck(),
  // A checked skin file nobody added within 30 minutes is removed (it used to happen when the Appearance page was opened).
  sweep: async () => (await import("../skins/uploadService")).sweepStagedFiles(),
});

/** One pass of the periodic work. Exported for tests. */
export async function runTick(steps: TickSteps = defaultSteps()): Promise<void> {
  for (const [name, step] of Object.entries(steps) as [string, () => Promise<unknown>][]) {
    try { await step(); } catch (error) { console.error(`[updates] scheduled ${name} check failed:`, (error as Error)?.message); }
  }
}

/**
 * Vérification périodique des mises à jour (toutes les 6 h, la première 5 minutes après le démarrage).
 * Elle ne fait QUE vérifier tant que l'administrateur n'a pas activé la mise à jour automatique ; les skins ne sont jamais installés d'office.
 * Un seul minuteur par processus, qui ne retient jamais l'arrêt du serveur.
 */
export function startUpdateScheduler(): void {
  if (g.curiosaUpdateScheduler) return;
  g.curiosaUpdateScheduler = true;
  const tick = () => runTick();
  setTimeout(() => { void tick(); setInterval(() => void tick(), EVERY).unref(); }, FIRST).unref();
}
