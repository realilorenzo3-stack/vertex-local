// Contratto unico per tutti i motori. Un motore nuovo = un file che restituisce un Backend.
import type { Effort } from "../config.ts";
import type { Model } from "../models.ts";
import { tr } from "../lingua.ts";

export interface Caps {
  slots: boolean;        // salva e ripristina la memoria KV: ripresa delle chat e punti di ritorno
  tokenize: boolean;     // conteggio esatto dei token
  grammar: boolean;      // vincoli sulla risposta (JSON schema / GBNF)
  levels: string[];      // livelli di ragionamento accettati
  effort: boolean;       // accetta reasoning_effort
  resize: boolean;       // il limite di contesto si può abbassare senza ricaricare
}
export interface Backend {
  label: string;
  ctx: number;                                  // finestra reale
  caps: Caps;
  piano?(): string;                             // che cosa sta in memoria, per la diagnosi
  base?: number;                                // la finestra automatica senza documenti lunghi, se questa è stata allargata per farceli stare
  ampia?: number;                               // la finestra che si aprirebbe rinunciando alle bozze: ci si passa quando la chat non sta più in questa
  persa?: boolean;                              // per far stare la chat si è rinunciato alle bozze: quando non serve più si torna a "base"
  perServire?(token: number): number;           // la finestra che si aprirebbe per tanti token: serve a sapere se vale la pena ricaricare
  otto?: boolean;                               // tiene la memoria della chat a 8 bit: quella salvata da un motore a 16 non la sa rileggere, se non la traduce
  traduce?: boolean;                            // riprende anche una chat salvata nell'altro formato: su un Mac il motore nostro, dal 6
  stringi?(affanno?: boolean): void;            // la memoria grafica è finita mentre lavorava: la prossima volta si apre con un piano che ne occupa meno. affanno: a non starci più sono gli altri programmi, serve molto più posto
  pressato?(): Promise<boolean>;                // la memoria grafica è al limite: meglio passare a quel piano prima di cominciare
  rientri?(): Promise<number>;                  // MB che gli altri programmi hanno ripreso dal disco: vedi Sistema. Solo dove il modello può lasciare loro del posto
  migliora?(serve: number, vista: boolean, agenti: number): Promise<boolean>; // è aperto in un piano ridotto, perché mancava memoria o per immagini o agenti che non servono più: adesso, per tanti token, ce n'è uno più veloce?
  lento?: string;                               // perché qui sarà più lento o la finestra più piccola, da dire all'utente
  modelName?: string;                           // nome da mettere nella richiesta, se il server lo pretende
  thinking?: Record<Effort, object>;            // opzioni di ragionamento provate sul modello all'avvio
  alive(): boolean;
  finito?(ms: number): Promise<boolean>;        // aspetta che il processo sia davvero finito: la connessione cade prima
  chat(body: any, signal?: AbortSignal): Promise<Response>;
  count?(text: string): Promise<number>;
  warm?(body: any, head: string, signal?: AbortSignal): Promise<{ letti: number; tutti: number }>; // prelettura: token letti adesso, e quanti ne occupa la chat
  save?(file: string): Promise<void>;
  restore?(file: string): Promise<number>;     // quanti token sono tornati in memoria
  posti?: number;                               // conversazioni in memoria insieme: la chat, più una per agente. Dividono la stessa finestra
  postiCon?(agenti: number): number;            // quanti ne avrebbe con questa scelta: serve a sapere se vale la pena ricaricare
  libera?(posto: number): Promise<void>;        // svuota il posto di un agente che ha finito
  separate?: boolean;                           // un server esterno: ogni richiesta ha la sua finestra intera, e quante insieme lo dice l'utente
  stop(): Promise<void>;
  kill(): void;                                 // uscita immediata del programma
}
export interface Open { model: Model; ctx: number; vision: boolean; onExit: (esito?: number | string | null) => void; signal?: AbortSignal; /** Agenti che devono poter lavorare insieme: 0 nessuno, -1 quanti conviene, altrimenti il numero scelto dall'utente. */ agenti?: number; /** Con la finestra automatica: token che devono starci, perché un documento entri intero. */ serve?: number }

/** Il nome di un motore come si mostra. Dentro Vertex (registro, cadute.json, nomi delle chat salvate su disco) resta quello italiano: la lingua può cambiare, e quei confronti no. */
export const nomeMotore = (x: string): string => { const n = /^motore vertex (\d+)$/.exec(x)?.[1]; return n ? tr`motore vertex ${n}` : x; };
/** Client HTTP minimo, comune a tutti. */
export function client(base: string, key = "") {
  const headers = { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) };
  const manda = (p: string, body?: any, signal?: AbortSignal) => fetch(base + p, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
  // Il motore chiude le connessioni ferme da qualche secondo. Se succede proprio mentre parte una richiesta, quella non arriva: si rimanda una volta sola.
  const raw = (p: string, body?: any, signal?: AbortSignal) => manda(p, body, signal).catch(e => { if (signal?.aborted || !["UND_ERR_SOCKET", "ECONNRESET", "EPIPE"].includes(e?.cause?.code)) throw e; return manda(p, body, signal); });
  const json = async (p: string, body?: any, signal?: AbortSignal): Promise<any> => {
    const r = await raw(p, body, signal); if (!r.ok) throw new Error(errorText(await r.text(), r.status)); return r.json();
  };
  return { raw, json };
}
/** Il motore ha finito la memoria grafica? È ciò che risponde llama.cpp quando Metal rifiuta un calcolo. */
export const memoriaFinita = (t: string) => /compute error|failed to process speculative batch|insufficient memory|out of (device )?memory/i.test(t);
export function errorText(t: string, status: number): string {
  try { const j = JSON.parse(t), e = j.error ?? j; return String(typeof e === "string" ? e : e.message ?? e.error ?? t).slice(0, 400); } catch { return (t || tr`errore ${status}`).slice(0, 400); }
}
