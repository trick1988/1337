// ZIP-Datei im Browser schreiben (ohne Bibliothek): Dateien unkomprimiert («stored»), CRC-32, Namen in UTF-8.
// Belege sind PDFs und JPGs, die schon komprimiert sind; die CSV-Listen sind klein. Bis 4 GB und 65'535 Dateien.

let table: Uint32Array | null = null;
export function crc32(data: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry { name: string; data: Uint8Array | string; date?: Date }

/** Zeit im DOS-Format, wie ZIP sie speichert (lokale Zeit, 2-Sekunden-Schritte) */
function dos(d: Date) {
  const y = Math.max(1980, d.getFullYear());
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2), date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

export function zip(entries: ZipEntry[]): Blob {
  const enc = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  const seen = new Set<string>();
  for (const e of entries) {
    // Doppelte Namen: «-2», «-3» anhängen, sonst überschreibt beim Entpacken eine Datei die andere
    let name = e.name.replace(/^\/+/, '');
    if (seen.has(name)) { const m = /^(.*?)(\.[^./]+)?$/.exec(name)!; let k = 2; while (seen.has(`${m[1]}-${k}${m[2] ?? ''}`)) k++; name = `${m[1]}-${k}${m[2] ?? ''}`; }
    seen.add(name);
    const nameBytes = enc.encode(name);
    // Kopie mit eigenem ArrayBuffer: so nimmt Blob die Daten sicher an (auch Ausschnitte grösserer Puffer)
    const data: Uint8Array<ArrayBuffer> = typeof e.data === 'string' ? enc.encode(e.data) : new Uint8Array(e.data);
    const crc = crc32(data), { time, date } = dos(e.date ?? new Date());
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true); local.setUint16(8, 0, true);
    local.setUint16(10, time, true); local.setUint16(12, date, true); local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, nameBytes.length, true); local.setUint16(28, 0, true);
    parts.push(local.buffer, nameBytes, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, nameBytes.length, true); c.setUint16(30, 0, true); c.setUint16(32, 0, true); c.setUint16(34, 0, true); c.setUint16(36, 0, true);
    c.setUint32(38, 0, true); c.setUint32(42, offset, true);
    const rec = new Uint8Array(46 + nameBytes.length); rec.set(new Uint8Array(c.buffer), 0); rec.set(nameBytes, 46);
    central.push(rec);
    offset += 30 + nameBytes.length + data.length;
  }
  const size = central.reduce((s, r) => s + r.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, central.length, true); end.setUint16(10, central.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
