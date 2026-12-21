// Keine eigene Zeitgrenze: Docker bricht nach `--health-timeout` ab (Image 4 s, arm64-Rauchtest 20 s) und vermerkt das im
// Health-Log. Eine kürzere innere Grenze maß unter Emulation nur sich selbst statt der App (TCG-42).
// Der Grund eines Fehlschlags geht auf stderr und steht damit in `docker inspect … .State.Health`.
try {
  const response = await fetch(`http://127.0.0.1:${process.env.PORT ?? '3000'}/api/health`);
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.status !== 'ok' || body?.db !== 'ok') {
    console.error(`health: HTTP ${response.status}, status=${body?.status}, db=${body?.db}`);
    process.exit(1);
  }
} catch (error) {
  console.error(`health: ${error.name}: ${error.message}${error.cause?.code ? ` (${error.cause.code})` : ''}`);
  process.exit(1);
}
