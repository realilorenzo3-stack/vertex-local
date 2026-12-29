// Esegue le prove su Vertex o su pi, con lo stesso modello e lo stesso motore.
// uso: node bench/esegui.mjs vertex|pi [prova,prova…] [--ctx 32768] [--limite 180]
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawn, execFile } from "node:child_process"; import { PROVE } from "./prove.mjs";
const [chi = "vertex", scelte = ""] = process.argv.slice(2).filter((a, i, l) => !a.startsWith("--") && !["--ctx", "--limite", "--modello", "--esito"].includes(l[i - 1])), opt = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const LIM = +opt("limite", 180) * 1000, MODEL = opt("modello", "Qwen4-35B-A3B-UD-IQ2_XXS"), B = `http://127.0.0.1:${process.env.VERTEX_PORT || 47900}/api/`, H = { "x-vertex": "1", "content-type": "application/json" };
const vertex = async (dir, chiedi, LIM) => {
  const c = await (await fetch(B + "chats", { method: "POST", headers: H, body: JSON.stringify({ model: MODEL, effort: "minimo", workspace: dir, auto: 2 }) })).json(), out = { testo: "", letti: 0, riusati: 0, scritti: 0, passi: 0, picco: 0, note: [] }, fine = Date.now() + LIM;
  try { for (const text of chiedi) {
    const ac = AbortSignal.timeout(Math.max(1000, fine - Date.now())), r = await fetch(B + `chats/${c.id}/send`, { method: "POST", headers: H, body: JSON.stringify({ text }), signal: ac }); let buf = "", t = ""; const d = new TextDecoder();
    for await (const x of r.body) { buf += d.decode(x, { stream: true }); let i; while ((i = buf.indexOf("\n")) >= 0) { const e = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); if (e.t === "testo") t += e.x; else if (e.t === "contesto") out.picco = Math.max(out.picco, e.total); else if (e.t === "spazio") out.note.push(e.did + ` ${e.before}→${e.after}`); else if (e.t === "errore") out.note.push("ERR " + e.x.slice(0, 120)); else if (e.t === "strumento" && e.name === "explore") out.note.push("esplora"); else if (e.t === "fine" && e.stats) { out.letti += e.stats.evaluated; out.riusati += e.stats.cached; out.scritti += e.stats.output; out.passi += e.stats.steps; } } } out.testo = t;
  } } catch (e) { out.note.push(e.name === "TimeoutError" ? "TEMPO SCADUTO" : e.message); await fetch(B + `chats/${c.id}/stop`, { method: "POST", headers: H }).catch(() => {}); }
  if (!process.argv.includes("--tieni")) await fetch(B + "chats/" + c.id, { method: "DELETE", headers: H }); return out;
};
const pi = (dir, chiedi, LIM) => new Promise(ok => {
  // Sessione unica per i messaggi successivi; configurazione separata da quella dell'utente.
  const out = { testo: "", letti: 0, riusati: 0, scritti: 0, passi: 0, picco: 0, note: [] }, exe = path.join(os.homedir(), ".pi", "agent", "bin", "pi.cmd"), fine = Date.now() + LIM, q = [...chiedi]; let primo = true;
  const giro = () => { if (!q.length) return ok(out); const p = spawn("cmd", ["/c", exe, "--mode", "json", "-p", "--agent-dir", process.env.PI_DIR, "--session-dir", path.join(process.env.PI_DIR, "s", path.basename(dir)), "--provider", "banco", "--model", "qwen4", "--thinking", "off", ...(primo ? [] : ["-c"])], { cwd: dir, windowsHide: true }); primo = false; p.stdin.end(q.shift()); let buf = "";
    const t = setTimeout(() => { out.note.push("TEMPO SCADUTO"); q.length = 0; execFile("taskkill", ["/PID", String(p.pid), "/T", "/F"], () => {}); }, Math.max(1000, fine - Date.now()));
    p.stdout.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { let e; try { e = JSON.parse(buf.slice(0, i)); } catch {} buf = buf.slice(i + 1); if (!e) continue; if (e.type === "message_end" && e.message?.role === "assistant") { const u = e.message.usage || {}; out.letti += u.input || 0; out.riusati += u.cacheRead || 0; out.scritti += u.output || 0; out.passi++; out.picco = Math.max(out.picco, (u.input || 0) + (u.cacheRead || 0) + (u.output || 0)); const x = (e.message.content || []).filter(k => k.type === "text").map(k => k.text).join(""); if (x) out.testo = x; if (e.message.errorMessage) out.note.push("ERR " + String(e.message.errorMessage).slice(0, 120)); } if (/compaction/.test(e.type || "") && /end/.test(e.type)) out.note.push("compattazione"); } });
    let err = ""; p.stderr.on("data", d => err += d); p.on("close", c => { clearTimeout(t); if (c && !out.passi) out.note.push("uscita " + c + " " + err.slice(0, 200)); giro(); }); }; giro();
});
let buone = 0; const nomi = scelte ? scelte.split(",") : Object.keys(PROVE), righe = [];
for (const k of nomi) {
  const P = PROVE[k], dir = fs.mkdtempSync(path.join(os.tmpdir(), `banco-${k}-`)); P.prepara(dir); const t0 = Date.now(), o = await (chi === "pi" ? pi : vertex)(dir, P.chiedi, Math.max(LIM, (P.limite || 0) * 1000)), s = (Date.now() - t0) / 1000; let ok = false; try { ok = !!P.controlla(dir, o.testo); } catch {}
  if (ok) buone++; righe.push({ prova: k, ok, s: +s.toFixed(1), ...o, testo: ok ? undefined : o.testo.slice(0, 500) }); console.log(`${ok ? "OK " : "NO "} ${k.padEnd(10)} ${s.toFixed(0).padStart(4)}s  letti ${String(o.letti).padStart(6)}  riusati ${String(o.riusati).padStart(7)}  scritti ${String(o.scritti).padStart(5)}  passi ${String(o.passi).padStart(2)}  picco ${String(o.picco).padStart(6)}  ${o.note.join("; ")}`); if (!ok) console.log("     " + o.testo.replace(/\s+/g, " ").slice(0, 240));
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
}
console.log(`${chi}: ${buone} su ${nomi.length}`); const f = opt("esito", ""); if (f) fs.writeFileSync(f, JSON.stringify({ chi, modello: MODEL, righe }, null, 1));
