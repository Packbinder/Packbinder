---
{
  "title": "Understand price sources",
  "description": "What source metrics mean and why Packbinder keeps currencies and data dates separate.",
  "lang": "en",
  "kind": "article",
  "slug": "price-sources",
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

## A metric needs a name

A listing, a completed sale and an average are different observations. TCGplayer describes Market as a metric derived from sold listings. It is neither a binding offer nor the amount you receive after fees. A source without relevant sales may lack a useful reference for a printing.

Cardmarket supplies trend and average fields among its metrics. Packbinder reads named fields according to each game’s rules. Trend is not a prediction of future movement. Average fields refer to the periods identified by the field. This page does not reconstruct any unpublished source formula.

## What Packbinder separates

Cardmarket supplies EUR references. TCGplayer through TCGCSV supplies USD references. USD must be enabled on the instance and matched to the exact product. Availability depends on the game and printing. A missing USD value is not calculated from EUR. Currency conversion would not align condition, demand or product definitions.

Your purchase price is different from a market value: it describes your recorded cost. If no market value is available, Packbinder uses your purchase price as a fallback and labels it accordingly. Without an applicable purchase price in the same currency, the item remains without a value.

## Compare the same basis

Before comparing values, check game, edition, variant, currency, source and date. Another printing may share the same name. Changes in coverage can affect a total without every included card changing value.

### Check each game

Pokémon, Magic and Lorcana have different variant rules. For Cyberpunk and Riftbound the module can fall back to a foil source field for an identified printing. This does not make every foil and normal printing equivalent. Vanguard’s catalogue values unopened products only.

## Leave gaps visible

Missing data is not a price observation. Start with product identity when investigating a source gap. A similar title or presumed value cannot replace a supported match.
