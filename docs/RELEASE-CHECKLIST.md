# Release checklist (items added since the notes of INSTALL.md)

The full publication procedure is in [INSTALL.md](INSTALL.md) ("Publier une release"). The items below are additions to it; each one is checked by a test or by the person who prepares the release.

## Core release

1. **Refresh the map of services and topics.** From the checkout of the core, with the catalogue repository next to it:
   `node scripts/module-map.mjs --from ../curiosa-extras`, then commit `docs/module-map.data.json` and `docs/MODULE-MAP.md` in the pull request that raises the version.
   `tests/core/module-map.test.mjs` fails locally when the catalogue is next to the repository and the snapshot is stale; the CI cannot see the catalogue, so this item is the guarantee.
2. **No release contains OAuth part 1 without part 2.** Part 1 (metadata, switch, registration) announces an authorization address that only part 2 provides. Before tagging, check that `src/app/api/oauth/authorize` exists, or that none of the OAuth files of part 1 (`src/core/oauth/`, `src/app/api/oauth/`) is in the release. The same holds for part 3 once it exists: parts ship in order, never partly.

## Catalogue release (curiosa-extras)

1. **Same refresh before tagging a module that adds, removes or renames an `offers`, `requires`, `provides` or `consumes` entry**: run the command above from the core checkout and open the pull request on the core. (Longer term the map is generated on the catalogue side, where the modules live, and the core keeps only the script.)
