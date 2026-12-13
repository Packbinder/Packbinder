# Logo Packbinder

**Gewählt: Richtung A „Blätter“ in Pflaume** (Oliver, 23.10.2026, TCG-1). Regeln für Schutzraum, Mindestgröße und
falsche Verwendung stehen in [DESIGN.md](../../../DESIGN.md#logo). In der App: `src/components/app/brand.tsx`
(Kopfzeile, Seitenleiste, Anmeldung; dieselben Pfade mit Token-Farben) und `src/app/icon.svg`, `favicon.ico`,
`apple-icon.png`.

| Ordner | Idee | Stand |
| --- | --- | --- |
| [a-blaetter/](a-blaetter/) | Drei versetzte Binderblätter, das vordere in `primary` mit Lochung | **gewählt** |
| [b-neunerseite/](b-neunerseite/) | Neun Kartenfächer einer Binderseite, eines in `primary` | verworfen |
| [c-pack-p/](c-pack-p/) | Pack mit Siegelkanten, ausgespartes P | verworfen |

Je Richtung: `logo-*` (Bildzeichen und Wortmarke), `zeichen-*`, `wortmarke-*`, je `hell`, `dunkel`, `einfarbig`
(`currentColor`); `favicon-hell.svg`, `favicon-dunkel.svg` und `favicon.svg` (folgt dem Gerät per
`prefers-color-scheme`). Die Favicon-Fassung ist für 16–23 px vereinfacht. [vergleich.html](vergleich.html) zeigt
alle Richtungen nebeneinander (im Browser aus dem Checkout öffnen, die Schrift kommt aus `node_modules`).

## Erzeugen

```bash
pnpm install --frozen-lockfile   # Inter aus @fontsource-variable/inter
uv run docs/design/logo/erzeugen.py   # SVGs, vergleich.html und src/app/icon.svg
node docs/design/logo/raster.mjs     # src/app/favicon.ico (16/32 px) und src/app/apple-icon.png (180 px)
```

Ändert sich die Geometrie, auch die Pfade in `src/components/app/brand.tsx` aus `leaves_paths` übernehmen.

Der Erzeuger liest die Farben aus `modules/themes/calm/theme.json` (nur `primary`, `muted-foreground`, `border`,
`foreground` je Modus) und setzt die Wortmarke aus Inter (OFL) mit HarfBuzz in Pfade um; die SVGs brauchen keine
Schrift. Ändern sich die Farben von `calm`, den Erzeuger erneut laufen lassen und die SVGs mit committen.
Keine fremden Marken: keine Spiel-Logos, Kartenrückseiten oder deren Anmutung (Spec §4.3, ADR 0001).

## Farbwahl

`calm` war Petrol auf kühlem Graugrün; Oliver fand das „sehr typisch AI“. Verglichen wurden sieben Paletten auf
neutralem Grund (Bindergrün, Karton, Tinte, Preisschild, Pflaume, Moos, Druckschwarz), jeweils in der echten App und
mit Kontrast-Prüfung. Gewählt: Pflaume, übernommen in `calm` (ID und Name „Ruhig“ bleiben, damit die Wahl
bestehender Konten gilt). Grund und Grautöne sind seitdem neutral statt creme oder graugrün (Oliver: „mehr
weiß/grau“).
