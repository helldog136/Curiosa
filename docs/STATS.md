# Usage statistics (opt-in)

Curiosa can tell the project, once a week, that a site exists and which versions it runs. **It is off by default.** Nothing is sent until the person who runs the site says yes, and it is never asked at install: the question is asked once, in a card of its own on the dashboard, until you answer; the same switch stays in Settings › Statistics.

## What is sent

Exactly this, and nothing else (the Settings page shows the same message before and after you say yes; the exact text is under "Details"):

```json
{
  "v": 1,
  "id": "k3J9x-Qe2LmP0aZt7VbN4wRc",
  "core": "0.53.0",
  "modules": [{ "id": "blog", "version": "1.4.0" }, { "id": "links", "version": "0.9.2" }]
}
```

- `id`: a random number specific to your site, 24 random characters made when you say yes. It is not derived from the address, the name, the server, the IP or any account. It is erased when you say no; a later yes makes a new, unrelated one.
- `core`: the Curiosa version.
- `modules`: the modules installed from the public catalogue, with their version. A module from a personal catalogue or installed from an address is never listed, because its name could say who you are.

## What is not sent

No site name, no web address in the message, no content, no account, no visitor data, no module settings. The message has no other field.

## When

First send 10 minutes after the yes, then every 7 days. A failure is silent for the person who runs the site (it goes to the server console only): one new try 6 hours later, then the next week. A restart does not add sends.

## Where it goes, and what the receiver sees

It goes to the Curiosa project's own site (`/m/pulse/ping`). Like any web request, it exposes the IP address of your server to the receiving server, and **that server may keep it in its standard access log**; the project does not control that log's duration. The receiver does not store the address, the User-Agent or a precise time: it keeps one line per `id` (the week of the last send, the Curiosa version, the module list).

The address can be replaced with the `CURIOSA_STATS_URL` environment variable; an empty value turns every send off whatever the setting says.

## Stopping, and what that erases

Turn the switch off in Settings › Statistics. On your site it stops all sends and erases the `id`. The site also sends one deletion request that carries only the `id`; it is best effort and silent if it fails. Whatever happens, the receiver drops a line **12 weeks** after its last send.

## How to read the number

The count is **declared**, not measured: only the sites that said yes are counted (so it under-counts), and anyone can post a made-up `id` (so it can also over-count). The project therefore says "sites that declared", never a total of existing sites.

## For people who run a site

- The preview in Settings is built by the same code as the send; a test compares them.
- The journal records `stats.on`, `stats.off` and `stats.send` (never the content or the `id`).
