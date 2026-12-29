// Quanta memoria dare a cosa quando processore e scheda la condividono (Mac). Qui i livelli sono due, memoria e disco: gli esperti
// che non stanno in memoria si leggono dal disco in anticipo. Per le schede con memoria propria: OWN in llama.ts.
import { kvMB, type Weights } from "../models.ts";
import type { Open } from "./types.ts";

interface Regola { ub: [ub: number, mb: number][]; ctx: number; image: number; min: number; provati: number }
/** Misurate su un M2 da 8 GB. ub: blocco di lettura e MB che servono oltre a pesi, contesto ed esperti; Inkling a blocchi da 1024 legge solo il 9% più in fretta.
 *  provati: MB di esperti del file misurato. Versioni più pesanti e fratelli maggiori seguono la stima del motore, vedi piano.ts.
 *  min: MB di esperti sotto i quali la finestra da 32768 costerebbe troppa velocità. Qwen4 da 1400 a 900 perde il 5% in scrittura, Inkling da 1700 a 1200 il 17%. */
export const UNICA: Record<string, Regola> = {
  qwen4exp: { ub: [[2048, 640], [1024, 340]], ctx: 131072, image: 1140, min: 900, provati: 9312 },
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
/** La finestra che basta: da qui in su, tutto il modello in memoria vale più di una finestra ancora più grande. */
export const PIENA = 32768;
/** Finestra automatica. Fino a 32768 basta poca cache; oltre, la memoria deve abbondare. */
export function ctxUnica(m: M, mem: number, w: Weights, vision = false): number {
  const t = UNICA[m.arch || ""], top = Math.min(t.ctx, m.ctxTrain || 32768);
  const l = [131072, 98304, 65536, 49152, PIENA].filter(c => c <= top); return l.find(c => cacheUnica(m, c, vision, mem, w).intero) || l.find(c => cacheUnica(m, c, vision, mem, w).cache >= (c > 32768 ? w.experts / 2 : t.min)) || Math.min(top, 16384);
}
/** Punti di ritorno tenuti dal motore. Pesano fino a 164 MB l'uno: sotto i 24 GB bastano l'inizio e la fine dell'ultima domanda. */
export const puntiUnica = (mem = 0) => mem < 14000 ? 2 : 4;
