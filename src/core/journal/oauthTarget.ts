import type { Translator } from "@/core/i18n/dictionary";

/**
 * (T-022 part 3) The target of an `oauth.*` journal line, in the reader's language. The lines are written in English by oauth/journal.ts and oauth/flow.ts
 * ("assistant claude.ai, for Camille: connected (level read, ends in 90 days)"); the journal shows "assistant claude.ai, pour Camille · Lecture seule, fin dans 90 jours".
 * Only the shapes written by the core are recognised; anything else (a line written by another version) is shown as it was written. Names come from the row, never
 * from a client: the identity is the one of the allow-list and the person's name was cleaned when the line was written (assistantFor).
 */
const WHO = /^assistant (.+?), for (.+?)(?:: (.*))?$/s;
const LOOPBACK_LABEL = "a program on this computer";

function identityLabel(t: Translator, identity: string): string {
  if (identity === LOOPBACK_LABEL || identity === "loopback") return t("connect.identity.loopback");
  if (identity === "claude.ai") return t("connect.identity.claude");
  if (identity === "chatgpt.com") return t("connect.identity.chatgpt");
  return identity;
}

const LEVELS = new Set(["read", "assistant", "maintenance"]);
const level = (t: Translator, l: string) => (LEVELS.has(l) ? t(`myai.level.${l}`) : l);

/** What happened, after "assistant X, for Y: ". Empty when the sentence of the line already says it. */
function tail(t: Translator, raw: string): string {
  let m: RegExpMatchArray | null;
  if ((m = raw.match(/^connected \(level (\w+), ends in (\d+) days\)$/))) return t("journal.oauth.ends", { level: level(t, m[1]!), days: m[2]! });
  if ((m = raw.match(/^connection approved \(level (\w+), (\d+) days\)$/))) return t("journal.oauth.ends", { level: level(t, m[1]!), days: m[2]! });
  if (/^(connection window open for 10 minutes|connection refused|connection renewed|a used refresh token came back, the access is removed|a code was used twice, the access is removed)$/.test(raw)) return "";
  if (raw === "access removed by the application") return t("journal.oauth.byApp");
  if (raw === "one access token revoked by the application") return t("journal.oauth.oneByApp");
  if (raw === "access removed (sessions cut)") return t("journal.oauth.sessions");
  if (raw === "access removed (right lost)" || raw === "the person may no longer have an assistant, the access is removed") return t("journal.oauth.rightLost");
  return raw;
}

export function describeOAuthTarget(t: Translator, action: string, target: string): string {
  const who = target.match(WHO);
  if (who) {
    const head = t("journal.oauth.who", { assistant: identityLabel(t, who[1]!), person: who[2]! });
    const rest = who[3] ? tail(t, who[3]) : "";
    return rest ? `${head} · ${rest}` : head;
  }
  let m: RegExpMatchArray | null;
  if (action === "oauth.reset" && (m = target.match(/^switched off by (.+); (\d+) access(?:es)? removed, (\d+) applications? forgotten$/s))) return t("journal.oauth.reset", { actor: m[1]!, accesses: m[2]!, clients: m[3]! });
  if (action === "oauth.limit") {
    const which = { "registrations: limit per address reached": "register", "token requests: limit per address reached": "token", "revocations: limit per address reached": "revoke" }[target];
    if (which) return t(`journal.oauth.limit.${which}`);
  }
  if (action === "oauth.token.refused" && (target === "a code that is not valid" || target === "a refresh token that is not valid")) return t(target.startsWith("a code") ? "journal.oauth.refused.code" : "journal.oauth.refused.refresh");
  if (action === "oauth.client.evict" && target.startsWith("too many applications never approved")) return t("journal.oauth.evict");
  if (action === "oauth.client.register" && (m = target.match(/^([^:]+)(?:: (".*"))?$/s))) return [identityLabel(t, m[1]!), m[2]].filter(Boolean).join(" · ");
  return target;
}
