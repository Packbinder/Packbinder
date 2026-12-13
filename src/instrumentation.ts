export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    try {
      const { startRuntime, stopRuntime } = await import('./core/runtime');
      // E2E-Testdaten (Plan M5, A4) und Mail ohne Versand nur mit E2E_SEED=1; im normalen Betrieb wird nichts davon geladen.
      const e2e = process.env.E2E_SEED === '1' ? await import('./core/e2e-seed') : null;
      const runtime = await startRuntime(process.env, e2e ? { fetch: e2e.e2eMailFetch } : {});
      if (e2e) await e2e.seedForE2E(runtime, process.env.E2E_SEED_GAMES ?? '');
      // Weitere E2E-Konten, sobald der Erststart das erste anlegt; den Export spielt das Setup über POST /api/restore ein.
      if (e2e) e2e.watchE2EAccounts(runtime);
      const key = Symbol.for('packbinder.signal-handlers');
      const state = globalThis as typeof globalThis & { [key]?: boolean };
      if (!state[key]) {
        state[key] = true;
        for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => {
          void stopRuntime().then(() => process.exit(0), () => process.exit(1));
        });
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : 'Packbinder konnte nicht starten');
      process.exit(1);
    }
  }
}
