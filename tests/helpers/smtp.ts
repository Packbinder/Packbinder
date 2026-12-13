import { readFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { SMTPServer } from 'smtp-server';

// Lokaler SMTP-Testserver (Spec SMTP §4 Abnahme 2): nur auf 127.0.0.1, nie ein echter Server. Das Zertifikat ist synthetisch und
// selbstsigniert (localhost, 127.0.0.1); vertraut wird ihm nur, wo ein Test es ausdrücklich als `ca` übergibt.
export const TEST_TLS = {
  key: readFileSync(new URL('../fixtures/smtp-tls/test.key', import.meta.url)),
  cert: readFileSync(new URL('../fixtures/smtp-tls/test.crt', import.meta.url)),
};

/** Wie `SentMail` beim Fake-Resend, dazu Kopfzeilen und ob die Sitzung verschlüsselt war. */
export type SmtpMail = { from: string; to: string[]; subject: string; text: string; headers: Record<string, string>; secure: boolean; user: string | null };
/**
 * Antwort des Servers auf DATA: Ablehnung mit Code, nie antworten (`hang`) oder die Verbindung nach DATA kappen (`drop`, nur mit `tls: 'plain'`:
 * einen TLS-Socket von unten zu kappen, lässt Node abstürzen).
 */
export type DataAnswer = { code: number; message: string } | 'hang' | 'drop' | undefined;

export async function fakeSmtp(opts: {
  /** `starttls` (Standard): Klartext mit STARTTLS; `implicit`: TLS von Anfang an (smtps); `plain`: kein STARTTLS angeboten. */
  tls?: 'starttls' | 'implicit' | 'plain';
  auth?: { user: string; pass: string };
  onData?: (mail: SmtpMail) => DataAnswer;
} = {}) {
  const mails: SmtpMail[] = [];
  const sockets = new Set<Socket>();
  const tls = opts.tls ?? 'starttls';
  const server = new SMTPServer({
    secure: tls === 'implicit',
    hideSTARTTLS: tls === 'plain',
    ...(tls === 'plain' ? {} : TEST_TLS),
    authOptional: !opts.auth,
    allowInsecureAuth: tls === 'plain',
    disabledCommands: opts.auth ? [] : ['AUTH'],
    logger: false,
    // Offene Verbindungen schließt `close` nach dieser Frist selbst, über den obersten Socket (ein TLS-Socket von unten gekappt, mitten im
    // Handshake, beendet Node mit SIGSEGV; so auch der Hinweis in smtp-server).
    closeTimeout: 300,
    onConnect(session, callback) { callback(); },
    onAuth(auth, _session, callback) {
      if (opts.auth && auth.username === opts.auth.user && auth.password === opts.auth.pass) return callback(null, { user: auth.username });
      return callback(Object.assign(new Error('Anmeldung abgelehnt'), { responseCode: 535 }));
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        const mail = parseMail(Buffer.concat(chunks), session.envelope.rcptTo.map(r => r.address), session.secure, typeof session.user === 'string' ? session.user : null);
        const answer = opts.onData?.(mail);
        if (answer === 'hang') return;
        if (answer === 'drop') { if (tls !== 'plain') throw new Error('drop nur ohne TLS'); for (const socket of sockets) socket.destroy(); return; }
        if (answer) return callback(Object.assign(new Error(answer.message), { responseCode: answer.code }));
        mails.push(mail);
        callback();
      });
    },
  });
  // Ein abgelehnter TLS-Handshake des Clients ist hier gewollt; unbehandelt beendete er den Testprozess.
  server.on('error', () => undefined);
  server.server.on('connection', (socket: Socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.server.address() as AddressInfo).port;
  return {
    port,
    mails,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  };
}

/** Nimmt Verbindungen an und schweigt: kein Gruß, keine Antwort (hängender Server). */
export async function silentServer() {
  const sockets = new Set<Socket>();
  const server: Server = createServer(socket => { sockets.add(socket); socket.on('error', () => undefined); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: () => { for (const socket of sockets) socket.destroy(); return new Promise<void>(resolve => server.close(() => resolve())); },
  };
}

/**
 * Klartext-SMTP von Hand, das nach DATA nie fertig antwortet, aber alle 100 ms eine Teilzeile (`250-…`) schickt: Die Verbindung ist nie
 * still, eine Frist für Funkstille greift also nicht (Gegenlesen PR #133). `closed`: Zahl der Verbindungen, die der Client beendet hat.
 */
export async function drippingServer() {
  const sockets = new Set<Socket>();
  const state = { closed: 0 };
  const server: Server = createServer(socket => {
    sockets.add(socket);
    let timer: NodeJS.Timeout | undefined;
    let data = false; let buffer = '';
    socket.on('error', () => undefined);
    socket.on('close', () => { clearInterval(timer); sockets.delete(socket); state.closed++; });
    socket.write('220 localhost ESMTP\r\n');
    socket.on('data', chunk => {
      buffer += chunk.toString('latin1');
      if (data) {
        if (!buffer.includes('\r\n.\r\n')) return;
        timer = setInterval(() => socket.write('250-noch nicht fertig\r\n'), 100);
        buffer = ''; data = false; return;
      }
      let end;
      while ((end = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, end).toUpperCase(); buffer = buffer.slice(end + 2);
        if (line.startsWith('EHLO')) socket.write('250 localhost\r\n');
        else if (line.startsWith('DATA')) { data = true; socket.write('354 los\r\n'); return; }
        else if (line.startsWith('QUIT')) { socket.end('221 tschüss\r\n'); return; }
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    state,
    close: () => { for (const socket of sockets) socket.destroy(); return new Promise<void>(resolve => server.close(() => resolve())); },
  };
}

// Kleiner Leser nur für die Mails von nodemailer: Kopfzeilen, Betreff nach RFC 2047, Text in quoted-printable, base64 oder 7/8bit.
function parseMail(raw: Buffer, to: string[], secure: boolean, user: string | null): SmtpMail {
  const source = raw.toString('latin1');
  const split = source.indexOf('\r\n\r\n');
  const head = source.slice(0, split).replace(/\r\n[ \t]+/g, ' ');
  const headers: Record<string, string> = {};
  for (const line of head.split('\r\n')) {
    const colon = line.indexOf(':');
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  const body = source.slice(split + 4);
  const encoding = (headers['content-transfer-encoding'] ?? '7bit').toLowerCase();
  const bytes = encoding === 'quoted-printable' ? quotedPrintable(body) : encoding === 'base64' ? Buffer.from(body, 'base64') : Buffer.from(body, 'latin1');
  return { from: decodeWords(headers.from ?? ''), to, subject: decodeWords(headers.subject ?? ''), text: bytes.toString('utf8').replace(/\r\n/g, '\n').replace(/\n$/, ''), headers, secure, user };
}
function quotedPrintable(text: string): Buffer {
  const soft = text.replace(/=\r\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < soft.length; i++) {
    if (soft[i] === '=' && /^[0-9A-F]{2}$/i.test(soft.slice(i + 1, i + 3))) { bytes.push(parseInt(soft.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(soft.charCodeAt(i));
  }
  return Buffer.from(bytes);
}
function decodeWords(value: string): string {
  return value.replace(/\?=\s+=\?/g, '?==?').replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, kind: string, data: string) =>
    (kind.toLowerCase() === 'b' ? Buffer.from(data, 'base64') : quotedPrintable(data.replace(/_/g, ' '))).toString('utf8'));
}
