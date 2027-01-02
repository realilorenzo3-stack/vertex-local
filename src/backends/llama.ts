// Motori interni. Quello di Vertex (llama.cpp con la nostra gestione della memoria, sorgenti in motore/) serve tutti i modelli: per quelli misurati valgono
// i numeri scritti qui, per gli altri li calcola prima di partire (calcola.ts). llama.cpp ufficiale è solo la riserva, se il nostro non parte. Non serve nessun altro programma.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DIRS, GRADINI, gradino, GRANDE, loadSettings, registra, RITMO, utile, type Effort } from "../config.ts";
import { decFisso, locale, tr } from "../lingua.ts";
import { GUASTO, jobs, mancanti } from "../downloads.ts";
import { sistema } from "../sistema/index.ts";
import { thinkingOptions } from "../engine.ts";
import { kvMB, weigh, type Weights } from "../models.ts";
import { client, errorText, type Backend, type Open } from "./types.ts";
import { freePort, launch } from "./process.ts";
import { AMPIA, cacheUnica, ctxUnica, PIENA, puntiUnica, UNICA } from "./unica.ts";
import { ambienteBozze, conBozze, FINESTRE, haBozze, opzioni, pianifica, RIPRENDI, stimaDi, stimatore, TROPPO, type Piano, type Stima } from "./piano.ts";
import { dimenticaCadute, fermato, segnaCaduta } from "./cadute.ts";
import { chiedi, occhi, serve as quanti, stimato, type Blocco } from "./calcola.ts";

/** own: il motore nostro con le nostre opzioni. semplice: il nostro, ma lascia scegliere a lui, come farebbe l'ufficiale. */
export interface Exe { exe: string; label: string; own?: boolean; semplice?: true }
/** Dove stanno i motori: fra i dati, oppure già pronti accanto al programma (l'app per Mac li porta con sé). Su Windows quello del pacchetto non basta a sé stesso: gli mancano le librerie NVIDIA, e lo sistema completaMotore. */
const PLACES = [DIRS.engine, ...(sistema.librerie.length ? [] : [path.join(import.meta.dirname, "../../motore/pronto")])];
/** Il più recente dei motori installati, di uno dei due tipi. "label" si confronta e si salva: per mostrarlo c'è nomeMotore(). */
export function newest(re: RegExp, make: (dir: string) => Omit<Exe, "exe">, places = PLACES): Exe | undefined {
  const v = places.flatMap(p => { try { return fs.readdirSync(p).filter(x => re.test(x) && (!x.startsWith("vertex-") || +x.slice(7) >= sistema.motoreDa)).map(x => [x, path.join(p, x, sistema.server)]); } catch { return []; } }).sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }));
  for (const [x, exe] of v) if (fs.existsSync(exe)) return { exe, ...make(x) };
}
// Le misure di OWN e UNICA valgono da un certo motore in poi (sistema.motoreDa): quelli più vecchi non si usano.
// Su Windows dal 7: prima mancavano i pesi ternari, Gemma 4 e la lettura anticipata per previsione. Fino alla 0.6.0 si chiamavano nocciolo-N.
const ours = () => newest(/^vertex-\d+$/, x => ({ label: "motore " + x.replace("-", " "), own: true })), official = () => newest(/^b\d+$/, x => ({ label: "llama.cpp " + x }));
export const findLlama = (): Exe | undefined => ours() || official();
/** Il motore installato sa andare più piano per scaldare meno? Dal 4 in poi, sui Mac. */
export const conRitmo = () => { const a = ours(); return !!(sistema.unificata && a && stimatore(a.exe)); };
/** Motori da provare per un modello, in ordine: il nostro con i numeri misurati o calcolati, per i modelli mai misurati anche il nostro che sceglie da sé, poi quello ufficiale.
 *  Senza una scheda adatta resta l'ufficiale. Sui Mac i modelli densi vanno con il nostro senza opzioni particolari, perché la gestione degli esperti lì non serve, a meno che accanto ci sia il modello per le bozze.
 *  I pesi ternari (Bonsai) l'ufficiale non li calcola sulla scheda NVIDIA: come riserva darebbe meno di una parola al secondo, meglio un errore chiaro. */
export function enginesFor(m: Pick<Open["model"], "arch" | "moe" | "bozza" | "sizeGB" | "ternario">, vram?: number, a: Exe | undefined | null = ours(), b: Exe | undefined | null = official(), unica = sistema.unificata): Exe[] {
  const pronto = !!(a && vram), fit = pronto && (!unica || !!(m.moe && UNICA[m.arch || ""] || (m.moe || haBozze(m)) && stimatore(a!.exe))), noto = fit && (unica ? !!m.moe : (m.moe ? !!OWN[tipo(m)] : !!interi(m))), semplice = a && { ...a, own: false, semplice: true as const };
  return [...(fit ? [a!] : []), ...(pronto && !noto ? [semplice!] : []), ...(fit && m.ternario ? [] : b ? [b] : semplice && !(pronto && !noto) ? [semplice] : [])];
}

const MARGIN = 450;
/** Motore nostro, dal più veloce al più piccolo: blocco di lettura, livelli di esperti copiati in anticipo mentre la scheda calcola
 *  (circa 385 MB l'uno con Inkling, 50-160 con Qwen4) e MB di VRAM che servono oltre a pesi, contesto e cache degli esperti (misurati).
 *  "image": MB in più per leggere le immagini; "fotoCpu": le legge il processore. "kv8": contesto a 8 bit anche con finestre strette.
 *  "min": cache sotto la quale si preferisce un blocco più piccolo, se non vale la regola generale. "ctx": la finestra automatica più ampia; "max": la più ampia
 *  che si può scegliere a mano, se passa le 131.072 (oltre, il contesto è a 4 bit). "largo": MB in più per ogni raddoppio o per ogni 65.536 token di finestra oltre i primi. */
const OWN: Record<string, { ub: [ub: number, ahead: number, mb: number][]; ctx: number; max?: number; image: number; min?: number; minAmpia?: number; kv8?: true; fotoCpu?: true; largo?: (volte: number) => number; env?: Record<string, string> }> = {
  // I MB comprendono i cinque posti della chat e degli agenti (250). Dal motore 10 la finestra pesa sui calcoli molto meno: una fetta di testo prepara solo le righe che legge.
  // Dal motore 11 la lettura è quasi doppia, e con un blocco da 3.072 basta una cache di 250 MB: a 524.288 token legge a 1.760 al secondo su testo nuovo invece di 785, e scrive uguale.
  qwen4exp: { ub: [[4096, 2, 1736], [4096, 1, 1525], [3072, 1, 1288], [2048, 1, 1050], [1024, 1, 832], [1024, 0, 690]], ctx: 131072, max: 524288, min: 1300, minAmpia: 250, image: 1140, largo: v => Math.log2(v) * 160 },
  inkling2_loop: { ub: [[2560, 2, 1485], [2048, 1, 1101], [1536, 1, 856], [1536, 0, 555], [1024, 0, 385]], ctx: 65536, max: 262144, minAmpia: 1000, image: 730, largo: v => (v - 1) * 430 },
  // Metà degli esperti sta solo su disco e ogni blocco la rilegge: 2048 token leggono il doppio più in fretta di 1024, anche con 200 MB di cache in meno.
  // Oltre 7.450 MB di VRAM in uso la lettura rallenta di tre volte: "mb" lascia quel margine. Blocchi da 2048 leggono di più ma la scrittura perde il 20%.
  // A 262.144 scriverebbe a 35 token/s invece di 60, e a 4 bit perde più degli altri: ci si ferma a 131.072.
  gemma4: { ub: [[1024, 0, 450], [512, 0, 330]], ctx: 65536, image: 1500, largo: v => (v - 1) * 450, env: { VERTEX_BORROW: "0" } },
  // Qwen3.8 Flash-Next: 40 GB di esperti, quattro su cinque solo su disco. Ogni blocco ne rilegge 24-30 GB: più è grande, meglio è.
  "qwen4exp/disco": { ub: [[2048, 0, 1050], [1024, 0, 880]], ctx: 32768, image: 60, min: 700, kv8: true, fotoCpu: true, env: { VERTEX_BORROW: "0", VERTEX_SMALL: "8", GGML_OP_OFFLOAD_MIN_BATCH: "1" } },
  nemotron_h_moe: { ub: [[2048, 0, 1000], [1024, 0, 800], [512, 0, 713]], ctx: 32768, image: 1900, min: 800, env: { VERTEX_BORROW: "0", VERTEX_SMALL: "8", GGML_OP_OFFLOAD_MIN_BATCH: "1" } },
};
/** Voce di OWN per un modello: Qwen4 35B e Qwen3.8 Flash-Next hanno la stessa architettura, ma il secondo non sta in memoria. */
const tipo = (m: Pick<Open["model"], "arch" | "sizeGB">) => m.arch === "qwen4exp" && m.sizeGB > 40 ? "qwen4exp/disco" : m.arch || "";
/** Modelli densi che stanno in VRAM del tutto o quasi (Qwen3.8 27B), con le bozze nello stesso file: uno strato in più propone tre parole
 *  e il modello le controlla insieme. Se non ci sta tutto, il processore calcola la parte finale (FFN) dei primi livelli: è quella che pesa di più
 *  e che riceve meno dati. "mb": VRAM oltre a pesi e contesto, con e senza bozze (misurati);
 *  con il processore al lavoro il blocco di lettura raddoppia (i dati passano meno volte) e servono altri 170 MB. */
const INTERI: Record<string, { mb: [con: number, senza: number]; ctx: number; ctxStretto: number }> = { qwen35: { mb: [400, 530], ctx: 32768, ctxStretto: 16384 } };
/** Solo il 27B, misurato: i modelli più piccoli della stessa famiglia stanno in VRAM da soli, con finestre più ampie. */
const interi = (m: Pick<Open["model"], "arch" | "moe" | "sizeGB" | "ternario">) => !m.moe && (m.ternario || m.sizeGB > 8) ? INTERI[m.arch || ""] : undefined;
/** Come disporre un modello "intero": quanti livelli hanno la FFN sul processore e se restano le bozze. undefined se non basta neanche così.
 *  Con i pesi ternari il processore è venti volte più lento della scheda: lì si rinuncia alle bozze, mai alla scheda. */
export function intero(m: Pick<Open["model"], "arch" | "ternario">, ctx: number, vram: number, w: Weights): { cpu: number; mtp: boolean } | undefined {
  const t = INTERI[m.arch || ""], posto = vram - 256, base = w.rest - (w.emb || 0) + w.kvPerToken * ctx / 2 ** 20 * .56, prova = (mtp: boolean) => { let mb = base - (mtp ? 0 : w.mtp || 0) + t.mb[mtp ? 0 : 1], cpu = 0; const ffn = m.ternario ? [] : w.ffn || []; if (mb > posto) mb += 170; while (mb > posto && cpu < ffn.length) mb -= ffn[cpu++] || 0; return mb <= posto ? { cpu, mtp } : undefined; };
  return w.mtp ? prova(true) || prova(false) : prova(false);
}
/** Modelli densi più grandi della VRAM. I pesi che non ci stanno girano: a ogni passaggio arrivano dalla RAM e dal disco mentre la scheda
 *  calcola, e poi lasciano il posto ai successivi. Un passaggio dura circa 2 secondi, quindi deve rendere molte parole: un modello piccolo
 *  ne propone centinaia, ad albero, e quello grande le controlla tutte insieme. Il testo è quello che scriverebbe il grande da solo.
 *  Misurati: MB di VRAM per i calcoli, nodi dell'albero. */
const DENSI: Record<string, { mb: number; nodi: number }> = { llama: { mb: 780, nodi: 383 }, ricursive: { mb: 980, nodi: 255 } };
const GIRO = { mb: 980, nodi: 255 }, giro = (m: Pick<Open["model"], "arch">) => DENSI[m.arch || ""] || GIRO;
/** Un'architettura mai misurata gira solo se è più del doppio della scheda: sotto, conviene dare al processore la parte finale dei livelli (disponiDenso). */
const gira = (m: Pick<Open["model"], "arch" | "moe" | "bozza" | "sizeGB" | "ternario">, vram: number) => !!(!m.moe && m.bozza && !interi(m) && m.sizeGB * 1e9 / 2 ** 20 > vram * (DENSI[m.arch || ""] ? 1 : 2));
/** MB di pesi che restano fissi in VRAM: ciò che avanza dopo contesto, modello piccolo e calcoli. Il resto gira. */
export function fissi(m: Open["model"], ctx: number, vram: number, w: Weights, bozza = w.bozza ?? fs.statSync(m.bozza!).size / 2 ** 20): number {
  return Math.floor(vram - 450 - (w.kvPerToken * ctx / 2 ** 20 + w.kvFixed * .5) * .54 - (w.head || 0) - bozza - ctx * .02 - giro(m).mb);
}
// Modelli che nessuno ha misurato. Le regole sono quelle ricavate dai modelli misurati, i numeri li dà il motore (calcola.ts): così un modello uscito domani parte già con le opzioni giuste.
const CONTI = new Map<string, Blocco[]>();
/** Gli esperti stanno in RAM, o una parte si rileggerà sempre dal disco? Windows ne lascia bloccare metà per la scheda, circa 3 GB stanno sulla scheda. */
const suDisco = (w: Weights, ram = os.totalmem() / 2 ** 20) => w.experts > ram * .5 + 3000;
const nuovo = (m: Pick<Open["model"], "arch" | "moe" | "sizeGB" | "ternario" | "bozza">, vram: number) => m.moe ? !OWN[tipo(m)] : !interi(m) && !gira(m, vram);
const conti = (m: Open["model"], w: Weights) => CONTI.get(m.path) || stimato(m, w, suDisco(w));
/** Con gli esperti sul disco conta il blocco di lettura, non la cache: le stesse opzioni di Nemotron e Flash-Next. */
const DISCO = { VERTEX_BORROW: "0", VERTEX_SMALL: "8", GGML_OP_OFFLOAD_MIN_BATCH: "1" };
/** Un modello a esperti mai misurato: blocco di lettura, esperti sulla scheda, e se le immagini le legge il processore. intero: ci sta tutto. */
function disponi(m: Open["model"], ctx: number, vision: boolean, vram: number, w: Weights): { ub: number; ahead: number; cache: number; intero?: boolean; foto?: boolean } {
  const disco = suDisco(w), minima = minCache(w, m), vista = vision ? occhi(m) : 0, l = (foto: number) => conti(m, w).map(b => ({ ub: b.ub, ahead: b.ahead, cache: Math.floor(vram - FREE - quanti(b, ctx, disco || ctx > 32768) - foto) }));
  const tutto = l(vista).find(x => !x.ahead && x.ub <= 2048 && x.cache + 300 >= w.experts); if (tutto) return { ub: tutto.ub, ahead: 0, cache: 0, intero: true };
  const x = !disco && l(vista).find(x => x.cache >= minima), y = l(vision ? 60 : 0), z = x || y.find(x => x.cache >= minima) || y.at(-1)!; return { ...z, cache: Math.min(z.cache, Math.floor(w.experts)), foto: vision && !x };
}
/** MB che le bozze nello stesso file occupano oltre ai loro pesi (90, misurati con Bonsai), meno quelli a cui si rinuncia per farle entrare: restano liberi 200 MB invece di 256, come con le impostazioni misurate. */
const BOZZE = 90 - 56;
/** Un modello denso mai misurato: tutto sulla scheda se ci sta, altrimenti la parte finale dei primi livelli al processore (Gemma 4 12B: 28 token/s, contro i 16 della scelta automatica di llama.cpp, che sposta livelli interi).
 *  otto: contesto a 8 bit. foto: le immagini le legge il processore. bozze: il file ha lo strato che propone le parole dopo, e c'è posto: il blocco di lettura da usare. Con tutto sulla scheda Bonsai scrive a 75 token/s invece di 54, e il testo è lo stesso: per questo si accetta anche un blocco più piccolo, che legge un po' più piano. undefined se non basta neanche così. */
export function disponiDenso(m: Open["model"], ctx: number, vision: boolean, vram: number, w: Weights): { cpu: number; otto: boolean; foto: boolean; bozze?: number } | undefined {
  const l = conti(m, w), b = l[0], posto = vram - 256, vista = vision ? occhi(m) : 0;
  for (const foto of vision ? [vista, 60] : [0]) for (const x of w.mtp ? [...l, undefined] : [undefined]) for (const otto of ctx > 32768 ? [true] : [false, true])
    if (quanti(x || b, ctx, otto, false) + foto + (x ? w.mtp! + BOZZE : 0) <= posto) return { cpu: 0, otto, foto: vision && foto === 60, ...(x ? { bozze: x.ub } : {}) };
  let mb = quanti(b, ctx, true, false) + (vision ? 60 : 0) + 40, cpu = 0; const ffn = m.ternario ? [] : w.ffn || []; while (mb > posto && cpu < ffn.length) mb -= ffn[cpu++] || 0; return mb <= posto ? { cpu, otto: true, foto: vision } : undefined;
}
const FREE = 600; // Windows ne tiene per sé circa 450: oltre, sposta pezzi del modello in RAM e la velocità crolla di dieci volte
/** Finestra automatica: la più ampia che non toglie velocità. Oltre 32768 la memoria del contesto è a 8 bit, quindi 65536 costa quanto 32768. */
export function autoCtx(m: Pick<Open["model"], "moe" | "ctxTrain">, vram?: number, w?: Weights, vision = false): number {
  const top = m.ctxTrain || 32768, fit = (c: number) => { if (c > top) return false; if (!w || !vram) return c <= 32768; const kv = kvMB(w, c); return m.moe ? w.rest + kv + 2600 + (vision ? 1100 : 0) <= vram : w.rest + kv + 700 + (vision ? 1100 : 0) <= vram; };
  return [65536, 49152, 32768, 24576, 16384].find(fit) || Math.min(top, m.moe ? 32768 : 16384);
}
/** Sotto questa cache la scrittura rallenta: meglio un blocco di lettura più piccolo (misurato con Qwen4 e Inkling). */
const minCache = (w: Weights, m: Pick<Open["model"], "arch" | "sizeGB">) => { const t = OWN[tipo(m)]; return t ? t.min ?? Math.max(1500, w.experts * .17) : Math.max((w.otto || 0) * 1.15, ...(suDisco(w) ? [700] : [1500, w.experts * .17])); };
/** Oltre questa finestra, che non è mai automatica: il contesto è a 4 bit (perdita misurata, piccola), le foto le legge il processore per non togliere altro posto,
 *  e basta una cache di 500 MB: Qwen4 con 524.288 token scrive a 59 token/s invece di 73. Qui il blocco di lettura conta più della cache: con Inkling a 262.144
 *  uno da 2.048 legge a 1.290 token/s e scrive a 44, uno da 1.536 con più cache a 786 e 47. "minAmpia": la cache minima, se non sono 500. */
const pocaCache = (m: Pick<Open["model"], "arch" | "sizeGB">, ctx: number) => ctx > GRANDE ? Math.min(500, OWN[tipo(m)]?.minAmpia || 500) : 500;
const fotoCpu = (m: Open["model"], ctx: number) => !!OWN[tipo(m)]?.fotoCpu || ctx > GRANDE;
/** Cache degli esperti possibile con il motore nostro, e blocco di lettura con cui la si ottiene. */
export function ownCache(m: Open["model"], ctx: number, vision: boolean, vram: number, w: Weights, unica = sistema.unificata): { ub: number; ahead: number; cache: number; intero?: boolean; foto?: boolean } {
  if (unica) return { ahead: 0, ...cacheUnica(m, ctx, vision, vram, w) }; if (!OWN[tipo(m)]) return disponi(m, ctx, vision, vram, w);
  const t = OWN[tipo(m)], volte = ctx / 65536, grande = ctx > GRANDE, kv = grande ? kvMB(w, ctx) * .28125 / .54 : kvMB(w, ctx, 4096, t.kv8);
  // Con le finestre più ampie il margine scende a 350 MB: provato fino a 130, senza cali.
  const left = vram - w.rest - kv - (volte > 1 ? (t.largo || (v => (v - 1) * 335))(volte) : 0) - (grande ? 350 : FREE) - (!vision ? 0 : fotoCpu(m, ctx) ? Math.min(60, t.image) : t.image);
  const con = (min: number) => t.ub.find(([, , mb]) => left - mb >= min), [ub, ahead, mb] = (grande ? con(t.minAmpia || 500) || con(pocaCache(m, ctx)) : con(minCache(w, m))) || t.ub.at(-1)!;
  return { ub, ahead, cache: Math.floor(Math.min(left - mb, w.experts)), foto: vision && fotoCpu(m, ctx) };
}
/** Finestra automatica del motore nostro: la più ampia misurata sul modello, se restano abbastanza VRAM per la cache e RAM per gli altri esperti. */
export function ownCtx(m: Open["model"], vram: number, w: Weights, vision = false, ram = os.freemem() / 2 ** 20, unica = sistema.unificata): number {
  if (unica) return ctxUnica(m, vram, w, vision);
  // Il 27B: la finestra ampia solo se resta tutto sulla scheda, altrimenti ogni token in più sposta calcoli sul processore.
  const t = interi(m); if (t) { const c = [t.ctx, 24576].find(c => { const r = intero(m, c, vram, w); return r && !r.cpu && (r.mtp || !w.mtp); }) || [16384, 12288, 8192].find(c => intero(m, c, vram, w)); return Math.min(m.ctxTrain || 16384, c || t.ctxStretto); }
  // Con i modelli che girano ogni 1.000 token di finestra tolgono 170 MB ai pesi fissi: 8192 è il compromesso misurato.
  if (!m.moe && gira(m, vram)) return Math.min(m.ctxTrain || 8192, 8192);
  if (nuovo(m, vram)) {
    const l = [65536, 49152, 32768, 24576, 16384, 12288, 8192].filter(c => c <= (m.ctxTrain || 32768)); if (!l.length) return m.ctxTrain!;
    // Densi: la più ampia che lascia tutto sulla scheda, con le bozze se il file le ha (per un documento lungo si allarga comunque). Se non ce n'è, 16384: più in là ogni token sposta calcoli sul processore.
    if (!m.moe) return l.find(c => c >= 16384 && disponiDenso(m, c, vision, vram, w)?.bozze) || l.find(c => c >= 16384 && disponiDenso(m, c, vision, vram, w)?.cpu === 0) || l.find(c => c <= 16384 && disponiDenso(m, c, vision, vram, w)) || Math.min(l[0], 16384);
    const p = l.filter(c => c <= (suDisco(w) ? 32768 : 65536)).map(c => ({ c, ...disponi(m, c, vision, vram, w) })), ampie = p.filter(x => x.c >= 32768);
    return (ampie.find(x => x.intero) || ampie.find(x => (x.ub > 1024 || suDisco(w)) && x.cache >= minCache(w, m)) || p.find(x => x.c >= 16384 && (x.intero || x.cache >= 1000)) || p.find(x => x.intero || x.cache >= 500) || p.at(-1)!).c;
  }
  const top = Math.min(OWN[tipo(m)].ctx, m.ctxTrain || 32768), wide = [131072, 98304, 65536, 49152, 32768].filter(c => c <= top); return wide.find(c => { const { ub, cache } = ownCache(m, c, vision, vram, w, false); return ub > 1024 && cache >= minCache(w, m) && (c <= 65536 || ram >= w.experts - cache + 2300); })
    // Con poca VRAM conta più la finestra del blocco di lettura.
    || wide.find(c => c <= 65536 && ownCache(m, c, vision, vram, w, false).cache >= 1000) || autoCtx(m, vram, w, vision);
}
/** Il modello gira bene con questa finestra e questa VRAM? */
const ciSta = (m: Open["model"], c: number, vision: boolean, vram: number, w: Weights, own: boolean): boolean => {
  if (own) { if (interi(m)) return !!intero(m, c, vram, w); if (!m.moe) return gira(m, vram) ? fissi(m, c, vram, w) >= 300 : !!disponiDenso(m, c, vision, vram, w); const x = ownCache(m, c, vision, vram, w, false); return c <= (OWN[tipo(m)]?.max || GRANDE) && (!!x.intero || x.cache >= pocaCache(m, c)); }
  return w.rest + kvMB(w, c) + (m.moe ? 2600 : 700) + (vision ? 1100 : 0) <= vram;
};
/** Finestra automatica quando in quella di partenza un documento non entra intero: la più stretta che lo contiene, fra quelle che questo computer regge. Se nessuna basta resta quella di partenza:
 *  allargarla e poi leggere solo una parte del documento costerebbe velocità per niente. */
export function allarga(m: Open["model"], base: number, serve: number, vision: boolean, vram: number | undefined, w: Weights | undefined, own: boolean): number {
  return !w || !vram || utile(base) >= serve ? base : gradino(serve, c => c > base && c <= (m.ctxTrain || base) && ciSta(m, c, vision, vram, w, own)) || base;
}
/** La finestra scelta a mano, oppure la più ampia fra quelle più strette che ci sta davvero: con meno, il modello non partirebbe o finirebbe in RAM, dieci volte più lento.
 *  Fino a 131.072 token con il motore ufficiale resta la scelta dell'utente: lì sa dividere da sé il modello fra scheda e RAM. */
export function riduci(m: Open["model"], chiesta: number, vision: boolean, vram: number | undefined, w: Weights | undefined, own: boolean): number {
  if (!w || !vram || !own && chiesta <= GRANDE) return Math.min(chiesta, GRANDE);
  const sta = (c: number) => ciSta(m, c, vision, vram, w, own);
  return [chiesta, 524288, 393216, 262144, 196608, ...FINESTRE].find(c => c <= chiesta && sta(c)) || (own ? chiesta : Math.min(chiesta, autoCtx(m, vram, w, vision)));
}
/** Quanti agenti fanno crescere davvero la scrittura totale, misurato con la scheda da 8 GB: Qwen4 passa da 69 a 110 token/s con quattro. Con Inkling e Gemma il totale resta
 *  uguale: uno alla volta finiscono nello stesso tempo, e ognuno ha tutta la finestra. I modelli che stanno interi sulla scheda guadagnano sempre. */
const INSIEME: Record<string, number> = { qwen4exp: 4 }, PER_AGENTE = 12288;
/** Agenti che lavorano insieme con questo modello e questa finestra. 0: uno alla volta, al posto della chat. chiesti: 0 nessuno, -1 quanti conviene, altrimenti la scelta dell'utente.
 *  La chat tiene metà della finestra, gli agenti si dividono l'altra. Sui Mac non è ancora misurato: lì decide solo l'utente. */
export function agentiInsieme(m: Pick<Open["model"], "arch" | "moe" | "sizeGB">, chiesti: number, ctx: number, o: { intero?: boolean; giostra?: boolean; unica?: boolean } = {}): number {
  if (!chiesti || o.giostra) return 0; const n = chiesti > 0 ? chiesti : o.unica ? 0 : INSIEME[tipo(m)] ?? (o.intero ? 4 : 0), k = Math.min(n, Math.floor(ctx / 2 / (chiesti > 0 ? 8192 : PER_AGENTE))); return k > 1 ? k : 0;
}
/** Il modello girerebbe con questa memoria? Gli stessi calcoli dell'avvio, fatti prima di avere il file. "intero": sta tutto sulla scheda, o ha un modo
 *  suo per non starci. undefined se non parte. */
export function prevedi(m: Open["model"], w: Weights, vram: number, ram: number, nostro: boolean, unica = sistema.unificata, massima = sistema.finestraMax): { ctx: number; intero: boolean } | undefined {
  const l = enginesFor(m, vram, nostro ? { exe: "", label: "", own: true } : null, { exe: "", label: "" }, unica)[0];
  if (l.own) try { const ctx = ownCtx(m, vram, w, false, ram, unica); llamaArgs({ model: m, ctx, vision: false }, vram, w, 8, true, unica); return { ctx, intero: unica || !!m.moe || !nuovo(m, vram) || disponiDenso(m, ctx, false, vram, w)?.cpu === 0 }; } catch { if (unica || !nuovo(m, vram) || m.ternario) return; }
  const ctx = Math.min(massima, autoCtx(m, vram, w)); if (!m.moe) { const c = [ctx, 16384, 8192].find(c => c <= ctx && w.rest + kvMB(w, c) + 700 <= vram); return c ? { ctx: c, intero: true } : unica ? undefined : { ctx: Math.min(ctx, 16384), intero: false }; }
  if (!m.engram && !unica) return { ctx, intero: vram > w.rest + kvMB(w, ctx) + 1500 }; return llamaArgs({ model: m, ctx, vision: false }, vram, w, 8, false, unica).some(x => /^--moe-cache-(mib|fit)$/.test(x)) ? { ctx, intero: true } : undefined;
}
/** Opzioni ricavate dal modello e dalla VRAM libera. Separate dall'avvio per poterle verificare nei test. */
export function llamaArgs(o: Pick<Open, "model" | "ctx" | "vision"> & { posti?: number }, vram?: number, w?: Weights, cores = os.availableParallelism(), own = false, unica = sistema.unificata, piano?: Piano): string[] {
  const m = o.model, posti = o.posti || 1, a = ["-m", m.path, "-np", String(posti), ...(posti > 1 ? ["-kvu"] : []), "-c", String(o.ctx), "--jinja", "--no-ui", "--offline",
    // Le chat le salva Vertex su disco: la cache in RAM di llama-server arriverebbe a 8 GB.
    "-cram", "0", "--ctx-checkpoints", own && unica ? String(puntiUnica(vram)) : "4", "--checkpoint-min-step", "2048",
    ...(o.vision && m.mmproj ? ["-mm", m.mmproj] : ["--no-mmproj"])];
  const fili = ["-t", String(Math.max(2, Math.min(16, cores - 4)))], manca = (cache: number) => new Error(tr`VRAM insufficiente: ne servono altri ${500 - cache} MB`);
  if (own && unica) {
    if (!w || !vram) throw new Error(tr("memoria non misurabile")); const p = piano || { ctx: o.ctx, ...cacheUnica(m, o.ctx, o.vision, vram, w) }; if (!p.intero && p.cache < 500) throw manca(p.cache);
    return [...a, ...opzioni(m, o.ctx, p.ub, p.intero ? 0 : p.cache, piano), ...(piano?.bozze ? conBozze(m) : []), ...(p.intero ? [] : fili)];
  }
  // Con la memoria unica la RAM è la stessa: se il modello non ci sta tutto, la scelta automatica lo riverserebbe nello swap (misurato con Gemma 4 26B su 8 GB: 7 GB).
  // Lì la cache degli esperti si calcola qui, con il contesto a 8 bit: ogni MB dato al contesto è un esperto in più da leggere dal disco.
  const stretto = !!(unica && m.moe && w && vram && w.rest + w.experts + kvMB(w, o.ctx) + MARGIN + 400 > vram), qui = !!m.moe && (m.engram || stretto);
  const small = o.ctx > 32768 || own && !!m.moe && (OWN[tipo(m)] ? !!OWN[tipo(m)].kv8 : !!w && suDisco(w)) || !own && stretto && !m.engram; if (small) { const t = own && o.ctx > GRANDE ? "q4_0" : "q8_0"; a.push("-ctk", t, "-ctv", t); }
  // Modelli con tabella n-gram (Qwen4): resta su disco e se ne leggono solo le righe richieste.
  if (m.engram) a.push("--lazy-mode", "on", "-ot", "per_layer_token_embd=CPU");
  if (own) {
    if (!w || !vram) throw new Error(tr("VRAM non misurabile"));
    if (interi(m)) {
      const r = intero(m, o.ctx, vram, w); if (!r) throw new Error(tr("VRAM insufficiente: chiudi i programmi che usano la scheda (browser, giochi) e riprova"));
      return [...a.filter((x, i) => !/^-ct[kv]$/.test(x) && !/^-ct[kv]$/.test(a[i - 1] || "")), "-ngl", "99", "-ctk", "q8_0", "-ctv", "q8_0", "-fa", "on", "-ub", r.cpu ? "512" : "256", "-b", r.cpu ? "512" : "256", "--ctx-checkpoints", "2",
        // Le immagini le legge il processore: 1 GB di VRAM serve di più al modello, che lavora a ogni parola.
        ...(o.vision ? ["--no-mmproj-offload"] : []), ...(r.cpu ? ["--n-cpu-ffn", String(r.cpu), "-t", String(Math.max(2, Math.min(16, cores - 4)))] : []), ...(r.mtp ? ["--spec-type", "draft-mtp", "--spec-draft-n-max", "3"] : [])];
    }
    if (!m.moe && !gira(m, vram)) {
      const r = disponiDenso(m, o.ctx, o.vision, vram, w); if (!r) throw new Error(tr("VRAM insufficiente: chiudi i programmi che usano la scheda (browser, giochi) e riprova"));
      return [...a.filter((x, i) => !/^-ct[kv]$/.test(x) && !/^-ct[kv]$/.test(a[i - 1] || "")), "-ngl", "99", ...(r.otto ? ["-ctk", "q8_0", "-ctv", "q8_0"] : []), "-ub", String(r.bozze || 512), "-b", String(r.bozze || (r.cpu ? 512 : 2048)), ...(r.foto ? ["--no-mmproj-offload"] : []), ...(r.cpu ? ["--n-cpu-ffn", String(r.cpu), ...fili] : []), ...(r.bozze ? ["--spec-type", "draft-mtp", "--spec-draft-n-max", "3"] : [])];
    }
    if (!m.moe) {
      const mb = fissi(m, o.ctx, vram, w), kv = (d: string) => ["-ctk" + d, "q8_0", "-ctv" + d, "q8_0"]; if (mb < 300) throw new Error(tr`VRAM insufficiente: ne servono altri ${300 - mb} MB`);
      return [...a.filter((x, i) => !/^-ct[kv]$/.test(x) && !/^-ct[kv]$/.test(a[i - 1] || "")), "-ngl", "99", "--giostra", String(mb), "-md", m.bozza!, "-ngld", "99", "--spec-type", "draft-tree", "--spec-draft-n-max", String(giro(m).nodi),
        ...kv(""), ...(/dflash/i.test(m.bozza!) ? [] : kv("d")), "-fa", "on", "-ub", "1024", "-b", "1024", "--ctx-checkpoints", "2"];
    }
    const { ub, cache, intero: pieno, foto } = ownCache(m, o.ctx, o.vision, vram, w, false), minima = pocaCache(m, o.ctx); if (pieno) return [...a, "-ngl", "99", "-ub", String(ub), "-b", String(ub)]; if (cache < minima) throw manca(cache + 500 - minima);
    return [...a, ...(foto ? ["--no-mmproj-offload"] : []), "-ngl", "99", "-cmoe", "--moe-cache-mib", String(cache), "-ub", String(ub), "-b", String(ub), ...fili];
  }
  // Modelli a esperti più grandi della VRAM: gli esperti stanno in RAM e quelli usati spesso in una cache sulla scheda.
  if (m.moe && !(qui && w && vram)) a.push("--moe-cache-fit", "--fit-target", o.vision ? "2100" : "900");
  // Con Qwen4 la scelta automatica rinuncia alla cache e legge 10 volte più lentamente: i valori si calcolano qui.
  if (qui && w && vram) {
    const base = w.rest + kvMB(w, o.ctx, 4096, small) + MARGIN + (o.vision ? 1100 : 0);
    // Con la memoria unica un blocco grande toglierebbe posto agli esperti, che lì si leggono dal disco.
    const n = a.length; for (const [ub, buf] of unica ? [[2048, 650], [1024, 400]] : [[4096, 1150], [2048, 650], [1024, 400]]) {
      const cache = Math.floor(vram - base - buf); if (cache < 1000 && ub > 1024) continue;
      if (cache >= 500) a.push("-ngl", "99", "-cmoe", ...(unica ? ["-nr"] : []), "--moe-cache-mib", String(cache), "-ub", String(ub), "-b", String(ub), ...fili);
      break;
    }
    if (a.length === n) a.push("-cmoe", ...(unica ? ["-nr"] : [])); // neanche una cache minima: esperti sulla CPU, più lento ma parte
  }
  return a;
}

const leggiRegistro = () => { try { return fs.readFileSync(path.join(DIRS.logs, "motore.log"), "utf8"); } catch { return ""; } };
/** Il motore tiene in RAM le parti del modello che non stanno nella scheda. Se altri programmi l'hanno occupata le legge dal disco a ogni parola: funziona, ma molto più piano, e chi non lo sa pensa che Vertex sia rotto. */
export function pocaRam(registro: string, libera: number, totale: number): string | undefined {
  const m = /store_extra: (\d+) MiB of experts in RAM, (\d+) MiB only in the file/.exec(registro), tutto = /they stay in the mapped file/.test(registro); if (libera > totale * .52 || !tutto && !(m && +m[2] > 700)) return;
  const rimedio = tr("Chiudi i programmi che non usi, di solito il browser con molte schede, poi libera la memoria (impostazioni, o /libera nel terminale) e scrivi di nuovo."), gb = decFisso(libera);
  return (tutto ? tr`C'è poca RAM libera (${gb} GB): il modello legge dal disco a ogni parola e sarà molto più lento, anche otto volte.` : tr`C'è poca RAM libera (${gb} GB): ${decFisso(+m![2] / 1024)} GB del modello restano sul disco e sarà più lento.`) + " " + rimedio;
}
/** Modelli che su questo Mac hanno finito la memoria grafica mentre lavoravano, perché un altro programma ne ha presa: per un quarto d'ora si usa un piano che ne occupa meno. Per un'ora, se a non starci più erano gli altri programmi. */
const stretti = new Map<string, { mb: number; fino: number }>(), tettoDi = (id: string) => { const x = stretti.get(id); return x && x.fino > Date.now() ? x.mb : Infinity; };
/** Quanto vale un piano: 3 tutto in memoria con le bozze, 2 con le bozze e pochi strati dal disco, 1 tutto in memoria, 0 in parte dal disco. Su un M4 da 16 GB Qwen4 scrive a 59, 46, 38 e 22-30 token/s. */
export const rango = (p: Pick<Piano, "intero" | "bozze">) => p.bozze ? p.intero ? 3 : 2 : p.intero ? 1 : 0;
export async function openLlama(o: Open): Promise<Backend> {
  const key = crypto.randomBytes(24).toString("hex"), scheda = await sistema.scheda(), tetto = tettoDi(o.model.id), free = Math.min(scheda?.libera || 0, tetto) || undefined, insieme = Math.max(o.agenti || 0, loadSettings().agenti), intera = Math.min((scheda?.intera || 0) - (insieme > 1 ? insieme * 100 : 0), tetto), // ogni agente ha la sua memoria di lavoro
    list = enginesFor(o.model, sistema.ostacoli(scheda).length ? undefined : free); let w: Weights | undefined; try { w = weigh(o.model); } catch {}
  let riserva = false, date = 0; while (list.length > 1 && fermato(o.model.id, list[0].label)) { list.shift(); riserva = true; }
  let l = list[0]; if (!l) { const j = jobs.get("motore"); throw new Error(j?.state === "scarico" ? tr`Il motore si sta ancora scaricando (${Math.floor(j.done / j.total * 100)}%): riprova fra poco.` : tr("Manca il motore: installalo dalla pagina Modelli o con  vertex motore installa")); }
  // Un modello denso molto più grande della memoria comune non è lento: blocca il computer. Meglio dirlo prima di caricarlo.
  const totale = os.totalmem() / 2 ** 20; if (sistema.unificata && !o.model.moe && w && w.rest + kvMB(w, 8192) + 400 > totale * .75) throw new Error(TROPPO(w.rest + kvMB(w, 8192) + 400, free || totale / 2));
  const chiesta = o.ctx, scelta = chiesta && Math.max(chiesta, loadSettings().ctx); let piano: Piano | undefined, normale = 0, ampia = 0, persa = false, provati = Infinity, veloce = !!scheda?.bozze && insieme <= 1; const serve = chiesta ? 0 : o.serve || 0; // normale: la finestra automatica prima di allargarla. ampia: quella che si avrebbe senza bozze, se è di più. persa: allargandola si è rinunciato alle bozze. veloce: le bozze qui convengono, e a scrivere è uno solo. provati: token per cui, su un Mac, allargarla non è bastato. scelta: senza il tetto del modello, com'è nelle impostazioni
  /** Il piano per tanti token su un Mac con questa memoria. mem: quella di solito libera. tutta: quella per un modello che ci sta intero. */
  const trova = async (mem: number, tutta: number, serve: number, vista = o.vision, svelto = veloce) => {
      const stima: Stima = (...x) => stimaDi(l.exe, o.model)(...x), con = (c: number, bozze = svelto) => pianifica(o.model, w!, mem, c, vista, stima, Math.max(0, tutta), bozze, !!scheda?.bozze), prima = await con(chiesta), normale = prima.ctx; let piano = prima, provati = Infinity;
      const senza = prima.bozze && !chiesta ? await con(0, false).catch(() => undefined) : undefined; let ampia = senza && senza.ctx > normale ? senza.ctx : 0;
      // Fin dove si arriva senza rinunciare alle bozze. Oltre, la chat si riassume.
      if (senza) for (const c of FINESTRE.filter(c => c > Math.max(normale, ampia) && c <= AMPIA && c <= (o.model.ctxTrain || 0))) if ((await con(c).catch(() => undefined))?.bozze) { ampia = c; break; }
      if (serve > utile(normale)) { const sta = (c: number) => c > normale && c <= (o.model.ctxTrain || normale), c = gradino(serve, sta); let p: Piano | undefined;
        // Con le bozze: subito quella da 32768, poi quella da 65536, così una chat che cresce si ricarica poche volte. Se non ci stanno, la prima che basta.
        if (prima.bozze) for (const c of [...new Set([PIENA, 65536, ...GRADINI].filter(c => sta(c) && utile(c) >= serve))].slice(0, 3)) { p = await con(c).catch(() => undefined); if (p?.bozze) break; }
        if (c && !p?.bozze) p = ampia > c ? senza : await con(c, false).catch(() => undefined); if (p && p.ctx > normale) piano = p; else provati = serve; }
      return { piano, normale, ampia, provati, persa: !!prima.bozze && !piano.bozze };
  };
  let tolti = 0; const scegli = async (less = 0) => {
    piano = undefined; if (l.own && sistema.unificata && free && w) { ({ piano, normale, ampia, provati, persa } = await trova(free - less, intera - less, serve)); o = { ...o, ctx: piano.ctx }; }
    else if (chiesta) o = { ...o, ctx: riduci(o.model, chiesta, o.vision, free && free - less, w, !!l.own) };
    else { normale = l.own && free && w ? ownCtx(o.model, free - less, w, o.vision) : Math.min(sistema.finestraMax, l.semplice && !sistema.unificata ? 32768 : Infinity, autoCtx(o.model, free, w, o.vision)); o = { ...o, ctx: Math.min(l.own ? Infinity : Math.max(normale, sistema.finestraMax), allarga(o.model, normale, serve, o.vision, free && free - less, w, !!l.own)) }; }
    tolti = less;
  };
  const annota = (e: unknown, n?: Exe) => registra(`${l.label} non parte con ${o.model.id}${n ? `, passo a ${n.label}` : ""}: ${(e as Error).message}`), passa = (n: Exe, e: unknown) => { annota(e, n); ripiego = !!(l.own || l.semplice) && !n.semplice; l = n; }; let ripiego = false; // ripiego: il nostro non parte, si usa l'ufficiale
  // Un modello mai misurato: prima di scegliere si chiede al motore quanta memoria gli serve. Se non lo sa valgono i numeri prudenti.
  const ignoto = !!(l.own && !sistema.unificata && free && w && nuovo(o.model, free));
  if (ignoto && !CONTI.has(o.model.path)) { const c = await chiedi(l.exe, o.model, suDisco(w!), suDisco(w!) ? DISCO : {}, o.signal).catch(() => undefined); o.signal?.throwIfAborted(); if (c) CONTI.set(o.model.path, c); registra(`${o.model.id} non è fra i modelli misurati: ${c ? "conto della memoria fatto dal motore" : "il motore non sa fare il conto, uso i numeri prudenti"}`); }
  // Se il motore nostro non sa stimare un modello insolito si usa quello ufficiale. Se il modello non ci sta, invece, non ci starebbe nemmeno lì.
  // Con il limite messo dopo che la memoria grafica era finita un modello non deve diventare "troppo grande": senza, magari adesso ci sta.
  try { await scegli(); } catch (e) { if ((e as any).troppo && stretti.delete(o.model.id)) return openLlama(o); if (!list[1] || (e as any).troppo && o.model.moe) throw e; passa(list[1], e); await scegli(); }
  let proc!: Awaited<ReturnType<typeof launch>>, url = "", http!: ReturnType<typeof client>;
  // Gli esperti che non stanno in RAM si leggono dal disco senza passare dalla cache di Windows: stessa velocità quando la RAM
  // è libera, e nessun crollo quando altri programmi la occupano (misurato con 6,6 GB liberi: 24-31 token/s contro cali fino a 5).
  const base = { ...process.env, ...scheda?.env, LLAMA_API_KEY: key, ...(o.model.engram || (sistema.unificata && o.model.moe) ? { LLAMA_MOE_CACHE_DIRECT_IO: "1" } : {}) };
  // Il motore nostro impara quali esperti usa il modello e la volta dopo parte già pronto.
  const profile = path.join(DIRS.data, "profili", o.model.id.replace(/[^\w.-]+/g, "-") + ".bin");
  // Chi installa oggi non ha ancora un profilo: si parte da quello fatto da noi con testi qualunque, che poi si adatta all'uso. Il motore per Mac non usa ancora i profili.
  const seme = path.join(import.meta.dirname, "..", "..", "motore", "profili", path.basename(profile)); if (l.own && !sistema.unificata && !fs.existsSync(profile) && fs.existsSync(seme)) { fs.mkdirSync(path.dirname(profile), { recursive: true }); fs.copyFileSync(seme, profile); }
  // Con gli agenti accesi il motore tiene più conversazioni insieme, tutte nella stessa finestra. Da solo ne tiene una: è la più veloce, e le richieste restano identiche.
  // Qwen4 i posti li ha sempre: misurato, da solo scrive uguale (72-74 token/s) e le stesse parole, costano 250 MB di scheda, e al primo agente non si ricarica nulla.
  // Con il motore ufficiale invece i posti in più costano: 26 token/s contro 52, letti 610 al secondo contro 880. Lì si aprono solo se servono.
  let posti = 1; const postiCon = (n: number, less = 0) => 1 + agentiInsieme(o.model, n, o.ctx, { unica: sistema.unificata, giostra: !!l.own && gira(o.model, free || 0), intero: !!(w && free) && (l.own && interi(o.model) ? intero(o.model, o.ctx, free - less, w)?.cpu === 0 : w.rest + (o.model.moe ? w.experts : 0) + kvMB(w, o.ctx) + 900 <= free - less) });
  // Se la VRAM non basta (un altro programma l'ha occupata nel frattempo) si riprova con una cache più piccola, poi con l'altro motore.
  const ramPrima = os.freemem() / 2 ** 30;
  for (let less = 0; ; less += 900) {
    const nostro = { ...base, VERTEX_STORE: "1", VERTEX_PROFILE: profile, VERTEX_RITMO: RITMO }, solo = { VERTEX_SOLO_TESTO: "1" }, testo = o.vision ? {} : solo;
    const env: NodeJS.ProcessEnv = !l.own ? base : sistema.unificata ? nostro : interi(o.model) ? { ...base, ...testo } : !o.model.moe ? !gira(o.model, free || 0) ? { ...base, ...testo } : { ...base, ...solo, VERTEX_GIOSTRA: "1", GGML_OP_OFFLOAD_MIN_BATCH: "1" }
      // RAM che deve restare dopo aver riempito lo scaffale: leggendo, il driver ne prende altri 470 MB e i punti di ritorno 250. Le immagini, che qui legge il processore, un giga in più: con 800 ne restavano 100.
      : { ...(o.ctx > GRANDE ? { VERTEX_SHELF_MARGIN_MIB: process.env.VERTEX_SHELF_MARGIN_MIB || (o.vision ? "2000" : "1000") } : {}), ...nostro, ...testo, ...(OWN[tipo(o.model)] ? OWN[tipo(o.model)].env : w && suDisco(w) ? DISCO : {}), ...(free && w ? { VERTEX_AHEAD: String(ownCache(o.model, o.ctx, o.vision, free - less, w).ahead) } : {}) };
    if (l.own) { fs.mkdirSync(path.dirname(profile), { recursive: true }); fs.writeFileSync(RITMO, String(loadSettings().ritmo)); }
    if (piano?.leggera) env.VERTEX_BOZZA_LEGGERA = "1"; if (piano?.vaglio) env.VERTEX_VAGLIO = "1"; if (piano && scheda?.bozze && UNICA[o.model.arch || ""]?.bozze) env.VERTEX_RIPRENDI = RIPRENDI; if (piano?.bozze) Object.assign(env, ambienteBozze(o.model));
    posti = postiCon(o.agenti || (l.own && INSIEME[tipo(o.model)] ? loadSettings().agenti || -1 : 0), less); const port = await freePort(); url = "http://127.0.0.1:" + port; http = client(url, key);
    try {
      const chi = l; proc = await launch({ exe: l.exe, url, onExit: esito => { segnaCaduta(o.model.id, chi.label, !!(chi.own || chi.semplice), esito); o.onExit(esito); }, signal: o.signal, env,
        args: [...llamaArgs({ ...o, posti }, free && free - less, w, undefined, l.own, undefined, piano), "--host", "127.0.0.1", "--port", String(port), "--cors-origins", "localhost", "--slot-save-path", DIRS.kv, ...loadSettings().extraArgs] }); break;
    } catch (e) {
      if (o.signal?.aborted) throw e;
      if (piano?.bozze) { annota(e); veloce = false; less = -900; await scegli(); continue; } // prima si prova a rinunciare alle bozze
      if (free && (o.model.moe || l.own) && less < (l.own ? 900 : 1800) && (!(piano || chiesta || interi(o.model) || ignoto || o.ctx > normale) || await scegli(less + 900).then(() => true, () => false))) continue;
      const next = list[list.indexOf(l) + 1]; if (!next) { annota(e); const via = mancanti(); if (via.length) throw new Error(tr`Il motore non parte. ${GUASTO(via)} Per rimetterli: pagina Modelli, Ripara, oppure  vertex motore installa`); throw e; }
      passa(next, e); less = -900; await scegli();
    }
  }
  const fatto = piano, molti = posti > 1, props = await http.json("/props").catch(() => ({})), levels: string[] = props.chat_template_caps?.reasoning_effort_levels || [], effort = levels.length > 0;
  // Alcuni template rifiutano certe combinazioni: si provano senza generare nulla e si tiene la prima accettata.
  const thinking: any = {}; for (const e of ["minimo", "normale", "alto"] as Effort[]) for (const x of thinkingOptions(e, { levels, effort })) { thinking[e] = x; if (await http.json("/apply-template", { messages: [{ role: "user", content: "a" }], ...x }).then(() => true, () => false)) break; }
  return {
    base: chiesta ? undefined : normale, ...(ampia > o.ctx ? { ampia } : {}), ...(persa ? { persa } : {}), perServire: chiesta ? undefined : t => l.own && sistema.unificata ? t >= provati ? o.ctx : gradino(t, c => c <= (o.model.ctxTrain || o.ctx)) || o.ctx : Math.min(l.own ? Infinity : Math.max(normale, sistema.finestraMax), allarga(o.model, normale, t, o.vision, free && free - tolti, w, !!l.own)),
    lento: ripiego ? tr("Con questo modello il motore di Vertex non parte: uso quello di riserva (llama.cpp ufficiale), di solito più lento. Il motivo è nel registro, vertex.log.") : riserva ? tr("Con questo modello il motore di Vertex si è chiuso due volte di fila: per un giorno uso quello di riserva, circa tre volte più lento. Per riprovare subito: pagina Modelli, accanto al modello, Riprova.") : scelta > o.ctx ? tr`La finestra di ${scelta.toLocaleString(locale())} token scelta nelle impostazioni è troppo ampia per questo modello su questo computer: uso ${o.ctx.toLocaleString(locale())}. Con "Automatica" la sceglie sempre Vertex.` : !chiesta && o.ctx > normale ? tr`Per leggere tutto il documento ho allargato la finestra da ${normale.toLocaleString(locale())} a ${o.ctx.toLocaleString(locale())} token.` + (o.ctx > GRANDE ? " " + tr("Con una finestra così ampia le prestazioni potrebbero scendere.") : "") : l.own && !sistema.unificata && o.model.moe ? pocaRam(leggiRegistro(), ramPrima, os.totalmem() / 2 ** 30) : undefined,
    label: l.label, piano: fatto && (() => fatto.intero ? tr`tutto in memoria, blocchi da ${fatto.ub}` + (fatto.bozze ? ", " + tr("con le bozze") : "") : tr`${Math.round(fatto.cache / w!.experts * 100)}% degli esperti in memoria (${fatto.cache} MB), blocchi da ${fatto.ub}` + (fatto.bozze ? ", " + tr("con le bozze") : "") + (fatto.strati ? ", " + tr`dal disco solo i primi ${fatto.strati} strati` : "")),
    otto: !!fatto && (!!fatto.otto || o.ctx > 32768), ...(fatto ? { traduce: true } : {}), ...(fatto && scheda?.intera ? { pressato: () => sistema.graficaPiena(fatto.intero || fatto.bozze ? 60 : 250), ...(fatto.intero || fatto.bozze ? { rientri: sistema.rientri } : {}), // letto in parte dal disco rallenta prima di toccare il limite
      ...(rango(fatto) < (scheda.bozze && haBozze(o.model, w) ? 3 : 1) ? { migliora: async (serve: number, vista: boolean, agenti: number) => { const s = await sistema.scheda(fatto.mb), t = tettoDi(o.model.id), quanti = agenti ? insieme : loadSettings().agenti; if (!s?.intera) return false; const x = (await trova(Math.min(s.libera, t), Math.min(s.intera - (quanti > 1 ? quanti * 100 : 0) - 200, t), chiesta ? 0 : serve, vista && o.vision, !!s.bozze && quanti <= 1)).piano, si = rango(x) > rango(fatto); if (si) registra(`${o.model.id}: c'è posto per un piano più veloce, riapro il modello`); return si; } } : {}) } : {}),
    ...(fatto?.mb ? { stringi: (affanno?: boolean) => { stretti.set(o.model.id, { mb: Math.min(fatto.mb!, tetto) - (affanno ? 2000 : fatto.bozze ? 300 : 800), fino: Date.now() + (affanno ? 3600e3 : 900e3) }); registra(`${o.model.id}: ${affanno ? "gli altri programmi non hanno più memoria" : "memoria grafica finita"} con un piano da ${Math.round(fatto.mb!)} MB, per un po' ne uso uno più piccolo`); } } : {}), ctx: props.default_generation_settings?.n_ctx || o.ctx, ...proc,
    stop: () => { if (proc.alive()) dimenticaCadute(o.model.id, l.label); return proc.stop(); },
    caps: { slots: true, tokenize: true, grammar: true, levels, effort, resize: false }, thinking, posti, postiCon,
    ...(molti ? { libera: async (k: number) => { await http.json(`/slots/${k}?action=erase`, {}, AbortSignal.timeout(20000)); } } : {}),
    // Dieci risposte finite bene: la caduta di prima era un caso, e la prossima non è "di fila".
    chat: (b, s) => { if (++date === 11) dimenticaCadute(o.model.id, l.label); return http.raw("/v1/chat/completions", b, s); },
    count: async t => (await http.json("/tokenize", { content: t })).tokens.length,
    // Legge in anticipo la parte già nota della prossima richiesta, senza generare nulla.
    warm: async (body, head, s) => {
      const T = ["\u2766a", "\u2767b"].map(x => http.json("/apply-template", { ...body, messages: [...body.messages, { role: "user", content: head + x }] }, s)), [x, y] = (await Promise.all(T)).map(r => String(r.prompt));
      let i = 0; while (i < x.length && x[i] === y[i]) i++; if (i < 50) return { letti: 0, tutti: 0 };
      // A pezzi, con l'avanzamento: una risposta unica che tarda più di 5 minuti la chiude Node, e su un portatile un testo lungo li richiede.
      const r = await http.raw("/completion", { prompt: x.slice(0, i), n_predict: 0, cache_prompt: true, stream: true, return_progress: true, ...(molti ? { id_slot: 0 } : {}) }, s), t = await r.text(); if (!r.ok) throw new Error(errorText(t, r.status));
      const j = JSON.parse(t.split("\n").filter(l => l.startsWith("data: {")).at(-1)?.slice(6) || "{}"); if (j.error) throw new Error(errorText(JSON.stringify(j), 500)); const letti = j.timings?.prompt_n ?? j.tokens_evaluated ?? 0; return { letti, tutti: letti + (j.timings?.cache_n || 0) };
    },
    save: async f => { await http.json("/slots/0?action=save", { filename: f }, AbortSignal.timeout(60000)); },
    restore: async f => (await http.json("/slots/0?action=restore", { filename: f }, AbortSignal.timeout(60000)))?.n_restored || 0,
  };
}
