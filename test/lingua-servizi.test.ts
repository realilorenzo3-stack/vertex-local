// Le due lingue nella parte che non si vede: server, motore, modelli, download, resoconto. Cambiare lingua a programma acceso cambia tutto, e i valori interni restano quelli.
import { TMP } from "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import http from "node:http"; import os from "node:os"; import path from "node:path"; import { execFileSync } from "node:child_process"; import { fileURLToPath } from "node:url";
// @ts-ignore: file senza tipi
import * as T from "./testi.mjs";
// @ts-ignore: file condiviso con il browser
import { INGLESE } from "../ui/lingua.js";
const { impostaLingua, lingua } = await import("../src/lingua.ts"), { DIRS, saveSettings } = await import("../src/config.ts"), C = await import("../src/computer.ts"), D = await import("../src/downloads.ts"), { store } = await import("../src/store.ts"), { sistema } = await import("../src/sistema/index.ts"), { serve } = await import("../src/server.ts");
/** Esegue f in una lingua e poi torna all'italiano, anche se f non riesce. */
const in_ = async <R>(l: string, f: () => R | Promise<R>): Promise<R> => { impostaLingua(l); try { return await f(); } finally { impostaLingua("it"); } };
const ITALIANO = /\b(il|gli|della|delle|che|non|sono|questo|questa|nella|liberi|libero|scheda|scrive|motore|modelli|adatto|assente|finestra)\b|[àèìòù]/i, P = Number(process.env.VERTEX_PORT) + 1;
const srv = await serve(P), chiedi = (m: string, p: string, b?: unknown) => new Promise<{ s: number; j: any }>((ok, no) => { const r = http.request({ host: "127.0.0.1", port: P, method: m, path: "/api/" + p, headers: { "x-vertex": "1" }, agent: false }, x => { let t = ""; x.setEncoding("utf8"); x.on("data", d => t += d); x.on("end", () => ok({ s: x.statusCode!, j: JSON.parse(t) })); }); r.on("error", no); r.end(b === undefined ? undefined : JSON.stringify(b)); });
/** Tutti i testi di una risposta, con il posto dove stanno. */
const testi = (x: any, p = ""): [string, string][] => typeof x === "string" ? [[p, x]] : x && typeof x === "object" ? Object.entries(x).flatMap(([k, v]) => testi(v, p + "/" + k)) : [];
test.after(() => { srv.close(); setTimeout(() => process.exit(), 100); });

test("la lingua si cambia a programma acceso: catalogo, giudizi, avvisi ed errori la seguono subito", async () => {
  const prima = process.env.VERTEX_LINGUA; delete process.env.VERTEX_LINGUA; try {
    for (const [l, nota, no] of [["en", "Takes little disk space. Supports images", "The folder does not exist."], ["it", "Occupa poco disco. Vede le immagini", "La cartella non esiste."], ["en", "Takes little disk space. Supports images", "The folder does not exist."]]) {
      assert.equal((await chiedi("POST", "settings", { lingua: l })).s, 200); assert.equal(lingua(), l); const { j } = await chiedi("GET", "state"); assert.equal(j.lingua, l); assert.equal(j.catalog.find((c: any) => c.id === "inkling").note, nota); if (l === "en") assert.deepEqual(testi([j.catalog, j.pc.ostacoli, j.pc.avvisi, j.guasto]).filter(([p, x]) => !/\/(state|esito|repo|name|id|\d+)$/.test(p) && ITALIANO.test(x)), []);
      const r = await chiedi("POST", "chats", { workspace: path.join(TMP, "manca") }); assert.equal(r.s, 400); assert.equal(r.j.error, no);
    }
  } finally { process.env.VERTEX_LINGUA = prima; saveSettings({ lingua: "auto" }); } assert.equal(lingua(), "it");
});
test("lingua di prova: le frasi passano dalla traduzione, i valori interni no", () => in_("prova", async () => {
  const { j } = await chiedi("GET", "state"); for (const c of j.catalog) { assert.match(c.note, /^⟦.+⟧$/); if (c.qui.perche) assert.match(c.qui.perche, /^⟦/); assert.match(c.qui.esito, /^(si|lento|no)$/); assert.match(c.state, /^(pronto|assente|incompleto)$/); } for (const x of [...j.pc.ostacoli, ...j.pc.avvisi]) assert.match(x, /^⟦/);
  assert.equal(j.engine.state, "spento"); assert.equal(j.settings.effort, "minimo"); assert.equal(j.settings.tema, "chiaro"); assert.equal((await chiedi("GET", "chats/niente")).j.error.at(0), "⟦"); assert.deepEqual((await chiedi("GET", "prova")).j.prova, { stato: "ferma", fase: "", testo: "" });
}));
test("i nomi dei modelli del catalogo, per ogni memoria, non hanno parole italiane in inglese", async () => {
  const { catalogo } = await import("../src/consigli.ts"), nomi = (gb: number) => catalogo(gb, true, true).map(m => m.name);
  assert.ok(nomi(16).includes("Gemma 4 26B A4B leggero")); await in_("en", () => { assert.ok(nomi(16).includes("Gemma 4 26B A4B light")); for (const gb of [8, 16, 24, 32, 48, 64, 128]) assert.deepEqual(nomi(gb).filter(n => ITALIANO.test(n) || /legger/.test(n)), []); });
});
test("il nome del motore si traduce solo quando si mostra", async () => {
  const { nomeMotore } = await import("../src/backends/types.ts"), K = await import("../src/backends/cadute.ts"); assert.equal(nomeMotore("motore vertex 9"), "motore vertex 9");
  await in_("en", () => { assert.equal(nomeMotore("motore vertex 9"), "vertex engine 9"); for (const x of ["llama.cpp b13718", "LM Studio", "", "motore vertex"]) assert.equal(nomeMotore(x), x); });
  // Una caduta segnata in italiano vale anche dopo aver cambiato lingua: si confronta il nome salvato, che resta uno solo.
  K.segnaCaduta("m", "motore vertex 9"); await in_("en", () => { K.segnaCaduta("m", "motore vertex 9"); assert.equal(K.fermato("m", "motore vertex 9"), true); }); assert.equal(K.cadute().m.volte, 2); K.dimenticaCadute("m");
});
test("motore e memoria: i messaggi in inglese sono frasi intere, con numeri e plurali giusti", async () => {
  const { pocaRam } = await import("../src/backends/llama.ts"), { TROPPO } = await import("../src/backends/piano.ts"), { perche } = await import("../src/backends/process.ts"), registro = "store_extra: 9000 MiB of experts in RAM, 2662 MiB only in the file";
  await in_("en", () => {
    assert.match(pocaRam(registro, 3.6, 16)!, /^Not much RAM is free \(3\.6 GB\): 2\.6 GB of the model stay on the disk and it will be slower\. Close the programs/); assert.match(pocaRam("they stay in the mapped file", 3.6, 16)!, /up to eight times\. Close.*\/free in the terminal/); assert.equal(pocaRam(registro, 12, 16), undefined);
    assert.match(TROPPO(2600, 1200), /^The model is too large.*about 2\.5 GB of free memory and 1\.2 GB is available/); assert.match(TROPPO(2600, 1200, true), /^With images the model is too large/); assert.equal(D.GUASTO(["a.dll"]), "The engine is missing a file (a.dll), perhaps removed by the antivirus."); assert.match(D.GUASTO(["a", "b", "c", "d"]), /some files \(a, b, c…\)/);
    assert.deepEqual([0, 3, 0xC0000135, 0xC0000005].map(perche), ["", "it closes with error 3", "one of its libraries is missing, perhaps removed by the antivirus", "it closes with error 0xc0000005"]);
  }); assert.match(TROPPO(2600, 1200), /servono circa 2,5 GB di memoria libera, ce ne sono 1,2/);
});
test("modelli aggiunti e download: errori in inglese", () => in_("en", async () => {
  const { controlla } = await import("../src/aggiunti.ts"), f = (n: string) => { const x = path.join(TMP, n); fs.writeFileSync(x, "non sono un modello, ma sono abbastanza lungo"); return x; }; for (const [x, r] of [[f("a.safetensors"), /has to be converted first/], [f("a.txt"), /^Vertex only reads GGUF files: this is not one\.$/], [f("a.gguf"), /^a\.gguf is not a readable GGUF/], [f("b-00001-of-00003.gguf"), /split into 3 files and these are missing from the folder: b-00002-of-00003\.gguf, b-00003-of-00003\.gguf\.$/], [f("c-00001-of-00002.gguf"), /split into 2 files and c-00002-of-00002\.gguf is missing from the folder\.$/], [path.join(TMP, "manca.gguf"), /^The file does not exist: /]] as [string, RegExp][]) assert.throws(() => controlla(x), (e: Error) => { assert.match(e.message, r); return true; });
  await assert.rejects(D.repoFiles("nome storto"), /^Error: write the repository as author\/name$/); assert.equal((await chiedi("POST", "download", { id: "sbagliato" })).j.error, "invalid model");
}));
test("l'elenco dei download segue la lingua anche a lavoro già iniziato", { skip: fs.existsSync(D.PACCHETTO) }, async () => {
  const dir = path.join(DIRS.engine, D.BUILD.v); fs.mkdirSync(dir, { recursive: true }); for (const f of [sistema.server, ...sistema.pezzi]) fs.writeFileSync(path.join(dir, f), ""); // c'è già tutto: non si scarica niente
  try { assert.equal((await D.installEngine()).state, "fatto"); const nome = () => D.jobList().find(j => j.id === "motore")!.name; assert.equal(nome(), "Motore llama.cpp " + D.BUILD.v); await in_("en", () => assert.equal(nome(), "llama.cpp engine " + D.BUILD.v)); } finally { D.jobs.delete("motore"); fs.rmSync(dir, { recursive: true, force: true }); }
});
test("resoconto in inglese: niente italiano, niente dati personali, e i numeri restano", () => in_("en", async () => {
  const primo = (await C.catalogoQui()).catalogo[0]; fs.writeFileSync(path.join(DIRS.data, "velocita.json"), JSON.stringify({ [path.basename(primo.files[0]).replace(/(-00001-of-\d+)?\.gguf$/, "")]: { read: 412.6, write: 31.25 } })); const t = await C.resoconto("9.9.9"), io = os.userInfo().username; fs.rmSync(path.join(DIRS.data, "velocita.json"));
  assert.match(t, /^Vertex 9\.9\.9 \(source code\), /); assert.match(t, /\nWarning: This is the source code, /); assert.match(t, /\nProcessor: .+, \d+ threads\. RAM [\d.]+ GB, [\d.]+ free\. Free disk space \d+ GB\n/); assert.match(t, /\nEngine: /); assert.match(t, /\nModels:\n/); assert.match(t, /Here it writes 31\.3 tokens\/s and reads 413/); assert.ok(!t.includes("(hidden)")); assert.ok(!t.includes(os.homedir()) && !(io.length > 2 && t.includes(io)));
  assert.deepEqual(t.split("\n\nLatest problems:")[0].split("\n").filter(x => ITALIANO.test(x)), []); assert.equal(C.anonimo("api_key=abcdefghij"), "api_key=(hidden)");
}));
test("chat esportata e file cambiati: frasi nella lingua, valori fermi", async () => {
  const W = path.join(TMP, "esporta"); fs.mkdirSync(W); fs.writeFileSync(path.join(W, "a.txt"), "dopo\n"); const c = store.createChat({ title: "Prova", model: "m", workspace: W }), u = store.add({ chat: c.id, role: "user", content: "ciao", meta: JSON.stringify({ docs: [{ name: "nota.txt" }] }) }); store.add({ chat: c.id, role: "tool", name: "read", content: "no", meta: JSON.stringify({ args: { path: "z.txt" }, error: true }) }); store.addSnap({ chat: c.id, turn: u, root: W, path: "a.txt", before: Buffer.from("prima\n"), after: "h" });
  await in_("en", async () => { const { text } = (await chiedi("GET", `chats/${c.id}/export`)).j; assert.match(text, /, m, folder /); assert.match(text, /_Attachment: nota\.txt_/); assert.match(text, /> read z\.txt \(error\)/); assert.equal((await chiedi("GET", `chats/${c.id}/diff`)).j[0].state, "modificato"); assert.equal((await chiedi("POST", `chats/${c.id}/fork`, {})).j.title, "Prova (copy)"); });
  const { text } = (await chiedi("GET", `chats/${c.id}/export`)).j; assert.match(text, /, m, cartella /); assert.match(text, /_Allegato: nota\.txt_/); assert.match(text, /> read z\.txt \(errore\)/); assert.equal((await chiedi("POST", `chats/${c.id}/fork`, {})).j.title, "Prova (copia)");
});
test("copia di una chat: i numeri per recall si aggiornano in tutte e due le lingue, e solo quelli", () => {
  for (const [con, l] of [["con", "it"], ["with", "en"]]) { const c = store.createChat({ title: "r", lingua: l }), id = store.add({ chat: c.id, role: "tool", content: "lungo" }); store.setSent(id, `[x: recall ${con} id ${id}] recall ${con} id ${id}9] n. ${id}`); const n = store.fork(c.id, Number.MAX_SAFE_INTEGER), r = store.rows(n.id)[0]; assert.notEqual(r.id, id); assert.equal(r.sent, `[x: recall ${con} id ${r.id}] recall ${con} id ${id}9] n. ${id}`); }
});
test("misure del motore: ogni frase ha la sua voce, e l'aiuto esce nella lingua scelta", () => {
  const F = fileURLToPath(new URL("../motore/misura.mjs", import.meta.url)), usate = T.leggi("motore/misura.mjs").filter((t: any) => t.segno); assert.ok(usate.length > 20); assert.deepEqual(usate.filter((t: any) => !Object.hasOwn(INGLESE, t.testo) || T.posti(INGLESE[t.testo]) !== T.posti(t.testo)).map((t: any) => t.testo), []);
  const aiuto = (l: string) => execFileSync(process.execPath, [F], { encoding: "utf8", env: { ...process.env, VERTEX_LINGUA: l } }); assert.match(aiuto("it"), /^\/\/ Misure del motore, uguali su Windows e Mac\. Serve Node 24/); assert.match(aiuto("en"), /^\/\/ Engine measurements, the same on Windows and Mac\. Needs Node 24/);
});
