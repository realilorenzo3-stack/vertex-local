// Rete di sicurezza: se il motore di Vertex si chiude da solo due volte di fila con un modello, per un giorno quel modello usa il motore di riserva.
// Una volta sola può essere un caso: un driver aggiornato, il PC che si addormenta, la memoria finita.
import fs from "node:fs";
import path from "node:path";
import { DIRS } from "../config.ts";

export interface Caduta { motore: string; volte: number; quando: number }
const FILE = path.join(DIRS.data, "cadute.json"), GIORNO = 24 * 3600_000;
export const cadute = (): Record<string, Caduta> => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } };
const salva = (c: Record<string, Caduta>) => { try { fs.writeFileSync(FILE, JSON.stringify(c)); } catch {} };
/** Lo ha chiuso il sistema, perché il PC si spegne o l'utente esce dal suo account? Non è un difetto del motore. */
const spento = (esito?: number | string | null) => typeof esito === "string" ? /^SIG(TERM|HUP|INT)$/.test(esito) : [0xC000013A, 0x40010004, 0xC000026B].includes(Number(esito) >>> 0);
export const codice = (esito?: number | string | null) => esito === undefined || esito === null ? "" : typeof esito === "string" ? esito : esito >>> 0 > 255 ? "0x" + (esito >>> 0).toString(16).toUpperCase() : String(esito);
/** "conta": è il motore di Vertex. Di quello di riserva si scrive solo nel registro, perché dopo non ce n'è un altro. */
export function segnaCaduta(modello: string, motore: string, conta = true, esito?: number | string | null, ora = Date.now()) {
  if (spento(esito)) return; const riga = (n = 0) => { try { fs.appendFileSync(path.join(DIRS.logs, "vertex.log"), `${new Date(ora).toISOString()} ${motore} si è chiuso da solo con ${modello}${codice(esito) && `, codice ${codice(esito)}`}${n ? ` (${n})` : ""}\n`); } catch {} }; if (!conta) return riga();
  const c = cadute(), x = c[modello], stessa = x && x.motore === motore && ora - x.quando < GIORNO; c[modello] = { motore, volte: stessa ? x.volte + 1 : 1, quando: ora }; salva(c); riga(c[modello].volte);
}
/** Quel motore va lasciato da parte per quel modello? Con una versione nuova del motore si riprova. */
export const fermato = (modello: string, motore: string, ora = Date.now()) => { const x = cadute()[modello]; return !!x && x.motore === motore && x.volte >= 2 && ora - x.quando < GIORNO; };
/** Si chiama quando il motore si spegne in ordine, o dopo dieci risposte riuscite. Con "motore" si cancella solo se le cadute erano sue: il motore di riserva che lavora bene non dice nulla su quello di Vertex. */
export function dimenticaCadute(modello: string, motore?: string) { const c = cadute(); if (c[modello] && (!motore || c[modello].motore === motore)) { delete c[modello]; salva(c); } }
