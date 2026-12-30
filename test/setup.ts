import fs from "node:fs"; import os from "node:os"; import path from "node:path";
/** I comandi cambiano da un sistema all'altro: le prove li danno per entrambi. */
export const WIN = process.platform === "win32";
export const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "vertex-test-"));
process.env.VERTEX_DATA = path.join(TMP, "dati");
// Le prove leggono i testi in italiano anche su un computer in un'altra lingua.
process.env.VERTEX_LINGUA = "it";
// Una porta diversa da quella di sempre: Vertex può essere aperto mentre girano le prove.
process.env.VERTEX_PORT = String(48000 + process.pid % 1500);
/** ZIP senza compressione, per costruire file Office di prova. */
export function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [], dir: Buffer[] = []; let off = 0;
  for (const [n, t] of Object.entries(files)) { const name = Buffer.from(n), d = Buffer.from(t), h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(name.length, 26); const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42); parts.push(h, name, d); dir.push(c, name); off += 30 + name.length + d.length; }
  const cd = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16); return Buffer.concat([...parts, cd, e]);
}
