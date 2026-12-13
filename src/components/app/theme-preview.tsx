import type { Theme } from '@/core/themes/format';

/** Grund, Fläche und Hauptfarbe eines Themes je Modus; die Werte sind durch `parseTheme` geprüft. */
export type ThemePreviewColors = Record<'light' | 'dark', { background: string; card: string; primary: string }>;

export function previewColors(theme: Theme): ThemePreviewColors {
  const pick = (mode: 'light' | 'dark') => { const m = theme.modes[mode]; return { background: m.background, card: m.card, primary: m.primary }; };
  return { light: pick('light'), dark: pick('dark') };
}

/**
 * Kleine Vorschau eines Themes (Entscheid Oliver 23.10.2026), gleich in Verwaltung und Aussehen: je Modus ein Rahmen im Grund,
 * darin eine Fläche mit einem Balken in der Hauptfarbe. Rein dekorativ, der Name steht daneben als Text.
 */
export function ThemePreview({ colors }: { colors: ThemePreviewColors }) {
  return (
    <span aria-hidden className="flex shrink-0 gap-1">
      {(['light', 'dark'] as const).map(mode => (
        <span key={mode} className="flex h-8 w-11 items-end rounded-md border border-border/60 p-1" style={{ backgroundColor: colors[mode].background }}>
          <span className="flex h-full w-full items-end rounded-sm p-0.5" style={{ backgroundColor: colors[mode].card }}>
            <span className="h-1.5 w-5 rounded-full" style={{ backgroundColor: colors[mode].primary }} />
          </span>
        </span>
      ))}
    </span>
  );
}
