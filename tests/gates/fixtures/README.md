# Fixtures der Nutzertrennungs-Gates

Jeder Ordner ist ein kleiner `src/`-Baum, den `tests/gates/user-scope.test.ts` mit denselben Regeln prüft wie `src/`.
Vitest führt hier nichts aus (`vitest.config.ts` schließt den Ordner aus).

- `ok/`: regelkonformes Repo mit Isolationstest — keine Meldung.
- `no-ctx/`: exportierte Repo-Funktion ohne `ctx: UserContext` als ersten Parameter — Regel (a).
- `client-outside/`: `$client` außerhalb der erlaubten Ordner — Regel (b).
- `no-isolation-test/`: Repo-Datei ohne `*.isolation.test.ts` — Regel (c).
- `drizzle-outside/`: Drizzle-Zugriff auf Nutzertabellen außerhalb von `repo/` (benannter und Namensraum-Import) — Regel (a).
- `fake-isolation-test/`: Isolationstest nennt den Helfer nur im Kommentar — Regel (c).
- `partial-isolation-test/`: Isolationstest ruft den Helfer, prüft aber nicht jede exportierte Funktion — Regel (c).
- `leaky/`: nimmt `ctx` entgegen, ignoriert ihn und liefert alle Zeilen — Gate 3 (Isolationshelfer).
- `leaky-fields/`: liefert B-Daten ohne Zeilen-ID (Zählung) und ändert B-Zeilen an Ort und Stelle, `rowsOf` liefert Referenzen — Gate 3.
- `instance-bad/`: Instanz-Schicht aus App- und Addon-Code importiert, auch über den Pfad-Alias `@/` (`src/app/alias.ts`).
