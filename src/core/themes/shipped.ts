import { shippedThemeFiles } from '../../../modules/themes';
import { parseTheme, type Theme } from './format';

let cache: readonly Theme[] | undefined;
/** Mitgelieferte Themes, geprüft wie jede andere Datei; ein ungültiges bricht den Start ab. */
export function shippedThemes(): readonly Theme[] {
  return cache ??= shippedThemeFiles.map(file => {
    const r = parseTheme(file);
    if (!r.ok) throw new Error(`Mitgeliefertes Theme ungültig: ${(r.issues ?? []).join(', ')}`);
    return r.theme;
  });
}
