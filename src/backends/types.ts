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
  lento?: string;                               // perché qui sarà più lento o la finestra più piccola, da dire all'utente
  modelName?: string;                           // nome da mettere nella richiesta, se il server lo pretende
  thinking?: Record<Effort, object>;            // opzioni di ragionamento provate sul modello all'avvio
  alive(): boolean;
  finito?(ms: number): Promise<boolean>;        // aspetta che il processo sia davvero finito: la connessione cade prima
  chat(body: any, signal?: AbortSignal): Promise<Response>;
  count?(text: string): Promise<number>;
  warm?(body: any, head: string, signal?: AbortSignal): Promise<number>; // prelettura: restituisce i token letti
  save?(file: string): Promise<void>;
  restore?(file: string): Promise<void>;
  stop(): Promise<void>;
  kill(): void;                                 // uscita immediata del programma
}
export interface Open { model: Model; ctx: number; vision: boolean; onExit: (esito?: number | string | null) => void; signal?: AbortSignal }

/** Il nome di un motore come si mostra. Dentro Vertex (registro, cadute.json, nomi delle chat salvate su disco) resta quello italiano: la lingua può cambiare, e quei confronti no. */
export const nomeMotore = (x: string): string => { const n = /^motore vertex (\d+)$/.exec(x)?.[1]; return n ? tr`motore vertex ${n}` : x; };
/** Client HTTP minimo, comune a tutti. */
export function client(base: string, key = "") {
  const headers = { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) };
  const raw = (p: string, body?: any, signal?: AbortSignal) => fetch(base + p, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body), signal });
  const json = async (p: string, body?: any, signal?: AbortSignal): Promise<any> => {
    const r = await raw(p, body, signal); if (!r.ok) throw new Error(errorText(await r.text(), r.status)); return r.json();
  };
  return { raw, json };
}
export function errorText(t: string, status: number): string {
  try { const j = JSON.parse(t), e = j.error ?? j; return String(typeof e === "string" ? e : e.message ?? e.error ?? t).slice(0, 400); } catch { return (t || tr`errore ${status}`).slice(0, 400); }
}
