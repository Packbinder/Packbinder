import { expect, test } from 'vitest';
import { cardDraftUse, sealedDraftUse } from './draft-notice';

// Nachtrag Katalog-Ansicht: Die angeklickte Auswahl hat Vorrang. Ein Entwurf wird nur angewandt, wenn er dieselbe Auswahl nennt;
// enthält er Eigenes (andere Karte, angefangenes Set oder Nummer, Kaufpreis), wird er angeboten, sonst verworfen.
const target = { game: 'demo-game', set: 'sample', number: '3' };

test('without a clicked card every held draft applies as before', () => {
  expect(cardDraftUse({ set: 'demo-set', number: '7' }, undefined)).toBe('apply');
});

test('a draft for the same card applies; another card is offered', () => {
  expect(cardDraftUse({ game: 'demo-game', set: 'SAMPLE', number: ' 3', quantity: 2 }, target)).toBe('apply');
  expect(cardDraftUse({ game: 'demo-game', set: 'demo-set', number: 'TG29' }, target)).toBe('offer');
});

test('an incomplete draft never replaces the clicked card: offered when it holds something of its own, else dropped', () => {
  expect(cardDraftUse({ game: 'demo-game', set: 'sample', number: '', quantity: 1, condition: 'NM' }, target)).toBe('ignore');
  expect(cardDraftUse({}, target)).toBe('ignore');
  expect(cardDraftUse({ set: 'demo-set', number: '' }, target)).toBe('offer');
  expect(cardDraftUse({ set: '', number: '7' }, target)).toBe('offer');
  expect(cardDraftUse({ set: '', number: '', purchasePrice: '3,50' }, target)).toBe('offer');
});

test('sealed: same product applies, another product or own input is offered, an empty draft is dropped', () => {
  expect(sealedDraftUse({ chosen: { id: 'b' } }, undefined)).toBe('apply');
  expect(sealedDraftUse({ chosen: { id: 'a' } }, 'a')).toBe('apply');
  expect(sealedDraftUse({ chosen: { id: 'b' } }, 'a')).toBe('offer');
  expect(sealedDraftUse({ chosen: null, query: 'Box' }, 'a')).toBe('offer');
  expect(sealedDraftUse({ chosen: null, query: '', ownName: '', url: '', purchasePrice: '' }, 'a')).toBe('ignore');
});
