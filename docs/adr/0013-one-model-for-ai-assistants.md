# 0013. AI assistants: one list, one approval choice per assistant

Status: Proposed
Date: 2026-12-26

## Context

An AI assistant is an access that belongs to a person and works through tools. The administration still shows two ideas for it: a "maintenance assistant" (with its own list, "Who decides for each Maintenance assistant?", and its own setting) and every other assistant (with the choice "Act without asking" on the account page "My AI accesses", which covers only three actions). The owner's wording of the problem: an agent is an agent; being a maintenance agent or not is set in the tools that agent can reach.

What the code does today (facts, read on `dev` at 0.66.0; the same in 0.65.0):

- The list of the maintenance assistants only reads accesses with no owner (`assistants/RequestsTab.tsx`, `ownerId: null`). Where the 0.49 migration gave every access its owner, the list is empty (an access with no owner can still exist: the migration waits for an owner account, and an independent access can have none), and the page of a personal key shows one sentence where the choice should be. The choice exists only on "My AI accesses", and only once the site switch is on.
- The setting is stored per access (`maintenance.approval`: absent = ask first, `direct`). The site switch is `mcp.personalPolicy.allowDirect`, off by default. A suspension switch is `mcp.enabled`.
- What "act without asking" covers depends on the kind of access (`core/maintenance/approval.ts`): a strict personal access covers `site_settings_set`, `navigation_set` and `home_sections_set` only (a whitelist, `PERSONAL_DIRECT_ALLOWED`); a legacy access covers every level 3 action except those in `ALWAYS_HUMAN`; an OAuth connection always asks. Installing a module or a skin, adding a copy of a module and updating skins always wait for a person.
- "Maintenance" is stored as a marker in the grants of an access (`@profile:maintenance`) and, in the area model, as the `upkeep` domain of `categoryLevels` (two sources for one idea).

[SECURITE.md](../SECURITE.md) ("Acting without asking and full powers of a personal key", 0.56.0) fixes the threat model: two independent settings, off by default; only the person an access belongs to chooses for it; the administration can only put it back on "ask first"; a whitelist, not a blacklist.

## Decision

1. **One page and one list, "AI assistants".** Everyone sees their own assistants; the people who may manage assistants see all. An assistant is an assistant: its tools are ticked by domain, and "Site maintenance" is a domain like the others. No separate list, no separate kind at creation.
2. **One approval choice per assistant**, written on the assistant's page and in the list: "Ask me first" or "Act without asking". It is chosen by the person the access belongs to, with the same server action and the same checks as today. Anyone else reads it; the administration can only put it back on "Ask me first". The owner of the site limits what an assistant can reach by the ceilings and roles of the people of the team: an assistant never goes beyond its owner.
3. **One site switch**, "Let an assistant act without asking" (`allowDirect`), kept, off by default, with its password check, moved into the same page. Turning it off puts the strict personal accesses back on "Ask me first", as today. It is not removed.
4. **Nothing widens here.** What "Act without asking" covers, the whitelist, `ALWAYS_HUMAN`, the always-ask rule for OAuth and the exclusions of SECURITE.md (restoring a backup; managing accesses, rights, the team and security) and of [MAINTENANCE-IA.md](../MAINTENANCE-IA.md) (reading or changing secrets, installing a trial version, going past the hourly limits) are unchanged by this decision.
5. **Migration without loss, in both directions.** No existing access loses a right that is active today, and none gains one (the wider reach below is never set by a migration). No stored setting is rewritten. The marker `@profile:maintenance` is kept, invisible (removing it from a legacy access would open the default tools of the modules). A test computes the table of every approval decision and every write (who, which access, which action, which setting, switch on or off) on the old rule, commits it, and compares it after each step: identical, and the check fails closed at the slightest doubt (an unreadable setting counts as "ask first").
6. **The consent text says exactly what the tools change.** The confirmation of "Act without asking" names everything `site_settings_set`, `navigation_set` and `home_sections_set` change (name, tagline, presentation, contact e-mail, logos, menu, home page, animations, background sound). It is written before any widening and in step 2 of the plan at the latest.

## Known gap, kept by decision

A legacy or independent access set to "act" ignores the site switch: with the switch off it still runs its actions (core updates, uninstalling, deleting, publishing: 17 actions) without a person. The new list shows it. The owner decided on 2026-12-26 to **keep it**: accesses are migrated to the new system without removing a right that is already active. So:

- the access is migrated as it is, and its exact reach is written on its page;
- the texts that say otherwise are corrected to tell the truth (an old or independent access set to "act" runs its actions without the switch): `actalone.done.off`, `actalone.help` and the sentence of the switch, in step 2 of the plan at the latest and before the switch is turned on on a real site.

Aligning such an access on the switch would withdraw rights that are active today; it is not done.

## Follow-ups before the switch is turned on on a real site

Four locks, the first two decided on 2026-12-26 after the security review of step 2, the third found in the review of step 3a, the fourth in the review of step 3c. The site switch (`allowDirect`) is not turned on on a real site before all are in place:

1. **The consent text says what the contact e-mail is** (done in step 3b). It says that the contact e-mail is the PUBLIC address of the site: visitors read it on the privacy page and in `llms.txt`, modules can show it (the brand of the site that they read), and it also receives the site's notices. Naming the field was not enough: an assistant set to "act" can replace the address people write to. The two consents of the strict personal accesses (the site switch and the person's choice) also say, in one sentence, that everything they list is public; the confirmation of an older access says it for the contact e-mail only, because its list also holds updates and deletions. Text only: no decision, no right, no reach changes. A test fails when one of the three consents loses that line, and when a new file of the core reads the contact e-mail without being listed (`tests/services/approval-service.test.mjs`).
2. **The approval setting is written one change at a time** (step 3a). It is one row for every access; two simultaneous changes could undo one another, and an "act" could outlive the moment the switch is turned off, then come back when it is turned on again. Every change is now a conditional write that starts again when the row changed in between, and "act" on a strict personal access is stored only if the switch is still on in the same transaction. No decision and no right changes.

3. **An "act" never comes back by itself** (done in step 3c). Reproduced in the review: an independent access set to "act" that is given an owner while the switch is off becomes strict and keeps its stored "act": it asks while the switch is off and acts as soon as the switch is turned on, though its person never chose it; with the switch already on, it acts at once. Now:
   - when the switch goes from off to on, every strict personal access still on "act" is put back on "ask first" in the transaction that turns it on;
   - giving an owner to an access that had none puts it back on "ask first" in the same transaction, whatever the switch says. This includes an access older than 0.47.0: from then on it belongs to a person who did not make that choice. The 0.49 migration moves no setting;
   - a manager's "act" is refused if the access was given an owner between the check and the write, and a run reads the stored choice last.

   Legacy accesses that have an owner and accesses without one keep their "act" when the switch moves (see "Known gap"). No stored setting moves on upgrade. Tests replay both sequences (`tests/services/approval-no-revive.test.mjs`).

4. **A restore leaves the switch off** (done in step 3d). A backup made with the switch on used to bring back the switch and every "act" together, though the people, their rights and their accesses may have changed since. Now a restore always ends with the switch off, as for the OAuth switch, in the transaction that writes the restored settings; the journal says it and the warning before the restore too. The stored choices are restored as they were: lock 3 puts those of strict accesses back on "ask first" when the owner turns the switch on again. Legacy accesses with an owner and accesses without one do not follow the switch (see "Known gap"): they keep the choice stored in the backup. Nothing changes on a site until a backup is restored. Tests: `tests/core/backup-act-alone.test.mjs`.

The serialized write is proved for the SQLite provider the core uses; another database needs its own proof.

## Out of scope: a wider "Act without asking"

The owner decided on 2026-12-26 that "Act without asking" should one day cover every ticked tool of the assistant, including updates of the core, uninstalling and deleting, installing modules and skins, adding a copy and updating skins, with OAuth still asking first and the exclusions of SECURITE.md and MAINTENANCE-IA.md kept. That changes the whitelist of SECURITE.md ("Acting without asking…") and lets code from the catalogue run without a person's agreement: it needs **its own ADR** (the risk, the limits per hour that stay, official catalogue only, never a free address), reviewed before any code. It is never set by a migration.

## Progress

- The one list for the people who manage the assistants (`core:mcp.tokens`) replaces "By person" and "Who decides for each Maintenance assistant?"; requests, history and settings each have their own address, and the old `?tab=` ones redirect. The site switch is above the list. No right, reach or stored setting changed. What each person was offered before is in `tests/fixtures/assistants-inventory.json`, compared by `tests/services/assistants-one-list.test.mjs`.

## Consequences

- Plan in four pull requests, each with its tests: (1) unblock the screen (every assistant listed, the choice usable by its owner, exact texts, no right changed); (2) one service for reading and writing the setting, the rights table before/after, the exact consent text; (3) one page and one page per assistant; (4) the "Maintenance" kind removed at creation and in the texts (the marker stays).
- The texts to rename follow R12 and R33: one word, "assistant", and no second kind.
- A site with no assistant sees nothing new. A site whose owner never turned the switch on keeps every strict access on "Ask me first".

## Sources

`src/app/admin/(panel)/assistants/`, `src/app/admin/(panel)/account/`, `src/core/maintenance/approval.ts`, `src/core/maintenance/settings.ts`, `src/core/personalAi/policy.ts`, `src/core/services/mcp/access.ts`; [docs/SECURITE.md](../SECURITE.md); [docs/MAINTENANCE-IA.md](../MAINTENANCE-IA.md); [docs/PERSONAL-AI.md](../PERSONAL-AI.md); [ADR 0007](0007-ai-access-owner-is-permanent.md).
