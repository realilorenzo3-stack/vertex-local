// Strumenti: pochi, con descrizioni corte. Entrano nel contesto solo se la chat ha una cartella o il web attivi.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import dns from "node:dns/promises";
import net from "node:net";
import { ambiente, sistema } from "./sistema/index.ts";
import { extract, focus, htmlText } from "./docs.ts";
import { applyEdit, syntax } from "./edit.ts";
import { agente, agenti } from "./agenti.ts";
import { attivi, mcpTools } from "./mcp.ts";
import { globOk, projectFiles, searchSafe, spread } from "./search.ts";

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
/** Affidare un lavoro intero a un aiutante con il contesto vuoto. Entra solo nelle chat in cui lo si attiva. */
const delegate = (workspace: string, permessi: string[]) => fn("delegate", `Give one self-contained job to a helper that starts with an empty context and can use the same tools. Describe the job completely: files, goal, how to check. Only its report comes back. agent (optional): ${agenti(workspace).filter(a => (a.da !== "progetto" || a.descrizione) && (!a.strumenti?.length || a.strumenti.some(n => n !== "explore" && n !== "recall" && permessi.includes(n)))).slice(0, 12).map(a => a.id.replace("progetto:", "")).join(", ")}`, { task: "string", agent: "string" }, ["task"]);
export interface Kit { workspace: string; web: number | boolean; agent?: string; mcp?: string; team?: number | boolean; /** Per un aiutante: gli strumenti della chat da cui parte. Non può averne altri. */ permessi?: string[] }
/** Gli strumenti di una chat: quelli di base, ridotti a quelli dell'agente scelto, più quelli esterni che l'utente ha attivato. */
export function toolsOf(c: Kit, aiutante = false): any[] {
  const a = agente(c.agent || "", c.workspace), vuole = a?.strumenti, web = !!c.web || !!vuole?.some(n => n.startsWith("web_")), nomi = (l: any[]) => l.map(t => t.function.name as string);
  let l: any[] = toolsFor(c.workspace, web); if (vuole) l = l.filter(t => vuole.includes(t.function.name)); if (aiutante) l = l.filter(t => t.function.name !== "recall" && t.function.name !== "explore");
  if (c.permessi) l = l.filter(t => c.permessi!.includes(t.function.name)); if (c.workspace && c.team && !aiutante) l.push(delegate(c.workspace, nomi(l))); return vuole && !vuole.length ? l : [...l, ...mcpTools(attivi(c))];
}
/** Chiave per ciò che il template aggiunge a questi strumenti. */
export const pesoDi = (tools: any[]) => tools.length ? JSON.stringify(tools).length : 0;
export const NEEDS_OK = new Set(["edit", "write", "run"]);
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
  if (path.sep === "\\" && full.startsWith("\\\\") && !sotto(base) && !sotto(path.resolve(root))) throw new Error("percorso fuori dalla cartella di lavoro");
  let probe = full; const rest: string[] = [];
  while (!fs.existsSync(probe)) { rest.unshift(path.basename(probe)); const up = path.dirname(probe); if (up === probe) break; probe = up; }
  const real = path.join(fs.realpathSync(probe), ...rest), rel = path.relative(base, real);
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) throw new Error("percorso fuori dalla cartella di lavoro");
  if (/:/.test(rel)) throw new Error("percorso non valido");
  return real;
}
/** Un file che esiste davvero. Se il percorso è sbagliato ma il nome è unico nel progetto, usa quello. */
export function existing(root: string, p: string): { full: string; rel: string; note: string } {
  const full = inside(root, p), base = fs.realpathSync(root), rel = (f: string) => path.relative(base, f).replaceAll("\\", "/");
  if (fs.existsSync(full)) { if (fs.statSync(full).isDirectory()) throw new Error(`${p} è una cartella: usa list con pattern ${rel(full) || "."}/**`); return { full, rel: rel(full), note: "" }; }
  const all = projectFiles(base), name = path.basename(p.replaceAll("\\", "/")).toLowerCase(), same = all.filter(f => path.basename(f).toLowerCase() === name);
  if (same.length === 1) return { full: inside(root, same[0]), rel: same[0], note: `[percorso corretto: ${same[0]}]\n` };
  const stem = name.replace(/\.\w+$/, ""), near = same.length ? same : all.filter(f => { const b = path.basename(f).toLowerCase().replace(/\.\w+$/, ""); return stem.length > 2 && (b.includes(stem) || stem.includes(b) && b.length > 2); });
  throw new Error(`il file ${p} non esiste` + (near.length ? `. Forse: ${near.slice(0, 6).join(", ")}` : ": usa list o search per trovarlo"));
}

/** Taglia l'uscita tenendo inizio e fine: gli errori dei comandi stanno quasi sempre in fondo. */
export function clip(s: string, max: number, hint = ""): string {
  if (s.length <= max) return s; const a = Math.floor(max * 0.4), b = max - a;
  return s.slice(0, a) + `\n[… ${s.length - max} caratteri omessi${hint}]\n` + s.slice(-b);
}

const privateIp = (ip: string) => { const v = ip.toLowerCase().replace(/^::ffff:/, ""); return net.isIPv4(v) ? /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(v + ".") || +v.split(".")[0] >= 224 : !/^[23]/.test(v); };
async function web(url: string, signal?: AbortSignal): Promise<{ type: string; body: Buffer; url: string }> {
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw new Error("solo indirizzi http e https");
    const addrs = await dns.lookup(u.hostname.replace(/^\[|\]$/g, ""), { all: true }); if (addrs.some(a => privateIp(a.address))) throw new Error("gli indirizzi della rete locale sono bloccati");
    const r = await fetch(u, { redirect: "manual", headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "accept-language": "it,en;q=0.7" }, signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = new URL(r.headers.get("location")!, u).href; await r.body?.cancel(); continue; }
    if (!r.ok) throw new Error("il sito ha risposto " + r.status);
    const parts: Uint8Array[] = []; let n = 0; for await (const c of r.body as any) { parts.push(c); if ((n += c.length) > 8e6) break; }
    return { type: r.headers.get("content-type") || "", body: Buffer.concat(parts), url: u.href };
  }
  throw new Error("troppi reindirizzamenti");
}

export interface Ctx {
  workspace: string; maxChars: number; signal?: AbortSignal;
  numbered?: boolean;                                                  // righe numerate: nelle esplorazioni servono per citare file:riga
  ask?: string;                                                        // la domanda dell'utente
  focus?: string;                                                      // cosa si sta cercando: i file lunghi si leggono per parti pertinenti
  snap?: (root: string, rel: string, before: Buffer | null, after: string) => void; // copia prima di ogni modifica
  recall?: (id: number | undefined, query: string | undefined) => string;
}
const BOM = "\ufeff";
/** PowerShell aggiunge un segno invisibile in testa ai file UTF-8, che rompe JSON e script: si toglie, se prima non c'era. */
export function dropBom(full: string, before: Buffer | null, after: string): string {
  if (!after.startsWith(BOM) || /\.(ps1|psm1|csv)$/i.test(full) || before?.subarray(0, 3).equals(Buffer.from(BOM))) return after;
  fs.writeFileSync(full, after.slice(1)); return after.slice(1);
}
/** Scrive un file tenendone la copia precedente, poi controlla la sintassi. */
async function save(c: Ctx, full: string, text: string, done: string): Promise<string> {
  const before = fs.existsSync(full) ? fs.readFileSync(full) : null; if (/\.psm?1$/i.test(full) && /[^\x00-\x7f]/.test(text) && !text.startsWith(BOM)) text = BOM + text; // senza, PowerShell legge male gli accenti
  fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text);
  c.snap?.(fs.realpathSync(c.workspace), path.relative(fs.realpathSync(c.workspace), full).replaceAll("\\", "/"), before, text);
  const bad = await syntax(full, text); return done + (bad ? `\nAttenzione, ora il file ha un errore di sintassi. ${bad}` : "");
}
export async function runTool(name: string, a: any, c: Ctx): Promise<string> {
  const need = (k: string) => { if (typeof a?.[k] !== "string") throw new Error(`manca il parametro "${k}"`); return a[k] as string; };
  const known = toolsFor(c.workspace, true).map(t => t.function.name); if (!known.includes(name)) throw new Error(`strumento sconosciuto: ${name}. Disponibili: ${known.join(", ")}`);
  switch (name) {
    case "list": {
      const all = projectFiles(inside(c.workspace, ".")), g = typeof a?.pattern === "string" ? a.pattern.trim() : "", l = g && g !== "." ? all.filter(f => globOk(f, g)) : all;
      if (l.length <= 150) return clip(l.join("\n") || "nessun file", c.maxChars);
      // Progetto grande: prima le cartelle, poi si scende dove serve.
      const dirs = new Map<string, number>(); for (const f of l) { const d = f.split("/").slice(0, -1).slice(0, 3).join("/") || "."; dirs.set(d, (dirs.get(d) || 0) + 1); }
      return clip(`${l.length} file in ${dirs.size} cartelle. Usa un pattern per vederli, per esempio src/**\n` + [...dirs].map(([d, n]) => `${d}/ (${n})`).join("\n"), c.maxChars);
    }
    case "search": return spread(await searchSafe(inside(c.workspace, "."), need("regex"), typeof a.glob === "string" ? a.glob : undefined, c.signal), Math.min(c.maxChars, c.focus ? 3500 : 8000)) || "nessun risultato";
    case "read": {
      const { full: p, note } = existing(c.workspace, need("path")); if (fs.statSync(p).size > 30e6) throw new Error("file troppo grande"); const office = /\.(pdf|docx|xlsx|pptx)$/i.test(p);
      const buf = fs.readFileSync(p); if (!office && buf.subarray(0, 4000).includes(0)) throw new Error("file binario");
      const lines = (office ? (await extract(p, buf)).text : buf.toString("utf8")).split(/\r?\n/); if (lines.length > 1 && !lines.at(-1)) lines.pop();
      // File lungo aperto senza dire da dove: sfogliarlo tutto riempirebbe la finestra. Si danno la struttura e le parti vicine alla domanda.
      const size = lines.reduce((s, l) => s + l.length + 1, 0), q = c.focus || c.ask;
      if (q && !a.from && size > (c.focus ? Math.min(7000, c.maxChars) : Math.max(12000, c.maxChars * 2.5))) { const t = focus(lines, q, c.focus ? Math.min(5500, c.maxChars) : c.maxChars); if (t) return note + t; }
      const from = Math.max(1, Math.trunc(Number(a.from)) || 1); if (from > lines.length) throw new Error(`il file ha solo ${lines.length} righe`); let out = "", i = from - 1;
      for (; i < lines.length; i++) { const l = (c.numbered ? `${i + 1}: ` : "") + lines[i]; if (out && out.length + l.length > c.maxChars) break; out += l.slice(0, c.maxChars) + "\n"; }
      return note + (from > 1 || i < lines.length ? `[righe ${from}-${i} di ${lines.length}${i < lines.length ? `; continua con from=${i + 1}${(lines.length - i) > (i - from + 1) * 3 ? ", ma per trovare un punto preciso usa search" : ""}` : ""}]\n` : "") + (out || "(file vuoto)");
    }
    case "edit": {
      const { full, rel, note } = existing(c.workspace, need("path")), t = fs.readFileSync(full, "utf8");
      if (a.old === "" && need("new").trim()) { const eol = t.includes("\r\n") ? "\r\n" : "\n"; return save(c, full, t.replace(/\s*$/, t.trim() ? eol + eol : "") + a.new.trim().replace(/\r?\n/g, eol) + eol, `${note}aggiunto in fondo a ${rel}`); }
      const r = applyEdit(t, need("old"), need("new"));
      if (r.how === "presente") return `${rel} contiene già questo testo (riga ${r.line}): nessuna modifica necessaria`;
      return save(c, full, r.text, `${note}modificato ${rel}, riga ${r.line}${r.how === "rientro" ? " (rientro adattato al file)" : ""}`);
    }
    case "write": { const full = inside(c.workspace, need("path")); return save(c, full, need("content"), `scritto ${a.path} (${need("content").split("\n").length} righe)`); }
    case "recall": { const id = Number(a.id) || undefined, q = typeof a.query === "string" && a.query.trim() ? a.query : undefined; if (!id && !q) throw new Error('indica "id" oppure "query"'); return clip(c.recall?.(id, q) || "niente in archivio", c.maxChars); }
    case "run": return await new Promise((ok, no) => {
      const p = spawn(...sistema.comando(need("command")), { cwd: inside(c.workspace, "."), env: ambiente(), windowsHide: true, detached: sistema.gruppo, stdio: ["ignore", "pipe", "pipe"] });
      let out = ""; const add = (d: Buffer) => { out += d; if (out.length > 4e5) out = out.slice(0, 5e4) + out.slice(-2e5); }; p.stdout.on("data", add); p.stderr.on("data", add);
      let note = ""; const stop = (why: string) => { note = why; if (p.pid) sistema.chiudi(p.pid); };
      const t = setTimeout(() => stop("\n[interrotto dopo 120 s]"), 120000), ab = () => stop("\n[interrotto dall'utente]"); c.signal?.addEventListener("abort", ab, { once: true });
      p.on("error", no); p.on("close", code => { clearTimeout(t); c.signal?.removeEventListener("abort", ab); ok(clip(out.trim() || "(nessun output)", c.maxChars) + note + (code ? `\n[codice di uscita ${code}]` : "")); });
    });
    case "web_search": {
      const r = await web("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(need("query")), c.signal), h = r.body.toString("utf8"), out: string[] = [];
      for (const b of h.split(/class="result results_links/).slice(1)) { const l = /class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/s.exec(b); if (!l || /duckduckgo\.com\/y\.js/.test(l[1])) continue; const u = /uddg=([^&"]+)/.exec(l[1]); out.push(`${out.length + 1}. ${htmlText(l[2])}\n${u ? decodeURIComponent(u[1]) : l[1]}\n${htmlText(/class="result__snippet"[^>]*>(.*?)<\/a>/s.exec(b)?.[1] || "").slice(0, 220)}`); if (out.length >= 6) break; }
      if (!out.length) throw new Error("la ricerca non ha dato risultati (il servizio può limitare le richieste automatiche)"); return out.join("\n\n");
    }
    case "web_read": { const r = await web(need("url"), c.signal), n = new URL(r.url).pathname; const t = /pdf/.test(r.type) ? (await extract("a.pdf", r.body)).text : /html/.test(r.type) ? htmlText(r.body.toString("utf8")) : /text|json|xml/.test(r.type) ? r.body.toString("utf8") : (await extract(n, r.body)).text; return clip(t, c.maxChars); }
  }
  throw new Error("strumento sconosciuto: " + name);
}
