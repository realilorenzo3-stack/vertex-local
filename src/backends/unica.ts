// Quanta memoria dare a cosa quando processore e scheda la condividono (Mac). Qui i livelli sono due, memoria e disco: gli esperti
// che non stanno in memoria si leggono dal disco in anticipo. Per le schede con memoria propria: OWN in llama.ts.
import { kvMB, type Weights } from "../models.ts";
import type { Open } from "./types.ts";

interface Regola { ub: [ub: number, mb: number][]; ctx: number; image: number; min: number; provati: number; misto?: number; bozze?: boolean; vaglio?: boolean }
/** Misurate su un M2 da 8 GB. ub: blocco di lettura e MB che servono oltre a pesi, contesto ed esperti; Inkling a blocchi da 1024 legge solo il 9% più in fretta.
 *  provati: MB di esperti del file misurato. Versioni più pesanti e fratelli maggiori seguono la stima del motore, vedi piano.ts.
 *  min: MB di esperti sotto i quali la finestra da 32768 costerebbe troppa velocità. Qwen4 da 1400 a 900 perde il 5% in scrittura, Inkling da 1700 a 1200 il 17%.
 *  misto: vedi misto(). La quota di esperti che negli strati letti dal disco conviene tenere pronta. Senza, il modello non ci guadagna (Gemma 4 26B su 16 GB: 18 token/s invece di 23).
 *  bozze: con tutto il modello in memoria conviene che il suo ultimo strato proponga le parole dopo, e che gli altri le verifichino insieme. Le parole restano le stesse.
 *  vaglio: il motore sa scegliere le parole in gara con una copia a 2 bit della matrice del vocabolario (vedi Piano). */
export const UNICA: Record<string, Regola> = {
  qwen4exp: { ub: [[2048, 640], [1024, 340]], ctx: 131072, image: 1140, min: 900, provati: 9312, misto: .36, bozze: true, vaglio: true },
  inkling2_loop: { ub: [[1024, 520], [512, 400]], ctx: 65536, image: 730, min: 1700, provati: 7523 },
};
type M = Pick<Open["model"], "arch" | "ctxTrain">;
/** Esperti da tenere in memoria e blocco di lettura. Il margine per il sistema è già tolto da sistema.scheda. intero: ci sta tutto, la cache non serve e il calcolo non si ferma a ogni strato. */
export function cacheUnica(m: M, ctx: number, vision: boolean, mem: number, w: Weights): { ub: number; cache: number; intero: boolean } {
  // I blocchi da 2048 leggono il 7% più in fretta ma tolgono 300 MB: solo dove la memoria abbonda.
  const t = UNICA[m.arch || ""], left = ([ub, mb]: [number, number]) => mem - w.rest - kvMB(w, ctx, ub) - (vision ? t.image : 0) - mb, x = t.ub.find(x => left(x) >= 3000) || t.ub.at(-1)!;
  // Con 560 MB di esperti Qwen4 scrive ancora a 13 token/s: per arrivarci (Mac da 8 GB con le immagini) si supera la stima prudente di 300 MB al massimo.
  return { ub: x[0], cache: Math.floor(Math.min(Math.max(left(x), Math.min(560, left(x) + 300)), w.experts)), intero: left(x) >= w.experts + 300 };
}
/** Una via di mezzo fra tutto in memoria e tutto dal disco. Ogni strato con gli esperti sul disco ferma la scheda per 0,4 ms anche quando li trova già pronti, e Qwen4 di strati ne ha 40:
 *  se la memoria ne tiene più di metà, conviene lasciarne fissi quanti più strati possibile e leggere dal disco solo per i primi. Stessa memoria e stesse parole, misurato su un M4 da 16 GB:
 *  con 7950 MB 29 token/s invece di 18, con 6000 26 invece di 22, con 5350 23 invece di 21, con 4000 uguale. Gli strati fissi occupano fino a 590 MB più del conto: senza toglierli, con un altro programma che usava la grafica si scendeva a 10 token/s.
 *  Restituisce i MB di esperti in memoria, quanti strati leggono dal disco e i MB di quelli fissi. */
export function misto(m: Pick<M, "arch">, w: Weights, cache: number): { cache: number; strati: number; fissi: number } | undefined {
  const f = UNICA[m.arch || ""]?.misto, tutti = w.experts - (w.fuori || 0); cache -= 500; if (!f || !w.strati || cache < tutti / 2) return;
  // Sotto i 500 MB la cache non lavora: se manca poco si lasciano sul disco uno o due strati in più.
  const uno = tutti / w.strati, strati = Math.max(1, Math.ceil((tutti - cache) / uno / (1 - f)), Math.ceil(w.strati - (cache - 500) / uno)); return strati < w.strati ? { cache, strati, fissi: Math.floor(uno * (w.strati - strati)) } : undefined;
}
/** La finestra che basta: da qui in su, tutto il modello in memoria vale più di una finestra ancora più grande. */
export const PIENA = 32768;
/** Fin dove una chat può allargare la finestra da sola, se le bozze restano; oltre si riassume. Qwen4 su un M4 da 16 GB, codice e prosa: a 98304 46 e 37 token/s, con 28.000 token nella chat 44 e 33. A 131072 si scende a 37 e 24. */
export const AMPIA = 98304;
/** Finestra automatica. Fino a 32768 basta poca cache; oltre, la memoria deve abbondare. Con la via di mezzo ogni esperto in memoria rende di più: la finestra cresce solo se ne restano quasi due terzi, e fino a 65536 (27 token/s, 24 con 131072): se serve di più si allarga da sola. */
export function ctxUnica(m: M, mem: number, w: Weights, vision = false): number {
  const t = UNICA[m.arch || ""], top = Math.min(t.ctx, m.ctxTrain || 32768);
  const l = [131072, 98304, 65536, 49152, PIENA].filter(c => c <= top); return l.find(c => cacheUnica(m, c, vision, mem, w).intero) || (t.misto && w.strati ? l.find(c => c <= 65536 && cacheUnica(m, c, vision, mem, w).cache >= w.experts * .64) : 0) || l.find(c => cacheUnica(m, c, vision, mem, w).cache >= (c > 32768 ? w.experts / 2 : t.min)) || Math.min(top, 16384);
}
/** Punti di ritorno tenuti dal motore. Pesano fino a 164 MB l'uno: sotto i 24 GB bastano l'inizio e la fine dell'ultima domanda. */
export const puntiUnica = (mem = 0) => mem < 14000 ? 2 : 4;
