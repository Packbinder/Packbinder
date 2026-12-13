# Registrierung öffnen

Die erste Registrierung auf einer leeren Instanz bleibt ohne Mailversand möglich. Sie braucht den Einrichtungscode, den jeder Start ohne Konto ins Log schreibt (`Packbinder: Einrichtungscode für das erste Konto: …`) und in `DATA_DIR/setup-code` ablegt; ohne oder mit falschem Code antwortet sie `SETUP_CODE_INVALID`. Dieses Konto wird Admin, sofort bestätigt und angemeldet, der Code ist danach verbraucht. Ist die Datei verloren, legt der nächste Start einen neuen Code an. Den Erststart weiterhin abschirmen und das eigene Konto anlegen, bevor die Instanz öffentlich erreichbar ist.

Für weitere Registrierungen braucht die Instanz einen Mailweg und `MAIL_FROM`: entweder `RESEND_API_KEY` oder `SMTP_URL`, nie beide (sonst startet die App nicht). Der Admin sieht unter **Einstellungen → Verwaltung → Protokoll und Mail** den Mailweg (bei SMTP mit Host und Port), prüft den Versand mit einer Testmail und öffnet danach **Registrierung offen**. Ohne Mailweg sind die Schalter in Verwaltung und Ersteinrichtung gesperrt; die Action antwortet `MAIL_REQUIRED`. Auch `REGISTRATION_OPEN=true` oder eine gespeicherte offene Einstellung öffnet ohne Mailkonfiguration nichts.

**SMTP:** `SMTP_URL=smtp://benutzer:passwort@host:587` verlangt STARTTLS, `smtps://…:465` spricht TLS von Anfang an; Sonderzeichen in Benutzer und Passwort URL-kodiert, kein Pfad und keine Query. Das Zertifikat wird immer geprüft. Nur für ein lokales Relais ohne TLS (`smtp://localhost:25`) `SMTP_INSECURE=true` setzen. Beim Start prüft die App nur die Form der URL; ob der Server erreichbar ist und TLS kann, zeigt erst die Testmail. Fristen: 10 s Verbindung, 10 s Begrüßung, 20 s Funkstille, höchstens 30 s je Mail. Meldungen nennen nur Host und Port, nie die Zugangsdaten. DKIM und SPF regelt der SMTP-Server.

Nach dem Registrieren erscheint immer derselbe Mailhinweis, auch für bereits vergebene Adressen; diese bekommen keine Mail. Neue Konten bestätigen den Link innerhalb von 24 Stunden und melden sich danach normal an. Es gibt keine automatische Anmeldung nach der Bestätigung. Ist der Link abgelaufen oder schon benutzt, löst eine Anmeldung mit dem richtigen Passwort innerhalb der ersten sieben Tage eine neue Mail aus. Danach werden keine neuen Bestätigungslinks mehr erzeugt, sodass wiederholtes Anmelden das Aufräumen nicht dauerhaft verhindern kann. Je Konto höchstens drei Bestätigungsmails pro Stunde; ein Neustart setzt den Zähler zurück. Einen eigenen Knopf zum erneuten Versand gibt es nicht.

Der tägliche Job `auth-cleanup` löscht unbestätigte Konten älter als sieben Tage, sobald kein gültiger Link mehr besteht. Eine kurz vor der Grenze verschickte Mail bleibt ihre vollen 24 Stunden gültig. Ein altes Konto fällt beim nächsten täglichen Lauf nach Ablauf seines letzten Links weg. Bestehende Konten werden beim Update mit Migration `0031_email_verification` bestätigt.

Konten löschen und neu anlegen macht alte Bestätigungslinks nicht wieder gültig: Sie gehören zur früheren Konto-ID. Ein Bestätigungslink kann genau einmal benutzt werden. Die Better-Auth-Endpunkte für Mailbestätigung bleiben deaktiviert; verwendet werden nur `/de/bestaetigen` und `/en/verify`.

Eigene Produkte brauchen zwei verschiedene berechtigte fremde Bestätigungen, der Admin bestätigt allein. Vorhandene Katalogfotos ersetzt ausschließlich ein Admin in der Verwaltung; dort stehen bisheriges und vorgeschlagenes Foto zum Vergleich. Sein eigenes Antragsfoto kann auch ein Admin nicht selbst freigeben.

Technik: [Konten](../architektur/konten.md), [Bilder](../architektur/bilder.md), Nachweis, Nachweis SMTP.

## Höchstzahl Konten

In der Verwaltung kann nur ein Admin eine Höchstzahl setzen (leeres Feld: keine Grenze, Standard).
Sie liegt als `registration_limit` neben `registration_open` in `instance_meta`. Alle Konten zählen,
auch unbestätigte. An der Grenze erscheinen Formular und Antwort wie bei geschlossener Registrierung,
ohne öffentliche Anzahlen. Das erste Konto bleibt immer möglich. Die verbindliche Prüfung sitzt im
Konto-Anlege-Hook innerhalb des prozessweiten Registrierungsabschnitts (`withCritical`); die
Instanzsperre verhindert einen zweiten Prozess. Zwei gleichzeitige Versuche können die Grenze nicht überschreiten.
Für die gehostete Instanz ist zum Start 200 vorgesehen; der Code setzt diese Betriebseinstellung nicht selbst.

Restrisiko: Unbestätigte Konten mit erfundenen Mailadressen können die 200 Plätze bis zum Aufräumen belegen; eine öffentliche Anzeige „n von N“ wird nicht ergänzt.
