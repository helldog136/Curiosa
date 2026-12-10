# 0012. Modules in beta: a separate catalogue file, a confirmation checked on the server

Status: Accepted
Date: 2026-12-10

## Context

Some modules of a catalogue (the official one, or a third-party catalogue the owner registered) are ready to be tried but not to be offered as normal modules. Until now the modules repository could only keep such a module out of the index (`unpublished.json`), so it could not be installed from the catalogue at all. A key such as `channel` inside `catalogue/index.json` would not work: the core copies only the index keys it knows (`sanitizeEntries`), so an older core would show the module as a normal one, with no warning.

## Decision

1. **A separate file, for every catalogue.** A module in beta is absent from `catalogue/index.json` and listed in `catalogue/beta-index.json` of the same repository (same envelope and entry shape). The rule is the same for the official catalogue, for each personal catalogue (a third-party repository the owner registered) and for the extra index (`MODULES_INDEX_URL`: a `beta-index.json` in the same folder as the index). The declaration is the catalogue author's: the core cannot check it. A core older than 0.59.0 never reads it. The core reads it with the same repository, reference and checks as the index. An ABSENT file (404 over https, a missing path in git) means "this catalogue has no beta". Any other failure on that file alone (5xx, timeout, network, rate limit, too large, not JSON, a git error other than "absent") lists no beta from it AND makes the channel of that catalogue unknown (point 4); a kept copy of the official catalogue keeps its last known betas. The core marks each entry `channel: "beta"` itself; an id that the index also lists stays stable.
2. **Hidden unless asked.** `getCatalogue` leaves betas out unless the caller passes `withBeta`; only the pages that show them to the owner do. `findCatalogueEntry` finds a beta (its page, its install, its update target).
3. **Consent on the server.** `installFromCatalogue` refuses a beta without `confirmBeta: true`, whatever its catalogue (a beta of an unverified catalogue also needs `confirmExtra`, as before). Only the owner's action on the module page (a box and the "Install the beta" button) passes it. Hiding the card is never the protection. A cascade, a seed, the setup assistant, an install suggestion, an AI assistant and a backup restore never pass it, and a beta is never a dependency candidate. A restore can still bring back a module that was a beta: as a "custom" module, from its address, only after the owner ticks it in the restore preview. Installing from an address is unchanged.
4. **Updates by hand.** The channel is written on the installed module (setting `modules.beta`). "Update all" and an AI assistant leave a module that counts as beta alone (fail-closed: when the marks cannot be read, every module counts as beta; and PER CATALOGUE, when a catalogue cannot be read now (the official one with no kept copy, a personal one, the extra index), or its beta file could not be read (anything but "absent"), every unmarked module that comes from it counts as beta, since one installed from its address or restored may be a beta. A module is attributed by the address of its repository or the personal mark; one that no catalogue claims counts as unknown only while the extra index cannot be read. The other catalogues are not affected). Known side effect: while the extra index (or its beta file) cannot be read, a module installed from an address that no catalogue claims carries the "Beta" pill on its update line and stays out of "Update all"; it can still be updated with its own button. A module that leaves the beta is shown as such on its update line until a person updates it; then the mark goes.

## Consequences

- One test per install path proves the refusal without confirmation (`tests/modules-mgmt/modules-beta.test.mjs`); the third-party catalogues and the fail-closed per catalogue are in `modules-beta-catalogues.test.mjs`; the errors on the beta file alone (404, 500, timeout, unreadable JSON; official, extra, personal) in `modules-beta-errors.test.mjs`.
- The format for authors of a catalogue is in [docs/PERSONAL-CATALOGUES.md](../PERSONAL-CATALOGUES.md) ("Modules in beta").
- With no beta in the catalogue, the "Add a module" screen is unchanged.
- A beta shares the release tag of the modules repository: its cadence is the one of the stable modules.
- **Legal text to be confirmed.** The label of the confirmation box is a provisional, factual wording with no legal meaning ("I want to install this beta module") (keys `catalogue.beta.*`, listed in `src/core/modules/betaTexts.ts`). Any warning or responsibility text must be confirmed before real use and is replaced in the language files only, with no code change. The word "beta" limits nothing by itself.

## Sources

`src/core/modules/recognized.ts`, `personalCatalogues.ts`, `catalogue.ts`, `installer.ts`, `betaChannel.ts`, `betaTexts.ts`; `src/app/admin/(panel)/extensions/add/`; [docs/MODULES.md](../MODULES.md) ("Modules in beta").
