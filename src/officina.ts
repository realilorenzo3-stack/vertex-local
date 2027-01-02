// L'officina: dove gli strumenti vengono eseguiti davvero, per la chat e per gli agenti. Qui stanno le conferme, le copie per annullare,
// il controllo degli indirizzi e la fila di chi scrive: più agenti possono leggere insieme, ma modificano la cartella uno alla volta.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadSettings } from "./config.ts";
import { engine } from "./engine.ts";
import { store, type Chat, type Row, type Snap } from "./store.ts";
import { ATTENTO, metaOf } from "./context.ts";
import { recall } from "./memory.ts";
import { changed } from "./edit.ts";
import { Watch } from "./watch.ts";
import { leggi, ordina } from "./testo.ts";
import { clip, dropBom, inside, NEEDS_OK, runTool } from "./tools.ts";
import { agenti, espandi } from "./agenti.ts";
import { pm, tr } from "./lingua.ts";
import { attivi, cerca, mcpCall, usaMcp } from "./mcp.ts";

export type Emit = (e: Record<string, any>) => void;
/** ext: strumento di un server esterno. rule: ciò che si può autorizzare una volta per tutta la chat. */
export interface Call { id: string; name: string; args: any; ext?: { server: string; tool: string; args: any }; rule?: string; /** Il sito di una pagina con un indirizzo composto dal modello. */ web?: string; /** L'agente che lo chiede, se non è la chat: come si chiama e qual è. */ agente?: string; chi?: string; compito?: string }
export type Approve = (call: Call, signal?: AbortSignal) => Promise<boolean>;
/** Esegue uno strumento con conferma, copie dei file e limiti già decisi dal turno. */
type Exec = (c: Call, chat: Chat, ask?: string) => Promise<string>;
export const PIANO = 3; // valore di chat.auto: il modello può solo leggere e proporre
/** Da dove arriva un testo, detto all'utente. */
export const fonte = (nome: string, a: any, chat: Chat): string => { try { const m = mcpCall(nome, a, attivi(chat)); if (m) return tr`una risposta di ${m.server}`; } catch {} return nome === "run" ? tr("ciò che ha scritto un comando") : nome === "search" ? tr("un file trovato cercando") : nome === "web_search" ? tr("un risultato della ricerca sul web") : String(a?.path || a?.url || nome); };
export const SOSPETTO = (dove: string) => tr`In ${dove} ci sono frasi che sembrano ordini per il modello. Gli ho detto di non eseguirle: controlla quello che fa.`;
/** Quanto può essere lungo l'esito di uno strumento: dipende dalla finestra e dalla velocità di lettura misurata (circa 6 secondi). */
export const toolChars = (finestra = engine.ampia) => Math.floor(Math.min(16000, finestra * 0.3, Math.max(4000, (engine.speed.read || 600) * 6 * 3.2)));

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
  // Il resoconto di un agente sta nella chat come un messaggio, ma l'ha scritto il modello.
  const suoiMessaggi = store.ricevuti(chat).filter(r => r.role === "user" && !args(r).agente), suo = store.chat(chat), tuoi = [loadSettings().instructions || "", agenti().find(a => a.id === suo?.agent)?.testo || ""];
  const testi = [...tuoi, ...suoiMessaggi.filter(r => r.content.startsWith("/")).map(r => espandi(r.content) || ""), ...suoiMessaggi.map(r => r.content), ...store.ricevuti(chat).filter(r => r.role !== "user" && ((r.name === "web_search" || r.name === "web_read" || (r.name === "read" && !suoi.has(path.normalize(String(args(r).args?.path ?? "")).replaceAll("\\", "/").toLowerCase()))) && !args(r).error)).map(r => r.content), ...store.docs(chat).map(d => d.text)];
  return testi.some(t => { const x = t.replace(/&amp;/g, "&"); return forme.some(f => f && contiene(x, f)); });
}
/** In questa chat il modello può vedere cose private dell'utente? */
const privata = (c: Chat) => !!c.workspace || attivi(c).length > 0 || store.docs(c.id).length > 0;
/** Al posto dell'impronta, per un file cambiato di cui non si è tenuta la copia perché troppo grande. */
export const SENZA_COPIA = "-";
export const sha = (s: string | Uint8Array) => crypto.createHash("sha1").update(s).digest("hex");
export const allowed = (c: Chat): string[] => { try { return JSON.parse(c.allow || "[]"); } catch { return []; } };

/** Un modello può chiamare uno strumento che non gli è stato dato: per esempio cercare sul web quando l'utente l'ha lasciato spento. Qui si ferma. */
export function permesso(c: { name: string; args: any }, tools: any[], server: string[]): void {
  if (tools.some(t => t.function.name === c.name) || mcpCall(c.name, c.args, server)) return;
  throw new Error(c.name.startsWith("web_") ? pm("il web è spento in questa chat e può accenderlo solo l'utente: vai avanti senza, o diglielo") : tools.length ? pm`strumento sconosciuto: ${c.name}. Disponibili: ${tools.map(t => t.function.name).join(", ")}` : pm`strumento sconosciuto: ${c.name}. In questa chat non ci sono strumenti: rispondi a parole`);
}

/** Quante righe sono cambiate in ogni file. grande: cambiato, ma senza una copia per tornare indietro. */
export function fileCambiati(snaps: Snap[]): { path: string; add: number; del: number; created?: boolean; grande?: boolean }[] {
  const m = new Map<string, any>(), testo = (b: Uint8Array | null) => b ? leggi(Buffer.from(b))?.testo ?? "" : "";
  for (const s of snaps) { const x = m.get(s.path); if (x) { if (s.after === SENZA_COPIA) x.grande = true; continue; } if (s.after === SENZA_COPIA) { m.set(s.path, { path: s.path, add: 0, del: 0, grande: true }); continue; } let ora: Buffer | null = null; try { ora = fs.readFileSync(path.join(s.root, s.path)); } catch {} m.set(s.path, { path: s.path, created: s.before === null || undefined, ...changed(testo(s.before), testo(ora)) }); }
  return [...m.values()];
}

/** Che cosa è successo lavorando: serve alla verifica, agli avvisi e a sapere se è cambiato qualcosa. */
export interface Fatti { sporco: boolean; toccati: number; negato: boolean; altro: boolean }
export const fatti = (): Fatti => ({ sporco: false, toccati: 0, negato: false, altro: false });
/** Chi modifica una cartella lo fa da solo, uno dopo l'altro. Se due agenti scrivessero insieme, un comando si prenderebbe il merito delle modifiche dell'altro, e "Annulla" non saprebbe più che cosa riportare indietro. */
const file = new Map<string, Promise<unknown>>();
export function inFila<T>(cartella: string, signal: AbortSignal, fa: () => Promise<T>): Promise<T> {
  let k = cartella; try { k = fs.realpathSync(cartella).toLowerCase(); } catch {}
  const mia = (file.get(k) || Promise.resolve()).then(() => { signal.throwIfAborted(); return fa(); }), dopo = mia.catch(() => {}); file.set(k, dopo); void dopo.then(() => { if (file.get(k) === dopo) file.delete(k); });
  return new Promise<T>((ok, no) => { const stop = () => no(signal.reason); if (signal.aborted) return stop(); signal.addEventListener("abort", stop, { once: true }); mia.then(ok, no).finally(() => signal.removeEventListener("abort", stop)); });
}
/** Una guardia per cartella, in comune fra la chat e gli agenti: tiene in memoria fino a 60 MB di file, e una per agente sarebbe troppo. Dopo due minuti senza comandi si libera. */
const guardie = new Map<string, { w: Watch; via: NodeJS.Timeout }>();
function guardia(cartella: string): Watch { const g = guardie.get(cartella); if (g) clearTimeout(g.via); const w = g?.w || new Watch(cartella), via = setTimeout(() => guardie.delete(cartella), 120000); via.unref(); guardie.set(cartella, { w, via }); return w; }
/** Chi ha scritto per ultimo ogni file, e quando. Riscriverlo per intero senza averlo riletto cancellerebbe il lavoro di un altro agente. */
const ultimi = new Map<string, { chi: string; nome: string; t: number }>(); let istante = 0;

/** Un banco di lavoro: uno per la chat in ogni turno, uno per ogni agente. turno: il messaggio a cui appartengono le modifiche, per poterle annullare. */
export function officina(o: { chat: string; turno: number; chi: string; nome: string; compito?: string; approve: Approve; signal: AbortSignal; avvisa: (x: string) => void; finestra?: () => number; fatti?: Fatti; dico?: (x: string) => void }) {
  const s = o.fatti || fatti(), { signal, avvisa } = o, letti = new Map<string, number>(), nato = istante, max = () => toolChars(o.finestra?.()), approve: Approve = c => o.approve(o.chi === "chat" ? c : { ...c, agente: o.nome, chi: o.chi, compito: o.compito?.slice(0, 200) }, signal);
  const snap = (root: string, rel: string, before: Buffer | null, after: Buffer, grande = (before?.length || 0) > 1e7) => { s.sporco = true; s.toccati++; const n = store.addSnap({ chat: o.chat, turn: o.turno, root, path: rel, before: grande ? null : before, after: grande ? SENZA_COPIA : sha(after) }); return () => store.dropSnap(n); };
  const pagina = async (c: Call, chat: Chat) => {
    const url = String(c.args.url ?? "").trim(); let sito = ""; try { sito = new URL(/^https?:/i.test(url) ? url : "https://" + url).hostname; } catch { return; } const rule = "web:" + sito;
    if (chat.auto === 2 || !privata(chat) || allowed(chat).includes(rule) || indirizzoNoto(chat.id, url)) return;
    if (!await approve({ ...c, rule, web: sito })) throw new Error(pm("l'utente non ha autorizzato ad aprire questo indirizzo: vai avanti senza, oppure cerca con web_search"));
  };
  const detti = new Set<string>(), sospetto = (dove: string, t: string) => { if (!ordina(t)) return ""; if (!detti.has(dove)) { detti.add(dove); avvisa(SOSPETTO(dove)); } return "\n\n" + ATTENTO(); };
  const dove = (chat: Chat, p: unknown) => { try { return inside(chat.workspace, String(p ?? "")).toLowerCase(); } catch { return ""; } }, scritto = (f: string) => { if (f) { ultimi.set(f, { chi: o.chi, nome: o.nome, t: ++istante }); letti.set(f, istante); } };
  const exec: Exec = async (c, chat, ask) => {
    const ext = mcpCall(c.name, c.args, attivi(chat)); if (c.name === "mcp_find") return cerca(String(c.args.names ?? c.args.query ?? c.args.name ?? ""), attivi(chat));
    const rule = ext ? `mcp:${ext.server}/${ext.tool}` : c.name === "run" ? String(c.args.command) : undefined, mine = c.name === "edit" || c.name === "write", git = mine && nelGit(chat.workspace, String(c.args.path ?? ""));
    if (chat.auto === PIANO && NEEDS_OK.has(c.name)) throw new Error(pm("sei in modalità piano: non si modifica nulla e non si eseguono comandi. Scrivi il piano e fermati"));
    if ((NEEDS_OK.has(c.name) || ext) && !(chat.auto === 2 || (chat.auto === 1 && mine && !git) || (rule && allowed(chat).includes(rule))) && !await approve({ ...c, ext, rule })) { s.negato = true; throw new Error(pm("l'utente non ha autorizzato l'operazione: chiedi come procedere")); }
    if (c.name === "web_read") await pagina(c, chat);
    if (ext) { const r = await usaMcp(ext.server, ext.tool, ext.args, signal), t = clip(r.text, max()); if (r.error) throw new Error(t); s.altro = true; return t; }
    if (c.name === "run" && chat.workspace) return inFila(chat.workspace, signal, async () => {
      // Uno script può cambiare molti file: si confronta il progetto prima e dopo, così annulla e verifica valgono anche qui.
      const watch = guardia(chat.workspace); watch.before(); const root = fs.realpathSync(chat.workspace);
      try { const t = await runTool(c.name, c.args, { workspace: chat.workspace, signal, maxChars: max() }); s.altro = true; return t; } finally { for (const x of watch.after()) { snap(root, x.rel, x.before, x.grande ? x.after : dropBom(path.join(root, x.rel), x.before, x.after), x.grande); scritto(path.join(root, x.rel).toLowerCase()); } }
    });
    const f = chat.workspace && (mine || c.name === "read") ? dove(chat, c.args.path) : "", fa = () => runTool(c.name, c.args, { workspace: chat.workspace, signal, maxChars: max(), snap, ask, recall: (id, q) => recall(chat, id, q, max()), dico: o.dico });
    if (!mine) { const t = await fa(); if (f) letti.set(f, istante); return t; }
    return inFila(chat.workspace, signal, async () => {
      const u = ultimi.get(f); if (c.name === "write" && u && u.chi !== o.chi && u.t > nato && (letti.get(f) || 0) < u.t && fs.existsSync(f)) throw new Error(pm`${c.args.path} è stato appena modificato da ${u.nome}: rileggilo, poi cambia solo ciò che serve`);
      const t = await fa(); scritto(f); return t;
    });
  };
  return { exec, pagina, sospetto, snap, fatti: s };
}
export type Officina = ReturnType<typeof officina>;
