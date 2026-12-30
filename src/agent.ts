// Un turno di conversazione: compone il contesto, genera, esegue gli strumenti, verifica, salva.
// Più il lavoro nei tempi morti: compattazione e prelettura mentre l'utente legge o scrive.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DIRS, loadSettings, type Effort } from "./config.ts";
import { sistema } from "./sistema/index.ts";
import { avvia } from "./processo.ts";
import { Engine, type Msg } from "./engine.ts";
import { listModels, type Model } from "./models.ts";
import { perPrimo } from "./consigli.ts";
import { lmsModels, serverModels } from "./backends/remote.ts";
import { store, type Chat, type Doc, type Row, type Snap } from "./store.ts";
import { ATTENTO, composeUser, makeRoom, measure, metaOf, systemPrompt, toMessages, type Usage } from "./context.ts";
import { cite, planWhole, readWhole, recall, WANTS_ALL } from "./memory.ts";
import { changed } from "./edit.ts";
import { Watch } from "./watch.ts";
import { leggi, ordina } from "./testo.ts";
import { clip, dropBom, inside, leakedCalls, NEEDS_OK, pesoDi, READ_ONLY, repairCall, runTool, toolsOf, type Kit } from "./tools.ts";
import { agenti, espandi } from "./agenti.ts";
import { conLingua, locale, pm, tr } from "./lingua.ts";
import { attivi, cerca, collegaMcp, mcpCall, usaMcp } from "./mcp.ts";

export const engine = new Engine();
export type Emit = (e: Record<string, any>) => void;
/** ext: strumento di un server esterno. rule: ciò che si può autorizzare una volta per tutta la chat. */
/** Da dove arriva un testo, detto all'utente. */
const fonte = (nome: string, a: any, chat: Chat): string => { try { const m = mcpCall(nome, a, attivi(chat)); if (m) return tr`una risposta di ${m.server}`; } catch {} return nome === "run" ? tr("ciò che ha scritto un comando") : nome === "search" ? tr("un file trovato cercando") : nome === "web_search" ? tr("un risultato della ricerca sul web") : String(a?.path || a?.url || nome); };
const SOSPETTO = (dove: string) => tr`In ${dove} ci sono frasi che sembrano ordini per il modello. Gli ho detto di non eseguirle: controlla quello che fa.`;
export interface Call { id: string; name: string; args: any; ext?: { server: string; tool: string; args: any }; rule?: string; /** Il sito di una pagina con un indirizzo composto dal modello. */ web?: string }
export type Approve = (call: Call) => Promise<boolean>;
/** Esegue uno strumento con conferma, copie dei file e limiti già decisi dal turno. */
type Exec = (c: Call, chat: Chat, ask?: string) => Promise<string>;
export const PIANO = 3; // valore di chat.auto: il modello può solo leggere e proporre
const PIANO_NOTA = () => pm("\n\n[Modalità piano: leggi ciò che serve, poi scrivi un piano a passi numerati, con i file da toccare e come controllare il risultato. Non modificare nulla: deciderà l'utente se procedere.]");
const MAX_STEPS = 60, MAX_UGUALI = 8, MAX_HELPER = 40, MAX_EXPLORE = 12, MAX_VERIFY = 3, MAX_GO_ON = 3, PASTE_AS_DOC = 0.3, WHOLE_MAX_SEC = 240;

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
/** La risposta può usare tutto lo spazio libero. Il tetto serve solo contro i modelli che non si fermano più. */
const maxOut = (u: Usage) => Math.max(256, Math.min(32768, u.ctx - u.total - 64));
/** Quanto può essere lungo l'esito di uno strumento: dipende dalla finestra e dalla velocità di lettura misurata (circa 6 secondi). */
const toolChars = () => Math.floor(Math.min(16000, engine.ctx * 0.3, Math.max(4000, (engine.speed.read || 600) * 6 * 3.2)));

/** Dentro .git ci sono script che Git avvia da solo: scriverci equivale a eseguire un comando, quindi si chiede anche con "File senza chiedere". */
const NEL_GIT = /(^|[\\/])(\.git|git~\d)[. ]*([\\/]|$)/i;
/** Conta dove si finisce a scrivere davvero: un progetto scaricato può avere un collegamento con un altro nome che porta dentro .git. */
export const nelGit = (cartella: string, p: string): boolean => { if (NEL_GIT.test(path.normalize(p))) return true; try { return NEL_GIT.test(path.relative(fs.realpathSync(cartella), inside(cartella, p))); } catch { return false; } };

const spoglia = (u: string) => u.replace(/&amp;/g, "&").replace(/^https?:\/\/(www\.)?/i, "").replace(/#.*$/, "").replace(/\/+$/, "");
/** Lo stesso indirizzo, o il suo inizio. "sito.it" non è dentro "ilsito.it", né dentro "sito.it.altro.com". */
const contiene = (testo: string, u: string): boolean => {
  for (let i = testo.indexOf(u); i >= 0; i = testo.indexOf(u, i + 1)) {
    const prima = testo.slice(Math.max(0, i - 5), i), dopo = testo.slice(i + u.length, i + u.length + 2);
    if (/[\w-]$/.test(prima) || /\.$/.test(prima) && !/(^|[^\w.-])www\.$/i.test(prima) || !u.includes("/") && /^([\w-]|\.\w)/.test(dopo)) continue; return true;
  } return false;
};
/**
 * Questo indirizzo il modello lo ha ricevuto, o lo ha composto? Un testo malevolo può convincerlo a mettere pezzi dei file dentro un indirizzo e ad aprirlo: è l'unico modo in cui i dati
 * possono uscire senza che nessuno confermi. Un indirizzo scritto dall'utente, trovato da una ricerca o già presente in ciò che ha letto non può contenerli.
 * Non contano i file che ha scritto lui e ciò che gli rimandano i comandi: potrebbe averci messo l'indirizzo apposta.
 */
export function indirizzoNoto(chat: string, url: string): boolean {
  const forme = [spoglia(url)]; try { const d = decodeURI(url); forme.push(spoglia(d), spoglia(encodeURI(d))); } catch {} const suoi = new Set(store.snaps(chat, 0).map(s => s.path.toLowerCase())), args = (r: { meta: string }) => metaOf(r as Row) as any;
  // Li ha scritti l'utente anche quelli nei suoi comandi (si vede "/regole", ma il modello riceve il testo), nel suo agente e nelle istruzioni generali. Non quelli che arrivano con il progetto.
  const suo = store.chat(chat), tuoi = [loadSettings().instructions || "", agenti().find(a => a.id === suo?.agent)?.testo || ""];
  const testi = [...tuoi, ...store.ricevuti(chat).filter(r => r.role === "user" && r.content.startsWith("/")).map(r => espandi(r.content) || ""), ...store.ricevuti(chat).filter(r => r.role === "user" || ((r.name === "web_search" || r.name === "web_read" || (r.name === "read" && !suoi.has(path.normalize(String(args(r).args?.path ?? "")).replaceAll("\\", "/").toLowerCase()))) && !args(r).error)).map(r => r.content), ...store.docs(chat).map(d => d.text)];
  return testi.some(t => { const x = t.replace(/&amp;/g, "&"); return forme.some(f => f && contiene(x, f)); });
}
/** In questa chat il modello può vedere cose private dell'utente? */
const privata = (c: Chat) => !!c.workspace || attivi(c).length > 0 || store.docs(c.id).length > 0;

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
  const titolo = () => { const t = (input.text || tr("Allegato")).replace(/\s+/g, " ").trim(); store.updateChat(chatId, { title: t.length > 52 ? t.slice(0, 50).trimEnd() + "…" : t }); }, primo = store.rows(chatId)[0]?.id; if (!primo) titolo();

  if (engine.state !== "pronto" || engine.model?.id !== model.id) emit({ t: "stato", x: tr`Carico ${model.name}`, carica: true });
  await engine.ensure(model, loadSettings().ctx, vision, signal); signal.throwIfAborted();
  // Gli avvisi restano nella chat, accanto al messaggio: a fine risposta la pagina si ridisegna, e chi legge dopo deve trovarli ancora.
  const avvisi: string[] = []; let userId = 0; const segna = () => { const r = avvisi.length && store.row(chatId, userId); if (r) store.setMeta(userId, { ...metaOf(r), avvisi }); }, avvisa = (x: string) => { avvisi.push(x); emit({ t: "avviso", x }); segna(); };
  if (engine.b?.lento) { avvisa(engine.b.lento); engine.b.lento = undefined; }
  if (await engine.switchTo(chatId)) emit({ t: "stato", x: tr("Chat ripresa dalla memoria") });

  // Testo incollato molto lungo: diventa un documento, così entrano solo i brani utili.
  const asked = espandi(input.text, chat.workspace) ?? input.text; let text = asked; const fresh: Doc[] = []; const ids = new Set(input.docs || []), limit = engine.ctx - Math.min(4096, Math.floor(engine.ctx / 4));
  if (text.length > 4000 && await engine.count(text) > engine.ctx * PASTE_AS_DOC) {
    const lines = text.trim().split("\n"), tail = lines.at(-1)!.length < 400 && lines.length > 1 ? lines.pop()! : "", head = !tail && lines[0].length < 400 && lines.length > 1 ? lines.shift()! : "", body = lines.join("\n");
    fresh.push(store.addDoc({ chat: chatId, name: pm("testo incollato"), kind: "txt", text: body, path: "", tokens: await engine.count(body), pages: 0 })); text = tail || head || pm("Riassumi questo testo.");
  }
  const all = store.docs(chatId).filter(d => d.kind !== "img");
  for (const d of all) { if (!d.tokens) { d.tokens = await engine.count(d.text); store.setDocTokens(d.id, d.tokens); } if (ids.has(d.id)) fresh.push(d); }

  // Domande che riguardano tutto il documento: se è più grande dello spazio si legge per intero, a tappe.
  const notes = new Map<string, string>();
  if (WANTS_ALL.test(text)) for (const d of fresh.length ? fresh : all.filter(d => !past.some(r => metaOf(r).docs?.some(x => x.id === d.id && x.mode !== "brani")))) {
    if (d.tokens <= limit * 0.35) continue; const plan = planWhole(engine, d); if (plan.seconds > WHOLE_MAX_SEC && !/tutto|per intero|complet|\b(whole|entire|all of)\b|in full/i.test(text)) continue;
    const saved = engine.rereadSec(past.length ? 4000 : 0) > 1 && await engine.mark("lettura"); if (!saved) engine.detach();
    if (plan.todo) emit({ t: "stato", x: plan.seconds < 60 ? tr`Leggo tutto ${d.name}, circa ${Math.ceil(plan.seconds / 5) * 5} secondi` : tr`Leggo tutto ${d.name}, circa ${Math.ceil(plan.seconds / 60)} minuti` });
    try { notes.set(d.id, await readWhole(engine, d, Math.floor(limit * 0.4 / Math.max(1, fresh.length)), (k, n) => emit({ t: "stato", x: tr`Leggo ${d.name}: parte ${k} di ${n}` }), signal)); } finally { if (saved) { await engine.back("lettura"); engine.dropMark("lettura"); } else await engine.switchTo(chatId); }
  }
  if (chat.auto === PIANO && chat.workspace) text += PIANO_NOTA();
  const u = await composeUser(engine, text || pm("Descrivi il contenuto."), fresh, all, past, { chat, notes });
  userId = store.insieme(() => {
    if (from) store.dropFrom(chatId, from); const n = store.add({ chat: chatId, role: "user", content: input.text, sent: u.sent, meta: JSON.stringify({ docs: u.docs.length ? u.docs : undefined, images: images.length ? images : undefined, recalled: u.recalled.length ? u.recalled : undefined }) });
    if (from) { store.moveSnaps(chatId, from, n); if (from === primo) titolo(); } return n;
  });
  emit({ t: "utente", id: userId, docs: u.docs, recalled: u.recalled.length }); segna(); for (const n of u.strani) avvisa(SOSPETTO(n));

  const tools = toolsOf(chat), seen = new Map<string, { n: number; hash: string; row: number }>(); let lastErr = "", mark: { name: string; row: number } | undefined, marking: Promise<boolean> | undefined, checks = 0, goOn = 0, again = 0, spinto = false, fence = "", dirtyFiles = false, toccati = 0, uguali = 0, stopAsked = false, negato = false, altro = false, watch: Watch | undefined;
  const totals = { prompt: 0, cached: 0, evaluated: 0, output: 0, ppSpeed: 0, tgSpeed: 0, firstTokenMs: 0, totalMs: 0, steps: 0 };
  const add = (s: any, first: boolean) => { totals.prompt = s.prompt; totals.cached += s.cached; totals.evaluated += s.evaluated; totals.output += s.output; totals.ppSpeed = s.ppSpeed; totals.tgSpeed = s.tgSpeed; totals.totalMs += s.totalMs; totals.steps++; if (s.blind) (totals as any).blind = true; if (first) totals.firstTokenMs = s.firstTokenMs; };
  const auto = (sent: string, meta: any) => store.add({ chat: chatId, role: "user", content: "", sent, meta: JSON.stringify({ auto: true, ...meta }) });
  const snap = (root: string, rel: string, before: Buffer | null, after: Buffer, grande = (before?.length || 0) > 1e7) => { dirtyFiles = true; toccati++; const n = store.addSnap({ chat: chatId, turn: userId, root, path: rel, before: grande ? null : before, after: grande ? SENZA_COPIA : sha(after) }); return () => store.dropSnap(n); };
  const fileList = () => fileCambiati(store.snaps(chatId, userId));
  /** La verifica può riscrivere i file appena modificati (prettier, eslint --fix). Va annotato, altrimenti la differenza sembra dell'utente e "Annulla" si rifiuta. */
  const tenendoConto = async <T>(fa: () => Promise<T>): Promise<T> => {
    const suoi = new Map(store.snaps(chatId, userId).filter(x => x.after !== SENZA_COPIA).map(x => [path.join(x.root, x.path), x])), leggiFile = (f: string) => { try { return fs.readFileSync(f); } catch { return null; } }, prima = new Map([...suoi.keys()].map(f => [f, leggiFile(f)]));
    try { return await fa(); } finally { for (const [f, x] of suoi) { const a = prima.get(f), b = leggiFile(f); if (a && b && !a.equals(b)) snap(x.root, x.path, a, b); } }
  };

  const pagina = async (c: Call, chat: Chat) => {
    const url = String(c.args.url ?? "").trim(); let sito = ""; try { sito = new URL(/^https?:/i.test(url) ? url : "https://" + url).hostname; } catch { return; } const rule = "web:" + sito;
    if (chat.auto === 2 || !privata(chat) || allowed(chat).includes(rule) || indirizzoNoto(chat.id, url)) return;
    if (!await approve({ ...c, rule, web: sito })) throw new Error(pm("l'utente non ha autorizzato ad aprire questo indirizzo: vai avanti senza, oppure cerca con web_search"));
  };
  const detti = new Set<string>(), sospetto = (dove: string, t: string) => { if (!ordina(t)) return ""; if (!detti.has(dove)) { detti.add(dove); avvisa(SOSPETTO(dove)); } return "\n\n" + ATTENTO(); };
  const exec: Exec = async (c, chat, ask) => {
    const ext = mcpCall(c.name, c.args, attivi(chat)); if (c.name === "mcp_find") return cerca(String(c.args.names ?? c.args.query ?? c.args.name ?? ""), attivi(chat));
    const rule = ext ? `mcp:${ext.server}/${ext.tool}` : c.name === "run" ? String(c.args.command) : undefined, mine = c.name === "edit" || c.name === "write", git = mine && nelGit(chat.workspace, String(c.args.path ?? ""));
    if (chat.auto === PIANO && NEEDS_OK.has(c.name)) throw new Error(pm("sei in modalità piano: non si modifica nulla e non si eseguono comandi. Scrivi il piano e fermati"));
    if ((NEEDS_OK.has(c.name) || ext) && !(chat.auto === 2 || (chat.auto === 1 && mine && !git) || (rule && allowed(chat).includes(rule))) && !await approve({ ...c, ext, rule })) { negato = true; throw new Error(pm("l'utente non ha autorizzato l'operazione: chiedi come procedere")); }
    if (c.name === "web_read") await pagina(c, chat);
    if (ext) { const r = await usaMcp(ext.server, ext.tool, ext.args, signal), t = clip(r.text, toolChars()); if (r.error) throw new Error(t); altro = true; return t; }
    if (c.name === "run" && chat.workspace) {
      // Uno script può cambiare molti file: si confronta il progetto prima e dopo, così annulla e verifica valgono anche qui.
      watch ??= new Watch(chat.workspace); watch.before(); const root = fs.realpathSync(chat.workspace);
      try { const t = await runTool(c.name, c.args, { workspace: chat.workspace, signal, maxChars: toolChars() }); altro = true; return t; } finally { for (const x of watch.after()) snap(root, x.rel, x.before, x.grande ? x.after : dropBom(path.join(root, x.rel), x.before, x.after), x.grande); }
    }
    return runTool(c.name, c.args, { workspace: chat.workspace, signal, maxChars: toolChars(), snap, ask, recall: (id, q) => recall(chat, id, q, toolChars()) });
  };

  for (let step = 0; ; step++) {
    if (marking) { if (!await marking) mark = undefined; marking = undefined; }
    const room = await makeRoom(engine, chat, { signal, mark, onStart: () => emit({ t: "stato", x: tr("Libero spazio nel contesto") }), onStep: (k, n) => emit({ t: "stato", x: n > 1 ? tr`Riassumo la conversazione, parte ${k} di ${n}` : tr("Riassumo la conversazione") }) });
    if (room.did) { emit({ t: "spazio", ...room }); chat = store.chat(chatId)!; seen.clear(); if (room.did === "riassunto") mark = undefined; }
    const rows = store.rows(chatId, chat.keepFrom), use = await measure(engine, chat, rows);
    emit({ t: "contesto", ...use });
    let text = "", thought = "", r, shown = 0; const reopen = fence; let head = reopen ? "" : undefined; fence = ""; // continuazione dentro un blocco di codice: lo si riapre qui, se non lo fa il modello
    try {
      r = await engine.generate({ messages: toMessages(chat, rows, imageUrl), tools, effort: chat.effort, maxTokens: maxOut(use), signal,
        onText: x => { if (head !== undefined) { head += x; if (head.trimStart().length < 3) return; x = /^\s*```/.test(head) ? head : reopen + head; head = undefined; } text += x; emit({ t: "testo", x }); }, onReasoning: x => { thought += x; emit({ t: "pensa", x }); }, onProgress: (d, n) => emit({ t: "leggo", d, n }),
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
    let raw = r.toolCalls.map(c => ({ id: c.id as string, name: c.function.name as string, raw: c.function.arguments as string }));
    if (!raw.length && tools.length) raw = leakedCalls(r.content || r.reasoning).map(c => ({ id: "c" + crypto.randomBytes(5).toString("hex"), ...c }));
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
      if (chat.verify && chat.workspace && dirtyFiles && !stopAsked && !cut && checks < MAX_VERIFY) {
        emit({ t: "stato", x: tr`Verifico: ${chat.verify}` }); const v = await tenendoConto(() => shell(chat!.verify, chat!.workspace, signal)); signal.throwIfAborted(); checks++; dirtyFiles = false;
        const good = v.code === 0; store.setMeta(id, { ...metaOf({ meta: JSON.stringify({ stats: totals, files }) } as Row), verify: { cmd: chat.verify, ok: good, out: clip(v.out, 3000) } }); emit({ t: "verifica", ok: good, cmd: chat.verify, x: clip(v.out, 3000) });
        if (!good) { auto(pm`[Verifica automatica] Il comando "${chat.verify}" è fallito (codice ${v.code}):\n${clip(v.out, Math.min(6000, toolChars()))}\n\nCorreggi la causa. Se l'errore non dipende dalle tue modifiche, spiegalo e fermati.`, { verify: true }); continue; }
      }
      // Ha scritto la modifica nella risposta, o dice di averla fatta, ma nessun file è cambiato: succede ai modelli piccoli o molto compressi. Glielo si dice, una volta sola. Se non basta, lo si dice all'utente.
      const vuoto = chat.workspace && chat.auto !== PIANO && !files.length && !cut && !stopAsked && !negato && !altro && tools.some(t => t.function.name === "edit") ? soloDetto(input.text, r.content) : "";
      if (vuoto && spinto) store.setMeta(id, { stats: totals, loop, nulla: true });
      if (vuoto && !spinto) {
        spinto = true; emit({ t: "testo", x: "\n\n" }); emit({ t: "stato", x: tr("Nessun file è cambiato: chiedo di applicare la modifica") });
        auto(vuoto === "saluto" ? pm`[Richiesta ancora da fare] Hai risposto con un saluto, ma la richiesta dell'utente era: «${input.text.slice(0, 1500)}». Falla adesso.` : vuoto === "codice" ? pm("[Nessun file è cambiato] Hai scritto il codice nella risposta, ma i file del progetto sono come prima. Se la richiesta era di cambiare un file, fallo adesso con edit o write e controlla il risultato. Se non riguardava i file, o non c'è nulla da modificare, dillo in una riga senza toccare nulla.") : pm("[Nessun file è cambiato] Hai scritto di aver fatto la modifica, ma non hai usato edit né write: i file del progetto sono come prima. Se la richiesta era di cambiare un file, fallo adesso con edit o write e controlla il risultato. Se non riguardava i file, o non c'è nulla da modificare, dillo in una riga senza toccare nulla."), {}); continue;
      }
      const rows = store.rows(chatId, chat.keepFrom); emit({ t: "contesto", ...(await measure(engine, chat, rows)) }); emit({ t: "fine", id, stats: totals, cut, loop, files, nulla: !!vuoto || undefined }); return;
    }
    // Primo passaggio con strumenti: salvo il punto a cui tornare se il lavoro riempie la finestra. Intanto gli strumenti lavorano.
    if (!mark && !vision && engine.rereadSec(s.prompt + s.output) > 1) { mark = { name: "turno", row: id }; marking = engine.mark("turno"); }

    for (const c of calls) {
      emit({ t: "strumento", id: c.id, name: c.name, args: c.args }); let out = "", error = false, notes = false; const key = c.name + JSON.stringify(c.args), before = seen.get(key), prima = toccati;
      try {
        if (signal.aborted) throw new Error(pm("interrotto dall'utente"));
        if (cut && c === calls.at(-1)) throw new Error(pm("la chiamata è stata troncata perché troppo lunga e non è stata eseguita: dividi il lavoro in parti più piccole"));
        if (c.bad) throw new Error(pm("parametri non validi: servono in formato JSON"));
        if (before && before.n >= 3) { uguali++; throw new Error(pm("hai già fatto questa stessa chiamata 3 volte: cambia approccio o rispondi con ciò che sai")); } uguali = 0;
        chat = store.chat(chatId)!; permesso(c, tools, attivi(chat));
        if (c.name === "explore" || c.name === "delegate") {
          if (marking) { if (!await marking) mark = undefined; marking = undefined; } // il punto del turno va salvato prima che il motore si metta a leggere altro
          out = c.name === "explore" ? await explore(chat, String(c.args.question || ""), c.id, emit, signal, add, pagina) : await delegate(chat, c.args, c.id, emit, signal, add, exec); notes = true;
        } else out = await exec(c, chat, /per intero|interamente|tutto il (file|contenuto|testo)|complet|\b(whole|entire|full) (file|content|text)|in full/i.test(asked) ? undefined : asked);
      } catch (e) { error = true; out = pm`Errore: ${(e as Error).message || String(e)}`; }
      // Stesso esito di prima, ancora visibile: basta dirlo.
      const h = sha(out), same = !error && before?.hash === h && out.length > 400, sent = same ? pm("[identico all'esito della stessa chiamata fatta prima, che hai già qui sopra]") : out + sospetto(fonte(c.name, c.args, chat), out);
      const row = store.add({ chat: chatId, role: "tool", content: out, sent, callId: c.id, name: c.name, meta: JSON.stringify({ error: error || undefined, args: c.args, notes: notes || undefined }) }); seen.set(key, { n: (before?.n || 0) + 1, hash: h, row });
      // I file sono cambiati: rifare le prove o rileggere ha di nuovo senso, quindi il conto delle altre chiamate riparte.
      if (toccati > prima) for (const [k, v] of seen) if (k !== key) v.n = 0;
      emit({ t: "esito", id: c.id, x: out.slice(0, 4000), error });
    }
    if (marking) { if (!await marking) mark = undefined; marking = undefined; }
    if (signal.aborted) { emit({ t: "fine", id, stopped: true, files: fileList() }); return; }
    // Chi ripete tante volte di fila una chiamata già rifiutata non ne esce più da solo: Gemma 12B l'ha rifatta 54 volte, per quasi due minuti. Dopo quattro invece una volta si è ripreso.
    if (step >= MAX_STEPS - 1 || uguali >= MAX_UGUALI) { stopAsked = true; auto(pm("[Limite di passaggi raggiunto] Fermati qui: scrivi cosa hai fatto e cosa resta da fare, senza usare strumenti."), {}); }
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
/** Al posto dell'impronta, per un file cambiato di cui non si è tenuta la copia perché troppo grande. */
const SENZA_COPIA = "-";
const sha = (s: string | Uint8Array) => crypto.createHash("sha1").update(s).digest("hex");
export const allowed = (c: Chat): string[] => { try { return JSON.parse(c.allow || "[]"); } catch { return []; } };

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
      const r = await engine.generate({ messages: msgs, tools, effort: chat.effort, ...(asked ? { pensa: 400 } : {}), maxTokens: Math.min(asked ? 1600 : 2500, room), signal, onProgress: (d, n) => emit({ t: "leggo", d, n }) }); add(r.stats, false); used = r.stats.prompt + r.stats.output;
      const calls = asked ? [] : r.toolCalls.map(c => ({ id: c.id, ...repairCall(c.function.name, c.function.arguments) }));
      if (!calls.length) { report = r.content.trim() || r.reasoning.trim().slice(-1500); if (report || asked) break; asked = true; msgs.push({ role: "assistant", content: pm("(nessun appunto)") }, { role: "user", content: pm("Scrivi gli appunti.") }); continue; }
      msgs.push({ role: "assistant", content: r.content, ...(r.reasoning ? { reasoning_content: r.reasoning } : {}), tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
      for (const c of calls) {
        emit({ t: "esplora", id: callId, name: c.name, args: c.args }); let out = "", error = false; const key = c.name + JSON.stringify(c.args), n = (seen.get(key) || 0) + 1; seen.set(key, n);
        try {
          signal.throwIfAborted(); if (c.name === "search") looking += " " + String(c.args.regex || "").replace(/\\[a-z]/g, " "); if (!READ_ONLY.has(c.name)) throw new Error(pm("durante un'esplorazione si può solo leggere")); permesso(c, tools, []); if (c.bad) throw new Error(pm("parametri non validi")); if (n > 1) throw new Error(pm("già letto qui sopra")); if (c.name === "web_read") await pagina(c, store.chat(chat.id)!);
          const left = Math.max(1500, Math.floor((limit - used) * 2.6 / calls.length)); out = await runTool(c.name, c.args, { workspace: chat.workspace, signal, numbered: true, maxChars: Math.min(toolChars(), left), focus: looking, recall: (id, q) => recall(chat, id, q, 6000) }); if (c.args.url || c.name === "read") visited.add(c.args.url || c.args.path);
        } catch (e) { signal.throwIfAborted(); error = true; out = pm`Errore: ${(e as Error).message}`; }
        keep({ content: out, callId: c.id, name: c.name, meta: JSON.stringify({ args: c.args, error: error || undefined }) }); used += Math.ceil(out.length / 3); msgs.push({ role: "tool", tool_call_id: c.id, name: c.name, content: out });
      }
    }
  } finally { if (saved) { await engine.back("esplora"); engine.dropMark("esplora"); } }
  if (!report) throw new Error(pm("l'esplorazione non ha prodotto appunti: restringi la domanda o leggi direttamente i file"));
  return cite(chat.workspace, report).text + pm`\n\n[Esplorazione conclusa${visited.size ? pm`, già letti: ${[...visited].slice(0, 20).join(", ")}` : ""}. Rispondi usando questi appunti. Rileggi un file solo per modificarlo o se manca un fatto preciso.]`;
}

/** Un modello può chiamare uno strumento che non gli è stato dato: per esempio cercare sul web quando l'utente l'ha lasciato spento. Qui si ferma. */
function permesso(c: { name: string; args: any }, tools: any[], server: string[]): void {
  if (tools.some(t => t.function.name === c.name) || mcpCall(c.name, c.args, server)) return;
  throw new Error(c.name.startsWith("web_") ? pm("il web è spento in questa chat e può accenderlo solo l'utente: vai avanti senza, o diglielo") : tools.length ? pm`strumento sconosciuto: ${c.name}. Disponibili: ${tools.map(t => t.function.name).join(", ")}` : pm`strumento sconosciuto: ${c.name}. In questa chat non ci sono strumenti: rispondi a parole`);
}

/**
 * Affida un lavoro a un aiutante che parte con il contesto vuoto: legge solo le proprie istruzioni e il compito, lavora, e nella chat torna il resoconto.
 * Il motore salva il punto e poi ci torna: la conversazione principale non si rilegge.
 */
async function delegate(chat: Chat, args: any, callId: string, emit: Emit, signal: AbortSignal, add: (s: any, first: boolean) => void, exec: Exec): Promise<string> {
  const task = String(args.task || "").trim(); if (!task) throw new Error(pm('manca il parametro "task"')); const want = String(args.agent || "").trim().toLowerCase();
  const who = want ? agenti(chat.workspace).find(a => a.id === want || a.id === "progetto:" + want || a.nome.toLowerCase() === want) : undefined, permessi = toolsOf(chat).map(t => t.function.name as string), me: Chat & Kit = { ...chat, permessi, agent: who?.id || "", team: 0, summary: "", effort: who?.ragionamento || chat.effort };
  me.system = systemPrompt(me) + pm("\n\nLavori per un altro assistente, che non vede ciò che fai: conosce solo il tuo resoconto. Svolgi il compito e basta, senza fare domande. Alla fine scrivi il resoconto, massimo 200 parole: che cosa hai fatto, i riferimenti file:riga, l'esito dei controlli, che cosa resta o non va.");
  // Un aiutante non ha mai più permessi della chat: senza questo, scegliendo il Ricercatore il modello si accenderebbe il web da solo.
  const tools = toolsOf(me, true); if (who?.strumenti?.length && !tools.length) throw new Error(pm`${who.nome} ha bisogno di strumenti che in questa chat sono spenti: ${who.strumenti.join(", ")}. Fai con quelli che hai, o chiedi all'utente di accenderli`);
  const saved = await engine.mark("aiutante"); if (!saved) engine.detach(); const msgs: Msg[] = [{ role: "system", content: me.system }, { role: "user", content: task }], seen = new Map<string, number>(), touched = new Set<string>(); let report = "", used = 0, asked = false, uguali = 0;
  const END = pm("Fermati qui e scrivi ora il resoconto, senza usare altri strumenti.");
  try {
    for (let step = 0; ; step++) {
      if (!asked && (step >= MAX_HELPER || uguali >= MAX_UGUALI || used > engine.ctx * 0.8)) { asked = true; msgs.push({ role: "user", content: END }); }
      const room = engine.ctx - (used || await engine.count(JSON.stringify([msgs, tools]))) - 200; if (room < 300) break;
      const r = await engine.generate({ messages: msgs, tools, effort: me.effort, ...(asked ? { pensa: 400 } : {}), maxTokens: Math.min(asked ? 1600 : 16000, room), signal, onProgress: (d, n) => emit({ t: "leggo", d, n }) }); add(r.stats, false); used = r.stats.prompt + r.stats.output;
      let raw = r.toolCalls.map(c => ({ id: c.id as string, name: c.function.name as string, raw: c.function.arguments as string })); if (!raw.length) raw = leakedCalls(r.content || r.reasoning).map(c => ({ id: "c" + crypto.randomBytes(5).toString("hex"), ...c }));
      const calls = asked ? [] : raw.map(c => ({ id: c.id, ...repairCall(c.name, c.raw) })), cut = r.finish === "length" || r.finish === "ripetizione";
      if (!calls.length) { report = r.content.trim() || r.reasoning.trim().slice(-1500); if (report || asked) break; asked = true; msgs.push({ role: "assistant", content: pm("(vuoto)") }, { role: "user", content: END }); continue; }
      msgs.push({ role: "assistant", content: r.content, ...(r.reasoning ? { reasoning_content: r.reasoning } : {}), tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
      for (const c of calls) {
        emit({ t: "esplora", id: callId, name: c.name, args: c.args }); let out = "", error = false; const key = c.name + JSON.stringify(c.args), n = (seen.get(key) || 0) + 1; seen.set(key, n);
        try {
          signal.throwIfAborted(); if (cut && c === calls.at(-1)) throw new Error(pm("la chiamata è stata troncata perché troppo lunga e non è stata eseguita: dividi il lavoro in parti più piccole")); if (c.bad) throw new Error(pm("parametri non validi: servono in formato JSON")); if (n > 3) { uguali++; throw new Error(pm("hai già fatto questa stessa chiamata 3 volte: cambia approccio")); } uguali = 0;
          permesso(c, tools, attivi(me));
          out = await exec(c, { ...me, auto: store.chat(chat.id)!.auto, allow: store.chat(chat.id)!.allow }, task); if (c.name === "edit" || c.name === "write") { touched.add(String(c.args.path)); for (const k of seen.keys()) if (k !== key) seen.delete(k); }
        } catch (e) { signal.throwIfAborted(); error = true; out = pm`Errore: ${(e as Error).message}`; }
        store.add({ chat: chat.id, side: callId, role: "tool", content: out, callId: c.id, name: c.name, meta: JSON.stringify({ args: c.args, error: error || undefined }) }); used += Math.ceil(out.length / 3); msgs.push({ role: "tool", tool_call_id: c.id, name: c.name, content: out });
      }
    }
  } finally { if (saved) { await engine.back("aiutante"); engine.dropMark("aiutante"); } }
  if (!report) throw new Error(pm("l'aiutante non ha consegnato un resoconto: dividi il lavoro in parti più piccole"));
  return pm`${cite(chat.workspace, report).text}\n\n[Lavoro concluso da ${who?.nome || pm("un aiutante")}${touched.size ? pm`, file toccati: ${[...touched].slice(0, 20).join(", ")}` : pm(", nessun file modificato")}]`;
}

// ---- tempi morti ----
/** Dopo la risposta: se la finestra si sta riempiendo la compatta adesso, poi rilegge la nuova versione. L'utente non aspetta mai. */
export const settle = (chatId: string, signal: AbortSignal): Promise<void> => conLingua(store.chat(chatId)?.lingua, () => riordina(chatId, signal));
async function riordina(chatId: string, signal: AbortSignal): Promise<void> {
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
export const prepare = (chatId: string | undefined, draft: Draft, docs: string[], signal: AbortSignal): Promise<void> => conLingua(chatId ? store.chat(chatId)?.lingua : undefined, () => prepara(chatId, draft, docs, signal));
async function prepara(chatId: string | undefined, draft: Draft, docs: string[], signal: AbortSignal): Promise<void> {
  const chat = chatId ? store.chat(chatId) : undefined, model = await modelFor(chat?.model || draft.model || loadSettings().model), rows = chat ? store.rows(chat.id, chat.keepFrom) : [];
  if (rows.some(r => metaOf(r).images?.length)) return;
  // Il caricamento non si interrompe: se nel frattempo arriva il messaggio, lo aspetta invece di ripartire da zero.
  await engine.ensure(model, loadSettings().ctx, false); signal.throwIfAborted(); if (!engine.b?.warm) return;
  await engine.switchTo(chat?.id || "bozza"); const conf: Kit = chat || { workspace: draft.workspace || "", web: draft.web ? 1 : 0, agent: draft.agent || "", mcp: draft.mcp || "[]", team: draft.team ? 1 : 0 }, system = chat?.system || systemPrompt(conf);
  const fresh: Doc[] = []; if (chat) for (const d of store.docs(chat.id)) if (docs.includes(d.id) && d.kind !== "img") { if (!d.tokens) { d.tokens = await engine.count(d.text); store.setDocTokens(d.id, d.tokens); } fresh.push(d); }
  const head = fresh.length ? (await composeUser(engine, "", fresh, [], rows)).whole : "";
  await engine.warm(toMessages({ ...(chat || {} as Chat), system, summary: chat?.summary || "" }, rows), toolsOf(conf), chat?.effort || draft.effort || loadSettings().effort, signal, head ? head + "\n\n" : "");
}

/** Quante righe sono cambiate in ogni file. grande: cambiato, ma senza una copia per tornare indietro. */
export function fileCambiati(snaps: Snap[]): { path: string; add: number; del: number; created?: boolean; grande?: boolean }[] {
  const m = new Map<string, any>(), testo = (b: Uint8Array | null) => b ? leggi(Buffer.from(b))?.testo ?? "" : "";
  for (const s of snaps) { const x = m.get(s.path); if (x) { if (s.after === SENZA_COPIA) x.grande = true; continue; } if (s.after === SENZA_COPIA) { m.set(s.path, { path: s.path, add: 0, del: 0, grande: true }); continue; } let ora: Buffer | null = null; try { ora = fs.readFileSync(path.join(s.root, s.path)); } catch {} m.set(s.path, { path: s.path, created: s.before === null || undefined, ...changed(testo(s.before), testo(ora)) }); }
  return [...m.values()];
}
/** Riporta i file com'erano prima del turno indicato. Non tocca quelli cambiati da altri nel frattempo. */
export function undo(chatId: string, turnId: number): { done: string[]; skipped: string[] } {
  const snaps = store.snaps(chatId, turnId), first = new Map<string, typeof snaps[0]>(), last = new Map<string, string>(), altrui = new Set<string>(), done: string[] = [], skipped: string[] = [], vuoto = sha("");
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
