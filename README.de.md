# Packbinder

Projektseite: https://packbinder.com · [Projektseite bauen und prüfen](docs/betrieb/website.md).


[English](README.md) · **Deutsch**

Packbinder ist eine offene, selbst gehostete Sammler-App für Trading Card Games. Sie hält Einzelkarten und Sealed
mehrerer Spiele in einer Sammlung und zeigt einen Richtwert mit Datenstand, einen täglichen Verlauf und deinen
Einstand. Sie bewertet, sie empfiehlt nicht: keine Kauf- oder Verkaufstipps, keine Kursprognosen.

Spiele: Pokémon, Magic: The Gathering, Disney Lorcana, Cyberpunk, Yu-Gi-Oh!, One Piece, Digimon und Riftbound (Karten und Sealed), Cardfight!! Vanguard (Sealed).

Cyberpunk nutzt englische Drucke von netdeck.gg, Französisch als Posten-Sprache und Sealed von Cardmarket. Keine netdeck-Bilder oder USD-Preise. Cardmarket-Preise nutzen zuerst trend und bei fehlendem Wert trend-foil.
Riftbound nutzt englische Drucke aus der offiziellen Kartengalerie von Riot Games, Sealed und EUR-Preise von Cardmarket (trend, Rückfall trend-foil). Einen Cardmarket-Preis bekommt automatisch nur ein Name mit genau einem Druck. Keine Galerie-Bilder; ist Riftbound eingeschaltet, zeigen die Katalog-Seiten Riots Pflichthinweis („Legal Jibber Jabber“).
Riftbound-Einzelkarten nur auf nicht kommerziellen Instanzen einschalten. Riots Fan-Regeln behandeln auch Firmenbetrieb als kommerziell und beschränken Apps; kostenloser Betrieb allein genügt nicht. Die Datenlizenz gewährt keine Riot-Rechte.
One Piece nutzt Cardmarket-Einzelkarten und -Sealed mit EUR-Preisen (trend); Set und Nummer kommen aus dem Kartencode im Produktnamen, die Seltenheit aus der offiziellen Kartenliste über punk-records (`? R / SP`, wenn die Drucke eines Codes abweichen). Parallel-, Manga- und Reprint-Versionen werden noch nicht unterschieden. Keine Bilder; ist One Piece eingeschaltet, zeigen die Katalog-Seiten einen Hinweis zu den Kartendaten und Bandais Rechten.
Digimon arbeitet wie One Piece: Cardmarket-Einzelkarten und -Sealed mit EUR-Preisen (trend), Set und Nummer aus dem Kartencode im Produktnamen; Seltenheit und Set-Namen kommen aus der API von digimoncard.io (`?`, wenn unbekannt). Alternate Arts werden noch nicht unterschieden. Keine Bilder; ist Digimon eingeschaltet, zeigen die Katalog-Seiten einen Hinweis zu den Kartendaten und Bandais Rechten. Cardfight!! Vanguard hat nur Sealed von Cardmarket.
Yu-Gi-Oh! nutzt Cardmarket-Produkte und EUR-Preise; YGOPRODeck ergänzt Nummern, Seltenheiten und lokal gespeicherte Bilder. Offene Seltenheiten beginnen mit `?`. Die Druck-Zuordnung wird mit `pnpm map:yugioh` gepflegt; die App ruft den Preisabgleich nicht auf.
Die App gibt es auf Deutsch und Englisch. Sie ist freie Software unter AGPL-3.0, ohne Bezahlschranke, Abo oder Werbung.

## Starten

Das öffentliche Image heißt `ghcr.io/packbinder/packbinder`. Alternativ baust du es aus
einem Checkout unter demselben Namen, dann gelten die Befehle unten unverändert:
`docker build -t ghcr.io/packbinder/packbinder:latest .`

Das öffentliche Image baut und prüft die CI dieses Code-Spiegels, wenn die Maintainer eine Version per Dispatch starten.
Der Spiegel bekommt keine Git-Tags ([CONTRIBUTING](CONTRIBUTING.md)).

Mit `docker run`:

```sh
docker run -d --name packbinder -p 127.0.0.1:3000:3000 -v packbinder-data:/data --restart unless-stopped ghcr.io/packbinder/packbinder:latest
```

Mit Docker Compose: als `compose.yaml` speichern und `docker compose up -d` aufrufen.

```yaml
services:
  packbinder:
    image: ghcr.io/packbinder/packbinder:latest
    ports:
      - "127.0.0.1:3000:3000"
    volumes:
      - packbinder-data:/data
    # environment:
    #   BASE_URL: https://karten.example.org
    restart: unless-stopped

volumes:
  packbinder-data:
    name: packbinder-data
```

Die App ist unter `http://localhost:3000` erreichbar, der Healthcheck unter `/api/health` (`status` und `db`; Version, Preisdateien und Bilder nur mit Admin-Sitzung).

Der Port ist nur auf diesem Rechner erreichbar (`127.0.0.1:`), weil das erste Konto Admin wird (unten). Steht dein
eigenes Konto, stellst du einen Reverse-Proxy davor, der `X-Forwarded-For` setzt (etwa Caddy), und gibst ihn darüber im
Netz frei; ohne ihn wählt der Client seine Adresse für die Anmeldegrenze selbst.

- Das Image gibt es für amd64 und arm64. Es läuft als Nutzer `node` (UID/GID 1000) und legt alle Daten unter `/data` ab.
- Ein neues Docker-Volume bekommt den richtigen Eigentümer von selbst. Ein Bind-Mount muss UID 1000 gehören und
  beschreibbar sein; sonst bricht der Start mit einer Meldung ab.
- Den Datenordner nur auf ein **lokales Dateisystem** legen (Docker-Volume oder lokaler Pfad, auch auf einem NAS).
  **Nicht auf NFS oder SMB:** SQLite-WAL und Sperren sind dort nicht verlässlich.
- Nur eine Instanz darf einen Datenordner nutzen. Packbinder sperrt ihn mit `packbinder.lock`; die Datei nicht
  entfernen, solange die App läuft.
- `BASE_URL` auf die Adresse im Browser setzen, mit Port: bei `-p 8080:3000` also
  `-e BASE_URL=http://localhost:8080`, hinter einem Reverse-Proxy die eigene Domain. Hochladen (Wiederherstellen,
  Themes) nimmt die App nur von dieser Adresse an.

## Erstes Konto

**Das erste Konto wird Admin.** Auf einer leeren Instanz klappt die erste Registrierung immer, auch bei geschlossener
Registrierung; die Anmeldeseite führt direkt dorthin (`/de/registrieren`). Sie fragt nach einem **Einrichtungscode**: Jeder
Start ohne Konto schreibt ihn ins Log (`docker logs packbinder`, Zeile `Packbinder: Einrichtungscode für das erste Konto: ABCD-EFGH-JKLM`)
und legt ihn in der Datei `setup-code` im Datenordner ab. Nach der ersten Registrierung ist der Code verbraucht und die
Datei weg. Leg dein eigenes Konto trotzdem an, bevor du die Instanz von außen erreichbar machst.

Nach der Registrierung fragt die Einrichtung (`/de/einrichtung`) nach Sprache, Land und Währung, den Spielen, die du
sammelst, wie viele Preise die Instanz behält und wer sich registrieren darf. Spiele bleiben aus, bis du sie dort oder
später unter **Einstellungen → Verwaltung → Instanz** einschaltest. Eine Instanz hat immer mindestens einen Admin.

Mails gehen entweder über [Resend](https://resend.com) (`RESEND_API_KEY`) oder über einen eigenen SMTP-Server (`SMTP_URL`), nie
über beide. Ohne einen der beiden verschickt die App keine Mails. Wer sein Passwort vergisst, meldet sich beim Admin; der setzt ein
neues. Offene Registrierung braucht einen Mailweg und `MAIL_FROM`; neue Konten bestätigen zuerst ihre Mailadresse. Das erste Konto wird ohne Mailnachweis bestätigt und direkt angemeldet. Bestehende Konten gelten nach dem Update als bestätigt. [Registrierung betreiben](docs/betrieb/registrierung.md).

Mit Mailversand kann jedes Konto unter **Einstellungen → Konto** den Monatsbericht einschalten: am Anfang jedes Monats (täglicher Job um 06:37 in `TZ`, holt verpasste Tage nach) eine kurze Textmail mit Monatswert, Veränderung, neuen Posten, Zahl der Verkäufe, Gewinnern und Verlierern des letzten Monats, nie mit Kaufpreisen, Einstand oder Gewinn. Jeder Bericht hat einen Link, der ohne Anmeldung abbestellt. Ohne Mailweg bleibt der Schalter aus.

Unter **Einstellungen → Konto** kannst du innerhalb von zehn Minuten nach der Anmeldung bis zu zehn Passkeys hinzufügen. Damit meldest du dich per Fingerabdruck, Gesicht, Geräte-PIN oder Passwortmanager an; dein Passwort bleibt verfügbar. Passkeys gehören zum Hostnamen aus `BASE_URL` und brauchen keine weitere Umgebungsvariable. Beim Zurücksetzen des Passworts werden die Passkeys des Kontos entfernt. Sie sind nicht im Export enthalten. Abgelaufene Sitzungen und Anmelde-Anfragen werden täglich gelöscht.

## Konfiguration

Packbinder liest seine Einstellungen ausschließlich aus Umgebungsvariablen (`docker run -e NAME=WERT` bzw.
`environment` in Compose). Ein ungültiger Wert bricht den Start mit Variablennamen und erlaubten Werten ab.

| Variable | Standard | Bedeutung |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:<PORT>` | Öffentliche HTTP- oder HTTPS-Adresse der Instanz. Hochladen nur von dort, Mails verlinken dorthin |
| `PORT` | `3000` | Port, ganze Zahl 1–65535; die Portfreigabe entsprechend anpassen |
| `HOSTNAME` | `0.0.0.0` | Adresse, an der der Server lauscht |
| `TZ` | `Europe/Berlin` | IANA-Zeitzone für die täglichen Jobs |
| `DATA_DIR` | `/data` | Datenordner auf einem lokalen Dateisystem |
| `REGISTRATION_OPEN` | `false` | `true` oder `false`: Standard für neue Registrierungen, bis ein Admin sie in der App öffnet oder schließt; offen nur mit Mailweg (`RESEND_API_KEY` oder `SMTP_URL`) und `MAIL_FROM` |
| `SIGNUP_LIMIT_PER_HOUR` | `20` | Höchstzahl neuer Konten je Stunde, ganze Zahl ab 1 |
| `ENTRY_LIMIT_PER_HOUR` | `600` | Neue Bestandsposten je Konto und UTC-Stunde; Zusammenführen zählt nicht |
| `PRODUCT_LIMIT_PER_HOUR` | `20` | Eigene Produkte je Konto und UTC-Stunde |
| `PHOTO_LIMIT_PER_HOUR` | `30` | Eigene Fotos je Konto und UTC-Stunde (höchstens 2.000 je Konto) |
| `CONFIRM_LIMIT_PER_HOUR` | `30` | Bestätigungen fremder Produkte je Konto und UTC-Stunde |
| `BETTER_AUTH_SECRET` | erzeugt | Geheimnis für Sitzungen, mindestens 32 Zeichen. Fehlt es, schreibt der erste Start `<DATA_DIR>/auth-secret` (Modus `0600`) und nutzt es danach immer |
| `RESEND_API_KEY` | nicht gesetzt | Eigener [Resend](https://resend.com)-Schlüssel für Mails (Adresse bestätigen, Passwort zurücksetzen und Monatsbericht, in der Sprache des Kontos) |
| `SMTP_URL` | nicht gesetzt | Eigener SMTP-Server statt Resend, für dieselben Mails: `smtp://benutzer:passwort@host:587` (STARTTLS Pflicht) oder `smtps://benutzer:passwort@host:465` (TLS von Anfang an); Zugangsdaten URL-kodiert, ohne Pfad und Query. Nie zusammen mit `RESEND_API_KEY`. Das Zertifikat wird immer geprüft |
| `SMTP_INSECURE` | `false` | `true`: `smtp://` ohne TLS, nur für ein lokales Relais (etwa `smtp://localhost:25`); nicht mit `smtps://` |
| `MAIL_FROM` | nicht gesetzt | Absenderadresse; Pflicht zusammen mit `RESEND_API_KEY` oder `SMTP_URL` |
| `TRUSTED_IP_HEADER` | (leer) | Header mit der Clientadresse hinter deinem Proxy, für die Anmelde-Grenze je Adresse, z. B. `cf-connecting-ip` hinter Cloudflare. Nur setzen, wenn der Proxy den Header immer setzt: sonst wählen Clients ihn selbst. Leer: `X-Forwarded-For` mit genau einer Adresse |
| `RESTORE_MAX_BYTES` | `20971520` | Höchstgröße einer Wiederherstellungs-Datei in Bytes (20 MiB), ganze Zahl ab 1; nur senkbar |
| `PRICE_MAX_AGE_DAYS` | `7` | Nach gescheiterten Preis-Abrufen gilt der letzte gute Stand so viele Tage weiter (0–365), mit Hinweis |
| `CATALOG_UPDATE` | `true` | `false` schaltet den täglichen Katalog-Lauf (04:23 Uhr in `TZ`) und sein Nachholen ab; Admins können ihn weiter von Hand starten |
| `CATALOG_PACKAGE` | `on` | `on` oder `off`: das signierte Katalog-Paket nutzen (mitgeliefert und heruntergeladen). `off` stoppt auch den Download; Quellen laufen weiter |
| `CATALOG_URL` | `https://data.packbinder.com/catalog/v1/` | Woher der tägliche Lauf neue Katalog-Pakete lädt; `off` stoppt nur den Download. Nur `https://` (`http://` auf Loopback für Tests) |
| `IMAGE_CACHE_MAX_MB` | nicht gesetzt | Obergrenze für kopierte Kartenbilder in `<DATA_DIR>/images/catalog/`, ganze Zahl in MB ab 1. Darüber fallen die am längsten nicht gezeigten Bilder weg. Ohne: keine Grenze |
| `IMAGE_MIN_FREE_MB` | `2048` | Bilddownloads stoppen, solange auf dem Datenträger von `DATA_DIR` weniger MB frei sind; Verwaltung und `/api/health` (mit Admin-Sitzung) nennen den Grund |
| `IMAGE_MIRROR_URL` | nicht gesetzt | Optionaler Bildspiegel nach Packbinder-ID (`<url>/<itemId>/<größe>.webp`): bei Karten zuerst (Frist 2 s, nach drei Fehlschlägen eine Minute Pause), bei Sealed letzte Stufe nach freigegebenen Fotos und TCGplayer. Nur `https://` |
| `IMAGE_MIRROR_TOKEN` | nicht gesetzt | Bearer-Token für `IMAGE_MIRROR_URL`; ohne ihn bleibt der Spiegel aus |
| `CATALOG_PACKAGE_DIR` | Image: `/app/catalog/package` | Mitgeliefertes Katalog-Paket, die App ändert es nie. Downloads liegen unter `<DATA_DIR>/catalog/packages/` |
| `CATALOG_PUBLIC_KEYS` | Image: `/app/catalog/keys` | Vertrauenswürdige Ed25519-Schlüssel für Pakete (`*.pub`, gesperrte in `revoked.txt`) |
| `WORKER_DIR` | Image: `/app/dist/worker` | Ordner des gebündelten Hintergrund-Workers |
| `MIGRATIONS_DIR` | Image: `/app/drizzle` | Ordner der Datenbank-Migrationen |

Die letzten vier im Image so lassen. Außerhalb des Images zeigen sie auf Ordner unter dem Arbeitsverzeichnis
([Entwickeln](docs/entwickeln.md)).

## Aktualisieren

Erst sichern, dann das neue Image holen, dann neu starten. Datenbank-Migrationen laufen beim Start; eine neue Version
darf mehrere Releases überspringen.

Mit `docker run`:

```sh
docker stop packbinder
docker run --rm -v packbinder-data:/data:ro -v "$PWD":/backup busybox \
  tar czf /backup/packbinder-$(date +%F).tar.gz -C /data .
docker pull ghcr.io/packbinder/packbinder:latest
docker rm packbinder
docker run -d --name packbinder -p 127.0.0.1:3000:3000 -v packbinder-data:/data --restart unless-stopped ghcr.io/packbinder/packbinder:latest
```

Den neuen Container genau mit dem Befehl starten, den du vorher benutzt hast, mit allen `-e`-Optionen und Mounts;
was fehlt, fällt auf den Standard zurück.

Mit Compose: `docker compose stop`, das Volume `packbinder-data` mit demselben `busybox`-Befehl sichern (das
`name:` in `compose.yaml` hält den Namen fest), dann `docker compose pull` und `docker compose up -d`.

Zurück auf eine ältere Version geht nur mit der Sicherung von vor dem Update. Ein älteres Image macht Migrationen nicht
rückgängig.

## Sicherung

Packbinder sichert sich nicht selbst. Sichere den ganzen Datenordner:

- `packbinder.sqlite`: Konten, Bestand, Katalog, Tagesstände; täglich.
- `auth-secret`: einmal und nach jeder Änderung; ohne die Datei enden alle Sitzungen. Ist sie leer oder unlesbar, bricht der Start ab.
- `prices/<spiel>.sqlite`: Preisdateien je Spiel; mindestens wöchentlich.
- `images/user/` und `images/shared/`: eigene und freigegebene Fotos; mit der Hauptdatei. `images/catalog/` (Kopien von Kartenbildern) lädt die Instanz neu und gehört nicht in die Sicherung.

Bei gestoppter App reicht eine Kopie des Ordners (wie beim Aktualisieren oben). Bei laufender App die
SQLite-Backup-API nutzen. Befehle, Rücksichern und Health: [Sicherung](docs/betrieb/sicherung.md).

Jedes Konto kann außerdem seinen Bestand unter **Einstellungen → Daten** als JSON oder CSV herunterladen und das JSON in
ein leeres Konto wiederherstellen. Unter **Bestand → Zu klären → Datei importieren** nimmt Packbinder eine CSV-Datei an: den
eigenen Export, eine eigene Tabelle oder den unveränderten CSV-Export von ManaBox, Dragon Shield oder Collectr. Jede Zeile
landet zum Bestätigen in der Liste; Magic-Karten aus ManaBox und Dragon Shield werden über Set und Nummer im Katalog gefunden.

## Katalog und Paket-Download

Das öffentliche Image `ghcr.io/packbinder/packbinder` enthält kein Katalog-Paket. Nach der Einrichtung lädt der erste
volle Katalog-Lauf das signierte Paket von `CATALOG_URL` (Standard `https://data.packbinder.com/catalog/v1/`). Das private
Deploy-Image enthält das letzte geprüfte Paket. Ohne erreichbaren Download und ohne eingebettetes Paket ruft ein voller
Lauf weiterhin die eingeschalteten Quellen direkt ab; verfügbare Datensätze füllen den Katalog. Der nächste volle Lauf
versucht den Download erneut. Reine Paketläufe laden weder ein Paket herunter noch Quellen nach. Bei Lorcana und
Cyberpunk enthält das Paket nur IDs; ihre Sets und Karten brauchen den Quellenabruf. Cyberpunk nutzt das standardmäßig
eingeschaltete netdeck.gg.

Jeden Tag um 04:23 Uhr (`TZ`) macht der Katalog-Lauf drei Schritte:

1. Er lädt das neueste signierte Paket von `CATALOG_URL`.
2. Er liest das neueste gültige Paket ein, mitgeliefert oder heruntergeladen, nie ein älteres als das aktuelle.
3. Er gleicht die eingeschalteten Spiele mit ihren Quellen ab.

Die App prüft die Signatur gegen die Schlüssel in `CATALOG_PUBLIC_KEYS`, bevor sie etwas anderes liest. Scheitert der
Download, bleibt das aktuelle Paket. **Einstellungen → Verwaltung → Instanz → Katalog-Paket** zeigt Version, Herkunft
und den letzten Download-Fehler. Solange `data.packbinder.com` noch nicht freigeschaltet ist, meldet der Download einen
Netzfehler; `CATALOG_URL=off` schaltet ihn ab. Ein Spiegel ist jede `https://`-Adresse mit denselben Dateien; die
Echtheit sichern weiter die Schlüssel.

## Preise und Quellen

Preise kommen aus öffentlichen Preislisten, nie aus Scraping:

| Quelle | Wofür | Standard |
| --- | --- | --- |
| Cardmarket (Price Guide und Produktlisten) | Preise in EUR, Sealed-Produkte, Produkt-IDs | an |
| TCGplayer über TCGCSV | Preise in USD für Pokémon, Magic und Lorcana, nur englische Karten | aus; beim Einschalten zeigt die App einen Hinweis zur Rechtslage |
| TCGdex · MTGJSON · LorcanaJSON · Riot-Kartengalerie · punk-records · digimoncard.io | Kartenkatalog von Pokémon · Magic · Lorcana · Riftbound · Seltenheiten von One Piece · Seltenheiten und Set-Namen von Digimon | an |
| netdeck.gg | Cyberpunk-Sets und -Karten | an |

Preise lädt die App täglich um 06:41 Uhr (`TZ`); sie bleiben auf deiner Instanz, ohne Export oder Feed. Ein fehlender
Preis heißt „kein Wert“, nie 0. Admins schalten Quellen unter **Einstellungen → Verwaltung** an und aus. Welche Quelle
wie genutzt werden darf und warum, entscheidet ADR 0001.

## Bilder

Vorgabe ist „keine Bilder“. In der Ersteinrichtung oder unter **Einstellungen → Verwaltung → Instanz → Bilder** schaltest du
sie ein, je Quelle mit eigenem Schalter. Die Instanz lädt jedes angezeigte Bild einmal von der Quelle und liefert es danach
selbst aus; das Urheberrecht prüfst du selbst. Quellen: TCGdex (Pokémon), Scryfall (Magic), LorcanaJSON (Lorcana, nicht von
Disney oder Ravensburger freigegeben), für Sealed freigegebene Fotos der Konten, TCGplayer über TCGCSV (nur bei eingeschaltetem
TCGCSV) und optional ein eigener Bildspiegel (`IMAGE_MIRROR_URL`, `IMAGE_MIRROR_TOKEN`). Jedes Konto kann an seinen Posten eigene
Fotos hochladen; nur es selbst sieht sie, bis ein anderes Konto eine Freigabe als Katalogbild bestätigt.

Vorab laden bietet die Oberfläche nicht an. Wer alle Bilder eines Spiels holen will, stoppt die App und startet
`docker run --rm -v <volume>:/data packbinder:<tag> node dist/images/prefetch.mjs --game <spiel> [--size large]` (im Checkout
`pnpm images:prefetch --game <spiel>`): ein Bild je Anfrage mit mindestens einer Sekunde Pause, abbrechbar, ein neuer Lauf setzt fort.
Details: [Bilder](docs/architektur/bilder.md).

## Lizenzen

- **Code:** [AGPL-3.0-only](LICENSE). Wer eine geänderte Version für andere betreibt, legt seine Änderungen offen.
- **Katalog-Daten:** [CC BY-NC 4.0](catalog/LICENSE-DATA.md) für eigene Felder und die Zusammenstellung. Felder aus einer
  Quelle behalten deren Lizenz; die MIT-Texte von TCGdex und MTGJSON liegen im Paket.
- **IDs sind frei:** Packbinder-IDs, das ID-Verzeichnis und die Zuordnung zwischen IDs und Quell-Schlüsseln darf jeder
  im Rahmen der Rechte von Packbinder nutzen, auch kommerziell; Rechte Dritter bleiben unberührt ([ADR 0002](docs/adr/0002-katalog-ids-und-zuordnungsmuster.md)).

Mitmachen: [CONTRIBUTING](CONTRIBUTING.md) (Englisch, mit deutschem Hinweis).
