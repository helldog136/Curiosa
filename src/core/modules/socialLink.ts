/**
 * THE `social.link` BUTTON OF A NETWORK MODULE WITHOUT CODE (core after 0.65.0).
 *
 * A social network module (Instagram, Bluesky…) used to carry a generated `main` file whose only job was to read the pasted profile address and answer the `social.link` topic
 * with one button. The reading rule is the core's (`recognizeOne`, socialRecognize.ts): the module now only declares it in its manifest.
 *
 *  - `withSocialLink(manifest, def)`: when the manifest provides `social.link`, carries a valid `social` block and the module's own code does NOT export `social.link`, the core
 *    sets that export itself. The module's own export always wins (older versions of a network module, third-party modules). Same button as the generated code gave: `{ label, url, icon }`.
 *  - `socialProfile(spec, value)`: what `ctx.api.social.profile(value)` answers (the same function, for the modules that keep code, for instance to read their own account for statistics).
 *
 * The module stays an installable module (same id, catalogue entry, settings, instances, removal): only its code goes away. Nothing here is a network list.
 */
import { buttonLabel, recognizeOne, type SocialMatch, type SocialSpec } from "../socialRecognize";
import type { ParsedManifest } from "./manifest";
import type { ModuleContext, ModuleDefinition } from "./types";

export const SOCIAL_LINK_TOPIC = "social.link";
/** The setting that holds the profile address in every network module. */
export const PROFILE_SETTING = "profile";

/** Does this manifest announce the `social.link` topic? */
export const providesSocialLink = (manifest: Pick<ParsedManifest, "provides">): boolean => (manifest.provides ?? []).some((p) => p.topic === SOCIAL_LINK_TOPIC);

/** `{ url, handle, tag }` for a pasted profile address, read with the `social` block of the manifest; `null` when it is empty, malformed, from another site or when there is no block. Never throws. */
export function socialProfile(spec: SocialSpec | undefined, value: unknown): SocialMatch | null {
  if (!spec) return null;
  try { return recognizeOne(spec, String(value ?? "")); } catch { return null; }
}

/** The export the core gives a network module without a `social.link` export of its own: one button when the profile setting reads as an address of this network, none otherwise. */
export function socialLinkExport(manifest: Pick<ParsedManifest, "id">, spec: SocialSpec): NonNullable<ModuleDefinition["exports"]>[string] {
  return (ctx: ModuleContext) => {
    const m = recognizeOne(spec, String(ctx.setting(PROFILE_SETTING) ?? ""));
    return m ? [{ label: buttonLabel(spec, m), url: m.url, icon: spec.icon ?? manifest.id }] : [];
  };
}

/**
 * The definition to serve for a module: the one the module's code gave (or `{}` without code), plus the core's `social.link` export when the module needs it.
 * Returns `def` itself when nothing is added.
 */
export function withSocialLink(manifest: Pick<ParsedManifest, "id" | "provides" | "social">, def: ModuleDefinition): ModuleDefinition {
  if (!manifest.social || !providesSocialLink(manifest) || def.exports?.[SOCIAL_LINK_TOPIC]) return def;
  return { ...def, exports: { ...def.exports, [SOCIAL_LINK_TOPIC]: socialLinkExport(manifest, manifest.social) } };
}
