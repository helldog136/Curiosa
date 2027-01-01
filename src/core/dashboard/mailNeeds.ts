/**
 * TABLEAU DE BORD : les modules qui peuvent envoyer des e-mails alors que le site n'a pas de serveur d'envoi réglé.
 *
 * Le cœur ne devine rien : il lit la permission `mail` du manifeste (« le module appelle ctx.api.mail.send ») des modules qui tournent, et `isMailConfigured()`.
 * Un site dont l'e-mail est réglé, ou sans module qui l'utilise, ne donne rien (jamais de carte).
 */
import { localized } from "../modules/types";
import { isMailConfigured } from "../services/mail";

/** Ce qu'il faut d'un module pour le nommer : son identifiant, son nom et ses permissions. */
export type MailNeedModule = { id: string; name: Parameters<typeof localized>[0]; permissions: readonly string[] };

/** Les noms (dans la langue de la personne, sans doublon, triés) des modules qui déclarent la permission « mail ». Pur. */
export function modulesDeclaringMail(manifests: readonly MailNeedModule[], locale: string, defaultLocale: string): string[] {
  const names = new Map<string, string>();
  for (const m of manifests) if (m.permissions.includes("mail")) names.set(m.id, localized(m.name, locale, defaultLocale).trim() || m.id);
  return [...names.values()].sort((a, b) => a.localeCompare(b, locale));
}

/** Les noms des modules actifs qui envoient des e-mails, SEULEMENT quand aucun serveur d'e-mail n'est réglé (sinon : liste vide). */
export async function loadMailNeeds(locale: string, defaultLocale: string, running: () => Promise<readonly MailNeedModule[]> = runningManifests): Promise<string[]> {
  if (await isMailConfigured()) return [];
  return modulesDeclaringMail(await running(), locale, defaultLocale);
}

/** The manifests of the modules that really run (an instance of a loadable module). */
async function runningManifests(): Promise<MailNeedModule[]> {
  const { getActiveInstances } = await import("../modules/registry");
  return (await getActiveInstances()).map((a) => a.mod.manifest);
}
