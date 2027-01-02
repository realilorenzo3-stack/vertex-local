// Un modello alla volta. La chat fa una richiesta alla volta; gli agenti, se il motore ha un posto per loro, lavorano intanto. Qui stanno il ciclo di vita, il conteggio dei token
// e la memoria KV (ripresa delle chat e punti di ritorno). I dettagli dei singoli motori sono in backends/.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sistema } from "./sistema/index.ts";
import { DIRS, gradino, GRANDE, loadSettings, registra, utile, type Effort } from "./config.ts";
import { tr } from "./lingua.ts";
import type { Model } from "./models.ts";
import { errorText, memoriaFinita, nomeMotore, type Backend, type Caps } from "./backends/types.ts";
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
  onRiparto?: () => void; // la risposta riparte da capo: ciò che è già arrivato va tolto
  obbliga?: boolean; // deve usare uno strumento: non può rispondere a parole
  ferma?: (testo: string) => boolean; // guarda il testo mentre arriva: se dice di sì la risposta si interrompe, con finish "fermata"
  posto?: Posto; // di un agente: la richiesta non tocca la memoria della chat
  pensa?: number; // tetto di token al solo ragionamento, per le richieste interne: alcuni modelli ragionano anche a "minimo", e finivano lo spazio prima di scrivere
}
/** Il posto di un agente nel motore: la sua parte di finestra. n è 0 solo quando lavora al posto della chat. */
export interface Posto { n: number; finestra: number; lascia: () => Promise<void> }
/** Token di finestra per agente: sotto il minimo si aspetta che un altro finisca, oltre il massimo non serve. */
const MIN_AGENTE = 8192, MAX_AGENTE = 49152;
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
/** Anche una chiamata può incantarsi: Nemotron ripeteva "from":270 per due minuti. Se lo stesso argomento torna uguale più di quattro volte
 *  si chiude la chiamata con una copia sola, che è valida. Dentro un testo da scrivere non può capitare: lì le virgolette sono precedute da \\. */
export function incantata(s: string): string { const m = /(,\s*"[\w-]+"\s*:\s*(?:-?[\d.]+|true|false|null|"(?:[^"\\]|\\.)*"))\1{4,}/.exec(s.slice(-2000)); return m ? s.slice(0, Math.max(0, s.length - 2000) + m.index + m[1].length) + "}" : ""; }

/** Il flusso della risposta, con un errore comprensibile se il motore si chiude a metà. */
async function* integro(corpo: any, b: Backend, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  try { yield* corpo; } catch (e) { if (signal?.aborted) throw e; throw await caduto(b) || e; }
}
/** L'errore da mostrare se il motore è caduto. Aspetta che lo sia davvero, così il messaggio dopo trova Vertex pronto a riavviarlo. */
const caduto = async (b: Backend) => !b.finito || await b.finito(8000) ? new Error(tr`Il ${nomeMotore(b.label)} si è chiuso all'improvviso. Manda di nuovo il messaggio: riparte da solo.`) : undefined;
/** Dopo quanto tempo senza bisogno una finestra molto ampia torna a quella normale. Se è servita solo a rinunciare alle bozze basta un minuto: si riapre in pochi secondi, e si scrive molto più in fretta. */
const TORNA = 5 * 60e3, TORNA_BOZZE = 60e3, RIGUARDA = 5 * 60e3;
/** MB al secondo che gli altri programmi riprendono dal disco mentre il modello scrive: oltre, non ci stanno più. Misurato su un Mac da 16 GB: 10 quando tutto è fluido, 37 quando un programma si sta riassestando, 164 quando resta bloccato per secondi. */
const AFFANNO = 80;
export class Engine {
  model?: Model; vision = false; state: "spento" | "caricamento" | "pronto" = "spento";
  b?: Backend; onState: () => void = () => {};
  private totale = 0; private occupa = 0; // finestra del motore, e quanti token ne tiene adesso la chat
  private presi = new Map<number, number>(); private attese = new Set<() => void>(); // posti degli agenti al lavoro, con la finestra di ognuno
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
  /** La finestra della chat: tutta, meno ciò che tengono gli agenti finché lavorano. */
  get ctx() { let n = this.totale; for (const x of this.presi.values()) n -= x; return n; }
  /** La finestra a cui si può arrivare senza cambiare niente per l'utente: con le bozze si comincia in una più stretta, e quando serve si passa a quella ampia. */
  get ampia() { return Math.max(this.ctx, this.b?.ampia || 0); }
  /** Conversazioni che possono andare avanti insieme, compresa la chat. */
  get posti() { return this.b?.separate ? Math.max(1, loadSettings().agenti > 1 ? 1 + loadSettings().agenti : 1) : this.b?.posti || 1; }
  get agentiAlLavoro() { return this.presi.size; }
  /** Agenti che lavorerebbero insieme con il modello in memoria. 0: uno alla volta. undefined: nessun modello in memoria. agenti: come in ensure. */
  insieme(agenti: number) { return !this.b ? undefined : this.b.postiCon ? this.b.postiCon(agenti) - 1 : this.posti - 1; }
  private cambio(signal?: AbortSignal) {
    return new Promise<void>((ok, no) => {
      if (signal?.aborted) return no(signal.reason); const via = () => { this.attese.delete(sì); signal?.removeEventListener("abort", stop); }, sì = () => { via(); ok(); }, stop = () => { via(); no(signal!.reason); };
      this.attese.add(sì); signal?.addEventListener("abort", stop);
    });
  }
  /** Aspetta che gli agenti abbiano finito: serve prima di cambiare modello, o quando la chat ha bisogno di tutta la finestra. */
  async soli(signal?: AbortSignal) { while (this.presi.size) await this.cambio(signal); }
  /**
   * Un posto per un agente, con la sua parte di finestra. inCoda: quanti ne stanno aspettando uno, per dividerla bene.
   * undefined: qui si lavora uno alla volta, al posto della chat (il motore ha un posto solo, oppure la chat è così lunga che non avanza spazio).
   */
  async posto(inCoda: () => number, signal?: AbortSignal, preso: () => void = () => {}): Promise<Posto | undefined> {
    for (;;) {
      const b = this.b, posti = this.posti; if (!b || posti < 2) return undefined; const liberi = Array.from({ length: posti - 1 }, (_, i) => i + 1).filter(n => !this.presi.has(n));
      if (liberi.length) {
        // Alla chat resta sempre abbastanza da continuare senza riassumere nulla.
        const spazio = b.separate ? Infinity : this.ctx - Math.max(Math.min(32768, this.totale / 2), this.occupa / 0.7 + 4096), parte = Math.floor(spazio / Math.max(1, Math.min(inCoda(), liberi.length)));
        if (spazio >= MIN_AGENTE) {
          const n = liberi[0], finestra = b.separate ? this.totale : Math.min(MAX_AGENTE, Math.max(MIN_AGENTE, parte)); this.presi.set(n, b.separate ? 0 : finestra); preso(); clearTimeout(this.idle); let mio = true;
          return { n, finestra, lascia: async () => { if (!mio) return; mio = false; if (this.b === b) { await b.libera?.(n).catch(() => {}); if (this.b === b) this.presi.delete(n); } this.avvisa(); if (!this.waiting) this.armIdle(); } };
        }
        if (!this.presi.size) return undefined;
      }
      await this.cambio(signal);
    }
  }
  private avvisa() { for (const f of [...this.attese]) f(); }
  /** Il motore si è chiuso: i posti non ci sono più. */
  private senzaPosti() { this.presi.clear(); this.occupa = 0; this.avvisa(); }

  exclusive<T>(fn: () => Promise<T>): Promise<T> {
    this.waiting++;
    const run = this.tail.then(() => { clearTimeout(this.idle); return fn(); });
    this.tail = run.catch(() => {}).then(() => { this.waiting--; this.armIdle(); });
    return run;
  }
  private armIdle() {
    clearTimeout(this.idle); const m = loadSettings().idleMinutes;
    if (m > 0 && this.state === "pronto" && !this.waiting && !this.presi.size) { this.idle = setTimeout(() => this.exclusive(() => this.unload()), m * 60000); this.idle.unref(); }
  }
  private set(s: Engine["state"]) { this.state = s; this.onState(); }

  /** Il motore è già pronto per questa richiesta, senza ricaricare nulla? agenti: 0 se non servono, -1 quanti conviene, altrimenti quanti insieme. Averne uno in più non è un motivo per ricaricare.
   *  serve: con la finestra automatica, i token che devono starci. Se non ci stanno e il computer ne regge una più ampia si ricarica. Se una molto ampia, o quella senza bozze, non serve più da qualche minuto si torna a quella normale: subito no, ricaricare per un saluto in un'altra chat costa mezzo minuto. */
  pronto(model: Model, ctx: number, vision: boolean, agenti = 0, serve?: number): boolean {
    const auto = !ctx; ctx = this.chiesta(model, ctx, serve); const b = this.b; if (b && b === this.daRifare) return false; if (!(b?.alive() && this.state === "pronto" && this.model?.id === model.id && (this.vision || !(vision && model.vision) || model.engine !== "llama"))) return false;
    if (auto && serve !== undefined) { const larga = !!b.base && (b.ctx > GRANDE || !!b.persa); if (larga && utile(b.base!) < serve) this.usata = Date.now(); if (this.cresce(serve) || larga && Date.now() - this.usata > (b.ctx > GRANDE ? TORNA : TORNA_BOZZE)) return false; }
    return (!agenti || !b.postiCon || b.postiCon(agenti) === (b.posti || 1)) && (this.wantedCtx === ctx || b.caps.resize && ctx <= b.ctx);
  }
  private daRifare?: Backend; // il motore ha finito la memoria grafica mentre lavoravano gli agenti: va riaperto appena possibile
  private come?: { model: Model; ctx: number; vision: boolean; agenti: number; serve?: number }; // come è stato chiesto il motore che c'è adesso: per riaprirlo uguale
  private vetta = 0; private rallentato = false; // la scrittura più veloce da quando il modello è in memoria, e se l'ultima è stata molto più lenta
  private affanno = 0; // quante risposte di fila hanno lasciato senza memoria gli altri programmi
  private guardato = 0; // quando si è visto l'ultima volta se c'è posto per un piano più veloce
  /** Il modello è in un piano ridotto e la memoria si è liberata, o le immagini e gli agenti non servono più? Si guarda ogni tanto e non a ogni messaggio, perché riaprirlo costa qualche secondo. */
  private async migliora(serve = 0, vista = false, agenti = 0): Promise<boolean> { const b = this.b; if (!b?.migliora || this.presi.size || Date.now() - this.guardato < RIGUARDA) return false; this.guardato = Date.now(); return b.migliora(serve || Math.ceil(this.occupa / .8), vista, agenti).catch(() => false); }
  private chiuso = 0; // quando si è chiuso l'ultimo motore
  private usata = 0; // l'ultima volta che è servita la finestra molto ampia
  /** Per tanti token il motore aprirebbe una finestra più ampia di questa? */
  cresce(serve: number): boolean { const b = this.b; return !!b && !this.wantedCtx && utile(b.ctx) < serve && (b.perServire?.(serve) || 0) > b.ctx; }
  private stretti = new Set<string>(); // modelli di LM Studio che non si sono caricati con una finestra più ampia
  private chiesta(model: Model, ctx: number, serve = 0) { if (!ctx && model.engine !== "llama") ctx = model.engine === "lmstudio" && serve > utile(32768) && !this.stretti.has(model.id) ? gradino(serve) || 32768 : 32768; return model.ctxTrain ? Math.min(ctx, model.ctxTrain) : ctx; } // 0 = decide il motore interno
  async ensure(model: Model, ctx: number, vision: boolean, signal?: AbortSignal, agenti = 0, serve?: number): Promise<void> {
    if (this.pronto(model, ctx, vision, agenti, serve) && !await this.migliora(serve, vision && model.vision, agenti)) { ctx = this.chiesta(model, ctx, serve); if (this.wantedCtx !== ctx) this.totale = this.wantedCtx = ctx; return; }
    const come = { model, ctx, vision, agenti, serve }, auto = !ctx; ctx = this.chiesta(model, ctx, serve); vision = vision && model.vision; await this.soli(signal);
    // Stesso modello, finestra diversa: la memoria della chat passa al motore nuovo, così non si rilegge nulla.
    const b = this.b, n = this.chatTokens, occupa = this.occupa, resta = sistema.unificata && !!this.chat && this.state === "pronto" && b!.alive() && this.model?.id === model.id && this.rereadSec(Math.max(n, occupa)) > 2 && await this.write("riapri.bin") ? this.chat : "";
    await this.unload(!resta); this.set("caricamento");
    try {
      // macOS restituisce la memoria di un processo chiuso dopo un paio di decimi: misurandola subito sembrava metà, e il modello dopo si apriva con metà degli esperti.
      const manca = this.chiuso + 500 - Date.now(); if (manca > 0 && sistema.unificata) await new Promise(r => setTimeout(r, manca));
      const nb: Backend = await OPEN[model.engine]({ model, ctx, vision, signal, agenti, serve: auto ? serve : 0, onExit: () => { if (this.b === nb) { this.b = undefined; this.chat = ""; this.senzaPosti(); this.set("spento"); } } });
      this.b = nb; this.come = come; this.daRifare = undefined; this.vetta = 0; this.rallentato = false; this.affanno = 0; this.guardato = Date.now(); this.model = model; this.vision = vision; this.wantedCtx = ctx; this.totale = Math.min(nb.ctx, ctx || nb.ctx); this.senzaPosti();
      this.usata = Date.now(); this.chat = ""; this.esterno = 0; this.chatTokens = 0; this.dirty = false; this.saveErrors = 0; this.counts.clear(); this.extra.clear(); this.dropMarks(); this.speed = speeds()[model.id] || { read: 0, write: 0 };
      if (resta && (nb.traduce || nb.otto === b!.otto) && nb.ctx > Math.max(n, occupa) && await this.read("riapri.bin")) { this.chat = resta; this.chatTokens = n; this.dirty = true; }
      this.set("pronto");
    } catch (e) {
      this.b = undefined; this.set("spento"); if (!auto || model.engine !== "lmstudio" || ctx <= 32768 || signal?.aborted) throw e;
      this.stretti.add(model.id); return this.ensure(model, 0, vision, signal, agenti); // con quella ampia LM Studio non lo carica: meglio quella di sempre
    } finally { if (resta) fs.rmSync(path.join(DIRS.kv, "riapri.bin"), { force: true }); }
  }
  async unload(save = true) {
    await this.soli(); clearTimeout(this.idle); const b = this.b; if (!b) { if (this.state !== "spento") this.set("spento"); return; }
    if (save && b.alive() && this.state === "pronto") await this.saveChat();
    this.dropMarks(); this.b = undefined; this.chat = ""; this.model = undefined; this.senzaPosti(); await b.stop(); this.chiuso = Date.now(); this.set("spento");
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
    if (this.presi.size || !(perSec > 0) || !Number.isFinite(perSec) || // con gli agenti al lavoro la velocità è divisa: non dice nulla del computer
      tokens <= (this.speed.read ? 800 : 300)) return;
    this.speed.read = this.speed.read ? this.speed.read * .6 + perSec * .4 : perSec; this.keepSpeed();
  }
  private keepSpeed() { if (this.model) try { fs.writeFileSync(SPEEDS, JSON.stringify({ ...speeds(), [this.model.id]: this.speed })); } catch {} }

  // ---- memoria KV su disco ----
  // Con o senza il lettore di immagini la memoria salvata è la stessa: così la prima foto in una chat lunga non la fa rileggere tutta.
  // Sui Mac la finestra cambia spesso, con e senza bozze: la memoria salvata vale per tutte quelle dello stesso formato, e per tutte se il motore sa tradurla.
  private tag() { return crypto.createHash("sha1").update([this.model!.id, sistema.unificata ? this.b!.ctx > 32768 && !this.b!.traduce ? "ampia" : "" : this.b!.ctx, this.label, ...(this.b!.otto && !this.b!.traduce && this.b!.ctx <= 32768 ? ["q8"] : [])].join("|")).digest("hex").slice(0, 10); }
  private note(x: string) { registra(x); }
  private lento = { s: 0, fino: 0 }; // quanto è durato l'ultimo salvataggio lento, e fino a quando tenerne conto
  /** MB liberi sul disco dove si salvano le chat. */
  private libero() { try { const s = fs.statfsSync(DIRS.kv); return s.bavail * s.bsize / 1e6; } catch { return Infinity; } }
  private async write(f: string): Promise<boolean> {
    if (!this.b?.save || this.saveErrors >= 3 || loadSettings().kvDiskMB <= 0) return false;
    // Un SSD affaticato scende a 15 MB/s: salvare 550 MB teneva fermo tutto per mezzo minuto, e rileggere sarebbe costato un secondo e mezzo.
    if (Date.now() < this.lento.fino && this.rereadSec(this.chatTokens) < this.lento.s) return false;
    if (this.libero() < MARGINE) { this.trim(); if (this.libero() < MARGINE) return false; } // rileggere la chat costa secondi, un disco pieno blocca tutto
    const t = Date.now(), misura = () => { const s = (Date.now() - t) / 1000; if (s > 4) this.lento = { s, fino: Date.now() + 300000 }; };
    try { await this.b.save(f); this.saveErrors = 0; misura(); return true; } catch (e) { this.saveErrors++; misura(); this.note("salvataggio: " + (e as Error).message); fs.rmSync(path.join(DIRS.kv, f), { force: true }); return false; }
  }
  private async read(f: string): Promise<boolean> {
    const p = path.join(DIRS.kv, f); if (!this.b?.restore || !fs.existsSync(p)) return false;
    try { this.occupa = await this.b.restore(f); return true; } catch (e) { this.note("ripresa: " + (e as Error).message); fs.rmSync(p, { force: true }); return false; }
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
    await this.saveChat(); this.chat = chat; this.esterno = 0; this.dirty = false; this.chatTokens = 0; this.occupa = 0; return this.read(`${chat}-${this.tag()}.bin`);
  }
  forget(chat: string) { for (const f of fs.readdirSync(DIRS.kv)) if (f.startsWith(chat + "-")) fs.rmSync(path.join(DIRS.kv, f), { force: true }); if (this.chat === chat) { this.chat = ""; this.dirty = false; this.dropMarks(); } }
  /** La memoria del motore non corrisponde più a nessuna chat (è stata usata per altro). */
  detach(esterno = 0) { this.chat = ""; this.dirty = false; this.esterno = esterno; }
  private esterno = 0; // i token lasciati nel motore da un altro programma, se dopo non l'ha usato nessun altro
  /** Torna a scrivere lo stesso programma: se il modello va riaperto, la sua conversazione passa a quello nuovo invece di essere riletta. */
  riprendiEsterno() { if (this.chat || !this.esterno) return; this.chat = "esterno"; this.chatTokens = this.occupa = this.esterno; }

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
    const t = Date.now(), { letti: n, tutti } = await b.warm({ messages, ...(tools.length ? { tools } : {}), ...this.thinking(effort) }, head, signal); this.dirty = true; if (tutti) this.occupa = tutti;
    this.learnRead(n, n / Math.max(.05, (Date.now() - t) / 1000)); return n;
  }

  private thinking(e: Effort): object {
    const b = this.b!; return b.thinking?.[e] ?? thinkingOptions(e, b.caps, this.model!.engine !== "server")[0];
  }

  async generate(o: GenOpts): Promise<GenResult> {
    const riposa = sistema.sveglio(); try {
      const r = await this.ripara(o); if (o.pensa === undefined || r.content.trim() || r.toolCalls.length || o.signal?.aborted) return r;
      // Fermato mentre ragiona, un modello a volte chiude il messaggio senza scrivere la risposta: si ripete una volta senza tetto e con più spazio.
      return await this.ripara({ ...o, pensa: undefined, maxTokens: Math.max(o.maxTokens, Math.min(o.maxTokens + 2500, (o.posto?.finestra ?? this.ctx) - r.stats.prompt - 100)) });
    } finally { riposa(); }
  }
  /** Sui Mac la memoria grafica è di tutti: se un altro programma ne prende mentre il modello lavora, il calcolo fallisce. Il motore si riapre con un piano più piccolo
   *  e la richiesta si ripete da sola, a meno che sullo schermo non ci sia già del testo che non si può togliere. */
  private async ripara(o: GenOpts, volte = 2): Promise<GenResult> {
    // Prima di fallire la scheda rallenta, fino alla metà: se è al limite conviene riaprire subito, e la chat non va riletta. Il limite da solo non basta: lo si tocca anche quando va tutto bene.
    if (this.rallentato && !o.posto && !this.presi.size && await this.b?.pressato?.() && !o.signal?.aborted) { o.onRiparto?.(); await this.riapri(false, true, o.signal, true); }
    // Due risposte di fila, non una: appena aperto il modello, o tornando su un programma lasciato da parte, un po' di scambio è normale.
    else if (this.affanno > 1 && !o.posto && !this.presi.size && !o.signal?.aborted) { o.onRiparto?.(); await this.riapri(false, true, o.signal, true, true); }
    try { return await this.scrivi(o); } catch (e) {
      const f = e as { memoria?: boolean; iniziata?: boolean }; if (!f.memoria || o.signal?.aborted) throw e; const si = volte > 0 && (!f.iniziata || !o.onText || !!o.onRiparto); if (si && !o.posto && !this.presi.size) o.onRiparto?.(); if (!await this.riapri(!!o.posto, si, o.signal)) throw e; return this.ripara(o, volte - 1);
    }
  }
  /** Chiude il motore che ha finito la memoria grafica e, se "subito", lo riapre con un piano più piccolo. sano: non ha ancora fallito, quindi la memoria della chat è buona e passa a quello nuovo. true: è pronto a ripetere la richiesta. */
  async riapri(agente: boolean, subito: boolean, signal?: AbortSignal, sano = false, affanno = false): Promise<boolean> {
    const b = this.b, chat = this.chat, come = this.come; if (!b?.stringi) return false; b.stringi(affanno);
    // Un agente che lavora insieme agli altri non può chiudere il motore di tutti: lo farà la prossima richiesta della chat.
    if (agente || this.presi.size || !come) { this.daRifare = b; return false; }
    // La richiesta è stata preparata per la finestra di prima: quella nuova non può essere più stretta.
    const n = this.chatTokens, occupa = this.occupa, tiene = sano && this.rereadSec(Math.max(n, occupa)) > 2 && await this.write("riapri.bin"); await this.unload(false); if (!subito) return false;
    await this.ensure(come.model, come.ctx, come.vision, signal, come.agenti, Math.max(come.serve || 0, utile(b.ctx))); this.come = come; this.chat = chat;
    if (tiene) { if ((this.b!.traduce || this.b!.otto === b.otto) && await this.read("riapri.bin")) { this.chatTokens = n; this.dirty = true; } fs.rmSync(path.join(DIRS.kv, "riapri.bin"), { force: true }); } return true;
  }
  private async scrivi(o: GenOpts): Promise<GenResult> {
    const b = this.b; if (!b) throw new Error(tr("Nessun modello caricato.")); const t0 = Date.now(), rientri = o.posto ? undefined : b.rientri?.(); let first = 0; const own = b.caps.slots;
    const body = { ...(b.modelName ? { model: b.modelName } : {}), messages: o.messages, ...(o.tools?.length ? { tools: o.tools, ...(o.obbliga ? { tool_choice: "required" } : {}) } : {}), ...this.thinking(o.effort), max_tokens: o.maxTokens, temperature: o.temperature ?? loadSettings().temperature, top_p: 0.9, top_k: 20,
      ...(o.schema && b.caps.grammar ? { response_format: { type: "json_schema", json_schema: { name: "risposta", strict: true, schema: o.schema } } } : {}),
      stream: true, stream_options: { include_usage: true }, ...(own ? { ...((b.posti || 1) > 1 ? { id_slot: o.posto?.n ?? 0 } : {}), cache_prompt: true, return_progress: true, ...(o.pensa !== undefined ? { reasoning_budget_tokens: o.pensa } : {}) } : {}) };
    let r: Response; try { r = await b.chat(body, o.signal); } catch (e) { if (o.signal?.aborted) throw e; if (b.finito) { const x = await caduto(b); if (x) throw x; } throw new Error(tr`${nomeMotore(b.label)} non risponde: ${(e as any).cause?.message || (e as Error).message}`); }
    if (!r.ok && o.obbliga) return this.scrivi({ ...o, obbliga: undefined }); // un server esterno può non saperlo fare
    const guasto = (t: string, n: number, iniziata = false) => b.stringi && memoriaFinita(t) ? Object.assign(new Error(tr("La memoria grafica è finita: l'ha presa un altro programma. Manda di nuovo il messaggio: il modello riparte occupandone meno.")), { memoria: true, iniziata }) : new Error(nomeMotore(b.label) + ": " + errorText(t, n));
    if (!r.ok || !r.body) throw guasto(await r.text(), r.status);
    if (!o.posto) this.dirty = true;
    let content = "", reasoning = "", finish = "", usage: any = {}, tm: any = {}, buf = "", known = 0, pieces = 0, seen = 0, visto = 0; const calls: any[] = []; const dec = new TextDecoder();
    // Uscire dal ciclo chiude la connessione, e il motore smette di scrivere.
    for await (const chunk of integro(r.body, b, o.signal)) {
      if (finish === "ripetizione" || finish === "fermata" || finish === "incantata") break; buf += dec.decode(chunk, { stream: true }); let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith("data:")) continue; const d = line.slice(5).trim(); if (!d || d === "[DONE]") continue;
        let j: any; try { j = JSON.parse(d); } catch { continue; } if (j.error) throw guasto(d, 500, !!first);
        if (j.usage) usage = j.usage; if (j.timings) tm = j.timings;
        if (j.prompt_progress) { known = j.prompt_progress.total; o.onProgress?.(j.prompt_progress.processed, j.prompt_progress.total); }
        const c = j.choices?.[0]; if (!c) continue; if (c.finish_reason) finish = c.finish_reason;
        const x = c.delta || {}, rs = x.reasoning_content ?? x.reasoning; if ((rs || x.content || x.tool_calls) && !first) first = Date.now();
        if (rs) { reasoning += rs; o.onReasoning?.(rs); } if (x.content) { content += x.content; o.onText?.(x.content); } pieces++;
        // I modelli molto compressi a volte si incantano: si ferma tutto e nella chat resta una sola copia del pezzo ripetuto.
        if (content.length + reasoning.length - seen > 2000) { seen = content.length + reasoning.length; const p = looping(content || reasoning); if (p) { if (content) content = content.slice(0, content.length - LOOP + p); else reasoning = reasoning.slice(0, reasoning.length - LOOP + p); finish = "ripetizione"; usage = { prompt_tokens: known, completion_tokens: pieces }; break; } }
        if (o.obbliga && !calls.length && content.length > 400) { finish = "fermata"; usage = { prompt_tokens: known, completion_tokens: pieces }; break; } // parla invece di usare lo strumento
        if (o.ferma && !calls.length && content.length - visto > 200) { visto = content.length; if (o.ferma(content)) { finish = "fermata"; usage = { prompt_tokens: known, completion_tokens: pieces }; break; } }
        for (const t of x.tool_calls || []) {
          const s = calls[t.index ?? calls.length] ??= { id: "", type: "function", function: { name: "", arguments: "" } };
          if (t.id) s.id = t.id; if (t.function?.name) s.function.name += t.function.name;
          if (t.function?.arguments) s.function.arguments += typeof t.function.arguments === "string" ? t.function.arguments : JSON.stringify(t.function.arguments);
          o.onCall?.(s.function.name, s.function.arguments);
          const una = incantata(s.function.arguments); if (una) { s.function.arguments = una; finish = "incantata"; usage = { prompt_tokens: known, completion_tokens: pieces }; break; }
        }
        if (finish === "incantata") break;
      }
    }
    const end = Date.now(), prompt = usage.prompt_tokens ?? 0, output = usage.completion_tokens ?? 0, cached = tm.cache_n ?? usage.prompt_tokens_details?.cached_tokens ?? 0; if (!o.posto) this.occupa = this.chatTokens = prompt + output;
    const evaluated = tm.prompt_n ?? Math.max(0, prompt - cached), ppSpeed = tm.prompt_per_second || (first ? evaluated / Math.max(.05, (first - t0) / 1000) : 0), tgSpeed = tm.predicted_per_second || (first && output ? output / Math.max(.05, (end - first) / 1000) : 0);
    // Con le bozze la velocità cambia con il testo, dal codice alla prosa anche di un terzo: si guarda quanto lavora la scheda. Verificare una bozza costa circa un quarto di un passo.
    if (output > 20 && !this.presi.size) { const lavoro = tm.draft_n ? tgSpeed * (1 - ((tm.draft_n_accepted || 0) - tm.draft_n * .23) / output) : tgSpeed; this.vetta = Math.max(this.vetta, lavoro); this.rallentato = lavoro < this.vetta * .8; }
    if (rientri && end - t0 > 3000) this.affanno = (await b.rientri!() - await rientri) / (end - t0) * 1000 > AFFANNO ? this.affanno + 1 : 0;
    this.learnRead(evaluated, ppSpeed); if (output > 20 && !this.presi.size) this.speed.write = this.speed.write ? this.speed.write * .6 + tgSpeed * .4 : tgSpeed;
    const list = calls.filter(Boolean); for (const c of list) c.id ||= "c" + crypto.randomBytes(5).toString("hex");
    return { content, reasoning, toolCalls: list, finish, stats: { prompt, cached, evaluated, output, ppSpeed, tgSpeed, firstTokenMs: (first || end) - t0, totalMs: end - t0, ...(!own && tm.cache_n === undefined && !usage.prompt_tokens_details?.cached_tokens ? { blind: true } : {}) } };
  }
}
/** Il motore di questo programma: ce n'è uno solo. */
export const engine = new Engine();
