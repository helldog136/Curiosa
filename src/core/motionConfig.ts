import { createHash } from "node:crypto";
import type { CSSProperties } from "react";

/**
 * SITE ANIMATIONS (core 0.54.0): the setting and the small script that reveals blocks while the visitor scrolls. Pure (no database): used by the admin form,
 * the public layout, the server components that mark what may be revealed, and the tests. Documented in docs/SITE-MOTION.md.
 *
 * Three levels. A missing or damaged value is "none": a site that existed before this setting looks exactly as it did. A NEW site gets "soft" from the setup wizard.
 */
export const MOTION_KEY = "site.motion";
export const MOTION_LEVELS = ["none", "soft", "full"] as const;
export type MotionLevel = (typeof MOTION_LEVELS)[number];
/** Existing sites (and any unreadable stored value). */
export const MOTION_DEFAULT: MotionLevel = "none";
/** What the setup wizard writes for a new site. */
export const MOTION_NEW_SITE: MotionLevel = "soft";

export const isMotionLevel = (v: unknown): v is MotionLevel => (MOTION_LEVELS as readonly unknown[]).includes(v);

/** The stored value (anything, possibly damaged by hand or restored from an older backup) as a safe level. */
export function normalizeMotion(raw: unknown): MotionLevel {
  return isMotionLevel(raw) ? raw : MOTION_DEFAULT;
}

/** At most this many siblings are staggered ("full" level only): the fifth card and the next ones start with the fourth. */
export const REVEAL_STAGGER_MAX = 4;

/**
 * The attributes the server puts on something that may be revealed. Nothing is hidden by them alone: the CSS hides an element only once the script below
 * has installed its observers and set `data-motion-js` on <html>. `index` is the position among siblings of one block (the stagger of the "full" level).
 */
export function revealAttrs(index = 0): { "data-reveal": string; style?: CSSProperties } {
  return index > 0 ? { "data-reveal": "", style: { "--rv-i": Math.min(index, REVEAL_STAGGER_MAX) } as CSSProperties } : { "data-reveal": "" };
}

/**
 * The REVEAL SCRIPT, served by `/skins/reveal.js` (same origin, never inline: compatible with a strict `script-src 'self'`). No dependency, about 1 KB (it only uses what a browser with IntersectionObserver has).
 * Loaded at the END of <body> (the elements must exist), without `defer` or `async`.
 *
 * Order matters (docs/SITE-MOTION.md):
 *  1. nothing happens without IntersectionObserver, or when the visitor asked for less motion (the layout only loads the script when the level is not "none");
 *  2. what is already on screen is marked shown WITHOUT animation (no flash), the rest is observed (once, threshold 10 %, 8 % off the bottom edge);
 *  3. focus, a `#anchor` (`:target`) and anything added later by the page are handled: on screen = shown at once, below = observed like the rest;
 *  4. a safety timer shows everything if the observer never answered, or if nothing was revealed although the page scrolled;
 *  5. ONLY THEN `data-motion-js` is set (the CSS hides elements only from that moment), inside try/catch: any error before it leaves everything visible.
 * State lives in the `data-in` attribute ("0" = waiting, "" = animate now, "1" = shown at once); React never rewrites an attribute it does not own, unlike a class.
 */
export const REVEAL_SCRIPT = `(()=>{var d=document,r=d.documentElement,w=window,q="[data-reveal]",s,n,o,
on=(e,k=1)=>e.setAttribute("data-in",k),
pend=()=>d.querySelectorAll(q+":not([data-in])").forEach(e=>{var b=e.getBoundingClientRect();b.bottom>0&&b.top<w.innerHeight?on(e):(on(e,0),o.observe(e))}),
up=e=>{for(;e&&e!==r;e=e.parentNode)e.matches&&e.matches(q)&&on(e)},
h=()=>up(d.querySelector(":target"));
try{if(!w.IntersectionObserver||w.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
o=new IntersectionObserver(a=>{s=1;a.forEach(e=>{if(e.isIntersecting){o.unobserve(e.target);n=1;e.target.getAttribute("data-in")==0&&on(e.target,"")}})},{threshold:.1,rootMargin:"0px 0px -8% 0px"});
pend();d.addEventListener("focusin",e=>up(e.target));w.addEventListener("hashchange",h);h();
new MutationObserver(pend).observe(d.body,{childList:true,subtree:true});
setTimeout(()=>{if(!s||w.scrollY>0&&!n)d.querySelectorAll(q).forEach(e=>on(e))},2500);
r.setAttribute("data-motion-js","")}catch(x){}
})();
`;

export const REVEAL_SCRIPT_PATH = "/skins/reveal.js";
/** Fingerprint of the script: changes when the script changes, so `?v=…` breaks the immutable cache. */
export const REVEAL_SCRIPT_VERSION = createHash("sha256").update(REVEAL_SCRIPT).digest("hex").slice(0, 10);
export const REVEAL_SCRIPT_URL = `${REVEAL_SCRIPT_PATH}?v=${REVEAL_SCRIPT_VERSION}`;
