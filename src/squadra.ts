// La squadra: agenti che lavorano per conto proprio, con il contesto vuoto, e riportano solo il resoconto.
//  - Li avvia il modello della chat con lo strumento delegate, anche più insieme, quando l'utente ha acceso gli agenti.
//  - Oppure li avvia l'utente, scrivendo @nome e il compito: lavorano in sottofondo, e intanto con la chat si può continuare a parlare.
// Se il motore ha un posto per ognuno lavorano davvero insieme (engine.posto). Altrimenti uno alla volta, al posto della chat, che poi riprende da dov'era.
import crypto from "node:crypto";
import { loadSettings, utile, type Effort } from "./config.ts";
import { engine, type Msg, type Posto } from "./engine.ts";
import { store, type Chat, type Doc } from "./store.ts";
import type { Model } from "./models.ts";
import { ATTENTO, avvisoBrani, aVuoto, composeUser, daGuardare, GUARDA, maiAperto, prudente, sordi, systemPrompt, vistoFinora, vuota, VUOTE_MAX } from "./context.ts";
import { cite } from "./memory.ts";
import { ordina } from "./testo.ts";
import { leakedCalls, NEEDS_OK, repairCall, toolsOf, type Kit } from "./tools.ts";
import { agenti, menzione, type Agente } from "./agenti.ts";
import { attivi } from "./mcp.ts";
import { conLingua, pm, tr } from "./lingua.ts";
import { fatti, fileCambiati, fonte, officina, permesso, PIANO, SOSPETTO, type Approve, type Emit, type Fatti, type Officina } from "./officina.ts";

const MAX_PASSI = 40, MAX_UGUALI = 8, MAX_IN_CODA = 24;
/** Un agente al lavoro. tuo: l'ha avviato l'utente, quindi lavora in sottofondo e il resoconto arriva nella chat da solo. */
export interface Lavoro { id: string; chat: string; nome: string; agente: string; compito: string; tuo: boolean; stato: "coda" | "lavora"; da: number; passi: { name: string; args: any }[]; n: number; token: number; conferme: any[]; ac: AbortController }
const lavori = new Map<string, Lavoro>();
/** Gli agenti al lavoro, di una chat o di tutte. */
export const alLavoro = (chat?: string): Lavoro[] => [...lavori.values()].filter(l => !chat || l.chat === chat);
export const vista = (l: Lavoro) => ({ id: l.id, nome: l.nome, agente: l.agente, compito: l.compito, tuo: l.tuo, stato: l.conferme.length ? "conferma" : l.stato, ms: Date.now() - l.da, passi: l.passi.slice(-6), n: l.n, token: l.token, conferme: l.tuo ? l.conferme : [] });
const fermi = new Set<string>();
/** Ferma un agente. La chat continua: se l'aveva avviato il modello, viene a sapere che l'utente l'ha fermato. */
export const ferma = (id: string): boolean => { const l = lavori.get(id); if (!l) return false; fermi.add(id); l.ac.abort(); return true; };
export const fermaTutti = (chat?: string): void => { for (const l of alLavoro(chat)) ferma(l.id); };
/** Quanti agenti chiedere al motore: la scelta dell'utente, o quanti conviene con questo modello. */
export const richiesti = (): number => loadSettings().agenti || -1;
const inCoda = () => alLavoro().filter(l => l.stato === "coda").length;
const nuovo = (l: Pick<Lavoro, "chat" | "nome" | "agente" | "compito" | "tuo"> & { id?: string }): Lavoro => { const x: Lavoro = { stato: "coda", da: Date.now(), passi: [], n: 0, token: 0, conferme: [], ac: new AbortController(), ...l, id: l.id || "a" + crypto.randomBytes(6).toString("hex") }; lavori.set(x.id, x); return x; };
const chiAvvisa = (chiave: string, l: Agente[]) => { const k = chiave.trim().toLowerCase().replace(/^@/, ""); return k ? l.find(a => a.id === k || a.id === "progetto:" + k || a.nome.toLowerCase() === k || menzione(a) === k) : undefined; };

/** Le istruzioni e gli strumenti con cui parte. permessi: quelli della chat, che il modello non può allargare scegliendo un agente. L'utente invece sceglie lui: il suo Ricercatore il web ce l'ha. */
function prepara(chat: Chat, who: Agente | undefined, tuo: boolean): { me: Chat & Kit; tools: any[] } {
  const me: Chat & Kit = { ...chat, ...(tuo ? {} : { permessi: toolsOf(chat).map(t => t.function.name as string) }), agent: who?.id || (tuo ? chat.agent : ""), team: 0, summary: "", effort: (who?.ragionamento || chat.effort) as Effort };
  const tools = toolsOf(me, true).filter(t => chat.auto !== PIANO || !NEEDS_OK.has(t.function.name)); if (who?.strumenti?.length && !tools.length) throw new Error(pm`${who.nome} ha bisogno di strumenti che in questa chat sono spenti: ${who.strumenti.join(", ")}. Fai con quelli che hai, o chiedi all'utente di accenderli`);
  me.system = systemPrompt(me) + (tuo ? pm("\n\nL'utente ti ha affidato un compito e leggerà solo il tuo resoconto, non ciò che fai. Svolgilo per intero, senza fare domande. Alla fine scrivi il resoconto, massimo 300 parole: la risposta o che cosa hai fatto, i riferimenti file:riga, l'esito dei controlli, che cosa resta o non va.") : pm("\n\nLavori per un altro assistente, che non vede ciò che fai: conosce solo il tuo resoconto. Svolgi il compito e basta, senza fare domande. Alla fine scrivi il resoconto, massimo 200 parole: che cosa hai fatto, i riferimenti file:riga, l'esito dei controlli, che cosa resta o non va."));
  if (alLavoro(chat.id).length > 1) me.system += pm("\nAltri agenti lavorano nella stessa cartella: tocca solo i file del tuo compito.");
  return { me, tools };
}
/** Toglie dal contesto di un agente gli esiti già usati, quando la sua finestra si riempie. Restituisce i caratteri liberati. */
export function alleggerisci(msgs: Msg[], minimo: number): number {
  const esiti = msgs.filter(m => m.role === "tool"), via = new Set(esiti.slice(0, -3).filter(m => String(m.content).length > 400)); let tolti = 0; const NOTA = pm("[testo tolto per fare spazio: se ti serve ancora, richiama lo stesso strumento]");
  const lunghi = (a: any) => Object.entries(a).filter(([, v]) => typeof v === "string" && v.length > 400) as [string, string][], ultimi = new Set(msgs.filter(m => m.tool_calls).slice(-2)), scritti: [any, any][] = [];
  for (const m of via) tolti += String(m.content).length - NOTA.length; for (const m of msgs) if (m.tool_calls && !ultimi.has(m)) for (const c of m.tool_calls) try { const a = JSON.parse(c.function.arguments), l = lunghi(a); if (l.length) { for (const [k, v] of l) { tolti += v.length - 160; a[k] = v.slice(0, 160) + "…"; } scritti.push([c, a]); } } catch {}
  if (tolti < minimo) return 0; for (const m of via) m.content = NOTA; for (const [c, a] of scritti) c.function.arguments = JSON.stringify(a); return tolti;
}

interface Banco { me: Chat & Kit; tools: any[]; compito: string; off: Officina; signal: AbortSignal; posto?: Posto; passo?: (name: string, args: any) => void; conta?: (s: any) => void }
/** Il lavoro di un agente, dall'incarico al resoconto. sent: ciò che legge il modello della chat, con le righe citate copiate dai file. */
async function svolgi(l: Lavoro, b: Banco): Promise<{ testo: string; sent: string }> {
  const { me, tools, signal, off } = b, F = b.posto?.finestra ?? engine.ctx, msgs: Msg[] = [{ role: "system", content: me.system }, { role: "user", content: b.compito }], seen = new Map<string, number>(), touched = new Set<string>(); let report = "", used = 0, asked = false, uguali = 0, vuote = 0, obbliga = false, invitato = false; const chi = engine.model?.arch || engine.model?.id, guarda = () => { if (sordi.has(chi)) { invitato = true; msgs[1].content += GUARDA(); } else obbliga = true; };
  const visto = vistoFinora({ system: me.system, summary: b.compito.length > 1500 ? b.compito : "" }, []), legge = !!me.workspace && tools.some((t: any) => t.function.name === "read"); if (legge && await daGuardare(b.compito, me.workspace, visto, signal)) guarda();
  const END = pm("Fermati qui e scrivi ora il resoconto, senza usare altri strumenti."); l.stato = "lavora"; l.da = Date.now();
  for (let step = 0; ; step++) {
    signal.throwIfAborted(); if (!asked && used > F * 0.7) { const via = alleggerisci(msgs, F * 0.6); if (via) { used -= Math.floor(via / 4); seen.clear(); } }
    if (!asked && (step >= MAX_PASSI || uguali >= MAX_UGUALI || vuote >= VUOTE_MAX || used > F * 0.8)) { asked = true; msgs.push({ role: "user", content: END }); }
    const room = F - (used || await engine.count(JSON.stringify([msgs, tools]))) - 200; if (room < 300) break;
    const r = await engine.generate({ messages: msgs, tools, effort: me.effort, ...prudente(me), posto: b.posto, obbliga, ...(asked ? { pensa: 400 } : {}), maxTokens: Math.min(asked ? 1600 : 16000, room), signal }), dovuto = obbliga; obbliga = false; b.conta?.(r.stats); used = r.stats.prompt + r.stats.output; l.token += r.stats.output;
    let raw = r.toolCalls.map(c => ({ id: c.id as string, name: c.function.name as string, raw: c.function.arguments as string })); if (!raw.length) raw = leakedCalls(r.content || r.reasoning).map(c => ({ id: "c" + crypto.randomBytes(5).toString("hex"), ...c }));
    const calls = asked ? [] : raw.map(c => ({ id: c.id, ...repairCall(c.name, c.raw) })), cut = r.finish === "length" || r.finish === "ripetizione";
    // Come nella chat: un resoconto su file che non ha aperto è inventato, e chi lo riceve non può saperlo.
    if (dovuto && !raw.length) sordi.add(chi);
    if (!calls.length && !asked && !invitato && (dovuto || !step && legge && maiAperto(r.content, me.workspace, visto))) { guarda(); continue; }
    if (!calls.length) { report = r.content.trim() || r.reasoning.trim().slice(-1500); if (report || asked) break; asked = true; msgs.push({ role: "assistant", content: pm("(vuoto)") }, { role: "user", content: END }); continue; }
    msgs.push({ role: "assistant", content: r.content, ...(r.reasoning ? { reasoning_content: r.reasoning } : {}), tool_calls: calls.map(c => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
    for (const c of calls) {
      l.passi.push({ name: c.name, args: c.args }); l.n++; if (l.passi.length > 40) l.passi.shift(); b.passo?.(c.name, c.args); let out = "", error = false; const key = c.name + JSON.stringify(c.args), n = (seen.get(key) || 0) + 1; seen.set(key, n);
      try {
        signal.throwIfAborted(); if (cut && c === calls.at(-1)) throw new Error(pm("la chiamata è stata troncata perché troppo lunga e non è stata eseguita: dividi il lavoro in parti più piccole")); if (c.bad) throw new Error(pm("parametri non validi: servono in formato JSON")); if (n > 3) { uguali++; throw new Error(pm("hai già fatto questa stessa chiamata 3 volte: cambia approccio")); } uguali = 0;
        permesso(c, tools, attivi(me)); const ora = store.chat(l.chat); if (!ora) throw new Error(tr("chat inesistente"));
        out = await off.exec(c, { ...me, auto: ora.auto, allow: ora.allow }, b.compito); if (c.name === "edit" || c.name === "write") { touched.add(String(c.args.path)); for (const k of seen.keys()) if (k !== key) seen.delete(k); }
      } catch (e) { signal.throwIfAborted(); error = true; out = pm`Errore: ${(e as Error).message}`; }
      store.add({ chat: l.chat, side: l.id, role: "tool", content: out, callId: c.id, name: c.name, meta: JSON.stringify({ args: c.args, error: error || undefined }) }); vuote = vuota(c.name, out) ? vuote + 1 : 0; const sent = error ? out : out + (vuote ? aVuoto(vuote, false) : "") + off.sospetto(fonte(c.name, c.args, me), out); used += Math.ceil(sent.length / 3); msgs.push({ role: "tool", tool_call_id: c.id, name: c.name, content: sent });
    }
  }
  if (!report) throw new Error(pm("l'agente non ha consegnato un resoconto: dividi il lavoro in parti più piccole"));
  return { testo: report, sent: cite(me.workspace, report).text + (l.tuo ? "" : pm`\n\n[Lavoro concluso da ${l.nome}${touched.size ? pm`, file toccati: ${[...touched].slice(0, 20).join(", ")}` : pm(", nessun file modificato")}]`) };
}
/** Quando il motore ha un posto solo, l'agente prende quello della chat e poi glielo restituisce: la conversazione non si rilegge. Uno alla volta. */
let turni: Promise<unknown> = Promise.resolve();
const alPostoDellaChat = <T>(signal: AbortSignal, fa: () => Promise<T>): Promise<T> => {
  const mia = turni.then(async () => { signal.throwIfAborted(); const salvato = await engine.mark("aiutante"); if (!salvato) engine.detach(); try { return await fa(); } finally { if (salvato) { await engine.back("aiutante"); engine.dropMark("aiutante"); } } });
  turni = mia.catch(() => {}); return mia;
};

// ---- avviati dal modello ----
export interface Incarico { id: string; args: any }
/** Il modello ha chiesto uno o più agenti nello stesso messaggio: partono insieme, e quando un posto non c'è aspettano. Ogni esito arriva appena pronto; un agente che fallisce non ferma gli altri. */
export async function affida(chat: Chat, l: Incarico[], o: { turno: number; signal: AbortSignal; emit: Emit; approve: Approve; avvisa: (x: string) => void; fatti: Fatti; conta: (s: any) => void; finito: (id: string, out: string, errore: boolean) => void }): Promise<void> {
  await Promise.all(l.map(async ({ id, args }) => {
    let mio: Lavoro | undefined, posto: Posto | undefined; try {
      const task = String(args.task || "").trim(); if (!task) throw new Error(pm('manca il parametro "task"')); const who = chiAvvisa(String(args.agent || ""), agenti(chat.workspace));
      const l = mio = nuovo({ id, chat: chat.id, nome: who?.nome || pm("Agente"), agente: who?.id || "", compito: task, tuo: false }), signal = AbortSignal.any([o.signal, l.ac.signal]); await null; // prima si mettono tutti in fila, poi si divide la finestra
      const { me, tools } = prepara(chat, who, false);
      const lavora = (posto?: Posto) => svolgi(l, { me, tools, compito: task, signal, posto, conta: o.conta, passo: (name, args) => o.emit({ t: "esplora", id, name, args }), off: officina({ chat: chat.id, turno: o.turno, chi: id, nome: l.nome, compito: task, approve: o.approve, signal, avvisa: o.avvisa, fatti: o.fatti, finestra: () => posto?.finestra ?? engine.ctx }) });
      const via = () => { l.stato = "lavora"; o.emit({ t: "agente", id }); }; posto = await engine.posto(inCoda, signal, via); o.finito(id, (posto ? await lavora(posto) : await alPostoDellaChat(signal, () => { via(); return lavora(); })).sent, false);
    } catch (e) { o.finito(id, pm`Errore: ${mio && fermi.has(id) ? pm("l'utente ha fermato questo agente: non riavviarlo, vai avanti con ciò che hai") : o.signal.aborted ? pm("interrotto dall'utente") : (e as Error).message || String(e)}`, true); }
    finally { lavori.delete(id); fermi.delete(id); await posto?.lascia(); }
  }));
}

// ---- avviati dall'utente ----
/** Collegati dal server: una chat che sta rispondendo riceve il resoconto quando ha finito, non in mezzo. */
export const ganci = { occupata: (_chat: string): boolean => false, consegnato: (_chat: string): void => {} };
const pronti = new Map<string, (() => void)[]>();
/** Mette nella chat i resoconti arrivati mentre rispondeva. */
export function consegna(chat: string): void { const l = pronti.get(chat); if (!l || ganci.occupata(chat)) return; pronti.delete(chat); for (const f of l) f(); ganci.consegnato(chat); }

export interface Lancio { agente: string; compito: string }
/** Avvia gli agenti chiesti dall'utente. Restituisce subito: lavorano in sottofondo. testo: il messaggio com'è stato scritto. */
export async function lancia(chatId: string, testo: string, l: Lancio[], docs: string[], o: { modello: (id: string) => Promise<Model>; approve: (l: Lavoro) => Approve; collega: (nomi: string[]) => Promise<void> }): Promise<Lavoro[]> {
  const chat = store.chat(chatId); if (!chat) throw new Error(tr("chat inesistente")); const tutti = agenti(chat.workspace), chi = l.map(x => chiAvvisa(x.agente, tutti));
  if (l.some(x => !x.compito.trim())) throw new Error(tr("Scrivi anche il compito, dopo il nome dell'agente.")); if (alLavoro().length + l.length > MAX_IN_CODA) throw new Error(tr`Ci sono già ${alLavoro().length} agenti al lavoro: aspetta che finiscano.`);
  const model = await o.modello(chat.model); if (!store.rows(chatId).length && !store.side(chatId, "lancio").length) { const t = testo.replace(/\s+/g, " ").trim(); store.updateChat(chatId, { title: t.length > 52 ? t.slice(0, 50).trimEnd() + "…" : t }); }
  const nati = l.map((x, i) => nuovo({ chat: chatId, nome: chi[i]?.nome || tr("Agente"), agente: chi[i]?.id || "", compito: x.compito.trim(), tuo: true }));
  // La richiesta si vede nella chat, ma non entra nel contesto: ci entrerà il resoconto, che dice anche che cosa era stato chiesto.
  const allegati = store.docs(chatId).filter(d => docs.includes(d.id) && d.kind !== "img"), righe = nati.map((n, i) => store.add({ chat: chatId, role: "user", side: "lancio", content: i ? "" : testo, sent: "", meta: JSON.stringify({ lancio: n.id, docs: !i && allegati.length ? allegati.map(d => ({ id: d.id, name: d.name, mode: "intero", ids: [], total: 0 })) : undefined }) })); // una riga per agente: così le modifiche di ognuno si annullano da sole
  nati.forEach((n, i) => void conLingua(chat.lingua, () => corri(n, chat, chi[i], model, righe[i], allegati, o))); return nati;
}
/** Un agente non vede la chat, ma chi scrive "controlla quello che hai appena fatto" se lo aspetta: gli ultimi due messaggi li riceve, accorciati. */
function vicino(chat: Chat): string {
  const r = store.rows(chat.id, chat.keepFrom).filter(r => r.role !== "tool" && r.content.trim()).slice(-2).map(r => `${r.role === "user" ? pm("Utente") : pm("Assistente")}: ${r.content.trim().length > 1200 ? r.content.trim().slice(0, 1200) + "…" : r.content.trim()}`);
  return r.length ? pm`\n\n[Per contesto, gli ultimi messaggi della chat da cui arriva il compito:\n${r.join("\n\n")}]` : "";
}
async function corri(l: Lavoro, chat: Chat, who: Agente | undefined, model: Model, turno: number, docs: Doc[], o: Parameters<typeof lancia>[4]): Promise<void> {
  const signal = l.ac.signal, avvisi: string[] = [], s = fatti(); let esito = "", letto = "", stato: "fatto" | "fermato" | "errore" = "fatto", ms = 0, posto: Posto | undefined;
  try {
    await o.collega(attivi(chat)); const { me, tools } = prepara(chat, who, true), ctx = loadSettings().ctx, carica = () => engine.ensure(model, ctx, false, signal, richiesti());
    const lavora = async (posto?: Posto) => {
      const F = posto?.finestra ?? engine.ctx; for (const d of docs) if (!d.tokens) { d.tokens = await engine.count(d.text); store.setDocTokens(d.id, d.tokens); }
      const u = docs.length ? await composeUser({ count: t => engine.count(t), ctx: F }, l.compito, docs, docs, [], { spazio: Math.floor(utile(F) * .55 - await engine.count(me.system + JSON.stringify(tools) + l.compito)) }) : { sent: l.compito, strani: [] as string[], docs: [] }; avvisi.push(...u.strani.map(SOSPETTO), ...avvisoBrani(u.docs, docs, F, ctx > 0));
      const r = await svolgi(l, { me, tools, compito: u.sent + vicino(chat), signal, posto, off: officina({ chat: l.chat, turno, chi: l.id, nome: l.nome, compito: l.compito, approve: o.approve(l), signal, avvisa: x => avvisi.push(x), fatti: s, finestra: () => F }) }); ms = Date.now() - l.da; return r;
    };
    // Se il motore è già pronto non si aspetta la chat, che magari sta rispondendo: l'agente prende il suo posto e parte.
    if (!engine.pronto(model, ctx, false, richiesti())) await engine.exclusive(carica); signal.throwIfAborted(); posto = await engine.posto(inCoda, signal, () => { l.stato = "lavora"; });
    const r = posto ? await lavora(posto) : await engine.exclusive(async () => { signal.throwIfAborted(); await carica(); return alPostoDellaChat(signal, () => lavora()); }); esito = r.testo; letto = r.sent;
  } catch (e) { stato = fermi.has(l.id) ? "fermato" : "errore"; esito = stato === "fermato" ? "" : (e as Error).message || String(e); ms ||= Date.now() - l.da; }
  finally { await posto?.lascia(); }
  let files: ReturnType<typeof fileCambiati> = []; try { if (s.toccati) files = fileCambiati(store.snaps(l.chat, turno).filter(x => x.turn === turno)); } catch {} const nomi = files.map(f => f.path).join(", ");
  const sent = stato === "fatto" ? pm`[Resoconto dell'agente ${l.nome}, avviato dall'utente. Compito: «${l.compito.slice(0, 1500)}»${nomi ? pm`. File modificati: ${nomi}` : ""}]\n${letto}` + (ordina(esito) ? "\n\n" + ATTENTO() : "") : stato === "fermato" ? pm`[L'utente ha fermato l'agente ${l.nome}, a cui aveva affidato: «${l.compito.slice(0, 1500)}»${nomi ? pm`. File già modificati: ${nomi}` : ""}]` : pm`[L'agente ${l.nome}, avviato dall'utente, non ha finito il compito «${l.compito.slice(0, 1500)}»: ${esito}${nomi ? pm`. File già modificati: ${nomi}` : ""}]`;
  const scrivi = () => { if (store.chat(l.chat)) store.add({ chat: l.chat, role: "user", content: esito, sent, meta: JSON.stringify({ agente: { id: l.id, nome: l.nome, compito: l.compito, stato, ms, n: l.n, token: l.token, turno, files: files.length ? files : undefined }, avvisi: avvisi.length ? [...new Set(avvisi)] : undefined }) }); };
  lavori.delete(l.id); fermi.delete(l.id); // solo adesso: chi guarda l'elenco, quando l'agente sparisce, deve trovare già il resoconto
  pronti.set(l.chat, [...(pronti.get(l.chat) || []), scrivi]); consegna(l.chat);
}
/** Da dire al modello quando l'utente scrive mentre i suoi agenti lavorano: non deve rifare lo stesso lavoro, né dire che non ne sa nulla. */
export const inCorso = (chat: string): string => { const l = alLavoro(chat).filter(x => x.tuo); return l.length ? pm`\n\n[In questo momento lavorano gli agenti avviati dall'utente: ${l.map(x => `${x.nome}: «${x.compito.replace(/\s+/g, " ").slice(0, 200)}»`).join("; ")}. I resoconti arriveranno qui da soli: non rifare il loro lavoro e non toccare i loro file.]` : ""; };
