// Percorsi e impostazioni. I dati pesanti stanno fuori dal progetto: %LOCALAPPDATA%\Vertex su Windows, ~/Library/Application Support/Vertex su Mac.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { sistema } from "./sistema/index.ts";
import { impostaLingua } from "./lingua.ts";
import { trasloca } from "./trasloco.ts";

let delSistema: string | undefined; const linguaSistema = () => delSistema ??= /^it\b/i.test(sistema.lingua()) ? "it" : "en";
export const HOME = os.homedir();
export const DATA = process.env.VERTEX_DATA || sistema.dati;
// Le impostazioni non si sono ancora lette: se il trasloco non riesce, il motivo si dice nella lingua del computer.
if (!process.env.VERTEX_DATA) { impostaLingua(process.env.VERTEX_LINGUA || linguaSistema()); trasloca(path.join(path.dirname(DATA), "Nocciolo"), DATA); }
export const DIRS = {
  data: DATA,
  engine: path.join(DATA, "engine"),
  kv: path.join(DATA, "kv"),
  files: path.join(DATA, "files"),
  logs: path.join(DATA, "logs"),
  models: path.join(DATA, "models"),
};
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });

/** Una riga nel registro. Se non si può scrivere (disco pieno) si va avanti lo stesso: il registro non deve fermare una chat. */
export const registra = (x: string): void => { try { fs.appendFileSync(path.join(DIRS.logs, "vertex.log"), new Date().toISOString() + " " + x + "\n"); } catch {} };

/** Un file di modello scelto dall'utente, e quando l'ha scelto. */
export interface Aggiunto { path: string; da: number }
export type Effort = "minimo" | "normale" | "alto";
/** Un server compatibile con OpenAI aggiunto dall'utente. ctx serve quando il server non dichiara la sua finestra. */
export interface Server { name: string; url: string; key: string; ctx?: number; vision?: boolean }
/** Un server MCP: un programma da avviare (command) o un indirizzo (url). off: strumenti da non offrire al modello. */
export interface Mcp { command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string>; off?: string[] }
export interface Settings {
  v: number;                // versione del formato
  model: string;            // id del modello predefinito ("" = il primo trovato)
  ctx: number;              // finestra di contesto richiesta al motore (0 = la più ampia che non rallenta questo PC)
  effort: Effort;
  instructions: string;     // istruzioni personali, aggiunte al prompt di sistema
  temperature: number;      // più bassa = più precisa e meno miscugli di lingue nei modelli molto compressi
  idleMinutes: number;      // dopo quanto liberare VRAM e RAM (0 = mai)
  kvDiskMB: number;         // spazio massimo per le chat salvate su disco
  modelDirs: string[];
  modelFiles: Aggiunto[];   // modelli aggiunti uno per uno, lasciati dove sono
  extraArgs: string[];      // opzioni aggiuntive per llama-server
  lmstudio: { url: string; key: string };
  servers: Server[];
  mcp: Record<string, Mcp>; // server MCP, nello stesso formato usato dagli altri programmi ("mcpServers")
  lingua: "auto" | "it" | "en"; // auto: italiano se il computer è in italiano, altrimenti inglese
  tema: "chiaro" | "scuro" | "sistema";
  terminale: "auto" | "chiaro" | "scuro"; // colori dell'interfaccia nel terminale: auto segue lo sfondo della finestra
  ritmo: number;            // percentuale di tempo al lavoro (100 = pieno). Più basso scalda meno: solo dove il motore lo sa fare
  api: boolean;             // interfaccia compatibile OpenAI per altri programmi del PC
  agenti: number;           // quanti agenti lavorano insieme (0 = quanti conviene con questo modello, 1 = uno alla volta)
}
const DEFAULTS: Settings = {
  v: 2, model: "", ctx: 0, effort: "minimo", instructions: "", temperature: 0.7, idleMinutes: 15, kvDiskMB: 6000,
  modelDirs: [path.join(DATA, "models"), path.join(HOME, ".lmstudio", "models")], modelFiles: [], extraArgs: [],
  lmstudio: { url: "http://127.0.0.1:1234", key: "" }, servers: [], mcp: {}, lingua: "auto", tema: "chiaro", terminale: "auto", ritmo: 100, api: false, agenti: 0,
};
const FILE = path.join(DATA, "settings.json"), ROTTO = path.join(DATA, "settings-illeggibile.json");
/** Il motore rilegge questo file ogni secondo, quindi il ritmo cambia anche a metà risposta. */
export const RITMO = path.join(DATA, "ritmo");

export function loadSettings(): Settings {
  let t = ""; try { t = fs.readFileSync(FILE, "utf8").replace(/^\ufeff/, ""); } catch { return { ...DEFAULTS }; }
  try {
    // Chi lo modifica a mano lascia spesso una virgola di troppo: non è un motivo per perdere tutto.
    let j: any; try { j = JSON.parse(t); } catch { j = JSON.parse(t.replace(/,(\s*[}\]])/g, "$1")); } if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("non è un elenco di impostazioni"); if (!j.v) { j.v = 2; if (j.ctx === 32768) j.ctx = 0; } // era il valore fisso della 0.1: ora la finestra è automatica
    if (!Array.isArray(j.modelFiles)) delete j.modelFiles; return { ...DEFAULTS, ...j };
  } catch {
    // Illeggibile: si parte dai valori iniziali, ma il file com'era resta accanto. Dentro possono esserci chiavi e server che l'utente non ha altrove.
    try { if (t.trim() && (!fs.existsSync(ROTTO) || fs.readFileSync(ROTTO, "utf8") !== t)) fs.writeFileSync(ROTTO, t); } catch {} return { ...DEFAULTS };
  }
}
/** Il file delle impostazioni messo da parte perché illeggibile, se c'è. Dopo un giorno non se ne parla più. */
export const impostazioniRotte = (): string => { try { return Date.now() - fs.statSync(ROTTO).mtimeMs < 864e5 ? ROTTO : ""; } catch { return ""; } };
const clampInt = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
/** La finestra più ampia che si può chiedere. Quella automatica supera 131.072 solo se un documento non ci sta. */
export const FINESTRA_MASSIMA = 524288;
/** Le finestre fra cui sceglie quella automatica quando si allarga per un documento, e quella oltre cui il contesto è più compresso e un po' più lento. */
export const GRADINI = [16384, 24576, 32768, 49152, 65536, 98304, 131072, 196608, 262144, 393216, 524288], GRANDE = 131072;
/** Token che una finestra accetta: il resto è lo spazio per la risposta. */
export const utile = (ctx: number): number => ctx - Math.min(4096, Math.floor(ctx / 4));
/** La finestra più stretta che contiene tanti token, con un po' di margine per le domande che verranno. */
export const gradino = (serve: number, sta: (c: number) => boolean = () => true): number | undefined => { const l = GRADINI.filter(sta); return l.find(c => utile(c) >= serve * 1.1) || l.find(c => utile(c) >= serve); };
export function saveSettings(patch: Partial<Settings>): Settings {
  const cur = loadSettings();
  const next: Settings = { ...cur };
  if (typeof patch.model === "string") next.model = patch.model;
  if (patch.ctx !== undefined) next.ctx = Number(patch.ctx) === 0 ? 0 : clampInt(patch.ctx, 2048, FINESTRA_MASSIMA, cur.ctx);
  if (patch.effort && ["minimo", "normale", "alto"].includes(patch.effort)) next.effort = patch.effort;
  if (typeof patch.instructions === "string") next.instructions = patch.instructions.slice(0, 4000);
  if (patch.temperature !== undefined && Number.isFinite(Number(patch.temperature))) next.temperature = Math.min(2, Math.max(0, Number(patch.temperature)));
  if (patch.idleMinutes !== undefined) next.idleMinutes = clampInt(patch.idleMinutes, 0, 1440, cur.idleMinutes);
  if (patch.kvDiskMB !== undefined) next.kvDiskMB = clampInt(patch.kvDiskMB, 0, 200000, cur.kvDiskMB);
  const http = (u: unknown) => { try { const x = new URL(String(u)); return /^https?:$/.test(x.protocol) ? x.href.replace(/\/+$/, "") : ""; } catch { return ""; } };
  if (Array.isArray(patch.modelFiles)) next.modelFiles = patch.modelFiles.filter(x => typeof x?.path === "string" && path.isAbsolute(x.path) && /\.gguf$/i.test(x.path)).slice(0, 500).map(x => ({ path: x.path, da: Number(x.da) || Date.now() }));
  if (patch.lmstudio && http(patch.lmstudio.url)) next.lmstudio = { url: http(patch.lmstudio.url), key: String(patch.lmstudio.key ?? cur.lmstudio.key) };
  if (Array.isArray(patch.servers)) next.servers = patch.servers.filter(s => s?.name && http(s.url)).slice(0, 20).map(s => ({ name: String(s.name).replace(/[:\s]+/g, "-").slice(0, 40), url: http(s.url), key: String(s.key || ""), ctx: Number(s.ctx) > 0 ? clampInt(s.ctx, 2048, 2097152, 8192) : undefined, vision: !!s.vision }));
  if (patch.lingua && ["auto", "it", "en"].includes(patch.lingua)) next.lingua = patch.lingua;
  if (patch.tema && ["chiaro", "scuro", "sistema"].includes(patch.tema)) next.tema = patch.tema; if (patch.terminale && ["auto", "chiaro", "scuro"].includes(patch.terminale)) next.terminale = patch.terminale; if (typeof patch.api === "boolean") next.api = patch.api;
  if (patch.mcp && typeof patch.mcp === "object") {
    const testi = (o: any) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).slice(0, 50).map(([k, v]) => [k, String(v)])), out: Settings["mcp"] = {};
    for (const [k, v] of Object.entries<any>(patch.mcp).slice(0, 30)) { const name = k.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30), url = v?.url && http(v.url) ? String(v.url).trim() : "", command = typeof v?.command === "string" ? v.command.trim() : ""; if (!name || (!url && !command)) continue; out[name] = { ...(url ? { url, headers: testi(v.headers) } : { command, args: Array.isArray(v.args) ? v.args.map(String).slice(0, 60) : [], env: testi(v.env) }), ...(Array.isArray(v.off) && v.off.length ? { off: v.off.map(String) } : {}) }; }
    next.mcp = out;
  }
  if (patch.agenti !== undefined) next.agenti = clampInt(patch.agenti, 0, 8, cur.agenti);
  if (patch.ritmo !== undefined) { next.ritmo = clampInt(patch.ritmo, 20, 100, cur.ritmo); fs.writeFileSync(RITMO, String(next.ritmo)); }
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(next, null, 2));
  fs.renameSync(FILE + ".tmp", FILE);
  impostaLingua(linguaDi(next)); return next;
}

/** La lingua da usare con queste impostazioni. VERTEX_LINGUA vince su tutto: serve alle prove. */
export const linguaDi = (s: Pick<Settings, "lingua"> = loadSettings()): string => process.env.VERTEX_LINGUA || (s.lingua !== "auto" ? s.lingua : linguaSistema());
impostaLingua(linguaDi());
