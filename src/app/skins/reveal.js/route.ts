import { REVEAL_SCRIPT } from "@/core/motionConfig";

/**
 * `/skins/reveal.js` : the small core script that reveals blocks while the visitor scrolls (docs/SITE-MOTION.md). Same origin, static, no cookie.
 * The address carries a fingerprint (`?v=…`): the browser may keep it for good.
 */
export function GET(): Response {
  return new Response(REVEAL_SCRIPT, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
