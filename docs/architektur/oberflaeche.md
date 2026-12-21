# Oberfläche: Themes, Sprachen, Bausteine, Rahmen

Stand M5d (Rahmen aus M5a, Übersicht und Bestand aus M5b1, Eintragen und Prüfen aus M5b2, Einstellungen und Daten aus M5c1, Verwaltung und Addons aus M5c2, Themes aus M5d; Menü, Einstellungen in Tabs und Prüfen als Menüpunkt aus TCG-1 nach den Entscheiden Oliver 23.10.2026). Plan: Detailplan M5,
Spec §4.3 und §8.

## Stack

- Tailwind CSS v4 über `@tailwindcss/postcss` (`postcss.config.mjs`), `src/app/globals.css` bildet die
  Theme-Variablen auf Tailwind-Farben, Rundung, Abstand (`--spacing`) und Schrift ab. Die feste Schriftskala aus
  DESIGN.md steht dort als sechs Rollen: `figure`, `title`, `section`, `body`, `small`, `note`. Der Vertragstest gleicht alle vier Eigenschaften je Rolle ab; die Site prüft ihre eigene Kopie dagegen.
- Bausteine im Stil von shadcn/ui unter `src/components/ui/` (Radix über das Paket `radix-ui`, `cva`, `cn` aus
  `src/lib/utils.ts`), auf Tokens umgestellt; App-Bausteine unter `src/components/app/`. Import-Alias `@/` → `src/`.
- Diagramm: Recharts über `src/components/ui/chart.tsx`; Reihenfarben sind `var(--chart-n)`.
- Schriften lokal aus den Fontsource-Paketen über `next/font/local` (`src/app/fonts.ts`): Inter (variabel) und
  Atkinson Hyperlegible (400/700), beide OFL. Keine Abrufe zur Laufzeit.
- `next.config.ts` setzt `agentRules: false`, sonst schreibt `next dev` einen eigenen Block in `AGENTS.md`.

## Bausteine

Seiten und Fachkomponenten setzen sich aus wenigen gemeinsamen Bausteinen zusammen, statt Markup und Tailwind-Klassen zu wiederholen. Einen neuen
Baustein gibt es erst ab zwei echten Aufrufern, ohne Optionen auf Vorrat. Rein darstellend und nur mit Tokens unter `src/components/ui/`:

| Baustein | Wofür |
| --- | --- |
| `Card` (`card.tsx`) | Fläche auf dem Grund: `plain`, `outlined` (Linie) oder `row` (flache Zeile), Element über `as` (`li`, `section`, `form`, Link); standardmäßig fünf Einheiten innen; `row` ohne Fläche mit Haarlinie und vier Einheiten vertikal; Anordnung per `className` |
| `Notice` (`notice.tsx`) | Hinweiszeile auf eigener Fläche (`accent`, `secondary`, `dashed`), mit Symbol; `srOnly` hält einen leeren Live-Bereich im Baum |
| `StatusNote` (`status-note.tsx`) | Erfolgsmeldung mit Haken ohne Fläche: `inline` neben einem Knopf, `block` als Zeile |
| `TileList`, `Tile`, `TableCard` (`responsive-list.tsx`) | dieselben Zeilen mit Haarlinien unter 1024 px und als Tabelle darüber; beide ohne Kartenhülle |
| `TableDetailRow` (`table.tsx`) | Zeile über alle Spalten (Verlauf); ihr Inhalt macht die Tabelle nicht breiter |
| `Disclosure` (`disclosure.tsx`) | Aufklapper ohne JavaScript (Verlauf, Tabelle zum Graphen); `openFromMd` nur unter 768 px eingeklappt (Filter) |
| `ChoiceCard` (`choice-card.tsx`) | wählbare Karte als Knopf mit `aria-pressed` (Suchtreffer) |
| `SearchSelect` (`search-select.tsx`) | Auswahl mit Suchfeld für lange Listen (Set-Filter): vor der Hydrierung natives `<select>`, danach Knopf mit Popover, Combobox und Listbox; Wert im versteckten Feld, feste Einträge über `pinned` |
| `RadioPill`, `RadioCard`, `HiddenRadio`, `CheckInput` (`radio.tsx`) | Radios als Knopf oder Karte, Radio nur für Tastatur und Vorlesen, sichtbares Häkchenfeld |
| `Button` | zusätzlich `quiet` (zurückhaltende Knöpfe ohne Fläche), `icon-sm`, `xs` |
| `Textarea` | `compact` für wenige Zeilen |
| `DialogHeading` (`dialog.tsx`) | Kopf eines Dialogs aus Titel und Text |

Fachlich unter `src/components/app/`:

| Baustein | Wofür |
| --- | --- |
| `Field`, `SelectField`, `ChoiceGroup` (`form-field.tsx`) | Formularzeile aus Beschriftung, Feld, Hinweis und Fehler; Auswahl aus einer Liste von Werten |
| `useFieldError`, `useFieldErrors` (`form-alert.tsx`) | Fehler am Feld samt `aria-invalid` und `aria-describedby` |
| `TriggerDialog`, `DialogForm`, `ConfirmDialog` (`dialogs.tsx`) | Dialog mit Auslöser, Formular im Dialog, Rückfrage; gesendet wird von außen (`useActionForm`, `useAdminCall`) |
| `HitChoice`, `HitSearchForm`, `HitTraitFields` (`hit-picker.tsx`) | Treffer suchen und wählen, Merkmale festlegen (Produkt hinzufügen, Öffnen, Zuordnen) |
| `languageOptions`, `useConditionOptions`, `conditionsFor` (`entry-traits.ts`) | Listen der Merkmale eines Postens |
| `QuantityStepper`, `QuantityInput`, `parseQuantity` (`quantity-stepper.tsx`) | Mengenfelder, nur Ziffern, mindestens 1 |
| `PriceInput`, `StickySubmit` (`entry-save.tsx`) | Betrag mit Kaufpreis-Währung, Speichern-Knopf über der Menüleiste am Handy |
| `LinkTile`, `TileArrow` (`link-tile.tsx`) | Zeile als Link mit Haarlinie und Pfeil; nur für genau ein Ziel |
| `TextLink` (`text-link.tsx`) | neutraler unterstrichener Verweis im Text |
| `SegmentNav` (`segment-nav.tsx`) | Unter-Reiter und Umschalter als Verweise |
| `RowHead` (`row-head.tsx`) | Kopf einer Listenzeile: Name, Angaben, Marken |
| `SortHead`, `useSortLabel` (`sort-head.tsx`) | sortierbarer Tabellenkopf als Verweis mit Pfeil und `aria-sort`; Texte der Sortierungen mit Richtung |
| `EmptyState`, `EmptyNote`, `LoadingNote`, `ErrorState`, `ListSkeleton` (`states.tsx`) | leer ohne Kasten, knapper Leerhinweis als Absatz, Laden als Haarlinien, Fehler mit `Alert` |
| `FigureAmount` (`figure-amount.tsx`), `TotalsHero` (`value.tsx`) | einzeilige Hauptzahl frei auf dem Grund, bei Platzmangel Rückfall auf `text-title`; zweiter Währungskopf mobil kompakt; Beträge behalten ihre Privatmodus-Abdeckung |

Rohe `<button>`, `<input>`, `<textarea>` und `<select>` stehen nur unter `src/components/ui/` und auf der Ausnahmeliste des Gates (siehe [Gates](#gates)).

Unbekannte Adressen fängt `[locale]/[...rest]/page.tsx` außerhalb des geschützten Bereichs mit `notFound()` ab.
Die sprachabhängige Fehlerseite liefert auch ohne Sitzung 404 und nutzt dann nur den öffentlichen Rahmen. Erst mit
gültiger Sitzung lädt sie das App-Layout samt Menü; beide Zustände zeigen den Rückweg zur Übersicht.
`e2e/shell.spec.ts` prüft Status und Rahmen für beide Sitzungszustände.

## Bausteingalerie

Nur für Admins: `/de/einstellungen/verwaltung/bausteine` bzw. `/en/settings/admin/components`, mit derselben Prüfung wie die übrige Verwaltung. `GALLERY_EXAMPLES` in `component-gallery.tsx` benennt Beispiel und Zustände; der Render-Test verlangt alle UI-Exporte oder einen begründeten Eintrag in `GALLERY_EXCEPTIONS`. Die Beispiele verwenden die echten Bausteine einschließlich Dialog, Popover, Fehler, Kontrastwarnung, Leer- und Ladezustand. Die Bestandszeile wird serverseitig mit rein darstellenden Daten übergeben, ohne neue Datenabfrage oder Action. Lange Namen und große Beträge stehen als feste Proben bereit. Dialog und Popover werden im E2E-Test bedient; ein Nicht-Admin erhält keine Beispiele.

Die Darstellung folgt [DESIGN.md](../../DESIGN.md): Namen und Zeilenwerte 16 px, Merkmale 14 px, Fußnoten 12 px; Hauptzahl 40–72 px, Seitentitel 28 px, Abschnitt 20 px. `cn` kennt die sechs Textrollen in Tailwind Merge. Texte stehen links und höchstens 65 Zeichen breit; Abschnitte halten 40–56 px Abstand. Karten bleiben eigenen Werkzeugen und Formularen vorbehalten, Listen stehen auf dem Grund zwischen Linien. Eigene Theme-Vorschauen behalten bewusst ihre lokalen Vordergrundfarben.

## Bildschirme: Stufen und Probe

Gerät und Fold nennt der Code nie; es zählen Breite, Höhe und Zeiger. Nachweis mit Messwerten: Bildschirme.

| Stufe | Wirkung |
| --- | --- |
| unter 768 px (`md`) | Kopfzeile und Leiste unten |
| ab 768 px (`md`) | obere Leiste; Listen bleiben mobile Zeilen |
| ab 1024 px (`lg`) | Listen als Tabelle (`TileList`, `TableCard`). Der äußere Inhaltsrahmen endet bei 1024 px, abzüglich Innenabständen, darum trägt die Tabelle auch auf großen Schirmen nicht mehr Spalten |
| Höhe bis 480 px (Variante `short:`, `globals.css`) | Kopf und `StickySubmit` kleben nicht, Leiste 44 px, ihre Beschriftung nur für Screenreader; Anmelden rückt nach oben |
| Finger (`pointer-coarse:`) | Ziele 44 px in fester Größe, auch in der Dichte `compact`; was aussehen soll wie bisher, bekommt mit `pointer-coarse:hit-area` nur eine größere Trefferfläche. Mit der Maus bleibt es dicht |

- **Safe Area (iPhone/Safari und Home-Bildschirm):** Der gemeinsame `viewport`-Export in `src/app/layout.tsx` setzt `viewportFit: 'cover'`, Zoom bleibt erlaubt. `globals.css` liest alle vier `env(safe-area-inset-*)` in `--safe-area-*`. Der Dokumentinhalt hält oben und seitlich Abstand; klebende Kopfzeilen berücksichtigen oben denselben Abstand. Die untere Leiste bekommt unten und seitlich Innenabstand, `StickySubmit` und der Seitenabschluss berücksichtigen die höhere Leiste. Mobile Dialoge bleiben innerhalb der sicheren Ränder. Es wird kein transparenter Apple-Statusleistenmodus eingeschaltet. WebKit am Desktop hat keine physische Notch: `e2e/screens.spec.ts` prüft das Meta-Tag und simuliert die Insets über diese Variablen (oben 47, unten 34, seitlich 20 px). Die Emulation ersetzt keine Abnahme auf echter iPhone-Hardware.
- **Tabellen:** `TableCell` bricht nicht um, damit Beträge in einer Zeile bleiben. Zellen mit Namen, Merkmalen oder Meldungen setzen `whitespace-normal`, die Namenszelle dazu eine Mindestbreite und `wrap-anywhere`. Aktionen stehen mit der Maus bis zur verfügbaren Breite nebeneinander und brechen bei vielen Zielen um; mit dem Finger hält die Spalte mindestens vier 44-px-Symbole. Große Werte in mobilen Bestandszeilen dürfen unter Bild und Namen wechseln, statt den Namen zusammenzudrücken. Spalten in `grid`-Eltern brauchen `grid-cols-1` (`Section`, `SetGroup`), sonst dehnt eine breite Tabelle die Seite.
- **Dialoge:** höchstens `90dvh`, nur der Inhalt scrollt (`DialogContent`), das X liegt außerhalb und bleibt im Bild. Bei Tastaturfokus holt der Bereich das Element selbst ins Bild, weil der Tab-Umlauf ohne Scrollen fokussiert. Einzelne Dialoge setzen dafür keine Klassen.
- **Ziele:** in Bausteinen, nie je Seite: `button.tsx`, `dialog.tsx`, `input.tsx`, `radio.tsx`, `switch.tsx`, `disclosure.tsx`, `tab-bar.tsx`, `segment-nav.tsx`, `text-link.tsx` (auch `BackLink`, der Rücksprung über der Überschrift). Häkchen und Radios zählen mit ihrer Beschriftung (Regel in `globals.css`). Links im Fließtext sind keine Ziele. `hit-area` liegt über dem Inhalt des Elements: Tests klicken das Element, nicht einen Text darin. Es taugt nur, wo rundum Platz ist; ragt die Fläche in ein anderes Ziel (`overlappingTargets` in der Probe), bekommt das Element echte Höhe im Layout.
- **Filter** (Karten, Produkte, Wunschliste) stehen in `Disclosure` mit `openFromMd`; die Kopfzeile nennt, was gerade gilt. Ohne `::details-content` bleibt der Aufklapper auch ab 768 px sichtbar und bedienbar.
- **Namen** brechen in Zeilen und Treffern um (`wrap-anywhere`), statt abzuschneiden.
- **Felder** haben überall 16 px (`fieldClass`); kleiner zoomt Safari auf dem iPhone beim Tippen.
- **Unbestätigtes Entfernen** steht nicht neben Bearbeiten (Wunschliste: Entfernen vorn, auf Touch mit Abstand).
- **Probe:** `e2e/screens.spec.ts` (Konto `bildschirme@example.test` mit langen Namen, Touch-Emulation): 820 × 1180, 951 × 585, 594 × 368, 844 × 390 und 382 × 580, dazu Tabellen bei 1024 und 1366, 390 × 844 für Trefferflächen, 382 × 580 und 390 × 844 für den ersten Posten, 320 × 568 und 312 × 676 für Reflow. Sie verlangt je Liste einen Eintrag samt Aktion (`LISTS`, als mobile Zeile und als vollständige Tabellenzeile) und prüft `scrollWidth` gleich Breite, Aktionen im Bild, Felder 16 px, Speichern und X in Dialogen, Tab und Shift+Tab im Dialog, die Stufe `short:`, Touch-Größen und abgeschnittene Texte. Trefferflächen misst `smallTargets` per `elementFromPoint`, nicht über die Größe des Rahmens. Neue Listen kommen in `LISTS`, neue Seiten in `PHONE_PAGES`.

## Sprachen und Pfade

- next-intl mit Segment `src/app/[locale]/`, Sprachen `de` und `en`, Präfix immer, Standard `en`.
  Texte in `messages/{de,en}.json`; `src/i18n/types.d.ts` typisiert die Schlüssel, ein falscher Schlüssel ist ein
  Typfehler.
- Übersetzte Pfade in `src/i18n/routing.ts` (`pathnames`). Interne Namen sind die englischen Pfade, die Ordner unter
  `src/app/[locale]/` heißen danach. Links ausschließlich über `Link`/`getPathname` aus `src/i18n/navigation.ts`.
- `src/proxy.ts` ist der next-intl-Proxy (Next.js 16), Matcher ohne `/api`, `/_next`, Dateien und ohne `/`
  selbst. Er setzt den Header `x-packbinder-path` (Pfad und Abfrage der Anfrage, ein mitgeschickter Wert wird
  ersetzt); daraus bauen Seiten den Rücksprung nach der Anmeldung.
- **Sicherheits-Kopfzeilen:** `headers()` in `next.config.ts` setzt auf allen Routen `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy: same-origin` und durchgesetzt `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'` (ohne Nonce, also ohne `script-src`; nicht unter `/api/images/` und `/api/photos/`, deren Antworten ihre strengere eigene setzen: Next.js ließe eine schon gesetzte Kopfzeile stehen); `X-Powered-By` ist aus. `/api/health` antwortet immer mit `cache-control: no-store`. `headers()` wird beim Build
  ausgewertet, `BASE_URL` gilt erst zur Laufzeit: HSTS (`max-age=31536000`, ohne `includeSubDomains` und `preload`) setzt deshalb der Proxy, nur bei
  https-`BASE_URL`, auf den Seiten und ihren Umleitungen im Proxy. Bewusst ohne HSTS bleiben `/`, `/api`, statische Dateien und die Umleitungen aus `next.config.ts`:
  Sie laufen nicht durch den Proxy, und auf `/api` würde Next.js Inhalte dort bei 10 MiB abschneiden (Uploads); der Browser lernt HSTS von den Seiten. Prüfung: `src/proxy.test.ts`, `pnpm test:standalone`. `src/app/robots.ts` sperrt alle Crawler.
- `/` ist `src/app/page.tsx`: Sprache des Kontos, sonst die erste unterstützte des Browsers nach Gewicht, sonst `/en`
  (`src/i18n/pick-locale.ts`).
- Angemeldet gibt es keinen Sprachumschalter im Kopf: Die Sprache stellt man in Einstellungen → Konto ein
  (`account-form.tsx`). Speichern einer anderen Sprache sendet `PERSIST_EVENT` und führt auf dieselbe Seite mit denselben
  Abfrage-Parametern in der neuen Sprache. Ohne Anmeldung (Gruppen `(auth)` und `(public)`) steht der Umschalter
  (`src/components/app/language-switch.tsx`) im Fuß; er führt auf dieselbe Seite und ändert keine Kontosprache. Vor dem
  Wechsel sendet auch er `PERSIST_EVENT`; offene Formulare legen ihren Inhalt in `sessionStorage`, die neue Seite setzt
  ihn einmal wieder ein (`src/components/app/form-state.ts`, `usePersistentForm`). Nie gespeichert: Felder mit `data-no-persist` (jedes
  Passwortfeld, auch wenn es gerade als Text angezeigt wird), Dateien; ein Klick mit Zusatztaste speichert nichts.
- Jeder Entwurf in `sessionStorage` trägt die Kontokennung `formScope(userId)` (`src/core/auth/form-scope.ts`: HMAC über
  die Nutzer-ID mit dem Geheimnis der Instanz, ohne die ID); das Layout des angemeldeten Bereichs gibt sie über
  `FormScopeProvider` (`form-scope.tsx`) an alle Formulare. Eingesetzt wird nur ein Entwurf desselben Kontos; fremde,
  alte (ohne Kennung) oder kaputte Entwürfe werden verworfen und gelöscht. Anmeldeseiten nutzen die leere Kennung.
  `useFormScope` liefert jedem Baustein die Kennung seines ersten Einhängens und übernimmt spätere nie; Actions senden
  also immer diese. Liefert ein späterer Server-Render (Refresh, Navigation) eine andere Kennung als die erste Seite des
  Tabs, verwirft `FormScopeProvider` alle Entwürfe und letzten Werte (`discardBrowserDrafts`) und lädt hart neu.
- `next.config.ts` setzt `skipProxyUrlNormalize: true`. Ohne die Option normalisiert der Proxy-Adapter von Next.js
  das Umschreibziel über `NextURL` (`127.x` und `[::1]` werden `localhost`), der Router vergleicht aber mit dem
  Ursprung aus `HOSTNAME`; bei `HOSTNAME=127.0.0.1` hielt er das Ziel für fremd, und übersetzte Pfade liefen in eine
  Umleitungsschleife. `pnpm test:standalone` prüft übersetzte Pfade mit `HOSTNAME=127.0.0.1` über `localhost` und
  `127.0.0.1`.

## Theme-Vertrag

- `src/core/themes/format.ts`: Formatversion 1, `id` (`^[a-z][a-z0-9-]{1,30}$`), Name `de`/`en` (je ≤ 60),
  `modes.light` und `modes.dark` mit der festen Token-Liste `COLOR_TOKENS` (shadcn/ui auf Tailwind v4, dazu
  `destructive-foreground` für das Kontrast-Paar), alle `#rrggbb`; `radius` 0–24 (px), `density` `compact`/`normal`,
  `font` `system`/`inter`/`atkinson`. Datei ≤ 16 KiB vor dem Parsen, höchstens 10 eigene Themes je Konto.
- `parseTheme` normalisiert; fehlende Werte kommen nur mit `fallback` (Standard-Theme), unbekannte Schlüssel einer
  neueren Formatversion werden verworfen, sonst abgelehnt. `parseThemeFile` prüft die Größe zuerst.
- Kontrast: Text 4,5:1 (`TEXT_PAIRS`), Linien und Bedienelemente 3:1 (`UI_PAIRS`); `contrastFailures` nennt Paar und
  Modus. `tests/contract/themes.test.ts` prüft jedes mitgelieferte Theme in beiden Modi.
- Einziger Weg in CSS: `themeCss(theme)` erzeugt `[data-theme="<id>"]`-Blöcke mit bekannten Variablen und
  normalisierten Werten (hell, `[data-mode="dark"]`, und Gerät dunkel per Media-Query). `src/app/[locale]/layout.tsx`
  setzt sie als `<style>`: alle mitgelieferten Themes und das gewählte eigene Theme des Kontos. Keine Texte des Themes
  im CSS. `themeCss` prüft nicht selbst; jeder Weg dorthin läuft vorher durch `parseTheme`.
- Mitgelieferte Themes: `modules/themes/<id>/theme.json`, registriert in `modules/themes/index.ts`; das erste ist
  Standard, bis der Admin eines festlegt. Die ID `own` ist reserviert (Vertragstest). Heute `calm` („Ruhig“, Richtung A) und `album` („Sammelalbum“, Richtung B). Standard ist `calm`
  (Entscheid Oliver 22.10.2026: Richtung A); `album` bleibt mitgeliefert und wählbar.
  Farben von `calm` seit TCG-1: Pflaume (`primary`) auf neutralem Weiß/Grau (Entscheid Oliver 23.10.2026). Marke, Logo und
  Gestaltungsregeln für Agenten stehen in [DESIGN.md](../../DESIGN.md); die Werte dort gleicht
  `tests/contract/design-md.test.ts` mit `calm/theme.json` ab, Quelle bleibt `theme.json`. Logo: `BrandMark`
  (`brand.tsx`, Token-Farben, `surface="sidebar"` in der oberen Leiste); Favicon und Apple-Icon als Dateikonvention
  unter `src/app/` (`icon.svg`, `favicon.ico`, `apple-icon.png`), erzeugt nach [Logo](../design/logo/README.md);
  `pnpm test:standalone` prüft, dass das Artefakt sie ausliefert und im Kopf verlinkt.
- Der Wert `normal` von `density` gleicht einer Varianten-ID; das Gate `game-agnostic` erlaubt ihn ausschließlich in
  `src/core/themes/format.ts`.

## Eigene Themes und Wahl (M5d)

- Tabellen `user_theme` (eigene Themes, `data` = geprüftes, normalisiertes Theme; `kind` `file` oder `custom`, höchstens
  ein `custom` je Konto über Teilindex) und `user_preference` (`theme_id` = ID eines mitgelieferten Themes oder
  `user_theme.id`, `null` = Standard; `mode` `light|dark|system`). Nutzerdaten mit `deleteOrder` 135/136, Abschnitt
  `themes` im Export; Repo `src/core/themes/repo/themes.ts` mit Isolationstest.
- Dienst `src/core/themes/themes.ts`: `uploadTheme` (16 KiB vor dem Parsen, `parseThemeFile` mit dem Standard-Theme
  der Instanz als `fallback`, legt immer ein neues Theme an), `saveCustomColors` („Eigene Farben“: eingeschaltetes
  mitgeliefertes Theme als Grundlage, `customColorsTheme` in `format.ts`, dieselbe Funktion rechnet die Vorschau im
  Browser), `deleteTheme` (war es gewählt, gilt der Standard), `setAppearance`, `ownThemeFile`, `listThemes`. Grenze 10
  je Konto (`THEME_LIMIT`), „Eigene Farben“ zählt mit; gespeicherte Themes laufen bei jedem Lesen erneut durch
  `parseTheme`. Unter AA gibt es Warnungen (`contrastFailures`), gespeichert wird trotzdem.
- Instanz (`instance_meta`): `theme:<id>:enabled`, `themes:default`, `themes:custom`; `setThemeEnabled`,
  `setDefaultTheme`, `setCustomThemesAllowed` nur für Admins. Der Standard bleibt eingeschaltet
  (`THEME_DEFAULT_REQUIRED`); gesperrte eigene Themes: kein Hochladen, keine eigenen Farben (`THEMES_LOCKED`).
- `appearance(ctx)` (Spec §4.3, Rückfall): ohne Konto, mit ausgeschaltetem Theme oder gesperrten eigenen Themes gilt
  der Standard, der Modus bleibt. Das gewählte eigene Theme rendert als `data-theme="own"`; `data-mode` fehlt bei
  `system`. Das Layout liest die Wahl über `pageAppearance()` (`src/app/_lib/appearance.ts`), ein Fehler ergibt den
  Standard.
- HTTP: `POST /api/themes` nach dem Upload-Vertrag (Kontokennung, `application/json`, sonst `THEME_INVALID` 415,
  `TOO_LARGE` 413), `GET /api/themes/<id>` nur für eigene Themes (`packbinder-theme-<tag>.json`). Actions:
  `src/app/_lib/theme-actions.ts` (Wahl, Eigene Farben, Löschen), Admin in `admin-actions.ts`.
- Oberfläche: Einstellungen → Aussehen, Eigene Themes (Herunterladen, Löschen mit Rückfrage, Hochladen), Eigene Farben
  (Ausgangs-Theme, je Modus 16 Farben, Vorschau nur aus der geprüften Fassung, Kontrastliste);
  Bausteine `theme-settings.tsx`, `theme-upload.ts` (sendet nichts über 16 KiB). Verwaltung → Themes
  (`admin-themes.tsx`): je mitgeliefertem Theme eine Zeile mit Vorschau (`theme-preview.tsx`: Grund, Fläche und
  Hauptfarbe je Modus), Name, Schalter „Für Konten zur Auswahl“ und Wahl „Standard“; der Schalter des Standard-Themes
  ist gesperrt (Kern: `THEME_DEFAULT_REQUIRED`). Dieselbe Vorschau zeigt Aussehen bei der Theme-Wahl. Gibt es die gewählte ID nicht mehr (gelöscht, ausgeschaltet, gesperrt), wählt das Formular den
  Standard und zeigt den Rückfall als Hinweis. „Eigene Farben“ hält Ausgangs-Theme, Farben und Modus bei
  abgelaufener Sitzung kontogebunden (`useHoldDraft`, Entwurf `theme-custom`); eingesetzt wird ein Entwurf nur,
  wenn er `customColorsTheme` besteht.
- Wiederherstellen: dieselbe Prüfung wie beim Hochladen, neue IDs, Grenze 10; ein ungültiges Theme bricht das ganze
  Wiederherstellen ab. Nur die bloße Theme-Wahl zählt nicht als Inhalt des Kontos; eigene Themes (auch „Eigene
  Farben“) machen es nicht leer (`ACCOUNT_NOT_EMPTY`). Bei gesperrten eigenen Themes werden sie
  gespeichert, es gilt der Standard der Zielinstanz.

## Anmeldung, Sitzung und Rahmen (M5a)

- Seiten unter `src/app/[locale]/(auth)/`: Anmelden (`/de/anmelden`, `/en/sign-in`), Registrieren
  (`/registrieren`, `/register`), Passwort vergessen (`/passwort-vergessen`, `/forgot-password`), neues Passwort
  (`/passwort-neu`, `/reset-password`). Formulare in `src/components/app/auth-forms.tsx`.
- Anmelden und Registrieren sind die einzigen `publicAction`s (`src/app/_lib/auth-actions.ts`, Gate in
  `src/app/_lib/action.test.ts`); sie rufen `signInServer` und `signUpServer`. Better Auths Plugin `nextCookies`
  (in `createAuth`) setzt die Sitzungs-Cookies aus Server Actions. Passwort vergessen und neu laufen per `fetch` über
  `/api/auth` (ohne Mail-Schlüssel nur der Hinweis „beim Admin melden“).
- `registrationState()` (`src/core/auth/policy.ts`) entscheidet über das Formular: auf einer leeren Instanz immer
  (Hinweis „wird Admin“, auch bei `REGISTRATION_OPEN=false`), sonst nach Einstellung; geschlossen zeigt eine Meldung.
  Auf einer leeren Instanz führt die Anmeldeseite zur Registrierung.
- Die Reset-Mail kommt in der Sprache des Kontos, Texte unter `mail.*` in `messages/`; der Link führt direkt auf die
  Seite in dieser Sprache (`?token=`).
- Angemeldeter Bereich `src/app/[locale]/(app)/`: Layout und jede Seite rufen `requirePageUser`
  (`src/app/_lib/session.ts`); ohne Sitzung Weiterleitung zur Anmeldung mit `next` (geprüft von `safeNext`, nur lokale
  Pfade unter einer Sprache). Rahmen (Spec §8.1, Entscheid Oliver 23.10.2026): `main-shell.tsx` hält die Liste der
  Menüpunkte an einer Stelle (Übersicht, Bestand, Hinzufügen, Katalog und bedingt Prüfen; höchstens fünf),
  `app-shell.tsx` zeichnet sie (Stufen: [Bildschirme](#bildschirme-stufen-und-probe)). Ab 768 px eine obere Leiste mit den Tokens `sidebar-*` (Logo links, Punkte
  daneben mit Hinzufügen am Ende, rechts Suchfeld und Zahnrad zu den Einstellungen mit `aria-label`, `title` und `aria-current` auf allen Tabs); darunter
  Kopfzeile mit Logo, Lupe und Zahnrad und Leiste unten, Hinzufügen als Plus in der Mitte (nur Symbol, `aria-label`), links
  und rechts davon je eine Hälfte. „Prüfen“ erscheint nur, wenn `reviewState(ctx)` im Layout berechtigt ist und offene
  Einträge zählt; dann mit Zähler (Text für Screenreader `nav.reviewOpen`). Das Layout fragt es bei jedem Laden ohne
  Schreibsperre ab; nach Bestätigungen gilt der Zähler bis zum nächsten Laden. Der Fuß zeigt den Link auf die Ideen
  (`app-shell.tsx`), nur bei eingeschaltetem Schalter ([Ideen](ideen.md)).
- Ländernamen rechnet ausschließlich der Server (`countryOptions` in `settings-panels.tsx`) und gibt sie den
  Client-Formularen als Daten mit; Node und Chromium liefern verschiedene `Intl`-Namen (sonst React-Fehler 418).

## Ersteinrichtung (Preise T3.2)

- Seite `/de/einrichtung` · `/en/setup` (`src/app/[locale]/(app)/setup/page.tsx`, Assistent `setup-wizard.tsx`):
  nur Admin (`requireAdminPage`, sonst 404); nach dem Abschluss (Marker gesetzt, auch `SETUP_DONE` bei parallelem
  Abschluss) leitet jeder Aufruf zur Übersicht. Der Assistent liegt im selben Layout wie die Übersicht.
- Die Weiterleitung läuft **nicht über das Layout**, sondern über die Übersicht (`src/app/[locale]/(app)/page.tsx`):
  ein Admin auf einer frischen Instanz (ohne Marker) landet beim ersten Blick auf die Übersicht im Assistenten,
  danach nie wieder. Ein `redirect` im `(app)`-Layout feuert bei jedem RSC-Flight erneut und lief in einen
  Navigations-Loop; Umleitungen auf Zielseiten (Seite selbst oder Übersicht) vermeiden das.
- Fünf Schritte: Sprache, Land und Währung (`CurrencySelect` aus `currencyChoices(db, { anyGame: true })`, ohne eigene Wahl folgt
  sie dem Land, Formularwert `currencies`) → Spiele (aus `gameModules()`, je eingeschaltetem Spiel ein Formularwert `games`) →
  Preisumfang als Stichpunkte je Profil (`ProfileFacts` in `profile-facts.tsx`, auch in Verwaltung → Preisdaten: aktueller Preis für
  wen, Verlauf für wen, erwartete Größe aus `profileSize`/`priceSize`, womit der Speicher wächst; Spec Preise §3: Hobby ohne Zahl,
  wächst mit dem Bestand; Sammler höchstens die Anfangsgröße für aktuelle Preise; Pro Anfangsgröße und Jahreszuwachs) →
  Registrierung und Bestätigungsregel → Zusammenfassung. Die Profil-Radios sind `sr-only`, der Tastaturfokus zeigt sich als
  Ring am Label (`ProfileOption`). Abbrechen mit Standards sendet `cancel: '1'`; die Action (`completeSetupAction` in
  `admin-actions.ts`) gibt ihn als `completeSetup(ctx, null)` weiter. Danach öffnet die Übersicht in der gewählten Sprache
  (`setupTargetLocale`), nach dem Abbruch in der Sprache der Seite.

- Spec Erster Start §1 und §3: Die Zusammenfassung trägt unter `summaryNote` die Sicherungszeile `setup.backupNote` (ohne Link, Verweis auf den
  README-Abschnitt). Danach zeigt die Übersicht Admins in jedem Zweig unter dem Seitenkopf den Ladehinweis `SetupProgress`
  (`src/components/app/setup-progress.tsx`, Text nach `setupProgressView` aus `setupStatus` und `catalogStepDone`): offen ohne Katalog, offen mit
  Katalog (`role="status"`), gescheitert mit Schritt, Code und Link zu Verwaltung → Instanz (`role="alert"`, kein zweiter Knopf „Erneut versuchen“);
  bei `done` oder ohne Lauf nichts. Nur offen bindet er `SetupRefresh` ein (`setup-refresh.tsx`): `router.refresh()` alle 15 Sekunden bei sichtbarem Tab.

- Bilder (Spec Bilder B2): im Schritt Preisumfang die Wahl „Keine Bilder“ (Vorauswahl) oder „Bilder anzeigen“, Formularwert
  `images`; `completeSetup` setzt `images:enabled`. Verwaltung → Instanz → Bilder: [Bilder](bilder.md).

## Fehlerweg (M5a)

- `src/app/_lib/action.ts`: `userAction`/`adminAction` holen den `UserContext` aus der Sitzung, `publicAction` nur
  für Anmelden und Registrieren. Erstes Argument jeder Action mit Nutzerkontext ist die Kontokennung (`ScopedAction`),
  mit der das Formular gerendert wurde; der Wrapper vergleicht sie vor dem Kern mit `formScope` der Sitzung. Abweichung
  oder fehlende Kennung → `ACCOUNT_CHANGED`, nichts läuft. Client-Bausteine binden Actions über `useScopedAction`/
  `useScopedActions` (`scoped-action.ts`); bei `ACCOUNT_CHANGED` verwirft der Tab seine Entwürfe und lädt mit
  `?accountChanged=1` neu, `AccountChangedNotice` im Layout zeigt die Meldung. Jeder Fehler wird `{ ok: false, code, field?, details? }` (`src/app/_lib/errors.ts`):
  `field` aus `ERROR_FIELDS`, `details` nur aus der Freigabeliste `ERROR_DETAILS`, unbekannte Fehler `unknown` (Text
  nur im Server-Protokoll). APIError wird nach Form erkannt (Name und `body.code`), weil die Klasse im Next-Bundle aus
  einem anderen Modul-Exemplar stammen kann.
- Die Oberfläche zeigt `t('errors.<code>')`, Rückfall `errors.unknown` (`src/components/app/form-alert.tsx`).
  `action.test.ts` sammelt alle Codes aus `src/core` (dazu die Grenzen-Tabelle M4 und die Better-Auth-Codes der
  Abläufe, abgeleitet aus `BASE_ERROR_CODES`) und verlangt zu jedem eine Meldung in beiden Sprachen.
- `useActionForm` (`src/components/app/use-action-form.ts`): bei `UNAUTHORIZED` Formular in `sessionStorage`,
  Weiterleitung zur Anmeldung mit `next` und `expired=1`, nach der Anmeldung setzt das Formular den Inhalt wieder ein.
- `src/app/[locale]/error.tsx` zeigt bei Renderfehlern nur `errors.unknown` mit „Erneut versuchen“.

## Übersicht und Bestand (M5b1)

- Seiten unter `src/app/[locale]/(app)/`: Übersicht (`page.tsx`), Bestand-Oberseite (`collection/page.tsx`), Karten und
  Produkte (`collection/cards`, `collection/sealed`) sowie die Spiel-Ansicht `collection/[game]/…` (`/de/bestand/<spiel>`,
  `/karten`, `/produkte`; englisch `/en/collection/<spiel>/cards|sealed`). Die Seiten teilen
  `collection/_components/collection-top-view.tsx` und `entry-list-view.tsx`. Unbekanntes Spiel und die Karten-Liste
  eines reinen Sealed-Spiels sind 404.
- Lesen nur über Kern-Funktionen mit dem Kontext der Sitzung: `listEntryRows`, `entryCounts`, `searchCatalogAndOwn`
  (`src/core/collection/repo/list.ts`, Isolationstest), `collectionValue`, `snapshotSeries`, `entryProductLinks`
  (`src/core/pricing/link.ts`) und `listEnabledGames` (Instanzdaten, `src/core/catalog/read.ts`).
  `listEntryRows` bringt Katalog und eigene Produkte, `retired`-Objekte und Posten ausgeschalteter Spiele (ausgegraut,
  ohne Wert), sortiert nach Wert, Differenz, Name, Set/Nummer oder „nach Set“ (Wert und Differenz aus `collectionValue`) und
  blättert zu 50. „Nach Set“ (`sort=set`, nur Karten im Filter) gruppiert die Seite je Set unter `SetGroup` (`entry-list.tsx`):
  Wert, Einstand und Differenz im Set je Kontowährung (`bySet`), Fortschritt und Kosten bis vollständig aus `setProgress` je Spiel,
  Verweis „Fehlende im Katalog“ auf die Set-Seite mit `filter=fehlend`. Ein Set, das auf der nächsten Seite weitergeht, bekommt dort
  wieder seinen Kopf.
- Anzeige-Modelle in `src/app/_lib/collection-view.ts`: `toTotals` (Richtwert = Marktwert + Kaufpreis-Ersatz; ohne
  bewertetes Stück `null` = „kein Wert“; Einstand `null`, wenn kein Stück einen Kaufpreis hat, geschenkt bleibt 0 €),
  `notableDay` (Datenstand am Wert nur, wenn älter als ein Tag oder Abruf gescheitert/zu alt), `chartPoints` (nur Tage mit Stand;
  fehlende Tage bleiben Lücken), `priceSourceNotes`/`marketNotes`/`historyNotes` (Quellen der sichtbaren Werte für die Fußzeile).
- Quellenangabe (Spec Preise §7.7b): keine Quellennamen an Werten, Kacheln, Graphen, Tooltips oder Verläufen. Jede Seite mit Preisen
  endet mit `PriceFooter` (`price-footer.tsx`): kleine Zeile „Preise: Cardmarket · TCGplayer“ nur mit Quellen sichtbarer Marktwerte
  und ein (i) (`Popover` aus `src/components/ui/popover.tsx`, Knopf mit `aria-label`, Tastatur und Tippen) mit Pflichtangabe je
  Währung und letzter Aktualisierung.
- Graph `CollectionChart`: Recharts, `connectNulls={false}`, Tooltip mit Marktwert oder „Quelle aus“, Kaufpreis-Ersatz,
  Stücken ohne Wert und Datenstand; dieselben Werte als Tabelle (tastaturbedienbarer Bereich). Die Fußzeile nennt die Quellen
  in den Tagesständen (`chartSeries(...).notes`), ein unbekannter Einstand ist „kein Wert“. Der Graph hängt an vorhandenen Tagesständen: Er bleibt, wenn der letzte Posten gelöscht ist.
- Jede Summe (Kennzahlen, Spiel- und Ordnerkacheln, Übersicht) zeigt Marktwert, Kaufpreis-Ersatz und Stücke ohne Wert
  (`Composition`); Zeilen nennen den Datenstand nur, wenn er auffällt. Die Ordner-Verwaltung zeigt nur die Anzahl der Posten.
- Preisverlauf je Posten (`PriceHistory`, `src/components/app/price-history.tsx`, Modell `price-history-points.ts`, T2.5):
  Kalender-Achse, Stufenlinie aus dem Rohwert nur an Tagen mit erfolgreichem Abruf innerhalb der Besitz-Zeiträume (Lücken bleiben
  offen, Ende am letzten erfolgreichen Tag); gehaltene Ausreißer als Marke auf dem Rohwert mit dem gezählten Durchschnitt, auch als
  Liste außerhalb von `role="img"`; Tabelle mit Spalte „Marke“; Quellenname statt ID. Daten nur über `itemPriceHistory` (Kern entscheidet die Sichtbarkeit); Daten wie in [Preise](preise.md) §T2.5.
- Schreiben über `src/app/_lib/collection-actions.ts` (`userAction`): Ordner anlegen, umbenennen, löschen; Posten
  bearbeiten und löschen (`EntryActions`, je ein Dialog). Danach `router.refresh()`.
- Filter (`FilterBar`): Spiel wechselt zur Adresse der Spiel-Ansicht, Ordner (`folder=<id>|none`) und Sortierung
  (`sort=`) stehen in der Abfrage, Seite in `page=`. Angewendet wird mit dem Knopf „Anzeigen“, damit Pfeiltasten in der
  Auswahl nicht wegnavigieren; die Auswahl folgt der Adresse, auch bei Browser-Zurück. Karten (aktiv) haben dazu den
  Set-Filter (`set=<setId>`, Spec Karten §1): Auswahl nur aus Sets mit eigenen Posten (`entrySets`), gefiltert in SQL
  (`listEntryRows` mit `setId`); ein unbekanntes Set gilt als kein Filter. Summen und Hinweise folgen ihm nicht und tragen dann
  den Satz „gelten für alle Karten dieser Liste“.
- Liste „Zu klären“ (Nachtrag Abgleich §2, K3): Seite `collection/pending` (`/de/bestand/zu-klaeren`, `/en/collection/to-resolve`),
  Einstieg „Zu klären (n)“ auf der Bestand-Oberseite nur gesamt und nur bei n > 0 (`pendingOverview`). Zwei Abschnitte: offene Zeilen
  (`PendingList` in `pending-view.tsx`: Angaben, Grund, Status; „Zuordnen“ mit Suche wie im Öffnen-Dialog, vorbelegt mit dem Namen, weil
  die Katalogsuche Namen findet, Set und Nummer stehen als Hinweis dabei; „Sprache wählen“ nur bei `language-choice` mit gefundenem
  Objekt; „Als eigenes Produkt anlegen“ nur Sealed, mit Sprache, Zustand und Menge
  (vorbelegt aus der Zeile, `ownProductDefaults`); „Verwerfen“ mit Rückfrage) und zurückgehaltene eigene Produkte („Zur Prüfung geben“
  mit Rückfrage). Hilfsfunktionen in `pending-lines.ts` (Vitest), Schreiben nur über die Actions der
  [Schnittstelle](addons-export.md#liste-zu-klären-nachtrag-abgleich), danach `router.refresh()`; bei n = 0 zeigt die Seite „Alles geklärt“.
- „Posten bearbeiten“, „Verkaufen“ und „Verkauf bearbeiten“ halten ihren Entwurf am Dialogformular (`usePersistentForm`, das Formular
  hängt erst im Dialog ein); liegt nach Sitzungsablauf oder Sprachwechsel ein Entwurf vor, öffnet sich der Dialog am sichtbaren Knopf
  damit wieder (`useReopenDraft` in `sale-dialogs.tsx`, E2E in `e2e/sale.spec.ts`). Ein Fehlercode, dessen Feld das Formular nicht
  hat, erscheint als allgemeine Meldung (`visibleFailure` in `use-action-form.ts`).

## CSV-Import, Bestellt, Bewertung

Regeln: Spec.

- **Zeilen in „Zu klären“:** zu 50 je Seite (`pendingOverview(ctx, { page })`, Parameter `page`, `Pager`), die Zahl nennt alle. Hat der Import das Objekt gefunden (`item_id`: Quell-Schlüssel, Set und Nummer), kommt `AssignDialog` damit vorbelegt (`found`); Bestätigen geht ohne Suche, die Suche bleibt für eine Korrektur.
- **Datei importieren** auf `/collection/pending` (`pending-csv.tsx`, Aufklapper): Datei, Spiel für Zeilen ohne Spiel, Vorschau (`CsvPreview`), „n übernehmen“, „Als neuen Vorgang importieren“ nur bei schon importierten Zeilen, Link Beispieldatei. Eine andere Datei oder ein anderes Spiel verwirft die Vorschau.
  Bei einer Datei aus einer anderen App nennt die Vorschau das Format („Erkannt: ManaBox-Export“), ausgelassene Zeilen und die Hinweise (Kaufpreis ohne Währung, Proxy, unbekannter Druck; Spec Fremd-Import). Eine Zeile mit Druck-Hinweis zeigt „Druck laut Datei: …“; im Zuordnen-Dialog steht die Variante dann auf „Variante wählen“, und „Zuordnen“ bleibt gesperrt, bis sie gewählt ist (`pendingTraits`, `HitTraitFields`).
  Upload: `pending-csv-upload.ts`. E2E: `e2e/csv.spec.ts` (Konto `csv@example.test`, dazu eine ManaBox- und eine Dragon-Shield-Datei).
- **Noch unterwegs**: Häkchen in `PurchaseFields` (Eintragen Karte und Sealed, gilt nur für den nächsten Posten) und im Zuordnen-Dialog (`pending-view.tsx`, vorbelegt bei einer bestellten Zeile; „Als eigenes Produkt“ behält den Status der Zeile).
- **Eingetroffen**: `ArriveDialog` in `entry-actions.tsx` mit Stückzahl bei Menge > 1, Action `arriveEntryAction`. Bestellte Posten bieten weder Verkaufen noch Öffnen noch Fotofreigabe.
- **Ansicht** `?archiv=bestellt` (`archive-view.ts`, Filter „Ansicht“), Zeile „bestellt am …“. Zeile `OrderedTile` auf der Bestand-Oberseite (gesamt, nur wenn es welche gibt), Summen `sensitive`. E2E: `e2e/ordered.spec.ts` (Konto `bestellt@example.test`).
- **Bewertung**: `ValueRulesForm` in Einstellungen → Konto (Anker `#value-rules`), Action `saveValueRulesAction`. `AfterDiscount` („nach Abschlag“ mit Link) am Gesamtwert und in `PriceFooter` (`discounted`), `DiscountNote` an der Bestandszeile (Marktwert × Faktor). E2E: `e2e/value-rules.spec.ts` (Konto `abschlag@example.test`).

## Grading

Regeln: Spec, Kern in [Bestand und Wert](bestand-wert.md#grading-spec-grading).

- **Felder:** `GradeFields` (`grade-fields.tsx`) als Aufklapper „Gegradet“, nur bei Karten: Eintragen (`card-entry-form.tsx`, gehaltener Zustand), Bearbeiten (`entry-actions.tsx`, Formularfelder) und Inhalt im Öffnen-Dialog (`opening-content-editor.tsx`). Eingeklappt, solange nichts gesetzt ist; offen bei einer Firma oder einem Fehler. Beim Bearbeiten heißt „Nicht gegradet“ roh, auch wenn in Note oder Zertifikat noch etwas steht (`entryPatch`): So wird das Grading entfernt. Beim Eintragen und im Öffnen-Dialog geht jede Eingabe mit, und ein halbes Grading meldet `INVALID_GRADE` (`entryInputFrom`, `lineOfHit`, `lineError`); nichts fällt still weg. Nicht in `LAST_KEYS`; nach dem Speichern leer, damit nicht jede nächste Karte als PSA 10 eingetragen wird.
- **Liste:** `GradeMark` an der Zeile in Tabelle und mobiler Zeile, dort außerhalb der abgeschnittenen Überschrift; `GradeNote` mit Zertifikat und „Wert ohne Grading-Aufschlag“ (nur mit Marktwert). `other` zeigt nur die Note (`gradeBadge`). Dazu in `opening-view.tsx` und `pending-view.tsx`; den Hinweis zum Abschlag nennt `ValueRulesForm`.
- **Filter:** „Nur gegradet“ in `FilterBar` (`gradedFilter`), nur bei Karten, Parameter `?gegradet=1`.
- E2E: `e2e/grading.spec.ts` (Konto `grading@example.test`).

## Wunschliste, Kalender, Rückblick

Regeln: Spec Funktionspaket. Das Menü bleibt bei fünf Punkten: Wunschliste und Rückblick sind Kacheln auf der Bestand-Oberseite
(nur gesamt, auch ohne Posten; die Oberseite hat keine Tabs), der Kalender ein Verweis oben auf der Katalog-Seite.

- **Wunschliste** (`collection/wishlist`, `/de/bestand/wunschliste`): Schalter `WishToggle` (`wishlist-actions.tsx`, Herz mit `aria-pressed`) an den Katalog-Zeilen von Set- und Sealed-Seite; der Katalog hat keine
  Objektseite. Liste `WishlistList` (`wishlist-list.tsx`): Zeile mit Bild, Merkmalen, „Schon im Bestand“, Notiz, Preis je Kontowährung, Angebots-Link, Ändern im Dialog, Entfernen ohne Rückfrage, „Eintragen“ (`?item=`, Objekt vorgewählt,
  Variante und Sprache wählt das Formular). Filter nach Spiel, Sortierung (Neueste, Name, Preis höchster zuerst in der Hauptwährung, ohne Preis zuletzt), Parameter `wishlist-view.ts`. „Fehlende auf die Wunschliste“ auf der Set-Seite folgt dem Schalter Karten/Master-Set.
  Actions: `src/app/_lib/wishlist-actions.ts`. E2E: `e2e/wishlist.spec.ts` (Konto `wunsch@example.test`).
  Zielpreis (Spec Preis-Hinweise §2) im Dialog „Ändern“ (`PriceInput`, Wahl unter den Kontowährungen und der gespeicherten, Vorbelegung Hauptwährung; bei Hobby sagt das Feld, dass der Hinweis ausbleibt), an der Zeile `Target` mit Marke „Zielpreis erreicht“, Filter `?ziel=1` · `?target=1`.
- **Preis-Hinweise** (`collection/alerts`, `/de/bestand/hinweise`, Spec Preis-Hinweise): Regeln in [Bestand und Wert](bestand-wert.md#preis-hinweise-und-zielpreis-spec-preis-hinweise). Schalter und Grenzen in Einstellungen → Konto (`price-alerts-form.tsx`, Anker `#price-alerts`). Die Seite zeigt je Währung „Gestiegen“ und „Gefallen“ (Name, Set, von → nach, Betrag je Stück, Prozent, Link auf den Posten) und den Block „Zielpreis erreicht“ mit Link auf den Filter der Wunschliste; ausgeschaltet nur „sind aus“ mit Verweis auf die Einstellungen. Zeile `PriceAlertsTile` auf der Übersicht, nur eingeschaltet und mit mindestens einem Hinweis, auch ohne aktive Posten; nur Anzahlen. Marktwerte im Privatmodus sichtbar, Quellennamen nur in `PriceFooter`. E2E: `e2e/price-alerts.spec.ts` (Konten `hinweise@example.test`, `zielpreis@example.test`).
- **Release-Kalender** (`catalog/calendar`, `/de/katalog/kalender`): `catalogCalendar` in `browse.ts`, [Katalog](katalog.md). Je Abschnitt nach Monat gruppiert (`byMonth`), Filter `?spiel=`. E2E: `e2e/calendar.spec.ts`; die zwei Sets legt der Seed relativ zum Tag des Seeds an.
- **Monatsrückblick** (`collection/review`, `/de/bestand/rueckblick`): Zahlen aus [Monatsrückblick](bestand-wert.md#monatsrückblick-spec-funktionspaket-4). Auswahl `?monat=JJJJ-MM`; ein Monat ohne Stand erklärt den Tagesstand. Top und Flop verlinken den Posten (`?posten=`, auch ohne Archiv).
  Quellennamen nur in `PriceFooter`. E2E: `e2e/review.spec.ts` (Konto `rueckblick@example.test`, Seed-Stände); Top und Flop prüfen die Kern-Tests.
- **Übernommener Wertverlauf** (Spec Karten §3): `PriceFooter` mit `importedUntil` nennt „Wertverlauf bis <Tag> aus dem Umzug“, auch ohne
  Preisquellen; Diagramm (`chartSeries`) und Rückblick (`monthReview`) reichen den letzten Importtag durch. Nie am Wert.

## Privatmodus (Spec Funktionspaket §3)

- Schalter `PrivacyToggle` (Auge) in beiden Kopfzeilen der App; je Gerät als Cookie `pb-privacy=1` (`SameSite=Lax`, ein Jahr, `privacy.ts`). Das Layout setzt daraus `data-privacy` auf `<html>` (`src/app/_lib/privacy.ts`), der erste Aufruf kommt also schon verdeckt. Hilfetext: Einstellungen → Aussehen.
- `Money` und `MaybeMoney` mit `sensitive` (Baustein `Sensitive` in `value.tsx`): Der Betrag bleibt im Dokument, CSS in `globals.css` blendet ihn aus und zeigt `•••`, Screenreader lesen `value.hiddenAmount`. Ein Sichtschutz, keine Sicherheit.
- `data-sensitive-block` blendet ganze Teile aus: die Aufteilung in Markt und Kaufpreis-Ersatz (`Composition`), im Diagramm die Legende „Einstand“ und die Tabellenspalten Einstand, Markt und Ersatz, schon in der ersten Antwort. Was CSS nicht kann, liest `usePrivacyMode`: die Linie „Einstand“ und der Tooltip.
- Summen ganz aus Kaufpreis-Ersatz sind der Einstand und tragen `sensitive` (`fallbackOnly` in `value.tsx`, Tagesstände im Diagramm, Monatswert); Veränderung und Prozent im Rückblick, sobald einer der beiden Monate nur aus Ersatz besteht (`changeSensitive`); der Set-Kopf schon bei einem Ersatzanteil. Steckt im Gesamtwert neben Marktwerten ein Ersatzanteil, lässt er sich durch Abziehen errechnen; der Hilfetext nennt das.
- Neue Beträge von Kaufpreis, Einstand, Differenz, Gewinn, Erlös, Gebühren oder Kaufpreis-Ersatz tragen `sensitive`. Liste aller Fundstellen: Nachweis. E2E: `e2e/privacy.spec.ts` (Konto `privat@example.test`).

## Hinzufügen, Suche und Prüfen (M5b2, TCG-1)

- Reiter unter Hinzufügen (früher „Eintragen“; `AddTabs`, je eine Adresse): Karte `/de/hinzufuegen` · `/en/add`, Produkt
  `/de/hinzufuegen/produkt` · `/en/add/sealed`; `/de/eintragen…` leitet dauerhaft um. `?game=<id>` belegt das Spiel vor
  (leerer Bestand einer Spiel-Ansicht, Suche); ein anderes zuletzt genutztes Spiel bringt dann weder Set noch Variante
  oder Sprache mit. `&set=&number=` belegt eine Karte vor, `&q=` sucht beim Produkt gleich (Katalogtreffer der Suche).
  `?item=<Objekt-ID>` kommt aus dem Katalog: die Seite löst die ID erneut über `getItem` auf (Alias, aktiv, Spiel
  eingeschaltet), Karten belegen Spiel, Set und Nummer vor, Produkte sind gewählt; ein Produkt unter „Karte“ (und
  umgekehrt) leitet um, ein unbekanntes Objekt zeigt einen Hinweis über dem normalen Formular. Die angeklickte Auswahl hat
  Vorrang: Ein gehaltener Entwurf dieses Kontos wird nur angewandt, wenn er dasselbe Objekt nennt (`cardDraftUse`,
  `sealedDraftUse` in `draft-notice.tsx`). Hält er Eigenes (anderes Objekt, angefangenes Set oder Nummer, Suche, Kaufpreis),
  wird er mit „Entwurf verwerfen“ und „Zum Entwurf wechseln“ angeboten, sonst still verworfen.
  Die Produktsuche zählt nur die jüngste Anfrage; ein Spielwechsel entwertet laufende (`searchTicket` in `sealed-entry-form.tsx`).
- Suche (Entscheid Orchestrator 23.10.2026): `header-search.tsx` (Feld in der oberen Leiste, Lupe mit Feld am Handy; `/`
  fokussiert außer beim Tippen in einem Feld, Enter führt auf die Ergebnisseite, Esc leert bzw. schließt und gibt den
  Fokus an die Lupe zurück). Ergebnisseite `/de/suche?q=` · `/en/search?q=` (`search/page.tsx`, ohne JavaScript per
  GET-Formular nutzbar): eigener Bestand über `searchOwnEntries` (`repo/list.ts`, alle Wörter in Name DE/EN, Set-Code,
  Set-Name oder Nummer, nur eingeschaltete Spiele, höchstens 20, Isolationstest), darunter ab zwei Zeichen
  Katalogtreffer je eingeschaltetem Spiel über `searchCatalogAndOwn` ohne die eigenen privaten Produkte. Die
  Katalogsuche vergleicht `name_search` (englischer und deutscher Name, auch nach Paketimport). Der Name eines
  Katalogtreffers öffnet die Set- bzw. Produktseite im Katalog mit `?q=<Name>`, gefiltert und mit markiertem Treffer.

## Katalog (TCG-1, Nachtrag Katalog-Ansicht)

- Die individuellen „Hinzufügen“-Links in `AddButton` (`catalog-list.tsx`, Karten und Produkte,
  mobile Zeile und Tabelle) setzen `prefetch={false}`. Beim Scrollen werden keine Eintragen-Seiten je
  Objekt vorab gerendert; der Klick öffnet sie weiter normal. Dasselbe gilt für Set-Verweise
  je Katalogzeile, Set- und Kalenderlisten, Eintragen auf der Wunschliste, Herkunfts- und
  Fehlende-Karten-Verweise im Bestand, Posten-Verweise in Hinweisen/Rückblick sowie den
  gemeinsamen `Pager`. Bilder öffnen Dialoge und erzeugen keine Next-Link-Vorabrufe.
  Hauptmenü, Tabs und die wenigen Einstiege der Übersichten behalten den Standard.
  WebKit-Proben in `screens.spec.ts` messen die Requests beim Scrollen und prüfen den Klick.

- Regeln: Nachtrag Katalog-Ansicht, Plan mit Grenzwerten:
  Plan. Menüpunkt „Katalog“ an vierter Stelle (`main-shell.tsx`).
- Seiten unter `src/app/[locale]/(app)/catalog/`: Zeilen (`/de/katalog` · `/en/catalog`), Spiel mit Set-Liste
  (`…/<spiel>`, neueste zuerst, ein Suchfeld für Name, Code oder Jahr, Unicode-normalisiert über `pb_normalize`; reine Sealed-Spiele leiten auf die Produkte),
  Set (`…/<spiel>/set/<setId>-<zusatz>`), alle Karten des Spiels (`…/<spiel>/karten` · `…/cards`, Spec Karten §1: Set an jeder Zeile
  mit Verweis, Set-Filter, Suche nach Name oder Nummer, nur Spiele mit Einzelkarten) und Produkte (`…/<spiel>/produkte` · `…/sealed`).
  Reiter `CatalogTabs`: Sets | Karten | Produkte, nur die vorhandenen. Der Zusatz kommt aus
  `src/core/catalog/set-address.ts` und zählt beim Auflösen nicht; Alias und abweichender Zusatz leiten dauerhaft um (der Parameter kommt schon dekodiert an;
  dekodiert der Zusatz zu `%` oder gar nicht, kürzt `src/proxy.ts` über `set-path.ts` ihn vorher mit 308 auf `<setId>-`,
  weil Next.js den von next-intl umgeschriebenen Pfad sonst mit 500 ablehnt),
  Unbekanntes, falsches oder ausgeschaltetes Spiel ist 404.
- Lesen nur über `src/core/catalog/repo/browse.ts` (`catalogGames`, `catalogSets`, `resolveCatalogSet`, `catalogCards`,
  `catalogGameCards`, `catalogCardSets`, `catalogCardRarities`, `catalogProducts`, `catalogProductSets`, `setProgress`, `ctx` zuerst, Isolationstest): Filter `fehlend`/`im-bestand`, Suche und Sortierung in SQL vor
  `LIMIT/OFFSET`, 50 je Seite, eigene Stückzahl aus `collection_entry` des Kontos in derselben Abfrage; Nummern natürlich
  über die SQL-Funktion `pb_number_order` (`number-order.ts`). „Set noch unvollständig geladen“ gilt bei Import-Status
  `partial` für lokale Sets oder während ein Paket eingelesen wird (Paket-Sets bleiben sonst dauerhaft `partial`).
- Parameter in der Sprache der Seite (`src/app/_lib/catalog-view.ts`): DE `seite`, `filter=alle|fehlend|im-bestand`,
  `sort=nummer|name|wert` (Produkte `datum|name|wert`, alle Karten `set|name|wert`), die vom Standard abweichende Richtung als Endung `-auf`/`-ab`
  (`wert-auf`, `nummer-ab`, `datum-auf`, `set-ab`; unbekannte Werte und Endungen der Standardrichtung gelten als Standard), `q`, `set=<setId>` (alle Karten und Produkte, Produkte auch `set=none` für „Ohne Set“), `seltenheit=<Text der Quelle>` (nur alle Karten), `art=<Kategorie>` (nur Produkte),
  `mindestwert=1|5|10|50|100` (Haupteinheit der ersten Kontowährung); EN `rarity`, `type`, `minvalue`, sonst `page`,
  `filter=all|missing|owned`, `sort=number|name|value` (`date|name|value`, `set|name|value`) mit `-asc`/`-desc`.
- Sortierung (Spec TCG-27): ein Auswahlfeld mit je Schlüssel beiden
  Richtungen („Wert: höchster zuerst“), ab 1024 px Spaltenköpfe als Verweise (`SortHead`, Ziel aus `catalogSortTarget`: andere Spalte in
  Standardrichtung, aktive dreht um, Seite 1, Filter bleiben); im Tab Karten sortiert „Nr.“ nach Set und Nummer, „Set“ bleibt Text.
- Mindestwert (Spec TCG-27 §2b): Feld nur ab Sammler (`priceVisibility(…).current === 'all'`), sonst wirkt der Parameter nicht; aktiv steht
  `MinValueNote` über der Liste mit Verweis ohne den Parameter.
- Laden: Kopf, Reiter und Filter rendern sofort; Liste, Pager und Fußzeilen stehen in einer eigenen async-Komponente der Seite unter
  `<Suspense>` mit `CatalogListLoading` (`ListSkeleton` mit „Liste wird geladen…“, `aria-busy`); der `key` folgt den Adress-Parametern.
- Set-Filter in Tab Karten, Tab Produkte und Bestand (`filter-bar.tsx`) über `SearchSelect`: Suche nach Name und Code ohne Akzente
  (`normalizeSearch` aus `src/core/catalog/normalize.ts`), „Alle Sets“ und „Ohne Set“ bleiben oben; Pfeile, Enter (schickt nicht ab), Esc,
  Tab. E2E über die Hilfen `pickSet`, `setChoices`, `setValue` in `e2e/helpers.ts`.
  Filter als GET-Formular, ohne JavaScript nutzbar. `master=1` (beide Sprachen, nur Karten) ist der Schalter Master-Set; das
  Filterformular gibt ihn als verstecktes Feld weiter.
- Set-Fortschritt (Spec Teil A, Kern `setProgress`,
  siehe [Bestand und Wert](bestand-wert.md)): Spielseite je Set-Zeile `SetFacts` mit „Master-Set: x von y Varianten“ (nur mit Varianten)
  und `CostToComplete` (Karten, auch ohne Varianten); bei Hobby steht „Kosten bis vollständig ab Profil Sammler“ einmal über der Liste.
  Die Quellen der gezählten Stückpreise (`CompletionCost.sources`) gehen auf Spielseite, Set-Seite (auch bei leerem Filterergebnis)
  und Bestand „nach Set“ in die `PriceFooter`. Set-Kopf: Fortschritt im gewählten Modus, im
  Kartenmodus dazu die Master-Zahl, Verweis „n Karten fehlen“ bzw. „n Varianten fehlen“ auf den Filter `fehlend`, Kosten im gewählten
  Modus; darunter `CountSwitch` (Karten | Master-Set, zwei Verweise mit `aria-current`). Im Master-Modus zählt „fehlend“ Karten mit
  mindestens einer fehlenden Variante. Jede Karte zeigt ihre Varianten als Marken (`VariantMarks`), eigene mit Haken und „im Bestand“
  für Screenreader. Komponenten in `src/components/app/catalog-list.tsx`.
- Preise nur über `catalogPriceLines` → `catalogPrices` (siehe [Bestand und Wert](bestand-wert.md)): Stückpreis je eigener
  Variante, Quellen in der Fußzeile; bei Profil Sammler und Pro auch fremde Varianten und Objekte
  (aktueller Stand der Preisdatei, [Preise](preise.md), T2.4). Zeilen ohne eigene Variante zeigen bei Hobby nichts.
- Verlauf an der Katalogzeile (`CatalogHistory`): Aufklapper „Verlauf“ nur, wo `itemHistories` Daten liefert; die
  Verlaufszeile der Desktop-Tabelle entsteht nur mit Daten (`hasHistoryData`), sonst bliebe eine leere Zeile.
- Prüfen ist ein Menüpunkt (Entscheid Oliver 23.10.2026): `/de/pruefen` · `/en/review` (`review/page.tsx`); die alte
  Adresse unter Eintragen leitet dauerhaft um. Kern (`src/core/collection/confirm.ts`): `listUnconfirmed` und `confirm`
  gelten nur für eingeschaltete Spiele mit eigenem Posten (`reviewGameIds` in `repo/products.ts`); im Prüfen auch für den
  Admin, dessen Alleinbestätigung in jedem Spiel bleibt; `listUnclassified` der Verwaltung bleibt ungefiltert.
  `reviewState(ctx)` liefert Berechtigung, Zahl offener Einträge (nur für Berechtigte) und den eigenen Stand zur Regel;
  ohne Berechtigung zeigt die Seite einen leeren Zustand mit der Regel und dem Stand („noch 9 Tage, 3 von 5 Posten“).
- Leerer Bestand (`NothingYet` in `collection-states.tsx`): „Karte hinzufügen“ und „Produkt hinzufügen“ auf Übersicht
  und Bestand-Oberseite, auf Karten bzw. Produkten nur die passende Aktion, in der Spiel-Ansicht mit `?game=`.
- Schreiben und Nachschlagen in `src/app/_lib/add-actions.ts` (`userAction`): `lookupCardAction` (`findCard`),
  `listSetsAction`, `addEntryAction` (gleiche Merkmale → `{ duplicate }`, erst mit `merge` erhöht der Kern die Menge),
  `searchSealedAction` (`searchCatalogAndOwn`), `createProductAction`, `learnUrlAction` (`learnFromProductUrl`, kein
  Abruf), `confirmAction`. Formular → `EntryInput` in `add-view.ts` (Kaufpreis je Stück in Cent, 0 erlaubt, leer = keiner).
- Formulare `card-entry-form.tsx` und `sealed-entry-form.tsx`, gemeinsam `entry-save.tsx` (Speichern, Dialog
  „Menge erhöhen?“ mit Fokus auf „Menge erhöhen“, Esc bricht ab, Menge/Kaufpreis/Datum/Ordner). Enter speichert, das
  Kartenformular bleibt offen, der Fokus springt auf die Nummer. Sie rendern erst im Client (`useIsClient`), weil ihre
  Startwerte aus dem Browser-Speicher kommen.
- Letzte Werte (`last-values.ts`): `localStorage` je Kontokennung und Art (`packbinder:last:<card|sealed>:<formScope>`), nur
  Spiel, Set, Variante, Sprache, Zustand, Menge, Kaufpreis, Kaufdatum, Ordner; beim Einsetzen nur, was zu den
  Auswahllisten des Kontos passt. Eine abgelaufene Sitzung hält den Formularstand in `sessionStorage`
  (`useHoldDraft`, `takeEntryDraft`, kontogebunden wie oben), auch wenn schon die Vorschau-Abfrage `UNAUTHORIZED`
  meldet. Sealed hält dabei auch Treffer, Auswahl, Ergebnis und die Felder „Produkt anlegen“ und „Link einfügen“.
- Sealed ohne Treffer: „Produkt anlegen“ (eigenes Produkt, Hinweis auf gleichnamige Katalog-Produkte) oder „Link
  einfügen“; der Quellenname im Text kommt aus `urlLearningSource` (Feld `name` des Quellen-Moduls). Ergebnis: im
  Katalog, eindeutig zugeordnet (eigenes Produkt) oder offen.
- Prüfen (`review-list.tsx`): Projektion aus `listUnconfirmed` (Name, Spiel, Kategorie, Set, Nummer, Datum), je Eintrag
  „Bestätigen“ mit Ergebnis-Meldung (`promoted`, `merged`, `needs-admin`, `recorded`); die Liste lädt danach nicht neu.

## Katalog korrigieren (Spec Katalog korrigieren §3)

- An jeder Karten- und Produktzeile (`catalog-list.tsx`, mobile Zeile und Tabelle) steht neben Wunsch und Hinzufügen der Symbolknopf
  „Korrigieren: <Name>“ (`CorrectButton` in `src/components/app/catalog-correction.tsx`). Der Dialog wählt das Feld (Sealed nur den englischen
  Namen, Karten zusätzlich deutschen Namen, Nummer, Seltenheit mit Auswahl der Seltenheiten des Spiels und die fehlenden Varianten), zeigt den
  heutigen Wert und nimmt neuen Wert und Notiz (bis 500 Zeichen). Eigene offene Vorschläge stehen an der Zeile als „Korrektur beantragt“ mit
  Zurückziehen. Daten der Zeile: `correctionTargets` in `src/app/_lib/catalog-correction.ts`; Actions `proposeCorrectionAction`,
  `withdrawCorrectionAction`, `confirmCorrectionAction` in `src/app/_lib/correction-actions.ts`.
- „Prüfen“ zeigt offene Vorschläge als Abschnitt „Katalogkorrekturen“ (`CorrectionReviewList`). Verwaltung → Prüflisten: „Offene
  Korrekturvorschläge“ (verwerfen, auch bei belegter Nummer) und „Bestätigte Korrekturen“ mit Quellwert und Zurücknehmen (`AdminCorrections`,
  `rejectCorrectionAction`/`revertCorrectionAction` in `admin-actions.ts`, Blättern über `?corrections=`).
- E2E: `e2e/catalog.spec.ts` (Vorschlag als Nutzer, Bestätigung als Admin, neuer Wert an der Zeile, Zurücknehmen in der Verwaltung).

## Bilder in der Oberfläche (Spec Bilder B3, B4, B1d)

- `ItemImage`, `ItemThumb`, `ImagePlaceholder` und `ImageFooter` in `src/components/app/item-image.tsx`; Seiten holen Adressen einer Seite mit
  `catalogImagePaths` (Stapel, ohne offenen Proxy) und eigene Fotos mit `photoPaths`. Listen laden klein und träge, der Klick zeigt groß.
- „Foto hinzufügen“ (Kamera am Posten, `entry-photo.tsx`) mit Freigabe als Katalogbild für Karten und Sealed; Prüfen zeigt Anträge als
  „Fotos als Katalogbild“ (`PhotoReleaseList`). Einstellungen → Daten: „Fotos (ZIP)“ und „Fotos wiederherstellen“. Verwaltung → Instanz →
  Bilder: Schalter, Quellen, Größe, Freiplatz-Hinweis, „Bilder löschen“, freigegebene Fotos. Langfassung: [Bilder](bilder.md).

## Einstellungen und Daten (M5c1)

- Tabs mit eigener Adresse (Entscheid Oliver 23.10.2026): `settings/layout.tsx` setzt Überschrift und `SettingsTabs`
  (`settings-tabs.tsx` auf `tab-bar.tsx`: Links mit `aria-current`, aktiver Tab = längster passender Pfad, am Handy
  wischbar und ins Bild gescrollt). `settings/page.tsx` leitet auf Konto um. Tabs: Konto `settings/account/` (Land,
  Sprache über `updateAccountProfile` in `src/core/auth/profile.ts`, Passwort, Sitzung, Konto löschen, Rechtstexte),
  Aussehen `settings/appearance/`, Daten `settings/data/` (Export, Wiederherstellen), Addons `settings/addons/`,
  Verwaltung `settings/admin/` (nur Admins).
  Formulare in `src/components/app/account-settings.tsx` und `account-form.tsx`; Server Actions in
  `src/app/_lib/account-actions.ts`.
- **Passwort ändern:** `changePasswordServer` (`src/core/auth/policy.ts`) im Abschnitt `withCritical`; Better Auth
  beendet alle anderen Sitzungen (Hook) und ersetzt die eigene. Die Meldung steht am betroffenen Feld
  (`INVALID_PASSWORD` → aktuelles, `PASSWORD_TOO_*` → neues Passwort). Beide Felder tragen `data-no-persist`.
  Weil die Server Action die Seite im selben Request neu rendert, liest `sessionUser` die Cookies über `cookies()`
  (spiegelt das neue Sitzungs-Cookie), nicht nur den Anfrage-Header (`src/app/_lib/session.ts`).
- **Konto löschen:** nur mit dem eingetippten Wort (`settings.dangerWord`, das Wort einer der beiden Sprachen gilt,
  damit ein Sprachwechsel es nicht verwirft; sonst `CONFIRM_MISMATCH` am Feld) und dem aktuellen Passwort (Feld `password`, nie als Entwurf
  gehalten). `deleteOwnAccountWithPassword` (`src/core/auth/account.ts`) prüft das Passwort im Abschnitt unmittelbar vor dem Löschen und über
  `limitSignIn` (dieselbe Drosselung wie die Anmeldung; falsch: `INVALID_PASSWORD` am Feld, zählt als Fehlversuch, danach `SIGN_IN_LIMIT`) und löscht über das
  Nutzerdaten-Register samt Sitzungen, im Abschnitt mit der Regel „letzter Admin“ (`LAST_ADMIN`). Danach Abmelden
  (Cookies), `discardBrowserDrafts()` verwirft alle Entwürfe und letzten Werte im Browser, Anmeldeseite mit Hinweis
  (`?deleted=1`).
- **Upload-Vertrag** `src/app/_lib/upload.ts` für jeden Route-Handler, der Daten annimmt: `readUpload` prüft der
  Reihe nach Sitzung (`UNAUTHORIZED`, 401), `Origin` gleich der Herkunft von `BASE_URL` (`FORBIDDEN_ORIGIN`, 403; auch
  ohne `Origin`), Kontokennung der Seite im Header `x-packbinder-scope` (`SCOPE_HEADER`, gleich `formScope` der Sitzung,
  sonst `ACCOUNT_CHANGED`, 409, wie bei Server Actions), Content-Type ohne Parameter (Code des Handlers, 415), `Content-Length` über der Grenze (`TOO_LARGE`,
  413) und liest dann den Strom mit Byte-Grenze (auch ohne oder mit falschem `Content-Length`; darüber Abbruch des
  Stroms und `TOO_LARGE`) und Stillstandsfrist (`UPLOAD_IDLE_MS`, 30 s ohne neuen Teil: `REQUEST_TIMEOUT`, 408). `precheck` darf nach
  Sitzung, Herkunft, Kontokennung und Typ je Konto abweisen, bevor gelesen wird. `readUploadToFile` schreibt
  nach `DATA_DIR/tmp/upload-*.tmp`; der Start löscht dort liegengebliebene Dateien. Erst danach parst der Handler. Antworten wie eine Server Action (`jsonResult`:
  `{ ok, data }` oder `{ ok: false, code, field?, details? }` mit dem HTTP-Status des Codes, `no-store`).
  `POST /api/admin/catalog/sync` nutzt denselben Vertrag mit `requireAdmin` (Nutzer 403 `FORBIDDEN`), behält aber seine
  Antwortform (`{ result }`, `{ reason }`, `{ error: { code } }`). Gate `tests/gates/write-routes.test.ts`: jeder
  `POST`/`PUT`/`PATCH`/`DELETE`-Handler unter `src/app/api/` (außer `/api/auth/[...all]` und dem Abmeldelink) ruft `readUpload` awaitet, bevor er etwas
  zurückgibt oder den Körper liest. `POST /api/monthly-report/unsubscribe` (Spec Monatsbericht §2.1) ist ohne Sitzung: Er prüft `Origin`, Formular-Typ und 1 KiB selbst,
  darf nur die Namen aus `EXEMPT_IMPORTS` importieren (aus dem Kern nur `unsubscribeMonthlyReport`) und ändert nur den Schalter des Token-Kontos ([Bestand und Wert](bestand-wert.md#monatsbericht-per-mail-spec-monatsbericht)).
- **Herunterladen:** `download` prüft die Sitzung und liefert den Inhalt einer Kern-Funktion mit diesem Kontext,
  mit `Content-Disposition: attachment` und Tagesdatum der Instanz-Zeitzone im Namen.
- Routen: `GET /api/export` (`packbinder-export-<Tag>.json`, `exportCollection`), `GET /api/export.csv`
  (`packbinder-collection-<Tag>.csv`, `exportCsv`), `POST /api/restore` (`restoreCollection`, Grenze
  `RESTORE_MAX_BYTES` aus der Runtime-Konfiguration, falscher Typ `INVALID_EXPORT`, sonst die Codes aus M4d).
- Wiederherstellen in der Oberfläche: `uploadRestore` (`src/components/app/restore-upload.ts`) sendet die gewählte
  Datei roh als `application/json` per `fetch`; eine Datei über der Grenze wird gar nicht gesendet (`TOO_LARGE`).
  Die Kontokennung (`useFormScope`) geht als Header mit; bei `ACCOUNT_CHANGED` lädt die Seite neu
  (`reloadAfterAccountChange`). Antworten außer `{ ok, … }` mit gültigem Code werden `unknown`. Bei `UNAUTHORIZED` zur
  Anmeldung mit Rücksprung; die Datei selbst wird nie gespeichert.
- Passwort und Konto löschen sind Server Actions mit Kontokennung (`useScopedAction`); ein Formular, das für ein anderes
  Konto gerendert wurde, löscht nie das Konto der aktuellen Sitzung (`ACCOUNT_CHANGED`).

## Verwaltung (M5c2)

- Tab Verwaltung mit Unter-Tabs (`AdminTabs`, Entscheid Oliver 23.10.2026): Instanz `/de/einstellungen/verwaltung` ·
  `/en/settings/admin` (Spiele, Währungen, Preisdaten, Registrierung und Bestätigungsregel, Rechtstexte), Konten `…/konten` ·
  `…/accounts`, Prüflisten `…/prueflisten` · `…/review` („noch nicht eingeordnet“, „bestätigt“, Katalogkorrekturen), Ideen `…/ideen` · `…/ideas`
  (Schalter, Vorschläge, Status, Texte, Zusammenlegen; [Ideen](ideen.md)), Themes `…/themes`,
  Protokoll und Mail `…/protokoll` · `…/log`. Layout und jede Seite rufen `requireAdminPage` (`src/app/_lib/admin-page.ts`);
  für Nutzer 404 und kein Tab. Die frühere Blätter-Adresse (`?open=`, `?confirmed=`) leitet auf Prüflisten um
  (`next.config.ts`, `redirects`). Gelesen über Kern-Funktionen, die die Rolle in der Datenbank prüfen (`assertAdmin`);
  geschrieben ausschließlich über `src/app/_lib/admin-actions.ts`, jede Export-Action ist `adminAction` (Gate und
  Negativtest je Action in `admin-actions.test.ts`: ohne Sitzung `UNAUTHORIZED`, als Nutzer `FORBIDDEN`, entzogene
  Rolle mit alter Sitzung `FORBIDDEN`).
- Abschnitte: Spiele (Schalter), Währungen (`AdminCurrencies` aus `currencyAdminRows`: je Währung eines eingeschalteten Spiels ein
  Schalter mit dem Namen der Währung, darunter Herkunft und Spiele, Rechtshinweis bei Quellen mit `defaultEnabled: false`; geschaltet
  wird die Quelle über `setSourceEnabledAction`; reine Katalogquellen haben keinen Schalter mehr), Registrierung und Werte der
  Bestätigungsregel, Mail-Zugang, Impressum und
  Datenschutz, Konten (`listUsers`, `setRole`, `setPasswordAsAdmin`, `deleteUserAsAdmin`; der letzte Admin bleibt),
  „noch nicht eingeordnet“, „bestätigt“, Job-Protokoll. Bausteine `admin-instance.tsx`, `admin-accounts.tsx`,
  `admin-catalog.tsx`, `job-log.tsx`; jede Action ist über `useScopedAction`/`useScopedActions` an die Kontokennung
  gebunden (`ACCOUNT_CHANGED`), Formulare mit `FormData` laufen über `useActionForm`, Knöpfe über `useAdminCall` (`admin-call.ts`). „Noch nicht eingeordnet“ und „bestätigt“ blättern serverseitig zu 50 (`ADMIN_PAGE_SIZE`, Abfrage `open=` bzw.
  `confirmed=`, LIMIT/OFFSET in SQL, erst eigene Produkte, dann Kandidaten); Bestätigungen werden nur für die IDs einer
  Seite gezählt. Das Job-Protokoll zeigt die letzten 100 Einträge.
- „Noch nicht eingeordnet“ (`listUnclassified`): offene Kandidaten mit fehlenden Merkmalen (Set, Nummer, Variante,
  Quellen-Schlüssel, Kategorie) und offene eigene Produkte mit Zahl der Bestätigungen, ohne Eigentümer und Rohdaten.
  Freigeben ruft `confirm` (dieselbe Logik wie „Prüfen“, der Admin bestätigt allein); Ablehnen ruft `rejectCandidate`
  bzw. `rejectOwnProduct` (`own_product.rejected_at`; bleibt privat beim Eigentümer, verlässt alle Prüflisten, eine
  spätere Bestätigung befördert es nicht; auch Quellenabgleich und Paketimport führen es nicht mehr zusammen, `mergeOwnProductsByKey`). Karten-Kandidaten lassen sich mit `completeCandidate` ergänzen.
- „Bestätigt“ (`listConfirmed`): beförderte oder zusammengeführte eigene Produkte und freigegebene Kandidaten mit ihrem
  Katalog-Objekt; „Zurücknehmen“ (`revokeConfirmation`) und „Stilllegen“ (`retireItem`).
- Job-Protokoll (`adminJobLog`, `src/core/jobs/admin-log.ts`): `job_run` und `price_fetch` der letzten 30 Tage, nur
  Status und Fehlercode; bekannte Codes als Meldung, sonst die Kennung, nie Rohtext.
- Mail-Zugang: `RESEND_API_KEY` bzw. `SMTP_URL` bleiben Umgebungsvariablen; die Seite zeigt nur den Mailweg (`mailStatus`: SMTP mit
  Host und Port, Resend oder keiner),
  `sendTestMail` schickt eine Testmail in der Sprache des Kontos an das eigene Admin-Konto (`MAIL_NOT_CONFIGURED`,
  `MAIL_FAILED` ohne Einzelheiten des Anbieters).
- Impressum und Datenschutz: reiner Text je Sprache in `instance_meta` (`legal:<imprint|privacy>:<de|en>`, höchstens
  20 000 Zeichen, sonst `INVALID_TEXT`), öffentlich unter `/de/impressum` · `/en/imprint` und `/de/datenschutz` ·
  `/en/privacy` (Gruppe `(public)`, ohne Anmeldung). `LegalText` rendert als Text mit `whitespace-pre-line`; Links
  (`LegalLinks`) erscheinen unter den Anmeldeseiten und in den Einstellungen, sobald ein Text in der Sprache steht.

## Addons (M5c2, seit TCG-1 Tab der Einstellungen)

- `/de/einstellungen/addons` · `/en/settings/addons` (`settings/addons/page.tsx`), alte Adressen `/addons…` leiten dauerhaft
  um: alle Addons im Image (`listAddons`) mit Name, Beschreibung, Schalter
  für den Admin (`setAddonEnabledAction`) und Links auf die Seiten eingeschalteter Addons; ohne Addons (v0.1) der leere
  Zustand mit „Ideen und Wünsche“ auf `https://github.com/frankfurth/packbinder/discussions`.
- Addon-Seiten unter `/[locale]/settings/addons/<id>/<pfad…>` (`settings/addons/[addon]/[...path]/page.tsx`), Titel als h2: `runAddonPage` mit dem
  Kontext der Sitzung, geprüftes Ansichtsmodell (`src/core/addons/page-model.ts`), gerendert von `AddonPageView`
  (`addon-page.tsx`) als Text; unbekannt oder ausgeschaltet 404, ungültiges Modell die Meldung `ADDON_PAGE_INVALID`.
  `addon-page.test.tsx` prüft den Renderer mit `registerAddonForTests`; E2E (`e2e/addons.spec.ts`) nur den leeren Zustand.

## E2E (M5a, M5b1, M5b2, M5c1, M5c2)

- `pnpm test:e2e` (`playwright.config.ts`, Ordner `e2e/`): Chromium, seriell, höchstens 10 Minuten und 30 s je Test (in der CI 40 Minuten und 60 s je Test, geteilter Runner;
  Nachweis). Trace und Fehlerbild entstehen nur lokal, nicht mit `CI=1`. Lokal startet
  `scripts/e2e-server.mjs` den Standalone-Build auf frischen Daten; mit `E2E_BASE_URL` läuft er gegen eine laufende
  Instanz. Das Projekt `setup` legt auf der leeren Instanz das Erstkonto an (geschlossene Registrierung, mit Einrichtungscode aus
  `E2E_DATA_DIR/instance/setup-code`: lokal liegt dort der Datenordner der App, `scripts/e2e-ci.sh` kopiert die Datei per `docker exec` hin), die Specs
  bauen darauf. Passwort nur über `TEST_PASSWORD`: `playwright.config.ts` erzeugt es, falls es fehlt, vor dem Serverstart;
  `scripts/e2e-ci.sh` erzeugt es ebenso und reicht es nur als Variablenname an beide Container.
- axe (WCAG 2.1 AA) mit `calm` und `album`, hell und dunkel (`expectAccessible` in `e2e/helpers.ts`), an den Stellen, die eine Spec
  ausdrücklich aufruft (nicht automatisch auf jeder besuchten Seite; etwa `sale.spec.ts` an drei Zuständen); neue Bedienzustände
  bekommen dort einen Aufruf. Ein Aufruf sind vier axe-Läufe: in hell/`calm` mit allen Regeln, in den drei übrigen
  Kombinationen nur `color-contrast`, `link-in-text-block` und `scrollable-region-focusable`, weil Theme und Modus nur Farben, Schrift,
  Rundung und Dichte ändern. Ändert ein Theme künftig auch Struktur oder Sichtbarkeit, gilt das nicht mehr. Alle laufen im Legacy-Modus von `@axe-core/playwright` (`axe.run` in der Seite;
  sonst öffnet jeder Lauf eine leere Seite für `finishRun` und braucht doppelt so lange). Vor dem Lauf prüft der Helfer
  die Herkunft aller geladenen Frames, auch verschachtelter: fremde oder isolierte Frames führen zu einer klaren
  Fehlermeldung, da Legacy sie überspringt; dann braucht diese Seite den Standardmodus. Frames gleicher Herkunft und
  geerbte `about:blank`-Frames bleiben erlaubt (Probe `e2e/accessibility-frames.spec.ts`);
  ein Test prüft deshalb höchstens wenige Seiten, Schleifen über Routen, Tabs oder Seiten werden je Eintrag ein eigener Test
  (Grenze lokal 30 s je Test; die CI gibt 60 s als Puffer für den geteilten Runner, kein Spielraum für längere Tests;
  die Gesamtgrenze ist lokal 10, in der CI 40 Minuten). Ein zusammenhängender
  langer Weg (Themes über zwei Konten) trägt `test.slow()` mit Begründung.
- Testdaten (A4): `scripts/e2e-data.sh <ordner>` erzeugt das synthetisch versiegelte Paket wie Rauchtest (k), den
  Testschlüssel und `export.json` (`tests/helpers/e2e-data.ts`: Posten mit Kaufpreis, geschenkt zu 0 €, ohne
  Kaufpreis, eigenes Produkt, 30 Tagesstände mit Lücken und „Quelle aus“). Beim Start mit `E2E_SEED=1` schaltet
  `src/core/e2e-seed.ts` die Spiele aus `E2E_SEED_GAMES` ein, liest das Paket ein und lässt den Worker
  (Aufgabe `e2e-prices`, nur mit `E2E_SEED=1`) synthetische Preise über den Import-Weg in die Preisdatei schreiben
  (`src/core/pricing/e2e-prices.ts`); `seedE2ECatalog` legt fürs URL-Lernen die synthetischen
  Sealed-Objekte und Produktlisten aus `tests/contract/fixtures/ok-full/e2e.ts` an (Liste im Quellen-Cache unter der
  Adresse, die das Quellen-Modul liest; demo-game hat dafür `urlGame: 'Demo'`); Mails nimmt dann `e2eMailFetch` an, ohne zu versenden
  (E2E setzt einen synthetischen `RESEND_API_KEY`, damit die Mail-Formulare erscheinen). Den Export spielt das
  Setup-Projekt (`e2e/first-run.setup.ts`) über die Einstellungen ein, also über `POST /api/restore`; es liest ihn aus
  `E2E_DATA_DIR` (lokal setzt `playwright.config.ts` einen Temp-Pfad, den `scripts/e2e-server.mjs` füllt und am Ende
  löscht; in der CI hängt `scripts/e2e-ci.sh` die Testdaten auch in den Playwright-Container). `e2e/collection.spec.ts`
  prüft damit Seiten, Graph (Lücke, „Quelle aus“), Filter, Ordner, Bearbeiten mit Sitzungsablauf und Löschen bis zum
  leeren Bestand mit erhaltener Historie. Sobald das erste Konto besteht, legt `seedE2EAccounts` (`watchE2EAccounts`) mit `TEST_PASSWORD` zwei weitere Konten an:
  `zweit@example.test` (30 Tage zurückdatiert, fünf Posten, darf bestätigen), `neu@example.test` (darf nicht) und die
  beiden Katalog-Konten sowie `klaeren@example.test` mit zwei offenen Zeilen und einem zurückgehaltenen eigenen Produkt aus einem
  synthetischen Import (`e2e/pending.spec.ts`: zuordnen, verwerfen, zur Prüfung geben, Eintrag verschwindet, axe) und `verkaufen@example.test`
  ohne Posten (`e2e/sale.spec.ts`: Teil verkaufen, Archiv „verkauft“ mit Gewinn, Kachel, Zurücknehmen, axe); die Registrierung ist
  dafür nur kurz offen. Der Hinweis ohne Mail-Schlüssel ist in `auth-forms.test.tsx` geprüft.
  `e2e/entry.spec.ts` läuft nach `collection.spec.ts` (alphabetisch): Prüfen für ein neues Konto (kein Menüpunkt, Seite
  mit Regel und eigenem Stand, alte Adresse leitet um), Karte nur mit Tab/Enter/Esc bei 360 px samt Dialog „Menge
  erhöhen“, Sealed ohne Treffer, Link-Lernen (Katalog, eindeutig, offen), abgelaufene Sitzung beim Eintragen (Karte und
  Sealed), Entwürfe bleiben beim Konto (A und B wechselseitig, Eintragen und Einstellungen), Bestätigen durch das
  berechtigte Zweitkonto über den Menüpunkt mit Zähler und durch den Admin allein.
  `e2e/catalog.spec.ts` (eigene Konten `katalog-a`/`katalog-b@example.test` ohne Posten; synthetisches Set „sample“ mit
  60 Karten in zwei Varianten samt Preispunkten, Set-Alias `l_01K80000000000000000000E2E`, One-Piece-Produkte, die der
  Test in der Verwaltung ein- und wieder ausschaltet): Katalog → Set → hinzufügen mit abweichendem Entwurf, „nur
  fehlende“ auf Seite 2, Alias-Umleitung und 404, kein Preis für fremdes Objekt und fremde Variante, reines Sealed-Spiel,
  Kontowechsel, Suche nach deutschem Namen mit Hervorhebung; Set-Fortschritt: „n fehlen“, Schalter Master-Set mit Filter je Variante
  und Variantenmarken (axe), Kosten bis vollständig bei Pro (danach wieder Hobby), Bestand „nach Set“ mit Kopf am Handy (axe).
  `e2e/shell.spec.ts`: obere Leiste am Desktop mit Katalog an vierter Stelle, Leiste unten mit mittigem Plus und höchstens
  fünf Einträgen am Handy, Zahnrad. `e2e/search.spec.ts`:
  `/` und Enter am Desktop, Lupe und Esc am Handy, eigener Treffer, Katalogtreffer → Hinzufügen (Karte und Produkt), kein
  fremder Treffer, axe. `e2e/language.spec.ts`:
  kein Umschalter im Kopf, Kontosprache führt auf denselben Tab, Umschalter im Fuß der öffentlichen Seiten.
  `e2e/settings-tabs.spec.ts`: jeder Tab mit deutscher und englischer Adresse und axe bei 360 px, Tastatur und Fokus,
  Zurück-Knopf, Nutzer ohne Verwaltung, dauerhafte Umleitungen.
  `e2e/settings.spec.ts`: Export, Wiederherstellen mit Fehlern, Passwort, Konto löschen (zwei Tabs, `neu@example.test`).
  `e2e/settings-admin.spec.ts` (nach `session.spec.ts`): Nutzer ohne Verwaltung (404 auf jedem Unter-Tab), Admin bei
  360 px durch alle Unter-Tabs mit axe, Registrierungsschalter, Testmail und Impressum als Text auf der öffentlichen Seite; stellt alles am Ende zurück.
  `e2e/themes.spec.ts` (nach `shell.spec.ts`): Theme und Modus wählen, Eigene Farben mit Vorschau und Kontrastwarnung,
  Herunterladen und Hochladen im zweiten Konto, abgelehnte Dateien, Admin schaltet Themes und eigene Themes;
  stellt alles zurück. `expectAccessible` nimmt dafür `data-mode` der Wahl vorübergehend weg.
- CI: `scripts/e2e-ci.sh <image>` startet das amd64-Image mit den Testdaten und Playwright aus
  `mcr.microsoft.com/playwright:v<Version von @playwright/test>-noble` im Netz des App-Containers, als Nutzer des
  Runners. `scripts/ci-scope.sh` meldet `e2e` nach Pfaden (CI und Gates).

## Gates

- `tests/gates/ui-arbitrary.test.ts`: Sonderwerte in UI-Zeichenketten und CSS nur je Datei und exaktem Muster mit Grund in `ARBITRARY_EXCEPTIONS` (`ui-arbitrary-rules.ts`). Eine Ausnahme ohne tatsächliche Fundstelle macht das Gate rot; Kommentare zählen nicht. Freie Schriftgrößen (`text-[…]`, `text-(…)`, `fontSize` auch als JSX-Attribut, rohe CSS-`font-size`-Werte, `[font-size:…]` und überschreibende `--text-*`-Klassen) sind auch mit Ausnahme verboten. Struktur-Selektoren wie `data-[…]`, `has-[…]` und `aria-[…]` sind keine Größenwerte. Native Klassen wie `grid-cols-1`, `wrap-anywhere` und `transition-shadow` brauchen keine Ausnahme.

- `tests/gates/route-auth.test.ts`: jeder `GET`/`POST`/`PUT`/`PATCH`/`DELETE`/`HEAD`/`OPTIONS`-Handler unter `src/app/**/route.ts` ruft einen Auth-Helfer auf oder steht mit Grund in der Ausnahmeliste; neue und veraltete Ausnahmen machen das Gate rot. Neuer Auth-Helfer ⇒ in `tests/gates/route-auth-rules.ts` aufnehmen. Helfer zählen nur als Named Import aus den echten Auth-/Upload-Dateien (Alias und relative Pfade erlaubt), ohne weitere lokale Bindung gleichen Namens. Upload-Regeln müssen Inline-Objekte ohne Spread oder berechnete Schlüssel sein; explizites `auth` nur als importiertes `requireUser`/`requireAdmin`. Prüft Aufrufe, keine Besitzprüfung und keinen Kontrollfluss (auch Healths weicher Admin-Aufruf zählt).

- `tests/gates/ui-tokens.test.ts`: in `src/app` und `src/components` keine Farbwerte (`#…`, `rgb(`, `hsl(`,
  `oklch(` …) und keine Tailwind-Palettenklassen (`text-white`, `bg-black/50`, `*-gray-*` …).
- `tests/gates/i18n.test.ts`: kein Text mit Buchstaben in JSX-Textknoten, String-Kindern und den Attributen
  `aria-label`, `title`, `placeholder`, `alt`, `label`, den Text-Props der Bausteine (`body`, `submit`, `summary`, `detail`, `meta`, `caption`, `description`, `hint`, `lead`) und `label:` in Objekten; alle Schlüssel in beiden Sprachen, nicht leer, mit
  denselben ICU-Argumenten. Daten (Namen aus Katalog oder Fixtures) sind keine Texte im Sinn des Gates.
- `tests/gates/raw-controls.test.ts`: in `src/components/app` und `src/app` keine rohen `<button>`, `<input>`, `<textarea>`, `<select>`, auch nicht über
  `as`, `createElement`, eine Konstante (auch über weitere Konstanten derselben Datei) oder einen Standardwert mit dem Namen des Elements; eine exportierte Konstante mit diesem Namen zählt immer. Ausnahmen stehen je Datei, Element und Eingabetyp mit Grund in `RAW_EXCEPTIONS`
  (`raw-controls-rules.ts`): Dateiauswahl und Farbwähler; versteckte Felder sind `<Input type="hidden">`.
  Konstanten und Standardwerte zählen nur, wenn ihr Name als Element dient (`const type = 'button'` allein sind Daten). Eine Ausnahme ohne Fundstelle macht das Gate ebenfalls rot.
- `tests/gates/theme-text.test.ts`: `dangerouslySetInnerHTML` nur im Layout und nur für die `themeCss`-Ausgaben,
  `themeCss` nur im Theme-Kern und im Layout, Theme-Namen nie in Attributen; `theme-settings.test.tsx` rendert Namen
  mit Markup als Text.

### Anmeldung und Konto mit Passkey

Die Anmeldeseite bietet bei WebAuthn-Unterstützung einen Passkey-Knopf und Conditional UI am E-Mail-Feld (`username webauthn`). Abbrechen im Browser bleibt ohne Meldung; Serverfehler erscheinen als übersetzter Code. Die Optionen und Prüfung laufen ausschließlich über die beiden öffentlichen Server Actions in `auth-actions.ts`, der Rücksprung bleibt durch `safeNext` begrenzt.

Der Konto-Tab zeigt die eigenen Passkeys (Name, synchronisiert oder gerätegebunden, Anlagedatum), ein Namensfeld zum Hinzufügen und den vorhandenen Bestätigungsdialog zum Entfernen. Vorschlag ist Browser und System, sonst Passkey mit Datum. Nach zehn Minuten ersetzt ein Hinweis mit Abmelde-Knopf die Änderungen; der Kern erzwingt dieselbe Frische unabhängig von der Anzeige. Alle Konto-Actions sind über `userAction` und `useScopedAction` an die Kontokennung gebunden. Passwort-Anmeldung und Passwortwechsel bleiben verfügbar.

### Feinschliff Einstellungen (TCG-1)

Kontolöschung liegt standardmäßig geschlossen im Hausbaustein `Disclosure`; Bestätigungswort,
Passwort und serverseitige Prüfung bleiben bestehen. Theme-Kacheln verwenden gleiche Rasterhöhen
und füllen ihre Zelle. Die Preis-Löschung verlangt zwei Bestätigungen mit Verlustwarnung. Die zweite ist für 1,5 Sekunden gesperrt,
auch im Submit-Handler; ein Doppelklick kann so nicht beide Stufen bestätigen. Jedes Schließen
setzt die Stufen und die Sperre zurück. Das Job-Protokoll zeigt Code und übersetzte Meldung; für den bekannten
Katalogfehler `NOT_FOUND` die genauere Meldung „Spiel nicht eingeschaltet oder unbekannt“.
Beliebige gespeicherte Meldungen werden nicht ausgegeben. Künftige Fehlerläufe speichern zusätzlich
die aufgerufene Spielkennung im Fehler-JSON; die Anzeige nimmt nur bekannte Spiele aus dem Katalog.
Historische Läufe ohne Spielkennung können keinem Spiel nachträglich zugeordnet werden.
