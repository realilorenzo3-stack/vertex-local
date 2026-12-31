// Strumenti: pochi, con descrizioni corte. Entrano nel contesto solo se la chat ha una cartella o il web attivi.
import fs from "node:fs";
import path from "node:path";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";
import { sistema } from "./sistema/index.ts";
import { DA_SCANSIONE, extract, focus, htmlText, numeriPagina, SoloImmagini } from "./docs.ts";
import { avvia } from "./processo.ts";
import { estraneo, leggi, nonTesto, scrivi, type Codifica } from "./testo.ts";
import { applyEdit, comeIlFile, syntax } from "./edit.ts";
import { agente, agenti, menzione } from "./agenti.ts";
import { attivi, mcpTools } from "./mcp.ts";
import { globOk, projectFiles, searchSafe, spread } from "./search.ts";
import { linguaChat, pm } from "./lingua.ts";

const fn = (name: string, description: string, props: Record<string, string>, required: string[]) => ({
  type: "function", function: { name, description, parameters: { type: "object", properties: Object.fromEntries(Object.entries(props).map(([k, t]) => [k, { type: t }])), required } } });
export const FILE_TOOLS = [
  fn("list", "List files. pattern: glob like **/*.ts", { pattern: "string" }, []),
  fn("search", "Search text (regex) in files", { regex: "string", glob: "string" }, ["regex"]),
  fn("read", "Read a file, optionally from a line", { path: "string", from: "integer" }, ["path"]),
  fn("edit", "Replace text. old: the shortest text unique in the file, 1-3 lines. Empty old: add new at the end of the file", { path: "string", old: "string", new: "string" }, ["path", "old", "new"]),
  fn("write", "Create or overwrite a file", { path: "string", content: "string" }, ["path", "content"]),
  fn("run", `Run a ${sistema.shell} command`, { command: "string" }, ["command"]),
];
export const WEB_TOOLS = [
  fn("web_search", "Search the web", { query: "string" }, ["query"]),
  fn("web_read", "Read a web page as text", { url: "string" }, ["url"]),
];
/** Strumenti sulla memoria: esplorare senza riempire il contesto, e ritrovare ciò che ne è uscito. */
export const MEMORY_TOOLS = [
  fn("explore", "Investigate a broad question across many files or pages. What you read is then forgotten, only your notes remain", { question: "string" }, ["question"]),
  fn("recall", "Get back text that was removed from this chat, by id or by search words", { id: "integer", query: "string" }, []),
];
export const toolsFor = (workspace: string, web: boolean) => [...(workspace ? FILE_TOOLS : []), ...(web ? WEB_TOOLS : []), ...(workspace || web ? MEMORY_TOOLS : [])];
/** Affidare un lavoro intero a un agente con il contesto vuoto. Più chiamate nello stesso messaggio lavorano insieme. Entra solo nelle chat in cui lo si attiva. */
const delegate = (workspace: string, permessi: string[]) => fn("delegate", `Start a sub-agent on one self-contained job. It has an empty context and the same tools. Describe the job completely: files, goal, how to check. Only its report comes back. Several calls in the same message run at the same time. agent (optional): ${agenti(workspace).filter(a => a.id !== "agente" && (a.da !== "progetto" || a.descrizione) && (!a.strumenti?.length || a.strumenti.some(n => n !== "explore" && n !== "recall" && permessi.includes(n)))).slice(0, 12).map(a => menzione(a) + (a.descrizione ? ` (${a.descrizione.length > 90 ? a.descrizione.slice(0, 88).trimEnd() + "…" : a.descrizione})` : "")).join(", ")}`, { task: "string", agent: "string" }, ["task"]);
export interface Kit { workspace: string; web: number | boolean; agent?: string; mcp?: string; team?: number | boolean; /** Per un aiutante: gli strumenti della chat da cui parte. Non può averne altri. */ permessi?: string[]; lingua?: string }
/** Gli strumenti di una chat: quelli di base, ridotti a quelli dell'agente scelto, più quelli esterni che l'utente ha attivato. */
export function toolsOf(c: Kit, aiutante = false): any[] {
  const a = agente(c.agent || "", c.workspace), vuole = a?.strumenti, web = !!c.web || !!vuole?.some(n => n.startsWith("web_")), nomi = (l: any[]) => l.map(t => t.function.name as string);
  let l: any[] = toolsFor(c.workspace, web); if (vuole) l = l.filter(t => vuole.includes(t.function.name)); if (aiutante) l = l.filter(t => t.function.name !== "recall" && t.function.name !== "explore");
  if (c.permessi) l = l.filter(t => c.permessi!.includes(t.function.name)); const ext = vuole && !vuole.length ? [] : mcpTools(attivi(c)); if (c.team && !aiutante && (l.length || ext.length)) l.push(delegate(c.workspace, nomi(l))); return [...l, ...ext];
}
/** Chiave per ciò che il template aggiunge a questi strumenti. */
export const pesoDi = (tools: any[]) => tools.length ? JSON.stringify(tools).length : 0;
export const NEEDS_OK = new Set(["edit", "write", "run"]);
const UFFICIO = /\.(pdf|docx|xlsx|pptx)$/i;
export const READ_ONLY = new Set(["list", "search", "read", "web_search", "web_read", "recall"]);

const NAMES: Record<string, string> = { bash: "run", shell: "run", powershell: "run", execute: "run", exec: "run", grep: "search", rg: "search", glob: "list", ls: "list", dir: "list", cat: "read", read_file: "read", view: "read", open: "read", str_replace: "edit", edit_file: "edit", replace: "edit", write_file: "write", create: "write", create_file: "write", fetch: "web_read", web_fetch: "web_read", task: "delegate", subagent: "delegate" };
const KEYS: Record<string, Record<string, string>> = {
  "": { file_path: "path", filepath: "path", file: "path", filename: "path", old_string: "old", old_text: "old", old_str: "old", new_string: "new", new_text: "new", new_str: "new", cmd: "command", text: "content", line: "from", offset: "from", start: "from", q: "query" },
  search: { pattern: "regex", query: "regex", text: "regex", path: "glob", include: "glob" }, list: { path: "pattern", glob: "pattern", dir: "pattern" }, explore: { query: "question", task: "question" }, delegate: { prompt: "task", question: "task", description: "task", subagent_type: "agent", agent_type: "agent", name: "agent" },
};
/** Rimedia agli errori di forma tipici dei modelli piccoli: nomi presi da altri programmi, parametri con un altro nome, JSON dentro JSON. */
export function repairCall(name: string, raw: string): { name: string; args: any; bad: boolean } {
  let n = name.trim().replace(/^(functions?|tools?)[.:]/, ""); n = NAMES[n.toLowerCase()] || n; let a: any;
  try { a = JSON.parse(raw || "{}"); } catch { try { a = JSON.parse(raw.replace(/[\u0000-\u001f]/g, c => c === "\n" ? "\\n" : c === "\t" ? "\\t" : c === "\r" ? "\\r" : "")); } catch { return { name: n, args: {}, bad: true }; } }
  if (typeof a === "string") try { a = JSON.parse(a); } catch {}
  if (!a || typeof a !== "object" || Array.isArray(a)) return { name: n, args: {}, bad: true };
  const known = n === "delegate" ? { task: { type: "string" }, agent: { type: "string" } } : [...FILE_TOOLS, ...WEB_TOOLS, ...MEMORY_TOOLS].find(t => t.function.name === n)?.function.parameters.properties; if (!known) return { name: n, args: a, bad: false };
  const out: any = {}; for (const [k, v] of Object.entries(a)) { const to: string = k in known ? k : KEYS[n]?.[k.toLowerCase()] || KEYS[""][k.toLowerCase()] || k; if (to in known && out[to] === undefined) out[to] = (known as any)[to].type === "string" && v !== null && typeof v === "object" ? JSON.stringify(v, null, 2) : (known as any)[to].type === "string" && typeof v === "number" ? String(v) : v; }
  return { name: n, args: out, bad: false };
}
/** Chiamate scritte per sbaglio nel testo invece che nel formato previsto. */
export function leakedCalls(text: string): { name: string; raw: string }[] {
  const out: { name: string; raw: string }[] = [];
  for (const m of text.matchAll(/<tool_call>\s*(\{[\s\S]*?\})\s*(?:<\/tool_call>|$)/g)) try { const j = JSON.parse(m[1]); if (j.name) out.push({ name: j.name, raw: JSON.stringify(j.arguments ?? j.parameters ?? {}) }); } catch {}
  for (const m of text.matchAll(/<function=([\w.]+)>([\s\S]*?)<\/function>/g)) out.push({ name: m[1], raw: JSON.stringify(Object.fromEntries([...m[2].matchAll(/<parameter=(\w+)>\n?([\s\S]*?)\n?<\/parameter>/g)].map(x => [x[1], x[2]]))) });
  return out;
}

/** Percorso dentro la cartella di lavoro, anche seguendo i collegamenti. */
export function inside(root: string, p: string): string {
  if (path.sep === "/") p = (p || "").replaceAll("\\", "/"); // su Mac un modello può comunque scrivere i percorsi alla maniera di Windows
  const base = fs.realpathSync(root); let full = path.resolve(base, p || ".");
  // I modelli piccoli a volte antepongono il nome della cartella stessa.
  const parts = (p || "").split(/[\\/]/); if (parts.length > 1 && parts[0].toLowerCase() === path.basename(base).toLowerCase() && !fs.existsSync(path.join(base, parts[0]))) full = path.resolve(base, parts.slice(1).join("/"));
  // Un percorso di rete (\\computer\cartella) si rifiuta prima di toccarlo: solo controllare se esiste manda a quel computer le credenziali di Windows.
  const sotto = (b: string) => { const r = path.relative(b, full); return r !== ".." && !r.startsWith(".." + path.sep) && !path.isAbsolute(r); };
  if (path.sep === "\\" && full.startsWith("\\\\") && !sotto(base) && !sotto(path.resolve(root))) throw new Error(pm("percorso fuori dalla cartella di lavoro"));
  let probe = full; const rest: string[] = [];
  while (!fs.existsSync(probe)) { rest.unshift(path.basename(probe)); const up = path.dirname(probe); if (up === probe) break; probe = up; }
  const real = path.join(fs.realpathSync(probe), ...rest), rel = path.relative(base, real);
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) throw new Error(pm("percorso fuori dalla cartella di lavoro"));
  if (/:/.test(rel)) throw new Error(pm("percorso non valido"));
  return real;
}
/** Un file che esiste davvero. Se il percorso è sbagliato ma il nome è unico nel progetto, usa quello. */
export function existing(root: string, p: string): { full: string; rel: string; note: string } {
  const full = inside(root, p), base = fs.realpathSync(root), rel = (f: string) => path.relative(base, f).replaceAll("\\", "/");
  if (fs.existsSync(full)) { if (fs.statSync(full).isDirectory()) throw new Error(pm`${p} è una cartella: usa list con pattern ${rel(full) || "."}/**`); return { full, rel: rel(full), note: "" }; }
  const all = projectFiles(base), name = path.basename(p.replaceAll("\\", "/")).toLowerCase(), same = all.filter(f => path.basename(f).toLowerCase() === name);
  if (same.length === 1) return { full: inside(root, same[0]), rel: same[0], note: pm`[percorso corretto: ${same[0]}]\n` };
  const stem = name.replace(/\.\w+$/, ""), near = same.length ? same : all.filter(f => { const b = path.basename(f).toLowerCase().replace(/\.\w+$/, ""); return stem.length > 2 && (b.includes(stem) || stem.includes(b) && b.length > 2); });
  throw new Error(near.length ? pm`il file ${p} non esiste. Forse: ${near.slice(0, 6).join(", ")}` : pm`il file ${p} non esiste: usa list o search per trovarlo`);
}

/** Taglia l'uscita tenendo inizio e fine: gli errori dei comandi stanno quasi sempre in fondo. */
export function clip(s: string, max: number, hint = ""): string {
  if (s.length <= max) return s; const a = Math.floor(max * 0.4), b = max - a;
  return s.slice(0, a) + pm`\n[… ${s.length - max} caratteri omessi${hint}]\n` + s.slice(-b);
}

const privateIp = (ip: string) => { const v = ip.toLowerCase().replace(/^::ffff:/, ""); return net.isIPv4(v) ? /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(v + ".") || +v.split(".")[0] >= 224 : !/^[23]/.test(v); };
const LOCALE = () => pm("gli indirizzi della rete locale sono bloccati");
/** Il controllo sta dentro la ricerca del nome, e la connessione usa proprio gli indirizzi controllati. Cercandolo due volte, un sito malevolo potrebbe dare prima un indirizzo buono e poi quello del router. */
export const cercaPubblico = (cerca: typeof dns.lookup = dns.lookup): any => (nome: string, o: any, ok: (e: Error | null, a?: any, f?: number) => void) => cerca(nome, { ...o, all: true }, (e: any, l: any) => { if (e) return ok(e); if (!l.length || l.some((a: any) => privateIp(a.address))) return ok(new Error(LOCALE())); if (o.all) ok(null, l); else ok(null, l[0].address, l[0].family); });
const MAX_PAGINA = 8e6, cercato = cercaPubblico();
function pagina(u: URL, signal: AbortSignal): Promise<http.IncomingMessage> {
  const ip = u.hostname.replace(/^\[|\]$/g, ""); if (net.isIP(ip) && privateIp(ip)) return Promise.reject(new Error(LOCALE())); // con un indirizzo già in cifre non c'è nessun nome da cercare
  return new Promise((ok, no) => (u.protocol === "https:" ? https : http).get(u, { lookup: cercato, signal, headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-language": linguaChat() === "en" ? "en,it;q=0.5" : "it,en;q=0.7", "accept-encoding": "gzip, br, deflate" } }, ok).on("error", no));
}
async function web(url: string, signal?: AbortSignal): Promise<{ type: string; body: Buffer; url: string }> {
  const tempo = AbortSignal.timeout(20000), s = signal ? AbortSignal.any([tempo, signal]) : tempo;
  try {
    for (let hop = 0; hop < 5; hop++) {
      const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw new Error(pm("solo indirizzi http e https")); const r = await pagina(u, s), stato = r.statusCode || 0;
      if (stato >= 300 && stato < 400 && r.headers.location) { url = new URL(r.headers.location, u).href; r.destroy(); continue; }
      if (stato < 200 || stato > 299) { r.destroy(); throw new Error(pm`il sito ha risposto ${stato}`); }
      const parti: Buffer[] = []; let n = 0; for await (const c of r) { parti.push(c); if ((n += c.length) > MAX_PAGINA) break; } let body: Buffer = Buffer.concat(parti); const come = String(r.headers["content-encoding"] || "").toLowerCase();
      // Una pagina compressa può gonfiarsi a dismisura: oltre il limite si rifiuta. finishFlush: se è stata tagliata, si tiene ciò che c'è.
      const o = { maxOutputLength: MAX_PAGINA * 4, finishFlush: zlib.constants.Z_SYNC_FLUSH }; if (come.includes("br")) body = zlib.brotliDecompressSync(body, { maxOutputLength: MAX_PAGINA * 4, finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH }); else if (come.includes("gzip")) body = zlib.gunzipSync(body, o); else if (come.includes("deflate")) try { body = zlib.inflateSync(body, o); } catch { body = zlib.inflateRawSync(body, o); }
      return { type: r.headers["content-type"] || "", body, url: u.href };
    }
  } catch (e) { if (tempo.aborted && !signal?.aborted) throw new Error(pm("il sito non ha risposto entro 20 secondi")); throw e; }
  throw new Error(pm("troppi reindirizzamenti"));
}

export interface Ctx {
  workspace: string; maxChars: number; signal?: AbortSignal;
  numbered?: boolean;                                                  // righe numerate: nelle esplorazioni servono per citare file:riga
  ask?: string;                                                        // la domanda dell'utente
  focus?: string;                                                      // cosa si sta cercando: i file lunghi si leggono per parti pertinenti
  snap?: (root: string, rel: string, before: Buffer | null, after: Buffer) => (() => void) | void; // copia prima di ogni modifica. Restituisce come toglierla, se la scrittura non riesce
  recall?: (id: number | undefined, query: string | undefined) => string;
  dico?: (x: string) => void;                                          // che cosa sta succedendo, quando un file richiede tempo
}
const BOM = "\ufeff";
/** PowerShell aggiunge un segno invisibile in testa ai file UTF-8, che rompe JSON e script: si toglie, se prima non c'era. */
export function dropBom(full: string, before: Buffer | null, after: Buffer): Buffer {
  const segno = Buffer.from(BOM); if (!after.subarray(0, 3).equals(segno) || /\.(ps1|psm1|csv)$/i.test(full) || before?.subarray(0, 3).equals(segno)) return after;
  fs.writeFileSync(full, after.subarray(3)); return after.subarray(3);
}
/** Scrive un file tenendone la copia precedente, poi controlla la sintassi. */
async function save(c: Ctx, full: string, text: string, done: string, cod: Codifica = "utf8"): Promise<string> {
  const before = fs.existsSync(full) ? fs.readFileSync(full) : null; if (cod === "utf8" && /\.psm?1$/i.test(full) && /[^\x00-\x7f]/.test(text) && !text.startsWith(BOM)) text = BOM + text; // senza, PowerShell legge male gli accenti
  const dati = scrivi(text, cod); if (!dati) throw new Error(pm`il file è in una codifica vecchia (Windows-1252) che non ha il carattere "${estraneo(text)}": usa un carattere semplice, oppure riscrivi tutto il file con write, che lo converte in UTF-8`);
  // Prima la copia, poi la scrittura: se il disco è pieno o si blocca a metà, il file di prima torna al suo posto.
  const base = fs.realpathSync(c.workspace), togli = c.snap?.(base, path.relative(base, full).replaceAll("\\", "/"), before, dati);
  try { fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, dati); }
  catch (e) { try { if (before && !fs.readFileSync(full).equals(before)) fs.writeFileSync(full, before); else if (!before) fs.rmSync(full, { force: true }); togli?.(); } catch {} throw e; }
  const bad = await syntax(full, text); return done + (bad ? pm`\nAttenzione, ora il file ha un errore di sintassi. ${bad}` : "");
}
/** Tra ciò che c'è e ciò che si aggiunge in fondo: una riga vuota nel codice e nei testi, nessuna dove ogni riga è un dato o la voce di un elenco. */
function stacco(rel: string, t: string, neu: string, eol: string): string {
  const righe = /\.(m?[jt]sx?|cjs|cts|mts|py|rb|go|rs|java|kt|swift|cs|c|h|cc|cpp|hpp|php|css|scss|less|html?|vue|svelte|ps1|psm1|sh|bat|sql|lua|r|dart|md|markdown|txt|tex)$/i.test(rel), voce = /^\s*([-*+|>]|\d+[.)])/, ultima = t.trimEnd().split("\n").at(-1)!;
  return righe && !(voce.test(neu) && voce.test(ultima)) && !(/^[ \t]/.test(neu) && !neu.includes("\n")) ? eol + eol : eol;
}
export async function runTool(name: string, a: any, c: Ctx): Promise<string> {
  const need = (k: string) => { if (typeof a?.[k] !== "string") throw new Error(pm`manca il parametro "${k}"`); return a[k] as string; };
  const known = toolsFor(c.workspace, true).map(t => t.function.name); if (!known.includes(name)) throw new Error(pm`strumento sconosciuto: ${name}. Disponibili: ${known.join(", ")}`);
  switch (name) {
    case "list": {
      const all = projectFiles(inside(c.workspace, ".")), g = typeof a?.pattern === "string" ? a.pattern.trim() : "", l = g && g !== "." ? all.filter(f => globOk(f, g)) : all;
      if (l.length <= 150) return clip(l.join("\n") || pm("nessun file"), c.maxChars);
      // Progetto grande: prima le cartelle, poi si scende dove serve.
      const dirs = new Map<string, number>(); for (const f of l) { const d = f.split("/").slice(0, -1).slice(0, 3).join("/") || "."; dirs.set(d, (dirs.get(d) || 0) + 1); }
      return clip(pm`${l.length} file in ${dirs.size} cartelle. Usa un pattern per vederli, per esempio src/**\n` + [...dirs].map(([d, n]) => `${d}/ (${n})`).join("\n"), c.maxChars);
    }
    case "search": return spread(await searchSafe(inside(c.workspace, "."), need("regex"), typeof a.glob === "string" ? a.glob : undefined, c.signal), Math.min(c.maxChars, c.focus ? 3500 : 8000)) || (() => {
      // La ricerca non apre PDF e documenti Office: senza dirlo, il modello conclude che il testo non c'è.
      const g = typeof a.glob === "string" ? a.glob : undefined, l = projectFiles(inside(c.workspace, ".")).filter(f => UFFICIO.test(f) && globOk(f, g));
      return pm("nessun risultato") + (l.length ? pm`. La ricerca non guarda dentro i PDF e i documenti Office: aprili con read. Qui ci sono: ${l.slice(0, 8).join(", ")}` + (l.length > 8 ? pm` e altri ${l.length - 8}` : "") : "");
    })();
    case "read": {
      const { full: p, note: corretto } = existing(c.workspace, need("path")); if (fs.statSync(p).size > (/\.pdf$/i.test(p) ? 100e6 : 30e6)) throw new Error(pm("file troppo grande")); const office = UFFICIO.test(p);
      const buf = fs.readFileSync(p); if (!office && !leggi(buf)) throw new Error(pm("file binario"));
      const doc = office ? await extract(p, buf, c.dico).catch(e => { throw e instanceof SoloImmagini ? new Error(e.message + pm(". L'utente può allegarlo, o nominarlo con @ nel messaggio: le pagine arrivano come immagini.")) : e; }) : undefined, note = corretto + (doc?.scansioni ? `[${DA_SCANSIONE()}]\n` : ""), lines = (doc ? numeriPagina(doc.text) : leggi(buf)!.testo).split(/\r?\n/); if (lines.length > 1 && !lines.at(-1)) lines.pop();
      // File lungo aperto senza dire da dove: sfogliarlo tutto riempirebbe la finestra. Si danno la struttura e le parti vicine alla domanda.
      const size = lines.reduce((s, l) => s + l.length + 1, 0), q = c.focus || c.ask;
      if (q && !a.from && size > (c.focus ? Math.min(7000, c.maxChars) : Math.max(12000, c.maxChars * 2.5))) { const t = focus(lines, q, c.focus ? Math.min(5500, c.maxChars) : c.maxChars); if (t) return note + t; }
      const from = Math.max(1, Math.trunc(Number(a.from)) || 1); if (from > lines.length) throw new Error(pm`il file ha solo ${lines.length} righe`); let out = "", i = from - 1;
      for (; i < lines.length; i++) { const l = (c.numbered ? `${i + 1}: ` : "") + lines[i]; if (out && out.length + l.length > c.maxChars) break; out += l.slice(0, c.maxChars) + "\n"; }
      return note + (from > 1 || i < lines.length ? pm`[righe ${from}-${i} di ${lines.length}${i < lines.length ? pm`; continua con from=${i + 1}${(lines.length - i) > (i - from + 1) * 3 ? pm(", ma per trovare un punto preciso usa search") : ""}` : ""}]\n` : "") + (out || pm("(file vuoto)"));
    }
    case "edit": {
      const { full, rel, note } = existing(c.workspace, need("path")), l = nonTesto(full) ? undefined : leggi(fs.readFileSync(full)); if (!l) throw new Error(pm`${rel} non è un file di testo: edit lo rovinerebbe. Per cambiarlo serve uno script o il suo programma`); const { testo: t, cod } = l;
      if (a.old === "" && need("new").trim()) { const eol = t.includes("\r\n") ? "\r\n" : "\n", neu = comeIlFile(t, a.new.replace(/\r/g, "").replace(/^(?:[ \t]*\n)+/, "").trimEnd()); return save(c, full, t.replace(/\s*$/, t.trim() ? stacco(rel, t, neu, eol) : "") + neu.replace(/\r?\n/g, eol) + eol, pm`${note}aggiunto in fondo a ${rel}`, cod); }
      const r = applyEdit(t, need("old"), need("new"), c.ask);
      if (r.how === "presente") return pm`${rel} contiene già questo testo (riga ${r.line}): nessuna modifica necessaria`;
      return save(c, full, r.text, pm`${note}modificato ${rel}, riga ${r.line}${r.how === "rientro" ? pm(" (rientro adattato al file)") : ""}`, cod);
    }
    case "write": { const full = inside(c.workspace, need("path")); if (nonTesto(full)) throw new Error(pm`un file ${path.extname(full)} non è testo: scritto così non si aprirebbe. Crealo con uno script, oppure usa un formato di testo`); return save(c, full, need("content"), pm`scritto ${a.path} (${need("content").split("\n").length} righe)`); }
    case "recall": { const id = Number(a.id) || undefined, q = typeof a.query === "string" && a.query.trim() ? a.query : undefined; if (!id && !q) throw new Error(pm('indica "id" oppure "query"')); return clip(c.recall?.(id, q) || pm("niente in archivio"), c.maxChars); }
    case "run": {
      const r = await avvia(sistema.comando(need("command")), inside(c.workspace, "."), 120000, c.signal);
      return clip(r.testo || pm("(nessun output)"), c.maxChars) + ({ tempo: pm("\n[interrotto dopo 120 s]"), utente: pm("\n[interrotto dall'utente]"), "": "" })[r.fermato] + (r.acceso ? pm("\n[il comando è finito e ha lasciato acceso un programma]") : "") + (r.codice ? pm`\n[codice di uscita ${r.codice}]` : "");
    }
    case "web_search": {
      const r = await web("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(need("query")), c.signal), h = r.body.toString("utf8"), out: string[] = [];
      for (const b of h.split(/class="result results_links/).slice(1)) { const l = /class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/s.exec(b); if (!l || /duckduckgo\.com\/y\.js/.test(l[1])) continue; const u = /uddg=([^&"]+)/.exec(l[1]); out.push(`${out.length + 1}. ${htmlText(l[2])}\n${u ? decodeURIComponent(u[1]) : l[1]}\n${htmlText(/class="result__snippet"[^>]*>(.*?)<\/a>/s.exec(b)?.[1] || "").slice(0, 220)}`); if (out.length >= 6) break; }
      if (!out.length) throw new Error(pm("la ricerca non ha dato risultati (il servizio può limitare le richieste automatiche)")); return out.join("\n\n");
    }
    case "web_read": { const r = await web(need("url"), c.signal), n = new URL(r.url).pathname; const t = /pdf/.test(r.type) ? numeriPagina((await extract("a.pdf", r.body, c.dico)).text) : /html/.test(r.type) ? htmlText(r.body.toString("utf8")) : /text|json|xml/.test(r.type) ? r.body.toString("utf8") : (await extract(n, r.body)).text; return clip(t, c.maxChars); }
  }
  throw new Error(pm`strumento sconosciuto: ${name}`);
}
