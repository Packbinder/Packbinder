# Changelog

Alle nennenswerten Änderungen an Packbinder stehen hier. Das Format folgt
[Keep a Changelog](https://keepachangelog.com/de/1.1.0/), die Versionen folgen
[Semantic Versioning](https://semver.org/lang/de/). Ein Release-Tag `vX.Y.Z` übernimmt den Abschnitt seiner Version als
Release-Text; eine Vorabversion (`vX.Y.Z-rc.N`) den Abschnitt der Basisversion (Release-Weg).

## [Unreleased]

## [0.2.0] - 2026-12-21

### Hinzugefügt

- Archiv-Import mit `--gap`: Produkt-Verläufe zwischen Archivgrenze und erstem eigenen Abruf aus einem späteren Export ergänzen; Probelauf und Wiederanlauf ohne Überschreiben vorhandener Reihen.

- Pokémon-Produkte mit eindeutiger Zuordnung erhalten US-Marktpreise über TCGCSV. Der Archiv-Import unterstützt Produkt-Verläufe und ergänzt neue Preisreihen auf bereits archivierten Tagen.
- Katalog nach Wert sortieren und jede Sortierung umdrehen, über das Auswahlfeld oder einen Klick auf den Spaltenkopf; Set-Seite, alle Karten und Produkte.
- Filter „Mindestwert“ im Katalog (ab 1, 5, 10, 50 oder 100 in der ersten Kontowährung), ab Profil Sammler.
- Set-Auswahl mit Suchfeld im Katalog und im Bestand.
- Einrichtungscode für das erste Konto: Auf einer leeren Instanz verlangt die Registrierung den Code, den jeder Start ohne Konto ins Log schreibt und im Datenordner (`setup-code`) ablegt. So wird nicht Admin, wer zufällig zuerst kommt. Wer per HTTP registriert, schickt ihn als Kopfzeile `X-Setup-Code`.
- Die Übersicht zeigt Admins nach der Einrichtung, ob Katalog oder Preise noch laden, und aktualisiert sich dabei selbst; hängt der Lauf, führt ein Link zur Verwaltung.
- Der Einrichtungsassistent weist darauf hin, dass Packbinder nicht selbst sichert.
- Einzelkarten und Sealed für Yu-Gi-Oh!, Cyberpunk, One Piece, Riftbound und Digimon; Cardfight!! Vanguard als Sealed. Nummern, Set-Namen und Seltenheiten ergänzen die jeweiligen Detailquellen. Unklare Drucke bleiben sichtbar. Riftbound erhält 441 belegte Zuordnungen für Mehrfachdrucke.
- CSV-Importe aus ManaBox, Dragon Shield und Collectr: Formaterkennung, Set-/Nummernabgleich und Hinweise an offenen Zeilen unter „Zu klären“.
- Katalogkorrekturen direkt an Karten und Produkten vorschlagen, unter „Prüfen“ bestätigen und als Admin zurücknehmen. Bestätigte Änderungen bleiben nach dem nächsten Abgleich erhalten.
- Eigene Kartenfotos als Katalogbild freigeben, wie bisher bei Sealed.
- Optionaler Monatsbericht per Mail mit Marktwert, Veränderungen, neuen Posten, Verkäufen sowie Gewinnern und Verlierern; ohne Einstandszahlen, mit Abmeldelink.
- Eigener SMTP-Server als Alternative zu Resend, einschließlich Testmail und Anzeige des Mailwegs in der Verwaltung.
- Offene Registrierung mit Bestätigung der Mailadresse und optionaler Höchstzahl Konten in der Verwaltung. Unbestätigte Konten zählen mit; das erste Konto bleibt immer möglich.
- Öffentlicher Code-Spiegel und Docker-Image für amd64 und arm64 unter `ghcr.io/packbinder/packbinder`, gebaut und geprüft aus dem Spiegel.
- Projektseite mit Wissensartikeln und Spieleinstiegen; Link „Über Packbinder“ in der App. Die Projektseite verlinkt die Registrierung auf app.packbinder.com.
- Themenfilter für Ideen und übersichtlichere Verwaltung der Startpflege, Themes und Kontolöschung.
- Für Beitragende: `pnpm module:new` legt das Gerüst eines Spiel-Moduls an, `pnpm module:check` prüft es und nennt je Fehler Datei und Feld; die Anleitung in CONTRIBUTING führt Schritt für Schritt bis zum Probelauf.

### Geändert

- Katalogseiten zeigen Kopf und Filter sofort, die Liste lädt dahinter.
- Der Docker-Healthcheck überlässt die Zeitgrenze Docker (`--health-timeout`) und nennt bei einem Fehlschlag den Grund im Health-Log (`docker inspect`).

### Behoben

- Übersicht und Bestand laden schneller, insbesondere bei großen Sammlungen.
- Neue Sets haben beim Nachziehen fehlender Kartenbilder Vorrang; die Rotation verhindert Blockaden durch dauerhaft bildlose Sets.
- Vollständigere Preisreihen: TCGplayer-Schlüssel im Paket, Lorcana-Schlüssel auch bei vorhandenen Objekten, Pokémon-USD-Archiv und lückenloses Ergänzen von Archiv-Folgedateien. Leere Preisimporte melden einen Fehler.
- Widerrufene Quellenschlüssel werden beim erneuten Abgleich entfernt; vertauschte Drucke lassen sich dadurch korrigieren.
- Umzug aus PKMN Studio: Eine Cardmarket-ID aus PKMN Studio zählt nur noch, wenn die Kartennummer im Katalog passt. Sonst sucht der Umzug über Set und Nummer oder legt die Zeile unter „Zu klären“ ab; die Preishistorie überspringt solche Karten.

### Sicherheit

- Der private Bildspiegel einschließlich gespeicherter Kopien steht ausschließlich Admin-Konten zur Verfügung.
- Das Docker-Image enthält nur Laufzeitdateien. Das bisherige Image bleibt dauerhaft privat.
- CSV-Exporte schützen Werte auch beim Öffnen mit abweichendem Listentrenner.
- Next.js auf 16.4.6 und die Entwicklungs-Abhängigkeit `minimatch` auf 11 aktualisiert.
- Vite im Abhängigkeitsbaum auf 7.3.8 gehoben (Override, better-auth → vitest); kritische Lücke GHSA-p4f5-76q4-ffq7 im Produktionsbaum geschlossen.

## [0.1.0] - 2026-11-13

Erste Version für Betreiber, die Packbinder selbst hosten: ein Docker-Image für amd64 und arm64 mit einem Daten-Ordner.

### Hinzugefügt

- **Passkeys:** Anmeldung per Fingerabdruck, Gesicht oder Geräte-PIN; bis zu zehn Passkeys im Konto verwalten, Passwort als zweiter Weg.

- **Katalog-Filter:** Karten nach Seltenheit, Produkte nach Produktart und Set einschränken, auch „Ohne Set“.
- **CSV-Import:** Bestand aus einer Datei übernehmen; jede Zeile landet in „Zu klären“ und wird dort bestätigt, mit Vorschau ohne Änderung.
- **Status „bestellt“:** Posten, die gekauft, aber noch nicht da sind; sie zählen erst nach „Eingetroffen“ zum Bestand.
- **Abschlag:** Wert von Karten je Zustand und Sprache abstufen, je Konto, Standard aus.
- **Grading:** Karten als gegradet führen (Firma, Note, Zertifikat) mit Kennzeichen und Filter „Nur gegradet“. Der Wert bleibt der der Rohkarte, ohne Grading-Aufschlag; ein Abschlag je Zustand gilt dort nicht.
- **Preis-Hinweise:** Auf Wunsch zeigt eine eigene Seite, welche Posten sich in den letzten 7 Tagen über eine gewählte Schwelle bewegt haben, je Währung getrennt nach gestiegen und gefallen. Standard aus, ohne Mail.
- **Zielpreis:** Wünsche bekommen einen Zielpreis; die Liste nennt „Zielpreis erreicht“ und filtert danach.
- **Karten im Katalog:** Neben Sets und Produkten zeigt der Reiter „Karten“ alle Karten eines Spiels, mit Set an jeder Zeile, Filter nach Set, Suche nach Name oder Nummer.
- **Set-Filter im Bestand:** Die Kartenlisten lassen sich auf ein Set mit eigenen Posten begrenzen.
- **Kartenbilder über den Bildspiegel:** Ist ein Spiegel eingerichtet, kommen Kartenbilder zuerst von dort, auch für Karten ohne Bildverweis; fällt er aus, greift nach kurzer Frist die Quelle.
- **Wertverlauf übernehmen:** Befehl `import:value-history` schreibt einen früheren Wertverlauf einmalig ins Konto, nur vor dem ersten eigenen Tagesstand.

- **Konten:** Anmelden mit E-Mail und Passwort, das erste Konto wird Admin. Jedes Konto sieht nur die eigenen Daten;
  Admins verwalten Konten und Einstellungen der Instanz.
- **Katalog:** Pokémon, Magic: The Gathering und Lorcana mit Karten und Sealed, One Piece und Riftbound mit Sealed.
  Das Image bringt ein signiertes Katalog-Paket mit; die Instanz startet damit auch ohne Netz und hält gleiche IDs auf
  allen Instanzen.
- **Paket-Download:** Die Instanz holt sich das neueste signierte Katalog-Paket selbst und übernimmt es erst nach der
  Prüfung der Signatur.
- **Bestand:** Karten und Produkte mit Menge, Kaufpreis, Kaufdatum und Notiz, in Ordnern. Eigene Produkte lassen sich
  anlegen und von anderen Konten bestätigen.
- **Wert und Tagesstand:** Der Sammlungswert wird täglich festgehalten und als Verlauf gezeigt, je Spiel und gesamt.
- **Preise:** Marktpreise täglich aus freigegebenen Quellen, in Euro und US-Dollar. Ein Profil legt fest, für welche
  Karten Preise und Verläufe gespeichert werden; die Ersteinrichtung fragt es ab.
- **Öffnen mit Einstand:** Ein Sealed-Produkt lässt sich öffnen; sein Einstand verteilt sich nach Marktwert auf den
  Inhalt. Geöffnete Produkte bleiben im Archiv sichtbar.
- **Umzug aus PKMN Studio:** Bestand und Preishistorie lassen sich übernehmen; was nicht eindeutig zuzuordnen ist, steht
  im Konto unter „Zu klären“.
- **Export und Wiederherstellen:** Das eigene Konto als JSON oder CSV exportieren und aus dem JSON wiederherstellen.
- **Addons:** Ein Vertrag für Erweiterungen, die mit dem Image ausgeliefert werden; v0.1 enthält noch kein Feature-Addon.
- **Themes:** Zwei mitgelieferte Themes und eigene Themes je Konto.
- **Sprachen:** Deutsch und Englisch, einstellbar je Konto.

### Sicherheit

- **Wiederherstellung:** Passwort-Reset widerruft Passkeys und Sitzungen atomar. Abgelaufene Sitzungen und Anmelde-Anfragen werden täglich gelöscht.
- **Anmeldung:** Ein Browser, der sich schon angemeldet hat, wird von einer fremd ausgelösten Kontosperre nicht ausgesperrt (Geräte-Cookie). Je Konto höchstens zehn Fehlversuche je Stunde.
- **Passwörter:** Neue und geänderte Passwörter brauchen mindestens zwölf Zeichen; bestehende kürzere melden sich weiter an.
- **Registrierung:** Bei geschlossener Registrierung verrät die Antwort nicht, ob eine E-Mail ein Konto hat.
- **Kopfzeilen und Auskunft:** Sicherheits-Kopfzeilen auf allen Routen, HSTS bei https. `/api/health` nennt ohne Admin-Sitzung nur `status` und `db`. `robots.txt` sperrt alle Crawler.

### Geändert

- **Menü am Desktop:** „Hinzufügen“ steht in der oberen Leiste zuletzt, hinter „Katalog“ und „Prüfen“; Suche, Auge und Zahnrad bleiben rechts daneben. Am Handy bleibt das Plus in der Leiste unten in der Mitte.
