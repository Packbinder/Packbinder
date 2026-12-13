import type { Config } from '../config';
import { MailError } from './error';
import { createSmtpMailer } from './smtp';
import type { SendMail } from './types';

export { MailError };

// Genau ein Mailweg (Spec SMTP §2.2): SMTP, wenn `SMTP_URL` gesetzt ist, sonst Resend mit dem Schlüssel des Betreibers; ohne beide keine
// Mails (Spec §9). Zugangsdaten stehen nie in einer Meldung.
export function createMailer(config: Config, fetchImpl: typeof fetch = fetch): SendMail | null {
  const { resendApiKey: key, mailFrom: from, smtp } = config;
  if (!from) return null;
  if (smtp) return createSmtpMailer(smtp, from);
  if (!key) return null;
  return async ({ to, subject, text, idempotencyKey, signal }) => {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      body: JSON.stringify({ from, to: [to], subject, text }),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) throw new MailError(res.status);
  };
}
