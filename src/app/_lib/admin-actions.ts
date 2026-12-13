'use server';
import { deleteCatalogImages } from '@/core/images/admin';
import { removeSharedPhoto } from '@/core/images/shared';
import { setImageSourceEnabled, setImagesEnabled } from '@/core/images/settings';
import { setAddonEnabled } from '@/core/addons/host';
import { deleteUserAsAdmin, sendTestMail, setPasswordAsAdmin, setRole } from '@/core/auth/admin';
import { setRegistrationLimit, setRegistrationOpen } from '@/core/auth/policy';
import { completeCandidate, rejectCandidate, setGameEnabled } from '@/core/catalog/admin';
import { decidePhotoReplacement, confirm, rejectCorrectionProposal, rejectOwnProduct, retireItem, revertCatalogCorrection, revokeConfirmation } from '@/core/collection/confirm';
import { fail } from '@/core/collection/rules';
import { changePriceProfile, deleteGamePrices, previewPriceProfile } from '@/core/pricing/admin';
import type { PriceProfile } from '@/core/pricing/visibility';
import { completeSetup, confirmPriceProfile, retrySetupBootstrap } from '@/core/setup/complete';
import { setConfirmationSettings, setLegalTexts, setPriceOutlierThreshold, setSourceEnabled } from '@/core/settings';
import { setCustomThemesAllowed, setDefaultTheme, setThemeEnabled } from '@/core/themes/themes';
import { setIdeaTopics, approveProposal, mergeIdeas, rejectProposal, setIdeaStatus, setIdeaText, setIdeasEnabled, type IdeaStatus } from '@/core/ideas/ideas';
import { adminAction } from './action';

// Verwaltung (Plan M5, C2): jede Action über adminAction (Rolle frisch aus der Sitzung); die Kern-Funktionen prüfen die Rolle
// zusätzlich in der Datenbank (assertAdmin). Gate und Negativtest: admin-actions.test.ts.

const text = (value: unknown, max = 200): string => { if (typeof value !== 'string') fail('BAD_REQUEST'); return value.slice(0, max); };
const flag = (value: unknown): boolean => { if (typeof value !== 'boolean') fail('BAD_REQUEST'); return value; };
const field = (form: FormData, key: string, max = 200) => { const v = form.get(key); return typeof v === 'string' ? v.slice(0, max) : ''; };
const profileOf = (value: unknown): PriceProfile => { if (value !== 'hobby' && value !== 'collector' && value !== 'pro') fail('BAD_REQUEST'); return value; };
type Subject = { kind: 'own_product' | 'candidate'; id: string };
const subjectOf = (subject: Subject): Subject => ({ kind: subject?.kind === 'candidate' ? 'candidate' : 'own_product', id: text(subject?.id) });
function count(raw: string): number {
  const value = Number(raw.trim());
  if (!raw.trim() || !Number.isSafeInteger(value) || value < 0 || value > 100000) fail('INVALID_NUMBER');
  return value;
}

export const setGameEnabledAction = adminAction(async (ctx, gameId: string, enabled: boolean) => {
  await setGameEnabled(ctx, text(gameId), flag(enabled)); return {};
});
export const setSourceEnabledAction = adminAction(async (ctx, sourceId: string, enabled: boolean) => {
  await setSourceEnabled(ctx, text(sourceId), flag(enabled)); return {};
});
// Bilder (Spec Bilder B2): Schalter der Instanz und je Quelle, „Bilder löschen“ entfernt nur die Kopien.
export const setImagesEnabledAction = adminAction(async (ctx, enabled: boolean) => { await setImagesEnabled(ctx, flag(enabled)); return {}; });
export const setImageSourceEnabledAction = adminAction(async (ctx, sourceId: string, enabled: boolean) => { await setImageSourceEnabled(ctx, text(sourceId), flag(enabled)); return {}; });
export const deleteCatalogImagesAction = adminAction(async ctx => { await deleteCatalogImages(ctx); return {}; });
export const removeSharedPhotoAction = adminAction(async (ctx, itemId: string) => { await removeSharedPhoto(ctx, text(itemId)); return {}; });
export const setRegistrationAction = adminAction(async (ctx, open: boolean) => {
  await setRegistrationOpen(ctx, flag(open)); return {};
});
export const saveRegistrationLimitAction = adminAction(async (ctx, form: FormData) => {
  const raw = field(form, 'limit').trim();
  await setRegistrationLimit(ctx, raw === '' ? null : count(raw)); return {};
});
export const saveConfirmationRuleAction = adminAction(async (ctx, form: FormData) => {
  await setConfirmationSettings(ctx, { confirmMinAgeDays: count(field(form, 'minAgeDays')), confirmMinEntries: count(field(form, 'minEntries')) });
  return {};
});
/** Impressum und Datenschutz: reiner Text, je Sprache ein Feld; die Länge prüft der Kern. */
export const saveLegalTextsAction = adminAction(async (ctx, form: FormData) => {
  const get = (key: string) => field(form, key, 20001);
  await setLegalTexts(ctx, { imprint: { de: get('imprintDe'), en: get('imprintEn') }, privacy: { de: get('privacyDe'), en: get('privacyEn') } });
  return {};
});
/** Preisdaten eines Spiels löschen (Spec Preise §4.6); ausgeführt im Worker, in der Warteschlange der Preis-Jobs. */
export const deleteGamePricesAction = adminAction(async (ctx, gameId: string) => {
  await deleteGamePrices(ctx, text(gameId)); return {};
});
/** Preisumfang (Spec Preise §2): Rückfrage mit Größe vor dem Wechsel abwärts, dann Wechsel mit oder ohne Löschen im Worker. */
export const previewPriceProfileAction = adminAction(async (ctx, profile: PriceProfile) => previewPriceProfile(ctx, profileOf(profile)));
export const changePriceProfileAction = adminAction(async (ctx, profile: PriceProfile, prune: boolean) => {
  await changePriceProfile(ctx, profileOf(profile), { prune: flag(prune) }); return {};
});
/** Hinweis „Neu: Preisumfang wählen“ bestehender Instanzen: das bisherige Profil behalten (Spec Preise §6). */
export const confirmPriceProfileAction = adminAction(async ctx => { await confirmPriceProfile(ctx); return {}; });
/** Gescheiterte Ersteinrichtung: Kette catalog-sync → price-sync erneut starten (Spec Preise §6). */
export const retrySetupBootstrapAction = adminAction(async ctx => retrySetupBootstrap(ctx));
/**
 * Abschluss der Ersteinrichtung (Plan T3.2, Spec §6): Sprache, Land, Spiele, Preisumfang, Registrierung und
 * Bestätigungsregel in einer Transaktion mit Marker und Bootstrap; leere Wahl mit `cancel` bricht mit Standards ab.
 * `SETUP_DONE` (zweiter oder gleichzeitiger Abschluss) geht als 409-Code an die Seite, die dann zur Übersicht leitet.
 */
export const completeSetupAction = adminAction(async (ctx, form: FormData) => {
  if (form.get('cancel') === '1') return completeSetup(ctx, null);
  const language = field(form, 'language');
  const country = field(form, 'country');
  // Je Spiel ein Wert `games`; welche es gibt, prüft `completeSetup` gegen die registrierten Spiele.
  const values = form.getAll('games');
  if (values.some(g => typeof g !== 'string')) fail('BAD_REQUEST');
  const games = (values as string[]).map(g => g.trim()).filter(Boolean);
  const profile = field(form, 'profile');
  if (language !== 'de' && language !== 'en') fail('INVALID_LANGUAGE');
  if (!country) fail('INVALID_COUNTRY');
  if (profile !== 'hobby' && profile !== 'collector' && profile !== 'pro') fail('BAD_REQUEST');
  const confirmMinAgeDays = count(field(form, 'confirmMinAgeDays'));
  const confirmMinEntries = count(field(form, 'confirmMinEntries'));
  // Währungen des Admin-Kontos (Schritt 1): `EUR`, `USD` oder `EUR,USD`; ohne Feld die Vorbelegung nach Land.
  const currencies = field(form, 'currencies');
  return completeSetup(ctx, { language, country, games, profile, registrationOpen: form.get('registrationOpen') === 'true', confirmMinAgeDays, confirmMinEntries, ...(currencies && { currencies: currencies.split(',') }), images: form.get('images') === 'true' });
});
/** Schwelle der Ausreißerprüfung (Spec Preise §5); Komma oder Punkt, den Bereich prüft der Kern. */
export const savePriceOutlierAction = adminAction(async (ctx, form: FormData) => {
  const raw = field(form, 'threshold', 20).trim().replace(',', '.');
  await setPriceOutlierThreshold(ctx, raw ? Number(raw) : Number.NaN); return {};
});
export const sendTestMailAction = adminAction(async ctx => { await sendTestMail(ctx); return {}; });

export const setRoleAction = adminAction(async (ctx, userId: string, role: 'admin' | 'user') => {
  await setRole(ctx, text(userId), role === 'admin' ? 'admin' : 'user'); return {};
});
/** Neues Passwort für ein Konto: der Weg für „Passwort vergessen“ ohne Mail. */
export const setPasswordAction = adminAction(async (ctx, userId: string, form: FormData) => {
  await setPasswordAsAdmin(ctx, text(userId), field(form, 'password', 1000)); return {};
});
export const deleteAccountAction = adminAction(async (ctx, userId: string) => {
  await deleteUserAsAdmin(ctx, text(userId)); return {};
});

/** Freigeben über dieselbe Logik wie „Prüfen“: der Admin bestätigt allein (Entscheid Oliver 22.10.2026). */
export const approveAction = adminAction(async (ctx, subject: Subject) => confirm(ctx, subjectOf(subject)));
/** Ablehnen: ein Kandidat wird abgelehnt, ein eigenes Produkt bleibt privat beim Eigentümer. */
export const rejectAction = adminAction(async (ctx, subject: Subject) => {
  const s = subjectOf(subject);
  if (s.kind === 'candidate') await rejectCandidate(ctx, s.id); else await rejectOwnProduct(ctx, s.id);
  return {};
});
export const completeCandidateAction = adminAction(async (ctx, candidateId: string, form: FormData) => {
  const setId = field(form, 'setId'); const number = field(form, 'number').trim();
  const variants = form.getAll('variants').filter((v): v is string => typeof v === 'string').map(v => v.slice(0, 50));
  await completeCandidate(ctx, text(candidateId), { ...(setId ? { setId } : {}), ...(number ? { number } : {}), ...(variants.length ? { variants } : {}) });
  return {};
});
export const revokeAction = adminAction(async (ctx, subject: Subject) => { await revokeConfirmation(ctx, subjectOf(subject)); return {}; });
export const retireAction = adminAction(async (ctx, itemId: string) => { await retireItem(ctx, text(itemId)); return {}; });
/** Katalog korrigieren (Spec Katalog korrigieren §3): offenen Vorschlag verwerfen, bestätigte Korrektur zurücknehmen. */
export const rejectCorrectionAction = adminAction(async (ctx, id: string) => { await rejectCorrectionProposal(ctx, text(id)); return {}; });
export const revertCorrectionAction = adminAction(async (ctx, itemId: string, field: string) => { await revertCatalogCorrection(ctx, text(itemId), text(field, 80)); return {}; });

/** Addons je Instanz ein- und ausschalten (Spec §4.2, §8.6). */
export const setAddonEnabledAction = adminAction(async (ctx, addonId: string, enabled: boolean) => {
  await setAddonEnabled(ctx, text(addonId), flag(enabled)); return {};
});

// Themes (Plan M5d, Spec §4.3): mitgelieferte ein- und ausschalten, Standard festlegen, eigene Themes erlauben oder sperren.
export const setThemeEnabledAction = adminAction(async (ctx, themeId: string, enabled: boolean) => {
  await setThemeEnabled(ctx, text(themeId), flag(enabled)); return {};
});
export const setDefaultThemeAction = adminAction(async (ctx, themeId: string) => {
  await setDefaultTheme(ctx, text(themeId)); return {};
});
export const setCustomThemesAction = adminAction(async (ctx, allowed: boolean) => {
  await setCustomThemesAllowed(ctx, flag(allowed)); return {};
});

// Ideen (Spec Umzug §4, Plan I1): Schalter, Vorschläge freigeben oder ablehnen, Status, Texte je Sprache und Zusammenlegen.
const ideaText = (form: FormData) => ({ title: field(form, 'title', 1000), body: field(form, 'body', 5000) });
export const setIdeasEnabledAction = adminAction(async (ctx, enabled: boolean) => {
  await setIdeasEnabled(ctx, flag(enabled)); return {};
});
/** Freigeben; `title`/`body` im Formular ergänzen die andere Sprache (leerer Titel: keine Ergänzung). */
export const approveProposalAction = adminAction(async (ctx, proposalId: string, form: FormData | null) => {
  const other = form ? ideaText(form) : null;
  return approveProposal(ctx, text(proposalId), other?.title.trim() ? other : null);
});
export const rejectProposalAction = adminAction(async (ctx, proposalId: string) => {
  await rejectProposal(ctx, text(proposalId)); return {};
});
export const setIdeaStatusAction = adminAction(async (ctx, ideaId: string, status: IdeaStatus) => {
  await setIdeaStatus(ctx, text(ideaId), text(status) as IdeaStatus); return {};
});
/** Titel und Text einer Sprache (`de`/`en`); leerer Titel entfernt die Sprache, außer es ist die letzte. */
export const setIdeaTextAction = adminAction(async (ctx, ideaId: string, locale: 'de' | 'en', form: FormData) => {
  await setIdeaText(ctx, text(ideaId), locale === 'en' ? 'en' : 'de', ideaText(form)); return {};
});
/** Legt `sourceId` in `targetId` zusammen (Stimmen ohne Doppelte). */
export const mergeIdeasAction = adminAction(async (ctx, sourceId: string, targetId: string) => {
  await mergeIdeas(ctx, text(sourceId), text(targetId)); return {};
});

export const decidePhotoReplacementAction = adminAction(async (ctx, id: string, accept: boolean) => { await decidePhotoReplacement(ctx, text(id), accept); return {}; });

export const setIdeaTopicsAction = adminAction(async (ctx, id: string, topics: unknown) => {
  await setIdeaTopics(ctx, text(id), topics); return {};
});
