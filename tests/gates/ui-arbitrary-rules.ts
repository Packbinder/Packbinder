import ts from 'typescript';

type Exceptions = Record<string, Record<string, string>>;

/** Nur echte Zeichenketten zählen, nicht Kommentare oder TypeScript-Tupel. CSS enthält auch unquotierte @apply-Klassen. */
export function arbitraryValues(code: string, file: string): string[] {
  const values: string[] = [];
  const inlineFonts: string[] = [];
  if (file.endsWith('.css')) {
    const css = code.replace(/\/\*[\s\S]*?\*\//g, '');
    values.push(css);
    for (const [, size] of css.matchAll(/(?:^|[;{}])\s*font-size\s*:\s*([^;}]+)/g)) {
      if (!/^var\(--text-(?:figure|title|section|body|small|note)\)$/.test(size.trim())) inlineFonts.push('fontSize');
    }
  }
  else {
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    function visit(node: ts.Node) {
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) values.push(node.text);
      if (ts.isJsxAttribute(node) && /^(?:fontSize|font-size)$/.test(node.name.getText(source))) inlineFonts.push('fontSize');
      if ((ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name))) {
        if (/^(?:fontSize|font-size)$|^--text-/.test(node.name.text)) inlineFonts.push('fontSize');
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return [...new Set([...inlineFonts, ...values.flatMap(value => [
    ...value.matchAll(/[\w-]+-\[[^\]\s]+\]/g),
    ...value.matchAll(/\[(?:--)?[a-z][a-z-]*:[^\]\s]+\]/g),
    ...value.matchAll(/[\w-]+-\([^)\s]+\)/g),
  ].map(m => m[0])).filter(value => !/(?:^|-)(?:data|has|aria|not|supports|nth|nth-last|nth-of-type|nth-last-of-type)-\[/.test(value))])];
}

const fontSize = (value: string) => value === 'fontSize' || /^text-(?:\[|\()/.test(value) || /^\[(?:font-size|--text-[\w-]*):/.test(value);

export function checkArbitrary(files: Record<string, string>, exceptions: Exceptions = {}): string[] {
  const errors: string[] = [];
  const found = Object.fromEntries(Object.entries(files).map(([file, code]) => [file, new Set(arbitraryValues(code, file))]));
  for (const [file, patterns] of Object.entries(found)) for (const pattern of patterns) {
    if (fontSize(pattern)) errors.push(`${file}: freie Schriftgröße ${pattern}`);
    else if (!exceptions[file]?.[pattern]?.trim()) errors.push(`${file}: Sonderwert ${pattern} ohne begründete Ausnahme`);
  }
  for (const [file, patterns] of Object.entries(exceptions)) for (const [pattern, reason] of Object.entries(patterns)) {
    if (!reason.trim()) errors.push(`${file}: Ausnahme ${pattern} ohne Grund`);
    if (!found[file]?.has(pattern)) errors.push(`${file}: Ausnahme ${pattern} ohne Fundstelle`);
  }
  return errors;
}

// Geometrie, Fokus und Raster, je Datei und exaktem Muster. Entfernte Fundstellen machen das Gate rot.
export const ARBITRARY_EXCEPTIONS: Exceptions = {
  "src/components/ui/alert.tsx": {
    "grid-cols-[0_1fr]": "Alert ohne Symbol: keine erste Spalte, Text nimmt die ganze Breite.",
    "grid-cols-[1.25rem_1fr]": "Alert mit Symbol: 20-px-Symbolspalte neben dem flexibel umbrechenden Text."
  },
  "src/components/ui/button.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag.",
    "h-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern.",
    "size-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern.",
    "min-h-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern."
  },
  "src/components/ui/choice-card.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/ui/dialog.tsx": {
    "left-[var(--safe-area-left)]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "right-[var(--safe-area-right)]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "bottom-[var(--safe-area-bottom)]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "max-h-[calc(90dvh-var(--safe-area-top)-var(--safe-area-bottom))]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag.",
    "size-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern."
  },
  "src/components/ui/disclosure.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/ui/input.tsx": {
    "h-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/ui/popover.tsx": {
    "max-w-[calc(100vw-2rem)]": "Grenze relativ zu Bildschirm beziehungsweise Leiste; hält Popover und Bedienelemente im sichtbaren Bereich."
  },
  "src/components/ui/radio.tsx": {
    "h-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/ui/search-select.tsx": {
    "w-[var(--radix-popover-trigger-width)]": "Suchauswahl ist genauso breit wie ihr Auslöser.",
    "max-h-[min(60dvh,22rem)]": "Grenze relativ zu Bildschirm beziehungsweise Leiste; hält Popover und Bedienelemente im sichtbaren Bereich.",
    "min-h-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern."
  },
  "src/components/ui/switch.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/addon-list.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/admin-themes.tsx": {
    "grid-cols-[1fr_auto_auto]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können."
  },
  "src/components/app/app-shell.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag.",
    "size-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern.",
    "top-[var(--safe-area-top)]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "min-h-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern.",
    "pb-[calc(20*var(--spacing)+var(--safe-area-bottom))]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "pb-[calc(14*var(--spacing)+var(--safe-area-bottom))]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "pb-[var(--safe-area-bottom)]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "pl-[var(--safe-area-left)]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "pr-[var(--safe-area-right)]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator.",
    "size-[48px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern."
  },
  "src/components/app/brand.tsx": {
    "font-(family-name:--font-inter)": "Die bestehende Wortmarke bleibt gemäß Logo-Vertrag in Inter, unabhängig von der Theme-Schrift.",
    "tracking-[-0.01em]": "Laufweite der bestehenden Wortmarke; das Logo bleibt unverändert."
  },
  "src/components/app/card-entry-form.tsx": {
    "grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können.",
    "grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können."
  },
  "src/components/app/catalog-correction.tsx": {
    "grid-cols-[auto_1fr]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können."
  },
  "src/components/app/catalog-list.tsx": {
    "grid-cols-[minmax(0,1.5fr)_minmax(0,1.5fr)_minmax(0,1.5fr)_1fr_1fr_auto]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können.",
    "grid-cols-[minmax(0,1.5fr)_minmax(0,2fr)_1fr_1fr_auto]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können.",
    "grid-cols-[minmax(0,2fr)_1fr_1fr_auto]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können."
  },
  "src/components/app/collection-chart.tsx": {
    "rounded-[calc(var(--radius)*0.5)]": "Rundung als Verhältnis des geprüften Theme-Radius für Segmente beziehungsweise kleine Vorschaubilder.",
    "grid-cols-[auto_auto]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können.",
    "aspect-[4/3]": "Festes Bildverhältnis für Karten, Fotos und Vorschau; unabhängig von Theme und Dichte.",
    "aspect-[2/1]": "Festes Bildverhältnis für Karten, Fotos und Vorschau; unabhängig von Theme und Dichte.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/collection-states.tsx": {
    "min-h-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/entry-list.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag.",
    "min-w-[188px]": "Vier Touch-Ziele zu 44 px plus drei Abstände; maximal zwei Reihen bei sieben Zeilenaktionen.",
    "grid-cols-[minmax(0,1fr)_auto]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können."
  },
  "src/components/app/entry-photo.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/entry-save.tsx": {
    "bottom-[calc(4.25rem+var(--safe-area-bottom))]": "Gerätegeometrie: Inhalt und Bedienelemente bleiben außerhalb von Notch und Home-Indikator."
  },
  "src/components/app/file-input.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/form-alert.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/hit-picker.tsx": {
    "grid-cols-[minmax(0,1fr)_auto]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können."
  },
  "src/components/app/item-image.tsx": {
    "aspect-[5/7]": "Festes Bildverhältnis für Karten, Fotos und Vorschau; unabhängig von Theme und Dichte.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/language-switch.tsx": {
    "rounded-[calc(var(--radius)*0.5)]": "Rundung als Verhältnis des geprüften Theme-Radius für Segmente beziehungsweise kleine Vorschaubilder.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/link-tile.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/pending-csv.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/price-alerts-tile.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/price-footer.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/sealed-entry-form.tsx": {
    "grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können.",
    "grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können.",
    "max-w-[calc(50%-0.375rem)]": "Grenze relativ zu Bildschirm beziehungsweise Leiste; hält Popover und Bedienelemente im sichtbaren Bereich."
  },
  "src/components/app/segment-nav.tsx": {
    "rounded-[calc(var(--radius)*0.7)]": "Rundung als Verhältnis des geprüften Theme-Radius für Segmente beziehungsweise kleine Vorschaubilder.",
    "min-h-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/sort-head.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/tab-bar.tsx": {
    "[scrollbar-width:none]": "Tab-Band bleibt horizontal wischbar und per Tastatur bedienbar; nur der Scrollbalken wird ausgeblendet.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag.",
    "h-[44px]": "Feste Trefferfläche auch bei kompakter Dichte; Theme-Abstände dürfen sie nicht verkleinern.",
    "rounded-[calc(var(--radius)*0.7)]": "Rundung als Verhältnis des geprüften Theme-Radius für Segmente beziehungsweise kleine Vorschaubilder."
  },
  "src/components/app/text-link.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/theme-settings.tsx": {
    "grid-cols-[minmax(0,1fr)_minmax(0,20rem)]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können.",
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/components/app/value-tile.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/app/[locale]/(app)/search/page.tsx": {
    "ring-[3px]": "Drei Pixel Fokusring gemäß bestehendem Fokus-Vertrag."
  },
  "src/app/[locale]/(app)/collection/wishlist/page.tsx": {
    "grid-cols-[1fr_1fr_auto]": "Raster nach Inhalt: variable Namensspalten und automatisch breite Bedienfelder müssen gemeinsam schrumpfen können."
  }
};
