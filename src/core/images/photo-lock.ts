// Sperren für alles, was Fotodateien schreibt oder löscht (eigene unter `user/`, freigegebene unter `shared/`). Die Instanzsperre
// lässt nur einen Prozess zu, darum genügen Warteschlangen im Prozess: je Konto eine (Upload, Ersetzen, Löschen, Antrag, Export),
// dazu eine fürs Aufräumen, die alle Kontosperren ausschließt. Nie verschachteln: wer eine Sperre hält, wartet nicht auf eine andere.
// Der Zustand liegt an `globalThis`: Next.js bündelt dieses Modul für API-Routen und SSR/Server Actions in getrennte Kopien.
const settled = (work: Promise<unknown>) => work.then(() => undefined, () => undefined);
// `reading`: Lesereferenzen eines laufenden Exports. Solche Dateien löscht niemand, bis das ZIP fertig oder abgebrochen ist.
type State = { sweeping: Promise<void>; accounts: Map<string, Promise<void>>; reading: Map<string, number> };
const stateKey = Symbol.for('packbinder.images.photo-lock');
const processState = globalThis as typeof globalThis & { [stateKey]?: State };
const state = () => processState[stateKey] ??= { sweeping: Promise.resolve(), accounts: new Map(), reading: new Map() };

export function withAccountPhotoLock<T>(userId: string, work: () => Promise<T>): Promise<T> {
  const { accounts, sweeping } = state();
  const result = Promise.all([accounts.get(userId), sweeping]).then(work);
  const tail = settled(result); accounts.set(userId, tail);
  void tail.then(() => { if (accounts.get(userId) === tail) accounts.delete(userId); });
  return result;
}
export function withPhotoSweepLock<T>(work: () => Promise<T>): Promise<T> {
  const s = state();
  const result = Promise.all([s.sweeping, ...s.accounts.values()]).then(work);
  s.sweeping = settled(result); return result;
}

/** Hält Dateien für einen Export fest; die Rückgabe gibt sie wieder frei (einmal). */
export function holdPhotoFiles(rels: readonly string[]): () => void {
  const { reading } = state();
  for (const rel of rels) reading.set(rel, (reading.get(rel) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return; released = true;
    for (const rel of rels) { const n = reading.get(rel)! - 1; if (n) reading.set(rel, n); else reading.delete(rel); }
  };
}
export const photoFileHeld = (rel: string) => state().reading.has(rel);
