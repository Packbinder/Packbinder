import { createHmac } from 'node:crypto';
import { getRuntime } from '../runtime';
import { resolveAuthSecret } from './secret';

// Kontokennung für Formularentwürfe im Browser (Nachbesserung PR #38): HMAC über die Nutzer-ID mit dem Geheimnis der
// Instanz. Sie enthält die ID nicht und lässt sich ohne das Geheimnis nicht berechnen; ein Entwurf gilt nur für sie.
export function formScopeFor(secret: string, userId: string): string {
  return createHmac('sha256', secret).update(`form-scope:${userId}`).digest('hex').slice(0, 32);
}

export async function formScope(userId: string): Promise<string> {
  return formScopeFor(await resolveAuthSecret(getRuntime().config), userId);
}
