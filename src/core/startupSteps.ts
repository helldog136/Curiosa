/**
 * THE START-UP STEPS of the server, in the order they run (src/instrumentation.ts only walks this table). One row per step; a step that fails is logged and NEVER stops the
 * start: the next one runs. Every import is dynamic, so that nothing heavy loads before its step and the edge bundle never sees these modules.
 *
 * `registryId` ties a step that is a one-time conversion to its entry in src/core/updates/migrations-registry.json (docs/MIGRATIONS.md, rule 2): a new one-time conversion
 * at start-up is a new row here WITH its registry entry (tests/core/startup-steps.test.mjs fails otherwise). Every other step says in `why` why it is not a conversion.
 * The order matters, see the comment of each row.
 */
export type StartupContext = {
  /** Set by the legacy sweep: true when the sweep ran to the end (the data-version marker may then be written). */
  converted: boolean;
};

type StepBase = {
  /** Stable name, used by the order test and the journal. */
  name: string;
  run: (ctx: StartupContext) => void | Promise<void>;
  /** Journal line written when the step throws (the detail of the error is appended); null = silent, the step is a safeguard. */
  failure: string | null;
  /** Which part of the error is journaled (default: the message). */
  failureDetail?: "name";
};

export type StartupStep =
  | (StepBase & { registryId: string })
  | (StepBase & { registryId: null; why: string });

export const STARTUP_STEPS: readonly StartupStep[] = [
  // Conversion sweep (0.2.0, src/core/modules/legacySweep.ts), BEFORE any scheduled task: pending module data conversions run, empty legacy settings are cleared, then the
  // marker `core.legacyCleared` is set. Bounded to 20 s (Next waits for `register` before serving); never throws. Unfinished: the public site is served normally, the admin
  // explains, and the next start resumes.
  {
    name: "legacy-sweep",
    registryId: "startup-sweep",
    failure: "[legacy] startup conversion failed:",
    failureDetail: "name",
    run: async (ctx) => {
      const { runLegacySweep } = await import("@/core/modules/legacySweep");
      ctx.converted = (await runLegacySweep({ startup: true }))?.done === true;
    },
  },
  // Data-version marker (data/.curiosa-data-version): this version started and finished the conversions, so it is the last that ran on this data. A container refuses to start
  // below its support floor or on data a newer version used (scripts/shared-lib.mjs, checkDataVersion). Unfinished: not recorded.
  {
    name: "data-version-marker",
    registryId: null,
    why: "a safeguard written after the sweep, not a conversion of data",
    failure: null,
    run: async (ctx) => {
      if (ctx.converted) (await import("@/core/updates/service")).recordStartedVersion();
    },
  },
  // Module folders left half-swapped by a process that died (restart in the middle of an update): put right before anything loads a module. Never throws.
  {
    name: "interrupted-swaps",
    registryId: null,
    why: "crash recovery of a folder swap: it finds nothing to do when nothing was interrupted, and has no marker",
    failure: "[modules] recovery failed:",
    run: async () => {
      const { recoverInterruptedSwaps } = await import("@/core/modules/installer");
      const fixed = await recoverInterruptedSwaps();
      if (fixed.restored.length || fixed.removed.length) console.log(`[modules] interrupted swap recovered at startup: restored ${fixed.restored.join(", ") || "none"}; removed ${fixed.removed.length} leftover folder(s)`);
    },
  },
  // Modules already installed without any copy (0.16.0): a first instance, once, for the safe class only (firstInstances.ts). Never throws.
  {
    name: "first-instances",
    registryId: "first-instances",
    failure: "[modules] first-instance pass failed:",
    run: async () => {
      const { runFirstInstances } = await import("@/core/modules/firstInstances");
      const r = await runFirstInstances();
      if (r.created.length) console.log(`[modules] first instance created at startup: ${r.created.join(", ")}`);
    },
  },
  // Content features newly declared by an installed module (0.45.1: "skin") reach its existing instances, once (src/core/modules/instanceFeatures.ts). Never throws.
  {
    name: "feature-adoption",
    registryId: "instance-features",
    failure: "[modules] feature adoption failed:",
    run: async () => {
      const { adoptAllInstanceFeatures } = await import("@/core/modules/instanceFeatures");
      const n = await adoptAllInstanceFeatures();
      if (n) console.log(`[modules] new content features adopted at startup by ${n} instance(s)`);
    },
  },
  // (T-095) The state of the assistant rights declared by the installed modules, recorded once per site, before any module can be updated (mcpRightAck.ts, the same call
  // runs before every module install and update): the baseline, then the areas of older entries, then the content engine's tools. Never throws.
  {
    name: "right-state",
    registryId: "ai-rights-record",
    failure: "[ai] baseline of declared module rights failed:",
    run: async () => {
      const { recordRightStateOnce } = await import("@/core/modules/mcpRightAck");
      const done = await recordRightStateOnce();
      if (done.baseline) console.log("[ai] baseline of declared module rights recorded");
      if (done.areas) console.log("[ai] areas of agreed module rights recorded");
      if (done.engineTools) console.log("[ai] content engine tools recorded in the baseline");
    },
  },
  // Roles (0.2.0): the three predefined roles exist and each person has the one of their level (`User.role`). Idempotent.
  {
    name: "roles",
    registryId: null,
    why: "idempotent upsert at every start, it records no 'done' marker",
    failure: "[roles] initialisation failed:",
    run: async () => {
      const { initRoles } = await import("@/core/auth/roles");
      await initRoles();
    },
  },
  // The owner of an AI access is permanent (0.47.1): an access whose owner has no user row any more is revoked, with a journal line. Idempotent, cheap, never throws.
  {
    name: "orphan-access-sweep",
    registryId: null,
    why: "a sweep that is right at every start (an owner can disappear at any time), not a conversion",
    failure: "[ai] owner sweep failed:",
    run: async () => {
      const { sweepOrphanedAccesses } = await import("@/core/personalAi/lifecycle");
      const gone = await sweepOrphanedAccesses();
      if (gone.length) console.log(`[ai] AI accesses revoked because their owner no longer exists: ${gone.length}`);
    },
  },
  // 0.49.0 migration: every AI access without an owner goes to the site owner, once. Idempotent, skipped (and retried at the next start) when there is no owner account. AFTER the
  // orphan sweep. Never throws.
  {
    name: "owner-attribution",
    registryId: "ai-owner-attribution",
    failure: "[ai] owner migration failed:",
    run: async () => {
      const { attributeOwnerlessAccesses } = await import("@/core/personalAi/ownerMigration");
      const r = await attributeOwnerlessAccesses();
      if (r.attributed) console.log(`[ai] AI accesses attributed to the owner by the 0.49 migration: ${r.attributed}`);
    },
  },
  // An update interrupted by the restart (the task was stopped with the old server) is concluded here, on the version that really runs.
  {
    name: "update-reconcile",
    registryId: null,
    why: "concludes an update interrupted by a restart: nothing to do otherwise, no marker",
    failure: "[updates] reconcile failed:",
    run: async () => {
      const { reconcileInterruptedUpdate } = await import("@/core/updates/service");
      const done = reconcileInterruptedUpdate();
      if (done) console.log(`[updates] interrupted update concluded at startup: ${done}`);
    },
  },
  // The schedulers come last: everything they read has been converted and recovered above.
  {
    name: "update-scheduler",
    registryId: null,
    why: "a recurring timer, not a conversion",
    failure: "[updates] scheduler failed:",
    run: async () => { (await import("@/core/updates/scheduler")).startUpdateScheduler(); },
  },
  {
    name: "stats-scheduler",
    registryId: null,
    why: "a recurring timer, not a conversion",
    failure: "[stats] scheduler failed:",
    run: async () => { (await import("@/core/usageStatsScheduler")).startStatsScheduler(); },
  },
  {
    name: "task-scheduler",
    registryId: null,
    why: "a recurring timer, not a conversion",
    failure: "[tasks] scheduler failed:",
    run: async () => { (await import("@/core/services/scheduler")).startTaskScheduler(); },
  },
  // Automatic backup by e-mail (src/core/backup/auto): looks for a slot that is due (also a missed one, once), nothing when the feature is off.
  {
    name: "auto-backup-scheduler",
    registryId: null,
    why: "a recurring timer, not a conversion",
    failure: "[backup] scheduler failed:",
    run: async () => { (await import("@/core/backup/auto/scheduler")).startAutoBackupScheduler(); },
  },
  // Warm the caches an AI maintenance call would otherwise pay for after a restart (a few seconds after the start, only when the site has an AI access).
  {
    name: "maintenance-warmup",
    registryId: null,
    why: "a cache warm-up, not a conversion",
    failure: "[maintenance] warm-up failed:",
    run: async () => { (await import("@/core/maintenance/warmup")).scheduleMaintenanceWarmup(); },
  },
];

/** Runs the steps in order. A step that throws is journaled (unless it is a silent safeguard) and the next one runs: a start never stops on a step. */
export async function runStartupSteps(steps: readonly StartupStep[] = STARTUP_STEPS): Promise<StartupContext> {
  const ctx: StartupContext = { converted: false };
  for (const step of steps) {
    try {
      await step.run(ctx);
    } catch (error) {
      if (step.failure) console.error(step.failure, step.failureDetail === "name" ? (error as Error)?.name : (error as Error)?.message);
    }
  }
  return ctx;
}
