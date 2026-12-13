# Konten und Nutzertrennung

Verbindliche Detailregeln zur [Landkarte](../../AGENTS.md). Pfade im Text gelten ab Repo-Wurzel.

## Konten und Nutzertrennung (ab M2)

- Better Auth (E-Mail + Passwort und Passkey) unter `/api/auth`, **ohne Plugin `admin`**. Rollen `admin`/`user`;
  Admin-Aktionen sind eigene Server-Funktionen in `src/core/auth/admin.ts`, nie über den Auth-Catch-all.
  Nach Änderungen an Feldern in `src/core/auth/fields.ts`: `pnpm auth:schema` (Schema und Migration).
- Zählende Regeln (erstes Konto Admin, letzter Admin, Stundengrenze) und jede Anmeldung bzw. jeder
  Passwortwechsel laufen in `withCritical` (`src/core/auth/critical.ts`). Better Auths Hooks weisen
  Konto- und Sitzungsanlage außerhalb ab; Server-Code nutzt `signUpServer` und `signInServer`.
- **Passwörter:** mindestens zwölf Zeichen für neue und geänderte (`minPasswordLength` in `fields.ts`, der Admin-Weg liest denselben Wert). Bei der Anmeldung prüft Better Auth die Länge nicht, bestehende kürzere bleiben gültig.
- **Erlaubte Endpunkte:** Über HTTP erreichbar sind nur die Better-Auth-Endpunkte der Liste `AUTH_HTTP_ENDPOINTS` in `auth.ts` mit ihrer Methode (`get-session` GET; `sign-up/email`, `sign-in/email`, `sign-out`, `request-password-reset`, `reset-password`, `change-password` POST); die Route antwortet sonst 404, und `disabledPaths` schaltet die übrigen bekannten ab (`AUTH_DISABLED_PATHS`, darunter `verify-password` und `update-user`). Ein Gate verlangt, dass jeder Pfad aus `auth.api` auf genau einer Liste steht (`src/core/auth/endpoints.test.ts`). `image` verwerfen die Hooks bei Anlage und Änderung.
- **Registrierung und Mailnachweis:** Öffnen nur mit Mailweg (`mailConfigured` in `config.ts`: `RESEND_API_KEY` oder `SMTP_URL`, dazu `MAIL_FROM`), andernfalls effektiv geschlossen und beim Öffnen `MAIL_REQUIRED`; Einrichtung und Verwaltung zeigen einen gesperrten Schalter. Öffentliche HTTP- und Action-Antwort bei erfolgreicher Verarbeitung immer `{ ok: true }`, auch für Dubletten; Eingabeprüfung vor der Adresssuche. Neue Konten bleiben ohne Sitzung bis zur Bestätigung. Erstkonto ohne Mailnachweis bestätigt und direkt angemeldet; Migration `0031_email_verification` bestätigt bestehende Konten. [Betrieb](../betrieb/registrierung.md).
- **Einrichtungscode** (Spec Erster Start §2, <a id="einrichtungscode-spec-erster-start"></a>): Nur `src/core/auth/setup-code.ts` erzeugt, liest,
  prüft und löscht `DATA_DIR/setup-code` (12 Zeichen ohne I, O, 0, 1, Vierergruppen, `crypto.randomInt`, Datei 0600 mit `flag: 'wx'`). `startRuntime`
  legt ihn nach `removeOrphanUsers` an, wenn `user` leer ist, und schreibt bei jedem solchen Start die Logzeile; mit Konten löscht es eine alte Datei.
  Eine nicht lesbare oder ungültige Datei bricht den Start ab (`SetupCodeUnreadableError`). Öffentlich registrieren genau zwei Wege: die Server Action
  `register` (Feld `setupCode`, `signUpServer(body, { public: true, setupCode })`) und `POST /api/auth/sign-up/email` (`signUpRequest`, Kopfzeile
  `X-Setup-Code`, setzt `public` immer). Interne Aufrufe von `signUpServer` (Tests, Proben, E2E-Testdaten) bleiben ohne Code. Auf leerer Instanz prüft
  der Abschnitt den Code verbindlich im Hook `user.create.before`, zusätzlich in Better Auths `before`-Middleware für `/sign-up/email` (einen Fehler
  aus dem Datenbank-Hook beantwortet Better Auth mit einer Schein-Registrierung ohne Konto) und vorab in `admitSignUp` vor dem Hashen; sonst
  `SETUP_CODE_INVALID` (403). Gleichzeitige Versuche mit gültigem Code ergeben einen Admin, der zweite trifft auf ein Konto. Verbraucht wird der Code erst
  nach der vollständig gelungenen Registrierung im Abschnitt, nie im Hook `after` und nie nach `compensate`; scheitert das Löschen, nur eine Warnung.
  Gate: `endpoints.test.ts` (jeder `signUpServer`-Aufruf unter `src/app` mit `public: true`). Tests: `setup-code.test.ts`, `policy.test.ts`.
- **Registrierung geschlossen:** Bei nicht leerer Instanz antwortet `/sign-up/email` immer `REGISTRATION_CLOSED` (403), HTTP wie Server Action, noch vor Better Auths Suche nach der Adresse, die Antwort verrät also kein Konto. Der Weg zum ersten Konto bleibt offen.
- **Registrierung vor dem Abschnitt** (`admitSignUp` in `policy.ts`): „geschlossen“ und volle Stundengrenze (`SIGNUP_LIMIT`) weist schon die Vorprüfung ab, vor dem Abschnitt und vor dem Hashen; höchstens 20 Registrierungen warten zugleich auf den Abschnitt, darüber `SIGNUP_LIMIT`. Verbindlich bleiben die Hooks im Abschnitt.
- **Passwortwechsel** (Server Action `changePasswordServer` und `/api/auth/change-password`): das aktuelle Passwort über `limitSignIn` mit der E-Mail der Sitzung, gleiche Grenzen wie die Anmeldung; ein falsches zählt als Fehlversuch (`INVALID_PASSWORD`), danach `SIGN_IN_LIMIT`.
- **Anmelde-Drosselung** für HTTP-Weg und Server Action gemeinsam, vor dem Abschnitt (`src/core/auth/sign-in-limit.ts`): drei
  Fehlversuche je zehn Sekunden je Clientadresse (Better Auths `getIP`) und je Konto (SHA-256 der normierten E-Mail), je Konto zusätzlich
  zehn je Stunde, danach `SIGN_IN_LIMIT` (429) bis zum Ablauf des Fensters, auch mit richtigem Passwort.
- **Geräte-Cookie** (OWASP „Device Cookies“, `better-auth.device`, mit `__Secure-` bei https-`BASE_URL`): Die Kontosperre kann jeder auslösen, der die E-Mail kennt. Deshalb setzt jede erfolgreiche Anmeldung einen neuen Cookie (`HttpOnly`, `SameSite=Lax`, ein Jahr; `after`-Hook in `auth.ts`) aus zufälliger Kennung, Ablaufzeitpunkt (ein Jahr, auch serverseitig geprüft) und HMAC über Konto, Kennung und Ablauf mit dem Geheimnis der Instanz. Versuche mit gültigem Cookie für dieses Konto zählen statt aufs Konto auf einen eigenen Zähler je Kennung mit denselben Grenzen, die Kontosperre weist sie nicht ab; die Grenze je Adresse gilt für alle. Falscher, fremder, manipulierter oder abgelaufener Cookie zählt wie keiner. Er überlebt Abmelden und Passwortwechsel; je Browser einer, die Anmeldung an einem anderen Konto ersetzt ihn. Zustand wie die Zähler an `globalThis`, keine Tabelle.
- Jeder Versuch reserviert vor dem Prüfen des Passworts einen Fehlversuch und gibt
  ihn bei Erfolg zurück, so kommen gleichzeitige Versuche nie gemeinsam vorbei; mehr als drei gleichzeitige Versuche einer Adresse
  warten daher nicht, sie bekommen 429. Eingabefehler und Erfolge hinterlassen keinen Schlüssel: Fällt ein Zähler auf 0, verschwindet der Eintrag. Abgelaufene Zähler fallen einmal je kurzes Fenster weg, jeder nach seinem eigenen Ablauf. Die Obergrenze sind genau 100.000 Schlüssel; ein Eintrag mit aktivem Fenster wird nie verdrängt, ist kein Platz mehr, bekommen neue Schlüssel `SIGN_IN_LIMIT` vor der Passwortprüfung, bestehende Sperren bleiben. Ein Versuch ohne gültige E-Mail (dieselbe Prüfung `z.email()` wie Better Auth) reserviert nichts und bekommt wie bisher `INVALID_EMAIL`. Höchstens 1.000 Versuche warten gleichzeitig mit Reservierung auf den Abschnitt, darüber `SIGN_IN_LIMIT`; ein Gerät mit gültigem Cookie zählt dabei nicht mit und hat über die 100.000 hinaus eine Reserve von 10.000 Schlüsseln; Geräteversuche laufen je Konto des Cookies höchstens zu dritt gleichzeitig.
  `/api/auth/sign-in/email` nimmt nur JSON und `x-www-form-urlencoded` (wie Better Auth), anderes 415. Eingeschaltet wie Better Auths
  eigene Grenze (`rateLimit.enabled`, in Produktion); die greift nur im HTTP-Router. Test: `src/core/auth/sign-in-limit.test.ts`.
- **Inhalt der Auth-Route** (`src/app/api/auth/[...all]/route.ts`): Eine gesperrte Adresse bekommt `SIGN_IN_LIMIT` vor dem ersten gelesenen Byte (`signInAddressLocked`). Jeder `POST` der Route liest höchstens `AUTH_BODY_MAX_BYTES` (8 KiB, `readLimited`), darüber `TOO_LARGE` (413), auch ohne oder mit falschem `Content-Length`; ein stillstehender Strom endet nach `AUTH_BODY_TIMEOUT_MS` (10 s) mit `REQUEST_TIMEOUT` (408), ohne auf `cancel()` zu warten; Better Auth bekommt den begrenzten Inhalt als eigene Anfrage, nie den ungelesenen Strom. Ein zu großer Inhalt ist kein Fehlversuch. Tests: `body-limit.test.ts`, Speicherfall `body-limit-memory.test.ts` in `test:memory`.
  Die Clientadresse stammt aus `X-Forwarded-For`: Betrieb nur hinter einem Proxy, der den Header setzt (z. B. Caddy); ohne ihn wählt der
  Client seine Adresse selbst, dann trägt nur die Grenze je Konto. Better Auth wertet den Header nur mit genau einer Adresse aus; hängt der Proxy
  (etwa Cloudflare) eine zweite an, gibt es keine Adresse. Dafür nennt `TRUSTED_IP_HEADER` (Standard leer) den einen Header, dem der Betreiber traut
  (`advanced.ipAddress.ipAddressHeaders`, etwa `cf-connecting-ip`); dann gilt nur er. Nicht fest eingebaut: ohne Cloudflare davor wäre er frei wählbar. Formulardaten mit doppeltem oder fehlendem `email`-Schlüssel lehnt
  die Route mit 400 ab, damit gezählt wird, was Better Auth prüft.
  **Entscheid (Codeprüfung):** Wer eine E-Mail kennt, kann das Konto mit drei Fehlversuchen je zehn Sekunden
  dauerhaft sperren. Das bleibt so: die Grenze je Konto schützt gegen verteiltes Raten, ein Sperren für Sekunden ist der kleinere Schaden.
- **Transaktionen sind synchron:** `db.$client.transaction(() => …).immediate()`, nie `async`-Callbacks.
- **Statistik für den Abfrageplaner:** `optimizeDatabase` (`src/core/db/optimize.ts`: `PRAGMA analysis_limit = 1000`, dann
  `PRAGMA optimize = 0x10002`) läuft nur auf der schreibenden Hauptverbindung, nach den Migrationen beim Start und nach jedem
  abgeschlossenen `catalog-sync` in der `workerQueue`, nie in einem Leseweg. Analysiert werden Tabellen ohne Statistik oder mit
  25-fach veränderter Zeilenzahl, je Index höchstens 1.000 Zeilen; ein Fehler steht nur im Log und hält weder Start noch Lauf auf.
  Ohne `sqlite_stat1` wählte SQLite für `catalog_price_key` den Index über die Quelle statt des Primärschlüssels (Ausfall 24.11.2026,
  Größentest `value-scale.test.ts`). Die Preisdateien brauchen das nicht: Jede ihrer Tabellen hat genau einen Index (Primär- oder
  eindeutiger Schlüssel), Verknüpfungen laufen darüber, einen falschen Index gibt es nicht zu wählen; ihre Größen- und Speicherproben
  (560.000 Reihen, voller Import aller Preislisten) laufen ohne Statistik.
- **Jede Tabelle ist klassifiziert** in `src/core/userdata/registry.ts` (Nutzer- oder Instanzdaten);
  eine neue Tabelle ohne Eintrag macht `tests/gates/user-scope.test.ts` rot. Konto löschen läuft über das Register; das eigene Konto nur mit dem aktuellen Passwort, gedrosselt über `limitSignIn` (`deleteOwnAccountWithPassword`), nie über die Verwaltung (`deleteUserAsAdmin` → `ADMIN_DELETE_SELF`).
- Regeln, geprüft vom selben Gate: (a) Code, der Nutzertabellen liest oder schreibt, liegt unter
  `src/core/**/repo/` (Drizzle-Tabellen aus `src/core/db/schema/` importieren außerdem nur `src/core/auth/`
  und `src/core/userdata/`), jede exportierte Funktion dort nimmt `ctx: UserContext` als ersten Parameter;
  (b) direktes SQL (`$client`, `.prepare(`, `` sql` ``) außerhalb von Tests nur in `src/core/db/`,
  `src/core/auth/`, `src/core/userdata/`, `repo/` und `src/app/api/health/route.ts`; (c) jede `repo/`-Datei
  hat `*.isolation.test.ts`, das `expectIsolation` aus `tests/helpers/isolation.ts` mit jeder exportierten
  Funktion aufruft (zwei Nutzer, fremde IDs; ohne IDs und Zeilen von B ist die Probe rot, ein Fehler der Beobachtung `rowsOf` wirft
  durch). Imports über den Pfad-Alias `@/` zählen wie relative.
- Fehler an der Auth-Schnittstelle sind `APIError` mit festem `code` (`src/core/auth/errors.ts`).
- Mail über genau einen Weg hinter `SendMail` (`createMailer` in `src/core/mail/mail.ts`, Spec SMTP): Resend mit dem Schlüssel des Betreibers
  oder SMTP (`src/core/mail/smtp.ts`, nodemailer). Beide zusammen sind ein Konfigurationsfehler. SMTP nimmt nur die geprüften Felder aus
  `SMTP_URL` (nie die URL), Zertifikatsprüfung an, kein Pool, Fristen 10/10/20 s und je Mail höchstens 30 s auch ohne Signal, Idempotenzschlüssel nur als Kopfzeile. `MailError`
  (`src/core/mail/error.ts`) heißt „sicher nicht angenommen“: Resend-Fehlerstatus; bei SMTP Ablehnung 4xx/5xx, abgelehnte Anmeldung,
  verweigertes TLS oder ungültiges Zertifikat. Frist, Abbruch und gekappte Verbindung sind ein anderer Fehler (Ausgang unklar). Meldungen
  nennen nur Host und Port. In Tests nur Fake-`fetch` (`tests/helpers/auth.ts`) oder der lokale SMTP-Testserver (`tests/helpers/smtp.ts`).
- **Passwort vergessen** (`resetMail` in `auth.ts`): Der Versand wird angestoßen, nicht abgewartet, ein Fehler ändert die Antwort nicht (sonst
  verriete die Antwortzeit, ob es das Konto gibt). Je Konto höchstens drei angestoßene Reset-Mails je Stunde, gezählt im Speicher je Konto-ID
  (an `globalThis`; die Zeile in `verification` löscht Better Auth beim Benutzen des Tokens, ein Neustart setzt den Zähler zurück); darüber
  keine Mail, Antwort gleich. Better Auths Grenze je
  Clientadresse (drei je Minute) gilt zusätzlich. Die Testmail der Verwaltung wartet weiter auf den Mailweg (`MAIL_FAILED`).

## Passkeys

Zusätzlich zum Passwort verwendet der Kern `@better-auth/passkey` 1.7.10. Alle sieben Passkey-HTTP-Pfade sind deaktiviert; die Kernwege in `src/core/auth/passkey.ts` rufen `auth.api` auf. `rpID` und `origin` stammen ausschließlich aus `BASE_URL` (Hostname bzw. Origin), `rpName` ist Packbinder. Auffindbare Credentials und Benutzerprüfung sind erforderlich. Beim Registrieren und Anmelden prüft zusätzlich der `afterVerification`-Hook das aus den verifizierten Authenticator-Daten gelesene `userVerified`; ein separat vom Browser geliefertes Feld genügt nicht.

Anmelden, Hinzufügen und Entfernen laufen in `withCritical`. Hinzufügen und Entfernen lesen die Sitzung erneut aus der Datenbank und verlangen ein Alter unter zehn Minuten. Die Grenze von zehn Passkeys wird vor den Optionen und vor dem Schreiben im Abschnitt geprüft, zusätzlich im Registrierungs-Hook. Liste und Entfernen prüfen die eigene Kontokennung. An den Client gehen aus der Liste nur Kennung, Name, Art und Datum.

`limitPasskey` in `sign-in-limit.ts` begrenzt Anmeldeoptionen auf zehn je Minute und 60 je Stunde je IP-Adresse. Jede fehlgeschlagene Prüfung reserviert einen Fehlversuch der bestehenden kurzen IP-Grenze; erfolgreiche Prüfungen geben ihn zurück. Ohne IP-Adresse gilt ein gemeinsamer Schlüssel. Es gibt keinen Kontozähler für Passkeys. Speichergrenze und Bereinigung werden mit der Passwort-Drosselung geteilt.

Wiederherstellung widerruft Passkeys und Sitzungen zusammen mit dem Passwort: Der Reset-Hook prüft den Token, hasht vorab und schreibt danach Passwort, Tokenverbrauch und Löschungen in einer synchronen SQLite-Transaktion. Der SQLite-Adapter von Better Auth unterstützt dessen asynchronen Transaktions-Callback nicht. Der Admin-Weg schreibt dieselben drei Kontozustände ebenfalls synchron atomar; ein eigener Passwortwechsel behält die Passkeys. Konto löschen entfernt auch Passkey-Challenges mit gültigem JSON und `userData.id`. Passkeys sind im Register als Anmeldedaten vom Austausch ausgeschlossen.

Der tägliche Job `auth-cleanup` läuft um 04:23 in der eingestellten Zeitzone über `workerQueue`. In einer Transaktion entfernt er abgelaufene `verification`- und `session`-Zeilen sowie über das Register unbestätigte Konten älter als sieben Tage ohne gültigen Bestätigungslink. `isDue` berücksichtigt solche Konten auch ohne andere abgelaufene Zeilen. Damit verschwinden auch IP-Adresse und User-Agent abgelaufener Sitzungen.

Der Challenge-Cookie heißt mit dem Standardpräfix tatsächlich `better-auth.better-auth-passkey` (bei HTTPS `__Secure-better-auth.better-auth-passkey`), ist signiert, HttpOnly, SameSite=Lax und fünf Minuten gültig. Die Schema-CLI leitet Relying Party und Origin ebenfalls aus `BASE_URL` ab, mit localhost als Standard.

## Bestätigung der Mailadresse

`src/core/auth/email-verification.ts` erzeugt eigene Zufallstoken (32 Byte), an die Konto-ID gebunden in `verification` unter `verify-email:<token>`; Gültigkeit 24 Stunden. Better Auth verlangt Bestätigung, seine JWT-Links werden nicht verschickt und seine HTTP-Wege `/verify-email` und `/send-verification-email` bleiben abgeschaltet. Versand wie beim Reset nur angestoßen, höchstens drei Mails je Konto und Stunde (separater Zähler an `globalThis`). Ein richtiges Passwort bei einem unbestätigten Konto löst innerhalb der ersten sieben Tage eine neue Mail aus und endet ohne Sitzung mit `EMAIL_NOT_VERIFIED`; ein falsches bleibt ein Fehlversuch. Für Registrierungen älter als sieben Tage verschickt `verificationMail` keine Mail und legt keinen neuen Link an; Versand und Aufräumen verwenden dieselbe Konstante `UNVERIFIED_ACCOUNT_MAX_AGE_MS`. Bereits gültige Links behalten ihre Gültigkeit bis zum Ablauf; wiederholtes Anmelden kann das Konto danach nicht dauerhaft vor dem Aufräumen schützen.

Die Seiten `/de/bestaetigen` und `/en/verify` verbrauchen den Token und bestätigen ausschließlich seine Konto-ID in einer synchronen Transaktion. Keine automatische Anmeldung. Abgelaufene, ungültige und benutzte Links zeigen denselben Hinweis, sich für eine neue Mail anzumelden. Konto löschen entfernt die Token über das Register; ein alter Link bestätigt nie ein späteres Konto derselben Adresse. Die Registrierung liegt unter `/de/registrieren` und `/en/sign-up`; `/en/register` leitet dauerhaft weiter.
