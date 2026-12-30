// Il canale interno fra le interfacce e il motore: named pipe su Windows, socket su Mac. Nessuna porta di rete.
// Chi parte per primo tiene il modello in memoria e apre il canale. Chi arriva dopo ci si collega.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DIRS } from "./config.ts";
import { impostaLingua, tr } from "./lingua.ts";

/** Un nome per ogni cartella dei dati. Su Mac il percorso di un socket non può superare 104 byte: se è lungo va nella cartella temporanea dell'utente. */
const breve = (s: string) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 12), sock = path.join(DIRS.data, "vertex.sock");
export const PIPE = process.platform === "win32" ? "\\\\.\\pipe\\vertex-" + breve(DIRS.data.toLowerCase()) : Buffer.byteLength(sock) < 104 ? sock : path.join(os.tmpdir(), `vertex-${breve(DIRS.data)}.sock`);
const ASSENTE = new Set(["ENOENT", "ECONNREFUSED"]);

const chiama = (method: string, p: string, body?: any, signal?: AbortSignal) => new Promise<http.IncomingMessage>((ok, no) => {
  const file = Buffer.isBuffer(body), dati = body === undefined ? undefined : file ? body : Buffer.from(JSON.stringify(body));
  const r = http.request({ socketPath: PIPE, method, path: "/api/" + p, agent: false, signal, headers: dati ? { "content-type": file ? "application/octet-stream" : "application/json", "content-length": dati.length } : {} }, ok); r.on("error", no); r.end(dati);
});
const testo = async (r: http.IncomingMessage) => { let b = ""; r.setEncoding("utf8"); for await (const d of r) b += d; return b; };
const esito = async (r: http.IncomingMessage) => { const b = await testo(r); let j: any; try { j = JSON.parse(b); } catch { j = {}; } if (r.statusCode! >= 400) throw new Error(j.error || tr`Errore ${r.statusCode}`); return j; };
/** Chi tiene il motore può avere cambiato lingua dopo che questa finestra si è aperta: la si segue ogni volta che si legge lo stato. VERTEX_LINGUA vince sempre. */
const stato = (j: any) => { if (j.lingua && !process.env.VERTEX_LINGUA) impostaLingua(j.lingua); return j; };

/** true se questo processo tiene il motore. */
export let mio = false;
/** Si collega a chi c'è già, oppure diventa il primo. */
export async function collega(): Promise<any> {
  for (let i = 0; ; i++) {
    try { return stato(await esito(await chiama("GET", "state"))); } catch (e) { if (!ASSENTE.has((e as any).code) || i > 3) throw e; }
    try { const { servePipe } = await import("./server.ts"); await servePipe(); mio = true; }
    catch (e) {
      if ((e as any).code !== "EADDRINUSE") throw e;
      // Su Mac il file resta anche se il programma è stato chiuso di colpo: se nessuno risponde si toglie e si riprova.
      if (process.platform !== "win32" && !await chiama("GET", "state").then(() => true, () => false)) fs.rmSync(PIPE, { force: true }); else await new Promise(k => setTimeout(k, 150));
    }
  }
}
/** Se chi teneva il motore è stato chiuso, il primo che se ne accorge prende il suo posto. */
async function sicura<T>(f: () => Promise<T>): Promise<T> { try { return await f(); } catch (e) { if (!ASSENTE.has((e as any).code)) throw e; await collega(); return f(); } }
export const api = (method: string, p: string, body?: any): Promise<any> => sicura(async () => { const j = await esito(await chiama(method, p, body)); return method === "GET" && /^state\b/.test(p) ? stato(j) : j; });
/** Una risposta che arriva a pezzi: un evento per riga. */
export async function segui(method: string, p: string, body: any, su: (e: any) => void): Promise<void> {
  const r = await sicura(() => chiama(method, p, body)); if (r.statusCode! >= 400) return void await esito(r); let b = ""; r.setEncoding("utf8");
  try { for await (const d of r) { b += d; let i; while ((i = b.indexOf("\n")) >= 0) { const l = b.slice(0, i); b = b.slice(i + 1); if (l) su(JSON.parse(l)); } } } catch (e) { throw new Error((e as any).code === "ECONNRESET" ? tr("La finestra che teneva il modello è stata chiusa. Riprova: il modello verrà ricaricato qui.") : (e as Error).message); }
}
