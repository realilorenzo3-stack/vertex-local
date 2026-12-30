// Il piano per i computer con la memoria unica (Mac): finestra, blocco di lettura ed esperti in memoria, per qualsiasi modello a esperti.
// Per i modelli misurati a lungo valgono le regole di unica.ts. Per tutti gli altri si chiede al motore quanta memoria serve davvero:
// llama-fit-params prepara il modello senza caricarlo (0,3 secondi), quindi il conto è giusto anche per modelli e Mac mai provati.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DIRS } from "../config.ts";
import { locale, tr } from "../lingua.ts";
import { kvMB, type Model, type Weights } from "../models.ts";
import { cacheUnica, ctxUnica, PIENA, UNICA } from "./unica.ts";

export interface Piano { ctx: number; ub: number; cache: number; intero: boolean } // cache: MB di esperti in memoria. intero: ci sta tutto
/** MB che servono: senza gli esperti (fisso) o con tutto il modello (tutto). */
export interface Misura { fisso: number; tutto: number }
export type Stima = (ctx: number, ub: number, cache: number) => Promise<Misura | undefined>;
type M = Pick<Model, "arch" | "ctxTrain" | "mmproj" | "moe">;

export const FINESTRE = [131072, 98304, 65536, 49152, 32768, 16384, 8192];
/** Quota di esperti che deve restare in memoria perché valga la pena di una finestra così grande (misurato: Inkling −17% al 16%, Qwen4 −5% al 10%). */
const quota = (c: number) => c > 32768 ? .5 : c > 16384 ? .2 : c > 8192 ? .1 : .06;
export const TROPPO = (serve: number, mem: number, immagini = false) => { const [a, b] = [serve, mem].map(x => (x / 1024).toLocaleString(locale(), { maximumFractionDigits: 1 })); return immagini ? tr`Con le immagini il modello è troppo grande per questo computer: servono circa ${a} GB di memoria libera, ce ne sono ${b}. Chiudi altri programmi o scegli un modello più piccolo.` : tr`Il modello è troppo grande per questo computer: servono circa ${a} GB di memoria libera, ce ne sono ${b}. Chiudi altri programmi o scegli un modello più piccolo.`; };
/** MB per leggere le immagini: il file che le interpreta più la sua memoria di lavoro (misurata: 130 MB con Inkling, 280 con Qwen4). */
const vista = (m: M) => { try { return m.mmproj ? fs.statSync(m.mmproj).size / 2 ** 20 + 280 : 0; } catch { return 1100; } };

/** Il piano migliore con questa memoria. ctx: la finestra chiesta dall'utente, 0 per la più ampia che non rallenta. Se quella chiesta non ci sta, magari solo
 *  con le immagini, vale quella automatica: il motore ufficiale vorrebbe ancora più memoria (Qwen4 con 65536 e una foto su 8 GB: 1,5 token/s invece di 11). */
export async function pianifica(m: M, w: Weights, mem: number, ctx: number, vision: boolean, stima: Stima): Promise<Piano> {
  const nota = UNICA[m.arch || ""]; if (nota && w.experts <= nota.provati * 1.05) { const auto = ctxUnica(m, mem, w, vision), con = (c: number) => ({ ctx: c, ...cacheUnica(m, c, vision, mem, w) }), x = con(ctx || auto); return x.intero || x.cache >= 500 || x.ctx <= auto ? x : con(auto); }
  const top = Math.min(m.ctxTrain || 32768, nota?.ctx || Infinity), scelte = ctx ? [ctx] : FINESTRE.filter(c => c <= top); if (!scelte.length) scelte.push(top); const occhi = vision ? vista(m) : 0; let serve = Infinity;
  // Tutto in memoria vale più di una finestra enorme: senza soste fra uno strato e l'altro si scrive molto più in fretta
  // (misurato con Granite 4 H Tiny: 37 token/s tutto in memoria, 25 con il 91% degli esperti e la finestra da 131072).
  for (const c of scelte.filter(c => ctx || c >= PIENA)) if (mem - occhi - w.rest - kvMB(w, c, 1024) - 300 >= w.experts) for (const ub of [2048, 1024, 512]) { const s = await stima(c, ub, 0); if (s && s.tutto + occhi + 200 <= mem) return { ctx: c, ub, cache: 0, intero: true }; }
  for (const c of scelte) {
    const ultima = c === scelte.at(-1), minimo = Math.max(500, w.experts * (ultima ? .06 : quota(c))), circa = mem - occhi - w.rest - kvMB(w, c, 1024) - 300;
    if (!ultima && circa < minimo) continue; // non ci sta di certo: inutile misurare
    if (c < PIENA && circa >= w.experts) for (const ub of [2048, 1024, 512]) { const s = await stima(c, ub, 0); if (s && s.tutto + occhi + 200 <= mem) return { ctx: c, ub, cache: 0, intero: true }; }
    // Un blocco più grande legge più in fretta ma toglie memoria agli esperti: vale solo se ne toglie poca.
    const prove: { ub: number; cache: number }[] = [], ipotesi = Math.max(500, Math.floor(Math.min(circa, w.experts) / 256) * 256);
    for (const ub of [512, 1024, 2048]) { if (ub === 2048 && (prove.at(-1)?.cache || 0) < 3000) break; const s = await stima(c, ub, ipotesi); if (!s) continue; serve = Math.min(serve, s.fisso + occhi + minimo); prove.push({ ub, cache: Math.floor(Math.min(mem - s.fisso - occhi, w.experts)) }); }
    const x = prove.reduce<typeof prove[0] | undefined>((a, b) => !a || b.cache >= a.cache * .85 ? b : a, undefined);
    if (x && x.cache >= minimo) return { ctx: c, ...x, intero: false };
  }
  if (ctx > FINESTRE.at(-1)! && serve < Infinity) return pianifica(m, w, mem, 0, vision, stima); // è grande la finestra, non è detto che lo sia il modello
  // troppo: non ci starebbe con nessun motore, quindi è inutile provarne un altro.
  throw serve < Infinity ? Object.assign(new Error(TROPPO(serve, mem, vision)), { troppo: true }) : new Error(tr("Il motore non riesce a stimare la memoria di questo modello."));
}

const FILE = path.join(DIRS.data, "stime.json"), note = (): Record<string, Misura> => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } };
/** Il programma che stima la memoria, accanto al motore. I motori prima del 4 non lo hanno. */
export const stimatore = (exe: string) => { const f = path.join(path.dirname(exe), "llama-fit-params"); return fs.existsSync(f) ? f : undefined; };
/** Opzioni comuni alla stima e al motore: devono restare le stesse, altrimenti il conto non vale. */
export const opzioni = (m: Pick<Model, "engram">, ctx: number, ub: number, cache: number) => ["-ngl", "99", "-ub", String(ub), "-b", String(ub), ...(ctx > 32768 ? ["-ctk", "q8_0", "-ctv", "q8_0"] : []), ...(m.engram ? ["--lazy-mode", "on", "-ot", "per_layer_token_embd=CPU"] : []),
  // -nr: senza, gli esperti in certi formati (mxfp4, q4) verrebbero ricopiati in RAM per la CPU, e la cache non li leggerebbe.
  ...(cache ? ["-cmoe", "-nr", "--moe-cache-mib", String(cache)] : [])];
/** Chiede al motore, e si ricorda la risposta: dipende solo dal file, dal motore e dalle opzioni. */
export function stimaDi(exe: string, m: Pick<Model, "path" | "engram">): Stima {
  const f = stimatore(exe); if (!f) return async () => undefined; const st = fs.statSync(m.path), base = [path.basename(path.dirname(exe)), path.basename(m.path), st.size, Math.round(st.mtimeMs)].join("|");
  return async (ctx, ub, cache) => {
    const k = [base, ctx, ub, cache].join("|"), gia = note()[k]; if (gia) return gia;
    const out = await new Promise<string>(ok => execFile(f, ["--fit-print", "on", "--offline", "-np", "1", "-m", m.path, "-c", String(ctx), ...opzioni(m, ctx, ub, cache)], { timeout: 30000, env: { ...process.env, LLAMA_MOE_CACHE_DIRECT_IO: "1", VERTEX_STORE: "1" } }, (e, o) => ok(e ? "" : o)));
    const r = leggiStima(out, cache); if (r) { const n = note(); for (const x of Object.keys(n).slice(0, -400)) delete n[x]; try { fs.writeFileSync(FILE, JSON.stringify({ ...n, [k]: r })); } catch {} } return r;
  };
}
/** Righe "DISPOSITIVO pesi contesto lavoro", in MB: la scheda, poi il processore (i suoi pesi restano nel file). Gli esperti in memoria stanno nel contesto. */
export function leggiStima(out: string, cache: number): Misura | undefined {
  const r = out.split("\n").map(l => /^(\S+) (\d+) (\d+) (\d+)\s*$/.exec(l.trim())).filter(x => x !== null).map(x => ({ d: x[1], n: x.slice(2).map(Number) })), host = r.find(x => x.d === "Host"), gpu = r.filter(x => x.d !== "Host"); if (!host || !gpu.length) return undefined;
  const tutto = gpu.reduce((s, x) => s + x.n[0] + x.n[1] + x.n[2], 0) + host.n[1] + host.n[2]; return { fisso: tutto - cache, tutto };
}
