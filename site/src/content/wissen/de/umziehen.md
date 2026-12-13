---
{
  "title": "Sammlung nach Packbinder umziehen",
  "description": "CSV aus ManaBox, Dragon Shield und Collectr prüfen, offene Zeilen zuordnen und den Export unterscheiden.",
  "lang": "de",
  "kind": "article",
  "slug": "umziehen",
  "stand": "2026-11-25",
  "pruefenBis": "2027-11-25",
  "spiele": [
    "pokemon",
    "magic",
    "yugioh",
    "one-piece",
    "riftbound",
    "lorcana",
    "cyberpunk",
    "digimon",
    "vanguard"
  ],
  "quellen": [
    {
      "title": "ManaBox: Import and export the collection",
      "url": "https://manabox.app/guides/collection/import-export/",
      "primaer": true
    }
  ],
  "key": "umziehen"
}
---

## Originaldatei behalten

Ein Umzug beginnt mit einem Export der bisherigen App. Bewahre die Originaldatei auf und arbeite mit einer Kopie. CSV-Dateien verschiedener Apps haben unterschiedliche Spalten. Die Dateiendung allein sagt nichts darüber aus, welche Angaben enthalten sind.

## ManaBox

Die ManaBox-Hilfe beschreibt den CSV-Export der Sammlung. Das ist etwas anderes als ein Deck-Text. Packbinder erkennt unterstützte ManaBox-Spalten und übernimmt die Zeilen zunächst nach „Zu klären“ unter Bestand. Für Magic kann ein Treffer über Set und Nummer entstehen. Ein gleicher Kartenname allein genügt nicht.

## Dragon Shield

Packbinder erkennt unterstützte Dragon-Shield-Exporte. Die Formate können sich nach Spiel und Version unterscheiden. Prüfe die angezeigten Mengen und Hinweise. Bei Magic kann Set und Nummer eine Zuordnung belegen. Pokémon-Zeilen bleiben zunächst zur manuellen Zuordnung offen.

## Collectr

Packbinder erkennt unterstützte Collectr-Spalten, auch für Sealed und Grading-Angaben. Die Zeilen werden nicht allein durch ihren Namen automatisch einem Katalogobjekt zugeordnet. Kontrolliere besonders, ob eine Zeile eine Karte oder ein geschlossenes Produkt beschreibt. Eine Wunschlisten-Zeile ist kein vorhandenes Exemplar.

## Vorschau vor Übernahme

Die Vorschau zeigt erkannte Zeilen und Fehler. Prüfe Spiel, Menge, Sprache, Zustand und Druck. Eine unbekannte Variante bleibt ein Hinweis und verlangt eine Wahl. Raten würde eine unklare Zeile in einen falschen Bestand verwandeln. Vergleiche nach der Übernahme die Mengen mit deiner Ausgangsdatei und deinem tatsächlichen Bestand.

Die automatische Zuordnung hängt vom Profil und Spiel ab. Die Unterstützung eines CSV-Formats verspricht weder vollständige Katalogabdeckung noch die Übernahme jeder Zusatzspalte. Fehlende Katalogtreffer bearbeitest du unter Bestand → Zu klären (`/de/bestand/zu-klaeren`).

## Export und Wiederherstellen

Ein CSV-Export dient dem Austausch und der Kontrolle von Bestandszeilen. Ein vollständiger Packbinder-Export und sein Wiederherstellen haben einen anderen Zweck: Sie tragen die Kontodaten im vorgesehenen Format. Verwechsle diese Wege nicht. Prüfe vor einem Wiederherstellen, welche Daten ersetzt werden, und bewahre deinen bisherigen Export auf.
