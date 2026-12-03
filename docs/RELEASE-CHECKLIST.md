# Release checklist (items added since the notes of INSTALL.md)

The full publication procedure is in [INSTALL.md](INSTALL.md) ("Publier une release"). The items below are additions to it; each one is checked by a test or by the person who prepares the release.

## Core release

1. **Refresh the map of services and topics.** From the checkout of the core, with the catalogue repository next to it:
   `node scripts/module-map.mjs --from ../curiosa-extras`, then commit `docs/module-map.data.json` and `docs/MODULE-MAP.md` in the pull request that raises the version.
   `tests/core/module-map.test.mjs` fails locally when the catalogue is next to the repository and the snapshot is stale; the CI cannot see the catalogue, so this item is the guarantee.
2. **OAuth: the three parts are in the code, nothing of OAuth is shown until the activation release.** Part 1 (metadata, switch, registration) announces an authorization address that only part 2 provides, and part 3 (the lists of connections, the consent texts, the guide) is what the visible card shows. Before tagging, check that `src/app/api/oauth/authorize` exists and that the lists read connections (`src/core/oauth/connections.ts`), or that none of the OAuth files (`src/core/oauth/`, `src/app/api/oauth/`) is in the release. `OAUTH_CARD_READY` in `src/core/oauth/ready.ts` stays `false` (card hidden, `/api/oauth/*` answer 404, the switch action refuses) until the activation release, which comes after the owner's real tries with claude.ai, Claude Code and ChatGPT. Whatever the release, the switch `oauth.enabled` stays OFF by default: only the owner turns it on, site by site, and `tests/services/oauth-existing-access.test.mjs` must pass (keys and old secret addresses answer as before). Version 0.54.0 shipped parts 1 and 2 on the decision of the owner of the project.

## Catalogue release (curiosa-extras)

1. **Same refresh before tagging a module that adds, removes or renames an `offers`, `requires`, `provides` or `consumes` entry**: run the command above from the core checkout and open the pull request on the core.
