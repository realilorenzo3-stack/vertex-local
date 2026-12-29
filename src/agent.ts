// Un turno di conversazione: compone il contesto, genera, esegue gli strumenti, verifica, salva.
// Più il lavoro nei tempi morti: compattazione e prelettura mentre l'utente legge o scrive.
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DIRS, loadSettings, type Effort } from "./config.ts";
import { ambiente, sistema } from "./sistema/index.ts";
import { Engine, type Msg } from "./engine.ts";
import { listModels, type Model } from "./models.ts";
import { perPrimo } from "./consigli.ts";
import { lmsModels, serverModels } from "./backends/remote.ts";
import { store, type Chat, type Doc, type Row } from "./store.ts";
import { composeUser, makeRoom, measure, metaOf, systemPrompt, toMessages, type Usage } from "./context.ts";
import { cite, planWhole, readWhole, recall, WANTS_ALL } from "./memory.ts";
import { changed } from "./edit.ts";
import { Watch } from "./watch.ts";
import { clip, dropBom, leakedCalls, NEEDS_OK, pesoDi, READ_ONLY, repairCall, runTool, toolsOf, type Kit } from "./tools.ts";
import { agenti, espandi } from "./agenti.ts";
import { attivi, cerca, collegaMcp, mcpCall, usaMcp } from "./mcp.ts";

export const engine = new Engine();
export type Emit = (e: Record<string, any>) => void;
/** ext: strumento di un server esterno. rule: ciò che si può autorizzare una volta per tutta la chat. */
export interface Call { id: string; name: string; args: any; ext?: { server: string; tool: string; args: any }; rule?: string }
export type Approve = (call: Call) => Promise<boolean>;
/** Esegue uno strumento con conferma, copie dei file e limiti già decisi dal turno. */
type Exec = (c: Call, chat: Chat, ask?: string) => Promise<string>;
export const PIANO = 3; // valore di chat.auto: il modello può solo leggere e proporre
const PIANO_NOTA = "\n\n[Modalità piano: leggi ciò che serve, poi scrivi un piano a passi numerati, con i file da toccare e come controllare il risultato. Non modificare nulla: deciderà l'utente se procedere.]";
const MAX_STEPS = 60, MAX_HELPER = 40, MAX_EXPLORE = 12, MAX_VERIFY = 3, MAX_GO_ON = 3, PASTE_AS_DOC = 0.3, WHOLE_MAX_SEC = 240;

let cache: { at: number; list: Model[] } | undefined;
/** Tutti i modelli: file sul PC, più quelli dei server collegati che rispondono. */
export async function allModels(fresh = false): Promise<Model[]> {
  if (!fresh && cache && Date.now() - cache.at < 8000) return cache.list;
  const s = loadSettings(), far = await Promise.all([lmsModels().catch(() => []), ...s.servers.map(x => serverModels(x).catch(() => []))]);
  const list = [...perPrimo(listModels()), ...far.flat()]; cache = { at: Date.now(), list }; return list;
}
export async function modelFor(id: string): Promise<Model> {
  const local = listModels(), hit = local.find(x => x.id === id); if (hit) return hit;
  let all = await allModels(), m = all.find(x => x.id === id); if (id && !m) m = (all = await allModels(true)).find(x => x.id === id);
  // Mai cambiare modello di nascosto: se quello della chat non c'è più, lo si dice.
  if (id && !m) throw new Error(/^(lmstudio|server):/.test(id) ? `${id.split(":").slice(id.startsWith("server") ? 2 : 1).join(":")} non è disponibile: il suo server è spento o non risponde.` : `Il modello ${id} non è più sul PC: scegline un altro in alto a destra.`);
  m ??= all.find(x => x.id === loadSettings().model) || all[0];
  if (!m) throw new Error("Nessun modello trovato: scaricane uno dalla pagina Modelli."); return m;
}
const mime = (f: string) => ({ ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp" } as any)[path.extname(f).toLowerCase()] || "image/jpeg";
const imageUrl = (f: string) => `data:${mime(f)};base64,${fs.readFileSync(path.join(DIRS.files, path.basename(f))).toString("base64")}`;
const num = (n: number) => n.toLocaleString("it-IT");
/** La risposta può usare tutto lo spazio libero. Il tetto serve solo contro i modelli che non si fermano più. */
const maxOut = (u: Usage) => Math.max(256, Math.min(32768, u.ctx - u.total - 64));
/** Quanto può essere lungo l'esito di uno strumento: dipende dalla finestra e dalla velocità di lettura misurata (circa 6 secondi). */
const toolChars = () => Math.floor(Math.min(16000, engine.ctx * 0.3, Math.max(4000, (engine.speed.read || 600) * 6 * 3.2)));

/** Dentro .git ci sono script che Git avvia da solo: scriverci equivale a eseguire un comando, quindi si chiede anche con "File senza chiedere". */
const NEL_GIT = /(^|[\\/])(\.git|git~\d)[. ]*([\\/]|$)/i;

/** Esegue un comando dell'utente (la verifica), con lo stesso limite di tempo degli strumenti ma più lungo. */
const shell = (cmd: string, cwd: string, signal: AbortSignal) => new Promise<{ code: number; out: string }>((ok, no) => {
  const p = spawn(...sistema.verifica(cmd), { cwd, env: ambiente(), windowsHide: true, detached: sistema.gruppo, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; const add = (d: Buffer) => { out = (out + d).slice(-2e5); }, stop = () => { if (p.pid) sistema.chiudi(p.pid); }, t = setTimeout(stop, 300000);
  p.stdout.on("data", add); p.stderr.on("data", add); signal.addEventListener("abort", stop, { once: true }); p.on("error", no); p.on("close", c => { clearTimeout(t); signal.removeEventListener("abort", stop); ok({ code: c ?? 1, out: out.trim() }); });
});

export interface Input { text: string; docs?: string[]; images?: string[]; from?: number }
export async function turn(chatId: string, input: Input, emit: Emit, approve: Approve, signal: AbortSignal): Promise<void> {
  let chat = store.chat(chatId); if (!chat) throw new Error("chat inesistente");
  const model = await modelFor(chat.model);
  await collegaMcp(attivi(chat), n => emit({ t: "stato", x: "Collego " + n })); signal.throwIfAborted();
  if (input.from) {
    if (input.from < chat.keepFrom) throw new Error("Questo messaggio è già stato riassunto: non si può ripartire da qui.");
    store.dropFrom(chatId, input.from);
  }
  const past = store.rows(chatId, chat.keepFrom), images = (input.images || []).map(x => path.basename(x));
  if (images.length && !model.vision) throw new Error(`${model.name} non legge le immagini: scegli un modello con visione.`);
  const vision = images.length > 0 || past.some(r => metaOf(r).images?.length);
  if (vision && !model.vision) throw new Error(`Questa chat contiene immagini e ${model.name} non le legge.`);
  if (!chat.system) { chat.system = systemPrompt(chat); store.updateChat(chatId, { system: chat.system }); }
  if (!store.rows(chatId).length) { const t = (input.text || "Allegato").replace(/\s+/g, " ").trim(); store.updateChat(chatId, { title: t.length > 52 ? t.slice(0, 50).trimEnd() + "…" : t }); }

  if (engine.state !== "pronto" || engine.model?.id !== model.id) emit({ t: "stato", x: "Carico " + model.name });
  await engine.ensure(model, loadSettings().ctx, vision, signal); signal.throwIfAborted();
  if (await engine.switchTo(chatId)) emit({ t: "stato", x: "Chat ripresa dalla memoria" });

  // Testo incollato molto lungo: diventa un documento, così entrano solo i brani utili.
  const asked = espandi(input.text, chat.workspace) ?? input.text; let text = asked; const fresh: Doc[] = []; const ids = new Set(input.docs || []), limit = engine.ctx - Math.min(4096, Math.floor(engine.ctx / 4));
  if (text.length > 4000 && await engine.count(text) > engine.ctx * PASTE_AS_DOC) {
    const lines = text.trim().split("\n"), tail = lines.at(-1)!.length < 400 && lines.length > 1 ? lines.pop()! : "", head = !tail && lines[0].length < 400 && lines.length > 1 ? lines.shift()! : "", body = lines.join("\n");
    fresh.push(store.addDoc({ chat: chatId, name: "testo incollato", kind: "txt", text: body, path: "", tokens: await engine.count(body), pages: 0 })); text = tail || head || "Riassumi questo testo.";
  }
  const all = store.docs(chatId).filter(d => d.kind !== "img");
  for (const d of all) { if (!d.tokens) { d.tokens = await engine.count(d.text); store.setDocTokens(d.id, d.tokens); } if (ids.has(d.id)) fresh.push(d); }

  // Domande che riguardano tutto il documento: se è più grande dello spazio si legge per intero, a tappe.
  const notes = new Map<string, string>();
  if (WANTS_ALL.test(text)) for (const d of fresh.length ? fresh : all.filter(d => !past.some(r => metaOf(r).docs?.some(x => x.id === d.id && x.mode !== "brani")))) {
    if (d.tokens <= limit * 0.35) continue; const plan = planWhole(engine, d); if (plan.seconds > WHOLE_MAX_SEC && !/tutto|per intero|complet/i.test(text)) continue;
    const saved = engine.rereadSec(past.length ? 4000 : 0) > 1 && await engine.mark("lettura"); if (!saved) engine.detach();
    if (plan.todo) emit({ t: "stato", x: `Leggo tutto ${d.name}, circa ${plan.seconds < 60 ? Math.ceil(plan.seconds / 5) * 5 + " secondi" : Math.ceil(plan.seconds / 60) + " minuti"}` });
    try { notes.set(d.id, await readWhole(engine, d, Math.floor(limit * 0.4 / Math.max(1, fresh.length)), (k, n) => emit({ t: "stato", x: `Leggo ${d.name}: parte ${k} di ${n}` }), signal)); } finally { if (saved) { await engine.back("lettura"); engine.dropMark("lettura"); } else await engine.switchTo(chatId); }
  }
  if (chat.auto === PIANO && chat.workspace) text += PIANO_NOTA;
  const u = await composeUser(engine, text || "Descrivi il contenuto.", fresh, all, past, { chat, notes });
  const userId = store.add({ chat: chatId, role: "user", content: input.text, sent: u.sent, meta: JSON.stringify({ docs: u.docs.length ? u.docs : undefined, images: images.length ? images : undefined, recalled: u.recalled.length ? u.recalled : undefined }) });
  emit({ t: "utente", id: userId, docs: u.docs, recalled: u.recalled.length });

  const tools = toolsOf(chat), seen = new Map<string, { n: number; hash: string; row: number }>(); let lastErr = "", mark: { name: string; row: number } | undefined, marking: Promise<boolean> | undefined, checks = 0, goOn = 0, again = 0, spinto = false, fence = "", dirtyFiles = false, stopAsked = false, watch: Watch | undefined;
  const totals = { prompt: 0, cached: 0, evaluated: 0, output: 0, ppSpeed: 0, tgSpeed: 0, firstTokenMs: 0, totalMs: 0, steps: 0 };
  const add = (s: any, first: boolean) => { totals.prompt = s.prompt; totals.cached += s.cached; totals.evaluated += s.evaluated; totals.output += s.output; totals.ppSpeed = s.ppSpeed; totals.tgSpeed = s.tgSpeed; totals.totalMs += s.totalMs; totals.steps++; if (s.blind) (totals as any).blind = true; if (first) totals.firstTokenMs = s.firstTokenMs; };
  const auto = (sent: string, meta: any) => store.add({ chat: chatId, role: "user", content: "", sent, meta: JSON.stringify({ auto: true, ...meta }) });
  const snap = (root: string, rel: string, before: Buffer | null, after: string) => { dirtyFiles = true; if ((before?.length || 0) < 5e6) store.addSnap({ chat: chatId, turn: userId, root, path: rel, before, after: sha(after) }); };
  const fileList = () => { const m = new Map<string, { path: string; add: number; del: number; created?: boolean }>(); for (const s of store.snaps(chatId, userId)) if (!m.has(s.path)) { let now = ""; try { now = fs.readFileSync(path.join(s.root, s.path), "utf8"); } catch {} m.set(s.path, { path: s.path, created: s.before === null || undefined, ...changed(s.before ? Buffer.from(s.before).toString("utf8") : "", now) }); } return [...m.values()]; };

  const exec: Exec = async (c, chat, ask) => {
    const ext = mcpCall(c.name, c.args, attivi(chat)); if (c.name === "mcp_find") return cerca(String(c.args.names ?? c.args.query ?? c.args.name ?? ""), attivi(chat));
    const rule = ext ? `mcp:${ext.server}/${ext.tool}` : c.name === "run" ? String(c.args.command) : undefined, mine = c.name === "edit" || c.name === "write", git = mine && NEL_GIT.test(path.normalize(String(c.args.path ?? "")));
    if (chat.auto === PIANO && NEEDS_OK.has(c.name)) throw new Error("sei in modalità piano: non si modifica nulla e non si eseguono comandi. Scrivi il piano e fermati");
    if ((NEEDS_OK.has(c.name) || ext) && !(chat.auto === 2 || (chat.auto === 1 && mine && !git) || (rule && allowed(chat).includes(rule))) && !await approve({ ...c, ext, rule })) throw new Error("l'utente non ha autorizzato l'operazione: chiedi come procedere");
    if (ext) { const r = await usaMcp(ext.server, ext.tool, ext.args, signal), t = clip(r.text, toolChars()); if (r.error) throw new Error(t); return t; }
    if (c.name === "run" && chat.workspace) {
      // Uno script può cambiare molti file: si confronta il progetto prima e dopo, così annulla e verifica valgono anche qui.
      watch ??= new Watch(chat.workspace); watch.before(); const root = fs.realpathSync(chat.workspace);
      try { return await runTool(c.name, c.args, { workspace: chat.workspace, signal, maxChars: toolChars() }); } finally { for (const x of watch.after()) snap(root, x.rel, x.before, dropBom(path.join(root, x.rel), x.before, x.after)); }
    }
    return runTool(c.name, c.args, { workspace: chat.workspace, signal, maxChars: toolChars(), snap, ask, recall: (id, q) => recall(chat, id, q, toolChars()) });
  };

  for (let step = 0; ; step++) {
    if (marking) { if (!await marking) mark = undefined; marking = undefined; }
    const room = await makeRoom(engine, chat, { signal, mark, onStart: () => emit({ t: "stato", x: "Libero spazio nel contesto" }) });
    if (room.did) { emit({ t: "spazio", ...room }); chat = store.chat(chatId)!; seen.clear(); if (room.did === "riassunto") mark = undefined; }
    const rows = store.rows(chatId, chat.keepFrom), use = await measure(engine, chat, rows);
    emit({ t: "contesto", ...use });
    let text = "", thought = "", r, shown = 0; const reopen = fence; let head = reopen ? "" : undefined; fence = ""; // continuazione dentro un blocco di codice: lo si riapre qui, se non lo fa il modello
    try {
      r = await engine.generate({ messages: toMessages(chat, rows, imageUrl), tools, effort: chat.effort, maxTokens: maxOut(use), signal,
        onText: x => { if (head !== undefined) { head += x; if (head.trimStart().length < 3) return; x = /^\s*```/.test(head) ? head : reopen + head; head = undefined; } text += x; emit({ t: "testo", x }); }, onReasoning: x => { thought += x; emit({ t: "pensa", x }); }, onProgress: (d, n) => emit({ t: "leggo", d, n }),
        // Una modifica lunga richiede decine di secondi: si mostra cosa sta scrivendo.
        onCall: (name, a) => { const what = ({ edit: "la modifica", write: "il file", run: "il comando" } as any)[name]; if (!what || a.length < 160 || Date.now() - shown < 400) return; shown = Date.now(); const f = /"(?:path|file_path)"\s*:\s*"((?:[^"\\]|\\.){1,80})"/.exec(a)?.[1]; emit({ t: "stato", x: `Scrivo ${what}${f ? " " + f.replace(/\\(.)/g, "$1") : ""}${a.length > 600 ? `, ${num(a.length)} caratteri` : ""}` }); } });
    } catch (e) { if (!signal.aborted) { if (!text) throw e; lastErr = (e as Error).message; } }
    if (!r) {
      const files = fileList(), id = text || thought ? store.add({ chat: chatId, role: "assistant", content: text, sent: text || "(interrotto)", reasoning: thought, meta: JSON.stringify({ stopped: true, files: files.length ? files : undefined }) }) : 0;
      if (lastErr) emit({ t: "errore", x: lastErr }); emit({ t: "fine", id, stopped: true, files }); return;
    }
    if (reopen && r.content && !/^\s*```/.test(r.content)) r.content = reopen + r.content;
    const s = r.stats; if (!vision) engine.learn(pesoDi(tools), use.total, s.prompt);
    const pics = rows.reduce((k, x) => k + (metaOf(x).images?.length || 0), 0); if (pics && s.prompt) engine.imageCost = Math.min(4000, Math.max(50, Math.round(engine.imageCost + (s.prompt - use.total) / pics)));
    add(s, !step);
    // Si è incantato mentre ragionava, senza scrivere nulla: una risposta vuota non serve a nessuno, si riprova una volta.
    if (r.finish === "ripetizione" && !r.content.trim() && !r.toolCalls.length && again++ < 1) { emit({ t: "pensa", x: "\n\n[Si ripeteva: riprovo]\n\n" }); emit({ t: "stato", x: "Il modello si ripeteva, riprovo" }); continue; }
    let raw = r.toolCalls.map(c => ({ id: c.id as string, name: c.function.name as string, raw: c.function.arguments as string }));
    if (!raw.length && tools.length) raw = leakedCalls(r.content || r.reasoning).map(c => ({ id: "c" + crypto.randomBytes(5).toString("hex"), ...c }));
    const calls = raw.map(c => ({ id: c.id, ...repairCall(c.name, c.raw) })), cut = r.finish === "length" || r.finish === "ripetizione", loop = r.finish === "ripetizione" || undefined, last = !calls.length || stopAsked;
    const files = last ? fileList() : [];
    const id = store.add({ chat: chatId, role: "assistant", content: r.content, sent: r.content, reasoning: r.reasoning, calls: calls.length && !last ? JSON.stringify(calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } }))) : "", meta: JSON.stringify(last ? { stats: totals, cut: cut || undefined, loop, files: files.length ? files : undefined } : { cut: cut || undefined }) });

    if (last) {
      // La finestra si è riempita a metà risposta: al prossimo giro si libera spazio e la risposta continua da sola.
      if (cut && !loop && r.content.trim() && !stopAsked && goOn < MAX_GO_ON && s.output > 400) {
        goOn++; const marks = r.content.match(/^\s*```\w*/gm) || [], open = marks.length % 2; if (open) fence = marks.at(-1)!.trim() + "\n"; store.setMeta(id, { cut: undefined, goes: true });
        emit({ t: "stato", x: "Continuo la risposta" }); // Fare spazio può togliere la risposta dalla vista: richiesta e ultime righe viaggiano con il messaggio.
        const ask = input.text.trim(), tail = r.content.slice(-2400), from = tail.indexOf("\n") + 1;
        auto(`[Continua] La risposta si è interrotta per mancanza di spazio. ${ask ? `La richiesta era: «${ask.length > 1500 ? ask.slice(0, 1500) + "…" : ask}»\n` : ""}Le ultime righe che hai scritto sono:\n<<<\n${tail.slice(from > 600 ? 0 : from)}\n>>>\nProsegui dal carattere successivo, senza ripetere quelle righe, senza ricominciare e senza commentare.${open ? " Eri dentro un blocco di codice, che è già riaperto: scrivi subito il codice." : ""}`, { goes: true }); continue;
      }
      // Verifica scelta dall'utente: se fallisce, l'errore torna al modello finché non è a posto.
      if (chat.verify && chat.workspace && dirtyFiles && !stopAsked && !cut && checks < MAX_VERIFY) {
        emit({ t: "stato", x: "Verifico: " + chat.verify }); const v = await shell(chat.verify, chat.workspace, signal); signal.throwIfAborted(); checks++; dirtyFiles = false;
        const good = v.code === 0; store.setMeta(id, { ...metaOf({ meta: JSON.stringify({ stats: totals, files }) } as Row), verify: { cmd: chat.verify, ok: good, out: clip(v.out, 3000) } }); emit({ t: "verifica", ok: good, cmd: chat.verify, x: clip(v.out, 3000) });
        if (!good) { auto(`[Verifica automatica] Il comando "${chat.verify}" è fallito (codice ${v.code}):\n${clip(v.out, Math.min(6000, toolChars()))}\n\nCorreggi la causa. Se l'errore non dipende dalle tue modifiche, spiegalo e fermati.`, { verify: true }); continue; }
      }
      // Ha scritto la modifica nella risposta invece di farla: succede ai modelli piccoli o molto compressi. Glielo si dice, una volta sola.
      if (!spinto && chat.workspace && chat.auto !== PIANO && !files.length && !cut && !stopAsked && soloDetto(input.text, r.content) && tools.some(t => t.function.name === "edit")) {
        spinto = true; emit({ t: "stato", x: "Nessun file è cambiato: chiedo di applicare la modifica" });
        auto("[Nessun file è cambiato] Hai scritto il codice nella risposta, ma i file del progetto sono come prima. Applica adesso la modifica con edit o write, poi controlla il risultato. Se non c'è nulla da modificare, dillo in una riga.", {}); continue;
      }
      const rows = store.rows(chatId, chat.keepFrom); emit({ t: "contesto", ...(await measure(engine, chat, rows)) }); emit({ t: "fine", id, stats: totals, cut, loop, files }); return;
    }
    // Primo passaggio con strumenti: salvo il punto a cui tornare se il lavoro riempie la finestra. Intanto gli strumenti lavorano.
    if (!mark && !vision && engine.rereadSec(s.prompt + s.output) > 1) { mark = { name: "turno", row: id }; marking = engine.mark("turno"); }

    for (const c of calls) {
      emit({ t: "strumento", id: c.id, name: c.name, args: c.args }); let out = "", error = false, notes = false; const key = c.name + JSON.stringify(c.args), before = seen.get(key);
      try {
        if (signal.aborted) throw new Error("interrotto dall'utente");
        if (cut && c === calls.at(-1)) throw new Error("la chiamata è stata troncata perché troppo lunga e non è stata eseguita: dividi il lavoro in parti più piccole");
        if (c.bad) throw new Error("parametri non validi: servono in formato JSON");
        if (before && before.n >= 3) throw new Error("hai già fatto questa stessa chiamata 3 volte: cambia approccio o rispondi con ciò che sai");
        chat = store.chat(chatId)!; permesso(c, tools, attivi(chat));
        if (c.name === "explore" || c.name === "delegate") {
          if (marking) { if (!await marking) mark = undefined; marking = undefined; } // il punto del turno va salvato prima che il motore si metta a leggere altro
          out = c.name === "explore" ? await explore(chat, String(c.args.question || ""), c.id, emit, signal, add) : await delegate(chat, c.args, c.id, emit, signal, add, exec); notes = true;
        } else out = await exec(c, chat, /per intero|interamente|tutto il (file|contenuto|testo)|complet/i.test(asked) ? undefined : asked);
      } catch (e) { error = true; out = "Errore: " + ((e as Error).message || String(e)); }
      // Stesso esito di prima, ancora visibile: basta dirlo.
      const h = sha(out), same = !error && before?.hash === h && out.length > 400, sent = same ? "[identico all'esito della stessa chiamata fatta prima, che hai già qui sopra]" : out;
      const row = store.add({ chat: chatId, role: "tool", content: out, sent, callId: c.id, name: c.name, meta: JSON.stringify({ error: error || undefined, args: c.args, notes: notes || undefined }) }); seen.set(key, { n: (before?.n || 0) + 1, hash: h, row });
      emit({ t: "esito", id: c.id, x: out.slice(0, 4000), error });
    }
    if (marking) { if (!await marking) mark = undefined; marking = undefined; }
    if (signal.aborted) { emit({ t: "fine", id, stopped: true, files: fileList() }); return; }
    if (step >= MAX_STEPS - 1) { stopAsked = true; auto("[Limite di passaggi raggiunto] Fermati qui: scrivi cosa hai fatto e cosa resta da fare, senza usare strumenti.", {}); }
  }
}
/** La richiesta chiede di cambiare i file, e la risposta contiene solo codice da copiare? Le domande ("come si corregge...?") non contano. */
export const soloDetto = (chiesto: string, risposta: string): boolean => /^\s*```/m.test(risposta) && !/\?\s*$/.test(chiesto) && !/\b(non|senza)\s+(\S+\s+){0,2}(modific|tocc|cambi)|\b(don't|do not|without)\s+(\S+\s+){0,2}(chang|edit|modif|touch)/i.test(chiesto)
  && /\b(corregg|modific|sistem|aggiung|implement|rinomin|sostitui|aggiorn|elimin|rimuov|rifattorizz|fix|edit|refactor|add|update|rename|remove|replace)/i.test(chiesto);
const sha = (s: string) => crypto.createHash("sha1").update(s).digest("hex");
export const allowed = (c: Chat): string[] => { try { return JSON.parse(c.allow || "[]"); } catch { return []; } };

/**
 * Esplora e dimentica. Il modello indaga partendo dalla conversazione già in memoria, poi il motore torna al punto di partenza
 * e nella chat entrano solo gli appunti, con le righe citate ricopiate dai file veri.
 */
async function explore(chat: Chat, question: string, callId: string, emit: Emit, signal: AbortSignal, add: (s: any, first: boolean) => void): Promise<string> {
  if (!question.trim()) throw new Error('manca il parametro "question"');
  const base = toMessages(chat, store.rows(chat.id, chat.keepFrom), imageUrl), tools = toolsOf(chat), start = await engine.count(JSON.stringify(base)),
    // Quanto leggere al massimo: circa 60 secondi alla velocità misurata, e comunque entro la finestra.
    limit = Math.min(engine.ctx - 1500, start + Math.max(12000, Math.min(48000, (engine.speed.read || 600) * 60))), saved = await engine.mark("esplora"), visited = new Set<string>(); let looking = question; // la domanda più le parole cercate: spesso il codice è in un'altra lingua
  const msgs: Msg[] = [...base, { role: "tool", tool_call_id: callId, name: "explore", content: `Esplorazione avviata. Domanda: ${question}\nUsa gli strumenti di lettura (${[...READ_ONLY].filter(n => tools.some(t => t.function.name === n)).join(", ")}) per trovare la risposta. Ciò che leggi verrà dimenticato: alla fine resteranno solo gli appunti che scrivi. Quando sai rispondere, scrivi gli appunti: la risposta e i fatti utili, ognuno con ${chat.workspace ? "il riferimento file:riga, per esempio src/a.ts:42" : "l'indirizzo della pagina"}. Massimo 250 parole.` }];
  const keep = (m: Partial<Row>) => store.add({ chat: chat.id, side: callId, role: "tool", ...m } as any); let report = "", used = 0, asked = false; const seen = new Map<string, number>();
  try {
    for (let step = 0; ; step++) {
      if (!asked && (step >= MAX_EXPLORE || used > limit * 0.88)) { asked = true; msgs.push({ role: "user", content: "Basta così. Scrivi ora gli appunti, senza usare altri strumenti." }); }
      const room = engine.ctx - (used || await engine.count(JSON.stringify(msgs))) - 200; if (room < 300) break;
      const r = await engine.generate({ messages: msgs, tools, effort: chat.effort, maxTokens: Math.min(asked ? 1200 : 2500, room), signal, onProgress: (d, n) => emit({ t: "leggo", d, n }) }); add(r.stats, false); used = r.stats.prompt + r.stats.output;
      const calls = asked ? [] : r.toolCalls.map(c => ({ id: c.id, ...repairCall(c.function.name, c.function.arguments) }));
      if (!calls.length) { report = r.content.trim() || r.reasoning.trim().slice(-1500); if (report || asked) break; asked = true; msgs.push({ role: "assistant", content: "(nessun appunto)" }, { role: "user", content: "Scrivi gli appunti." }); continue; }
      msgs.push({ role: "assistant", content: r.content, ...(r.reasoning ? { reasoning_content: r.reasoning } : {}), tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
      for (const c of calls) {
        emit({ t: "esplora", id: callId, name: c.name, args: c.args }); let out = "", error = false; const key = c.name + JSON.stringify(c.args), n = (seen.get(key) || 0) + 1; seen.set(key, n);
        try {
          signal.throwIfAborted(); if (c.name === "search") looking += " " + String(c.args.regex || "").replace(/\\[a-z]/g, " "); if (!READ_ONLY.has(c.name)) throw new Error("durante un'esplorazione si può solo leggere"); permesso(c, tools, []); if (c.bad) throw new Error("parametri non validi"); if (n > 1) throw new Error("già letto qui sopra");
          const left = Math.max(1500, Math.floor((limit - used) * 2.6 / calls.length)); out = await runTool(c.name, c.args, { workspace: chat.workspace, signal, numbered: true, maxChars: Math.min(toolChars(), left), focus: looking, recall: (id, q) => recall(chat, id, q, 6000) }); if (c.args.url || c.name === "read") visited.add(c.args.url || c.args.path);
        } catch (e) { signal.throwIfAborted(); error = true; out = "Errore: " + (e as Error).message; }
        keep({ content: out, callId: c.id, name: c.name, meta: JSON.stringify({ args: c.args, error: error || undefined }) }); used += Math.ceil(out.length / 3); msgs.push({ role: "tool", tool_call_id: c.id, name: c.name, content: out });
      }
    }
  } finally { if (saved) { await engine.back("esplora"); engine.dropMark("esplora"); } }
  if (!report) throw new Error("l'esplorazione non ha prodotto appunti: restringi la domanda o leggi direttamente i file");
  return cite(chat.workspace, report).text + `\n\n[Esplorazione conclusa${visited.size ? `, già letti: ${[...visited].slice(0, 20).join(", ")}` : ""}. Rispondi usando questi appunti. Rileggi un file solo per modificarlo o se manca un fatto preciso.]`;
}

/** Un modello può chiamare uno strumento che non gli è stato dato: per esempio cercare sul web quando l'utente l'ha lasciato spento. Qui si ferma. */
function permesso(c: { name: string; args: any }, tools: any[], server: string[]): void {
  if (tools.some(t => t.function.name === c.name) || mcpCall(c.name, c.args, server)) return;
  throw new Error(c.name.startsWith("web_") ? "il web è spento in questa chat e può accenderlo solo l'utente: vai avanti senza, o diglielo" : `strumento sconosciuto: ${c.name}. ${tools.length ? "Disponibili: " + tools.map(t => t.function.name).join(", ") : "In questa chat non ci sono strumenti: rispondi a parole"}`);
}

/**
 * Affida un lavoro a un aiutante che parte con il contesto vuoto: legge solo le proprie istruzioni e il compito, lavora, e nella chat torna il resoconto.
 * Il motore salva il punto e poi ci torna: la conversazione principale non si rilegge.
 */
async function delegate(chat: Chat, args: any, callId: string, emit: Emit, signal: AbortSignal, add: (s: any, first: boolean) => void, exec: Exec): Promise<string> {
  const task = String(args.task || "").trim(); if (!task) throw new Error('manca il parametro "task"'); const want = String(args.agent || "").trim().toLowerCase();
  const who = want ? agenti(chat.workspace).find(a => a.id === want || a.id === "progetto:" + want || a.nome.toLowerCase() === want) : undefined, permessi = toolsOf(chat).map(t => t.function.name as string), me: Chat & Kit = { ...chat, permessi, agent: who?.id || "", team: 0, summary: "", effort: who?.ragionamento || chat.effort };
  me.system = systemPrompt(me) + "\n\nLavori per un altro assistente, che non vede ciò che fai: conosce solo il tuo resoconto. Svolgi il compito e basta, senza fare domande. Alla fine scrivi il resoconto, massimo 200 parole: che cosa hai fatto, i riferimenti file:riga, l'esito dei controlli, che cosa resta o non va.";
  // Un aiutante non ha mai più permessi della chat: senza questo, scegliendo il Ricercatore il modello si accenderebbe il web da solo.
  const tools = toolsOf(me, true); if (who?.strumenti?.length && !tools.length) throw new Error(`${who.nome} ha bisogno di strumenti che in questa chat sono spenti: ${who.strumenti.join(", ")}. Fai con quelli che hai, o chiedi all'utente di accenderli`);
  const saved = await engine.mark("aiutante"); if (!saved) engine.detach(); const msgs: Msg[] = [{ role: "system", content: me.system }, { role: "user", content: task }], seen = new Map<string, number>(), touched = new Set<string>(); let report = "", used = 0, asked = false;
  const END = "Fermati qui e scrivi ora il resoconto, senza usare altri strumenti.";
  try {
    for (let step = 0; ; step++) {
      if (!asked && (step >= MAX_HELPER || used > engine.ctx * 0.8)) { asked = true; msgs.push({ role: "user", content: END }); }
      const room = engine.ctx - (used || await engine.count(JSON.stringify([msgs, tools]))) - 200; if (room < 300) break;
      const r = await engine.generate({ messages: msgs, tools, effort: me.effort, maxTokens: Math.min(asked ? 1200 : 16000, room), signal, onProgress: (d, n) => emit({ t: "leggo", d, n }) }); add(r.stats, false); used = r.stats.prompt + r.stats.output;
      let raw = r.toolCalls.map(c => ({ id: c.id as string, name: c.function.name as string, raw: c.function.arguments as string })); if (!raw.length) raw = leakedCalls(r.content || r.reasoning).map(c => ({ id: "c" + crypto.randomBytes(5).toString("hex"), ...c }));
      const calls = asked ? [] : raw.map(c => ({ id: c.id, ...repairCall(c.name, c.raw) })), cut = r.finish === "length" || r.finish === "ripetizione";
      if (!calls.length) { report = r.content.trim() || r.reasoning.trim().slice(-1500); if (report || asked) break; asked = true; msgs.push({ role: "assistant", content: "(vuoto)" }, { role: "user", content: END }); continue; }
      msgs.push({ role: "assistant", content: r.content, ...(r.reasoning ? { reasoning_content: r.reasoning } : {}), tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
      for (const c of calls) {
        emit({ t: "esplora", id: callId, name: c.name, args: c.args }); let out = "", error = false; const key = c.name + JSON.stringify(c.args), n = (seen.get(key) || 0) + 1; seen.set(key, n);
        try {
          signal.throwIfAborted(); if (cut && c === calls.at(-1)) throw new Error("la chiamata è stata troncata perché troppo lunga e non è stata eseguita: dividi il lavoro in parti più piccole"); if (c.bad) throw new Error("parametri non validi: servono in formato JSON"); if (n > 3) throw new Error("hai già fatto questa stessa chiamata 3 volte: cambia approccio");
          permesso(c, tools, attivi(me));
          out = await exec(c, { ...me, auto: store.chat(chat.id)!.auto, allow: store.chat(chat.id)!.allow }, task); if (c.name === "edit" || c.name === "write") touched.add(String(c.args.path));
        } catch (e) { signal.throwIfAborted(); error = true; out = "Errore: " + (e as Error).message; }
        store.add({ chat: chat.id, side: callId, role: "tool", content: out, callId: c.id, name: c.name, meta: JSON.stringify({ args: c.args, error: error || undefined }) }); used += Math.ceil(out.length / 3); msgs.push({ role: "tool", tool_call_id: c.id, name: c.name, content: out });
      }
    }
  } finally { if (saved) { await engine.back("aiutante"); engine.dropMark("aiutante"); } }
  if (!report) throw new Error("l'aiutante non ha consegnato un resoconto: dividi il lavoro in parti più piccole");
  return `${cite(chat.workspace, report).text}\n\n[Lavoro concluso da ${who?.nome || "un aiutante"}${touched.size ? `, file toccati: ${[...touched].slice(0, 20).join(", ")}` : ", nessun file modificato"}]`;
}

// ---- tempi morti ----
/** Dopo la risposta: se la finestra si sta riempiendo la compatta adesso, poi rilegge la nuova versione. L'utente non aspetta mai. */
export async function settle(chatId: string, signal: AbortSignal): Promise<void> {
  const chat = store.chat(chatId); if (!chat || engine.state !== "pronto" || !engine.b?.caps.slots) return;
  const rows = store.rows(chatId, chat.keepFrom); if (!rows.length || rows.some(r => metaOf(r).images?.length)) return;
  const u = await measure(engine, chat, rows); let did = "";
  if (u.total > u.limit * 0.6) {
    const saved = await engine.mark("quiete");
    try { did = (await makeRoom(engine, chat, { signal, at: 0.6 })).did; } catch (e) { if (saved && signal.aborted) await engine.back("quiete"); throw e; } finally { engine.dropMark("quiete"); }
  }
  signal.throwIfAborted(); const now = store.chat(chatId)!; await engine.warm(toMessages(now, store.rows(chatId, now.keepFrom)), toolsOf(now), now.effort, signal); void did;
}
export interface Draft { model?: string; effort?: Effort; workspace?: string; web?: boolean; agent?: string; mcp?: string; team?: boolean }
/** Appena si capisce cosa serve (una chat aperta, le prime lettere, un allegato) carica il modello e legge la parte già nota. */
export async function prepare(chatId: string | undefined, draft: Draft, docs: string[], signal: AbortSignal): Promise<void> {
  const chat = chatId ? store.chat(chatId) : undefined, model = await modelFor(chat?.model || draft.model || loadSettings().model), rows = chat ? store.rows(chat.id, chat.keepFrom) : [];
  if (rows.some(r => metaOf(r).images?.length)) return;
  // Il caricamento non si interrompe: se nel frattempo arriva il messaggio, lo aspetta invece di ripartire da zero.
  await engine.ensure(model, loadSettings().ctx, false); signal.throwIfAborted(); if (!engine.b?.warm) return;
  await engine.switchTo(chat?.id || "bozza"); const conf: Kit = chat || { workspace: draft.workspace || "", web: draft.web ? 1 : 0, agent: draft.agent || "", mcp: draft.mcp || "[]", team: draft.team ? 1 : 0 }, system = chat?.system || systemPrompt(conf);
  const fresh: Doc[] = []; if (chat) for (const d of store.docs(chat.id)) if (docs.includes(d.id) && d.kind !== "img") { if (!d.tokens) { d.tokens = await engine.count(d.text); store.setDocTokens(d.id, d.tokens); } fresh.push(d); }
  const head = fresh.length ? (await composeUser(engine, "", fresh, [], rows)).whole : "";
  await engine.warm(toMessages({ ...(chat || {} as Chat), system, summary: chat?.summary || "" }, rows), toolsOf(conf), chat?.effort || draft.effort || loadSettings().effort, signal, head ? head + "\n\n" : "");
}

/** Riporta i file com'erano prima del turno indicato. Non tocca quelli cambiati da altri nel frattempo. */
export function undo(chatId: string, turnId: number): { done: string[]; skipped: string[] } {
  const snaps = store.snaps(chatId, turnId), first = new Map<string, typeof snaps[0]>(), last = new Map<string, string>(), done: string[] = [], skipped: string[] = [];
  for (const s of snaps) { const k = path.join(s.root, s.path); if (!first.has(k)) first.set(k, s); last.set(k, s.after); }
  for (const [f, s] of first) {
    let now: string | null = null; try { now = fs.readFileSync(f, "utf8"); } catch {}
    if (now !== null && sha(now) !== last.get(f)) { skipped.push(s.path); continue; }
    if (s.before === null) fs.rmSync(f, { force: true }); else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s.before); } done.push(s.path);
  }
  if (done.length) store.add({ chat: chatId, role: "user", content: "", sent: `[L'utente ha annullato le tue modifiche a: ${done.join(", ")}. Questi file sono tornati come prima.]`, meta: JSON.stringify({ auto: true }) });
  if (!skipped.length) store.dropSnaps(chatId, turnId); return { done, skipped };
}
