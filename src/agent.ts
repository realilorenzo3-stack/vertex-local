// Un turno di conversazione: compone il contesto, genera, esegue gli strumenti, verifica, salva.
// Più il lavoro nei tempi morti: compattazione e prelettura mentre l'utente legge o scrive.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DIRS, loadSettings, utile, type Effort } from "./config.ts";
import { sistema } from "./sistema/index.ts";
import { avvia } from "./processo.ts";
import { engine, speeds, type Msg } from "./engine.ts";
import { listModels, type Model } from "./models.ts";
import { perPrimo } from "./consigli.ts";
import { AMPIA, PIENA } from "./backends/unica.ts";
import { haBozze } from "./backends/piano.ts";
import { lmsModels, serverModels } from "./backends/remote.ts";
import { store, type Chat, type Doc, type Row } from "./store.ts";
import { affollata, avvisoBrani, aVuoto, composeUser, daGuardare, GUARDA, maiAperto, makeRoom, measure, metaOf, prudente, quotaDoc, servono, sordi, spazioDoc, systemPrompt, toMessages, vistoFinora, vuota, VUOTE_MAX, type Usage } from "./context.ts";
import { cite, planWhole, readWhole, recall, WANTS_ALL } from "./memory.ts";
import { clip, leakedCalls, pesoDi, READ_ONLY, repairCall, runTool, toolsOf, type Kit } from "./tools.ts";
import { espandi } from "./agenti.ts";
import { conLingua, locale, pm, tr } from "./lingua.ts";
import { attivi, collegaMcp } from "./mcp.ts";
import { fatti, fileCambiati, fonte, inFila, officina, permesso, PIANO, SENZA_COPIA, sha, SOSPETTO, toolChars, type Approve, type Call, type Emit } from "./officina.ts";
import { affida, inCorso, richiesti } from "./squadra.ts";
export { engine } from "./engine.ts";
export { allowed, fileCambiati, indirizzoNoto, nelGit, PIANO, type Approve, type Call, type Emit } from "./officina.ts";

const PIANO_NOTA = () => pm("\n\n[Modalità piano: leggi ciò che serve, poi scrivi un piano a passi numerati, con i file da toccare e come controllare il risultato. Non modificare nulla: deciderà l'utente se procedere.]");
const MAX_STEPS = 60, MAX_UGUALI = 8, MAX_EXPLORE = 12, MAX_VERIFY = 3, MAX_GO_ON = 3, PASTE_AS_DOC = 0.3, WHOLE_MAX_SEC = 240;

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
  if (id && !m) throw new Error(/^(lmstudio|server):/.test(id) ? tr`${id.split(":").slice(id.startsWith("server") ? 2 : 1).join(":")} non è disponibile: il suo server è spento o non risponde.` : tr`Il modello ${id} non è più sul PC: scegline un altro in alto a destra.`);
  m ??= all.find(x => x.id === loadSettings().model) || all[0];
  if (!m) throw new Error(tr("Nessun modello trovato: scaricane uno dalla pagina Modelli.")); return m;
}
const mime = (f: string) => ({ ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp" } as any)[path.extname(f).toLowerCase()] || "image/jpeg";
const imageUrl = (f: string) => `data:${mime(f)};base64,${fs.readFileSync(path.join(DIRS.files, path.basename(f))).toString("base64")}`;
const num = (n: number) => n.toLocaleString(locale());
/** Per capire quale finestra serve prima di caricare il modello: 3,3 caratteri per token, un po' meno del vero per non restare corti. */
const aOcchio = (t: string) => Math.ceil((t || "").length / 3.3);
/** Un testo incollato così lungo viene trattato come un documento. */
const LUNGO = 4000;
const conta = async (d: Doc[]) => { for (const x of d) if (!x.tokens) { x.tokens = await engine.count(x.text); store.setDocTokens(x.id, x.tokens); } return d; };
/** Carica il modello con la finestra giusta: con quella automatica, abbastanza ampia per i documenti della chat. Prima si stima, poi si contano i token davvero: quasi sempre la stima basta. */
async function preparaMotore(model: Model, chat: Chat, rows: Row[], fresh: Doc[], text: string, vision: boolean, squadra: number, signal?: AbortSignal, attesa: () => void = () => {}): Promise<void> {
  const scelta = loadSettings().ctx, rileggi = (n: number) => engine.model?.id === model.id ? engine.rereadSec(n) : n / (speeds()[model.id]?.read || (sistema.unificata ? 120 : 500)), noto = () => engine.state === "pronto" && engine.model?.id === model.id;
  if (text.length > LUNGO) { fresh = [...fresh, { id: "", chat: chat.id, name: "", kind: "txt", text, path: "", tokens: noto() ? await engine.count(text) : aOcchio(text), pages: 0 }]; text = ""; }
  // Dove una chat lunga fa rinunciare alle bozze, la finestra deve contenere anche la conversazione. Altrove quella normale è già la più ampia, e la conversazione si riassume.
  const bozze = !scelta && sistema.unificata && haBozze(model) && (noto() ? !!(engine.b?.ampia || engine.b?.persa || engine.b && engine.ctx > (engine.b.base || Infinity)) : !!(await sistema.scheda())?.bozze), conto = (t: string) => noto() ? engine.count(t) : aOcchio(t);
  const serve = scelta ? undefined : Math.max(await servono(chat, rows, fresh, text, conto, rileggi), bozze ? perChat((await measure({ count: async t => conto(t), ctx: 0 }, chat, rows)).total + await conto(text), noto() ? engine.ampia : AMPIA) : 0);
  if (!engine.pronto(model, scelta, vision, squadra, serve)) attesa(); await engine.ensure(model, scelta, vision, signal, squadra, serve); await conta(fresh.filter(d => d.id));
  if (serve) { const vero = await servono(chat, rows, fresh, text, t => engine.count(t), rileggi); if (engine.cresce(vero)) { attesa(); await engine.ensure(model, scelta, vision, signal, squadra, vero); } }
}
/** La finestra che serve a una conversazione, con lo spazio per continuare: al massimo quella ampia. Oltre si riassume. */
export const perChat = (token: number, ampia = PIENA): number => Math.min(Math.floor(utile(ampia) / 1.1), Math.ceil(token / .8));
/** La risposta può usare tutto lo spazio libero. Il tetto serve solo contro i modelli che non si fermano più. */
const maxOut = (u: Usage) => Math.max(256, Math.min(32768, u.ctx - u.total - 64));
/** Esegue un comando dell'utente (la verifica), con lo stesso limite di tempo degli strumenti ma più lungo. */
const shell = async (cmd: string, cwd: string, signal: AbortSignal) => { const r = await avvia(sistema.verifica(cmd), cwd, 300000, signal); return { code: r.fermato ? r.codice || 1 : r.codice, out: r.testo + (r.fermato === "tempo" ? pm("\n[interrotto dopo 5 minuti]") : "") }; };

export interface Input { text: string; docs?: string[]; images?: string[]; from?: number }
export const turn = (chatId: string, input: Input, emit: Emit, approve: Approve, signal: AbortSignal): Promise<void> => conLingua(store.chat(chatId)?.lingua, () => giro(chatId, input, emit, approve, signal));
async function giro(chatId: string, input: Input, emit: Emit, approve: Approve, signal: AbortSignal): Promise<void> {
  let chat = store.chat(chatId); if (!chat) throw new Error(tr("chat inesistente"));
  const model = await modelFor(chat.model);
  await collegaMcp(attivi(chat), n => emit({ t: "stato", x: tr`Collego ${n}` })); signal.throwIfAborted();
  // Rifare o riscrivere: ciò che c'era si toglie solo quando il messaggio nuovo è pronto. Se il modello non parte, la chat resta com'era.
  const from = input.from || 0; if (from && from < chat.keepFrom) throw new Error(tr("Questo messaggio è già stato riassunto: non si può ripartire da qui."));
  const past = store.rows(chatId, chat.keepFrom).filter(r => !from || r.id < from), images = (input.images || []).map(x => path.basename(x));
  if (images.length && !model.vision) throw new Error(tr`${model.name} non legge le immagini: scegli un modello con visione.`);
  const vision = images.length > 0 || past.some(r => metaOf(r).images?.length);
  if (vision && !model.vision) throw new Error(tr`Questa chat contiene immagini e ${model.name} non le legge.`);
  if (!chat.system) { chat.system = systemPrompt(chat); store.updateChat(chatId, { system: chat.system }); }
  const titolo = () => { const t = (input.text || tr("Allegato")).replace(/\s+/g, " ").trim(); store.updateChat(chatId, { title: t.length > 52 ? t.slice(0, 50).trimEnd() + "…" : t }); }, primo = store.rows(chatId)[0]?.id; if (!primo && !store.side(chatId, "lancio").length) titolo();

  const squadra = chat.team ? richiesti() : 0, asked = espandi(input.text, chat.workspace) ?? input.text; const ids = new Set(input.docs || []), docs = () => store.docs(chatId).filter(d => d.kind !== "img"), allegati = docs().filter(d => ids.has(d.id));
  await preparaMotore(model, chat, past, allegati, asked, !!vision, squadra, signal, () => emit(engine.agentiAlLavoro ? { t: "stato", x: tr("Aspetto che gli agenti finiscano: serve ricaricare il motore") } : { t: "stato", x: engine.state === "pronto" && engine.model?.id === model.id ? tr("Adatto la finestra a questa chat") : tr`Carico ${model.name}`, carica: true })); signal.throwIfAborted();
  // Gli avvisi restano nella chat, accanto al messaggio: a fine risposta la pagina si ridisegna, e chi legge dopo deve trovarli ancora.
  const avvisi: string[] = []; let userId = 0; const segna = () => { const r = avvisi.length && store.row(chatId, userId); if (r) store.setMeta(userId, { ...metaOf(r), avvisi }); }, avvisa = (x: string) => { avvisi.push(x); emit({ t: "avviso", x }); segna(); };
  if (engine.b?.lento) { avvisa(engine.b.lento); engine.b.lento = undefined; }
  if (await engine.switchTo(chatId)) emit({ t: "stato", x: tr("Chat ripresa dalla memoria") });

  // Testo incollato molto lungo: diventa un documento, così entrano solo i brani utili.
  let text = asked; const fresh: Doc[] = [], limit = utile(engine.ctx);
  if (text.length > LUNGO && await engine.count(text) > engine.ampia * PASTE_AS_DOC) {
    const lines = text.trim().split("\n"), tail = lines.at(-1)!.length < 400 && lines.length > 1 ? lines.pop()! : "", head = !tail && lines[0].length < 400 && lines.length > 1 ? lines.shift()! : "", body = lines.join("\n");
    fresh.push(store.addDoc({ chat: chatId, name: pm("testo incollato"), kind: "txt", text: body, path: "", tokens: await engine.count(body), pages: 0 })); text = tail || head || pm("Riassumi questo testo.");
  }
  const all = await conta(docs()); for (const d of all) if (ids.has(d.id)) fresh.push(d);
  // Lo spazio si fa prima di comporre il messaggio: così un documento lungo trova posto per intero, e uno tolto adesso può rientrare con questa domanda.
  // Con le bozze si comincia in una finestra stretta: quando la chat la riempie si passa a una più ampia, invece di riassumere.
  const allarga = async (arrivo = 0): Promise<boolean> => {
    if (loadSettings().ctx || !engine.b?.ampia || engine.agentiAlLavoro) return false; const n = perChat((await measure(engine, chat!, store.rows(chatId, chat!.keepFrom))).total + arrivo, engine.ampia); if (!engine.cresce(n)) return false;
    emit({ t: "stato", x: tr("Adatto la finestra a questa chat"), carica: true }); await engine.ensure(model, 0, !!vision, signal, squadra, n); await engine.switchTo(chatId); return true;
  };
  const libera = async (o: { at?: number; arrivo?: number; mark?: { name: string; row: number } }) => {
    if (await allarga(o.arrivo)) delete o.mark;
    const room = await makeRoom(engine, chat!, { signal, ...o, onStart: () => emit({ t: "stato", x: tr("Libero spazio nel contesto") }), onStep: (k, n) => emit({ t: "stato", x: n > 1 ? tr`Riassumo la conversazione, parte ${k} di ${n}` : tr("Riassumo la conversazione") }) }); if (room.did) { emit({ t: "spazio", ...room }); chat = store.chat(chatId)!; } return room; };
  let prima = past; if (past.length && !from) { const entra = fresh.map(d => d.tokens).filter(n => n <= limit * quotaDoc(chat!)).reduce((a, b) => a + b, 0); if ((await libera({ arrivo: entra ? entra + await engine.count(text) : 0 })).did) prima = store.rows(chatId, chat.keepFrom); }
  const spazio = await spazioDoc(engine, chat, prima, text), dentro = new Set<string>(); { let n = Math.max(spazio, Math.floor(limit * .35)); for (const d of [...fresh].sort((a, b) => a.tokens - b.tokens)) if (d.tokens <= n) { n -= d.tokens; dentro.add(d.id); } }

  // Domande che riguardano tutto il documento: se è più grande dello spazio si legge per intero, a tappe.
  const notes = new Map<string, string>();
  if (WANTS_ALL.test(text)) for (const d of fresh.length ? fresh : all.filter(d => !past.some(r => metaOf(r).docs?.some(x => x.id === d.id && x.mode !== "brani")))) {
    if (dentro.has(d.id) || !ids.has(d.id) && d.tokens <= Math.max(spazio, limit * .35)) continue; const plan = planWhole(engine, d); if (plan.seconds > WHOLE_MAX_SEC && !/tutto|per intero|complet|\b(whole|entire|all of)\b|in full/i.test(text)) continue;
    const saved = engine.rereadSec(prima.length ? 4000 : 0) > 1 && await engine.mark("lettura"); if (!saved) engine.detach();
    if (plan.todo) emit({ t: "stato", x: plan.seconds < 60 ? tr`Leggo tutto ${d.name}, circa ${Math.ceil(plan.seconds / 5) * 5} secondi` : tr`Leggo tutto ${d.name}, circa ${Math.ceil(plan.seconds / 60)} minuti` });
    try { notes.set(d.id, await readWhole(engine, d, Math.floor(limit * 0.4 / Math.max(1, fresh.length)), (k, n) => emit({ t: "stato", x: tr`Leggo ${d.name}: parte ${k} di ${n}` }), signal)); } finally { if (saved) { await engine.back("lettura"); engine.dropMark("lettura"); } else await engine.switchTo(chatId); }
  }
  if (chat.auto === PIANO && chat.workspace) text += PIANO_NOTA(); text += inCorso(chatId);
  const u = await composeUser(engine, text || pm("Descrivi il contenuto."), fresh, all, prima, { chat, notes, spazio });
  userId = store.insieme(() => {
    if (from) store.dropFrom(chatId, from); const n = store.add({ chat: chatId, role: "user", content: input.text, sent: u.sent, meta: JSON.stringify({ docs: u.docs.length ? u.docs : undefined, images: images.length ? images : undefined, recalled: u.recalled.length ? u.recalled : undefined }) });
    if (from) { store.moveSnaps(chatId, from, n); if (from === primo) titolo(); } return n;
  });
  emit({ t: "utente", id: userId, docs: u.docs, recalled: u.recalled.length }); segna(); for (const n of u.strani) avvisa(SOSPETTO(n)); for (const x of avvisoBrani(u.docs, fresh, engine.ctx, loadSettings().ctx > 0)) avvisa(x);

  const tools = toolsOf(chat), seen = new Map<string, { n: number; hash: string; row: number }>(); let lastErr = "", mark: { name: string; row: number } | undefined, marking: Promise<boolean> | undefined, checks = 0, goOn = 0, again = 0, spinto = false, fence = "", uguali = 0, vuote = 0, stopAsked = false, obbliga = false, invitato = false;
  const totals = { prompt: 0, cached: 0, evaluated: 0, output: 0, ppSpeed: 0, tgSpeed: 0, firstTokenMs: 0, totalMs: 0, steps: 0 };
  const add = (s: any, first: boolean) => { totals.prompt = s.prompt; totals.cached += s.cached; totals.evaluated += s.evaluated; totals.output += s.output; totals.ppSpeed = s.ppSpeed; totals.tgSpeed = s.tgSpeed; totals.totalMs += s.totalMs; totals.steps++; if (s.blind) (totals as any).blind = true; if (first) totals.firstTokenMs = s.firstTokenMs; };
  const auto = (sent: string, meta: any) => store.add({ chat: chatId, role: "user", content: "", sent, meta: JSON.stringify({ auto: true, ...meta }) });
  const s0 = fatti(), { exec, pagina, sospetto, snap } = officina({ chat: chatId, turno: userId, chi: "chat", nome: pm("la chat"), approve, signal, avvisa: avvisa, fatti: s0, dico: x => emit({ t: "stato", x }) });
  const fileList = () => fileCambiati(store.snaps(chatId, userId).filter(x => x.turn === userId)); // solo le proprie: intanto possono lavorare agenti avviati dopo
  /** La verifica può riscrivere i file appena modificati (prettier, eslint --fix). Va annotato, altrimenti la differenza sembra dell'utente e "Annulla" si rifiuta. */
  const tenendoConto = async <T>(fa: () => Promise<T>): Promise<T> => {
    const suoi = new Map(store.snaps(chatId, userId).filter(x => x.turn === userId && x.after !== SENZA_COPIA).map(x => [path.join(x.root, x.path), x])), leggiFile = (f: string) => { try { return fs.readFileSync(f); } catch { return null; } }, prima = new Map([...suoi.keys()].map(f => [f, leggiFile(f)]));
    try { return await fa(); } finally { for (const [f, x] of suoi) { const a = prima.get(f), b = leggiFile(f); if (a && b && !a.equals(b)) snap(x.root, x.path, a, b); } }
  };

  for (let step = 0; ; step++) {
    if (marking) { if (!await marking) mark = undefined; marking = undefined; }
    const room = await libera({ mark });
    if (room.did) { seen.clear(); if (room.did === "riassunto") mark = undefined; }
    let rows = store.rows(chatId, chat.keepFrom); const use = await measure(engine, chat, rows);
    emit({ t: "contesto", ...use });
    // Alla prima mossa: se descrive file del progetto che non ha aperto, se li sta immaginando. Una riga prima di aprirli invece va bene.
    const invita = () => { invitato = true; store.setSent(userId, store.row(chatId, userId)!.sent + GUARDA()); }, guarda = () => { if (sordi.has(model.arch || model.id)) invita(); else obbliga = true; };
    const immagina = !step && chat.workspace && tools.some(t => t.function.name === "read") ? (t: string) => !!maiAperto(t, chat!.workspace, vistoFinora(chat!, rows)) : undefined;
    if (immagina && await daGuardare(asked, chat.workspace, vistoFinora(chat, rows), signal)) { guarda(); if (invitato) rows = store.rows(chatId, chat.keepFrom); }
    let text = "", thought = "", r, shown = 0; const reopen = fence; let head = reopen ? "" : undefined; fence = ""; // continuazione dentro un blocco di codice: lo si riapre qui, se non lo fa il modello
    try {
      r = await engine.generate({ messages: toMessages(chat, rows, imageUrl), tools, effort: chat.effort, ...prudente(chat), maxTokens: maxOut(use), signal, obbliga, ferma: immagina && (t => t.length > 600 && immagina(t)),
        onText: x => { if (head !== undefined) { head += x; if (head.trimStart().length < 3) return; x = /^\s*```/.test(head) ? head : reopen + head; head = undefined; } text += x; emit({ t: "testo", x }); }, onReasoning: x => { thought += x; emit({ t: "pensa", x }); }, onProgress: (d, n) => emit({ t: "leggo", d, n }),
        onRiparto: () => { const x = tr("Un altro programma ha preso la memoria grafica: il modello riparte occupandone meno."); if (text || thought) emit({ t: "ritira", x }); text = thought = ""; head = reopen ? "" : undefined; emit({ t: "stato", x }); },
        // Una modifica lunga richiede decine di secondi: si mostra cosa sta scrivendo.
        onCall: (name, a) => { if (!["edit", "write", "run"].includes(name) || a.length < 160 || Date.now() - shown < 400) return; shown = Date.now(); const f = /"(?:path|file_path)"\s*:\s*"((?:[^"\\]|\\.){1,80})"/.exec(a)?.[1]; const nome = f?.replace(/\\(.)/g, "$1"), x = name === "run" ? tr("Scrivo il comando") : name === "edit" ? nome ? tr`Scrivo la modifica ${nome}` : tr("Scrivo la modifica") : nome ? tr`Scrivo il file ${nome}` : tr("Scrivo il file"); emit({ t: "stato", x: x + (a.length > 600 ? tr`, ${num(a.length)} caratteri` : "") }); } });
    } catch (e) {
      // Un'immagine rovinata resterebbe nella chat, e da lì ogni messaggio fallirebbe: si toglie l'ultima, che di solito è quella appena mandata.
      const guasta = !signal.aborted && /failed to (load|decode|process) image/i.test((e as Error).message) && rows.findLast(x => metaOf(x).images?.length);
      if (guasta) { store.setSent(guasta.id, guasta.sent + pm("\n[immagine tolta: il file era rovinato]")); store.setMeta(guasta.id, { ...metaOf(guasta), images: undefined }); throw new Error(tr("Non riesco a leggere l'immagine: il file è rovinato o in un formato insolito. L'ho tolta dalla chat, che può continuare.")); }
      if (!signal.aborted) { if (!text) throw e; lastErr = (e as Error).message; } }
    if (!r) {
      const files = fileList(), id = text || thought ? store.add({ chat: chatId, role: "assistant", content: text, sent: text || pm("(interrotto)"), reasoning: thought, meta: JSON.stringify({ stopped: true, files: files.length ? files : undefined }) }) : 0;
      if (lastErr) emit({ t: "errore", x: lastErr }); emit({ t: "fine", id, stopped: true, files }); return;
    }
    if (reopen && r.content && !/^\s*```/.test(r.content)) r.content = reopen + r.content;
    const s = r.stats; if (!vision) engine.learn(pesoDi(tools), use.total, s.prompt);
    const pics = rows.reduce((k, x) => k + (metaOf(x).images?.length || 0), 0); if (pics && s.prompt) engine.imageCost = Math.min(4000, Math.max(50, Math.round(engine.imageCost + (s.prompt - use.total) / pics)));
    add(s, !step);
    // Si è incantato mentre ragionava, senza scrivere nulla: una risposta vuota non serve a nessuno, si riprova una volta.
    if (r.finish === "ripetizione" && !r.content.trim() && !r.toolCalls.length && again++ < 1) { emit({ t: "pensa", x: tr("\n\n[Si ripeteva: riprovo]\n\n") }); emit({ t: "stato", x: tr("Il modello si ripeteva, riprovo") }); continue; }
    let raw = r.toolCalls.map(c => ({ id: c.id as string, name: c.function.name as string, raw: c.function.arguments as string })), dovuto = obbliga; obbliga = false;
    if (!raw.length && tools.length) raw = leakedCalls(r.content || r.reasoning).map(c => ({ id: "c" + crypto.randomBytes(5).toString("hex"), ...c }));
    if (dovuto && !raw.length) sordi.add(model.arch || model.id);
    if (!raw.length && !invitato && (dovuto || immagina && (r.finish === "fermata" || immagina(r.content)))) { guarda(); emit({ t: "ritira" }); emit({ t: "stato", x: tr("Rispondeva senza aprire i file: glieli faccio guardare") }); continue; }
    const calls = raw.map(c => ({ id: c.id, ...repairCall(c.name, c.raw) })), cut = r.finish === "length" || r.finish === "ripetizione", loop = r.finish === "ripetizione" || undefined, last = !calls.length || stopAsked;
    const files = last ? fileList() : [];
    const id = store.add({ chat: chatId, role: "assistant", content: r.content, sent: r.content, reasoning: r.reasoning, calls: calls.length && !last ? JSON.stringify(calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } }))) : "", meta: JSON.stringify(last ? { stats: totals, cut: cut || undefined, loop, files: files.length ? files : undefined } : { cut: cut || undefined }) });

    if (last) {
      // La finestra si è riempita a metà risposta: al prossimo giro si libera spazio e la risposta continua da sola.
      if (cut && !loop && r.content.trim() && !stopAsked && goOn < MAX_GO_ON && s.output > 400) {
        goOn++; const marks = r.content.match(/^\s*```\w*/gm) || [], open = marks.length % 2; if (open) fence = marks.at(-1)!.trim() + "\n"; store.setMeta(id, { cut: undefined, goes: true });
        emit({ t: "stato", x: tr("Continuo la risposta") }); // Fare spazio può togliere la risposta dalla vista: richiesta e ultime righe viaggiano con il messaggio.
        const ask = input.text.trim(), tail = r.content.slice(-2400), from = tail.indexOf("\n") + 1;
        auto(pm`[Continua] La risposta si è interrotta per mancanza di spazio. ${ask ? pm`La richiesta era: «${ask.length > 1500 ? ask.slice(0, 1500) + "…" : ask}»\n` : ""}Le ultime righe che hai scritto sono:\n<<<\n${tail.slice(from > 600 ? 0 : from)}\n>>>\nProsegui dal carattere successivo, senza ripetere quelle righe, senza ricominciare e senza commentare.${open ? pm(" Eri dentro un blocco di codice, che è già riaperto: scrivi subito il codice.") : ""}`, { goes: true }); continue;
      }
      // Verifica scelta dall'utente: se fallisce, l'errore torna al modello finché non è a posto.
      if (chat.verify && chat.workspace && s0.sporco && !stopAsked && !cut && checks < MAX_VERIFY) {
        emit({ t: "stato", x: tr`Verifico: ${chat.verify}` }); const v = await inFila(chat.workspace, signal, () => tenendoConto(() => shell(chat!.verify, chat!.workspace, signal))); signal.throwIfAborted(); checks++; s0.sporco = false;
        const good = v.code === 0; store.setMeta(id, { ...metaOf({ meta: JSON.stringify({ stats: totals, files }) } as Row), verify: { cmd: chat.verify, ok: good, out: clip(v.out, 3000) } }); emit({ t: "verifica", ok: good, cmd: chat.verify, x: clip(v.out, 3000) });
        if (!good) { auto(pm`[Verifica automatica] Il comando "${chat.verify}" è fallito (codice ${v.code}):\n${clip(v.out, Math.min(6000, toolChars()))}\n\nCorreggi la causa. Se l'errore non dipende dalle tue modifiche, spiegalo e fermati.`, { verify: true }); continue; }
      }
      // Ha scritto la modifica nella risposta, o dice di averla fatta, ma nessun file è cambiato: succede ai modelli piccoli o molto compressi. Glielo si dice, una volta sola. Se non basta, lo si dice all'utente.
      const vuoto = chat.workspace && chat.auto !== PIANO && !files.length && !cut && !stopAsked && !s0.negato && !s0.altro && tools.some(t => t.function.name === "edit") ? soloDetto(input.text, r.content) : "";
      if (vuoto && spinto) store.setMeta(id, { stats: totals, loop, nulla: true });
      if (vuoto && !spinto) {
        spinto = true; emit({ t: "testo", x: "\n\n" }); emit({ t: "stato", x: tr("Nessun file è cambiato: chiedo di applicare la modifica") });
        auto(vuoto === "saluto" ? pm`[Richiesta ancora da fare] Hai risposto con un saluto, ma la richiesta dell'utente era: «${input.text.slice(0, 1500)}». Falla adesso.` : vuoto === "codice" ? pm("[Nessun file è cambiato] Hai scritto il codice nella risposta, ma i file del progetto sono come prima. Se la richiesta era di cambiare un file, fallo adesso con edit o write e controlla il risultato. Se non riguardava i file, o non c'è nulla da modificare, dillo in una riga senza toccare nulla.") : pm("[Nessun file è cambiato] Hai scritto di aver fatto la modifica, ma non hai usato edit né write: i file del progetto sono come prima. Se la richiesta era di cambiare un file, fallo adesso con edit o write e controlla il risultato. Se non riguardava i file, o non c'è nulla da modificare, dillo in una riga senza toccare nulla."), {}); continue;
      }
      const rows = store.rows(chatId, chat.keepFrom); emit({ t: "contesto", ...(await measure(engine, chat, rows)) }); emit({ t: "fine", id, stats: totals, cut, loop, files, nulla: !!vuoto || undefined }); return;
    }
    // Primo passaggio con strumenti: salvo il punto a cui tornare se il lavoro riempie la finestra. Intanto gli strumenti lavorano.
    if (!mark && !vision && engine.rereadSec(s.prompt + s.output) > 1) { mark = { name: "turno", row: id }; marking = engine.mark("turno"); }

    const ammesso = (c: typeof calls[number]) => {
      if (signal.aborted) throw new Error(pm("interrotto dall'utente"));
      if (cut && c === calls.at(-1)) throw new Error(pm("la chiamata è stata troncata perché troppo lunga e non è stata eseguita: dividi il lavoro in parti più piccole"));
      if (c.bad) throw new Error(pm("parametri non validi: servono in formato JSON"));
      const b = seen.get(c.name + JSON.stringify(c.args)); if (b && b.n >= 3) { uguali++; throw new Error(pm("hai già fatto questa stessa chiamata 3 volte: cambia approccio o rispondi con ciò che sai")); } uguali = 0;
      chat = store.chat(chatId)!; permesso(c, tools, attivi(chat));
    };
    // Gli agenti chiesti nello stesso messaggio lavorano insieme: gli esiti si aspettano tutti, e nella chat entrano nell'ordine in cui sono stati chiesti.
    const esiti = new Map<string, { out: string; error: boolean }>(), squadra = async (primo: typeof calls[number]) => {
      const gruppo: typeof calls = []; for (const c of calls.slice(calls.indexOf(primo))) { if (c.name !== "delegate") break; gruppo.push(c); }
      if (marking) { if (!await marking) mark = undefined; marking = undefined; } const via: typeof calls = [], fatto = (id: string, out: string, error: boolean) => { esiti.set(id, { out, error }); emit({ t: "esito", id, x: out.slice(0, 4000), error }); };
      for (const c of gruppo) { emit({ t: "strumento", id: c.id, name: c.name, args: c.args }); try { ammesso(c); via.push(c); } catch (e) { fatto(c.id, pm`Errore: ${(e as Error).message || String(e)}`, true); } }
      const t0 = Date.now(), prima = totals.totalMs; if (via.length) await affida(chat!, via, { turno: userId, signal, emit, approve, avvisa, fatti: s0, conta: s => add(s, false), finito: fatto }); totals.totalMs = prima + Date.now() - t0; // hanno lavorato insieme: conta il tempo passato, non la somma
    };
    for (const c of calls) {
      if (c.name === "delegate" && !esiti.has(c.id)) await squadra(c); const pronto = esiti.get(c.id); if (!pronto) emit({ t: "strumento", id: c.id, name: c.name, args: c.args }); let out = "", error = false, notes = false; const key = c.name + JSON.stringify(c.args), before = seen.get(key), prima = s0.toccati;
      try {
        if (pronto) ({ out, error } = pronto); else ammesso(c);
        if (pronto) notes = !error; else if (c.name === "explore") {
          if (marking) { if (!await marking) mark = undefined; marking = undefined; } // il punto del turno va salvato prima che il motore si metta a leggere altro
          await allarga(12000); out = await explore(chat, String(c.args.question || ""), c.id, emit, signal, add, pagina); notes = true;
        } else out = await exec(c, chat, /per intero|interamente|tutto il (file|contenuto|testo)|complet|\b(whole|entire|full) (file|content|text)|in full/i.test(asked) ? undefined : asked);
      } catch (e) { error = true; out = pm`Errore: ${(e as Error).message || String(e)}`; }
      vuote = vuota(c.name, out) ? vuote + 1 : 0;
      // Stesso esito di prima, ancora visibile: basta dirlo.
      const h = sha(out), same = !error && before?.hash === h && out.length > 400, sent = same ? pm("[identico all'esito della stessa chiamata fatta prima, che hai già qui sopra]") : out + (vuote ? aVuoto(vuote, rows.some(r => { const m = metaOf(r); return !m.elided && m.docs?.length; })) : "") + sospetto(fonte(c.name, c.args, chat), out);
      const row = store.add({ chat: chatId, role: "tool", content: out, sent, callId: c.id, name: c.name, meta: JSON.stringify({ error: error || undefined, args: c.args, notes: notes || undefined }) }); seen.set(key, { n: (before?.n || 0) + 1, hash: h, row });
      // I file sono cambiati: rifare le prove o rileggere ha di nuovo senso, quindi il conto delle altre chiamate riparte.
      if (s0.toccati > prima) for (const [k, v] of seen) if (k !== key) v.n = 0;
      if (!pronto) emit({ t: "esito", id: c.id, x: out.slice(0, 4000), error });
    }
    if (marking) { if (!await marking) mark = undefined; marking = undefined; }
    if (signal.aborted) { emit({ t: "fine", id, stopped: true, files: fileList() }); return; }
    // Chi ripete tante volte di fila una chiamata già rifiutata non ne esce più da solo: Gemma 12B l'ha rifatta 54 volte, per quasi due minuti. Dopo quattro invece una volta si è ripreso.
    if (step >= MAX_STEPS - 1 || uguali >= MAX_UGUALI || vuote >= VUOTE_MAX) { stopAsked = true; auto(pm("[Limite di passaggi raggiunto] Fermati qui: scrivi cosa hai fatto e cosa resta da fare, senza usare strumenti."), {}); }
  }
}
// Un modello molto compresso a volte risponde "Ciao! Come posso aiutarti?" a una richiesta precisa: Qwen4 a 2 bit 3 volte su 74, se nella frase c'è la parola Ciao. Con il motore ufficiale la probabilità è la stessa.
const SALUTA = (t: string) => t.length < 300 && /^\W*(ciao|salve|buongiorno|buonasera|hello|hi|hey)\b/i.test(t) && /\b(posso (aiutar|fare|esser)|ti serve|aiutarti|pront[oa] (a|ad|per)\b|can i (help|do|assist)|help you)/i.test(t);
/** La richiesta chiede di cambiare i file, e la risposta contiene solo codice da copiare ("codice"), dice che è già fatto ("detto") o è solo un saluto ("saluto")? Si usa quando nessun file è cambiato. Le domande ("come si corregge...?", "che cosa hai cambiato") non contano. */
export const soloDetto = (chiesto: string, risposta: string): "" | "codice" | "detto" | "saluto" => !chiedeModifica(chiesto) ? "" : risposta.replace(/^\s*```[\s\S]*?^\s*```/gm, "").split(/(?<=[.!?:;])\s|\n/).some(f => DETTO.test(f) && !NEGA.test(f)) ? "detto" : /^\s*```/m.test(risposta) ? "codice" : SALUTA(risposta) ? "saluto" : "";
const DETTO = /\b(ho|abbiamo)\s+(\S+\s+){0,2}?(aggiornat|modificat|cambiat|corrett|sistemat|sostituit|aggiunt|inserit|rimoss|tolt|eliminat|cancellat|rinominat|spostat|creat|scritt|salvat|applicat|convertit|implementat|tradott)|(è|sono)\s+stat[oaie]\s+(\S+\s+)?(aggiornat|modificat|cambiat|corrett|sostituit|aggiunt|inserit|rimoss|eliminat|rinominat|spostat|creat|salvat|applicat)|\bI(['’]ve| have)?\s+(\S+\s+)?(updated|changed|modified|fixed|replaced|added|removed|deleted|renamed|moved|created|written|wrote|saved|applied|implemented)|\bha(s|ve) been\s+(\S+\s+)?(updated|changed|modified|fixed|replaced|added|removed|deleted|renamed|moved|created|written|saved|applied)|^\W*(fatto|done)\b/i;
const NEGA = /\b(non|nessun[oa]?|not|never|nothing|no)\b|n['’]t\b/i;
/** La richiesta comanda di cambiare dei file? Contano i verbi, non i nomi ("le ultime modifiche", "il sistema di aggiornamento"). Se comincia chiedendo di spiegare o cercare, il comando deve arrivare dopo ("trova il difetto e correggilo").
 *  Sbagliare qui costa: il richiamo può far modificare un file a chi voleva solo una risposta. */
const VERBO = String.raw`(?<!\b(?:il|lo|la|le|un|una|un'|del|della|dello|di|al|alla|nel|nella|sul|sulla|dal|dalla|quest[oa]|quell[oa]|ultima|ogni|the|last|latest|recent|this|that|an?|each|every|of)\s+)\b(?:(?:correggi|modifica|cambia|sistema|aggiungi|inserisci|implementa|rinomina|sostituisci|aggiorna|elimina|cancella|rimuovi|togli|sposta|converti|rifattorizza|applica|procedi)(?:l[oaie]|ne|mi|ci|gli[oaie]?|gliel[oaie]|mel[oaie]|cel[oaie])?|(?:corregg|sostitu|inser|aggiung|rimuov|togli|convert)[ei]re|(?:modific|cambi|sistem|implement|rinomin|aggiorn|elimin|cancell|spost|rifattorizz|applic)are|procedere|fix|edit|change|refactor|add|insert|update|rename|remove|delete|replace|move|convert|apply|proceed)(?![\wàèéìòù])`;
const COMANDA = new RegExp(VERBO, "i"), POI_COMANDA = new RegExp(String.raw`(?:\b(?:ed?|poi|quindi|and|then)\s+(?:poi\s+|then\s+)?|[,;:.\n]\s*(?:e\s+|poi\s+|and\s+|then\s+)*)` + VERBO, "i"), CREA = /\b(crea|scriv|gener|salv|metti|traduc|create|write|generate|save|put|translate)/i, FILE = /\bfiles?\b|\b[\w-]+\.[a-z]\w{0,4}\b|\bcartella\b|\bfolder\b|\bprogetto\b|\bproject\b/i;
const INFORMA = /^\W*(?:(?:per favore|ciao|ok|allora|adesso|ora|poi|please|now)\W+)*(?:spiega|riassum|sintetizza|fammi|dammi|dimmi|elenca|descriv|mostra|analizza|legg|cerca|trova|controlla|verifica|guarda|rived|revision|confronta|valuta|che\b|cosa|come|qual|quando|perch|dove|chi\b|explain|summar|describe|list|show|tell|what|how|why|which|where|find|read|review|check|compare|analy|look|give)/i;
const TESTO_QUI = /\b(?:quest[oaie]|seguent[ei]|this|these|following)\s+(?:\S+\s+)?(?:fras|test[oi]|paragraf|e-?mail|letter|messagg|post\b|titol|elenc|parol|domand|discors|sentence|text|paragraph|message|title|list|word)/i;
const chiedeModifica = (chiesto: string): boolean => !/\?\s*$/.test(chiesto) && !/\b(hai|avete|abbiamo|have you|did you|you have)\s+(\S+\s+)?\w+(at|it|ut|ss|tt|ed)[oaie]?\b/i.test(chiesto) && !/\b(non|senza)\s+(\S+\s+){0,2}(modific|tocc|cambi)|\b(don't|do not|without)\s+(\S+\s+){0,2}(chang|edit|modif|touch)/i.test(chiesto)
  && !(TESTO_QUI.test(chiesto) && !FILE.test(chiesto)) && (INFORMA.test(chiesto) ? POI_COMANDA.test(chiesto) : COMANDA.test(chiesto) || CREA.test(chiesto) && FILE.test(chiesto));
/**
 * Esplora e dimentica. Il modello indaga partendo dalla conversazione già in memoria, poi il motore torna al punto di partenza
 * e nella chat entrano solo gli appunti, con le righe citate ricopiate dai file veri.
 */
async function explore(chat: Chat, question: string, callId: string, emit: Emit, signal: AbortSignal, add: (s: any, first: boolean) => void, pagina: (c: Call, chat: Chat) => Promise<void>): Promise<string> {
  if (!question.trim()) throw new Error(pm('manca il parametro "question"'));
  const base = toMessages(chat, store.rows(chat.id, chat.keepFrom), imageUrl), tools = toolsOf(chat), start = await engine.count(JSON.stringify(base)),
    // Quanto leggere al massimo: circa 60 secondi alla velocità misurata, e comunque entro la finestra.
    limit = Math.min(engine.ctx - 1500, start + Math.max(12000, Math.min(48000, (engine.speed.read || 600) * 60))), saved = await engine.mark("esplora"), visited = new Set<string>(); let looking = question; // la domanda più le parole cercate: spesso il codice è in un'altra lingua
  const msgs: Msg[] = [...base, { role: "tool", tool_call_id: callId, name: "explore", content: pm`Esplorazione avviata. Domanda: ${question}\nUsa gli strumenti di lettura (${[...READ_ONLY].filter(n => tools.some(t => t.function.name === n)).join(", ")}) per trovare la risposta. Ciò che leggi verrà dimenticato: alla fine resteranno solo gli appunti che scrivi. Quando sai rispondere, scrivi gli appunti: la risposta e i fatti utili, ognuno con ${chat.workspace ? pm("il riferimento file:riga, per esempio src/a.ts:42") : pm("l'indirizzo della pagina")}. Massimo 250 parole.` }];
  const keep = (m: Partial<Row>) => store.add({ chat: chat.id, side: callId, role: "tool", ...m } as any); let report = "", used = 0, asked = false; const seen = new Map<string, number>();
  try {
    for (let step = 0; ; step++) {
      if (!asked && (step >= MAX_EXPLORE || used > limit * 0.88)) { asked = true; msgs.push({ role: "user", content: pm("Basta così. Scrivi ora gli appunti, senza usare altri strumenti.") }); }
      const room = engine.ctx - (used || await engine.count(JSON.stringify(msgs))) - 200; if (room < 300) break;
      const r = await engine.generate({ messages: msgs, tools, effort: chat.effort, ...prudente(chat), ...(asked ? { pensa: 400 } : {}), maxTokens: Math.min(asked ? 1600 : 2500, room), signal, onProgress: (d, n) => emit({ t: "leggo", d, n }) }); add(r.stats, false); used = r.stats.prompt + r.stats.output;
      const calls = asked ? [] : r.toolCalls.map(c => ({ id: c.id, ...repairCall(c.function.name, c.function.arguments) }));
      if (!calls.length) { report = r.content.trim() || r.reasoning.trim().slice(-1500); if (report || asked) break; asked = true; msgs.push({ role: "assistant", content: pm("(nessun appunto)") }, { role: "user", content: pm("Scrivi gli appunti.") }); continue; }
      msgs.push({ role: "assistant", content: r.content, ...(r.reasoning ? { reasoning_content: r.reasoning } : {}), tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
      for (const c of calls) {
        emit({ t: "esplora", id: callId, name: c.name, args: c.args }); let out = "", error = false; const key = c.name + JSON.stringify(c.args), n = (seen.get(key) || 0) + 1; seen.set(key, n);
        try {
          signal.throwIfAborted(); if (c.name === "search") looking += " " + String(c.args.regex || "").replace(/\\[a-z]/g, " "); if (!READ_ONLY.has(c.name)) throw new Error(pm("durante un'esplorazione si può solo leggere")); permesso(c, tools, []); if (c.bad) throw new Error(pm("parametri non validi")); if (n > 1) throw new Error(pm("già letto qui sopra")); if (c.name === "web_read") await pagina(c, store.chat(chat.id)!);
          const left = Math.max(1500, Math.floor((limit - used) * 2.6 / calls.length)); out = await runTool(c.name, c.args, { workspace: chat.workspace, signal, numbered: true, maxChars: Math.min(toolChars(), left), focus: looking, recall: (id, q) => recall(chat, id, q, 6000), dico: x => emit({ t: "stato", x }) }); if (c.args.url || c.name === "read") visited.add(c.args.url || c.args.path);
        } catch (e) { signal.throwIfAborted(); error = true; out = pm`Errore: ${(e as Error).message}`; }
        keep({ content: out, callId: c.id, name: c.name, meta: JSON.stringify({ args: c.args, error: error || undefined }) }); used += Math.ceil(out.length / 3); msgs.push({ role: "tool", tool_call_id: c.id, name: c.name, content: out });
      }
    }
  } finally { if (saved) { await engine.back("esplora"); engine.dropMark("esplora"); } }
  if (!report) throw new Error(pm("l'esplorazione non ha prodotto appunti: restringi la domanda o leggi direttamente i file"));
  return cite(chat.workspace, report).text + pm`\n\n[Esplorazione conclusa${visited.size ? pm`, già letti: ${[...visited].slice(0, 20).join(", ")}` : ""}. Rispondi usando questi appunti. Rileggi un file solo per modificarlo o se manca un fatto preciso.]`;
}

// ---- tempi morti ----
/** Dopo la risposta: se la finestra si sta riempiendo la compatta adesso, poi rilegge la nuova versione. L'utente non aspetta mai. */
export const settle = (chatId: string, signal: AbortSignal): Promise<void> => conLingua(store.chat(chatId)?.lingua, () => riordina(chatId, signal));
async function riordina(chatId: string, signal: AbortSignal): Promise<void> {
  const chat = store.chat(chatId); if (!chat || engine.state !== "pronto" || !engine.b?.caps.slots) return;
  const rows = store.rows(chatId, chat.keepFrom); if (!rows.length || rows.some(r => metaOf(r).images?.length)) return;
  const u = await measure(engine, chat, rows); let did = "";
  if (!engine.b?.ampia && await affollata(engine, rows, u, .6)) { // se la finestra si può allargare non c'è niente da riassumere
    const saved = await engine.mark("quiete");
    try { did = (await makeRoom(engine, chat, { signal, at: 0.6 })).did; } catch (e) { if (saved && signal.aborted) await engine.back("quiete"); throw e; } finally { engine.dropMark("quiete"); }
  }
  signal.throwIfAborted(); const now = store.chat(chatId)!, restano = store.rows(chatId, now.keepFrom);
  // Un documento intero appena uscito dalla finestra rientrerà con la prossima domanda che lo riguarda: si rilegge adesso, mentre nessuno aspetta.
  const usciti = did ? store.docs(chatId).filter(d => [rows, restano].map(l => l.some(r => { const m = metaOf(r); return !m.elided && m.docs?.some(x => x.id === d.id && x.mode === "intero"); })).join() === "true,false") : [];
  const testa = usciti.length ? (await composeUser(engine, "", [], usciti, restano, { spazio: await spazioDoc(engine, now, restano, ""), attesa: true })).whole : "";
  await engine.warm(toMessages(now, restano), toolsOf(now), now.effort, signal, testa ? testa + "\n\n" : "");
}
/** Quanti posti serviranno agli agenti di questa chat: così il motore si carica una volta sola. */
const perAgenti = (c: { team?: number | boolean } | undefined) => c?.team ? richiesti() : 0;
export interface Draft { model?: string; effort?: Effort; workspace?: string; web?: boolean; agent?: string; mcp?: string; team?: boolean }
/** Appena si capisce cosa serve (una chat aperta, le prime lettere, un allegato) carica il modello e legge la parte già nota. */
export const prepare = (chatId: string | undefined, draft: Draft, docs: string[], signal: AbortSignal): Promise<void> => conLingua(chatId ? store.chat(chatId)?.lingua : undefined, () => prepara(chatId, draft, docs, signal));
async function prepara(chatId: string | undefined, draft: Draft, docs: string[], signal: AbortSignal): Promise<void> {
  const chat = chatId ? store.chat(chatId) : undefined, model = await modelFor(chat?.model || draft.model || loadSettings().model), rows = chat ? store.rows(chat.id, chat.keepFrom) : [];
  if (rows.some(r => metaOf(r).images?.length)) return;
  // Il caricamento non si interrompe: se nel frattempo arriva il messaggio, lo aspetta invece di ripartire da zero.
  const allegati = chat ? store.docs(chat.id).filter(d => docs.includes(d.id) && d.kind !== "img") : [], squadra = perAgenti(chat || draft);
  if (engine.agentiAlLavoro && !engine.pronto(model, loadSettings().ctx, false, squadra)) return; // non si aspettano gli agenti solo per portarsi avanti
  if (chat) await preparaMotore(model, chat.system ? chat : { ...chat, system: systemPrompt(chat) }, rows, allegati, "", false, squadra); else await engine.ensure(model, loadSettings().ctx, false, undefined, squadra, 0); signal.throwIfAborted(); if (!engine.b?.warm) return;
  await engine.switchTo(chat?.id || "bozza"); const conf: Kit = chat || { workspace: draft.workspace || "", web: draft.web ? 1 : 0, agent: draft.agent || "", mcp: draft.mcp || "[]", team: draft.team ? 1 : 0 }, system = chat?.system || systemPrompt(conf);
  const fresh = await conta(allegati), head = chat && fresh.length ? (await composeUser(engine, "", fresh, [], rows, { spazio: await spazioDoc(engine, { ...chat, system }, rows, "") })).whole : "";
  await engine.warm(toMessages({ ...(chat || {} as Chat), system, summary: chat?.summary || "" }, rows), toolsOf(conf), chat?.effort || draft.effort || loadSettings().effort, signal, head ? head + "\n\n" : "");
}

/** Riporta i file com'erano prima del turno indicato. solo: le modifiche di quel turno e basta, per un agente che lavorava mentre la chat andava avanti. Non tocca quelli cambiati da altri nel frattempo. */
export function undo(chatId: string, turnId: number, solo = false): { done: string[]; skipped: string[] } {
  const snaps = store.snaps(chatId, turnId).filter(s => !solo || s.turn === turnId), first = new Map<string, typeof snaps[0]>(), last = new Map<string, string>(), altrui = new Set<string>(), done: string[] = [], skipped: string[] = [], vuoto = sha("");
  // Tra una modifica e la successiva il file dev'essere rimasto uguale: se è diverso ci ha scritto l'utente, e annullare cancellerebbe il suo lavoro.
  for (const s of snaps) { const k = path.join(s.root, s.path); if (!first.has(k)) first.set(k, s); else if (last.get(k) !== (s.before ? sha(s.before) : vuoto)) altrui.add(k); if (s.after === SENZA_COPIA) altrui.add(k); last.set(k, s.after); }
  for (const [f, s] of first) {
    let now: Buffer | null = null; try { now = fs.readFileSync(f); } catch {}
    if (altrui.has(f) || (now && sha(now) !== last.get(f))) { skipped.push(s.path); continue; }
    // Un file in sola lettura o aperto da un altro programma non deve fermare gli altri.
    try { if (s.before === null) fs.rmSync(f, { force: true }); else { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s.before); } done.push(s.path); } catch { skipped.push(s.path); }
  }
  if (done.length) store.add({ chat: chatId, role: "user", content: "", sent: conLingua(store.chat(chatId)?.lingua, () => pm`[L'utente ha annullato le tue modifiche a: ${done.join(", ")}. Questi file sono tornati come prima.]`), meta: JSON.stringify({ auto: true }) });
  // Si tolgono le copie dei file tornati a posto e di quelli che non si potranno mai annullare: se restassero, il file sembrerebbe cambiato dall'utente e non si annullerebbe più nemmeno il turno prima. Le altre servono per riprovare.
  const via = new Set(done), perse = new Set(snaps.filter(s => s.after === SENZA_COPIA).map(s => s.path)); store.insieme(() => { for (const s of snaps) if (via.has(s.path) || perse.has(s.path)) store.dropSnap(s.id); }); return { done, skipped };
}
