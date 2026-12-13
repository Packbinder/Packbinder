/**
 * Prüft ein eigenes Foto (Spec Bilder B4): RIFF/WEBP mit stimmiger Chunk-Struktur und Bilddaten, ohne EXIF- oder XMP-Chunk und
 * ohne entsprechende VP8X-Flags. Liefert den Fehlercode oder `null`.
 */
export function webpProblem(bytes: Uint8Array): 'INVALID_PHOTO' | 'PHOTO_METADATA' | null {
  const ascii = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  const u32 = (at: number) => (bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16 | bytes[at + 3] << 24) >>> 0;
  if (bytes.length < 20 || ascii(0) !== 'RIFF' || ascii(8) !== 'WEBP' || u32(4) + 8 !== bytes.length) return 'INVALID_PHOTO';
  let at = 12; let image = false;
  while (at < bytes.length) {
    if (at + 8 > bytes.length) return 'INVALID_PHOTO';
    const fourcc = ascii(at); const size = u32(at + 4); const end = at + 8 + size + (size % 2);
    if (end > bytes.length) return 'INVALID_PHOTO';
    if (fourcc === 'EXIF' || fourcc === 'XMP ') return 'PHOTO_METADATA';
    if (fourcc === 'VP8X' && size >= 1 && (bytes[at + 8] & 0x0c)) return 'PHOTO_METADATA';
    if (fourcc === 'VP8 ' || fourcc === 'VP8L' || fourcc === 'ANMF') image = true;
    at = end;
  }
  return image ? null : 'INVALID_PHOTO';
}
