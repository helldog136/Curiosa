# Migration policy

A data conversion ("if the old format, convert it") **runs once, during the update that needs it**, and its code is deleted soon after. The runtime never keeps
`if old format then convert` code for sites that can no longer exist.

## The support floor

`upgrade.json` (published with every release) declares `minFrom`: the **support floor**, the oldest version that can be updated to this release directly.
A site older than the floor is not broken: the supervised update (`scripts/update-lib.mjs`, `planUpdate` / `runUpdateChain`) chains it through the declared
bridge releases, restarts the server after each step and waits for it (the first start of a bridge is what converts the data), then installs the next one.
The chain is read from the `upgrade.json` of each published release, at most six steps. Example with the floor at 0.6.18:

| Site on | Steps to the next release |
|---|---|
| 0.6.18 or newer | 1 (direct) |
| 0.6.10 to 0.6.17 | 2 (0.6.18, then the release) |
| 0.2.0 to 0.6.9 | 3 (0.6.10, 0.6.18, then the release) |
| 0.1.4 to 0.1.x | 4 (0.2.0, 0.6.10, 0.6.18, then the release) |
| 0.1.1 (oldest published release) | 5 (0.1.4, 0.2.0, 0.6.10, 0.6.18, then the release) |

`tests/modules-mgmt/legacy-removal.test.mjs` simulates these paths. The Updates page shows the steps ("to follow", "in progress", "installed") and the chain note.
The CHANGELOG of a release that raises the floor says so in plain words: **"Older sites update in two steps."**

## Rules

1. A new conversion is allowed **only as an update step**: it runs at start (or in the module install/update flow) once, with a persisted marker, never on a request.
2. Each conversion is listed in `src/core/updates/migrations-registry.json` with `introducedIn` and `removableAtFloor`. Default: the **next release** after the one that introduced it.
3. The floor moves up **every release** to the oldest release that is still published as a bridge (keep the last two or three minors). The release checklist item:
   run `npm run migrations:sunset -- --floor <new floor>`, delete what it lists as EXPIRED, raise `minFrom`, move the entries to `removed`.
4. `tests/core/migration-registry.test.mjs` fails when a conversion is still present although the floor is at or above its `removableAtFloor`, when a removed one comes back, and
   when a registry entry no longer matches the code. `npm run migrations:sunset` warns about conversions older than 3 minor releases (`--strict` makes it fail).
5. Backups keep their format whatever the site version, and a backup file never expires: what a deleted conversion did is rebuilt as a pure function on the data of the backup (`src/core/backup/conversion/coreConversions.ts`), or the backup is refused with a clear message. Every registry entry and every Prisma migration that moves data says which (`backup` / `schemaMigrations` in `migrations-registry.json`); `tests/core/backup-conversion-coverage.test.mjs` fails for a conversion removed without one. Since 0.39.0 a backup from before 0.1.20 that lists switched-off items is converted (set aside, data kept), no longer refused.
6. Module data conversions (`dataVersion` in a module manifest) are a permanent contract between the core and modules, not core legacy: they run when a module is installed or updated.

## Registry

| id | Introduced in | Removable once the floor reaches | State |
|---|---|---|---|
| `startup-sweep` | 0.2.0 | permanent (module `dataVersion` contract) | runs once per state (`core.legacySweepState`), no longer on every start |
| `menu-freeze` | 0.2.6 | not removable by a floor raise (fallback of brand-new sites) | the start-up call is gone; the fallback remains for new sites; a restored backup made before the stored menu is frozen by the restore itself (`freezeMenu`) |
| `first-instances` | 0.16.0 | not scheduled (product decision on the floor) | start-up step `first-instances`: a first instance for the installed modules that have none, once (marker `core.firstInstances.v1`), safe class only |
| `instance-features` | 0.45.1 | not scheduled (product decision on the floor) | start-up step `feature-adoption`: content features newly declared by a module reach its existing instances, once per instance (also after a module install or update) |
| `ai-rights-record` | 0.63.0 | not scheduled (the baseline itself is permanent) | start-up step `right-state` and the call before every module install and update (`recordRightStateOnce`): baseline, then areas, then content engine tools, each written once |
| `ai-owner-attribution` | 0.49.0 | not scheduled (product decision on the floor) | start-up step `owner-attribution`: every AI access without an owner goes to the site owner; retried at each start while there is no owner account |
| `rawg-handover` | 0.3.0 | removed with the floor 0.6.18 | deleted; a restored backup from before 0.3.0 is handled by `rawgCarryOver` + `applyRawgHandover` (start-up hook, hook after install/update/restore, relay wait; `ctx.api.rawg` relay, the old-address redirect and the MCP short names stay) |
| `legacy-off` | 0.1.20 | removed in 0.32.0 | deleted with the columns `Module.enabled` and `ModuleInstance.enabled` (migration `20261118090000_drop_enabled_columns` sets aside any switched-off row, data kept); a pre-0.1.20 backup listing switched-off items is converted the same way by `convertSwitchedOff` (0.39.0) |
| `placement-freeze` | 0.2.6 | removed with the floor 0.6.10 | deleted; a restored backup without the marker gets `freezePlacements` |
| `startup-menu-freeze` | 0.2.6 | removed with the floor 0.6.10 | deleted |

## Start-up steps

`src/instrumentation.ts` only walks the table in `src/core/startupSteps.ts`: one row per step, `{ name, run, registryId }`. A step that is a one-time conversion carries the id of its registry entry; every other step (recovery, sweeps that are right at every start, schedulers) has `registryId: null` and says why. A step that fails is journaled and never stops the start. A new one-time conversion at start-up is a new row WITH its registry entry: `tests/core/startup-steps.test.mjs` fails otherwise.

## Modules in a restored old backup

A restore does not replay the SQL migrations; it converts the rows it reads. For a module whose data is older than the `dataFloor` of the catalogue version, it installs the bridge (the latest release of the module repository whose own floor accepts the data), lets it convert, repeats from the data version reached, then installs the catalogue version (`src/core/backup/conversion/moduleChain.ts`; the table of bridges is in the modules repository, `docs/MIGRATIONS.md`). A step that cannot run is reported with the folder of the readable copy; the rest of the restore goes on.

## What a site skipping versions experiences

Updating from any version below the floor to the latest: the update page plans the chain before downloading anything, installs the bridge, restarts, waits for the site to answer on the
bridge version (its start-up runs the conversions), then installs the next step; every step takes its own database backup and rolls back alone on failure. Without an automatic restart
(`CURIOSA_RESTART_COMMAND` / `CURIOSA_SUPERVISED`) it stops after each step: restart, then click "Install" again, the path is recomputed from the new version.
