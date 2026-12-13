'use server';
import { fail } from '@/core/collection/rules';
import { deleteTheme, saveCustomColors, setAppearance, type CustomColorsInput, type ViewMode } from '@/core/themes/themes';
import { userAction } from './action';

// Aussehen (Plan M5d, Spec §8.5): Wahl, „Eigene Farben“ und Löschen eigener Themes. Hochladen und Herunterladen laufen
// über Route-Handler (`/api/themes`); die Prüfung macht in jedem Fall der Kern (parseTheme).
const text = (value: unknown, max = 100): string => { if (typeof value !== 'string') fail('BAD_REQUEST'); return value.slice(0, max); };

export const setAppearanceAction = userAction(async (ctx, themeId: string | null, mode: ViewMode) => {
  await setAppearance(ctx, { themeId: themeId === null ? null : text(themeId), mode }); return {};
});
export const saveCustomColorsAction = userAction(async (ctx, input: CustomColorsInput) => {
  const colors = input?.colors && typeof input.colors === 'object' ? input.colors : {};
  return saveCustomColors(ctx, { base: text(input?.base), colors });
});
export const deleteThemeAction = userAction(async (ctx, id: string) => {
  await deleteTheme(ctx, text(id)); return {};
});
