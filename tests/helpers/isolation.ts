import { signUpConfirmed as signUpServer } from './auth';
import { isDeepStrictEqual } from 'node:util';
import type { UserContext } from '../../src/core/auth/types';
import { setRegistrationOpen } from '../../src/core/auth/policy';
import { validBody } from './auth';

// Zwei-Nutzer-Probe für repo/-Dateien: Aufruf als A mit IDs von B liefert, ändert und löscht nichts von B.
// Lesend: keine ID von B im Ergebnis, und das Ergebnis gleicht dem als A, bevor B Daten hatte.
export type IsolationSpec = {
  users: [UserContext, UserContext];
  // Legt Daten für den Nutzer an und liefert die IDs der Zeilen.
  seed: (ctx: UserContext) => Promise<string[]>;
  // Wahrheit aus Sicht des Tests: alle Zeilen des Nutzers, direkt gelesen.
  rowsOf: (userId: string) => Promise<unknown[]>;
  read?: Record<string, (ctx: UserContext, foreignId: string) => Promise<unknown>>;
  write?: Record<string, (ctx: UserContext, foreignId: string) => Promise<unknown>>;
};

function idsIn(value: unknown, ids: Set<string>, found: Set<string>): void {
  if (typeof value === 'string') { if (ids.has(value)) found.add(value); return; }
  if (Array.isArray(value)) { for (const item of value) idsIn(item, ids, found); return; }
  if (value && typeof value === 'object') for (const item of Object.values(value)) idsIn(item, ids, found);
}

const MISSING_ID = 'isolation-missing-id';

// Tiefenkopie, damit spätere Änderungen an Objektreferenzen den Vergleichsstand nicht mitverändern. Ein Fehler des geprüften Aufrufs
// (etwa NOT_FOUND bei fremder ID) zählt als `null`; die Beobachtung der Wahrheit (`rowsOf`) wirft dagegen durch (Codeprüfung 02.11.2026).
async function snapshot(value: Promise<unknown>): Promise<unknown> {
  return structuredClone(await value.catch(() => null));
}
async function observe(value: Promise<unknown[]>): Promise<unknown[]> {
  return structuredClone(await value);
}

export async function checkIsolation(spec: IsolationSpec): Promise<string[]> {
  const [a, b] = spec.users;
  await spec.seed(a);
  // Vergleichswert als A, bevor B Daten hat; eine unbekannte ID statt einer fremden.
  const baseline = new Map<string, unknown>();
  for (const [name, fn] of Object.entries(spec.read ?? {})) baseline.set(name, await snapshot(fn(a, MISSING_ID)));
  const foreign = await spec.seed(b);
  const foreignIds = new Set(foreign);
  // Ohne fremde IDs und Zeilen prüfte die Probe nichts und bliebe grün.
  if (!foreign.length || !(await observe(spec.rowsOf(b.userId))).length) return ['seed: keine Daten von B (IDs und Zeilen nötig)'];
  const problems: string[] = [];
  for (const [name, fn] of Object.entries(spec.read ?? {})) {
    for (const foreignId of foreign) {
      const result = await snapshot(fn(a, foreignId));
      const found = new Set<string>();
      idsIn(result, foreignIds, found);
      if (found.size > 0) { problems.push(`${name}: liefert Zeilen von B (${[...found].join(', ')})`); break; }
      if (!isDeepStrictEqual(result, baseline.get(name))) { problems.push(`${name}: Ergebnis als A ändert sich durch Daten von B`); break; }
    }
  }
  for (const [name, fn] of Object.entries(spec.write ?? {})) {
    for (const foreignId of foreign) {
      const before = await observe(spec.rowsOf(b.userId));
      await fn(a, foreignId).catch(() => null);
      if (!isDeepStrictEqual(await observe(spec.rowsOf(b.userId)), before)) { problems.push(`${name}: ändert Zeilen von B`); break; }
    }
  }
  return problems;
}

export async function expectIsolation(spec: IsolationSpec): Promise<void> {
  const problems = await checkIsolation(spec);
  if (problems.length > 0) throw new Error(`Nutzertrennung verletzt:\n${problems.join('\n')}`);
}

// Zwei echte Konten auf der laufenden Runtime (A ist Admin, B Nutzer) für Isolationstests mit Datenbank.
export async function twoUsers(): Promise<[UserContext, UserContext]> {
  const a = await signUpServer(validBody('isolation-a@x.de'));
  const ctxA: UserContext = { userId: a.user.id, role: a.user.role };
  if (a.user.role === 'admin') await setRegistrationOpen(ctxA, true);
  const b = await signUpServer(validBody('isolation-b@x.de'));
  return [ctxA, { userId: b.user.id, role: b.user.role }];
}
