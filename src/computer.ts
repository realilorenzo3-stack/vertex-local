// Che computer è questo, che cosa ci può girare e un resoconto da allegare a una segnalazione.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { DIRS, HOME, loadSettings } from "./config.ts";
import { sistema } from "./sistema/index.ts";
import { tipicaMac } from "./sistema/macos.ts";
import type { Scheda } from "./sistema/tipi.ts";
import { findLlama, speeds } from "./engine.ts";
import { conRitmo, prevedi } from "./backends/llama.ts";
import { cadute } from "./backends/cadute.ts";
import { catalogState, mancanti, PACCHETTO } from "./downloads.ts";
import { perche } from "./backends/process.ts";
import { giudizio, giudizioDi, type Suggested } from "./consigli.ts";
import { listModels, nomeFile, weigh, type Model, type Weights } from "./models.ts";

/** Pesi e misure dei modelli del catalogo, ricavati dai file veri: senza, per sapere se un modello gira bisognerebbe prima scaricarlo. Con la barra ("qwen4/Q4_K_XL"): le versioni proposte solo sui Mac. */
const PESI: Record<string, { arch: string; moe?: boolean; engram?: boolean; ternario?: boolean; sizeGB: number; ctxTrain?: number; w: Weights }> = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "pesi.json"), "utf8"));
export interface Pc { scheda?: Scheda; mac: boolean; processore: string; core: number; ram: number; disco: number; ostacoli: string[]; avvisi: string[] }

const libero = () => { const f = fs.statfsSync(DIRS.data); return f.bavail * f.bsize / 1e9; };
let visto: { pc: Pc; quando: number } | undefined;
/** Chiedere la scheda costa un decimo di secondo, e l'interfaccia guarda lo stato anche ogni secondo: vale la risposta di prima, se non è più vecchia di tanti secondi. Se la scheda non si è trovata si richiede presto: può essere stato un caso. */
export async function computer(secondi = 600): Promise<Pc> {
  if (visto && Date.now() - visto.quando < (visto.pc.scheda ? secondi : Math.min(secondi, 20)) * 1000) return { ...visto.pc, disco: libero() };
  const scheda = await sistema.scheda(), ram = os.totalmem() / 2 ** 30, mac = sistema.unificata, avvisi: string[] = [];
  if (mac && ram < 12) avvisi.push("Con 8 GB di memoria chiudi gli altri programmi, soprattutto il browser, prima di usare un modello.");
  if (!mac && ram < 14) avvisi.push(`Vertex è stato provato con 16 GB di RAM, qui ce ne sono ${Math.round(ram)}: i modelli leggeranno di più dal disco e saranno più lenti.`);
  const pc = { scheda, mac, processore: os.cpus()[0]?.model.replace(/\((R|TM)\)/g, "").replace(/\s+/g, " ").trim() || "sconosciuto", core: os.availableParallelism(), ram, disco: libero(), ostacoli: sistema.ostacoli(scheda), avvisi }; visto = { pc, quando: Date.now() }; return pc;
}

export type Esito = "si" | "lento" | "no";
export interface Qui { esito: Esito; perche?: string; misura?: string; consigliato?: true }
/** Come andrebbe un modello del catalogo su questo computer. "pieno": c'è, o ci sarà, il motore di Vertex. */
export function adatto(c: Suggested, pc: Pc, pieno: boolean): Qui {
  const p = PESI[c.pesi || c.id], s = pc.scheda; if (!p) return { esito: "si" }; if (!s || pc.ostacoli.length) return { esito: "no", perche: pc.ostacoli[0] || "Manca una scheda video adatta" };
  const calcolato = "Calcolato per questo Mac, non ancora provato", veloce = (l: Suggested["misure"], gb: number) => l?.find(([x]) => gb >= x - .4)?.[1];
  // Sui Mac, con il motore di Vertex, conta la memoria che resta di solito: gli esperti che non ci stanno si leggono dal disco.
  if (pc.mac && pieno) { const misura = veloce(c.mac, pc.ram); return !giudizio(p, p.w, tipicaMac(pc.ram * 1024)).si ? { esito: "no", perche: `Non ci sta in ${Math.round(pc.ram)} GB di memoria` } : { esito: c.lento ? "lento" : "si", ...(misura ? { misura } : { perche: calcolato }) }; }
  // La memoria libera adesso dipende dai programmi aperti: conta quella che la scheda ha a riposo.
  const vram = pc.mac ? s.totale : Math.max(s.libera, s.totale - 1000), gb = pc.mac ? pc.ram : s.totale / 1024, m = { ...p, id: c.id, path: "", bozza: c.bozza ? c.bozza.file : undefined } as any, r = prevedi(m, p.w, vram, pc.ram * 700, pieno, pc.mac, pc.mac && pc.ram < 12 ? 16384 : Infinity);
  if (!r) return { esito: "no", perche: pc.mac ? `Non ci sta: la scheda può usare ${(s.totale / 1024).toFixed(1).replace(".", ",")} GB di memoria` : `Non ci sta in ${Math.round(gb)} GB di memoria della scheda` };
  const misura = pc.mac ? undefined : veloce(c.misure, gb), lento = c.lento || !r.intero || !pc.mac && !!p.moe && pc.ram < 14;
  return { esito: lento ? "lento" : "si", ...(misura ? { misura } : {}), ...(!c.lento && !r.intero ? { perche: "Non sta tutto nella scheda: una parte la calcola il processore" } : pc.mac ? { perche: calcolato } : {}) };
}
/** Che cosa aspettarsi da un modello aggiunto dall'utente, che non abbiamo mai provato. Sui Mac lo dice giudizioDi per tutti. */
export async function giudizioPc(m: Model): Promise<{ si: boolean; testo: string } | undefined> {
  if (!m.aggiunto || sistema.unificata) return; const pc = await computer(), s = pc.scheda; if (!s || pc.ostacoli.length) return; const w = weigh(m), vram = Math.max(s.libera, s.totale - 1000), nostro = !!findLlama()?.own || fs.existsSync(PACCHETTO), r = prevedi(m, w, vram, pc.ram * 700, nostro, false);
  if (!r) return { si: false, testo: "non ci sta nella memoria della scheda" }; if (r.intero) return { si: true, testo: "adatto a questo PC" };
  return m.sizeGB * 1000 > vram + pc.ram * 700 ? { si: false, testo: "più grande della memoria di questo PC: scriverà lentissimo" } : { si: true, testo: "non sta tutto nella scheda: una parte la calcola il processore, quindi è lento" };
}
/** Il catalogo con il giudizio su questo computer. Se ne consiglia uno: il primo adatto per cui c'è posto sul disco. */
export async function catalogoQui(secondi = 600) {
  const pc = await computer(secondi), nostro = !!findLlama()?.own, pieno = nostro || !pc.mac && fs.existsSync(PACCHETTO), l = catalogState(listModels(), pieno).map(c => ({ ...c, qui: adatto(c, pc, pieno) as Qui }));
  if (!l.some(c => c.state === "pronto")) { const posto = (c: typeof l[number]) => pc.disco > c.gb - c.presi + 5, primo = l.find(c => c.qui.esito === "si" && posto(c)) || l.find(c => c.qui.esito === "lento" && !c.lento && posto(c)); if (primo) primo.qui.consigliato = true; }
  return { pc, catalogo: l };
}

const lancia = (exe: string, args: string[], env = process.env) => new Promise<{ codice: number | string; testo: string }>(ok => execFile(exe, args, { windowsHide: true, timeout: 30000, encoding: "utf8", env }, (e: any, o, err) => ok({ codice: e ? e.code ?? e.signal ?? 1 : 0, testo: (o + "\n" + err).trim() })));
/** Il motore e, se c'è, il biglietto lasciato da chi l'ha compilato. */
const biglietto = (exe: string, label: string) => { try { return fs.readFileSync(path.join(path.dirname(exe), "VERSIONE"), "utf8").trim().slice(0, 200); } catch { return label; } };
const CALDO = ["normale", "un po' caldo", "caldo, rallenta", "molto caldo, rallenta molto"];
/** Temperatura in parole. Vuoto dove il sistema non la dice. */
export const caldo = async () => sistema.unificata ? CALDO[Math.min(3, await sistema.calore())] : "";
/** Il motore si avvia e vede la scheda? Dice in un colpo solo se mancano librerie, se il driver è vecchio e se il processore è adatto. */
export async function provaMotore(): Promise<{ motore: string; bene: boolean; dettaglio: string } | undefined> {
  const l = findLlama(); if (!l) return; const s = await sistema.scheda(), r = await lancia(l.exe, ["--list-devices"], { ...process.env, ...s?.env }), schede = r.testo.split("\n").map(x => x.trim()).filter(x => /^(CUDA|MTL|Metal)\w*\s*:/i.test(x));
  const via = mancanti(), motivo = [perche(r.codice) || "non vede la scheda video", via.length ? "mancano " + via.join(", ") : ""].filter(Boolean).join("; "), bene = r.codice === 0 && schede.length > 0; return { motore: biglietto(l.exe, l.label), bene, dettaglio: bene ? schede.join("; ") : motivo };
}
/** Toglie da un testo ciò che dice chi è l'utente: cartella personale, nome dell'account e del computer, le altre cartelle, gli indirizzi dei suoi server e le chiavi. */
export function anonimo(t: string): string {
  const fuori: [string, string][] = [[HOME, "~"], [HOME.replaceAll("\\", "/"), "~"], [HOME.replaceAll("\\", "\\\\"), "~"], [os.hostname(), "(pc)"], [os.userInfo().username, "(utente)"]]; for (const [a, b] of fuori) if (a.length > 2) t = t.replace(new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), b);
  // Delle altre cartelle resta solo il nome del file: il percorso può contenere il nome di un cliente o di un progetto.
  return t.replace(/(?:\b[a-z]:|\\\\[^\\/:*?"<>|\s]+)(?:[\\/]+[^\\/:*?"<>|\r\n]*[^\\/:*?"<>|\s](?=[\\/]))*[\\/]+/gi, x => /^c:[\\/]+(windows|program files)/i.test(x) ? x : "(cartella)\\").replace(/(?<![\w.:~/])\/(?:Users|Volumes|home|mnt|media)\/(?:[^/:\r\n]+\/)*/g, "(cartella)/")
    .replace(/https?:\/\/(?!(?:127\.0\.0\.1|localhost|huggingface\.co|github\.com)\b)[^\s/"'<>]+/gi, "(indirizzo)").replace(/((?:api[-_ ]?key|token|password|authorization|bearer)["']?\s*[:= ]\s*)(?!\d+\b)["']?[^\s"',]{6,}/gi, "$1(nascosto)");
}
/** Le opzioni aggiunte a mano al motore: servono i nomi, mentre un valore può essere una chiave o un percorso. */
export const soloNomi = (args: string[]): string => args.map(x => x.startsWith("-") && !/^-[\d.]/.test(x) ? x.split("=")[0] : /^-?[\d.,]+[a-z%]?$/i.test(x) || /^(on|off|auto|true|false|f16|q\d\w*)$/i.test(x) ? x : "(…)").join(" ");
const coda = (f: string, n: number, solo?: RegExp) => { try { return fs.readFileSync(path.join(DIRS.logs, f), "utf8").split(/\r?\n/).filter(x => x.trim() && (!solo || solo.test(x))).slice(-n); } catch { return []; } };
/** Tutto ciò che serve per capire un problema su un altro computer, e niente che dica di chi è. Le chat non ci sono. */
export async function resoconto(versione: string): Promise<string> {
  const { pc, catalogo } = await catalogoQui(0), prova = await provaMotore(), s = pc.scheda, v = speeds(), gradi = await caldo(), imp = loadSettings(), n = (x: number) => x.toFixed(1).replace(".", ","), g = cadute(), noti = new Set(catalogo.map(c => path.basename(c.files[0]))), altri = listModels().filter(m => m.engine === "llama" && (!noti.has(path.basename(m.path)) || m.id !== nomeFile(m.path)));
  return anonimo([`Vertex ${versione}, ${sistema.versione}, Node ${process.version}`, `Processore: ${pc.processore}, ${pc.core} core. RAM ${n(pc.ram)} GB, liberi ${n(os.freemem() / 2 ** 30)}. Disco libero ${Math.round(pc.disco)} GB`,
    `Scheda: ${s ? `${s.nome}, ${n(s.totale / 1024)} GB, liberi ${n(s.libera / 1024)}${s.driver ? `, driver ${s.driver}` : ""}${s.calcolo ? `, generazione ${s.calcolo}` : ""}${s.env ? ", più di una presente" : ""}${gradi ? `, temperatura ${gradi}` : ""}` : "non trovata"}`,
    `Motore: ${prova ? `${prova.motore}, ${prova.bene ? "funziona" : "NON funziona: " + prova.dettaglio}` : "non installato"}`, ...pc.ostacoli.map(x => "Ostacolo: " + x), ...pc.avvisi.map(x => "Avviso: " + x),
    ...(imp.ctx ? [`Finestra scelta a mano: ${imp.ctx}`] : []), ...(conRitmo() && imp.ritmo < 100 ? [`Ritmo ${imp.ritmo}%: scrive più piano di quanto potrebbe`] : []), ...(imp.extraArgs.length ? ["Opzioni aggiunte: " + soloNomi(imp.extraArgs)] : []), "", "Modelli:",
    ...catalogo.map(c => { const id = path.basename(c.files[0]).replace(/\.gguf$/i, "").replace(/-00001-of-\d+$/, ""), q = v[id]; return `  ${c.name}: ${{ si: "adatto", lento: "lento", no: "non adatto" }[c.qui.esito]}, ${c.state}${q?.write ? `. Qui scrive ${n(q.write)} token/s${q.read ? ` e legge ${Math.round(q.read)}` : ""}` : ""}${g[id] ? `. ${g[id].motore} si è chiuso ${g[id].volte} volte` : ""}`; }),
    ...altri.map(m => { const q = v[m.id], x = giudizioDi(m); return `  ${m.id}, ${n(m.sizeGB)} GB, non nel catalogo${x ? ": " + x.testo : ""}${q?.write ? `. Qui scrive ${n(q.write)} token/s` : ""}`; }),
    ...(([t, l]) => l.length ? ["", t, ...l.map(x => "  " + x.slice(0, 300))] : [])(["Ultimi problemi:", coda("vertex.log", 8)] as [string, string[]]), ...(([t, l]) => l.length ? ["", t, ...l.map(x => "  " + x.slice(0, 300))] : [])(["Ultima chiusura improvvisa del motore:", coda("motore-caduta.log", 12)] as [string, string[]])].join("\n"));
}
