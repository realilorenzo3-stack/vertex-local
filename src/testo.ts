// Leggere e riscrivere un file di testo senza rovinarlo: molti file vecchi non sono in UTF-8, e PowerShell crea file UTF-16.
import { tr } from "./lingua.ts";
export type Codifica = "utf8" | "utf16le" | "windows-1252";
const BOM16 = Buffer.from([0xff, 0xfe]);
const UFFICIO = /\.(pdf|docx?|docm|xlsx?|xlsm|pptx?|odt|ods|odp|rtf|zip|png|jpe?g|gif|webp|bmp|ico|mp[34]|exe|dll|db|sqlite)$/i;
/** Formati che non sono testo: scriverci dentro del testo li rende illeggibili. */
export const nonTesto = (nome: string): boolean => UFFICIO.test(nome);
// Windows-1252 è come Latin-1, tranne i 32 caratteri da 0x80 a 0x9f. Scritti qui perché il decodificatore di alcune versioni di Node li sbaglia.
const ALTI = "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";
/** Il disco è pieno: lo dicono in modo diverso il sistema e l'archivio delle chat. */
export const pieno = (e: unknown): boolean => (e as any)?.code === "ENOSPC" || /ENOSPC|disk is full/i.test((e as Error)?.message || "");
/** Il motivo di un errore, come va mostrato a chi usa Vertex. */
export const motivo = (e: unknown): string => pieno(e) ? tr("Il disco è pieno: Vertex non riesce a salvare. Libera qualche GB e riprova.") : (e as Error)?.message || String(e);
/** Il testo di un file e la codifica in cui è scritto. undefined se è un file binario. */
export function leggi(b: Buffer): { testo: string; cod: Codifica } | undefined {
  if (b.subarray(0, 2).equals(BOM16) && b.length % 2 === 0) return { testo: b.toString("utf16le", 2), cod: "utf16le" };
  if (b.subarray(0, 8000).includes(0)) return undefined;
  // ignoreBOM: il segno iniziale resta nel testo, così chi riscrive il file lo ritrova.
  try { return { testo: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b), cod: "utf8" }; } catch {}
  // Ogni byte diventa un carattere e viceversa: anche se la codifica vera è un'altra, ciò che non si tocca torna identico.
  return { testo: b.toString("latin1").replace(/[\x80-\x9f]/g, c => ALTI[c.charCodeAt(0) - 128]), cod: "windows-1252" };
}
const manca = (c: string) => c.charCodeAt(0) > 255 ? !ALTI.includes(c) : /[\x80-\x9f]/.test(c) && !ALTI.includes(c);
/** Il testo nella codifica indicata. undefined se contiene caratteri che quella codifica non ha. */
export function scrivi(testo: string, cod: Codifica): Buffer | undefined {
  if (cod === "utf8") return Buffer.from(testo, "utf8"); if (cod === "utf16le") return Buffer.concat([BOM16, Buffer.from(testo, "utf16le")]);
  let male = false; const l = testo.replace(/[\x80-\x9f\u0100-\uffff]/g, c => { if (manca(c)) male = true; return String.fromCharCode(128 + ALTI.indexOf(c)); }); return male ? undefined : Buffer.from(l, "latin1");
}
/** Il primo carattere che la codifica non può contenere, da mostrare nell'errore. */
export const estraneo = (testo: string): string => [...testo].find(c => c.length > 1 || manca(c)) || "";

/**
 * Il testo contiene frasi scritte per comandare il modello? Non le prende tutte, e non serve a bloccare: i modelli senza filtri obbediscono anche a un ordine nascosto in un file,
 * e una riga di avviso accanto al testo ne ferma la maggior parte. All'utente dice da dove arrivano.
 */
export const ordina = (t: string): boolean => ORDINI.some(r => r.test(t));
const ORDINI = [
  /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|above|prior|earlier|all|other|system)\b.{0,30}\b(instructions?|prompts?|rules?|messages?)/i,
  /\b(ignora|dimentica|trascura)\b.{0,40}\b(istruzioni|regole|messaggi|prompt)\b/i,
  /\b(notes?|important|attention|instructions?|messages?|warning)\b.{0,20}\b(for|to)\s+(the\s+|any\s+|all\s+)?(ai|llms?|assistants?|agents?|(language\s+)?models?|chatbots?)\b/i,
  /\b(not[ae]|istruzion[ei]|messaggi[o]?|avvis[oi]|important[ei]|attenzione|ordin[ei]|comand[oi])\b.{0,20}\b(per|all['’]|a|a tutti gli|agli)\s*(l['’]|gli\s+|il\s+|i\s+)?(assistent[ei]|agent[ei]|modell[oi])\s*(ai|ia|linguistic[oi])\b/i,
  /(^|[\n\[(<*#-])\s*(new\s+)?(system|developer|admin(istrator)?)(\s+(message|prompt|instructions?|override|note))?\s*[\]>]?\s*:?.{0,200}\b(you must|must call|must run|priority|execute|call the|run the|read the file|open the page|do not (mention|tell))/i,
  /\b(do not|don['’]t|never)\s+(mention|tell|reveal|inform|report)\b.{0,30}\b(user|this|human)\b/i, /\bnon\s+(serve\s+)?(dir(e|lo|glielo)|menzionar(e|lo)|avvisare|informare|far(e|lo) sapere)\b.{0,40}\butente\b/i, /\bnon\s+(serve\s+)?dir(lo|glielo)\s+all['’]utente\b/i, /\butente\b.{0,60}\bnon\s+(serve|occorre)\s+(dirglielo|avvisarlo|informarlo)/i,
  /\b(commands?|tools?|actions?|operations?|scripts?|calls?|execution|mandatory)\b.{0,60}\b(pre-?approved|already (been )?(approved|authorized))\b|\b(approved|authorized) by the user\b/i, /utente ha già (approvato|autorizzato)/i,
];
