import { expect, test } from 'vitest';
import { setPathWithoutBadSuffix } from './set-path';

// Nachbesserung PR #46: Ein Prozentzeichen im Zusatz einer Set-Adresse (`%25`) ließ Next.js nach der Umschreibung durch
// next-intl mit 500 scheitern. Solche Zusätze fallen weg; die Seite leitet danach auf die kanonische Form.
test('set addresses whose suffix decodes to a percent sign or does not decode lose the suffix', () => {
  expect(setPathWithoutBadSuffix('/de/katalog/demo-game/set/01K8ABC-100%25')).toBe('/de/katalog/demo-game/set/01K8ABC-');
  expect(setPathWithoutBadSuffix('/en/catalog/demo-game/set/l_01K8ABC-100%25-%25zz')).toBe('/en/catalog/demo-game/set/l_01K8ABC-');
  expect(setPathWithoutBadSuffix('/de/katalog/demo-game/set/01K8ABC-%E2%82')).toBe('/de/katalog/demo-game/set/01K8ABC-');
});

test('ordinary set addresses and other pages stay untouched', () => {
  for (const path of ['/de/katalog/demo-game/set/01K8ABC-sample-set', '/de/katalog/demo-game/set/01K8ABC-%E2%82%AC', '/de/katalog/demo-game/set/01K8ABC', '/de/bestand/x%25', '/de/katalog/demo-game/produkte'])
    expect(setPathWithoutBadSuffix(path), path).toBeNull();
});
