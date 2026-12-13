# Synthetische Lorcana-Fixture

Recorder: `pnpm exec tsx scripts/record-fixture-lorcana.ts`, seriell (LorcanaJSON 500 ms,
Cardmarket 1000 ms). Rohantworten bleiben ausschließlich im temporären Cache außerhalb des Repos.

Von LorcanaJSON sind nur `id`, `setCode`, `externalLinks.cardmarketId` übernommen. Alle Namen,
Nummern, Druckzusätze, Promo-Gruppen, Seltenheiten, Foil-Fälle und Datumswerte sind künstlich.
Die Feldstruktur folgt `files/current/{en,de}/allCards.json`; Kartentexte werden nicht übernommen.
ID 3551 hat inzwischen eine Nummer; das Weglassen ist hier bewusst ein synthetischer Testfall.

Beide Cardmarket-Listen enthalten je 30 Einträge mit echten IDs. Singles übernehmen nur
`idProduct` und `idExpansion`. Auch die Sealed-Namen sind synthetisch; `Synthetic Category N`
verweist auf die Cardmarket-Kategorieliste in `recording.json`. Nur der Testadapter ersetzt diese
Labels durch das Quellenvokabular. Das Produktionsmanifest enthält ausschließlich echte Kategorien.

Das Gate verlangt für Namensfelder das Präfix `Synthetic` und verbietet Textfelder auch in
TypeScript-Fixtures. LorcanaJSON gibt im Paket ausschließlich Schlüssel frei (`packageFields: ['keys']`).
