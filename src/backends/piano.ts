// Il piano per i computer con la memoria unica (Mac): finestra, blocco di lettura ed esperti in memoria, per qualsiasi modello a esperti.
// Per i modelli misurati a lungo valgono le regole di unica.ts. Per tutti gli altri si chiede al motore quanta memoria serve davvero:
// llama-fit-params prepara il modello senza caricarlo (0,3 secondi), quindi il conto è giusto anche per modelli e Mac mai provati.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DIRS } from "../config.ts";
import { locale, tr } from "../lingua.ts";
import { kvMB, type Model, type Weights } from "../models.ts";
import { cacheUnica, ctxUnica, misto, PIENA, UNICA } from "./unica.ts";

/** cache: MB di esperti in memoria. intero: ci sta tutto. otto: contesto a 8 bit anche con una finestra che di solito lo ha a 16. mb: la memoria che occupa.
 *  bozze: il modello propone le parole dopo e le verifica insieme, vedi CON_BOZZE. leggera: lo strato che le propone va a 2 bit, in memoria. vaglio: una copia a 2 bit della matrice del vocabolario fa una prima scelta, e il valore esatto si calcola solo per le 4096 parole migliori: 1,5 ms invece di 3,4 a ogni passaggio, 122 MB in più, le stesse parole. strati: solo i primi leggono gli esperti dal disco, gli altri restano fissi in memoria e di "cache" occupano "fissi" MB. */
export interface Piano { ctx: number; ub: number; cache: number; intero: boolean; otto?: boolean; mb?: number; strati?: number; fissi?: number; bozze?: boolean; leggera?: boolean; vaglio?: boolean }
/** MB che servono: senza gli esperti (fisso) o con tutto il modello (tutto). */
export interface Misura { fisso: number; tutto: number }
export type Stima = (ctx: number, ub: number, cache: number, otto?: boolean) => Promise<Misura | undefined>;
type M = Pick<Model, "arch" | "ctxTrain" | "mmproj" | "moe" | "bozza" | "ternario">;

export const FINESTRE = [131072, 98304, 65536, 49152, 32768, 16384, 8192];
/** Quota di esperti che deve restare in memoria perché valga la pena di una finestra così grande (misurato: Inkling −17% al 16%, Qwen4 −5% al 10%; Gemma 4 26B su 16 GB −15% passando dal 69% al 53%).
 *  Oltre 32768 si è severi: se serve, la finestra si allarga da sola. */
const quota = (c: number) => c > 32768 ? .64 : c > 16384 ? .2 : c > 8192 ? .1 : .06;
export const TROPPO = (serve: number, mem: number, immagini = false) => { const [a, b] = [serve, mem].map(x => (x / 1024).toLocaleString(locale(), { maximumFractionDigits: 1 })); return immagini ? tr`Con le immagini il modello è troppo grande per questo computer: servono circa ${a} GB di memoria libera, ce ne sono ${b}. Chiudi altri programmi o scegli un modello più piccolo.` : tr`Il modello è troppo grande per questo computer: servono circa ${a} GB di memoria libera, ce ne sono ${b}. Chiudi altri programmi o scegli un modello più piccolo.`; };
/** MB per leggere le immagini: il file che le interpreta più la sua memoria di lavoro (misurata: 130 MB con Inkling, 280 con Qwen4). */
const vista = (m: M) => { try { return m.mmproj ? fs.statSync(m.mmproj).size / 2 ** 20 + 280 : 0; } catch { return 1100; } };

/** Le bozze di Qwen4 su un M4 da 16 GB: in media 60 token/s invece di 37 (codice 62, prosa in italiano 48), con le stesse parole. Le bozze sono al massimo tre: con una in più i calcoli prenderebbero un'altra strada, e qualche parola cambierebbe. */
export const CON_BOZZE = ["--spec-type", "draft-mtp", "-ctkd", "q8_0", "-ctvd", "q8_0", "--spec-draft-n-max", "3", "--spec-draft-p-min", "0.5"];
/** Questi modelli non hanno uno strato per le bozze: le propone un modello piccolo in un file accanto, scaricato insieme (vedi GRANDI in consigli.ts). Si propone finché la probabilità che siano tutte giuste resta sopra "p-min".
 *  Su un M4 da 16 GB, in media: Inkling da 29 a 39 token/s, Gemma 4 26B da 36 a 48. mb: la memoria di lavoro oltre al file, la più alta misurata con finestre da 16384 a 65536. Senza "file" lo strato che propone è nel modello stesso. */
export const A_PARTE: Record<string, { file?: RegExp; opzioni: string[]; mb: number; env?: Record<string, string> }> = {
  inkling2_loop: { file: /dflash/i, opzioni: ["--spec-type", "draft-dflash2", "--spec-draft-n-max", "7", "--spec-draft-p-min", "0.4"], mb: 360 },
  gemma4: { file: /^mtp-/i, opzioni: ["--spec-type", "draft-mtp", "--spec-draft-n-max", "4", "--spec-draft-p-min", "0.7"], mb: 10 },
  // Denso: verificare una parola in più costa pochissimo, perché i pesi da leggere sono sempre gli stessi. Quindi si azzarda di più: Gemma 4 12B da 13,5 a 36 token/s sul codice e 25 sulla prosa. VERTEX_SEGUE: fin dove proporre ancora.
  "gemma4/denso": { file: /^mtp-/i, opzioni: ["--spec-type", "draft-mtp", "--spec-draft-n-max", "7", "--spec-draft-p-min", "0.3"], mb: 10, env: { VERTEX_SEGUE: "0.5" } },
  // Bonsai, i pesi a tre valori: qui il limite è il calcolo, non la memoria, e ogni parola da verificare costa. Con una per volta 17-18 token/s invece di 14,7; con due si scende a 16.
  "qwen35/ternario": { opzioni: ["--spec-type", "draft-mtp", "--spec-draft-n-max", "1", "--spec-draft-p-min", "0.5"], mb: 200 },
};
type B = Pick<Model, "arch" | "bozza" | "moe" | "ternario">;
const aParte = (m: B) => m.ternario ? A_PARTE[m.arch + "/ternario"] : !m.moe && A_PARTE[m.arch + "/denso"] || A_PARTE[m.arch || ""];
/** Lo strato che propone le parole è nel file del modello. */
const dentro = (m: B) => !!UNICA[m.arch || ""]?.bozze || !!aParte(m) && !aParte(m).file;
/** Questo modello ha come proporre le parole dopo? Se convenga su questo Mac lo dice scheda.bozze. */
export const haBozze = (m: B, w?: Pick<Weights, "mtp">): boolean => dentro(m) ? !w || !!w.mtp : !!m.bozza && !!aParte(m)?.file?.test(path.basename(m.bozza));
/** Le opzioni del motore per le bozze di questo modello. */
export const conBozze = (m: B): string[] => UNICA[m.arch || ""]?.bozze ? CON_BOZZE : [...aParte(m).opzioni, ...(dentro(m) ? [] : ["-md", m.bozza!, "-ngld", "99"])];
/** Le variabili che le accompagnano. */
export const ambienteBozze = (m: B): Record<string, string> => UNICA[m.arch || ""]?.bozze ? {} : aParte(m)?.env || {};
/** Quante bozze al massimo: la memoria di una chat ha la stessa forma, e passa da un motore all'altro, solo se anche quello senza lo sa. */
export const RIPRENDI = CON_BOZZE[CON_BOZZE.indexOf("--spec-draft-n-max") + 1];
/** MB in più per le bozze: lo strato che le propone, la sua memoria della chat, le righe che gli passano gli altri. A 2 bit quello di Qwen4 occupa 180 MB in meno e propone altrettanto bene, ma il modello si apre in 4 secondi invece di uno e mezzo. */
const bozzeMB = (m: M, w: Weights, ctx: number, ub: number, leggera: boolean) => !UNICA[m.arch || ""]?.bozze ? (dentro(m) ? w.mtp || 0 : w.bozza ?? fs.statSync(m.bozza!).size / 2 ** 20) + aParte(m).mb : (w.mtp || 0) - (leggera ? (w.fuori || 0) - (w.leggeri ?? (w.fuori || 0)) : 0) + ctx / 771 + ub / 32 + 15;

/** Il piano migliore con questa memoria. ctx: la finestra chiesta dall'utente, 0 per la più ampia che non rallenta. Se quella chiesta non ci sta, magari solo
 *  con le immagini, vale quella automatica: il motore ufficiale vorrebbe ancora più memoria (Qwen4 con 65536 e una foto su 8 GB: 1,5 token/s invece di 11).
 *  intera: i MB per tenerlo tutto in memoria, dove si sanno (scheda.intera): sono di più, e il margine è già tolto.
 *  bozze: qui convengono. Valgono più di una finestra ampia: la chat comincia in una più stretta, e quando non ci sta più si passa a una più ampia, con le bozze finché ci stanno e poi senza (vedi Backend.ampia).
 *  vaglio: qui conviene. Misurato solo su un M4, quindi per ora vale dove valgono le bozze, da M3 in poi, anche quando non si usano. */
export async function pianifica(m: M, w: Weights, mem: number, ctx: number, vision: boolean, stima: Stima, intera = 0, bozze = false, vaglio = bozze): Promise<Piano> {
  const nota = UNICA[m.arch || ""], massima = Math.min(m.ctxTrain || 32768, nota?.ctx || Infinity), occhi = vision ? vista(m) : 0;
  if (intera) {
    const pesi = w.rest + w.experts - (w.mtp || 0) - (w.emb || 0) + occhi;
    const leggere = (w.fuori || 0) - (w.leggeri ?? (w.fuori || 0)) > 50 ? [false, true] : [false]; // lo strato leggero fa aspettare due secondi in più all'apertura, il vaglio fa scrivere più in fretta: si rinuncia prima a quello
    const vagli = vaglio && nota?.vaglio && w.vaglio ? [true, false] : [false], prova = async (c: number, otto: boolean, vaglio: boolean, bozze = false, leggera = false): Promise<Piano | undefined> => {
      // Una finestra oltre quella che basta si apre da sola solo se resta margine: il primo programma che usa la grafica farebbe ricaricare tutto.
      // E lo strato delle bozze resta com'è solo se avanza posto: al limite bastavano 300 MB presi dal browser per scendere da 48 a 38 token/s, a metà di una chat.
      const posto = intera - (!ctx && c > PIENA ? 300 : 0) - (bozze && !leggera && leggere.length > 1 ? 200 : 0);
      for (const ub of [2048, 1024, 512, ...(bozze ? [256] : [])]) {
        const altro = occhi + (vaglio ? w.vaglio! : 0) + (bozze ? bozzeMB(m, w, c, ub, leggera) : 0); if (pesi - occhi + kvMB(w, c, 512, otto) + altro + ub * .2 > posto) continue; // non ci sta di certo: inutile chiederlo al motore
        // Lo stesso per i blocchi più grandi, che leggono poco più in fretta: con 1024 su 16 GB si toccava il limite.
        const s = await stima(c, ub, 0, otto); if (s && s.tutto + altro <= posto - (ub > 512 && c <= PIENA ? 300 : 0)) return { ctx: c, ub, cache: 0, intero: true, mb: s.tutto + altro, ...(otto ? { otto } : {}), ...(bozze ? { bozze } : {}), ...(leggera ? { leggera } : {}), ...(vaglio ? { vaglio } : {}) };
      }
    };
    if (bozze && haBozze(m, w)) { let stretta: Piano | undefined; // sotto i 16384 token una chat finisce presto lo spazio: meglio lo strato leggero
      // Con le bozze di un modello accanto si comincia da 32768, con il contesto a 16 bit. Oltre è a 8 bit: dal motore 7 va alla stessa velocità (Gemma 26B con 30.000 token 37 token/s in tutti e due i modi), ma ricorda appena meno bene. Quando serve si allarga da sola.
      const top = UNICA[m.arch || ""]?.bozze ? massima : Math.min(massima, PIENA);
      // Il contesto a 8 bit, che oltre 32768 token è la regola, qui occupa metà posto e tiene le bozze anche in una chat lunga: 45-50 token/s invece di 34.
      for (const otto of [false, true]) for (const [leggera, vaglio] of vagli.flatMap(v => (v || vagli.length < 2 ? leggere : leggere.slice(-1)).map(l => [l, v]))) for (const c of (ctx ? [ctx] : FINESTRE.filter(c => c <= top)).filter(c => !otto || c <= PIENA)) { const p = await prova(c, otto, vaglio, true, leggera); if (p && (ctx || c >= 16384)) return p; if (p) { stretta ||= p; break; } }
      // Una finestra ancora più ampia: gli esperti di pochi strati si leggono dal disco, e le bozze restano. Su un M4 da 16 GB Qwen4 con 65.000 token nella chat scrive a 45 token/s sul codice e 37 sulla prosa; tutto in memoria, con la chat vuota, a 62 e 49. Senza bozze erano 26.
      if (ctx > PIENA && nota?.misto && w.strati) { const s = await stima(ctx, 512, 0), leggera = leggere.length > 1, uno = (w.experts - (w.fuori || 0)) / w.strati;
        if (s) for (const vaglio of vagli) { const serve = s.tutto + occhi + (vaglio ? w.vaglio! : 0) + bozzeMB(m, w, ctx, 512, leggera); for (let strati = 1; strati <= w.strati / 2; strati++) {
          const pronti = Math.ceil(Math.max(500, uno * strati * nota.misto)), fissi = Math.floor(uno * (w.strati - strati)), mb = serve - uno * strati + pronti; if (mb <= intera) return { ctx, ub: 512, cache: fissi + pronti, intero: false, mb, strati, fissi, bozze, ...(leggera ? { leggera } : {}), ...(vaglio ? { vaglio } : {}) }; } } }
      if (stretta) return stretta; }
    for (const c of ctx ? [ctx] : FINESTRE.filter(c => c <= massima && c >= PIENA)) for (const otto of c > PIENA ? [false] : [false, true]) for (const vaglio of vagli) { const p = await prova(c, otto, vaglio); if (p) return p; }
  }
  const x = await parti(m, w, mem, ctx, vision, stima, occhi, massima), meta = x.intero ? undefined : misto(m, w, x.cache); return { ...x, mb: x.mb || mem, ...meta };
}
/** Il piano con la memoria che di solito resta: se non ci sta tutto, gli esperti che mancano si leggono dal disco. */
async function parti(m: M, w: Weights, mem: number, ctx: number, vision: boolean, stima: Stima, occhi: number, top: number): Promise<Piano> {
  const nota = UNICA[m.arch || ""]; if (nota && w.experts <= nota.provati * 1.05) { const auto = ctxUnica(m, mem, w, vision), con = (c: number) => ({ ctx: c, ...cacheUnica(m, c, vision, mem, w) }), x = con(ctx || auto); return x.intero || x.cache >= 500 || x.ctx <= auto ? x : con(auto); }
  const scelte = ctx ? [ctx] : FINESTRE.filter(c => c <= top); if (!scelte.length) scelte.push(top); let serve = Infinity;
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
  if (ctx > FINESTRE.at(-1)! && serve < Infinity) return parti(m, w, mem, 0, vision, stima, occhi, top); // è grande la finestra, non è detto che lo sia il modello
  // troppo: non ci starebbe con nessun motore, quindi è inutile provarne un altro.
  throw serve < Infinity ? Object.assign(new Error(TROPPO(serve, mem, vision)), { troppo: true }) : new Error(tr("Il motore non riesce a stimare la memoria di questo modello."));
}

const FILE = path.join(DIRS.data, "stime.json"), note = (): Record<string, Misura> => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } };
/** Il programma che stima la memoria, accanto al motore. I motori prima del 4 non lo hanno. */
export const stimatore = (exe: string) => { const f = path.join(path.dirname(exe), "llama-fit-params"); return fs.existsSync(f) ? f : undefined; };
/** Opzioni comuni alla stima e al motore: devono restare le stesse, altrimenti il conto non vale. */
export const opzioni = (m: Pick<Model, "engram">, ctx: number, ub: number, cache: number, x: Pick<Piano, "otto" | "strati" | "fissi"> = {}) => ["-ngl", "99", "-ub", String(ub), "-b", String(ub), ...(ctx > 32768 || x.otto ? ["-ctk", "q8_0", "-ctv", "q8_0"] : []), ...(m.engram ? ["--lazy-mode", "on", "-ot", "per_layer_token_embd=CPU"] : []),
  // -nr: senza, gli esperti in certi formati (mxfp4, q4) verrebbero ricopiati in RAM per la CPU, e la cache non li leggerebbe.
  ...(cache ? [...(x.strati ? ["-ncmoe", String(x.strati)] : ["-cmoe"]), "-nr", "--moe-cache-mib", String(cache - (x.fissi || 0))] : [])];
/** Chiede al motore, e si ricorda la risposta: dipende solo dal file, dal motore e dalle opzioni. */
export function stimaDi(exe: string, m: Pick<Model, "path" | "engram">): Stima {
  const f = stimatore(exe); if (!f) return async () => undefined; const st = fs.statSync(m.path), base = [path.basename(path.dirname(exe)), path.basename(m.path), st.size, Math.round(st.mtimeMs)].join("|");
  return async (ctx, ub, cache, otto) => {
    const k = [base, ctx, ub, cache, ...(otto ? ["otto"] : [])].join("|"), gia = note()[k]; if (gia) return gia;
    const out = await new Promise<string>(ok => execFile(f, ["--fit-print", "on", "--offline", "-np", "1", "-m", m.path, "-c", String(ctx), ...opzioni(m, ctx, ub, cache, { otto })], { timeout: 30000, env: { ...process.env, LLAMA_MOE_CACHE_DIRECT_IO: "1", VERTEX_STORE: "1" } }, (e, o) => ok(e ? "" : o)));
    const r = leggiStima(out, cache); if (r) { const n = note(); for (const x of Object.keys(n).slice(0, -400)) delete n[x]; try { fs.writeFileSync(FILE, JSON.stringify({ ...n, [k]: r })); } catch {} } return r;
  };
}
/** Righe "DISPOSITIVO pesi contesto lavoro", in MB: la scheda, poi il processore (i suoi pesi restano nel file). Gli esperti in memoria stanno nel contesto. */
export function leggiStima(out: string, cache: number): Misura | undefined {
  const r = out.split("\n").map(l => /^(\S+) (\d+) (\d+) (\d+)\s*$/.exec(l.trim())).filter(x => x !== null).map(x => ({ d: x[1], n: x.slice(2).map(Number) })), host = r.find(x => x.d === "Host"), gpu = r.filter(x => x.d !== "Host"); if (!host || !gpu.length) return undefined;
  const tutto = gpu.reduce((s, x) => s + x.n[0] + x.n[1] + x.n[2], 0) + host.n[1] + host.n[2]; return { fisso: tutto - cache, tutto };
}
