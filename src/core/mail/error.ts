/**
 * Der Mailweg hat die Mail sicher nicht angenommen (Resend: Fehlerstatus; SMTP: Ablehnung, Anmeldung oder TLS verweigert). Nur dieser Fehler
 * nimmt die Verbuchung des Monatsberichts zurück; ein unklarer Ausgang (Frist, Abbruch, Verbindung weg) ist ein anderer Fehler.
 * `status`: HTTP-Status bzw. SMTP-Antwortcode, 0 ohne Code (TLS). Die Meldung nennt nie Zugangsdaten.
 */
export class MailError extends Error {
  constructor(public readonly status: number, via = `Resend (HTTP ${status})`) {
    super(`Mailversand über ${via} fehlgeschlagen`);
    this.name = 'MailError';
  }
}
