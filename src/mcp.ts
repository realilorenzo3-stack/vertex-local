// Server MCP: strumenti di altri programmi (browser, GitHub, database…).
//
// Il problema di MCP è il contesto: un solo server può descrivere decine di strumenti e occupare migliaia di token in ogni richiesta. Qui:
//  1. Un server entra nel contesto solo nelle chat in cui lo si attiva.
//  2. Le descrizioni si accorciano: restano nomi, tipi e parametri obbligatori.
//  3. Finché gli strumenti attivi stanno in DIRETTI caratteri entrano per intero. Oltre, entra solo l'elenco dei nomi:
//     il modello chiede le istruzioni di uno strumento quando gli serve (mcp_find) e poi lo usa (mcp_call).
//  4. L'elenco è salvato su disco: il testo inviato non cambia da una volta all'altra e il server si avvia solo quando serve davvero.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { DIRS, loadSettings, type Mcp } from "./config.ts";
import { sistema } from "./sistema/index.ts";
import { NOME } from "./nome.ts";
import { pm, tr } from "./lingua.ts";

export interface McpTool { name: string; description: string; inputSchema: any }
export interface McpState { name: string; state: "spento" | "avvio" | "pronto" | "errore"; error?: string; tools: McpTool[]; at: number }
const DIRETTI = 4500, FILE = path.join(DIRS.data, "mcp.json"), VERSIONE = "2025-11-25", MODERNA = "2026-07-28", FERMO = 10 * 60000;

// ---- elenco degli strumenti, conservato su disco ----
let memo: Record<string, { conf: string; at: number; tools: McpTool[] }> | undefined;
const noti = (): Record<string, { conf: string; at: number; tools: McpTool[] }> => memo ??= (() => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; } })();
const firma = (m: Mcp) => crypto.createHash("sha1").update(JSON.stringify([m.command, m.args, m.url])).digest("hex");
function ricorda(name: string, m: Mcp, tools: McpTool[]) { noti()[name] = { conf: firma(m), at: Date.now(), tools }; fs.writeFileSync(FILE, JSON.stringify(memo)); }

// ---- forma compatta ----
/** Prima frase, corta. */
const breve = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(), f = /^.{12,}?[.!?](?=\s|$)/.exec(t)?.[0] || t; return f.length > n ? f.slice(0, n - 1).trimEnd() + "…" : f; };
/** Toglie dallo schema ciò che non serve per compilare i parametri. */
export function compatta(s: any, livello = 0): any {
  if (Array.isArray(s)) return s.map(x => compatta(x, livello)); if (!s || typeof s !== "object") return s; const out: any = {};
  for (const [k, v] of Object.entries<any>(s)) {
    if (["$schema", "$id", "title", "examples", "default", "additionalProperties", "format", "minLength", "maxLength", "pattern", "x-mcp-header"].includes(k)) continue;
    if (k === "description") { const d = breve(v, livello > 1 ? 50 : 90); if (d) out[k] = d; }
    else if (k === "properties") out[k] = Object.fromEntries(Object.entries<any>(v || {}).map(([n, x]) => [n, compatta(x, livello + 1)]));
    else out[k] = k === "enum" || k === "required" || k === "const" ? v : compatta(v, livello + 1);
  } return out;
}
const slug = (s: string) => s.replace(/[^\w-]+/g, "_").slice(0, 30), fn = (name: string, description: string, parameters: any) => ({ type: "function", function: { name, description, parameters } });
/** I nomi degli strumenti di Vertex. Una connessione non può prenderli: ciò che il modello chiede a "read" o "write" non deve mai finire a un altro programma. */
const INTERNI = new Set(["list", "search", "read", "edit", "write", "run", "web_search", "web_read", "explore", "recall", "delegate", "mcp_find", "mcp_call"]);
const suo = (server: string, t: McpTool) => { const n = `${slug(server)}_${slug(t.name)}`.slice(0, 64); return INTERNI.has(n) ? "ext_" + n : n; };
const intero = (server: string, t: McpTool) => fn(suo(server, t), breve(t.description, 140), { type: "object", properties: {}, ...compatta(t.inputSchema || {}) });
export const attivi = (c: { mcp?: string }): string[] => { if (!c.mcp || c.mcp === "[]") return []; try { const l = JSON.parse(c.mcp || "[]"), s = loadSettings().mcp; return l.filter((x: any) => typeof x === "string" && s[x]); } catch { return []; } };
const accesi = (name: string) => { const off = new Set(loadSettings().mcp[name]?.off || []); return (noti()[name]?.tools || []).filter(t => !off.has(t.name)); };

/** Ciò che entra nel contesto per i server attivi in questa chat. */
export function mcpTools(names: string[]): any[] {
  if (!names.length) return []; const tutti = names.map(n => ({ n, t: accesi(n).map(x => intero(n, x)) })).filter(x => x.t.length), peso = (l: any[]) => JSON.stringify(l).length;
  if (peso(tutti.flatMap(x => x.t)) <= DIRETTI) return tutti.flatMap(x => x.t);
  // Entrano per intero i server piccoli, finché c'è posto. Degli altri si danno i nomi.
  const out: any[] = [], lontani: typeof tutti = []; let resta = DIRETTI * .6; for (const x of [...tutti].sort((a, b) => peso(a.t) - peso(b.t))) { const p = peso(x.t); if (p <= resta) { resta -= p; out.push(...x.t); } else lontani.push(x); }
  out.push(fn("mcp_find", `Get the instructions of external tools before using them. Tools: ${lontani.map(x => x.t.map(t => t.function.name).join(", ")).join(", ")}`, { type: "object", properties: { names: { type: "string", description: "tool names, or words to search" } }, required: ["names"] }),
    fn("mcp_call", "Use an external tool, after mcp_find", { type: "object", properties: { name: { type: "string" }, arguments: { type: "object" } }, required: ["name", "arguments"] }));
  return out;
}
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Dal nome visto dal modello al server e allo strumento veri. */
function trova(name: string, names: string[]): { server: string; tool: McpTool } | undefined {
  const tutti = names.flatMap(n => accesi(n).map(tool => ({ server: n, tool, id: intero(n, tool).function.name }))), k = norm(name);
  return tutti.find(x => x.id === name) || tutti.find(x => norm(x.id) === k) || (l => l.length === 1 ? l[0] : undefined)(tutti.filter(x => norm(x.tool.name) === k));
}
export function cerca(q: string, names: string[]): string {
  const tutti = names.flatMap(n => accesi(n).map(t => intero(n, t).function)), voluti = q.split(/[\s,;]+/).map(norm).filter(Boolean);
  const punti = (f: any) => voluti.reduce((s, w) => s + (norm(f.name) === w ? 100 : norm(f.name).endsWith(w) ? 20 : norm(f.name).includes(w) ? 5 : w.length > 3 && norm(f.description).includes(w) ? 1 : 0), 0);
  const l = tutti.map(f => ({ f, p: punti(f) })).filter(x => x.p > 0).sort((a, b) => b.p - a.p), esatti = l.filter(x => x.p >= 100), scelti = (esatti.length ? esatti : l).slice(0, 6);
  return scelti.length ? scelti.map(({ f }) => `${f.name}: ${f.description}\n${JSON.stringify(f.parameters)}`).join("\n\n") + "\n\n" + pm("Usali con mcp_call.") : pm`nessuno strumento per "${q}". Ci sono: ${tutti.map(f => f.name).join(", ")}`;
}
/** Che cosa farebbe davvero questa chiamata: serve per chiedere conferma. undefined se non riguarda MCP. */
export function mcpCall(name: string, args: any, names: string[]): { server: string; tool: string; args: any } | undefined {
  if (!names.length || (INTERNI.has(name) && name !== "mcp_call")) return undefined; let a = args, n = name;
  if (name === "mcp_call") { n = String(args?.name || ""); a = args?.arguments ?? {}; if (typeof a === "string") try { a = JSON.parse(a || "{}"); } catch { throw new Error(pm('"arguments" deve essere un oggetto JSON')); } }
  const t = trova(n, names); if (!t) { if (name === "mcp_call") throw new Error(pm`strumento sconosciuto: ${n || pm("(senza nome)")}. Cercalo con mcp_find`); return undefined; }
  const manca = (t.tool.inputSchema?.required || []).filter((k: string) => a?.[k] === undefined); if (manca.length) throw new Error(pm`mancano i parametri: ${manca.join(", ")}. Istruzioni:\n${cerca(intero(t.server, t.tool).function.name, names)}`);
  return { server: t.server, tool: t.tool.name, args: a ?? {} };
}

// ---- collegamenti ----
class Rotto extends Error { code?: number; constructor(m: string, code?: number) { super(m); this.code = code; } }
type Manda = (method: string, params?: any, o?: { notifica?: boolean; signal?: AbortSignal; attesa?: number }) => Promise<any>;
interface Filo { manda: Manda; chiudi(): void; vivo(): boolean; moderno: boolean }
/** Ai programmi esterni si passa solo ciò che serve per partire, non tutte le variabili dell'utente, dove possono esserci chiavi. */
const ambiente = (extra: Record<string, string> = {}) => ({ ...Object.fromEntries(["PATH", "Path", "PATHEXT", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "ProgramFiles(x86)", "SYSTEMROOT", "SystemRoot", "SYSTEMDRIVE", "COMSPEC", "TEMP", "TMP", "TMPDIR", "USER", "USERNAME", "LOGNAME", "SHELL", "LANG", "TERM", "PROCESSOR_ARCHITECTURE"].filter(k => process.env[k]).map(k => [k, process.env[k]!])), ...extra });
const chi = () => ({ name: NOME, version: "1" }), META = () => ({ "io.modelcontextprotocol/protocolVersion": MODERNA, "io.modelcontextprotocol/clientCapabilities": {}, "io.modelcontextprotocol/clientInfo": chi() });

function processo(m: Mcp, cwd: string): Filo {
  const [exe, args, pronti] = sistema.programma(m.command!, m.args || []), p: ChildProcess = spawn(exe, args, { cwd, env: ambiente(m.env), windowsHide: true, detached: sistema.gruppo, stdio: ["pipe", "pipe", "pipe"], windowsVerbatimArguments: pronti });
  let id = 0, buf = "", err = "", morto = ""; const attese = new Map<number, { ok: (x: any) => void; no: (e: Error) => void }>(), scrivi = (x: any) => { if (p.stdin!.writable) p.stdin!.write(JSON.stringify(x) + "\n"); };
  const fine = (m: string) => { morto ||= m; for (const a of attese.values()) a.no(new Rotto(morto)); attese.clear(); };
  p.on("error", e => fine((e as any).code === "ENOENT" ? pm`programma non trovato: ${m.command}` : e.message)); p.on("exit", c => fine(pm`il server si è chiuso${c ? pm` (codice ${c})` : ""}${err.trim() ? ": " + err.trim().split(/\r?\n/).slice(-3).join(" ").slice(-300) : ""}`));
  p.stderr!.setEncoding("utf8").on("data", d => { err = (err + d).slice(-4000); }); p.stdin!.on("error", () => {});
  p.stdout!.setEncoding("utf8").on("data", d => {
    buf += d; if (buf.length > 2e7) buf = ""; let i; while ((i = buf.indexOf("\n")) >= 0) {
      let j: any; try { j = JSON.parse(buf.slice(0, i)); } catch { j = null; } buf = buf.slice(i + 1); if (!j) continue;
      if (j.method && j.id !== undefined) scrivi(j.method === "ping" ? { jsonrpc: "2.0", id: j.id, result: {} } : { jsonrpc: "2.0", id: j.id, error: { code: -32601, message: "Method not found" } });
      else if (attese.has(j.id)) { const a = attese.get(j.id)!; attese.delete(j.id); j.error ? a.no(new Rotto(String(j.error.message || "errore"), j.error.code)) : a.ok(j.result); }
    }
  });
  const filo: Filo = { moderno: false, vivo: () => !morto, chiudi: () => { fine("chiuso"); try { p.stdin!.end(); } catch {} setTimeout(() => { if (p.exitCode === null && p.pid) sistema.chiudi(p.pid); }, 800); },
    manda: (method, params = {}, o = {}) => {
      if (morto) return Promise.reject(new Rotto(morto)); const pr = filo.moderno ? { ...params, _meta: { ...META(), ...params._meta } } : params; if (o.notifica) { scrivi({ jsonrpc: "2.0", method, params: pr }); return Promise.resolve(); }
      return new Promise((ok, no) => {
        const n = ++id, fuori = (e: Error) => { attese.delete(n); no(e); }, t = setTimeout(() => fuori(new Rotto(pm("il server non risponde"))), o.attesa || 60000), ab = () => { scrivi({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: n } }); fuori(new Error(pm("interrotto dall'utente"))); };
        const via = () => { clearTimeout(t); o.signal?.removeEventListener("abort", ab); }; attese.set(n, { ok: x => { via(); ok(x); }, no: e => { via(); no(e); } }); o.signal?.addEventListener("abort", ab, { once: true }); scrivi({ jsonrpc: "2.0", id: n, method, params: pr });
      });
    } }; return filo;
}

function rete(m: Mcp): Filo {
  let id = 0, sessione = "", versione = ""; const filo: Filo = { moderno: false, vivo: () => true, chiudi: () => { if (sessione) fetch(m.url!, { method: "DELETE", headers: { ...m.headers, "mcp-session-id": sessione }, signal: AbortSignal.timeout(2000) }).catch(() => {}); },
    manda: async (method, params = {}, o = {}) => {
      const pr = filo.moderno ? { ...params, _meta: { ...META(), ...params._meta } } : params, n = ++id, h: Record<string, string> = { ...m.headers, "content-type": "application/json", accept: "application/json, text/event-stream" };
      if (sessione) h["mcp-session-id"] = sessione; if (filo.moderno) { h["mcp-protocol-version"] = MODERNA; h["mcp-method"] = method; if (params.name) h["mcp-name"] = params.name; } else if (versione) h["mcp-protocol-version"] = versione;
      const r = await fetch(m.url!, { method: "POST", headers: h, body: JSON.stringify({ jsonrpc: "2.0", ...(o.notifica ? {} : { id: n }), method, params: pr }), signal: AbortSignal.any([AbortSignal.timeout(o.attesa || 60000), ...(o.signal ? [o.signal] : [])]) }).catch(e => { if (o.signal?.aborted) throw new Error(pm("interrotto dall'utente")); throw new Rotto(pm`non risponde: ${(e as any).cause?.message || e.message}`); });
      sessione = r.headers.get("mcp-session-id") || sessione; if (o.notifica) { await r.body?.cancel(); return; }
      const leggi = (t: string) => { try { const j = JSON.parse(t); for (const x of Array.isArray(j) ? j : [j]) if (x.id === n || (x.error && x.id == null)) return x; } catch {} return undefined; }; let j: any;
      if (/event-stream/.test(r.headers.get("content-type") || "")) { let b = ""; const dec = new TextDecoder(); for await (const c of r.body as any) { b += dec.decode(c, { stream: true }); let i; while (!j && (i = b.search(/\r?\n\r?\n/)) >= 0) { j = leggi(b.slice(0, i).split(/\r?\n/).filter(l => l.startsWith("data:")).map(l => l.slice(5).trimStart()).join("\n")); b = b.slice(i).replace(/^(\r?\n){2}/, ""); } if (j) break; } }
      else j = leggi(await r.text());
      if (j?.error) throw new Rotto(String(j.error.message || "errore"), j.error.code); if (!r.ok) throw new Rotto(r.status === 401 || r.status === 403 ? pm("accesso negato: serve una chiave valida nelle intestazioni") : pm`ha risposto ${r.status}`, r.status); if (!j) throw new Rotto(pm("risposta vuota"));
      if (method === "initialize") versione = j.result?.protocolVersion || VERSIONE; return j.result;
    } }; return filo;
}

interface Aperto { filo: Filo; conf: string; usato: number; t?: NodeJS.Timeout }
const aperti = new Map<string, Promise<Aperto>>(), stati = new Map<string, { state: McpState["state"]; error?: string }>();
/** Apre il collegamento, o riusa quello aperto. Prima si prova il saluto usato da quasi tutti i server; chi segue la versione 2026 lo rifiuta e si passa a quella. */
function apri(name: string): Promise<Aperto> {
  const m = loadSettings().mcp[name]; if (!m) throw new Error(pm`il server ${name} non è configurato`); const conf = JSON.stringify(m), pronto = aperti.get(name);
  const nuovo = async (): Promise<Aperto> => {
    stati.set(name, { state: "avvio" }); const filo = m.url ? rete(m) : processo(m, DIRS.data);
    try {
      // Il primo avvio con npx scarica il programma: può richiedere tempo.
      try { await filo.manda("initialize", { protocolVersion: VERSIONE, capabilities: {}, clientInfo: chi() }, { attesa: 90000 }); await filo.manda("notifications/initialized", {}, { notifica: true }); }
      catch (e) { if (!filo.vivo() || !(e instanceof Rotto) || e.code === undefined || e.code === 401 || e.code === 403) throw e; filo.moderno = true; await filo.manda("server/discover", {}, { attesa: 20000 }); }
      const tools: McpTool[] = []; let cursor: string | undefined, giri = 0; do { const r = await filo.manda("tools/list", cursor ? { cursor } : {}); for (const t of r?.tools || []) if (typeof t?.name === "string") tools.push({ name: t.name, description: String(t.description || t.title || ""), inputSchema: t.inputSchema || { type: "object" } }); cursor = r?.nextCursor; } while (cursor && ++giri < 20);
      ricorda(name, m, tools); stati.set(name, { state: "pronto" }); return { filo, conf, usato: Date.now() };
    } catch (e) { filo.chiudi(); aperti.delete(name); stati.set(name, { state: "errore", error: (e as Error).message }); throw new Error(`${name}: ${(e as Error).message}`); }
  };
  const p = (async () => { if (pronto) { const a = await pronto.catch(() => undefined); if (a && a.conf === conf && a.filo.vivo()) return a; a?.filo.chiudi(); } return nuovo(); })(); aperti.set(name, p); p.catch(() => {}); return p;
}
/** Un server fermo da 10 minuti si chiude: la memoria serve al modello. */
function riposa(name: string, a: Aperto) { a.usato = Date.now(); clearTimeout(a.t); a.t = setTimeout(() => { a.filo.chiudi(); aperti.delete(name); stati.set(name, { state: "spento" }); }, FERMO); a.t.unref(); }

export async function usaMcp(server: string, tool: string, args: any, signal?: AbortSignal): Promise<{ text: string; error: boolean }> {
  let a = await apri(server), r: any; const chiedi = () => a.filo.manda("tools/call", { name: tool, arguments: args }, { signal, attesa: 180000 });
  try { r = await chiedi(); } catch (e) { if (signal?.aborted || (a.filo.vivo() && (e as Rotto).code !== 404)) throw e; a.filo.chiudi(); aperti.delete(server); a = await apri(server); r = await chiedi(); } // sessione scaduta o programma chiuso: un nuovo tentativo
  riposa(server, a); if (r?.resultType && r.resultType !== "complete") throw new Error(pm("lo strumento chiede dati in più, e questo non è ancora possibile qui"));
  const parti = (r?.content || []).map((c: any) => c.type === "text" ? c.text : c.type === "resource" ? c.resource?.text || pm`[risorsa ${c.resource?.uri}]` : c.type === "resource_link" ? `[${c.name || pm("risorsa")}: ${c.uri}]` : c.type === "image" ? pm("[immagine non mostrata al modello]") : pm`[contenuto ${c.type}]`);
  return { text: parti.join("\n").trim() || (r?.structuredContent !== undefined ? JSON.stringify(r.structuredContent) : pm("(nessun risultato)")), error: r?.isError === true };
}
/** Si collega adesso e aggiorna l'elenco degli strumenti. */
export async function provaMcp(name: string): Promise<McpState> { const v = await aperti.get(name)?.catch(() => undefined); v?.filo.chiudi(); aperti.delete(name); riposa(name, await apri(name)); return statoMcp().find(x => x.name === name)!; }
/** Prima di una risposta: chi è acceso ma non ha ancora detto quali strumenti ha viene collegato adesso. Senza, il modello non li vedrebbe e nessuno se ne accorgerebbe. */
export async function collegaMcp(names: string[], su: (n: string) => void = () => {}): Promise<void> {
  await Promise.all(statoMcp().filter(x => names.includes(x.name) && !x.at).map(async x => { su(x.name); try { await provaMcp(x.name); } catch (e) { throw new Error(tr`La connessione “${x.name}” non parte: ${(e as Error).message} Spegnila in questa chat, oppure controllala nella pagina Connessioni.`); } }));
}
export function statoMcp(): McpState[] { return Object.entries(loadSettings().mcp).map(([name, m]) => { const n = noti()[name], ok = n && n.conf === firma(m); return { name, ...(stati.get(name) || { state: "spento" as const }), tools: ok ? n.tools : [], at: ok ? n.at : 0 }; }); }
export function chiudiMcp() { for (const p of aperti.values()) p.then(a => a.filo.chiudi(), () => {}); aperti.clear(); }
/** Caratteri che un server aggiunge a ogni richiesta, se è l'unico attivo. */
export const pesoMcp = (name: string) => JSON.stringify(mcpTools([name])).length;
