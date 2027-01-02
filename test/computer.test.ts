import { TMP } from "./setup.ts"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import test from "node:test"; import assert from "node:assert/strict";
const { windows, scegliScheda } = await import("../src/sistema/windows.ts"), { macos } = await import("../src/sistema/macos.ts"), { sistema } = await import("../src/sistema/index.ts"), { adatto, anonimo } = await import("../src/computer.ts"), { BUILD, completaMotore } = await import("../src/downloads.ts"), { CATALOG, catalogo } = await import("../src/consigli.ts");
const { DIRS } = await import("../src/config.ts"), { cadute, dimenticaCadute, fermato, segnaCaduta } = await import("../src/backends/cadute.ts"), { llamaArgs } = await import("../src/backends/llama.ts");
test("scheda NVIDIA: si usa quella con più memoria, e con più di una il motore va legato a quella", () => {
  assert.deepEqual(scegliScheda("GPU-a, NVIDIA GeForce RTX 5060, 8151, 7037, 621.40, 12.0\n"), { nome: "NVIDIA GeForce RTX 5060", totale: 8151, libera: 7037, driver: "621.40", calcolo: 12 });
  const due = scegliScheda("GPU-a, NVIDIA GeForce GTX 1080 Ti, 11264, 11000, 580.1, 6.1\r\nGPU-b, NVIDIA GeForce RTX 3060, 12288, 100, 580.1, 8.6\r\nGPU-c, NVIDIA GeForce RTX 4060, 8188, 8000, 580.1, 8.9\r\n")!; assert.equal(due.nome, "NVIDIA GeForce RTX 3060"); assert.deepEqual(due.env, { CUDA_VISIBLE_DEVICES: "GPU-b" });
  assert.equal(scegliScheda("GPU-a, NVIDIA GeForce GTX 1080, 8192, 8000, 580.1, 6.1")!.calcolo, 6.1); assert.equal(scegliScheda(""), undefined); assert.equal(scegliScheda("NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver."), undefined);
  assert.equal(scegliScheda("GPU-a, NVIDIA GeForce RTX 2060, 6144, 5800, 581.2, [N/A]")!.calcolo, undefined); // driver che non dice la generazione: si prova lo stesso
});
test("ostacoli: scheda assente, vecchia, piccola o con un driver vecchio", () => {
  const s = (x: any) => windows.ostacoli({ nome: "S", totale: 8151, libera: 7000, driver: "621.40", calcolo: 12, ...x }); assert.deepEqual(s({}), []); assert.deepEqual(s({ totale: 6144, driver: "580.88", calcolo: 7.5 }), []);
  assert.match(windows.ostacoli(undefined)[0], /NVIDIA/); assert.match(s({ calcolo: 6.1 })[0], /GTX 16/); assert.match(s({ driver: "566.36" })[0], /566\.36.*580/); assert.match(s({ totale: 4096 })[0], /4 GB/); assert.equal(typeof macos.ostacoli().length, "number");
});
const pc = (x: any) => ({ mac: false, processore: "", core: 12, ram: 16, disco: 500, ostacoli: [], avvisi: [], scheda: { nome: "S", totale: 8151, libera: 500 }, ...x }) as any, voti = (p: any, pieno = true, l = CATALOG) => Object.fromEntries(l.map(c => [c.id, adatto(c, p, pieno)])) as Record<string, ReturnType<typeof adatto>>;
test("che cosa gira qui, prima di scaricare", () => {
  const otto = voti(pc({})); for (const k of ["qwen4", "inkling", "gemma26", "bonsai"]) assert.equal(otto[k].esito, "si", k); for (const k of ["nemotron", "flash", "llama70", "ripple", "gemma"]) assert.equal(otto[k].esito, "lento", k); assert.equal(otto.qwen4.misura, "71-78");
  const sei = voti(pc({ scheda: { nome: "S", totale: 6144, libera: 5000 } })); assert.equal(sei.qwen4.misura, "60-62"); assert.equal(sei.inkling.esito, "si"); for (const k of ["bonsai", "nemotron", "flash"]) assert.equal(sei[k].esito, "no", k); assert.match(sei.bonsai.perche!, /6 GB/);
  assert.equal(voti(pc({ ram: 8 })).qwen4.esito, "lento"); assert.equal(voti(pc({ scheda: { nome: "S", totale: 12282, libera: 11000 } })).gemma.esito, "si"); assert.ok(Object.values(voti(pc({ ostacoli: ["niente scheda"], scheda: undefined }))).every(q => q.esito === "no" && q.perche === "niente scheda"));
});
test("che cosa gira su un Mac: contano gli esperti in memoria, non il peso del file", () => {
  const mac = (ram: number, pieno = true, bozze = true) => voti(pc({ mac: true, ram, scheda: { nome: "Apple", bozze, totale: ram * 1024 * (ram > 36 ? .75 : 2 / 3), libera: 4096 } }), pieno, catalogo(ram, pieno)), m = mac(8), esiti = (v: typeof m) => Object.entries(v).map(([k, q]) => k + " " + q.esito).join();
  assert.equal(esiti(m), "qwen4 si,gemma26 si,inkling si,gemma no"); assert.equal(m.qwen4.misura, "11-15"); assert.equal(m.gemma26.misura, "10-11"); assert.match(m.gemma.perche!, /8 GB/);
  // Tutto ciò che si propone ai Mac più grandi ci sta, e dove non è stato provato lo dice.
  for (const g of [16, 24, 32, 48, 64, 128]) for (const [k, q] of Object.entries(mac(g))) { assert.equal(q.esito, k === "bonsai" ? "lento" : "si", `${g} GB ${k}`); assert.equal(!q.misura, /non ancora provato/.test(q.perche || ""), `${g} GB ${k}`); } assert.equal(mac(16).qwen4.misura, "44-69"); assert.equal(mac(16, true, false).qwen4.misura, undefined, "prima di M3 le bozze non ci sono, e non è provato"); assert.equal(mac(8, true, false).qwen4.misura, "11-15"); assert.equal(mac(48).qwen4.misura, undefined);
  const r = mac(8, false); assert.equal(r.qwen4.esito, "si"); assert.equal(r.inkling.esito, "si"); assert.equal(r.gemma.esito, "no"); assert.equal(r.qwen4.misura, undefined); assert.equal(mac(64, false).inkling.esito, "si"); // con il motore ufficiale
  const w = { experts: 7523, lazy: 0, rest: 1181, kvPerToken: 32768, kvFixed: 800 }, a = llamaArgs({ model: { path: "i.gguf", arch: "inkling2_loop", moe: true } as any, ctx: 16384, vision: false }, 5461, w, 8, false, true); assert.ok(!a.includes("--moe-cache-fit")); assert.ok(+a[a.indexOf("--moe-cache-mib") + 1] > 2000); assert.equal(a[a.indexOf("-ctk") + 1], "q8_0");
});
test("rete di sicurezza: due chiusure di fila mettono da parte il motore per un giorno", () => {
  const t = Date.now(), ore = 3600_000; segnaCaduta("m", "motore vertex 8", true, 1, t); assert.ok(!fermato("m", "motore vertex 8", t)); segnaCaduta("m", "motore vertex 8", true, 1, t + ore); assert.ok(fermato("m", "motore vertex 8", t + 2 * ore)); assert.ok(!fermato("m", "motore vertex 9", t + 2 * ore)); assert.ok(!fermato("altro", "motore vertex 8", t)); assert.ok(!fermato("m", "motore vertex 8", t + 26 * ore));
  dimenticaCadute("m"); assert.deepEqual(cadute(), {}); segnaCaduta("m", "motore vertex 8", true, 1, t); segnaCaduta("m", "motore vertex 8", true, 1, t + 30 * ore); assert.equal(cadute().m.volte, 1); dimenticaCadute("m");
});
test("motore del pacchetto: si completa con le librerie di quello ufficiale, una volta sola", () => {
  const da = path.join(TMP, "pronto"), eng = path.join(TMP, "motori"), uff = path.join(eng, BUILD.v), scrivi = (f: string, t: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  scrivi(path.join(da, "vertex-8", sistema.server), "motore"); scrivi(path.join(da, "comuni", "msvcp140.dll"), "ms"); assert.deepEqual(completaMotore(da, eng), []); // manca ancora quello ufficiale
  scrivi(path.join(uff, sistema.server), "ufficiale"); for (const f of sistema.librerie) scrivi(path.join(uff, f), f); assert.deepEqual(completaMotore(da, eng), ["vertex-8"]); assert.deepEqual(fs.readdirSync(path.join(eng, "vertex-8")).sort(), [...sistema.librerie, "msvcp140.dll", sistema.server].sort()); assert.ok(fs.existsSync(path.join(uff, "msvcp140.dll"))); assert.deepEqual(completaMotore(da, eng), []); assert.deepEqual(fs.readdirSync(eng).sort(), [BUILD.v, "vertex-8"].sort());
});
test("motore a cui un antivirus ha tolto dei file: si vede quali, e ciò che si può si rimette da solo", async () => {
  const { mancanti, GUASTO } = await import("../src/downloads.ts"), { perche } = await import("../src/backends/process.ts"), da = path.join(TMP, "pronto2"), eng = path.join(TMP, "motori2"), uff = path.join(eng, BUILD.v), scrivi = (f: string, t: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  assert.deepEqual(mancanti(eng), [], "motore mai installato: non è guasto"); const tutti = [sistema.server, ...new Set([...sistema.pezzi, ...sistema.librerie])]; for (const f of tutti) scrivi(path.join(uff, f), f); assert.deepEqual(mancanti(eng), []);
  scrivi(path.join(da, "vertex-9", sistema.server), "motore"); scrivi(path.join(da, "comuni", "msvcp140.dll"), "ms"); completaMotore(da, eng); const nostro = path.join(eng, "vertex-9"), pieno = fs.readdirSync(nostro).sort(); for (const f of pieno.filter(f => f !== sistema.server)) fs.rmSync(path.join(nostro, f)); completaMotore(da, eng); assert.deepEqual(fs.readdirSync(nostro).sort(), pieno);
  fs.rmSync(path.join(uff, tutti.at(-1)!)); assert.deepEqual(mancanti(eng), [tutti.at(-1)]); assert.match(GUASTO(mancanti(eng)), /manca un file/); assert.match(perche(3221225781), /libreria/); assert.equal(perche(0), ""); assert.match(perche(1), /errore 1/);
});
test("resoconto: niente nome dell'account, del computer o della cartella personale", () => {
  const h = os.homedir(), t = anonimo(`errore in ${path.join(h, "Documenti", "x.gguf")} e in ${JSON.stringify(path.join(h, "y"))} su ${os.hostname()}`); assert.ok(!t.includes(os.hostname())); if (os.userInfo().username.length > 2) assert.ok(!t.toLowerCase().includes(os.userInfo().username.toLowerCase())); assert.match(t, /~/);
});
test("un download a metà conta: per riprenderlo serve posto solo per ciò che manca", async () => {
  const { catalogState } = await import("../src/downloads.ts"), d = path.join(DIRS.models, "Inkling-2-Mini"), q = () => catalogState([]).find(c => c.id === "inkling")!; assert.equal(q().presi, 0); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "Inkling-2-Mini-UD-Q2_K_XL.gguf.part"), ""); fs.truncateSync(path.join(d, "Inkling-2-Mini-UD-Q2_K_XL.gguf.part"), 5e6); assert.equal(q().presi, .005); assert.equal(q().state, "assente"); fs.rmSync(d, { recursive: true });
});
test("ogni modello del catalogo ha i suoi pesi e almeno una velocità misurata", () => { const p = JSON.parse(fs.readFileSync(new URL("../src/pesi.json", import.meta.url), "utf8")); for (const c of CATALOG) { assert.ok(p[c.id]?.w.rest > 0, c.id); assert.ok(c.misure?.length, c.id); } for (const g of [8, 16, 32, 48, 64, 128]) for (const c of catalogo(g)) assert.ok(p[c.pesi || c.id]?.w.rest > 0, `${g} GB ${c.id}`); });
test("il motore di riserva non cancella le cadute di quello di Vertex, e lo spegnimento del PC non è una caduta", () => {
  segnaCaduta("r", "motore vertex 8"); segnaCaduta("r", "motore vertex 8", true, 0xC0000005); segnaCaduta("r", "motore b13718", false, 1); dimenticaCadute("r", "motore b13718"); assert.ok(fermato("r", "motore vertex 8")); dimenticaCadute("r", "motore vertex 8"); assert.ok(!fermato("r", "motore vertex 8"));
  for (const e of [0xC000013A, 0x40010004, "SIGTERM"]) segnaCaduta("r", "motore vertex 8", true, e); assert.deepEqual(cadute(), {});
  assert.match(fs.readFileSync(path.join(DIRS.logs, "vertex.log"), "utf8"), /vertex 8 si è chiuso da solo con r, codice 0xC0000005 \(2\)/);
});
test("uno scaricamento che resta muto si riapre da dov'era, e un file danneggiato non passa", async () => {
  const http = await import("node:http"), crypto = await import("node:crypto"), { fetchFile } = await import("../src/downloads.ts"), dati = crypto.randomBytes(300_000), sha = crypto.createHash("sha256").update(dati).digest("hex"), giri: string[] = [];
  const s = http.createServer((q, r) => { const da = Number(/bytes=(\d+)-/.exec(q.headers.range || "")?.[1] || 0); if (q.url === "/rinvio") { r.writeHead(302, { location: "/x" }); return r.end(); } if (q.url === "/no") { r.writeHead(404); return r.end(); } giri.push(q.headers.range || "tutto"); if (q.url === "/tronca" && !da) { r.writeHead(200, { "content-length": dati.length }); r.write(dati.subarray(0, 50_000)); return void setTimeout(() => q.socket.destroy(), 50); } r.writeHead(da ? 206 : 200, { "content-length": dati.length - da }); if (giri.length === 1) r.write(dati.subarray(0, 100_000)); else r.end(dati.subarray(da)); }); // la prima volta manda un terzo e poi tace
  await new Promise<void>(k => s.listen(0, "127.0.0.1", k)); const url = `http://127.0.0.1:${(s.address() as any).port}/x`, dest = path.join(TMP, "scarico", "a.bin");
  try {
    let n = 0; await fetchFile(url, dest, sha, x => { n += x; }, undefined, undefined, 300); assert.deepEqual(giri, ["tutto", "bytes=100000-"]); assert.equal(n, dati.length); assert.ok(fs.readFileSync(dest).equals(dati));
    const g = giri.length; await fetchFile(url.replace(/x$/, "rinvio"), dest + "4", sha, () => {}); await fetchFile(url.replace(/x$/, "tronca"), dest + "5", sha, () => {}); assert.ok(fs.readFileSync(dest + "5").equals(dati)); assert.deepEqual(giri.slice(g), ["tutto", "tutto", "bytes=50000-"]); // rinvio, poi una connessione che cade a metà
    await assert.rejects(fetchFile(url.replace(/x$/, "no"), dest + "6", sha, () => {}), /404/);
    await assert.rejects(fetchFile(url, dest + "2", "0".repeat(64), () => {}), /impronta/); assert.ok(!fs.existsSync(dest + "2") && !fs.existsSync(dest + "2.part"));
    const ac = new AbortController(), q = giri.length, p = fetchFile(url, dest + "3", sha, x => { if (x) ac.abort(); }, ac.signal); await assert.rejects(p); assert.equal(giri.length, q + 1); // fermato dall'utente: non riprova
  } finally { s.closeAllConnections(); s.close(); }
});
test("motore caduto: la connessione cade prima del processo, e il registro si mette da parte intero", async () => {
  const { launch, freePort } = await import("../src/backends/process.ts"), porta = await freePort(), finto = path.join(TMP, "finto.cjs"), url = "http://127.0.0.1:" + porta; let esito: any = "mai";
  fs.writeFileSync(finto, `require("http").createServer((q, r) => { if (q.url === "/health") return r.end("{}"); q.socket.destroy(); setTimeout(() => { console.error("ultima riga"); process.exitCode = 3; process.exit(); }, 400); }).listen(${porta}, "127.0.0.1")`);
  const p = await launch({ exe: process.execPath, args: [finto], env: process.env, url, onExit: e => { esito = e; } });
  await assert.rejects(fetch(url + "/x")); assert.equal(p.alive(), true); assert.equal(await p.finito(50), false); assert.equal(await p.finito(10000), true); assert.equal(esito, 3); assert.equal(p.alive(), false);
  const reg = path.join(DIRS.logs, "motore-caduta.log"); for (let i = 0; i < 40 && !fs.existsSync(reg); i++) await new Promise(k => setTimeout(k, 50)); assert.match(fs.readFileSync(reg, "utf8"), /ultima riga/);
});

test("un modello aggiunto dall'utente: 'adatto' solo se gli esperti stanno fra scheda e RAM", async () => {
  const { giudizioCon } = await import("../src/computer.ts"), P = JSON.parse(fs.readFileSync(new URL("../src/pesi.json", import.meta.url), "utf8"));
  const di = (id: string, ram = 16) => giudizioCon({ ...P[id], id, path: "", aggiunto: true } as any, P[id].w, 7151, ram * 700, true).testo;
  for (const id of ["qwen4", "inkling", "gemma26"]) assert.equal(di(id), "adatto a questo PC", id);
  // Qwen4 a 4 bit: 20,9 GB di esperti. Con 16 GB di RAM una parte resta sul disco, con 32 no.
  assert.match(di("qwen4/Q4_K_XL"), /si legge dal disco mentre scrive, quindi è più lento/); assert.equal(di("qwen4/Q4_K_XL", 32), "adatto a questo PC");
});
