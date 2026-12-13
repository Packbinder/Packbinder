---
{
  "title": "Preisquellen verstehen",
  "description": "Was Quellenkennzahlen aussagen und warum Packbinder Währungen und Datenstände getrennt hält.",
  "lang": "de",
  "kind": "article",
  "slug": "preisquellen",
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
      "title": "TCGplayer: Price Settings and Updates",
      "url": "https://help.tcgplayer.com/hc/en-us/articles/16007140992791-Price-Settings-and-Updates",
      "primaer": true
    },
    {
      "title": "Cardmarket: Card Condition",
      "url": "https://help.cardmarket.com/en/CardCondition",
      "primaer": true
    }
  ],
  "key": "preisquellen"
}
---

## Eine Kennzahl braucht einen Namen

Ein Angebot, ein abgeschlossener Verkauf und ein Durchschnitt sind unterschiedliche Beobachtungen. TCGplayer beschreibt Market als eine aus verkauften Angeboten gebildete Kennzahl. Der Wert ist weder ein verbindliches Angebot noch der Betrag, den du nach Gebühren erhältst. Eine Quelle ohne passende Verkäufe kann für einen Druck keinen belastbaren Anhaltspunkt liefern.

Cardmarket liefert unter anderem Trend- und Durchschnittsfelder. Packbinder liest die benannten Felder nach seiner jeweiligen Spielregel. Trend ist dabei nicht die Vorhersage eines künftigen Verlaufs. Durchschnittsfelder beziehen sich auf die im Feld bezeichneten Zeiträume. Diese Seite rekonstruiert keine unveröffentlichte Berechnungsformel der Quelle.

## Was Packbinder trennt

Cardmarket steht für EUR, TCGplayer über TCGCSV für USD. USD muss auf der Instanz eingeschaltet und dem konkreten Produkt zugeordnet sein. Die Verfügbarkeit hängt vom Spiel und vom Druck ab. Ein fehlender USD-Wert wird nicht aus EUR berechnet. Eine Umrechnung würde weder Zustand noch Nachfrage oder Produktabgrenzung angleichen.

Dein Kaufpreis ist etwas anderes als ein Marktwert: Er beschreibt deinen erfassten Einstand. Fehlt ein Marktwert, rechnet Packbinder mit deinem Kaufpreis als Ersatz und zeigt das an. Ohne passenden Kaufpreis in derselben Währung bleibt der Posten ohne Wert.

## Gleiche Grundlage vergleichen

Bevor du zwei Werte vergleichst, prüfe Spiel, Ausgabe, Variante, Währung, Quelle und Datum. Ein anderer Druck kann denselben Namen tragen. Eine andere Datenabdeckung kann eine Summe verändern, ohne dass sich jede enthaltene Karte bewegt hat.

### Je Spiel prüfen

Pokémon, Magic und Lorcana haben unterschiedliche Variantenregeln. Bei Cyberpunk und Riftbound kann das Modul für einen passenden Druck auf ein Foil-Quellenfeld zurückfallen. Daraus folgt keine allgemeine Gleichsetzung aller Foil- und Normaldrucke. Bei Vanguard bewertet der Katalog ausschließlich geschlossene Produkte.

## Lücken sichtbar lassen

Fehlende Daten sind keine Preisangabe. Wenn du eine Quellenlücke prüfst, beginne bei der Identität des Produkts. Eine ähnliche Bezeichnung oder ein vermuteter Wert ersetzt keinen belegten Treffer.
