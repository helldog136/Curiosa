/**
 * Le journal d'audit enregistre des codes techniques (`user.2fa.reset`). Cette liste dit lesquels on sait écrire en langage courant
 * (clé de traduction `audit.action.<code>`) ; pour les autres (action d'un module, outil MCP…), on retombe sur une phrase générique, puis sur le code.
 */
export const AUDIT_ACTIONS = [
  "invite.create", "invite.resend", "invite.revoke", "invite.accept", "invite.expire", "invite.denied", "user.suspend", "user.reactivate", "password.reset.request", "password.reset.done",
  "login", "login.recovery", "login.passkey", "login.locked", "ratelimit.locked", "setup.completed",
  "user.create", "user.delete", "user.role", "user.roles", "role.create", "role.update", "role.duplicate", "role.delete", "access.denied", "user.password", "user.password.reset", "user.password.chosen", "user.unlock", "user.sessions.revoke",
  "user.2fa.enable", "user.2fa.disable", "user.2fa.reset", "user.2fa.codes", "user.passkey.add", "user.passkey.remove",
  "security.2fa.require", "security.2fa.optional",
  "entry.create", "entry.update", "entry.delete", "entry.deleteTranslation", "entry.publish", "entry.unpublish", "entry.meta.update",
  "home.update", "navigation.update", "settings.update", "settings.search", "settings.sound", "settings.mail", "settings.rawg", "settings.rawg.import", "rawg.handover", "rawg.fix", "rawg.fix.forget", "rawg.fix.forgetAll", "redirect.create", "redirect.update", "redirect.reactivate", "redirect.delete", "redirect.toggle", "redirect.managed.create", "redirect.managed.update", "redirect.managed.remove",
  "module.install", "module.install.custom", "module.update", "module.uninstall", "module.install.auto", "module.install.suggested", "module.uninstall.auto", "module.keep.auto", "module.seed", "module.enable", "module.disable", "module.uninstall.keep", "module.uninstall.erase", "module.restore", "module.legacy.off", "module.legacy.convert", "module.legacy.clear", "core.legacy.sweep", "core.legacy.copy.delete", "core.legacy.copy.refused", "module.source.add", "module.source.remove",
  "instance.create", "instance.setup", "instance.delete", "instance.retire", "instance.restore", "instance.legacy.off", "retired.erase", "instance.update", "instance.settings", "instance.sources", "service.routing",
  "backup.create", "backup.restore", "autobackup.on", "autobackup.off", "autobackup.options", "autobackup.passphrase", "autobackup.sent", "autobackup.failed",
  "update.start", "update.auto.on", "update.auto.off", "update.channel.rc", "update.channel.stable",
  "mcp.enable", "mcp.disable", "mcp.token.create", "mcp.token.revoke", "mcp.personal.create", "mcp.personal.revoke", "mcp.personal.pause", "mcp.personal.resume", "mcp.personal.rights", "mcp.personal.inert", "mcp.personal.policy", "mcp.personal.approval", "mcp.token.url.on", "mcp.token.url.off", "mcp.grant.on", "mcp.grant.off", "mcp.grants.defaults", "mcp.grants.none", "mcp.grants.apply", "mcp.fullpowers.on", "mcp.fullpowers.off", "mcp.fullpowers.action", "mcp.fullpowers.cleared", "mcp.categories.ack", "mcp.areas.convert", "mcp.areas.set", "mcp.areas.exception",
  "mcp.maintenance.request", "mcp.maintenance.approve", "mcp.maintenance.deny", "mcp.maintenance.mode", "mcp.maintenance.notify",
  "mcp.maintenance.module_install", "mcp.maintenance.module_configure", "mcp.maintenance.module_configure_advanced",
  "source.add", "source.remove", "source.carried", "module.tag.changed", "skin.install", "skin.update", "skin.remove", "skin.refused", "skin.activate", "skin.reset", "skin.undo", "skin.options", "skin.custom", "appearance.update", "motion.update", "appearance.font.add", "appearance.font.remove",
  "content.check", "media.upload", "media.import", "media.alt", "mcp.trusted.add", "mcp.trusted.remove", "mcp.limits.reset", "mcp.limits.set", "mcp.limits.lift", "mcp.limits.lift.stop", "mcp.media.quota.reset",
  "oauth.enable", "oauth.client.register", "oauth.client.evict", "oauth.limit", "oauth.token.refused", "oauth.revoke", "oauth.reset",
  "oauth.arm", "oauth.approve", "oauth.refuse", "oauth.grant", "oauth.refresh", "oauth.refresh.reuse", "oauth.code.replay",
  "mail.sent", "file.claim", "file.remove", "file.erase",
  "setting.fromText", "overlay.create", "overlay.update", "overlay.rename", "overlay.duplicate", "overlay.delete", "overlay.activate", "overlay.deactivate", "overlay.secret", "overlay.test.start", "overlay.test.extend", "overlay.test.stop", "stats.on", "stats.off", "stats.send", "overlay.restore",
  "module.reinstall", "overlay.skin", "overlay.skin.context", "overlay.skin.context.on", "overlay.skin.context.off", "overlay.skin.rule", "overlay.skin.rule.remove", "social.move", "social.show", "social.hide", "file.upload", "core.legacy.keep", "core.legacy.keep.undo", "git.access.failed", "git.access.set", "git.access.remove",
] as const;

const KNOWN = new Set<string>(AUDIT_ACTIONS);

/** Clé de traduction qui décrit cette action en langage courant, ou null si on ne la connaît pas (afficher alors le code tel quel). */
export function auditLabelKey(action: string): string | null {
  if (KNOWN.has(action)) return `audit.action.${action}`;
  if (/^module\.[^.]+\.[^.]+/.test(action)) return "audit.action.module.custom"; // action d'un module : `module.<instance>.<action>`
  if (action.startsWith("mcp.maintenance.")) return "audit.action.mcp.maintenance.tool"; // outil de maintenance appelé par une IA (ou approuvé par un humain) : `mcp.maintenance.<outil>`
  if (action.startsWith("mcp.")) return "audit.action.mcp.tool"; // outil MCP appelé par un assistant : `mcp.<outil>`
  return null;
}
