# Bilder: Kopie auf Abruf, eigene Fotos, Sealed automatisch, Karten über den Spiegel

Grundlage: Spec „Set-Fortschritt und Bilder“, Teil B (`docs/superpowers/specs/2026-11-01-packbinder-set-fortschritt-bilder-design.md`),
ADR 0001 §5 und Nachtrag 01.11.2026.

## Quellen und Verweise (B1)

- Bildquellen stehen nur im Quellen-Modul: `images` in `SourceModule` (`src/core/modules/source-module.ts`) mit `attribution`,
  optional `notice`, `hosts`, `minIntervalMs`, `fields` und `url(ref, size, language)`; Größen `small` und `large`. Ungültige Verweise
  ergeben `null`. Der Katalog-Abruf (`src/core/catalog/fetch.ts`) entfernt Bild- und Preisfelder aus jeder Antwort; nur die in `fields`
  genannten Felder der Quelle bleiben (TCGdex `image`, LorcanaJSON `images`), Preise darin nicht. Der HTTP-Cache merkt sich diese Felder;
  ein Cache mit anderen Feldern gilt nicht und wird ohne `If-None-Match` neu geladen.
  - TCGdex (`modules/sources/tcgdex/images.ts`): Verweis `serie/set/nr` aus `image`, URL je Sprache des Postens, sonst Englisch.
  - Scryfall über MTGJSON (`modules/sources/mtgjson/images.ts`): Verweis `identifiers.scryfallId`, Bild unverändert.
  - LorcanaJSON (`modules/sources/lorcanajson/images.ts`): Verweis `<voll>|<vorschau>` aus `images.full`/`images.thumbnail`, mit Hinweis
    „nicht von Disney oder Ravensburger …“.
  - TCGCSV (`modules/sources/tcgcsv/images.ts`): nur Sealed, Verweis ist die TCGplayer-Produkt-ID (`sealed.refFromKey`).
- Der Kern speichert den Verweis als Katalogfeld `imageRef` (`catalog_item.image_ref`, Herkunft in `field_origin.imageRef`). Ins Paket nur
  bei TCGdex und MTGJSON (`packageFields`), Lorcana liefert nur IDs. Bilder selbst kommen nie ins Paket oder Repo.
- Nachladen: `catalog_set_import.details_version`; vollständige Sets unter `CATALOG_DETAILS_VERSION` (`src/core/catalog/apply.ts`) kommen
  verteilt auf die normalen Katalog-Läufe nach: je Lauf und Spiel höchstens `detailsUpgradePerRun` aus dem Manifest (1 bis 100), ohne
  Angabe `DETAILS_UPGRADE_PER_RUN` (10), die neuesten zuerst (`syncGame` in `src/core/catalog/sync.ts`); nur diese meldet `setState` als
  `partial`. Sie zählen zum Refresh-Budget der Loader (`setsToRefresh(10)`). Ein Platz ist für ein vollständiges Set auf aktuellem
  Detailstand mit fehlenden Karten-Bildverweisen reserviert, sofern seine Primärquelle Bilder unterstützt. Vorrang haben datierte
  Sets ab heute minus 90 Tagen (UTC, einschließlich zukünftiger Erscheinungstermine). Beim ersten Bildversuch kommen die neuesten
  Erscheinungstermine zuerst; ein bereits erneut gelesenes Set (`details_at > created_at`) rückt hinter die noch nicht erneut
  versuchten neuen Sets. Danach rotieren die bereits versuchten neuen Sets nach ältestem `details_at`, bei Gleichstand neuester
  Erscheinungstermin und Set-ID. Alte Sets und Sets ohne Datum behalten die Auswahl nach ältestem `details_at`, dann Set-ID;
  sie bekommen den reservierten Platz, wenn kein neues Set mit fehlendem Bildverweis wartet, und bleiben im normalen Refresh. Dafür sinkt das Nachladebudget um eins (Pokémon höchstens 9 + 1, Magic 99 + 1). Auch ohne Nachladebedarf
  steht dieser Bildversuch vor dem normalen Refresh; die übrigen Plätze rotieren wie bisher. Nach jedem vollständigen Versuch
  aktualisiert `set-complete` den Zeitpunkt, auch wenn die Quelle weiterhin keine Bilder hat. So blockiert ein dauerhaft bildloses Set
  andere neue Bildversuche nicht. Sets, die sich
  ohnehin ändern, laden sofort ganz. Neue Loader-Felder erhöhen die Konstante.
  - Später ergänzte Bilder benötigen keine Erhöhung von `CATALOG_DETAILS_VERSION`: `applyBatch` übernimmt das Feld beim erneuten
    Abruf. Pokémon-Set-Hashes enthalten die Bildfelder der einzelnen Karten nicht; der Bildversuch erreicht solche unveränderten Sets
    ausdrücklich. Das gilt für Instanz-Abgleich und Paketbau, beide nutzen `syncGame`.
  - Erwartete Dauer bei täglichem `catalog-sync` (04:23): Pokémon rund 200 Sets, also etwa drei Wochen (je Lauf rund 1.250 Kartenabrufe,
    gut zwei Minuten bei 100 ms Abstand); Magic rund 750 Sets, bei 100 je Lauf etwa acht Tage (ein Abruf je Set, 250 ms Abstand; das hält die
    Zahl der Paket-Commits im Daten-Repo klein); Lorcana sofort, weil die Bildfelder den Set-Hash ändern.
    Preise und Tagesstände warten in der gemeinsamen Worker-Queue auf den laufenden Katalogabgleich; die Pausen zwischen den Stapeln
    lassen konkurrierende Datenbankschreiber durch. Instanzen mit Paket (`CATALOG_URL`) bekommen die Verweise im selben Takt über
    das Paket.
- Gates: `game-agnostic` verbietet Bild-Hosts der Module im Kern, `image-paths` verbietet Cardmarket in jedem Bildpfad.

## Kopie auf Abruf (B2)

- Schalter in `instance_meta` (`src/core/images/settings.ts`): `images:enabled` (Standard aus, Wahl in der Ersteinrichtung und in der
  Verwaltung → Instanz → Bilder) und je Quelle `images:source:<id>:enabled` (Standard an).
- `GET /api/images/catalog/<itemId>/<small|large>[?lang=]` (`catalogImage` in `src/core/images/catalog.ts`): nur mit Sitzung, Bilder an,
  Objekt aktiv in eingeschaltetem Spiel. Liefert `private, no-cache` mit `ETag` aus dem SHA-256 der ausgelieferten Bytes (`304` nur,
  solange dasselbe Bild geliefert würde), sonst `404`; die Oberfläche zeigt dann den Platzhalter. Objekte ohne Bildstufe haben keine
  Adresse (`catalogImagePaths`) und erzeugen keine Anfrage. Vor jedem Abruf prüft `catalogImage` die gespeicherten Kopien aller Stufen in
  Rangfolge; erst dann wird geladen.
- Laden (`src/core/images/download.ts`): nur Hosts des Moduls über `https` (`http` nur auf Loopback für Testserver), 10 s, 3 MB, Typ nach
  den ersten Bytes (WebP, JPEG, PNG), Weiterleitung nur auf erlaubte Hosts und mit Token nur zum selben Ursprung; je Quelle höchstens 4
  gleichzeitig mit Mindestabstand und höchstens 200 Wartende (darüber sofort ohne Bild, ohne gemerkten Fehlschlag und ohne Abstand), gleiche Bilder einmal, Fehlschlag eine Stunde gemerkt.
- Speicher (`src/core/images/store.ts`): `DATA_DIR/images/catalog/<quelle>/<aa>/<sha256(url)>.<ext>`, atomar über Temp-Datei und `rename`
  (scheitert Schreiben oder `sync`, fällt die Temp-Datei weg; ein zwischen Prüfung und Öffnen entferntes Bild gilt als nicht im Speicher);
  jeder Ordner bis zum Ziel ist kein Symlink und liegt real unter `DATA_DIR/images/` (`PATH_UNSAFE` sonst). „Zuletzt gezeigt“ ist die
  Änderungszeit (höchstens minütlich). `IMAGE_CACHE_MAX_MB` (optional) entfernt die am längsten nicht gezeigten; `IMAGE_MIN_FREE_MB`
  (Standard 2048) stoppt Downloads, Verwaltung und `/api/health` mit Admin-Sitzung (`images: off | ok | low-space`) nennen den Grund.
- „Bilder löschen“ in der Verwaltung entfernt nur `images/catalog/` (mit Größe); Fotos bleiben.

## Anzeige (B3)

- `ItemImage`/`ItemThumb` (`src/components/app/item-image.tsx`): klein in Listen mit `loading="lazy"`, ein Klick öffnet das große Bild;
  ohne Adresse oder bei `404` der Platzhalter je Art und Kategorie. Alt-Text: Name mit Set und Nummer.
- Katalog (Set-Seite, Sealed), Bestand (Karten in der Sprache des Postens; eigenes Foto geht vor), Erfassen (Vorschau, Treffer), Prüfen.
- Ein Fehlschlag gilt nur für die Adresse, an der er auftrat; eine neue Adresse (etwa ein eigenes Foto) lädt wieder.
- `ImageFooter` nennt die Quellen der gezeigten Bilder klein in der Fußzeile (`imageAttributions`): alle eingeschalteten Stufen, die liefern
  könnten, bei Sealed also freigegebenes Foto („Bilder: Fotos der Nutzer“, `SHARED_PHOTOS`), TCGCSV und Bildspiegel. So fehlt die
  tatsächlich verwendete auch nach einem Wechsel auf die nächste Stufe nie. Die Antwort des Bild-Endpunkts trägt die Herkunft als
  `x-image-source`.

## Eigene Fotos (B4)

- „Foto hinzufügen“ am Posten (`entry-photo.tsx`, `photo-upload.ts`): der Browser verkleinert auf 1200 px und schreibt WebP über `canvas`
  (EXIF und GPS fallen weg); ohne WebP-Ausgabe `PHOTO_UNREADABLE`.
- `POST /api/photos/<entryId>` über `readUpload` (`image/webp`, 1,5 MB), `webpProblem` lehnt Nicht-WebP und EXIF/XMP ab;
  `GET` nur an den Eigentümer. Je Stand eine unveränderliche Datei `DATA_DIR/images/user/<userId>/<entryId>.<sha256>.webp`, Zeile in
  `entry_photo` (Nutzerdaten). Ersetzen schreibt erst die neue Datei, dann die Zeile, dann fällt die alte Datei; ein Fehler (etwa `ENOSPC`)
  verwirft nur den neuen Stand.
- Dateien unter Hash-Pfaden (eigene und freigegebene Fotos) veröffentlicht `publishImage` (`src/core/images/store.ts`) exklusiv per `link`
  und überschreibt sie nie; eine vorhandene Datei gleichen Namens gilt nur mit passendem Hash.
- **Sperren** (`src/core/images/photo-lock.ts`): Wer Fotodateien schreibt oder löscht, tut es unter einer Sperre im Prozess (die
  Instanzsperre lässt nur einen Prozess zu). Je Konto eine Warteschlange (`withAccountPhotoLock`) für Upload, Ersetzen, Löschen, Antrag auf
  Freigabe, Export und Konto löschen; Upload schreibt die Datei, schaltet die Zeile um und löscht den alten Stand darin, gelöscht wird nur
  ein Stand, auf den keine Zeile zeigt. Das Aufräumen (`sweepPhotos`, `sweepSharedPhotos`, Entfernen eines freigegebenen Fotos) läuft unter
  `withPhotoSweepLock`, die alle Kontosperren ausschließt; es liest die Verweise erst darin. Sperren nie verschachteln: Antrag und
  Konto löschen räumen erst nach ihrer Kontosperre auf. Der Zustand der Sperren und Lesereferenzen liegt an `globalThis`
  (`Symbol.for('packbinder.images.photo-lock')`), ebenso laufende Abrufe, gemerkte Fehlschläge, Abstände je Quelle und Cachegröße in
  `catalog.ts` (`packbinder.images.catalog`): Next.js bündelt die Module für API-Routen und SSR/Server Actions in getrennte Kopien.
  `pnpm test:standalone` prüft das am Build (`scripts/check-built-locks.mjs`).
- **Aufräumen**: Dateien ohne Verweis fallen erst ab zehn Minuten Alter (`PHOTO_SWEEP_MIN_AGE_MS`, `SHARED_SWEEP_MIN_AGE_MS`); Dateien eines
  entfernten Postens sofort, auf ihn zeigt nie wieder eine Zeile. Ein Export hält seine Dateien (`holdPhotoFiles`), bis das ZIP fertig
  oder abgebrochen ist; solange löscht sie kein Aufräumen, danach räumt das nächste sie weg. Ausnahme Konto löschen
  (`removeAccountPhotos`): der Ordner fällt sofort, ein laufender Export bricht mit Fehler ab.
- Grenzen: 2.000 je Konto (`PHOTO_LIMITS`), `PHOTO_LIMIT_PER_HOUR` (30, auch je Freigabe-Antrag). Posten löschen und Öffnung zurücksetzen räumen Dateien auf
  (`sweepPhotos`), Konto löschen entfernt den Ordner (`removeAccountPhotos`). Unter `IMAGE_MIN_FREE_MB` entstehen weder eigene Fotos noch
  Freigabe-Kopien (`refuseIfSpaceLow`, `LOW_SPACE`, 507).
- Foto-ZIP (`POST /api/restore/photos`): höchstens ein laufender Upload je Konto und zwei auf der Instanz (`takePhotoUpload` in
  `exchange/photos.ts`, vor der Temp-Datei, sonst `UPLOAD_BUSY`, 429), freier Platz gegen `IMAGE_MIN_FREE_MB` vor dem Schreiben und je 16 MiB
  (`minFreeBytes` im Upload-Vertrag, `LOW_SPACE`, 507), Gesamtfrist 30 Minuten (`PHOTO_UPLOAD_DEADLINE_MS`, 408). Test: `photos.test.ts`.
- Automatisches Zusammenführen (Rundungszwillinge beim Verteilen, Zurücksetzen, „Doch nicht verkauft“; `mergeEntries` in
  `collection/repo/store.ts`) löscht nie einen Posten mit Foto: er bleibt als eigene Zeile stehen.
- Export und Wiederherstellen: [Export](addons-export.md#export-und-wiederherstellen-m4d).

## Sealed automatisch (B7)

Rangfolge in `catalogImage`/`imageCandidates`: (1) freigegebenes Foto, (2) Quellen mit Produktcache in Registrierungsreihenfolge
(heute TCGCSV), (3) Bildspiegel. Jede Stufe lässt sich abschalten (kein Foto, Bildquelle oder Quelle aus, Spiegel ohne Konfiguration
oder Schalter `images:source:image-mirror:enabled` aus).

- **Fotofreigabe** (`src/core/images/shared.ts`, `confirmPhotoRelease` in `src/core/collection/confirm.ts`): Antrag am eigenen Posten (Sealed oder Karte, Spec Katalog korrigieren §5)
  mit Katalogobjekt und Foto, nur mit Rechte-Erklärung (`RIGHTS_REQUIRED`). Die feste Kopie entsteht sofort unter
  `DATA_DIR/images/shared/<itemId>/<hash>.webp`, nur aus einem abgeschlossenen Stand (gelesene Bytes haben den Hash der Zeile, die beim
  Eintragen noch gilt); `photo_release` ist bis zur Bestätigung Nutzerdaten. Bestätigen darf, wer prüfen darf, nie
  das Konto des Antrags (auch kein Admin); danach steht das Foto in `catalog_shared_photo` (Instanzdaten ohne Urheber). Ein vorhandenes
  Katalogfoto bleibt bei einer normalen Bestätigung unverändert (`needs-admin`). Solche Anträge erscheinen in der Verwaltung (älteste 50, danach rücken weitere nach),
  mit bisherigem und vorgeschlagenem Foto. Nur `decidePhotoReplacement` hinter `adminAction` und `assertAdmin` ersetzt oder verwirft sie;
  ein Admin ersetzt nicht mit seinem eigenen Antragsfoto. Der Zustand wird aus dem vorhandenen Katalogfoto abgeleitet; entfällt dieses, ist der Antrag wieder eine erste Freigabe. Tausch des eigenen Fotos und Konto löschen ändern es nicht; der Admin entfernt es in der Verwaltung. Das Antragsfoto liefert
  `GET /api/images/release/<id>` nur an das Konto selbst und Prüfende in ihren Spielen. Aliase nehmen Foto und Anträge mit.
  Ein freigegebenes Foto geht bei jeder Objektart allen anderen Bildquellen vor, bei Karten also auch dem Spiegel und dem Quellbild
  (Test `src/core/images/card-mirror.test.ts`).
- **TCGCSV** (`src/core/images/products.ts`): im Preis-Lauf des Workers, mit demselben Tagesbudget (10.000), nur bei Bilder an, Bildquelle an
  und TCGCSV an. Produktlisten je Gruppe höchstens wöchentlich, 200 Gruppen je Lauf und Spiel, gespeichert in `source_product` und
  `source_product_group`. Zuordnung: vorhandene TCGplayer-ID am Objekt, sonst genau ein Treffer über Spiel, normierten Namen und Set
  (Gruppenname = Set-Name oder Kürzel = Set-Code); ohne Set gilt der Name im Spiel; nur Objekte ohne Sprachangabe oder mit Englisch.
  Mehrdeutig: kein Bild. Die Set-Bedingung steht in SQL, gelesen werden höchstens zwei Treffer.
- **Bildspiegel** (`mirrorSource` in `src/core/images/settings.ts`): nur mit `IMAGE_MIRROR_URL` und `IMAGE_MIRROR_TOKEN`; Abruf
  `<url>/<itemId>/<size>.webp` mit Bearer-Token, gespeichert wie jede Kopie, Nennung „Bilder: Bildspiegel“. Die App kennt die Herkunft
  der Spiegelbilder nicht; befüllt wird er außerhalb der App (Betriebsinterna).

Der private Bildspiegel wird nur Admin-Konten ausgeliefert. Die Bildroute entfernt für alle anderen
Konten diese Stufe aus `imageCandidates`, bevor gespeicherte Kopien gelesen werden; das gilt für
Karten und Sealed. Auch früher gespeicherte Spiegelbilder bleiben ihnen damit verborgen. Es folgt
die nächste erlaubte Quelle oder der Platzhalter. Erfolgreiche Antworten bleiben `private, no-cache`.
Die Sitzung liefert die aktuelle Rolle; eigene und freigegebene Fotos bleiben wie bisher verfügbar.

## Karten über den Spiegel (Spec Karten §2)

- Rangfolge bei Karten: (1) Bildspiegel, (2) Quelle des `imageRef` in der Sprache des Postens, dann Englisch. Eine Karte ohne Verweis hat
  damit eine Adresse, sobald der Spiegel eingerichtet ist; fehlt das Bild dort, greift die nächste Stufe, sonst der Platzhalter. Ohne Spiegel
  ändert sich nichts.
- Ausfall: Für den Spiegel gilt bei Karten eine Frist von 2 s (`MIRROR_CARD_TIMEOUT_MS`). Nach drei Fehlschlägen in Folge (`MIRROR_TRIP`,
  ohne `404`) ruht er eine Minute: Neue Anfragen und solche, die schon im Begrenzer warten (`skip` in `createSourceLimiter`), gehen ohne
  Anfrage zur nächsten Stufe. Erfolg und `404` setzen die Folge zurück. Zustand in `trips` am `globalThis`-Zustand von `catalog.ts`.
- Tests: `src/core/images/card-mirror.test.ts` (Rangfolge, Rückfall bei 404, 503 und Zeitüberschreitung, gespeicherte Kopie ohne
  Spiegelanfrage, ganze Liste bei hängendem Spiegel, Sealed unverändert); Ursache der fehlenden TCGdex-Bilder auf der Instanz:
  Nachweis K1.

## Vorab laden (B6)

`pnpm images:prefetch --game <spiel> [--size small|large]`, im Image `node dist/images/prefetch.mjs` (`src/core/images/prefetch.ts`):
kein Knopf in der Oberfläche. Nur bei gestoppter App unter `packbinder.lock`, aktuellem Schema, Bilder an und eingeschaltetem Spiel;
ein Bild je Anfrage, nacheinander, mindestens 1 s Pause ab Ende der vorigen Anfrage, bei `429`/`5xx` wachsender Abstand. SIGINT/SIGTERM
bricht ohne halbe Datei ab (Exit 130), ein neuer Lauf überspringt Gespeichertes. Ausgabe nur Anzahlen und Bytes; zu wenig Freiplatz
stoppt mit `low-space`.

## Tests

Kein Test ruft TCGdex, Scryfall, LorcanaJSON, TCGCSV oder einen Spiegel echt ab: Bilder kommen vom lokalen Server
`tests/helpers/image-server.ts` über die Testquelle `demo-source` (`PACKBINDER_TEST_IMAGE_URL`), TCGCSV-Listen über `fetchImpl`.

- Verweise über den echten Abruf bis in den Katalog, auch über einen alten bereinigten Cache mit `304`:
  `src/core/catalog/image-refs.test.ts` (Pokémon, Lorcana); Nachladen mit Budget je Lauf: `src/core/catalog/sync.test.ts`; später ergänzte Bilder bei Pokémon und Magic, mit Refresh- und Nachlade-Rückstau in Instanz und Paketbau: `src/core/catalog/image-refresh.test.ts`.
- Fotos und Freigaben mit gesteuerter Reihenfolge (Upload und Antrag überlappend, `ENOSPC` beim Ersetzen, `publishImage`):
  `src/core/images/photo-consistency.test.ts` (dazu verspätetes Löschen gegen erneuten Upload, Aufräumen gegen Ersatz und Antrag,
  Export gegen Ersatz); ZIP-Grenzen bei mehrfachem Lesen: `src/core/exchange/zip.test.ts`.


## Cyberpunk ohne netdeck-Bildquelle

netdeck.gg liefert signierte, befristete URLs; die unsignierte Adresse ist nicht nutzbar. Der Loader erzeugt deshalb kein `imageRef`, das Quellen-Modul hat kein `images`.
Es gelten die bestehenden Wege über den Bildspiegel beziehungsweise Platzhalter und bei Sealed eigene Fotos. Kein TCGCSV-Bildweg, da Cyberpunk keine TCGCSV-Kategorie hat.

## Yu-Gi-Oh! mit YGOPRODeck

`modules/sources/ygoprodeck/images.ts` akzeptiert nur Ziffern als Bild-ID. Kleine Bilder kommen von
`https://images.ygoprodeck.com/images/cards_small/<id>.jpg`, große von `…/images/cards/<id>.jpg`.
Der Loader verwendet bei einem eindeutigen Namensfund die erste `card_images`-ID. Der vorhandene Bildweg lädt und speichert die Kopie
auf Abruf, liefert sie nur über die angemeldete Bildroute aus und nennt YGOPRODeck in der Attribution.
Der Abstand ist eine Sekunde; URLs, Grenzen und Pfade prüft der vorhandene Kern. YGOPRODeck-Bildverweise gehen nicht ins Paket.
