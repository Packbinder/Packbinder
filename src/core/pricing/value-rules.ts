import type { UserContext } from '../auth/types';
import { collectionTransaction } from '../collection/transaction';
import { fail } from '../collection/rules';
import type { ValueRulesSection } from '../exchange/format';
import { gameModules } from '../modules/games';
import { activeCardLanguages, replaceValueRules, valueRuleState, writeValueRules, type ValueRule } from './repo/value-rules';

// Abschlag je Zustand und Sprache (Spec Abschlag §3): Einstellung je Konto, Standard aus. Gerechnet wird nur an der einen Stelle in `value.ts`.
const CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];
/** Vorbelegung beim ersten Einschalten. */
export const VALUE_RULE_CONDITION_DEFAULTS: { key: string; percent: number }[] = [{ key: 'MT', percent: 100 }, { key: 'NM', percent: 100 }, { key: 'EX', percent: 85 }, { key: 'GD', percent: 70 }, { key: 'LP', percent: 55 }, { key: 'PL', percent: 40 }, { key: 'PO', percent: 25 }];
/** Sprachen der Manifeste, in ihrer Schreibung (`zh-Hans`); `extra`: was das Konto schon im Bestand hat, das Formular schickt jede davon. */
const knownLanguages = (extra: string[] = []) => new Set([...gameModules().flatMap(game => game.manifest.languages), ...extra]);
export type ValueRulesView = { on: boolean; conditions: { key: string; percent: number }[]; languages: { key: string; percent: number }[] };
export type ValueRulesInput = { on: boolean; conditions: Record<string, number>; languages: Record<string, number> };

const validPercent = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100;

/** Stand für die Einstellung: alle Zustände und die Sprachen im Bestand, jeweils mit gespeichertem Wert, sonst der Vorbelegung (Sprachen 100). */
export async function getValueRules(ctx: UserContext): Promise<ValueRulesView> {
  return collectionTransaction(ctx, scoped => {
    const state = valueRuleState(scoped);
    const stored = (kind: ValueRule['kind'], key: string) => state.rules.find(r => r.kind === kind && r.key === key)?.percent;
    return { on: state.on, conditions: VALUE_RULE_CONDITION_DEFAULTS.map(({ key, percent }) => ({ key, percent: stored('condition', key) ?? percent })),
      languages: activeCardLanguages(scoped).map(key => ({ key, percent: stored('language', key) ?? 100 })) };
  });
}
/** Speichert Schalter und Prozente; fehlende Zustände bekommen ihren bisherigen Wert bzw. die Vorbelegung, damit „ohne Zeile 100“ nur neue Sprachen trifft. */
export async function saveValueRules(ctx: UserContext, input: ValueRulesInput): Promise<void> {
  const conditions = Object.entries(input?.conditions ?? {}); const languages = Object.entries(input?.languages ?? {});
  if (conditions.some(([key, percent]) => !CONDITIONS.includes(key) || !validPercent(percent)) || languages.some(([, percent]) => !validPercent(percent))) fail('INVALID_PERCENT');
  collectionTransaction(ctx, scoped => {
    const allowed = knownLanguages(activeCardLanguages(scoped));
    if (languages.some(([key]) => !allowed.has(key))) fail('INVALID_PERCENT');
    const state = valueRuleState(scoped);
    const given = new Map(conditions);
    const all = VALUE_RULE_CONDITION_DEFAULTS.map(({ key, percent }): ValueRule => ({ kind: 'condition', key, percent: given.get(key) ?? state.rules.find(r => r.kind === 'condition' && r.key === key)?.percent ?? percent }));
    writeValueRules(scoped, input.on === true, [...all, ...languages.map(([key, percent]): ValueRule => ({ kind: 'language', key, percent }))]);
  });
}
export function exportValueRules(ctx: UserContext): ValueRulesSection { return valueRuleState(ctx); }
/** Abschnitt `valueRules` beim Wiederherstellen; ältere Exporte haben keinen, dann bleibt die Einstellung des Kontos. Prüft wie die Einstellung; `languages`: Sprachen der Posten in der Datei. */
export function restoreValueRules(ctx: UserContext, section: ValueRulesSection | undefined, languages: string[]): void {
  if (!section) return;
  const allowed = knownLanguages(languages);
  for (const rule of section.rules) if (rule.kind === 'condition' ? !CONDITIONS.includes(rule.key) : !allowed.has(rule.key)) fail('INVALID_EXPORT');
  replaceValueRules(ctx, section.on, section.rules);
}
