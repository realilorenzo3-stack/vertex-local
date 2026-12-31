// Estrae il testo dagli allegati e, se sono lunghi, sceglie solo i brani utili alla domanda.
import zlib from "node:zlib";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { sistema } from "./sistema/index.ts";
import { impagina } from "./sistema/ocr.ts";
import { leggi } from "./testo.ts";
import { linguaChat, pm, tr } from "./lingua.ts";

const MAX_XML = 200 << 20;
/** Lettore ZIP minimo (docx, xlsx, pptx sono ZIP). */
export function unzip(buf: Buffer): Map<string, () => Buffer> {
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error(pm("archivio non valido"));
  const out = new Map<string, () => Buffer>(); let p = buf.readUInt32LE(e + 16);
  for (let i = buf.readUInt16LE(e + 10); i > 0; i--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(pm("archivio non valido"));
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nl);
    out.set(name, () => { const s = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), d = buf.subarray(s, s + csize); return method === 0 ? d : zlib.inflateRawSync(d, { maxOutputLength: MAX_XML }); });
    p += 46 + nl + xl + cl;
  }
  return out;
}
const ent = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1); return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ""; }
  return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " } as any)[e.toLowerCase()] ?? m;
});
const xmlText = (x: string) => ent(x.replace(/<[^>]+>/g, ""));

function docx(z: Map<string, () => Buffer>) {
  // Fuori ciò che nel documento non si legge: il testo cancellato con le revisioni, i codici dei campi, le copie per i vecchi programmi.
  const x = z.get("word/document.xml")!().toString("utf8").replace(/<w:(delText|instrText)\b[^>]*(?:\/>|>.*?<\/w:\1>)/gs, "").replace(/<mc:Fallback\b.*?<\/mc:Fallback>/gs, "");
  return x.replace(/<w:tr[ >].*?<\/w:tr>/gs, r => "| " + [...r.matchAll(/<w:tc[ >].*?<\/w:tc>/gs)].map(c => xmlText(c[0].replace(/<\/w:p>/g, " ")).trim()).join(" | ") + " |\n")
    .replace(/<w:p[ >].*?<\/w:p>/gs, p => { const h = /<w:pStyle w:val="(?:Heading|Titolo)(\d)"/.exec(p); return (h ? "#".repeat(+h[1]) + " " : "") + xmlText(p.replace(/<w:tab\/>/g, "\t").replace(/<w:br[^>]*\/>/g, "\n")) + "\n"; }).replace(/<[^>]+>/g, "").replace(/&(\w+|#\w+);/g, m => ent(m));
}
/** Excel conserva le date come numeri di giorni: che siano date lo dice solo il formato della cella. Per ogni stile: "" se è un numero, altrimenti che cosa mostrare. */
function stiliData(z: Map<string, () => Buffer>): string[] {
  const x = z.get("xl/styles.xml")?.().toString("utf8") || "", propri = new Map([...x.matchAll(/<numFmt\b[^>]*>/g)].map(m => [/numFmtId="(\d+)"/.exec(m[0])?.[1], /formatCode="([^"]*)"/.exec(m[0])?.[1] || ""]));
  return [...(/<cellXfs\b.*?<\/cellXfs>/s.exec(x)?.[0] || "").matchAll(/<xf\b[^>]*>/g)].map(m => {
    const id = /numFmtId="(\d+)"/.exec(m[0])?.[1] || "0", n = +id, f = propri.has(id) ? ent(propri.get(id)!).replace(/"[^"]*"|\\.|_.|\*./g, "").toLowerCase() : n >= 14 && n <= 17 ? "d" : n === 22 ? "d h" : n >= 18 && n <= 21 || n === 45 || n === 47 ? "h" : n === 46 ? "[h]" : "";
    if (/\[h+\]|\[m+\]|\[s+\]/.test(f)) return "durata"; const p = f.replace(/\[[^\]]*\]/g, "").split(";")[0].replace(/general/g, ""); if (/[#0?]/.test(p.replace(/[.,]0+/g, "").replace(/s\.?0+/g, "s"))) return ""; return (/[dy]|m{3}/.test(p) ? "data" : "") + (/[hs]/.test(p) ? "ora" : "");
  });
}
function dataExcel(v: number, come: string, dal1904: boolean): string {
  const s = Math.round(v * 86400), due = (n: number) => String(n).padStart(2, "0"); if (come === "durata") return `${Math.floor(s / 3600)}:${due(Math.floor(s / 60) % 60)}:${due(s % 60)}`;
  // Excel crede che il 1900 fosse bisestile: prima di marzo i conti sono spostati di un giorno.
  const d = new Date((s + (dal1904 ? 1462 : v < 60 && v >= 1 ? 1 : 0) * 86400) * 1000 + Date.UTC(1899, 11, 30)); if (isNaN(+d)) return String(v); const g = d.toISOString(), ora = g.slice(11, s % 60 ? 19 : 16);
  return come === "ora" || v < 1 ? ora : come === "data" || !(s % 86400) && come !== "ora" ? g.slice(0, 10) : `${g.slice(0, 10)} ${ora}`;
}
function xlsx(z: Map<string, () => Buffer>) {
  const shared = z.has("xl/sharedStrings.xml") ? [...z.get("xl/sharedStrings.xml")!().toString("utf8").matchAll(/<si>(.*?)<\/si>/gs)].map(m => xmlText(m[1].replace(/<rPh.*?<\/rPh>/gs, ""))) : [];
  const wb = z.get("xl/workbook.xml")!().toString("utf8"), stili = stiliData(z), dal1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(wb), rel = z.get("xl/_rels/workbook.xml.rels")!().toString("utf8"); let out = "";
  const attr = (t: string, a: string) => new RegExp(`\\b${a}="([^"]*)"`).exec(t)?.[1] ?? "";
  const target = new Map([...rel.matchAll(/<Relationship [^>]+>/g)].map(m => [attr(m[0], "Id"), attr(m[0], "Target").replace(/^\/?(xl\/)?/, "xl/")]));
  for (const s of wb.matchAll(/<sheet [^>]+>/g)) {
    const f = z.get(target.get(attr(s[0], "r:id")) || ""); if (!f) continue;
    out += `## Foglio ${ent(attr(s[0], "name"))}\n`;
    for (const r of f().toString("utf8").matchAll(/<row[ >].*?<\/row>/gs)) {
      const cells: string[] = [];
      for (const c of r[0].matchAll(/<c ([^>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
        const ref = /r="([A-Z]+)/.exec(c[1])?.[1]; if (ref) { let n = 0; for (const ch of ref) n = n * 26 + ch.charCodeAt(0) - 64; while (cells.length < n - 1 && cells.length < 200) cells.push(""); }
        const v = /<v>(.*?)<\/v>/s.exec(c[2] || "")?.[1] ?? "", t = /\bt="(\w+)"/.exec(c[1])?.[1], data = !t || t === "n" ? stili[+(/\bs="(\d+)"/.exec(c[1])?.[1] || -1)] : "";
        cells.push(t === "s" ? shared[+v] ?? "" : t === "inlineStr" ? xmlText(c[2] || "") : data && v && +v >= 0 ? dataExcel(+v, data, dal1904) : ent(v));
      }
      if (cells.some(Boolean)) out += cells.join("\t") + "\n";
    }
  }
  return out;
}
const pptx = (z: Map<string, () => Buffer>) => [...z.keys()].filter(k => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  .map((k, i) => `## Diapositiva ${i + 1}\n` + z.get(k)!().toString("utf8").replace(/<\/a:p>/g, "\n").replace(/<[^>]+>/g, "")).map(ent).join("\n");

/** Il PDF contiene solo immagini e il riconoscimento del testo non ha trovato niente, o qui non funziona: restano le pagine da guardare. */
export class SoloImmagini extends Error { pagine: number; constructor(pagine: number, perche: string) { super(pm("questo PDF contiene solo immagini e non riesco a riconoscere il testo") + (perche ? ` (${perche})` : "")); this.pagine = pagine; } }
/** Le pagine lette dal sistema operativo a partire da un file provvisorio, che poi si toglie. Con "immagini" non le legge: le disegna, e restituisce i file PNG. */
async function conPagine<T>(buf: Buffer, f: (file: string, dir: string) => Promise<T>): Promise<T> {
  // Il percorso vero: sui PC con un nome utente lungo la cartella provvisoria è scritta abbreviata (NOMEUT~1), e Windows così non apre il file.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vertex-"))); try { const p = path.join(dir, "documento.pdf"); fs.writeFileSync(p, buf); return await f(p, dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
export const disegnaPagine = (buf: Buffer, pagine: number[]): Promise<Buffer[]> => conPagine(buf, async (file, cartella) => (await sistema.pagine({ file, pagine, cartella })).map(x => fs.readFileSync(path.join(cartella, `pagina-${x.pagina}.png`))));
const piene = (t: string) => t.replace(/\s/g, "").length;
/** Le immagini coprono buona parte della pagina? Serve per le scansioni con sopra un po' di testo vero, come il timbro di un protocollo. */
async function quasiTuttaImmagine(lib: any, pg: any): Promise<boolean> {
  const { OPS } = lib, { fnArray: f, argsArray: a } = await pg.getOperatorList(), per = (m: number[], n: number[]) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3]], pila: number[][] = []; let m = [1, 0, 0, 1], area = 0;
  for (let i = 0; i < f.length; i++) {
    if (f[i] === OPS.save) pila.push(m); else if (f[i] === OPS.restore) m = pila.pop() || m; else if (f[i] === OPS.transform) m = per(m, a[i]); else if (f[i] === OPS.paintFormXObjectBegin) { pila.push(m); if (a[i]?.[0]) m = per(m, a[i][0]); } else if (f[i] === OPS.paintFormXObjectEnd) m = pila.pop() || m;
    else if ([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].includes(f[i])) area += Math.abs(m[0] * m[3] - m[1] * m[2]);
  }
  const [x, y, x2, y2] = pg.view; return area > (x2 - x) * (y2 - y) * .4;
}
/** Le scansioni già lette: il modello può aprire lo stesso file più volte, e riconoscerlo ogni volta sarebbe tempo perso. */
const lette = new Map<string, { testi: Map<number, string>; perche: string }>();
/** Riceve ciò che c'è da dire a chi aspetta: una scansione lunga, o la prima su un Mac, può richiedere molti secondi. */
export type Racconta = (x: string) => void;
const TACE = 2500; // sotto questo tempo non serve spiegare niente
async function riconosci(buf: Buffer, pagine: number[], dico?: Racconta): Promise<{ testi: Map<number, string>; perche: string }> {
  const k = crypto.createHash("sha256").update(buf).digest("hex"), gia = lette.get(k); if (gia) return gia; let r = { testi: new Map<number, string>(), perche: "" };
  let fatte = 0, tardi = false; const parla = () => { if (tardi && dico) dico(fatte && pagine.length > 1 ? tr`Riconosco il testo della scansione: pagina ${fatte} di ${pagine.length}` : !fatte && sistema.attesaScansione() || tr("Riconosco il testo della scansione")); }, t = setTimeout(() => { tardi = true; parla(); }, TACE);
  try { r.testi = new Map((await conPagine(buf, file => sistema.pagine({ file, pagine, avanza: n => { fatte = n; parla(); } }))).map(f => [f.pagina, impagina(f)])); } catch (e) { r.perche = (e as Error).message; return r; } finally { clearTimeout(t); }
  if (lette.size >= 8) lette.delete(lette.keys().next().value!); lette.set(k, r); return r;
}
async function pdf(buf: Buffer, dico?: Racconta) {
  // Nel pacchetto manca la parte che disegna le pagine: per il testo non serve, e l'avviso di pdfjs rovinerebbe lo schermo del terminale.
  const { warn, log } = console; console.warn = console.log = () => {}; let lib: any; try { lib = await import("pdfjs-dist/legacy/build/pdf.mjs"); } finally { console.warn = warn; console.log = log; }
  const task = lib.getDocument({ data: new Uint8Array(buf), verbosity: 0, isEvalSupported: false, useSystemFonts: true });
  const doc = await task.promise.catch((e: any) => { throw e?.name === "PasswordException" ? new Error(pm("questo PDF è protetto da una password: aprilo, salvane una copia senza password e allega quella")) : e?.name === "InvalidPDFException" ? new Error(pm("questo PDF è rovinato o incompleto: aprilo con un altro programma e salvane una copia")) : e; }), testi: string[] = [], guarda: number[] = [], vuote: number[] = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i), c = await pg.getTextContent(); let t = "", y: number | undefined;
      for (const it of c.items) { if (!("str" in it)) continue; if (y !== undefined && Math.abs(it.transform[5] - y) > 3 && !t.endsWith("\n")) t += "\n"; t += it.str; if (it.hasEOL) t += "\n"; y = it.transform[5]; }
      // Poche lettere: può essere una scansione, con al massimo la firma del programma che l'ha fatta ("Scansionato con…") o il timbro di un protocollo.
      testi.push(t.trim()); const n = piene(t); if (n < 100 || n < 600 && await quasiTuttaImmagine(lib, pg)) guarda.push(i); pg.cleanup();
    }
    let scansioni = 0, perche = ""; if (guarda.length) {
      const r = await riconosci(buf, guarda, dico); perche = r.perche;
      for (const i of guarda) { const t = r.testi.get(i) || "", prima = piene(testi[i - 1]); if (piene(t) > Math.max(prima * 1.2, 2)) { testi[i - 1] = t; scansioni++; } else if (prima < 40 && await doc.getPage(i).then((p: any) => quasiTuttaImmagine(lib, p))) vuote.push(i); }
      if (testi.reduce((s, t) => s + piene(t), 0) < 20 || !scansioni && vuote.length === testi.length) throw new SoloImmagini(doc.numPages, perche);
    }
    return { text: testi.map((t, i) => `[pagina ${i + 1}]\n${t}\n\n`).join(""), pages: doc.numPages as number, scansioni, vuote };
  } finally { await task.destroy(); }
}

/** Tipo di un documento letto riconoscendo le immagini: al modello si dice, perché qualche carattere può essere sbagliato. */
export const SCANSIONE = "scansione", DA_SCANSIONE = () => pm("testo riconosciuto da una scansione: qualche lettera o cifra può essere sbagliata");
export const IMAGE = /\.(png|jpe?g|webp|gif|bmp)$/i;
/** Che cosa dire all'utente delle pagine in cui non si è trovato testo. */
export const avvisoVuote = (nome: string, vuote: number[]): string => !vuote.length ? "" : vuote.length === 1 ? tr`${nome}: la pagina ${vuote[0]} è un'immagine e non ci ho trovato testo. Se c'è qualcosa scritto a mano o un disegno, allegala come foto.` : tr`${nome}: ${vuote.length} pagine sono immagini e non ci ho trovato testo (${vuote.slice(0, 12).join(", ")}${vuote.length > 12 ? "…" : ""}). Se ci sono scritte a mano o disegni, allegale come foto.`;
/** scansioni: pagine lette riconoscendo il testo da un'immagine. vuote: pagine che sono immagini e in cui non se n'è trovato. */
export async function extract(name: string, buf: Buffer, dico?: Racconta): Promise<{ text: string; pages: number; kind: string; scansioni: number; vuote: number[] }> {
  const ext = path.extname(name).toLowerCase(); let text = "", pages = 0, scansioni = 0, vuote: number[] = [];
  if (ext === ".pdf") ({ text, pages, scansioni, vuote } = await pdf(buf, dico));
  else if (ext === ".docx") text = docx(unzip(buf)); else if (ext === ".xlsx" || ext === ".xlsm") text = xlsx(unzip(buf)); else if (ext === ".pptx") text = pptx(unzip(buf));
  else {
    const l = leggi(buf); if (!l) throw new Error(pm("formato non supportato")); text = l.testo.replace(/^\ufeff/, "");
    if (ext === ".html" || ext === ".htm") text = htmlText(text);
  }
  text = text.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new Error(pm("il file non contiene testo"));
  return { text, pages, kind: scansioni ? SCANSIONE : ext.slice(1) || "txt", scansioni, vuote };
}
export const htmlText = (h: string) => ent(h.replace(/<(script|style|noscript|svg|head|nav|footer)\b.*?<\/\1>/gis, " ").replace(/<h([1-6])[^>]*>/gi, (_, n) => "\n" + "#".repeat(+n) + " ").replace(/<li[^>]*>/gi, "\n- ").replace(/<\/(p|div|h\d|tr|section|article|ul|ol)>|<br[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

// ---- recupero dei brani (BM25, tutto in memoria, nessun modello aggiuntivo) ----
/** Nell'archivio il segno di pagina è sempre "[pagina 3]". Chi legge in inglese lo trova in inglese. */
export const numeriPagina = (t: string): string => linguaChat() === "en" ? t.replace(/^\[pagina (\d+)\]$/gm, "[page $1]").replace(/^## Foglio (?=\S)/gm, "## Sheet ").replace(/^## Diapositiva (?=\d+$)/gm, "## Slide ") : t;
export interface Chunk { i: number; text: string }
export function chunk(text: string, size = 900): Chunk[] {
  const out: Chunk[] = []; let cur = "", page = "";
  const push = () => { if (cur.trim()) out.push({ i: out.length, text: (page && !cur.startsWith("[pagina") ? page + "\n" : "") + cur.trim() }); cur = ""; };
  for (const line of text.split("\n").flatMap(l => l.length > size ? l.match(new RegExp(`.{1,${size}}(?:\\s|$)|.{1,${size}}`, "gs"))! : [l])) {
    if (cur.length + line.length > size || (/^#{1,6} /.test(line) && cur.length > size / 3)) push();
    cur += line + "\n"; if (/^\[pagina \d+\]$/.test(line)) page = line;
  }
  push(); return out;
}
// Parole che non dicono di che cosa si parla. Con quelle inglesi il brano giusto è il primo nell'82,9% delle domande invece del 74,2% (654 domande su 60 documenti); in italiano non cambia nulla.
const STOP = new Set("il lo la i gli le un uno una di a da in con su per tra fra e o ma se che chi cui non come dove quando quanto quale quali cosa del della dei delle degli dello al alla ai alle agli nel nella nei nelle dal dalla sul sulla è sono ha hanno questo questa mi ti si ci qual era erano sia stato stata essere avere fare fatto puoi dimmi ricordi ricordami detto dicevo prima ancora anche poi piu molto gia solo vorrei the of to and in is a for on what which how are does that this these those with from it its be been was were have has had do did can could should would will you your my we our they their or as at by not if when where who why tell about there any want know explain show give please".split(" "));
export const terms = (s: string) => (s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) || []).filter(w => !STOP.has(w)).map(w => /\d/.test(w) || w.length < 5 ? w : w.slice(0, Math.max(4, w.length - 2)));
/** Ordina i brani per quanto somigliano alla domanda (BM25). Una parola con accanto un numero ("giorno 20", "pagina 58", "articolo 5") vale anche come coppia: da solo, 20 si trova ovunque. */
export function rank(chunks: Chunk[], query: string): { c: Chunk; s: number }[] {
  const parole = terms(query), cifra = (w = "") => /^\d+$/.test(w), coppie = new Set(parole.flatMap((w, i) => i && cifra(w) !== cifra(parole[i - 1]) ? [parole[i - 1] + " " + w] : [])), q = [...new Set(parole), ...coppie];
  const tf = chunks.map(c => { const m = new Map<string, number>(), t = terms(c.text), piu = (w: string) => m.set(w, (m.get(w) || 0) + 1); t.forEach((w, i) => { piu(w); if (coppie.size && i && coppie.has(t[i - 1] + " " + w)) piu(t[i - 1] + " " + w); }); return { m, n: t.length }; });
  const avg = tf.reduce((s, x) => s + x.n, 0) / (tf.length || 1) || 1, df = new Map(q.map(w => [w, tf.filter(x => x.m.has(w)).length]));
  return chunks.map((c, i) => ({ c, s: q.reduce((s, w) => { const f = tf[i].m.get(w) || 0, d = df.get(w)!; return f ? s + Math.log(1 + (chunks.length - d + 0.5) / (d + 0.5)) * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * tf[i].n / avg)) : s; }, 0) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
}
const WHOLE = /\b(riassum\w*|riassunto|sintesi|sintetizza\w*|panoramica|di (?:che )?cosa (?:parla|tratta)|summar\w*|overview)\b/i;
/** Sceglie i brani entro il numero di caratteri dato. Per i riassunti prende campioni distribuiti su tutto il testo.
 *  riempi: un documento appena allegato e troppo lungo. Ai brani trovati si aggiungono l'inizio, la fine e altri a distanza regolare: "come finisce?" non contiene parole da cercare. */
export function pick(text: string, query: string, maxChars: number, skip: Set<number> = new Set(), riempi = false): { ids: number[]; text: string; total: number; sampled: boolean } {
  const all = chunk(text), left = all.filter(c => !skip.has(c.i)); let order = WHOLE.test(query) ? [] : rank(left, query).map(x => x.c); const sampled = !order.length;
  if (sampled) { const n = Math.max(1, Math.min(left.length, Math.floor(maxChars / 950))); order = [...new Set(Array.from({ length: n }, (_, k) => left[Math.floor(k * left.length / n)]))].filter(Boolean); if (riempi && left.length > n) order = [...new Set([left[0], left.at(-1)!, ...order])]; }
  const got: Chunk[] = []; let used = 0;
  for (const c of order) { if (used + c.text.length > maxChars) { if (got.length) break; } got.push(c); used += c.text.length + 8; }
  // Pochi brani trovati: aggiunge quelli vicini, che spesso completano il discorso.
  if (!sampled && got.length < 3) for (const g of [...got]) for (const c of [all[g.i + 1], all[g.i - 1]]) if (c && !skip.has(c.i) && !got.includes(c) && used + c.text.length <= maxChars) { got.push(c); used += c.text.length + 8; }
  if (riempi && !sampled) { const passo = Math.max(1, left.length / Math.max(1, Math.floor((maxChars - used) / 950))); for (const c of [left.at(-1), left[0], ...got.flatMap(g => [all[g.i + 1], all[g.i - 1]]), ...Array.from({ length: Math.ceil(left.length / passo) }, (_, k) => left[Math.floor(k * passo)])]) if (c && !skip.has(c.i) && !got.includes(c) && used + c.text.length <= maxChars) { got.push(c); used += c.text.length + 8; } }
  got.sort((a, b) => a.i - b.i);
  return { ids: got.map(c => c.i), total: all.length, sampled, text: got.map((c, k) => (k && got[k - 1].i !== c.i - 1 ? "[…]\n" : "") + c.text).join("\n") };
}

export const DECL = /^(\s{0,4})(?:export |public |private |protected |internal |static |async |abstract |class |interface |enum |struct |impl |trait |type |def |function |func |fn |sub |module |namespace |CREATE |#{1,4} |(?:const|let|var) \w+ = (?:async )?(?:function|\(|\w+ =>)|\[[\w.-]+\]$|(?:async )?\w+\([^)]*\)[^;=]*\{$)/;
/**
 * Lettura mirata di un file lungo: struttura con numeri di riga, più le parti vicine alla domanda.
 * Un file da 5.000 token ne costa circa 1.500, e il modello può sempre chiedere il resto per riga.
 */
export function focus(lines: string[], query: string, max: number): string {
  const row = (i: number, n = 400) => `${i + 1}: ${lines[i].length > n ? lines[i].slice(0, n) + "…" : lines[i]}`;
  let decl = lines.flatMap((l, i) => DECL.test(l) ? [i] : []); const size = (a: number[], n: number) => a.reduce((s, i) => s + Math.min(n, lines[i].length) + 6, 0), cap = max * 0.35;
  if (size(decl, 100) > cap) decl = decl.filter(i => !/^\s/.test(lines[i])); let cut = 0; while (decl.length && size(decl, 80) > cap) { decl.pop(); cut++; }
  // Blocchi di righe vicine, spezzati dove c'è una riga vuota.
  const blocks: { a: number; b: number }[] = []; let a = 0, n = 0; for (let i = 0; i < lines.length; i++) { n += Math.min(400, lines[i].length); if (n > 900 || (!lines[i].trim() && n > 400) || i === lines.length - 1) { blocks.push({ a, b: i }); a = i + 1; n = 0; } }
  const words = (t: string) => t + " " + t.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/_/g, " "), got: number[] = []; let used = size(decl, 80);
  for (const { c } of rank(blocks.map((b, i) => ({ i, text: words(lines.slice(b.a, b.b + 1).join("\n")) })), words(query))) { const b = blocks[c.i], cost = size(Array.from({ length: b.b - b.a + 1 }, (_, k) => b.a + k), 400); if (used + cost > max) { if (got.length > 1) break; continue; } got.push(c.i); used += cost; }
  if (!got.length) { if (!decl.length) return ""; got.push(0); } got.sort((x, y) => x - y);
  return pm`[file di ${lines.length} righe: struttura e parti più vicine alla domanda. Per leggere altro usa from]\n` + (decl.length ? pm("Struttura:") + `\n${decl.map(i => row(i, 80)).join("\n")}${cut ? "\n" + pm`(altre ${cut} voci)` : ""}\n\n` + pm("Parti:") + "\n" : "") + got.map((g, k) => (k && blocks[got[k - 1]].b + 1 !== blocks[g].a ? "[…]\n" : "") + Array.from({ length: blocks[g].b - blocks[g].a + 1 }, (_, i) => row(blocks[g].a + i)).join("\n")).join("\n");
}
