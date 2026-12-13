// Synthetische WebP-Dateien und ZIP-Archive für die Foto-Tests (Spec Bilder B4).
import { crc32, deflateRawSync } from 'node:zlib';
import { TINY_WEBP } from './image-server';

/** Baut ein RIFF/WEBP aus Chunks; ohne Angabe nur das Bild aus `TINY_WEBP`. */
export function webp(chunks: [string, Uint8Array][] = [['VP8L', TINY_WEBP.subarray(20, 33)]]): Buffer {
  const body = Buffer.concat(chunks.map(([fourcc, data]) => {
    const head = Buffer.alloc(8); head.write(fourcc, 0, 'ascii'); head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  }));
  const head = Buffer.alloc(12); head.write('RIFF', 0, 'ascii'); head.writeUInt32LE(4 + body.length, 4); head.write('WEBP', 8, 'ascii');
  return Buffer.concat([head, body]);
}
export const IMAGE_CHUNK: [string, Uint8Array] = ['VP8L', TINY_WEBP.subarray(20, 33)];
export const WITH_EXIF = webp([IMAGE_CHUNK, ['EXIF', Buffer.from('Exif\0\0GPS')]]);
export const WITH_XMP_FLAG = webp([['VP8X', Buffer.from([0x04, 0, 0, 0, 0, 0, 0, 0, 0, 0])], IMAGE_CHUNK]);

/** ZIP mit beliebigen Einträgen; `declared` überschreibt die angegebene Größe (für ZIP-Bomben), `deflate` komprimiert. */
export function zip(files: { name: string; data: Uint8Array; deflate?: boolean; declared?: number }[]): Buffer {
  const parts: Buffer[] = []; const central: Buffer[] = []; let offset = 0;
  const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
  for (const f of files) {
    const name = Buffer.from(f.name); const data = f.deflate ? deflateRawSync(f.data) : Buffer.from(f.data); const method = f.deflate ? 8 : 0;
    const size = f.declared ?? f.data.length; const crc = crc32(f.data);
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0), u16(method), u16(0), u16(0), u32(crc), u32(data.length), u32(size), u16(name.length), u16(0), name]);
    central.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0), u16(method), u16(0), u16(0), u32(crc), u32(data.length), u32(size), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name]));
    parts.push(local, data); offset += local.length + data.length;
  }
  const dir = Buffer.concat(central);
  return Buffer.concat([...parts, dir, u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(dir.length), u32(offset), u16(0)]);
}
