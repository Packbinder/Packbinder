# Pokémon-Quellproben

`responses.json` enthält eine Whitelist-Aufzeichnung öffentlicher Quellen, erzeugt mit
`pnpm exec tsx scripts/record-fixture-pokemon.ts`. Feldpfade, Umfang und Kategorien stehen
in `recording.json`: zwei physische EN-Sets mit je drei Karten, davon eines ohne DE-Fassung;
ein Pocket-Set zum Ausschluss; je 20 Cardmarket-Produkte. Die Listen und Karten sind bewusst
gekürzt. `cardCount.total` bleibt die Kartenzahl der Quelle, nicht die Länge der Probe.

TCGdex nennt `serie.id` erst im Setdetail. Die aufgezeichneten Cardmarket-Zuordnungen stehen
unter `variants_detailed[].thirdParty.cardmarket`; der Erstauflagen-Stempel ist `1st-edition`.
Die Stamm-Form `thirdParty.cardmarket` und eine Expansion-Zuordnung für Sealed werden in
`loader.test.ts` ausdrücklich synthetisch geprüft. Sie werden nicht als Aufzeichnung ausgegeben.

Der Recorder übernimmt nur Katalogfelder. Bild-/Preisfelder und sonstige Kartentexte fehlen.
TCGdex-Daten stehen unter MIT (beiliegende `LICENSE-TCGdex.txt`, Quelle:
https://github.com/tcgdex/cards-database/blob/master/LICENSE).
Die Cardmarket-Produktproben dienen dem Quellenvertrag nach ADR 0001; Paketfelder bleiben
auf `name` und `idProduct` beschränkt. Dies ist kein Katalog-Paket aus M3b.
