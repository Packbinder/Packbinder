export function isDatabaseBusy(error: unknown): boolean {
  let current = error;
  for (let n = 0; n < 8 && current && typeof current === 'object'; n++) {
    const e = current as { code?: unknown; cause?: unknown };
    if (typeof e.code === 'string' && e.code.startsWith('SQLITE_BUSY')) return true;
    current = e.cause;
  }
  return false;
}
