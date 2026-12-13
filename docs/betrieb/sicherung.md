# Sicherung und Rücksicherung des Datenordners

Packbinder sichert nicht selbst (MVP-Spec §3). Gesichert wird der ganze Datenordner `DATA_DIR`:

| Was | Datei | Wie oft (Empfehlung) |
| --- | --- | --- |
| Hauptdatei (Konten, Bestand, Katalog, Tagesstände, `price_fetch`) | `packbinder.sqlite` (WAL) | täglich |
| Sitzungsgeheimnis | `auth-secret` | einmal, nach jeder Änderung |
| Preisdateien je Spiel (Spec Preise §4.1) | `prices/<spiel>.sqlite` (WAL) | mindestens wöchentlich |
| Eigene Fotos der Konten (Spec Bilder B4) | `images/user/` | täglich, mit der Hauptdatei |
| Freigegebene Fotos als Katalogbild (Spec Bilder B1d) | `images/shared/` | täglich, mit der Hauptdatei |

Der Quellen-Cache `cache/`, `prices/quarantine/`, die kopierten Katalogbilder `images/catalog/` und die heruntergeladenen
Katalog-Pakete `catalog/` müssen nicht in die regelmäßige Sicherung. Fehlende Katalogbilder lädt die Instanz beim nächsten Anzeigen
neu (Spec Bilder B2). Fotos unter `images/user/` und `images/shared/` sind dagegen nicht neu ladbar; sie gehören zur Hauptdatei,
denn ihre Zuordnung steht dort. `tmp/` enthält nur laufende Uploads (Fotos als ZIP) und muss nicht gesichert werden. Fehlt `catalog/`, lädt der nächste volle Katalog-Lauf die aktuelle Version neu; bis dahin gilt das
mitgelieferte Paket.

## Rücksicherung und Erststart nur abgeschirmt

Auf einer Instanz ohne Konten wird Admin, wer sich zuerst registriert; die Registrierung verlangt dafür den Einrichtungscode aus dem Log bzw.
`DATA_DIR/setup-code` ([Konten](../architektur/konten.md#einrichtungscode-spec-erster-start)). Eine Rücksicherung des Datenordners bringt die Konten
vor dem Start zurück; dann entsteht kein Code und kein Erstkonto. Ein Konto-Export lässt sich dagegen nur in ein angemeldetes Konto
wiederherstellen, auf leerer Instanz also erst nach dem Erstkonto mit Code. Der Code ersetzt keinen Zugangsschutz: Rücksicherung und Erststart mit
leerem `DATA_DIR` weiterhin nur ohne öffentlichen Zugang oder hinter einem Zugangsschutz; geöffnet wird erst, wenn das eigene Konto angelegt bzw.
die Daten zurückgespielt und geprüft sind.

## Vollständige Rücksicherungsprobe bei laufender Originalinstanz

Die Originalinstanz bleibt an. Für die Probe ausschließlich einen **neu angelegten** Ordner
oder ein neues Volume verwenden; nie das produktive Datenvolume einbinden.

1. Frische Sicherung über die SQLite-Backup-API erstellen: Hauptdatei und jede Preisdatei,
   dazu vorhandene Fotos unter `images/user/` und `images/shared/`. Die Hauptdatei ebenfalls
   mit `.backup` sichern, nicht mit einer Dateikopie des laufenden WAL-Bestands.
2. Die Archive in den neuen Datenordner entpacken, Eigentümer und Schreibrechte für den
   Containerbenutzer setzen. Kein altes WAL/SHM aus einer anderen Sicherung dazumischen.
3. Jede zurückgespielte SQLite-Datei mit `PRAGMA integrity_check` prüfen (`ok`). Konten,
   Posten über alle Status, Tagesstände und Zahl der Preisdateien mit dem Original vergleichen:
   `SELECT count(*) FROM user`, `collection_entry`, `collection_snapshot` sowie
   `prices/*.sqlite`. Original ausschließlich mit readonly-Verbindung lesen. Unterschiede
   durch laufende Jobs gesondert erklären; nicht still als bestanden werten.
4. Mit genau dem laufenden Image starten, ohne Tunnel, Portfreigabe oder externe Netzverbindung:

   ```bash
   docker run -d --name restore-probe --network none \
     -e CATALOG_UPDATE=false -e CATALOG_URL=off \
     -v <neuer-datenordner>:/data <laufendes-image>
   docker exec restore-probe node -e \
     'fetch("http://127.0.0.1:3000/api/health").then(async r=>console.log(r.status,await r.text()))'
   ```

   Erwartet: HTTP 200 und `status=ok`, `db=ok`. Mit `docker inspect` Netzwerk `none` und
   leere Portbindungen prüfen. Keine Mailkonfiguration übernehmen. Preisdateien wurden
   in Schritt 3 separat geprüft; der Health-Aufruf ohne Admin-Sitzung zeigt sie nicht.
5. Die **entfernte** Offsite-Kopie herunterladen, entschlüsseln und byteweise bzw. per
   SHA-256 mit der lokalen Sicherung vergleichen. Ein erfolgreicher Upload oder eine
   lokale verschlüsselte Datei allein beweist keine lesbare Offsite-Sicherung.
6. Probe-Container entfernen und danach ausschließlich das neu angelegte Probe-Volume bzw.
   den Probeordner mit den entschlüsselten Kopien löschen. Live-Health und unveränderten
   Startzeitpunkt/Neustartzähler prüfen. Datum, Image, Anzahlen und Abweichungen protokollieren.

Hauptdatei und Preisdateien sind jeweils konsistent; die nacheinander laufenden Backups
bilden keinen atomaren Stand über alle Dateien. Für einen gemeinsamen Zeitpunkt braucht
es ein gesondertes Wartungsfenster mit gestoppter App.

### Konfiguration und Sitzungsgeheimnis

Eine Datensicherung ersetzt keine Sicherung der Konfiguration. Wenn `BETTER_AUTH_SECRET`
gesetzt ist, hat es Vorrang vor `auth-secret`; die Datei kann dann fehlen. Für eine echte
Rücksicherung das ursprüngliche Geheimnis aus der geschützten Konfigurationsquelle setzen,
sonst gelten bestehende Sitzungen nicht weiter. Niemals Geheimnisse in Befehlszeilen,
Protokolle oder Nachweise übernehmen. Eine abgeschirmte Datenprobe darf ein eigenes
Geheimnis erzeugen; sie belegt dann nicht den Erhalt bestehender Sitzungen. Bei Nutzung
der Datei muss `auth-secret` tatsächlich Teil der Sicherung sein.

## Preisdateien sichern

Bei laufender Instanz über die **SQLite-Backup-API**, nie durch Kopieren der Datei (die Kopie wäre ohne `-wal` unvollständig):

```bash
for f in /pfad/zum/datenordner/prices/*.sqlite; do
  sqlite3 "$f" ".backup '/sicherung/prices/$(basename "$f")'"
done
```

`.backup` liest einen vollständigen, in sich stimmigen Stand, auch während der Worker importiert. Bei gestoppter Instanz genügt
eine Dateikopie samt `-wal` und `-shm`.

## Preisdatei zurücksichern

1. App stoppen (`docker compose stop`).
2. Die gesicherte `<spiel>.sqlite` nach `DATA_DIR/prices/` legen; ein vorhandenes `<spiel>.sqlite-wal` und `-shm` gehören zu
   der Datei, die ersetzt wird, und werden mit entfernt bzw. aus derselben Sicherung zurückgelegt.
3. App starten. Die zurückgelegte Datei bringt ihren eigenen `import_run` mit; ein falscher Datenstand entsteht nicht. Tage
   zwischen Sicherung und Rücksicherung bleiben Lücken im Verlauf.

## Beschädigte oder fehlende Preisdatei

- **Beschädigt** (`integrity_check`, Schema oder Version nicht lesbar): Der Worker verschiebt sie samt `-wal`/`-shm` nach
  `prices/quarantine/<spiel>-<Zeit>.sqlite*` und baut neu auf. Die Verwaltung (Instanz → Preisdaten) zeigt einen Hinweis mit
  Datum und Pfad; `/api/health` meldet das Spiel bis zum ersten erfolgreichen Abruf als `rebuilding`. Wer den Verlauf
  behalten will, legt vor dem nächsten Abruf eine Sicherung zurück (oben).
- **Fehlend**: `/api/health` meldet `missing`, der nächste Abruf legt die Datei neu an.
- **Löschen**: Verwaltung → Instanz → Preisdaten → „Preisdaten dieses Spiels löschen“ (nur Admins). Das läuft im Worker in
  der Warteschlange der Preis-Jobs; die App schließt ihre Verbindungen vorher.

## Health

`GET /api/health` liefert `status` (nur die Hauptdatei) und `db`, mehr ohne Admin-Sitzung nicht. Mit Admin-Sitzung kommen `version` und je eingeschaltetem Spiel
`prices: { <spiel>: ok | missing | broken | rebuilding | migrating }` und `pricesDegraded` (mindestens ein Spiel `missing`,
`broken` oder `rebuilding`; `migrating` liest über den Altadapter weiter). Umsetzung: `src/core/pricing/store/health.ts`.
`images` ist `off` (Bilder aus), `ok` oder `low-space`: Dann sind auf dem Datenträger von `DATA_DIR` weniger als `IMAGE_MIN_FREE_MB`
frei, und Bilddownloads stehen still; vorhandene Bilder bleiben.
