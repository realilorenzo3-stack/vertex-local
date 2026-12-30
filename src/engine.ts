// Un modello alla volta, una richiesta alla volta. Qui stanno il ciclo di vita, il conteggio dei token
// e la memoria KV (ripresa delle chat e punti di ritorno). I dettagli dei singoli motori sono in backends/.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sistema } from "./sistema/index.ts";
import { DIRS, loadSettings, registra, type Effort } from "./config.ts";
import { tr } from "./lingua.ts";
import type { Model } from "./models.ts";
import { errorText, nomeMotore, type Backend, type Caps } from "./backends/types.ts";
import { openLlama, findLlama } from "./backends/llama.ts";
import { openStrata } from "./backends/strata.ts";
import { openLms, openServer } from "./backends/remote.ts";
export { findLlama };

/** MB da lasciare sempre liberi sul disco: con meno, anche l'archivio delle chat e Windows o macOS smettono di funzionare bene. */
const MARGINE = 2000;
export interface Msg { role: "system" | "user" | "assistant" | "tool"; content: any; reasoning_content?: string; tool_calls?: any[]; tool_call_id?: string; name?: string }
export interface GenStats { prompt: number; cached: number; evaluated: number; output: number; ppSpeed: number; tgSpeed: number; firstTokenMs: number; totalMs: number; blind?: boolean } // blind: il motore non dice quanto ha riusato
export interface GenResult { content: string; reasoning: string; toolCalls: any[]; finish: string; stats: GenStats }
export interface GenOpts {
  messages: Msg[]; tools?: any[]; effort: Effort; maxTokens: number; signal?: AbortSignal; schema?: object; temperature?: number;
  onText?: (t: string) => void; onReasoning?: (t: string) => void; onProgress?: (done: number, total: number) => void;
  onCall?: (name: string, args: string) => void; // chiamata a uno strumento mentre viene scritta
  pensa?: number; // tetto di token al solo ragionamento, per le richieste interne: alcuni modelli ragionano anche a "minimo", e finivano lo spazio prima di scrivere
}
const SPEEDS = path.join(DIRS.data, "velocita.json"); export const speeds = (): Record<string, { read: number; write: number }> => { try { return JSON.parse(fs.readFileSync(SPEEDS, "utf8")); } catch { return {}; } };
const OPEN = { llama: openLlama, strata: openStrata, lmstudio: openLms, server: openServer };

/** Modi di chiedere un livello di ragionamento, dal più preciso al più generico: ogni modello ne accetta di diversi. */
export function thinkingOptions(e: Effort, c: Pick<Caps, "levels" | "effort">, kwargs = true): object[] {
  const pick = (...w: string[]) => w.find(x => c.levels.includes(x)), on = kwargs ? { chat_template_kwargs: { enable_thinking: e !== "minimo" } } : {};
  const level = !c.effort ? undefined : e === "minimo" ? pick("none", "off", "minimal", "low") : e === "normale" ? pick("low", "medium") : pick("high", "on");
  return level ? [{ ...on, reasoning_effort: level }, on] : [on];
}

const LOOP = 6000;
/** Lunghezza del pezzo che si ripete identico in tutti gli ultimi 6000 caratteri, o 0. Volutamente severo: un testo vero non lo è mai. */
export function looping(s: string): number {
  if (s.length < LOOP) return 0; const t = s.slice(-LOOP), end = t.slice(-60);
  for (let i = t.lastIndexOf(end, LOOP - 61); i >= LOOP - 60 - 1500; i = t.lastIndexOf(end, i - 1)) { const p = LOOP - 60 - i; if (t.slice(p) === t.slice(0, LOOP - p)) return p; if (i <= 0) break; }
  return 0;
}

/** Il flusso della risposta, con un errore comprensibile se il motore si chiude a metà. */
async function* integro(corpo: any, b: Backend, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  try { yield* corpo; } catch (e) { if (signal?.aborted) throw e; throw await caduto(b) || e; }
}
/** L'errore da mostrare se il motore è caduto. Aspetta che lo sia davvero, così il messaggio dopo trova Vertex pronto a riavviarlo. */
const caduto = async (b: Backend) => !b.finito || await b.finito(8000) ? new Error(tr`Il ${nomeMotore(b.label)} si è chiuso all'improvviso. Manda di nuovo il messaggio: riparte da solo.`) : undefined;
export class Engine {
  model?: Model; ctx = 0; vision = false; state: "spento" | "caricamento" | "pronto" = "spento";
  b?: Backend; onState: () => void = () => {};
  private wantedCtx = 0; private tail: Promise<unknown> = Promise.resolve(); private idle?: NodeJS.Timeout; private waiting = 0;
  // Chat la cui memoria KV è nel motore adesso.
  private chat = ""; private chatTokens = 0; private dirty = false; private saveErrors = 0;
  private counts = new Map<string, number>();
  /** Token che il template aggiunge e che non si vedono nel testo: imparati dal conteggio reale. */
  extra = new Map<number, number>();
  imageCost = 1100;            // per immagine: valore prudente, poi corretto
  private perToken = 3.2;      // caratteri per token, quando il motore non sa contare
  speed = { read: 0, write: 0 }; // velocità misurate su questo PC: guidano le scelte sul contesto
  private marks = new Map<string, number>(); // punti di ritorno presenti su disco, con i token che contengono
  get label() { return this.b?.label || ""; }
  get busy() { return this.waiting > 0; }

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    this.waiting++;
    const run = this.tail.then(() => { clearTimeout(this.idle); return fn(); });
    this.tail = run.catch(() => {}).then(() => { this.waiting--; this.armIdle(); });
    return run;
  }
  private armIdle() {
    clearTimeout(this.idle); const m = loadSettings().idleMinutes;
    if (m > 0 && this.state === "pronto" && !this.waiting) { this.idle = setTimeout(() => this.exclusive(() => this.unload()), m * 60000); this.idle.unref(); }
  }
  private set(s: Engine["state"]) { this.state = s; this.onState(); }

  async ensure(model: Model, ctx: number, vision: boolean, signal?: AbortSignal): Promise<void> {
    if (!ctx && model.engine !== "llama") ctx = 32768; if (model.ctxTrain) ctx = Math.min(ctx, model.ctxTrain); // 0 = decide il motore interno
    vision = vision && model.vision; const b = this.b;
    if (b?.alive() && this.state === "pronto" && this.model?.id === model.id && (this.vision || !vision || model.engine !== "llama")) {
      if (this.wantedCtx === ctx) return;
      if (b.caps.resize && ctx <= b.ctx) { this.ctx = ctx; this.wantedCtx = ctx; return; }
    }
    await this.unload(); this.set("caricamento");
    try {
      const nb: Backend = await OPEN[model.engine]({ model, ctx, vision, signal, onExit: () => { if (this.b === nb) { this.b = undefined; this.chat = ""; this.set("spento"); } } });
      this.b = nb; this.model = model; this.vision = vision; this.wantedCtx = ctx; this.ctx = Math.min(nb.ctx, ctx || nb.ctx);
      this.chat = ""; this.chatTokens = 0; this.dirty = false; this.saveErrors = 0; this.counts.clear(); this.extra.clear(); this.dropMarks(); this.speed = speeds()[model.id] || { read: 0, write: 0 };
      this.set("pronto");
    } catch (e) { this.b = undefined; this.set("spento"); throw e; }
  }
  async unload(save = true) {
    clearTimeout(this.idle); const b = this.b; if (!b) { if (this.state !== "spento") this.set("spento"); return; }
    if (save && b.alive() && this.state === "pronto") await this.saveChat();
    this.dropMarks(); this.b = undefined; this.chat = ""; this.model = undefined; await b.stop(); this.set("spento");
  }
  killNow() { this.b?.kill(); }

  /** Conteggio con il tokenizer del modello, o stima tarata sui conteggi reali se il motore non lo espone. */
  async count(text: string): Promise<number> {
    if (!text) return 0; const b = this.b;
    if (!b?.count) return Math.ceil(text.length / this.perToken);
    const k = text.length > 200 ? crypto.createHash("sha1").update(text).digest("base64") : text, hit = this.counts.get(k); if (hit !== undefined) return hit;
    let n: number; try { n = await b.count(text); } catch { return Math.ceil(text.length / 3); }
    if (this.counts.size > 8000) this.counts.clear(); this.counts.set(k, n); return n;
  }
  learn(tools: number, estimated: number, real: number) {
    if (!real) return;
    if (!this.b?.count && estimated > 400) { this.perToken = Math.min(6, Math.max(1.5, this.perToken * estimated / real)); return; }
    const v = (this.extra.get(tools) || 0) + real - estimated; if (Math.abs(v) < 3000) this.extra.set(tools, v);
  }

  /** Velocità di lettura vista ora: serve anche la prossima volta, e Vertex può essere chiuso di colpo. */
  private learnRead(tokens: number, perSec: number) {
    if (!(perSec > 0) || !Number.isFinite(perSec) || tokens <= (this.speed.read ? 800 : 300)) return;
    this.speed.read = this.speed.read ? this.speed.read * .6 + perSec * .4 : perSec; this.keepSpeed();
  }
  private keepSpeed() { if (this.model) try { fs.writeFileSync(SPEEDS, JSON.stringify({ ...speeds(), [this.model.id]: this.speed })); } catch {} }

  // ---- memoria KV su disco ----
  private tag() { return crypto.createHash("sha1").update([this.model!.id, this.b!.ctx, this.vision, this.label].join("|")).digest("hex").slice(0, 10); }
  private note(x: string) { registra(x); }
  /** MB liberi sul disco dove si salvano le chat. */
  private libero() { try { const s = fs.statfsSync(DIRS.kv); return s.bavail * s.bsize / 1e6; } catch { return Infinity; } }
  private async write(f: string): Promise<boolean> {
    if (!this.b?.save || this.saveErrors >= 3 || loadSettings().kvDiskMB <= 0) return false;
    if (this.libero() < MARGINE) { this.trim(); if (this.libero() < MARGINE) return false; } // rileggere la chat costa secondi, un disco pieno blocca tutto
    try { await this.b.save(f); this.saveErrors = 0; return true; } catch (e) { this.saveErrors++; this.note("salvataggio: " + (e as Error).message); fs.rmSync(path.join(DIRS.kv, f), { force: true }); return false; }
  }
  private async read(f: string): Promise<boolean> {
    const p = path.join(DIRS.kv, f); if (!this.b?.restore || !fs.existsSync(p)) return false;
    try { await this.b.restore(f); return true; } catch (e) { this.note("ripresa: " + (e as Error).message); fs.rmSync(p, { force: true }); return false; }
  }
  /** Toglie le copie più vecchie oltre il limite scelto, e quelle che servono a lasciare un margine sul disco. Sono solo una scorciatoia: la chat resta nell'archivio. */
  trim() {
    const files = fs.readdirSync(DIRS.kv).filter(f => f.endsWith(".bin") && !f.startsWith("punto-")).map(f => { const s = fs.statSync(path.join(DIRS.kv, f)); return { f, s: s.size, t: s.mtimeMs }; }).sort((a, b) => b.t - a.t), max = Math.min(loadSettings().kvDiskMB, files.reduce((n, x) => n + x.s, 0) / 1e6 + this.libero() - MARGINE) * 1e6;
    let sum = 0; for (const x of files) if ((sum += x.s) > max) fs.rmSync(path.join(DIRS.kv, x.f), { force: true });
  }
  private async saveChat() {
    if (!this.chat || !this.dirty || this.chatTokens < 120 || this.rereadSec(this.chatTokens) < 1.2) return; // rileggere costa meno che salvare
    const f = `${this.chat}-${this.tag()}.bin`; if (!await this.write(f)) return; this.dirty = false;
    // Una sola copia per chat: quelle fatte con un altro modello o un'altra finestra non servono più.
    for (const x of fs.readdirSync(DIRS.kv)) if (x.startsWith(this.chat + "-") && x !== f) fs.rmSync(path.join(DIRS.kv, x), { force: true }); this.trim();
  }
  async switchTo(chat: string): Promise<boolean> {
    if (this.chat === chat) return false;
    await this.saveChat(); this.chat = chat; this.dirty = false; this.chatTokens = 0; return this.read(`${chat}-${this.tag()}.bin`);
  }
  forget(chat: string) { for (const f of fs.readdirSync(DIRS.kv)) if (f.startsWith(chat + "-")) fs.rmSync(path.join(DIRS.kv, f), { force: true }); if (this.chat === chat) { this.chat = ""; this.dirty = false; this.dropMarks(); } }
  /** La memoria del motore non corrisponde più a nessuna chat (è stata usata per altro). */
  detach() { this.chat = ""; this.dirty = false; }

  /** Secondi per rileggere tanti token su questo computer. Finché non è stata misurata si assume una velocità prudente (un Mac piccolo legge a 60-200). */
  rereadSec(tokens: number) { return tokens / (this.speed.read || (sistema.unificata ? 120 : 500)); }
  /** Punto di ritorno: dopo un'esplorazione o un taglio si torna qui senza rileggere nulla. false se il motore non può. */
  async mark(name: string): Promise<boolean> { if (!this.b?.caps.slots) return false; const n = this.chatTokens, ok = await this.write(`punto-${name}.bin`); if (ok) this.marks.set(name, n); else this.marks.delete(name); return ok; }
  hasMark(name: string) { return this.marks.has(name); }
  async back(name: string): Promise<boolean> { if (!this.marks.has(name)) return false; const ok = await this.read(`punto-${name}.bin`); if (ok) { this.chatTokens = this.marks.get(name)!; this.dirty = true; } return ok; }
  dropMark(name: string) { this.marks.delete(name); fs.rmSync(path.join(DIRS.kv, `punto-${name}.bin`), { force: true }); }
  private dropMarks() { this.marks.clear(); for (const f of fs.readdirSync(DIRS.kv)) if (f.startsWith("punto-")) fs.rmSync(path.join(DIRS.kv, f), { force: true }); }

  /** Prelettura: mette in memoria la parte già nota della prossima richiesta mentre l'utente legge o scrive. */
  async warm(messages: Msg[], tools: any[], effort: Effort, signal?: AbortSignal, head = ""): Promise<number> {
    const b = this.b; if (!b?.warm) return 0;
    const t = Date.now(), n = await b.warm({ messages, ...(tools.length ? { tools } : {}), ...this.thinking(effort) }, head, signal); this.dirty = true;
    this.learnRead(n, n / Math.max(.05, (Date.now() - t) / 1000)); return n;
  }

  private thinking(e: Effort): object {
    const b = this.b!; return b.thinking?.[e] ?? thinkingOptions(e, b.caps, this.model!.engine !== "server")[0];
  }

  async generate(o: GenOpts): Promise<GenResult> {
    const riposa = sistema.sveglio(); try {
      const r = await this.scrivi(o); if (o.pensa === undefined || r.content.trim() || r.toolCalls.length || o.signal?.aborted) return r;
      // Fermato mentre ragiona, un modello a volte chiude il messaggio senza scrivere la risposta: si ripete una volta senza tetto e con più spazio.
      return await this.scrivi({ ...o, pensa: undefined, maxTokens: Math.max(o.maxTokens, Math.min(o.maxTokens + 2500, this.ctx - r.stats.prompt - 100)) });
    } finally { riposa(); }
  }
  private async scrivi(o: GenOpts): Promise<GenResult> {
    const b = this.b; if (!b) throw new Error(tr("Nessun modello caricato.")); const t0 = Date.now(); let first = 0; const own = b.caps.slots;
    const body = { ...(b.modelName ? { model: b.modelName } : {}), messages: o.messages, ...(o.tools?.length ? { tools: o.tools } : {}), ...this.thinking(o.effort), max_tokens: o.maxTokens, temperature: o.temperature ?? loadSettings().temperature, top_p: 0.9, top_k: 20,
      ...(o.schema && b.caps.grammar ? { response_format: { type: "json_schema", json_schema: { name: "risposta", strict: true, schema: o.schema } } } : {}),
      stream: true, stream_options: { include_usage: true }, ...(own ? { cache_prompt: true, return_progress: true, ...(o.pensa !== undefined ? { reasoning_budget_tokens: o.pensa } : {}) } : {}) };
    let r: Response; try { r = await b.chat(body, o.signal); } catch (e) { if (o.signal?.aborted) throw e; if (b.finito) { const x = await caduto(b); if (x) throw x; } throw new Error(tr`${nomeMotore(b.label)} non risponde: ${(e as any).cause?.message || (e as Error).message}`); }
    if (!r.ok || !r.body) throw new Error(nomeMotore(b.label) + ": " + errorText(await r.text(), r.status));
    this.dirty = true;
    let content = "", reasoning = "", finish = "", usage: any = {}, tm: any = {}, buf = "", known = 0, pieces = 0, seen = 0; const calls: any[] = []; const dec = new TextDecoder();
    // Uscire dal ciclo chiude la connessione, e il motore smette di scrivere.
    for await (const chunk of integro(r.body, b, o.signal)) {
      if (finish === "ripetizione") break; buf += dec.decode(chunk, { stream: true }); let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue; const d = line.slice(5).trim(); if (!d || d === "[DONE]") continue;
        let j: any; try { j = JSON.parse(d); } catch { continue; } if (j.error) throw new Error(nomeMotore(b.label) + ": " + errorText(d, 500));
        if (j.usage) usage = j.usage; if (j.timings) tm = j.timings;
        if (j.prompt_progress) { known = j.prompt_progress.total; o.onProgress?.(j.prompt_progress.processed, j.prompt_progress.total); }
        const c = j.choices?.[0]; if (!c) continue; if (c.finish_reason) finish = c.finish_reason;
        const x = c.delta || {}, rs = x.reasoning_content ?? x.reasoning; if ((rs || x.content || x.tool_calls) && !first) first = Date.now();
        if (rs) { reasoning += rs; o.onReasoning?.(rs); } if (x.content) { content += x.content; o.onText?.(x.content); } pieces++;
        // I modelli molto compressi a volte si incantano: si ferma tutto e nella chat resta una sola copia del pezzo ripetuto.
        if (content.length + reasoning.length - seen > 2000) { seen = content.length + reasoning.length; const p = looping(content || reasoning); if (p) { if (content) content = content.slice(0, content.length - LOOP + p); else reasoning = reasoning.slice(0, reasoning.length - LOOP + p); finish = "ripetizione"; usage = { prompt_tokens: known, completion_tokens: pieces }; break; } }
        for (const t of x.tool_calls || []) {
          const s = calls[t.index ?? calls.length] ??= { id: "", type: "function", function: { name: "", arguments: "" } };
          if (t.id) s.id = t.id; if (t.function?.name) s.function.name += t.function.name;
          if (t.function?.arguments) s.function.arguments += typeof t.function.arguments === "string" ? t.function.arguments : JSON.stringify(t.function.arguments);
          o.onCall?.(s.function.name, s.function.arguments);
        }
      }
    }
    const end = Date.now(), prompt = usage.prompt_tokens ?? 0, output = usage.completion_tokens ?? 0, cached = tm.cache_n ?? usage.prompt_tokens_details?.cached_tokens ?? 0; this.chatTokens = prompt + output;
    const evaluated = tm.prompt_n ?? Math.max(0, prompt - cached), ppSpeed = tm.prompt_per_second || (first ? evaluated / Math.max(.05, (first - t0) / 1000) : 0), tgSpeed = tm.predicted_per_second || (first && output ? output / Math.max(.05, (end - first) / 1000) : 0);
    this.learnRead(evaluated, ppSpeed); if (output > 20) this.speed.write = this.speed.write ? this.speed.write * .6 + tgSpeed * .4 : tgSpeed;
    const list = calls.filter(Boolean); for (const c of list) c.id ||= "c" + crypto.randomBytes(5).toString("hex");
    return { content, reasoning, toolCalls: list, finish, stats: { prompt, cached, evaluated, output, ppSpeed, tgSpeed, firstTokenMs: (first || end) - t0, totalMs: end - t0, ...(!own && tm.cache_n === undefined && !usage.prompt_tokens_details?.cached_tokens ? { blind: true } : {}) } };
  }
}
