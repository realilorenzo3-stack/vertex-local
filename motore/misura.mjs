// Misure del motore, uguali su Windows e Mac. Come si usano è scritto in AIUTO: si stampa quando manca il comando.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import net from "node:net";
import { DIRS } from "../src/config.ts"; import { dopo, tr } from "../src/lingua.ts"; import { sistema } from "../src/sistema/index.ts"; import { listModels, weigh } from "../src/models.ts"; import { enginesFor, findLlama, llamaArgs } from "../src/backends/llama.ts"; import { pianifica, stimaDi } from "../src/backends/piano.ts";

const AIUTO = [
  dopo("// Misure del motore, uguali su Windows e Mac. Serve Node 24 o successivo."),
  dopo("//   node motore/misura.mjs disco FILE.gguf                 velocità del disco con blocchi grandi come un esperto"),
  dopo("//   node motore/misura.mjs memoria                         memoria disponibile per il motore"),
  dopo("//   node motore/misura.mjs motore MODELLO [opzioni]        avvia il motore, tre risposte e una lettura lunga"),
  dopo("// Su Mac \"motore\" senza opzioni usa le stesse impostazioni che sceglierebbe Vertex, e alla fine stampa una riga da condividere."),
  dopo("// Opzioni di \"motore\": --cache MB, --ub N, --ctx N, --t N, --diretto 0|1, --exe FILE, --token N, --nota TESTO (aggiunge una riga a misure.tsv), -- ARGOMENTI PER IL MOTORE"),
];
const [cosa, chi, ...resto] = process.argv.slice(2), taglio = resto.indexOf("--"), mie = taglio < 0 ? resto : resto.slice(0, taglio), sue = taglio < 0 ? [] : resto.slice(taglio + 1);
const o = (k, d) => { const i = mie.indexOf("--" + k); return i < 0 ? d : mie[i + 1]; }, mac = process.platform === "darwin", f1 = x => x.toFixed(1);
const testo = (exe, ...a) => { try { return execFileSync(exe, a, { encoding: "utf8" }).trim(); } catch { return ""; } };
const pagine = () => { const v = mac ? testo("vm_stat") : "", n = k => +(new RegExp(`${k}:\\s+(\\d+)`).exec(v)?.[1] || 0); return { scambio: n("Swapouts"), compresse: n("Compressions") }; };

async function disco() {
  const f = await fs.promises.open(chi, "r"), size = (await f.stat()).size; console.log(tr`${path.basename(chi)}, ${f1(size / 1e9)} GB. Il file deve essere più grande della memoria (${f1(os.totalmem() / 2 ** 30)} GB), altrimenti si misura la RAM.`);
  for (const kb of [256, 888, 2512]) for (const insieme of [1, 4, 8, 16]) {
    let letti = 0; const t0 = performance.now(), n = kb * 1024, fine = t0 + 2500;
    await Promise.all(Array.from({ length: insieme }, async () => { const b = Buffer.allocUnsafe(n); while (performance.now() < fine) { const at = Math.floor(Math.random() * (size - n) / 16384) * 16384; const { bytesRead } = await f.read(b, 0, n, at); letti += bytesRead; } }));
    console.log(tr`blocchi da ${String(kb).padStart(4)} KB, ${String(insieme).padStart(2)} insieme: ${f1(letti / 1e6 / (performance.now() - t0))} GB/s`);
  }
  await f.close();
}
async function memoria() {
  const s = await sistema.scheda();
  console.log(tr`memoria totale ${f1(os.totalmem() / 2 ** 30)} GB, per il motore ${s?.libera} MB` + (s?.intera ? tr`, ${s.intera} se il modello ci sta tutto` : ""));
  if (mac) console.log([testo("sw_vers"), testo("sysctl", "machdep.cpu.brand_string", "hw.memsize", "hw.perflevel0.physicalcpu", "hw.perflevel1.physicalcpu", "iogpu.wired_limit_mb", "vm.swapusage"), testo("vm_stat")].join("\n"));
}
async function motore() {
  const m = listModels().find(x => x.engine === "llama" && (x.id === chi || x.id.toLowerCase().includes(String(chi).toLowerCase()))); if (!m) throw new Error(tr`modello non trovato: ${chi}`);
  const scheda = await sistema.scheda(), libera = scheda?.libera, motori = enginesFor(m, libera), exe = o("exe") || (mac ? motori[0]?.exe : findLlama()?.exe); if (!exe) throw new Error(tr("manca il motore: vertex motore installa")); const w = weigh(m), quanti = +o("token", 256);
  // Le impostazioni di Vertex per questo computer, se non se ne chiedono altre.
  const auto = mac && libera && !o("exe") && motori[0]?.own && ["cache", "ub", "ctx", "t"].every(k => o(k) === undefined), piano = auto && await pianifica(m, w, libera, 0, false, stimaDi(exe, m), scheda.intera, !!scheda.bozze), scelte = auto && llamaArgs({ model: m, ctx: piano.ctx, vision: false }, libera, w, undefined, true, undefined, piano), di = k => { const i = scelte.indexOf(k); return i < 0 ? 0 : +scelte[i + 1]; };
  const ctx = auto ? di("-c") : +o("ctx", 8192), ub = auto ? di("-ub") : +o("ub", 1024), cache = auto ? piano.intero ? 0 : piano.cache : +o("cache", 2000);
  const port = await new Promise(k => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => k(p)); }); }), url = "http://127.0.0.1:" + port;
  const args = auto ? [...scelte, "--host", "127.0.0.1", "--port", String(port), ...sue] : ["-m", m.path, "-np", "1", "-c", String(ctx), "--jinja", "--no-ui", "--offline", "-cram", "0", "--no-mmproj", "-ngl", "99", "-ub", String(ub), "-b", String(ub), "-t", o("t", String(mac ? 4 : 16)),
    ...(m.moe ? ["-cmoe", ...(mac ? ["-nr"] : []), ...(cache ? ["--moe-cache-mib", String(cache)] : [])] : []), ...(m.engram ? ["--lazy-mode", "on", "-ot", "per_layer_token_embd=CPU"] : []), "--host", "127.0.0.1", "--port", String(port), ...sue];
  console.log(tr`${m.id}: esperti ${Math.round(w.experts)} MB, altri pesi ${Math.round(w.rest)} MB` + `\n${path.basename(exe)} ${args.slice(2).join(" ")}`);
  const log = path.join(DIRS.logs, "misura.log"), out = fs.openSync(log, "w"), prima = pagine(), t0 = performance.now(), p = spawn(exe, args, { stdio: ["ignore", out, out], windowsHide: true, env: { ...process.env, ...(o("diretto", "1") === "1" ? { LLAMA_MOE_CACHE_DIRECT_IO: "1" } : {}), ...(piano?.leggera ? { VERTEX_BOZZA_LEGGERA: "1" } : {}), ...(piano?.vaglio ? { VERTEX_VAGLIO: "1" } : {}) } });
  const via = () => { try { p.kill("SIGKILL"); } catch {} }; process.on("exit", via); process.on("SIGINT", () => process.exit(1));
  for (;;) { if (p.exitCode !== null || p.signalCode) throw new Error(tr`il motore si è fermato: vedi ${log}` + "\n" + fs.readFileSync(log, "utf8").split("\n").filter(l => /error|fail|unable/i.test(l)).slice(-4).join("\n")); try { if ((await fetch(url + "/health")).ok) break; } catch {} if (performance.now() - t0 > 300000) throw new Error(tr("non si carica entro 5 minuti")); await new Promise(k => setTimeout(k, 300)); }
  console.log(tr`caricato in ${f1((performance.now() - t0) / 1000)} s`); const riga = { data: new Date().toISOString().slice(0, 16), modello: m.id, cache, ub, ctx };
  const lungo = Array.from({ length: 260 }, (_, i) => `Voce ${i + 1}: il magazzino ${i % 17} ha spedito ${i * 7 % 97} casse verso la filiale ${i % 23}.`).join("\n");
  for (const [nome, t, max] of [[dopo("breve"), "ciao come stai", 48], [dopo("codice"), "Scrivi in JavaScript una classe LRU con get, set, delete e scadenza, poi tre esempi d'uso.", quanti], [dopo("italiano"), "Spiega a un ragazzo come funziona una centrale idroelettrica, passo per passo.", quanti], [dopo("lettura"), lungo + "\n\nQuante voci ci sono? Rispondi con un numero.", 16]]) {
    const r = await (await fetch(url + "/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: t }], max_tokens: max, temperature: .7, seed: 1, cache_prompt: false, chat_template_kwargs: { enable_thinking: false } }) })).json(); if (!r.timings) throw new Error(JSON.stringify(r).slice(0, 300));
    const { prompt_n, prompt_ms, predicted_n, predicted_per_second } = r.timings; console.log(tr`${tr(nome).padEnd(9)} letti ${String(prompt_n).padStart(5)} token a ${f1(prompt_n / prompt_ms * 1000).padStart(7)}/s, scritti ${String(predicted_n).padStart(4)} a ${f1(predicted_per_second)} token/s, prima parola ${f1(prompt_ms / 1000)} s`);
    riga[nome] = nome === "lettura" ? f1(prompt_n / prompt_ms * 1000) : f1(predicted_per_second);
  }
  const fine = pagine(); if (mac) { riga.scambioMB = Math.round((fine.scambio - prima.scambio) * 16384 / 2 ** 20); console.log(tr`scritti nello swap ${riga.scambioMB} MB (deve restare vicino a 0), ${testo("sysctl", "-n", "vm.swapusage")}`); } via();
  if (mac) console.log("\n" + tr`Da condividere: ${testo("sysctl", "-n", "machdep.cpu.brand_string")}, ${os.totalmem() / 2 ** 30} GB (${libera} MB per il motore), macOS ${testo("sw_vers", "-productVersion")}, ${path.basename(path.dirname(exe))}, ${m.id}, finestra ${ctx}, ${cache ? tr`esperti ${cache} MB` : tr("tutto in memoria") + (piano?.bozze ? ", " + tr("con le bozze") : "")}, blocchi ${ub}: scrive a ${riga.codice} e ${riga.italiano} token/s, legge a ${riga.lettura}, swap ${riga.scambioMB} MB`);
  if (o("nota") !== undefined) { const f = path.join(import.meta.dirname, "misure.tsv"); riga.nota = o("nota"); if (!fs.existsSync(f)) fs.writeFileSync(f, Object.keys(riga).join("\t") + "\n"); fs.appendFileSync(f, Object.values(riga).join("\t") + "\n"); }
}
try { await ({ disco, memoria, motore }[cosa] || (() => console.log(AIUTO.map(x => tr(x)).join("\n"))))(); process.exit(0); } catch (e) { console.error(e.message); process.exit(1); }
