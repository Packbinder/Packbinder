import { createTransport } from 'nodemailer';
import { smtpServer, type SmtpConfig } from '../config';
import { MailError } from './error';
import type { SendMail } from './types';

/**
 * Feste Fristen in ms (Spec SMTP §2.2), damit ein hängender Server den Job nicht aufhält. `socket` begrenzt nur Funkstille; `total` begrenzt
 * jeden Versand als Ganzes, auch ohne Signal des Aufrufers (ein Server mit fortlaufenden Teilantworten ist nie still, Gegenlesen PR #133).
 */
const TIMEOUTS = { connection: 10_000, greeting: 10_000, socket: 20_000, total: 30_000 };
/** Codes von nodemailer, bei denen der Server die Mail sicher nicht angenommen hat: TLS, Anmeldung, Umschlag. */
const REFUSED = new Set(['ETLS', 'EAUTH', 'ENOAUTH', 'EENVELOPE']);
/** Zertifikats- und Handshake-Fehler von Node bei `smtps://` (nodemailer meldet sie als `ESOCKET` mit `originalCode`). */
const TLS_FAILURE = /^(ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$|UNABLE_TO_)/;

/**
 * SMTP-Weg hinter `SendMail` (Spec SMTP §2.2): nur die geprüften Felder aus der Konfiguration, nie die URL. Zertifikatsprüfung immer an,
 * kein Pool, je Mail eine Verbindung. `test` nur für Tests: Vertrauensanker des lokalen Testservers und kurze Fristen.
 */
export function createSmtpMailer(smtp: SmtpConfig, from: string, test: { ca?: string | Buffer; timeouts?: typeof TIMEOUTS } = {}): SendMail {
  const timeouts = test.timeouts ?? TIMEOUTS;
  const where = smtpServer(smtp);
  const transport = createTransport({
    host: smtp.host, port: smtp.port, secure: smtp.secure, requireTLS: smtp.requireTLS, ignoreTLS: !smtp.secure && !smtp.requireTLS,
    ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.pass ?? '' } } : {}),
    connectionTimeout: timeouts.connection, greetingTimeout: timeouts.greeting, socketTimeout: timeouts.socket,
    tls: { rejectUnauthorized: true, ...(test.ca ? { ca: test.ca } : {}) },
    pool: false, logger: false, debug: false,
  });
  return async ({ to, subject, text, idempotencyKey, signal }) => {
    try {
      await transport.sendMail({
        from, to: { name: '', address: to }, subject, text,
        // SMTP kennt keinen Idempotenzschlüssel; „höchstens einmal“ hängt am Verbuchen vor dem Senden (Spec Monatsbericht §2.2).
        ...(idempotencyKey ? { headers: { 'X-Packbinder-Idempotency-Key': idempotencyKey } } : {}),
        // Gesamtfrist immer, mit dem Signal des Aufrufers kombiniert; bei Ablauf schließt nodemailer die Verbindung (Ausgang unklar).
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeouts.total)]) : AbortSignal.timeout(timeouts.total),
      });
    } catch (error) {
      throw classify(error, where);
    }
  };
}

/** Ablehnung → `MailError` (sicher nicht angenommen); sonst unklarer Ausgang. Beide Meldungen nennen nur Host, Port und Code. */
function classify(error: unknown, where: string): Error {
  const { code, responseCode, originalCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown; originalCode?: unknown };
  const status = typeof responseCode === 'number' ? responseCode : 0;
  if (status >= 400 || REFUSED.has(String(code)) || (code === 'ESOCKET' && TLS_FAILURE.test(String(originalCode ?? '')))) {
    return new MailError(status, `SMTP (${where}${status ? `, Antwort ${status}` : `, ${String(code)}`})`);
  }
  return new Error(`Mailversand über SMTP (${where}) ohne klaren Ausgang (${typeof code === 'string' ? code : 'unbekannt'})`);
}
