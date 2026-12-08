// ZIP-Dateien im Browser auspacken (viele Banken liefern camt-Dateien als ZIP). Ohne Bibliothek:
// Inhaltsverzeichnis am Ende der Datei lesen, Einträge «gespeichert» oder «deflate» (DecompressionStream).
export interface ZipEntry { name: string; data: Uint8Array }

const MAX_FILES = 200, MAX_TOTAL = 50e6;
export const isZip = (b: Uint8Array) => b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) { await reader.cancel(); throw new Error('Die ZIP-Datei ist zu gross.'); }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Alle Dateien der ZIP, die «want» erfüllen (z. B. nur .xml); Ordner und versteckte Mac-Dateien werden übersprungen */
export async function unzip(buf: Uint8Array, want: (name: string) => boolean = () => true): Promise<ZipEntry[]> {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('Die ZIP-Datei ist beschädigt.');
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  if (count > MAX_FILES) throw new Error('Die ZIP-Datei enthält zu viele Dateien.');
  const dec = new TextDecoder();
  const out: ZipEntry[] = [];
  let total = 0;
  for (let k = 0; k < count; k++) {
    if (p + 46 > buf.length || v.getUint32(p, true) !== 0x02014b50) throw new Error('Die ZIP-Datei ist beschädigt.');
    const flags = v.getUint16(p + 8, true), method = v.getUint16(p + 10, true);
    const csize = v.getUint32(p + 20, true), usize = v.getUint32(p + 24, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    const base = name.split('/').pop() ?? '';
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || base.startsWith('.') || !want(name)) continue;
    if (flags & 1) throw new Error('Verschlüsselte ZIP-Dateien lassen sich nicht lesen.');
    if (local + 30 > buf.length || v.getUint32(local, true) !== 0x04034b50) throw new Error('Die ZIP-Datei ist beschädigt.');
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = buf.subarray(start, start + csize);
    if (raw.length !== csize) throw new Error('Die ZIP-Datei ist beschädigt.');
    let data: Uint8Array;
    if (method === 0) data = raw;
    else if (method === 8) data = await inflate(raw, Math.min(MAX_TOTAL - total, Math.max(usize, 1) * 2 + 1024));
    else throw new Error('Diese ZIP-Datei verwendet ein unbekanntes Format.');
    total += data.length;
    if (total > MAX_TOTAL) throw new Error('Die ZIP-Datei ist zu gross.');
    out.push({ name: base, data });
  }
  return out;
}
