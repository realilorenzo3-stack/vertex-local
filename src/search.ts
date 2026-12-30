// Ricerca nei file del progetto. Gira in un thread separato: un'espressione regolare patologica non può bloccare il programma.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { leggi } from "./testo.ts";
import "./sistema/index.ts"; // su Windows impedisce che parta un git.exe messo dentro il progetto
import { conLingua, linguaChat, pm } from "./lingua.ts";

const SKIP = new Set(["node_modules", ".git", "dist", "build", "out", "__pycache__", ".venv", "venv", ".next", "target", ".idea", ".vs", "coverage"]);
const MAX_FILES = 20000;
function* walk(root: string, dir = root): Generator<string> {
  let es: fs.Dirent[]; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of es.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(root, path.join(dir, e.name)); } else if (e.isFile()) yield path.relative(root, path.join(dir, e.name)).replaceAll("\\", "/");
  }
}
/** File del progetto. In un repository git rispetta .gitignore. */
export function projectFiles(root: string): string[] {
  if (fs.existsSync(path.join(root, ".git"))) try {
    // fsmonitor disattivato: la configurazione di un repository scaricato non deve poter avviare programmi.
    const o = execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "core.quotepath=false", "ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", windowsHide: true, timeout: 8000, maxBuffer: 50e6, stdio: ["ignore", "pipe", "ignore"] });
    const l = [...new Set(o.split("\0"))].filter(f => f && fs.existsSync(path.join(root, f))).sort(); if (l.length) return l.slice(0, MAX_FILES);
  } catch {}
  const out: string[] = []; for (const f of walk(root)) { out.push(f); if (out.length >= MAX_FILES) break; } return out;
}
export const globOk = (f: string, g?: string) => { if (!g) return true; g = g.replaceAll("\\", "/").replace(/^\.?\//, ""); return path.matchesGlob(f, g) || (!g.includes("/") && path.matchesGlob(path.basename(f), g)) || (!/[*?{[]/.test(g) && (f.startsWith(g.replace(/\/$/, "") + "/") || f === g)); };

export function search(root: string, src: string, glob?: string, max = 120): string[] {
  src = src.replace(/^\(\?[imsu]+\)/, ""); // forma non prevista da JavaScript: la ricerca ignora già le maiuscole
  let re: RegExp; try { re = new RegExp(src, "i"); } catch { re = new RegExp(src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); }
  const out: string[] = []; let more = 0;
  for (const f of projectFiles(root)) {
    if (!globOk(f, glob)) continue; let b: Buffer; try { const p = path.join(root, f); if (fs.statSync(p).size > 3e6) continue; b = fs.readFileSync(p); } catch { continue; }
    const t = leggi(b)?.testo; if (t === undefined) continue; let here = 0;
    t.split("\n").forEach((l, i) => { if (l.length < 4000 && re.test(l)) { if (out.length < max && here < 20) { out.push(`${f}:${i + 1}: ${l.trim().slice(0, 220)}`); here++; } else more++; } });
  }
  if (more) out.push(pm`[altri ${more} risultati: restringi la ricerca]`); return out;
}
/** Troppi risultati per lo spazio disponibile: qualche riga da ogni file, invece di tutte quelle dei primi. */
export function spread(found: string[], max: number): string {
  const all = found.join("\n"); if (all.length <= max) return all; const by = new Map<string, string[]>(); let more = 0;
  for (const l of found) { const m = /^(.+?):(\d+): (.*)$/.exec(l); if (!m) { more += Number(/\d+/.exec(l)?.[0]) || 0; continue; } by.set(m[1], [...(by.get(m[1]) || []), `${m[2]}: ${m[3].slice(0, 160)}`]); }
  const take = new Map<string, string[]>(); let used = 90, shown = 0;
  for (let k = 0, any = true; any; k++) { any = false; for (const [f, l] of by) { if (k >= l.length) continue; const cost = l[k].length + 3 + (k ? 0 : f.length + 16); if (used + cost > max) continue; used += cost; shown++; any = true; take.set(f, [...(take.get(f) || []), l[k]]); } }
  const total = found.length - (more ? 1 : 0) + more; return [...take].map(([f, l]) => pm`${f} (${by.get(f)!.length} righe)\n${l.map(x => "  " + x).join("\n")}`).join("\n") + pm`\n[mostrati ${shown} risultati di ${total}${take.size < by.size ? pm`, in ${take.size} file di ${by.size}` : ""}: restringi la ricerca]`;
}
export const searchSafe = (root: string, src: string, glob?: string, signal?: AbortSignal) => new Promise<string[]>((ok, no) => {
  const w = new Worker(new URL(import.meta.url), { workerData: { root, src, glob, lingua: linguaChat() } }), end = (f: () => void) => { clearTimeout(t); signal?.removeEventListener("abort", ab); void w.terminate(); f(); };
  const t = setTimeout(() => end(() => no(new Error(pm("ricerca troppo lenta: usa un'espressione più semplice")))), 15000), ab = () => end(() => no(new Error(pm("interrotto dall'utente"))));
  signal?.addEventListener("abort", ab, { once: true }); w.once("message", m => end(() => ok(m))); w.once("error", e => end(() => no(e)));
});
if (!isMainThread && workerData?.src !== undefined) parentPort!.postMessage(conLingua(workerData.lingua, () => search(workerData.root, workerData.src, workerData.glob)));
