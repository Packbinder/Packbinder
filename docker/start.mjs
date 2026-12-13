// Prüft die Umgebung mit loadConfig, bevor server.js PORT liest und umschreibt.
// config.mjs bündelt src/core/config.ts beim Image-Build (Dockerfile).
import { loadConfig } from './config.mjs';

try {
  loadConfig(process.env);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Packbinder konnte nicht starten');
  process.exit(1);
}
await import('../server.js');
