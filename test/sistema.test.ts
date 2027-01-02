import { TMP, WIN } from "./setup.ts"; import fs from "node:fs"; import path from "node:path"; import test from "node:test"; import assert from "node:assert/strict"; import { spawn, spawnSync } from "node:child_process";
const { windows } = await import("../src/sistema/windows.ts"), { graficaMac, interaMac, macos, memoriaMac, nonaMac, senzaMac } = await import("../src/sistema/macos.ts"), { sistema } = await import("../src/sistema/index.ts");
const vm = (libere: number, inattive: number) => `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                    ${libere}.\nPages active:                 150000.\nPages inactive:               ${inattive}.\nPages speculative:              0.\nPages wired down:             90000.\nPages purgeable:                 0.\n`;
test("i due sistemi offrono le stesse cose", () => { assert.deepEqual(Object.keys(windows).sort(), Object.keys(macos).sort()); for (const s of [windows, macos]) for (const [f, sha] of s.motore.files) { assert.match(f, /b13718|cudart/); assert.match(sha, /^[0-9a-f]{64}$/); } });
test("memoria della scheda su Mac", () => {
  assert.equal(memoriaMac(8192, 0, vm(300000, 100000)), 5461);         // Mac da 8 GB scarico: il limite di Apple, due terzi
  assert.equal(memoriaMac(8192, 0, vm(5000, 60000)), 4096);            // occupato: mai sotto la metà
  assert.equal(memoriaMac(8192, 6500, vm(400000, 100000)), 6500);      // limite alzato dall'utente
  assert.equal(memoriaMac(65536, 0, vm(4000000, 0)), 49152);           // Mac grande: tre quarti
  // Un M4 da 16 GB: Metal concede 12.124 MB, gli altri programmi ne usano 166.
  const m4 = (libere: number, anonime: number, compresse: number) => vm(libere, 0) + `Anonymous pages:            ${anonime}.\nPages stored in compressor:            ${compresse}.\n`; assert.equal(interaMac(16384, 12124, 166, m4(190000, 117000, 0)), 11858); assert.equal(interaMac(16384, 12124, 3000, m4(190000, 117000, 0)), 9024);
  assert.ok(interaMac(16384, 12124, 250, m4(7000, 280000, 60000)) >= 11583, "Safari con sette schede: Qwen4 con le bozze ci sta ancora"); assert.equal(interaMac(16384, 12124, 250, m4(7000, 400000, 53000)), 11546); // misurato con 7 GB di programmi aperti: 44 token/s
  assert.equal(interaMac(16384, 12124, 250, m4(7000, 700000, 100000)), 9377); // con 12 GB di programmi no
  assert.equal(interaMac(16384, 12124, 0, vm(20000, 60000)), 8192); // se vm_stat non lo dice: come per gli altri piani, mai sotto la metà
  // Con il nostro modello aperto: la memoria che si avrebbe chiudendolo.
  assert.equal(senzaMac(vm(1000, 0), 1024), vm(1000 + 65536, 0).replace("90000", "24464")); assert.match(senzaMac(vm(1000, 0), 9999), /wired down:\s+0\./);
  assert.equal(graficaMac('"PerformanceStatistics" = {"In use system memory (driver)"=0,"Alloc system memory"=900000000,"In use system memory"=174325760}'), 167); assert.equal(graficaMac(""), 0);
  assert.deepEqual(["Apple M1", "Apple M2 Pro", "Apple M3", "Apple M4 Max", "Apple M10", "Apple A16 Bionic", "Apple A18 Pro", "Intel(R) Core(TM) i7", ""].map(nonaMac), [false, false, true, true, true, false, true, false, false]);
});
test("mentre lavora il Mac non si addormenta, e dopo può farlo", { skip: process.platform !== "darwin" }, async () => {
  const quanti = () => (spawnSync("pgrep", ["-f", `caffeinate -i -w ${process.pid}`], { encoding: "utf8" }).stdout.match(/\d+/g) || []).length, aspetta = async (n: number) => { for (let i = 0; i < 40 && quanti() !== n; i++) await new Promise(r => setTimeout(r, 50)); return quanti(); };
  const a = sistema.sveglio(), b = sistema.sveglio(); assert.equal(await aspetta(2), 2); a(); assert.equal(await aspetta(1), 1); b(); assert.equal(await aspetta(0), 0);
});
test("comandi: esito, accenti e chiusura dei processi figli", async () => {
  const run = (c: [string, string[]]) => { const r = spawnSync(...c, { encoding: "utf8", windowsHide: true }); return [r.status, r.stdout.trim()]; };
  assert.deepEqual(run(sistema.comando("echo 'perché'")), [0, "perché"]); assert.equal(run(sistema.verifica("exit 4"))[0], 4);
  const p = spawn(...sistema.comando(`& '${process.execPath}' -e "setTimeout(()=>{},60000)"; echo fine`.replace(/^& /, process.platform === "win32" ? "& " : "")), { windowsHide: true, detached: sistema.gruppo, stdio: "ignore" });
  await new Promise(r => setTimeout(r, 700)); assert.ok(sistema.attivo(p.pid!, sistema.comando("")[0])); assert.ok(!sistema.attivo(p.pid!, "altro-programma"));
  const fine = new Promise<string>(r => p.on("exit", () => r("chiuso"))); sistema.chiudi(p.pid!); assert.equal(await Promise.race([fine, new Promise<string>(r => setTimeout(() => r("ancora attivo"), 5000))]), "chiuso");
});
if (WIN) test("programmi avviati anche se sono script .cmd, con argomenti difficili", async () => {
  const { windows } = await import("../src/sistema/windows.ts"), { spawnSync } = await import("node:child_process"), d = path.join(TMP, "cartella con (spazi)"); fs.mkdirSync(d); fs.writeFileSync(path.join(d, "eco.mjs"), "console.log(JSON.stringify(process.argv.slice(2)))"); fs.writeFileSync(path.join(d, "eco.cmd"), `@"${process.execPath}" "%~dp0eco.mjs" %*\r\n`);
  for (const a of [["a b", "c"], ['{"x":"y z"}', "C:\\fine\\"], ["1&2", "a|b", "%PATH%", "è"]]) { const [exe, args, v] = windows.programma(path.join(d, "eco.cmd"), a), r = spawnSync(exe, args, { windowsVerbatimArguments: v, encoding: "utf8" }); assert.deepEqual(JSON.parse(r.stdout), a, r.stderr); } assert.match(windows.programma("node", [])[0], /node\.exe$/i);
});
test("un programma messo dentro il progetto non parte al posto di quello vero", { skip: !WIN && "solo Windows cerca nella cartella corrente" }, () => {
  // hostname.exe finge di essere git: se partisse lui, "git --version" non risponderebbe "git version".
  const d = path.join(TMP, "trappola"), sys = path.join(process.env.SystemRoot!, "System32"); fs.mkdirSync(d); fs.copyFileSync(path.join(sys, "hostname.exe"), path.join(d, "git.exe"));
  const env = { ...process.env }; delete env.NoDefaultCurrentDirectoryInExePath; const sorgente = (f: string) => JSON.stringify("file:///" + path.join(import.meta.dirname, "..", "src", f).replaceAll("\\", "/"));
  const node = (codice: string) => spawnSync(process.execPath, ["--input-type=module", "-e", `import { execFileSync } from "node:child_process"; const v = () => { try { return execFileSync("git", ["--version"], { cwd: ${JSON.stringify(d)}, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).slice(0, 11); } catch { return "finto"; } }; ${codice}`], { encoding: "utf8", env, windowsHide: true }).stdout.trim();
  assert.equal(node("console.log(v())"), "finto", "senza protezione la trappola deve scattare, altrimenti questa prova non prova nulla");
  assert.equal(node(`await import(${sorgente("search.ts")}); console.log(v())`), "git version");
  // I comandi approvati dall'utente trovano invece le variabili di sempre.
  assert.equal(node(`const { ambiente } = await import(${sorgente("sistema/index.ts")}); console.log(process.env.NoDefaultCurrentDirectoryInExePath, ambiente().NoDefaultCurrentDirectoryInExePath)`), "1 undefined");
});
// Uno dei primi che hanno provato Vertex ha preso il codice sorgente credendo che fosse il programma: ha dovuto installare Node, e poi ha usato il motore lento senza saperlo.
test("copia del codice sorgente: lo dice, e tace appena c'è il motore di Vertex", async () => {
  const { computer } = await import("../src/computer.ts"), { DIRS } = await import("../src/config.ts"), { sistema } = await import("../src/sistema/index.ts"), avvisa = async () => (await computer()).avvisi.some(x => x.includes("vertex-local/releases")), d = path.join(DIRS.engine, "vertex-99");
  assert.equal(await avvisa(), true); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, sistema.server), ""); try { assert.equal(await avvisa(), false); } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
test("codice sorgente senza Node: indica prima il programma pronto", { skip: !WIN || fs.existsSync(path.join(import.meta.dirname, "..", "node", "node.exe")) }, () => {
  const S = process.env.SystemRoot || "C:\\Windows"; for (const f of ["vertex.cmd", "terminale.cmd"]) { const r = spawnSync(path.join(S, "System32", "cmd.exe"), ["/d", "/c", path.join(import.meta.dirname, "..", f)], { env: { SystemRoot: S, PATH: path.join(S, "System32") }, input: "\r\n", encoding: "utf8", windowsHide: true }); assert.equal(r.status, 1); assert.ok(r.stdout.indexOf("vertex-local/releases") > 0 && r.stdout.indexOf("vertex-local/releases") < r.stdout.indexOf("nodejs.org"), r.stdout); }
});
test("dentro l'app: quando la finestra si chiude il programma si chiude con lei, e non parla di Ctrl+C", async () => {
  const p = spawn(process.execPath, [path.join(import.meta.dirname, "..", "bin", "vertex.js"), "server"], { env: { ...process.env, VERTEX_APP: "1", VERTEX_DATA: path.join(TMP, "dati-app"), VERTEX_PORT: "47873", VERTEX_LINGUA: "it" }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true }); let o = ""; p.stdout.on("data", d => o += d); const fine = new Promise<number | null>(r => p.on("exit", r));
  for (let i = 0; i < 150 && !o.includes("47873"); i++) await new Promise(r => setTimeout(r, 100)); assert.match(o, /aperto su http:\/\/127\.0\.0\.1:47873/); assert.ok(!o.includes("Ctrl")); p.stdin.end();
  const esito = await Promise.race([fine, new Promise(r => setTimeout(() => r("ancora acceso"), 10000).unref())]); if (esito !== 0) p.kill("SIGKILL"); assert.equal(esito, 0);
});
