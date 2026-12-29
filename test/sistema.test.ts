import { TMP, WIN } from "./setup.ts"; import fs from "node:fs"; import path from "node:path"; import test from "node:test"; import assert from "node:assert/strict"; import { spawn, spawnSync } from "node:child_process";
const { windows } = await import("../src/sistema/windows.ts"), { macos, memoriaMac } = await import("../src/sistema/macos.ts"), { sistema } = await import("../src/sistema/index.ts");
const vm = (libere: number, inattive: number) => `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                    ${libere}.\nPages active:                 150000.\nPages inactive:               ${inattive}.\nPages speculative:              0.\nPages wired down:             90000.\nPages purgeable:                 0.\n`;
test("i due sistemi offrono le stesse cose", () => { assert.deepEqual(Object.keys(windows).sort(), Object.keys(macos).sort()); for (const s of [windows, macos]) for (const [f, sha] of s.motore.files) { assert.match(f, /b13718|cudart/); assert.match(sha, /^[0-9a-f]{64}$/); } });
test("memoria della scheda su Mac", () => {
  assert.equal(memoriaMac(8192, 0, vm(300000, 100000)), 5461);         // Mac da 8 GB scarico: il limite di Apple, due terzi
  assert.equal(memoriaMac(8192, 0, vm(5000, 60000)), 4096);            // occupato: mai sotto la metà
  assert.equal(memoriaMac(8192, 6500, vm(400000, 100000)), 6500);      // limite alzato dall'utente
  assert.equal(memoriaMac(65536, 0, vm(4000000, 0)), 49152);           // Mac grande: tre quarti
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
