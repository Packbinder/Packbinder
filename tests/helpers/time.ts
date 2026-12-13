// Zeitgrenzen in Tests (docs/betrieb/ci.md): jede feste Grenze läuft über einen gemeinsamen Faktor aus der Umgebung.
// Lokal 1; die CI setzt TEST_TIME_FACTOR, weil der geteilte Runner sich die Kerne mit Runnern anderer Repos teilt. Die Aussage
// („bleibt ansprechbar“, „startet sofort“) bleibt dieselbe, nur die Zeit dafür wächst mit der Last.
export const TIME_FACTOR = Math.max(1, Number(process.env.TEST_TIME_FACTOR) || 1);
export const scaled = (ms: number): number => Math.round(ms * TIME_FACTOR);
