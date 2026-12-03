# Release checklist (items added since the notes of INSTALL.md)

The full publication procedure is in [INSTALL.md](INSTALL.md) ("Publier une release"). The items below are additions to it; each one is checked by a test or by the person who prepares the release.

## Core release

1. **Refresh the map of services and topics.** From the checkout of the core, with the catalogue repository next to it:
   `node scripts/module-map.mjs --from ../curiosa-extras`, then commit `docs/module-map.data.json` and `docs/MODULE-MAP.md` in the pull request that raises the version.
   `tests/core/module-map.test.mjs` fails locally when the catalogue is next to the repository and the snapshot is stale; the CI cannot see the catalogue, so this item is the guarantee.
2. **OAuth parts ship in order, and nothing of OAuth is shown before part 3.** Part 1 (metadata, switch, registration) announces an authorization address that only part 2 provides: before tagging, check that `src/app/api/oauth/authorize` exists, or that none of the OAuth files (`src/core/oauth/`, `src/app/api/oauth/`) is in the release. Until part 3 (the list of OAuth accesses, the dashboard, the texts) is in, `OAUTH_CARD_READY` in `src/core/oauth/ready.ts` must be `false`: no switch card, no "Connect an assistant" button, `/api/oauth/authorize` answers 404. **Version 0.54.0 ships parts 1 and 2 without part 3, on the decision of the owner of the project.** OAuth stays inert in that version: `oauth.enabled` absent (off), `OAUTH_CARD_READY = false` (card hidden, `/api/oauth/*` answer 404, the switch action refuses), migrations additive and tried on a substitute database (not a real one), existing accesses unchanged (`tests/services/oauth-existing-access.test.mjs`). The rule above applies again to every later version.

## Catalogue release (curiosa-extras)

1. **Same refresh before tagging a module that adds, removes or renames an `offers`, `requires`, `provides` or `consumes` entry**: run the command above from the core checkout and open the pull request on the core. (Longer term the map is generated on the catalogue side, where the modules live, and the core keeps only the script.)
