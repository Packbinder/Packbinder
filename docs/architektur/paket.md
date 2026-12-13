# Katalog-Paket

Verbindliche Detailregeln zur [Landkarte](../../AGENTS.md). Pfade im Text gelten ab Repo-Wurzel.

## Katalog-Paket `catalog/v1` (M3b Teil 3a/3b)

- Gemeinsame strikte Schemas: `src/core/catalog/package-format.ts`; Version `YYYYMMDD.N`
  wird numerisch verglichen. Paket-Dateien: `index.json`, `manifest.json`, je Spiel
  `*.jsonl.gz`, `ids.jsonl.gz`, `revocations.jsonl.gz`, Datenlizenz und `licenses/`,
  `SHA256SUMS` und Ed25519-Signatur `SHA256SUMS.sig`.
- Vertrauen: `catalog/keys/*.pub`, gesperrte Dateinamen in `revoked.txt` (Schlüsselwechsel). Der öffentliche
  Produktionsschlüssel liegt hier; private Schlüssel gibt es ausschließlich als ausdrücklich
  öffentliche Testschlüssel in `tests/fixtures/catalog-keys/`.
- Datenlizenz: `catalog/LICENSE-DATA.md` (CC BY-NC 4.0, IDs/Zuordnung frei, offizielle
  Images auch für Hoster; Fremdlizenzen bleiben erhalten).
- Einlesen: `src/core/catalog/package-import.ts` authentifiziert zunächst Manifest und `index.json`.
  Ohne angefragtes Paketspiel (`skipped: no-matching-games`) oder mit allen angefragten
  Paketspielen derselben Version bereits `complete` (`skipped: already-complete`) öffnet
  es keine Nutzdaten. Andernfalls prüft es vor jeder DB-Änderung eine signierte Dateikopie:
  Kopie/Hashes aller Dateien und IDs/Widerrufe vollständig, Einträge (Schema, Schlüssel,
  Rechte, Verweise, Anzahlen) nur der angefragten Spiele. Doppelte Schlüssel zwischen
  angefragtem und nicht angefragtem Spiel fallen erst beim gemeinsamen Prüfen auf.
  CLI-`verify`, Worker mit `games: []`, Versiegeln und Daten-CI prüfen alle Spiele.
  Danach idempotente Stapel bis 100 mit vorbereiteten Statements je Stapel
  (`src/core/db/package-statements.ts`); `importing` wird nach Neustart fortgesetzt.
  Konflikte stehen in `catalog_package_conflict`, lokale Inhalte bleiben erhalten.
- `CATALOG_PACKAGE=on|off` (Standard `on`), `CATALOG_PACKAGE_DIR` (Standard
  `<cwd>/catalog/package`), `CATALOG_PUBLIC_KEYS` (Standard `<cwd>/catalog/keys`).
  `off` lässt Quellenabgleiche mit lokalen IDs laufen und schaltet auch den Download ab.
  Fehlt `manifest.json` (auch bei fehlendem Ordner), meldet der Paketschritt
  `{ skipped: 'no-package' }` ohne Fehler; Quellenabgleiche laufen weiter. Bei vorhandenem
  Manifest bleiben fehlende Paketdateien und ungültige Pakete Fehler.
- Download (M6 R1, `src/core/catalog/package-download.ts`, Worker-Aufgabe `download`):
  `CATALOG_URL` (Standard `https://data.packbinder.com/catalog/v1/`, `off` = kein Download; nur
  `https://`, `http://` nur auf Loopback). Server-Format: `<url>/latest.json`
  (`{"format":1,"version":"YYYYMMDD.N"}`, höchstens 4 KiB, nicht signiert, nur Wegweiser) und
  `<url>/<version>/` mit `SHA256SUMS`, `SHA256SUMS.sig` und jeder dort genannten Datei.
  Ablauf: Wegweiser nach Schema prüfen, erst dann einen Pfad bilden; nicht neuer als das
  vorhandene gültige Paket → Ende ohne Änderung; älter als die Untergrenze (unten) → `PACKAGE_OLDER`
  ohne Änderung, dieselbe Version wie die Grenze lädt er nach Verlust von `DATA_DIR/catalog/` neu. Signatur über `SHA256SUMS` vor jeder Nutzdatei
  (`verifySignature`, `revoked.txt` gilt), Pfade wie `readSignedManifest` (`parseSums`); jede Datei
  gestreamt und gehasht nach `DATA_DIR/catalog/incoming/<version>/`, dann `verifyPackage` und
  gleiche Manifestversion, dann `rename` nach `DATA_DIR/catalog/packages/<version>/`.
  Grenzen: 1 GiB je Paket, 512 MiB je Datei, `SHA256SUMS`/`manifest.json`/`index.json` je 1 MiB und
  `.sig` 1 KiB (`METADATA_LIMITS`, auch in `readSignedManifest` und `verifyPackage`), 30 s bis zur
  Antwort, 30 Minuten je Lauf, höchstens drei Weiterleitungen auf denselben Origin, keine Cookies,
  `User-Agent: Packbinder/<version>`. `incoming` wird zu Beginn und am Ende jedes Laufs gelöscht.
  Nach einem Download bleiben die neue Version und die in `catalog_package_state` eingelesenen;
  übrige Versionsordner werden gelöscht, das Image-Paket nie. Symlinks: zu Beginn jedes Laufs prüft
  `assertCatalogPaths` (`package-paths.ts`) `catalog`, `incoming`, `packages` und jeden Versionsordner per `lstat`
  (Schutz gegen vorhandene Symlinks; wer während des Laufs im Datenordner schreiben kann, ist nicht abgedeckt); ein Symlink oder ein realer Pfad außerhalb von
  `realpath(DATA_DIR)/catalog/` bricht mit `PATH_UNSAFE` vor jeder Änderung und jedem Abruf ab.
  Gelöscht wird nur über `removeCatalogDir`, nie `realpath(CATALOG_PACKAGE_DIR)` und kein Ordner,
  der es enthält. Fehlercodes (`NETWORK`, `TIMEOUT`, `PATH_UNSAFE`, `PACKAGE_OLDER`,
  `HTTP_<status>`, `SIGNATURE_INVALID`, `CHECKSUM_INVALID`, `PATH_INVALID`, `TOO_LARGE`,
  `LATEST_INVALID`, `VERSION_MISMATCH`, `REDIRECT_FORBIDDEN`, `REDIRECT_LIMIT` und Prüfcodes)
  stehen als `results.download.error` im Job-Ergebnis und als letzter Stand in `instance_meta`
  (`catalogDownload`, `src/core/catalog/download-state.ts`); die Verwaltung zeigt ihn.
- Untergrenze: `packageFloor` (`package-import.ts`) ist die höchste je eingelesene Version über alle
  Spiele aus `catalog_package_state` (wird nie gelöscht, je Spiel nur aufwärts). Download, Wahl und
  Import nehmen nie ein älteres Paket, auch nicht für ein Spiel ohne Paketstand (`PACKAGE_OLDER`);
  das schützt vor einem zurückgesetzten Wegweiser nach Verlust von `DATA_DIR/catalog/`.
- Wahl des Pakets: `currentPackageDir` (`package-import.ts`) nimmt das neueste Paket mit gültig
  signiertem Manifest und vorhandenen Nutzdateien (`assertPayloadPresent`: jede Datei aus
  `SHA256SUMS` liegt als Datei vor; Größen stehen nicht im Paket, den Hash prüft erst
  `verifyPackage`) ab der Untergrenze aus `CATALOG_PACKAGE_DIR` und `DATA_DIR/catalog/packages/`
  (Ordnername = Version, Gleichstand → Image). `packageDue`, Runtime-Start, Download und die
  Verwaltung nutzen sie; ohne gültiges Paket bleibt es beim Image-Ordner. Die Worker-Aufgabe
  `package` importiert über `importCurrentPackage`: scheitert Lesen oder Prüfen eines Kandidaten,
  wird ein heruntergeladener verworfen (der nächste Download lädt dieselbe Version neu) und der Lauf
  fällt auf den nächstbesten Kandidaten zurück, nie unter die Untergrenze. Andere Fehler (Datenbank,
  `PACKAGE_OLDER`) beenden den Lauf ohne Rückfall.
- `catalog-sync` verarbeitet zuerst Pakete aller eingeschalteten Spiele, dann Quellen;
  Paketfehler stehen im Ergebnis. Volle Läufe (Timer, Nachholen, Admin) laden vor dem Paket
  herunter; reine Paketläufe (Start, Einschalten) nie. Ein Download-Fehler macht den Job nicht rot. Bei `CATALOG_UPDATE=false` lösen Start und Einschalten
  einen Paketlauf ohne Quellen aus. Einschalten während eines Laufs merkt einen Nachlauf
  vor, auch bei Quellenfehlern. Worker-Aufgaben `sync`, `package` und `download` teilen dasselbe
  Artefakt; `pnpm test:standalone` führt sie außerhalb des Checkouts aus, den Download über einen
  lokalen Server. Tests, E2E, Rauchtest (j)/(k) und `scripts/probe.ts` laufen mit `CATALOG_URL=off`;
  die Speicherprobe (`test:memory`) lädt 135.000 Karten über Loopback.
- TCGCSV-Preisschlüssel aus den TCGplayer-IDs der Katalogquellen bleiben im Paket (TCG-10); Preiswerte
  bleiben ausgeschlossen. Vor Veröffentlichung eines solchen Pakets müssen die Verbraucher die korrigierte
  App-Version verwenden: ältere Verifier lehnen diese Schlüssel noch als `FIELD_FORBIDDEN` ab.
- `keyOnly` gilt je Objekt nach der Herkunft seiner Schlüssel (`fieldOrigin.keys`, sonst die Primärquelle): Gibt diese Quelle nur `keys`
  weiter, geht das Objekt ohne Felder ins Paket. Sealed aus Cardmarket in Spielen mit reiner Schlüsselquelle (Riftbound, Lorcana und
  Cyberpunk ohne Set) behält Name und Kategorie; ein Objekt in einem Set, das nur mit Schlüsseln ausgeliefert wird, bleibt reiner Schlüssel.
- Reine Schlüsselpakete (`keyOnly`, etwa Lorcana) behalten erlaubte `priceKeys`, insbesondere Cardmarket-Zuordnungen.
  Namen, Texte, Nummern und Varianten aus LorcanaJSON bleiben ausgeschlossen. Beim Import ergänzen diese Schlüssel
  bereits lokal vorhandene Objekte; ohne lokale Metadaten entsteht aus einem Schlüsselpaket kein Katalogobjekt.
  Für bestehende Instanzen ist nach dem Fix ein neuer Paketbau im Daten-Repo mit Lorcana nötig; eine neue signierte
  Paketversion wird über den normalen Paketimport eingelesen.
- Bauer: `src/core/catalog/package-build.ts`, Register-Adapter und Prüfung:
  `catalog-data.ts`, SQLite-Sicherung: `src/core/db/backup.ts`. `syncGame` nimmt
  `cacheDir` sowie einen synchronen `onRecord`-Beobachter an; der Bauer zählt damit
  ausschließlich Karten des aktuellen Laufs für Set-Umzüge. Zurückgehaltene Sets bleiben
  `partial`, damit ihr nächster Lauf sie erneut prüft.
- Register-Dateien im Daten-Repo:
  `registry/<spiel>.jsonl` (append-only IDs), `mappings/<spiel>/<quelle>.jsonl`
  (aktuelle Zuordnung mit `active`/`former`), `revocations/<spiel>.jsonl`
  (append-only Widerrufe), `blocked/<spiel>.jsonl` (Sperren), `moves/<spiel>.jsonl`
  (nur melden) und `aliases/<spiel>.jsonl` (append-only: `oldId`, `newId`, `reason`, ISO-`createdAt`, sortiert nach `oldId`). Neue Zeilen werden einsortiert und über Temp-Datei/`rename` geschrieben.
  Das Register enthält ausschließlich freigegebene Schlüssel, keine Slugs oder Inhalte.
  `catalog:check --base` liest Git-Inhalte über eine temporäre Datei ohne stdout-Puffergrenze;
  Registervergleiche und Bauer nutzen Maps/Sets. Der Größentest prüft 100.000 IDs und
  250.000 Zuordnungen sowie einen Bau mit 4.000 synthetischen Karten (je Schritt 120 Sekunden mal `TEST_TIME_FACTOR`, siehe CI).
  Eine bereits vorhandene Objekt-ID reserviert dieselbe Register-ID für dieses Objekt.
  Treffen sonst zwei lokale Objekte auf dieselbe Register-ID, bekommt das erste zulässige
  Objekt in Export-Reihenfolge die ID: Sets vor Objekten, innerhalb der Art lokale IDs
  aufsteigend (SQLite-BINARY). Weitere Objekte werden als Schlüsselkonflikt zurückgehalten;
  Zeitstempel oder Quellen-Reihenfolge entscheiden nicht.
  Bereits von anderen Objekten belegte Paket-IDs führen auch bei lokalen IDs zum Konflikt;
  `seal` lehnt doppelte IDs vor dem Signieren ab.
- Register-Aliase (M4c) verbinden ausschließlich Objekte desselben Spiels und derselben Art, keine Sets.
  `catalog:check` prüft bekannte IDs, eindeutige `oldId`, Zyklen, höchstens fünf Schritte und
  dass eine `oldId` kein Ziel ist (damit keine Register-Ketten). Aktive Zuordnungen auf `oldId` sind verboten;
  ein geprüfter Alias belegt den Wechsel einer Zuordnung auf `newId` ohne zusätzlichen Schlüssel-Widerruf.
  Nur neue Aliase gegenüber `--base` werden auf Schlüssel-Widerrufe an Endpunkten und unterschiedliche aktive
  Schlüssel derselben `keys: one`-Quelle auf beiden Objekten geprüft (Basis und aktuelles Register).
  Spätere Widerrufe sperren bestehende Aliase nicht; Bau und Verifier wenden keinen Endpunkt-Ausschluss an.
  Das optionale, signierte `aliases.jsonl.gz` steht in `index.json`; ohne Aliase bleiben Paketformat und
  Inhaltshash unverändert (`catalog/v1`). Verifier vor M4c akzeptieren diese zusätzliche Datei, wenden sie aber nicht an.
  Import und Bau nutzen `applyPackageAlias` mit der Instanz-Schicht `userdata/instance/catalog-alias.ts`:
  je Alias eine Transaktion, Varianten- und `keys: one`-Konflikte ohne Teiländerung (`alias-variant`, `alias-key`).
  Posten, beförderte eigene Produkte, Kandidaten und bestehende Aliase werden umgehängt; Ziel-Preis-Schlüssel
  und Ziel-Links gewinnen, übrige Schlüssel werden übernommen. Die Posten-Herkunft `via_own_product_id` bleibt erhalten.
  `oldId` bleibt als `retired` erhalten; der eindeutige Druckindex umfasst seit Migration `0007_catalog_alias`
  nur aktive Karten. Die Identitätsabfragen überspringen nur Alias-Quellobjekte; admin-stillgelegte Karten
  belegen ihre Druckidentität weiter. `catalog_print_lookup` sichert die statusunabhängige Suche ab.
  Das Referenz-Gate im Alias-Test erzwingt die vollständige Liste der betroffenen Fremdschlüssel.
  Alias-Ziele mit Paketinhalt werden bis zur Alias-Transaktion zurückgestellt, damit alte Schlüssel und dieselbe
  Druckidentität den Import nicht verhindern. Fehlt das Ziel im reinen Schlüsselpaket und auch lokal, entsteht
  `alias-target`; ein neuer Paketstand kann es nach dem Quellenabgleich erneut versuchen. Bei jedem Alias-Konflikt
  bleibt der zurückgestellte Zieleintrag dieser Paketversion unangewandt; neuer Versuch mit der nächsten Version.
  Der Bauer wendet Aliase vor Quellenabgleich und Export sowie in `apply-register` an; ohne vorhandenes Objekt
  wartet er bis nach dem Quellenabgleich. Konflikte bleiben unangewandt und stehen als „Alias-Konflikt“ im Bericht
  (zählt für `newFindings`); Bau und `apply-register` laufen weiter. Der Export enthält keine stillgelegten Objekte
  oder Alias-Quellobjekte; ihre IDs bleiben im Verzeichnis als `withheld`. Details und Daten-Repo-Änderungen stehen im M4c-Nachweis.
- Befehle (alle Pfade explizit, `pnpm` stets im gepinnten App-Checkout; voller Bau ausschließlich im Daten-Repo):
  `pnpm catalog:package build --data <dir> --work <dir> --out <dir> [--build-id <id>]`;
  `apply-register --data <dir> --out <dir>`;
  `pnpm catalog:check --data <dir> --base <Git-Ref>`;
  **nach erfolgreichem Register-Push** `pnpm catalog:package activate --work <dir>`;
  `seal --out <dir> --version <YYYYMMDD.N> --data-commit <SHA> --key-file <Datei> [--data <dir>] [--build-id <id> --content-hash <hash>]`;
  `verify --dir <Paket> --keys <Öffentliche-Schlüssel>`;
  `keygen --out <dir> --name catalog-signing-<datum>` (Ed25519, privat `0600`, gibt nur Pfade aus, bricht in jedem
  Git-Worktree ab, auch an ignorierter Stelle, überschreibt nichts).
  `apply-register`, `activate`, `seal`, `verify`, `keygen` sind Unterbefehle von `catalog:package`.
  `seal --data` liest Register und `origin/package` aus einem eigenen Checkout desselben Daten-Commits statt aus dem
  Pfad in `build.json` (Seal-Job ohne Container).
  `build --build-id` schreibt die Bau-Identität in `build.json`. `seal --build-id --content-hash` (nur zusammen) bricht vor
  der Signatur ab, wenn `build.json` eine andere Identität oder einen anderen `contentHash` trägt oder der Daten-Checkout
  nicht auf `--data-commit` steht. So signiert ein wiederholter Seal nie den Bau eines anderen Laufs.
  `build` und `apply-register` verlangen einen vorhandenen Datenordner mit `registry/`;
  fehlende Ordner oder Dateien an ihrer Stelle führen vor jeder Änderung zu Exit 1.
  Exit 0/1; `verify` meldet ungültige Pakete mit Exit 2. Ausgaben sind JSON.
  `build` schreibt `entries/`, `register-changes/`, `report.json` und `status.json`
  (`packageChanged`, `registerChanged`, `newFindings`), zusätzlich Bau-Metadaten für
  die getrennten CLI-Schritte. `report.phases` enthält ganzzahlige Millisekunden: `fetchMs`
  (gesamter normaler Abruf einschließlich Cache, Abständen und Wiederholungen), `reconcileMs`
  (Register-Recovery und -Anwendung sowie Quellenabgleich ohne Abrufzeit, mit Verarbeitung
  und Stapelpausen), `exportMs` (Paket-Dateien),
  `registerProposalMs` (Zuordnung/ID-Vorschlag und Registerdateien). Vorbereitung, Hashen und
  Versiegeln sind nicht darin enthalten; die Phasen sind keine Gesamtzeit.
  `activate` ergänzt `activateMaxRSS` in `out/report.json` und `work/report.json` (KiB,
  Prozesshöchstwert einschließlich Registerlesen/-abgleich); der Build-Wert `maxRSS` bleibt
  erhalten. Bei separatem CLI-Aufruf misst das Feld ausschließlich den Aktivierungsprozess.
  Export liest höchstens 500 DB-Zeilen je Seite; Schlüssel und Preise
  werden pro Objekt geladen. `ids.jsonl`, `revocations.jsonl` und `entries/*.jsonl` sind die
  Eingaben für das streamende Versiegeln; `payload.json` bleibt eine gestreamte Diagnosekopie.
  Der Inhalts-Hash bleibt mit dem bisherigen kanonischen JSON kompatibel; `seal` prüft ihn
  vor der Signatur erneut. Nach einem Codewechsel einen begonnenen Bau erneut ausführen.
  `--games <kommagetrennt>` begrenzt nur den Quellenabgleich;
  exportiert werden alle Spiele der Bau-Instanz, einschließlich früherer aktivierter Stufen.
  `--deadline-minutes <N>` begrenzt die Dauer des Quellenabgleichs (positive Minutenzahl).
  Nach Ablauf werden Abrufe und Wartezeiten abgebrochen, keine neuen Sets gestartet und laufende
  sowie übrige bekannte Sets als `partial` gehalten. Export, Bericht und Registervorschlag werden
  mit dem erreichten Stand fertiggestellt; `report.budget` nennt „abgebrochen wegen Budget“ und
  `openSets` mit Spiel, Quelle und ID. Ohne Option gilt nur das Quellenbudget.
  Fehlt im Export ein Spiel aus `published.games`, schlägt der Bau vor dem Schreiben von Paket-
  und Registerdateien fehl; die bisherige Bau-Instanz bleibt gültig.
  `--published <Paketordner>` kann den letzten veröffentlichten Stand vorgeben,
  sonst liest der Bauer `origin/package` bzw. `package` im Daten-Repo.
- Bau-Instanz: `work/current` zeigt atomar auf `gen-<n>`. Nur eine neue Generation wird
  abgeglichen; ohne `activate` bleibt die gültige unverändert. `activate` prüft, dass die
  geplanten Registerdateien vorliegen; der Aufrufer muss vorher ihren erfolgreichen Push
  sicherstellen (`build.yml` im Daten-Repo erzwingt diese Reihenfolge). Wiederanlauf wendet zuerst das
  Register an. Die vorige Generation bleibt erhalten, verwaiste Generationen werden bereinigt.
  Versionsnummern folgen dem veröffentlichten Paket, gleiche Inhalte setzen `packageChanged=false`.
  Der vollständige Register-Abgleich der exklusiven Bau-Instanz läuft je Spiel in einer
  synchronen Transaktion, mit vorbereiteten Statements und nur innerhalb der Transaktion
  angelegten Hilfsindizes für Fremdschlüssel-Kaskaden. Er behält Löschungen, Widerrufe,
  ID-Wechsel, Rechte-Entzug und inzwischen entstandene lokale Objekte bei. Dieser Weg ist
  ausschließlich für den Bauer; Instanz-Importe bleiben bei 100 Einträgen je Transaktion.
- Daten-Bau: Das Daten-Repo pinnt den App-Code und baut das Paket mit den Befehlen oben in der Reihenfolge App-Commit prüfen,
  `probe`, `build`, Bericht und Speicher, `apply-register`, `catalog:check`, Register-Commit und -Push, `activate`; bei verändertem
  Paket folgen `seal` (mit Bau-Identität und `contentHash` des Baus), `verify` und ein Einzel-Commit auf `package`. `force-seal`
  versiegelt auch unveränderten Inhalt mit höherer Version (Schlüsselwechsel). Neue Konflikte oder vermutete Set-Umzüge machen den
  Lauf rot. Der Daten-Bauer bleibt unter 2 GiB; Instanz-Gates bleiben unverändert bei 384 MiB Heap und 1 GiB RSS. Den privaten
  Signierschlüssel bekommt nur der Versiegelungsschritt. Betrieb der Werkstatt (Workflows, Zeiten, Pfade, Schlüssel):
  Betriebsinterna.
- Bericht: „Schlüssel mehrdeutig“ steht als Befund samt `ambiguousKeys`-Zähler im Bericht, setzt
  `status.newFindings` aber nicht; der Workflow bleibt dadurch grün. Primär-Schlüssel-Konflikte
  („Zuordnung belegt“) bleiben neue Konflikte. Fix und Prüfweg.
  Der Bauer führt Mehrdeutigkeiten aus `work/report.json` für übersprungene Objekte weiter;
  neu gelieferte Objekte ersetzen ihre bisherigen Befunde. IDs werden vor dem Bericht auf verfügbare Register-IDs
  normalisiert, Befunde dedupliziert und sortiert. Der Zähler beschreibt damit den zuletzt geprüften
  Gesamtstand, nicht nur die im aktuellen Lauf nachgeladenen Karten.
- Image: `/app/catalog/package/` und `/app/catalog/keys/` werden immer kopiert.
  Ein Ordner ohne `manifest.json` gilt als kein Paket; ein frischer lokaler Checkout
  baut deshalb ohne Daten-Repo-Zugang. Test-Pakete/Schlüssel gehören nur in Probe-Mounts.
  Rauchtest (k) versiegelt sein synthetisches Paket selbst, startet ohne Netz,
  prüft Paket-IDs vor dem Quellenabgleich und `off` mit lokalen IDs auf frischem Volume;
  ein tatsächlich mitgeliefertes Paket wird zusätzlich mit Produktionsschlüsseln geprüft.
- Abnahme und Grenzen: Nachweis Teil 3a
  und Teil 3b mit den ersten echten Laufzahlen.

- Der Wiederanlauf gleicht das vollständige Register vor dem Quellenlauf ab. Die
  Mapping- und Eintragsübergabe an `replaceBuilderRegister` ist ein Iterator; lokale IDs
  und Quellschlüssel werden über vorbereitete Existenzabfragen geprüft, ohne Gesamtarrays
  der lokalen Tabellen. Nach dem Quellenlauf prüft `applyCatalogAliases` nur die Aliase
  erneut, deren Endpunkte nun vorhanden sein können; kein zweiter Vollabgleich.
  Register-Recovery und `apply-register` behalten ihre vollständigen Prüfungen.
  Messung und Grenze: M4-Abschluss.

### Später gelieferte Kartenbilder

Der Paketbau nutzt dieselbe Auswahl in `syncGame` wie der Instanz-Abgleich: ein reservierter Refresh-Platz für ein Set mit
fehlenden Bildverweisen auf aktuellem Detailstand, auch während des Nachladens alter Detailversionen. Ablauf und Budget:
[Bilder – Nachladen](bilder.md#quellen-und-verweise-b1). Nach dem Merge muss der Daten-Bauer den aktualisierten App-Code verwenden;
der nächste passende Lauf übernimmt nachgereichte Verweise automatisch und exportiert sie für TCGdex und MTGJSON. Neue Sets haben dabei Vorrang vor alten bildlosen Sets; zwischen neuen Sets verhindert die Rotation einen dauerhaft blockierenden Bildversuch (Einzelheiten im verlinkten Bilder-Ablauf).
Ein Reset der Detailversion oder eine manuelle Datenbankänderung ist nicht nötig.
