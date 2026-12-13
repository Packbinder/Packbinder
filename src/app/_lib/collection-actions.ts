'use server';
import { arriveEntry, createFolder, deleteEntry, deleteFolder, renameFolder, updateEntry } from '@/core/collection/commands';
import { releaseOwnProduct } from '@/core/collection/products';
import { deletePhoto } from '@/core/collection/photos';
import { requestPhotoRelease } from '@/core/images/shared';
import { userAction } from './action';
import { entryPatch } from './collection-view';

// Schreiben auf der Bestand-Seite (Plan M5, B2): nur über die Kern-Kommandos und den Action-Wrapper.
const text = (form: FormData, key: string) => { const v = form.get(key); return typeof v === 'string' ? v : ''; };

export const createFolderAction = userAction(async (ctx, form: FormData) => ({ id: (await createFolder(ctx, text(form, 'name'))).id }));
export const renameFolderAction = userAction(async (ctx, id: string, form: FormData) => { await renameFolder(ctx, id, text(form, 'name')); return {}; });
export const deleteFolderAction = userAction(async (ctx, id: string) => { await deleteFolder(ctx, id); return {}; });
export const updateEntryAction = userAction(async (ctx, id: string, form: FormData) => { await updateEntry(ctx, id, entryPatch(form)); return {}; });
/** „Eingetroffen“ (Spec Bestellt §2): Stückzahl (bei Menge 1 ohne Feld: 1), wie beim Verkaufen; der Kern prüft Konto, Status und Menge. */
export const arriveEntryAction = userAction(async (ctx, id: string, form: FormData) => {
  const raw = text(form, 'quantity').trim();
  return { id: (await arriveEntry(ctx, typeof id === 'string' ? id : '', !form.has('quantity') ? 1 : /^\d+$/.test(raw) ? Number(raw) : Number.NaN)).id };
});
export const deleteEntryAction = userAction(async (ctx, id: string) => { await deleteEntry(ctx, id); return {}; });
// Eigenes Foto entfernen (Spec Bilder B4); Hochladen läuft über `POST /api/photos/<entryId>`.
export const deletePhotoAction = userAction(async (ctx, entryId: string) => { await deletePhoto(ctx, typeof entryId === 'string' ? entryId : ''); return {}; });
// Foto als Katalogbild freigeben (Spec Bilder B1d (1)): nur mit der Erklärung, die Rechte zu haben; ein anderes Konto bestätigt.
export const requestPhotoReleaseAction = userAction(async (ctx, entryId: string, rights: boolean) => requestPhotoRelease(ctx, typeof entryId === 'string' ? entryId : '', rights === true));
export const releaseOwnProductAction = userAction(async (ctx, id: string) => { await releaseOwnProduct(ctx, id); return {}; });
