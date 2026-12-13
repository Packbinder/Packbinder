# MTGJSON-Aufzeichnung

Erzeugt mit `pnpm exec tsx scripts/record-fixture-magic.ts`, Abrufe seriell:
MTGJSON mindestens 250 ms, Cardmarket mindestens 1000 ms. Herkunft und Datum in `recording.json`.

`SetList.json` enthält fünf echte Sets (zwei Kartensets, ein Token-Set, ein Online-Set und
 das größte physische Set). KHM und NEO enthalten je fünf Kartenobjekte einschließlich zweier
 Seiten desselben Drucks, die deutschen Namen und je zwei Sealed-Produkte mit Cardmarket-ID.
Cardmarket: 30 Produkte mit Kategorien und Zuordnung zu den aufgezeichneten Sealed-IDs.
Die Kartenlisten sind absichtlich gekürzt; `totalSetSize` bleibt der echte Quellwert.
Die Whitelist lässt Bilder, Preise und Kartentexte weg. MIT-Hinweis: `LICENSE-MTGJSON.txt`.
