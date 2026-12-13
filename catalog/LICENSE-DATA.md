# Packbinder-Katalog: Datenlizenz

Eigene Felder und die Zusammenstellung stehen unter **Creative Commons
Namensnennung – Nicht kommerziell 4.0 International (CC BY-NC 4.0)**:
https://creativecommons.org/licenses/by-nc/4.0/legalcode.de
Namensnennung: Packbinder und die im Manifest genannten Quellen.

Zusätzlich frei und ohne die NC-Beschränkung nutzbar sind die Packbinder-IDs,
das ID-Verzeichnis sowie die Zuordnung ID ↔ Quell-Schlüssel. Auch die Weitergabe
des unveränderten Pakets als Bestandteil des offiziellen Packbinder-Images ist
frei erlaubt, einschließlich durch Hoster mit Einnahmen. Diese Erlaubnisse betreffen
nur Rechte von Packbinder; Rechte und Bedingungen Dritter (Quellen, Rechteinhaber,
etwa Riots nicht kommerzielle Fan-Richtlinie) bleiben unberührt.

## Herkunft der Felder

Jedes Feld im Paket nennt seine Herkunft (`origin`). Fremdfelder bleiben unter
der Lizenz bzw. Grundlage ihrer Quelle; CC BY-NC 4.0 gilt für sie nicht.

- **TCGdex** (Pokémon): Set- und Kartennamen (Englisch, Deutsch), Set-Code,
  Nummer, Seltenheit, Varianten, Erscheinungsdatum, Bildverweis als Pfad,
  Schlüssel. MIT-Lizenz, Text unter `licenses/tcgdex.txt`.
- **MTGJSON** (Magic): dieselben Felder, dazu Namen und Erscheinungsdaten von
  Sealed-Produkten; der Bildverweis ist die Scryfall-ID aus MTGJSON. MIT-Lizenz,
  Text unter `licenses/mtgjson.txt`.
- **Cardmarket** (öffentlicher Produkt-Export): englische Namen von
  Sealed-Produkten aller Spiele außer Magic, von Karten bei Yu-Gi-Oh!, One Piece und Digimon
  und von Sets bei One Piece und Digimon; Produkt- und Expansions-IDs als
  Schlüssel und Preis-Schlüssel. Keine Preise. Grundlage ist Cardmarkets
  öffentliche Freigabe des Exports zum Einbinden in eigene Anwendungen; eine
  Lizenz an diesen Feldern vergibt Packbinder nicht.
- **Nur Schlüssel** (externe IDs, keine Namen, Texte oder Bilder): LorcanaJSON
  (Lorcana), YGOPRODeck (Yu-Gi-Oh!), netdeck.gg (Cyberpunk), die
  Riftbound-Kartengalerie von Riot Games (Riftbound) und TCGplayer-Produkt-IDs
  als Preis-Schlüssel, die aus den Katalogquellen stammen. Keine Preise.
  Manche Schlüssel enthalten aufgedruckte Kennungen wie Set-Code, Nummer,
  Seltenheitskürzel oder Druckart.
- **Packbinder**: IDs, Varianten bei Yu-Gi-Oh!, One Piece und Digimon,
  Set-Codes `CM…`, Ersatz-Set-Namen `Cardmarket …`, Kategorien, Set-Verweise und
  Preis-Schlüssel. Zuordnungen zwischen Quellen sind eigene Arbeit, teils gestützt
  auf Verknüpfungen Dritter (etwa CardTrader und TCGCSV bei Riftbound). Keine Rohdatensätze
  dieser Belege gehen ins Paket, wohl aber daraus abgeleitete Zuordnungen. Deren
  Weitergaberechte sind ungeklärt; Packbinder erteilt dafür keine fremden Rechte.

Seltenheiten aus punk-records (One Piece) und digimoncard.io (Digimon) sowie
Kartentexte und Bilder sind nicht im Paket; jede Instanz lädt sie selbst nach den
Bedingungen der Quelle. Bildverweise sind Verweise, keine Bilder.

## Hinweise der Rechteinhaber

Namen von Karten, Sets und Produkten gehören ihren Rechteinhabern, unter anderem
The Pokémon Company, Wizards of the Coast, Disney und Ravensburger, Konami,
CD PROJEKT RED, Riot Games, Bandai (©Eiichiro Oda/Shueisha, Toei Animation;
©Akiyoshi Hongo, Toei Animation) und Bushiroad. Packbinder ist mit keinem von
ihnen verbunden und wird von keinem unterstützt.

Packbinder was created under Riot Games' "Legal Jibber Jabber" policy using
assets owned by Riot Games. Riot Games does not endorse or sponsor this project.

## Beiträge und Gewähr

Beiträge Dritter zu diesen Daten erfolgen unter CC0 1.0
(https://creativecommons.org/publicdomain/zero/1.0/legalcode.de).
Das gilt für Daten, der Programmcode bleibt unter AGPL-3.0-only.

Die Daten werden ohne Gewähr bereitgestellt, insbesondere ohne Zusicherung von
Vollständigkeit, Richtigkeit oder Eignung für einen bestimmten Zweck.
Hintergrund: ADR 0002 im Packbinder-Repository.
