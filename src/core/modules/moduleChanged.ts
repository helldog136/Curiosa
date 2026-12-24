// "Module changed": the installer announces every installation, update, removal and reinstallation (`forgetModule` in registry.ts, `installModule` in installer.ts);
// whoever keeps something derived from the installed modules subscribes here instead of asking each caller to clean up by hand (today: the cache of the
// "outdated modules" report in updateStatus.ts).
//
// NO import on purpose: the registry, the installer and the report cache all import this file, so it must not import any of them (that would be a cycle).
// The subscribers are kept on `globalThis`: the server bundles can hold more than one copy of this file, and an announcement from one must reach a subscriber of another.

type Listener = (moduleId: string) => void;

const LISTENERS = Symbol.for("curiosa.moduleChanged.listeners");
const store = globalThis as unknown as Record<symbol, Set<Listener> | undefined>;
const listeners = (): Set<Listener> => (store[LISTENERS] ??= new Set());

/** Calls `listener(moduleId)` each time a module is installed, updated, removed or reinstalled. Returns the function that unsubscribes. */
export function onModuleChanged(listener: Listener): () => void {
  listeners().add(listener);
  return () => { listeners().delete(listener); };
}

/** Announces that this module changed. A subscriber that throws never stops the others, nor the installation that announces. */
export function emitModuleChanged(moduleId: string): void {
  for (const listener of [...listeners()]) {
    try { listener(moduleId); } catch (error) { console.error("[modules] a module-changed subscriber failed:", (error as Error)?.message); }
  }
}
