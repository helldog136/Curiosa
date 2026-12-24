/**
 * RECOGNISING A PROFILE ADDRESS (core 0.6.1): pure, no network or database, tested without a browser.
 *
 * Each network declares in its manifest a `social` block (accepted hosts, address template, example, recognised shapes) that the catalogue copies: the core can therefore
 * recognise "instagram.com/myname" BEFORE the module is installed. `recognizeOne` is the ONLY rule for reading a profile address: a module without code (type "social", a valid
 * `social` block, the `social.link` topic provided) gets its button from the core, which calls this function (modules/socialLink.ts), and the service `ctx.api.social.profile(value)`
 * gives a module with code the same result. A fix here therefore changes every button of every network at the same time.
 * `recognizeSocial` reads a pasted text (one or several addresses) and says, for each piece, which network it is.
 *
 * The data comes from a manifest or from an index read over the network: it is validated here (sizes, regular expressions refused when they look like a risk of runaway
 * computation) and only ever used to recognise: never to run anything.
 */
import { bareHost } from "./host";
import type { SocialSpec } from "./socialSpec";

export type { SocialSpec };

const DEFAULT_HANDLE = /^@?[A-Za-z0-9._-]{1,60}$/;
// Tracking parameters removed from the address: the only list, the core's.
const TRACKING = /^(?:utm_.*|igsh|igshid|si|s|t|fbclid|gclid|ref|ref_src|ref_url|mibextid|share_id|feature|_t|_r|sender_device|is_from_webapp|app)$/i;
const hostIs = (h: string, list: readonly string[]) => list.some((x) => h === x || h.endsWith(`.${x}`));

export type SocialMatch = { url: string; handle: string | null; tag: string | null };

type Compiled = {
  forms: [RegExp, string][];
  shapes: { s: NonNullable<SocialSpec["shapes"]>[number]; host: RegExp | null; path: RegExp }[];
  handle: RegExp;
};
// The expressions of a spec are compiled ONCE per spec object (a manifest block lives as long as its module is loaded), not at every call. Same expressions, same flags as before.
const compiled = new WeakMap<SocialSpec, Compiled>();
function compile(spec: SocialSpec): Compiled {
  let c = compiled.get(spec);
  if (!c) {
    c = {
      forms: (spec.forms ?? []).map(([form, url]) => [new RegExp(form), url]),
      shapes: (spec.shapes ?? []).map((s) => ({ s, host: s.host ? new RegExp(s.host, "i") : null, path: new RegExp(s.re) })),
      handle: spec.handle ? new RegExp(spec.handle) : DEFAULT_HANDLE,
    };
    compiled.set(spec, c);
  }
  return c;
}

/** What the button would show for this text, or `null` (empty, malformed, from another site). The only rule for reading a profile address (see the header of this file). */
export function recognizeOne(spec: SocialSpec, input: string): SocialMatch | null {
  const aliases = spec.aliases ?? [];
  const c = compile(spec);
  let v = String(input ?? "").trim().replace(/^<(.*)>$/s, "$1").replace(/^["'“«‘]+|["'”»’]+$/g, "").trim();
  if (!v || /\s/.test(v) || v.length > 300) return null;
  if (spec.fediverse) { const m = /^@?([A-Za-z0-9_.-]{1,60})@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)$/.exec(v); if (m) v = `https://${m[2]}/@${m[1]}`; }
  for (const [form, url] of c.forms) { const m = form.exec(v); if (m) { v = url.replace("{1}", m[1] ?? ""); break; } }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) {
    const first = bareHost(v.split(/[/?#]/)[0] ?? "");
    const known = spec.hosts ? [...spec.hosts, ...aliases.map((a) => a[0])] : null;
    if (first.includes(".") && (known ? hostIs(first, known) : /^[^/]+\/(?:@|users\/)/.test(v))) v = `https://${v}`;
  }
  if (/^https:\/\//i.test(v)) {
    let u: URL;
    try { u = new URL(v); } catch { return null; }
    if (u.protocol !== "https:" || u.username || u.password) return null;
    let h = bareHost(u.hostname);
    for (const [short, real] of aliases) if (hostIs(h, [short])) { h = real.replace(/^www\./, ""); u.hostname = real; break; }
    if (spec.hosts && !hostIs(h, spec.hosts)) return null;
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    u.hash = "";
    for (const { s, host, path } of c.shapes) {
      const hm = host ? host.exec(h) : null;
      if (host && !hm) continue;
      if (s.handle && !s.fromHost && spec.hosts && !spec.hosts.includes(h)) continue;   // a subdomain (gist.github.com) keeps its address
      const pm = path.exec(u.pathname);
      const name = pm && (s.fromHost ? hm?.[1] : pm[1]);
      if (!name) continue;
      const handle = s.handle ? name : null;
      const model = s.template ?? (handle ? spec.template : null);
      return { url: model ? model.replace("{h}", encodeURIComponent(name)) : u.href, handle, tag: `${s.handle ? spec.tag ?? "" : s.prefix ?? ""}${name}${s.withHost ? `@${h}` : ""}` };
    }
    return spec.hosts ? { url: u.href, handle: null, tag: null } : null;
  }
  if (!spec.template || !c.handle.test(v)) return null;
  const handle = v.replace(/^@/, "");
  return { url: spec.template.replace("{h}", encodeURIComponent(handle)), handle, tag: (spec.tag ?? "") + handle };
}

/** The button text, the same however the address was pasted. */
export const buttonLabel = (spec: Pick<SocialSpec, "name">, m: SocialMatch): string => (m.tag ? `${spec.name} · ${m.tag}` : spec.name);

export type SocialSource = { id: string; spec: SocialSpec };
export type Recognized =
  /** An address that designates a single network. */
  | { kind: "match"; text: string; id: string; name: string; icon: string | null; url: string; label: string; handle: string | null }
  /** A bare name ("@myname"): several networks are possible, to choose from. */
  | { kind: "ambiguous"; text: string; choices: { id: string; name: string; icon: string | null; url: string; label: string }[] }
  /** Neither recognised nor choosable. */
  | { kind: "unknown"; text: string };

/** The pieces of a pasted text: one address per line, or separated by spaces, commas or semicolons; no duplicates, 30 at most. */
export function splitAddresses(text: string): string[] {
  const out: string[] = [];
  for (const part of String(text ?? "").split(/[\s,;|]+/)) {
    const t = part.trim();
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 30) break;
  }
  return out;
}

/**
 * Reads what the person pasted. For each piece: the recognised network (an address), several choices (a bare name that would fit several networks), or "not recognised".
 * A full address (with a site) only ever designates one network; a bare name offers every network that accepts it.
 */
export function recognizeSocial(text: string, allSources: readonly SocialSource[]): Recognized[] {
  const out: Recognized[] = [];
  const sources = allSources.filter((s) => s.spec.detect !== false);   // `detect: false`: a network that is only added by hand, never guessed from an address
  for (const piece of splitAddresses(text)) {
    const all = sources.flatMap((s) => { const m = recognizeOne(s.spec, piece); return m ? [{ s, m }] : []; });
    // A federated network (any server, like Mastodon) recognises every "/@name" address: if a network exists whose site IS the address's, that one wins.
    const hits = all.some((h) => h.s.spec.hosts) ? all.filter((h) => h.s.spec.hosts) : all;
    const view = ({ s, m }: { s: SocialSource; m: SocialMatch }) => ({ id: s.id, name: s.spec.name, icon: s.spec.icon ?? null, url: m.url, label: buttonLabel(s.spec, m) });
    if (hits.length === 0) out.push({ kind: "unknown", text: piece });
    else if (hits.length === 1) out.push({ kind: "match", text: piece, ...view(hits[0]!), handle: hits[0]!.m.handle });
    else {
      // Several networks accept it: for a bare name the person chooses; an address (with a site) should designate only one.
      const bare = !/[./]/.test(piece);
      out.push(bare ? { kind: "ambiguous", text: piece, choices: hits.map(view) } : { kind: "match", text: piece, ...view(hits[0]!), handle: hits[0]!.m.handle });
    }
  }
  return out;
}

/** The networks the catalogue can recognise (those whose index entry carries a `social` block). */
export function socialSourcesOf(entries: readonly { id: string; social?: SocialSpec }[]): SocialSource[] {
  return entries.flatMap((e) => (e.social ? [{ id: e.id, spec: e.social }] : []));
}
