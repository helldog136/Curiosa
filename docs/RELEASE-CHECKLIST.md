# Release checklist (items added since the notes of INSTALL.md)

The full publication procedure is in [INSTALL.md](INSTALL.md) ("Publier une release"). The items below are additions to it; each one is checked by a test or by the person who prepares the release.

## Core release

1. **Refresh the map of services and topics.** From the checkout of the core, with the catalogue repository next to it:
   `node scripts/module-map.mjs --from ../curiosa-extras`, then commit `docs/module-map.data.json` and `docs/MODULE-MAP.md` in the pull request that raises the version.
   `tests/core/module-map.test.mjs` fails locally when the catalogue is next to the repository and the snapshot is stale; the CI cannot see the catalogue, so this item is the guarantee.
2. **OAuth: the three parts are in, and the card is shown since 0.55.0.** Before tagging, check that `src/app/api/oauth/authorize` exists and that the lists read connections (`src/core/oauth/connections.ts`), or that none of the OAuth files (`src/core/oauth/`, `src/app/api/oauth/`) is in the release. `OAUTH_CARD_READY` in `src/core/oauth/ready.ts` is `true` (card and button shown, `/api/oauth/authorize` answers); setting it back to `false` hides them again. Whatever the release, the switch `oauth.enabled` stays OFF by default: only the owner turns it on, site by site, and `tests/services/oauth-existing-access.test.mjs` and the "activation release" test of `tests/services/oauth-pr3.test.mjs` must pass (keys and old secret addresses answer as before; every OAuth address answers 404 while the switch is off). Going back to an older version: `scripts/oauth-revoke.mjs revoke-all` first (docs/SECURITE.md). Not tried yet with the real clients (claude.ai, ChatGPT, Claude Code): the changelog says so.

3. **Personal AI accesses: acting without asking stays off.** `allowDirect` (setting `mcp.personalPolicy`) is off by default and only the owner turns it on, with their password; `tests/services/act-without-asking.test.mjs` must pass (the whitelist `site_settings_set` / `navigation_set` / `home_sections_set`, the invariance of independent and legacy accesses, an OAuth connection always asking). Version 0.56.0 added the switch, the per-key choice and the full powers of a personal key.
4. **Shares field: the total stays 100.** `tests/core/shares-field.test.mjs` and `tests/core/shares-vectors.test.mjs` must pass (linked sliders, lock, split evenly, largest remainder, new and removed items). Version 0.57.0 added `kind: "shares"` and `ctx.api.shares.normalize`; an older core shows a text field holding the JSON.
5. **Site animations: an existing site stays on "None".** `MOTION_DEFAULT` is `none` (a missing or damaged `site.motion` reads as `none`) and only the setup wizard writes `soft`; at "None" the animations add no attribute and no rule (the fluid titles, the reading width and the footer links of 0.58.0 change on every site). `tests/core/site-motion.test.mjs`, `tests/core/fluid-type.test.mjs` and `tests/core/touch-variant.test.mjs` must pass. Version 0.58.0.

## Catalogue release (curiosa-extras)

1. **Same refresh before tagging a module that adds, removes or renames an `offers`, `requires`, `provides` or `consumes` entry**: run the command above from the core checkout and open the pull request on the core.

## After a catalogue release (curiosa-extras): move the pin in the core

The core CI clones the catalogue at the version written in `tests/extras-pin.json` and runs against it the tests that compare the core with the modules (`admin-map`, `module-map`, `module-family`, `mcp-manifest-areas`, `rawg-consumers`, `architecture`). They are no longer skipped on the CI, so a pin that is never moved is a catalogue the core no longer follows. After each catalogue release that you want the core to follow:

1. Put the new tag in `tests/extras-pin.json` (`ref`).
2. From the core checkout, with the catalogue at that tag next to it: `node scripts/module-map.mjs --from ../curiosa-extras` and `node scripts/admin-map.mjs --extras ../curiosa-extras --write-baseline`; commit the files they write.
3. Run `npm test` with `CURIOSA_EXTRAS_DIR=../curiosa-extras`. A red test names what the catalogue changed; fix the test or the core, never skip it.
4. Open one pull request for the three steps. `tests/core/extras-pin.test.mjs` fails when the pin and the map of services disagree.

