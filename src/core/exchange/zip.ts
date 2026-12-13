import { open } from 'node:fs/promises';
import { crc32, inflateRawSync } from 'node:zlib';

// Kleines ZIP ohne Abhängigkeit (Spec Bilder B4): Schreiben als Strom mit gespeicherten Einträgen, Lesen gespeicherter und
// komprimierter Einträge mit festen Grenzen. Kein ZIP64, keine Verschlüsselung, keine Ordner.
export type ZipLimits = { files: number; fileBytes: number; totalBytes: number; nameBytes: number };
export class ZipError extends Error { constructor(public readonly code: string) { super(code); } }
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; };
const SAFE_NAME = /^[A-Za-z0-9._-]{1,200}$/;

/** Schreibt ein ZIP als Folge von Teilen; jede Datei wird erst beim Erzeugen gelesen, nie alle zugleich. */
export async function* zipStream(files: AsyncIterable<{ name: string; data: Uint8Array }>): AsyncGenerator<Uint8Array> {
  const central: Buffer[] = []; let offset = 0; let count = 0;
  for await (const file of files) {
    if (!SAFE_NAME.test(file.name)) throw new ZipError('ZIP_NAME');
    const name = Buffer.from(file.name, 'utf8'); const crc = crc32(file.data); const size = file.data.byteLength;
    const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(size), u32(size), u16(name.length), u16(0), name]);
    central.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(size), u32(size), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), name]));
    yield local; yield file.data; offset += local.length + size; count++;
    if (offset > 0xffffffff - 1024 || count > 0xffff) throw new ZipError('ZIP_TOO_LARGE');
  }
  const dir = Buffer.concat(central);
  yield dir;
  yield Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(count), u16(count), u32(dir.length), u32(offset), u16(0)]);
}

/**
 * Liest ein ZIP von der Platte: Verzeichnis am Ende, je Eintrag Name, Methode (0 oder 8), Größen und CRC. Höchstens `files`
 * Einträge, je höchstens `fileBytes` und zusammen `totalBytes` entpackt; das Entpacken bricht an der Grenze ab (ZIP-Bombe), egal
 * was der Kopf behauptet. Liefert die Namen und eine Lesefunktion; wirft `ZipError`.
 */
export async function readZip(path: string, limits: ZipLimits) {
  const file = await open(path, 'r');
  const size = (await file.stat()).size;
  const read = async (position: number, length: number) => {
    if (position < 0 || length < 0 || position + length > size) throw new ZipError('ZIP_INVALID');
    const buffer = Buffer.alloc(length); const { bytesRead } = await file.read(buffer, 0, length, position);
    if (bytesRead !== length) throw new ZipError('ZIP_INVALID'); return buffer;
  };
  try {
    const tailLength = Math.min(size, 22 + 0xffff); const tail = await read(size - tailLength, tailLength);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new ZipError('ZIP_INVALID');
    const total = tail.readUInt16LE(eocd + 10); const dirSize = tail.readUInt32LE(eocd + 12); const dirOffset = tail.readUInt32LE(eocd + 16);
    if (total > limits.files) throw new ZipError('ZIP_TOO_MANY');
    if (dirSize > limits.files * (46 + limits.nameBytes) + 1024) throw new ZipError('ZIP_INVALID');
    const dir = await read(dirOffset, dirSize);
    const entries = new Map<string, { method: number; crc: number; compressed: number; size: number; offset: number }>();
    let at = 0; let declared = 0;
    for (let n = 0; n < total; n++) {
      if (at + 46 > dir.length || dir.readUInt32LE(at) !== 0x02014b50) throw new ZipError('ZIP_INVALID');
      const flags = dir.readUInt16LE(at + 8); const method = dir.readUInt16LE(at + 10); const crc = dir.readUInt32LE(at + 16);
      const compressed = dir.readUInt32LE(at + 20); const fileSize = dir.readUInt32LE(at + 24);
      const nameLength = dir.readUInt16LE(at + 28); const extra = dir.readUInt16LE(at + 30); const comment = dir.readUInt16LE(at + 32);
      const offset = dir.readUInt32LE(at + 42); const name = dir.subarray(at + 46, at + 46 + nameLength).toString('utf8');
      if (flags & 0x1 || (method !== 0 && method !== 8) || nameLength > limits.nameBytes || !SAFE_NAME.test(name) || entries.has(name)) throw new ZipError('ZIP_INVALID');
      if (fileSize > limits.fileBytes || compressed === 0xffffffff || fileSize === 0xffffffff) throw new ZipError('ZIP_TOO_LARGE');
      declared += fileSize; if (declared > limits.totalBytes) throw new ZipError('ZIP_TOO_LARGE');
      entries.set(name, { method, crc, compressed, size: fileSize, offset });
      at += 46 + nameLength + extra + comment;
    }
    // Jeder Eintrag zählt einmal zur Gesamtgrenze, auch wenn er mehrmals gelesen wird (Prüfen, dann Wiederherstellen).
    let inflated = 0; const counted = new Set<string>();
    return {
      names: [...entries.keys()],
      async read(name: string): Promise<Buffer> {
        const entry = entries.get(name); if (!entry) throw new ZipError('ZIP_INVALID');
        const local = await read(entry.offset, 30);
        if (local.readUInt32LE(0) !== 0x04034b50) throw new ZipError('ZIP_INVALID');
        const start = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
        if (entry.compressed > limits.fileBytes * 2 + 1024) throw new ZipError('ZIP_TOO_LARGE');
        const raw = await read(start, entry.compressed);
        let data: Buffer;
        try { data = entry.method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: limits.fileBytes + 1 }); }
        catch { throw new ZipError('ZIP_TOO_LARGE'); }
        if (data.length !== entry.size || data.length > limits.fileBytes) throw new ZipError('ZIP_TOO_LARGE');
        if (!counted.has(name)) { counted.add(name); inflated += data.length; }
        if (inflated > limits.totalBytes) throw new ZipError('ZIP_TOO_LARGE');
        if (crc32(data) !== entry.crc) throw new ZipError('ZIP_INVALID');
        return data;
      },
      close: () => file.close(),
    };
  } catch (error) { await file.close(); throw error; }
}
