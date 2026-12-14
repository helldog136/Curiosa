# Privacy and cookies: what Curiosa stores, and what to say

This document describes what the framework stores in the browsers of the people who visit your site and in its database, so that you can write the privacy page of your site. **It is not legal advice**: for a site that handles sensitive data, or when in doubt, ask a lawyer (in Belgium, the Data Protection Authority publishes guidelines on cookies).

## In short: no cookie banner

The European rule (ePrivacy directive, GDPR) requires the consent of the visitor before anything is stored in or read from their browser, **except** what is strictly necessary for the service they ask for or what they chose themselves. Curiosa is designed to stay within these exceptions: **as long as you do not add a module that stores something else, no banner is needed.**

## The "Privacy policy" page is provided by the core

Every Curiosa site has a `/privacy` page, always linked in the footer. The core writes it itself from what **your** site really does: cookies, statistics on or off, cookie banner ("news"), and what each active module declares (the `privacy` field of its manifest, for example the contact form).

- The mandatory text **cannot be changed or removed**: it follows how the site really works, so it cannot be wrong.
- You can **add** your own information (data controller, retention period, how to exercise one's rights…) in Settings → Privacy: it is shown at the end, per language.
- The `/privacy` path is reserved: a page or a collection cannot take it.

## What the framework stores in a visitor's browser

| What | When | Lifetime | Why it needs no consent |
|---|---|---|---|
| `curiosa_locale` | when the visitor chooses a language | 1 year | it is their choice of language, needed to show it to them |
| `curiosa_news` | when the visitor clicks "Accept cookies" in the banner that rises from the bottom of the screen (optional, turned on in Settings → Privacy) | 1 year | it is the explicit choice of the visitor, and nothing else is stored until they accept |
| `curiosa_seen` and `curiosa_since` | only if `curiosa_news` exists | 1 year / the session | the visitor gave their consent; they only hold a date (their last visit). "Withdraw my consent" deletes them |
| `curiosa_cookies` | when the visitor answers "No thanks" (30 days), or closes the banner with Escape (for the session) | 30 days / the session | a plain memory of the answer ("no" or "later") so as not to ask again on every page; it identifies no one |

The banner only exists if the setting is on. It is shown until the visitor answers, then never again; a "Cookies" link in the footer (and a control on `/privacy`) opens it again to **withdraw consent**. Refusing is as easy as accepting. Setting off: no banner and no link, since nothing optional is stored.

### The visitor's "light / dark" choice (two-mode skins)

When the skin of the site provides both looks (light and dark), the header offers visitors an "Automatic / Light / Dark" selector. If they choose "Light" or "Dark", their choice is kept in the **local storage of their browser** (key `curiosa-mode`, value `light` or `dark`). It is **not a cookie**: it is never sent to the server or to anyone, it holds no identifier and only serves to show the pages the way the visitor asked. It is a strictly functional display preference, chosen by the visitor themselves: it needs no consent and **the cookie banner does not change**. Without a choice, the site follows the device setting (`prefers-color-scheme`). The small core script that reads it (`/skins/mode.js`, same origin, served by the core, never by a skin) makes no request. This line is added to the `/privacy` page only when the selector exists (two-mode skin); the base skin, which has one mode, does not offer it.

### The "with or without sound" choice of the background sound

If you turn on a background sound (Settings › Background sound), the small "Sound" button keeps the visitor's choice (`on` or `off`) in the **local storage of their browser** (key `curiosa-sound`), **only when they press the button**. As for the light/dark choice: it is not a cookie, nothing is sent to the site or to anyone, no identifier, and it is a preference the visitor asks for themselves; so it needs no consent and **the cookie banner does not change**. The matching line is added to the `/privacy` page only when a background sound is on. The sound file comes from the site itself (no third-party service).

Nothing else on the public side: no advertising cookie, no identifier, no third-party service (fonts, statistics, embedded videos…).

The site team, for its part, receives a **session** cookie when signing in to the admin (strictly necessary). In the admin only, a few cookies remember display choices made by the person: `curiosa_admin_theme` (admin theme, one year), `curiosa_nav_groups` (menu groups open or closed) and `curiosa_admin_festive` (`off` when the person turns off the December decoration, one year) and `curiosa_admin_festive_invite` (the year, when the person answers "Later" to the December card of the dashboard, until 1 January). They identify no one and are never set for visitors.

## Visit statistics

- They store **nothing** in the browser: the browser only sends the page viewed, and the server counts.
- To count a visitor only once per day, the server computes a fingerprint from their IP address and browser, **mixed with a salt drawn at random every day**; the IP address is never recorded, and the fingerprint is deleted the next day with the previous day's salt. It is impossible to recognise someone from one day to the next.
- Robots (search engines, artificial intelligences, link previews, tools) are not mixed with people: each robot visit adds 1 to a counter per day and per category (4 rows per day at most). Nothing else is kept about them: no browser, no IP address, no fingerprint, no page. The `/privacy` page says so.
- Not counted at all: visitors who send "Do Not Track" or "Global Privacy Control", and the team signed in to the admin.
- They are turned off in Settings → Privacy.

## Search in the site

Visitor search (`/search`, field in the header) stores **no cookie** and keeps **nothing**: not the searched text, not the date, not a counter per word, not a log. There are no search statistics: the person who runs the site cannot know what visitors searched for. So that a robot cannot keep the site busy endlessly, a limit of 30 searches per minute per visitor is kept **in the server's memory only** (a salted, non-reversible fingerprint, never the address, forgotten after a minute and on restart). The results page is not indexed by search engines. It is served without shared caching. When search is on, the `/privacy` page says so in two sentences. (As for any page, the address `/fr/search` sets the language cookie `curiosa_locale` described above: it is a choice of language made by the visitor, not the search.)

## Short links

A short link (`/twitch`) stores no cookie. Each visit adds 1 to the link's counter for the current day (site time) and to its total: nothing else is kept, no IP address, no browser, no referrer, no identifier of the visitor. Robots, messaging previews and people signed in to the admin are not counted. The detail per day is kept 120 days. Details: [PLATFORM.md](PLATFORM.md), "Liens courts" (short links).

The total per destination adds up these same counters: no extra data. If the person who runs the site turns on "Count clicks on my links", some buttons of their site go through a short link; the click is then counted like any visit through that link, with nothing more.

## AI robots and the llms.txt file

- The **answer robots** of AI assistants (those that read a page to answer a question) are allowed by default; **training** robots are blocked by default. Both are set in Settings › Privacy (see [GEO.md](GEO.md)).
- These robots only read **public pages**, like anyone: nothing private is exposed (the admin, the API and the module routes are excluded by `robots.txt`).
- The `/llms.txt` file is built only from what is already public (name, description, pages and posts, social network links). It contains no e-mail address, no draft and no unpublished page. It is turned off in the same settings.
- The core sends nothing to these services: they are the ones who come and read the site.

## What you should write in your privacy page

- that the site counts its visits anonymously, without a cookie, without keeping the IP address, and that this can be turned off;
- that the chosen language is remembered in a cookie;
- if the cookie banner is on: that it remembers the date of the last visit in the browser, only with the visitor's consent, which can be withdrawn at any time ("Cookies" link in the footer);
- the data that **your** modules collect (for example the contact form: name, e-mail, message; how long you keep them; how to ask for their deletion);
- a way to contact you.

## If you install modules

A module may store cookies or load a third-party service (video player, widget). The catalogue describes what each module asks for before installation; as soon as a module stores something non-essential, **prior consent becomes necessary** for that part. The framework adds no banner by itself. An image, a font or a script from another domain loaded by the page contacts that third party from the visitor's browser: the site sends no content security policy that would prevent it, so it is up to the module not to do so without consent (model: a module route that serves the image from the site, see [PUBLIER-SON-MODULE.md](PUBLIER-SON-MODULE.md#vie-privée)).
