// L'elenco dei modelli da portare su un altro computer: che cosa c'è dentro, e che cosa si accetta da un file scritto da altri.
import { TMP } from "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path";
const { controlla, esporta, salva } = await import("../src/elenco.ts"), { cartellaDi, jobs, downloadModel, ORIGINE } = await import("../src/downloads.ts"), { catalogo } = await import("../src/consigli.ts"), { DIRS } = await import("../src/config.ts"), { serve } = await import("../src/server.ts");
fs.writeFileSync(path.join(DIRS.data, "settings.json"), JSON.stringify({ v: 2, modelDirs: [DIRS.models] })); // senza, si vedono anche i modelli veri di chi lancia i test
const metti = (repo: string, ...file: string[]) => { const d = path.join(DIRS.models, repo.split("/")[1].replace(/-GGUF$/, "")); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, ORIGINE), repo); for (const f of file) fs.writeFileSync(path.join(d, f), "x".repeat(1000)); return d; };
const m = (d: string, file: string, altro = {}): any => ({ id: file.replace(/(-00001-of-\d+)?\.gguf$/, ""), name: file.replace(/(-00001-of-\d+)?\.gguf$/, "").replace(/-/g, " "), engine: "llama", path: path.join(d, file), own: true, ...altro });

test("elenco: contiene repository e file di ogni modello scaricato, con tutte le parti e la parte per le immagini, e nessun percorso", () => {
  const d = metti("tizio/Grande-GGUF", "Grande-Q2-00001-of-00002.gguf", "Grande-Q2-00002-of-00002.gguf", "Grande-Q4.gguf", "mmproj-F16.gguf"), casa = path.join(TMP, "mio");
  const { elenco, fuori } = esporta([m(d, "Grande-Q2-00001-of-00002.gguf", { mmproj: path.join(d, "mmproj-F16.gguf") }), m(casa, "Privato.gguf", { own: undefined, aggiunto: path.join(casa, "Privato.gguf") }), { engine: "lmstudio", path: "" } as any]);
  assert.deepEqual(elenco.modelli, [{ nome: "Grande Q2", repo: "tizio/Grande-GGUF", file: ["Grande-Q2-00001-of-00002.gguf", "Grande-Q2-00002-of-00002.gguf", "mmproj-F16.gguf"], gb: 0 }]); assert.equal(fuori, 1);
  const t = JSON.stringify(elenco); assert.ok(!t.includes("Privato") && !t.includes(path.basename(TMP)), "niente che dica di chi è il computer");
});
test("elenco: di là si ritrovano i percorsi nel repository, e si dice che cosa c'è già e che cosa non c'è più", async () => {
  metti("tizio/Presente-GGUF", "Presente-Q4.gguf"); const chiesti: string[] = [], cerca = async (r: string) => { chiesti.push(r); if (r === "tizio/Sparito-GGUF") throw new Error("repository non trovato"); return [["Q2/Nuovo-Q2-00001-of-00002.gguf", 6e9], ["Q2/Nuovo-Q2-00002-of-00002.gguf", 5e9], ["mmproj-F16.gguf", 1e9], ["altra/mmproj-F16.gguf", 2e9], ["altra/Terzo.gguf", 3e9]].map(([p, size]) => ({ path: p as string, size: size as number })); };
  const v = (repo: string, ...file: string[]) => ({ nome: file[0], repo, file, gb: 1 }), c = catalogo()[0], l = await controlla({ tipo: "vertex-modelli", versione: 1, modelli: [v("tizio/Presente-GGUF", "Presente-Q4.gguf"), v("tizio/Nuovo-GGUF", "Nuovo-Q2-00001-of-00002.gguf", "Nuovo-Q2-00002-of-00002.gguf", "mmproj-F16.gguf"), v("tizio/Nuovo-GGUF", "Terzo.gguf", "mmproj-F16.gguf"), v("tizio/Nuovo-GGUF", "Tolto.gguf"), v("tizio/Sparito-GGUF", "A.gguf"), v(c.repo, path.basename(c.files[0]))] }, cerca);
  assert.deepEqual(l.map(x => x.stato), ["presente", "scaricabile", "scaricabile", "assente", "assente", "scaricabile"]);
  assert.deepEqual(l[1].files, ["Q2/Nuovo-Q2-00001-of-00002.gguf", "Q2/Nuovo-Q2-00002-of-00002.gguf", "mmproj-F16.gguf"]); assert.equal(l[1].gb, 12); assert.deepEqual(l[2].files, ["altra/Terzo.gguf", "altra/mmproj-F16.gguf"]);
  assert.match(l[3].perche!, /tolto o rinominato/); assert.match(l[4].perche!, /non trovato/); assert.equal(l[5].id, c.id, "un modello del catalogo arriva con la versione provata"); assert.deepEqual(chiesti.sort(), ["tizio/Nuovo-GGUF", "tizio/Sparito-GGUF"], "ogni repository si chiede una volta");
});
test("elenco: un file scritto da altri non può scrivere fuori dalla cartella dei modelli", async () => {
  const no = async () => assert.fail("non si deve chiedere niente"), con = (...modelli: unknown[]) => controlla({ tipo: "vertex-modelli", versione: 1, modelli }, no as any);
  for (const x of [null, [], "x", {}, { tipo: "altro", modelli: [] }, { tipo: "vertex-modelli", modelli: "x" }]) await assert.rejects(controlla(x, no as any), /non è un elenco/);
  for (const x of [null, 3, { repo: "../../x", file: ["a.gguf"] }, { repo: "a/b", file: ["../a.gguf"] }, { repo: "a/b", file: ["C:\\a.gguf"] }, { repo: "a/b", file: ["a.exe"] }, { repo: "a/b", file: [] }, { repo: "a/b", file: "a.gguf" }, { repo: "a/b?x=1", file: ["a.gguf"] }, { repo: "https://x.it/a", file: ["a.gguf"] }]) await assert.rejects(con(x), /nessun modello/, JSON.stringify(x));
});
test("elenco: salvare in Download non sovrascrive niente", () => { const d = path.join(TMP, "Download"); fs.mkdirSync(d); const a = salva("vertex.json", "1", d), b = salva("vertex.json", "2", d); assert.deepEqual([a, b].map(x => path.basename(x)), ["vertex.json", "vertex (2).json"]); assert.equal(fs.readFileSync(a, "utf8"), "1"); });
test("elenco: dalla pagina si esporta e si importa, con errori leggibili", async () => {
  const s = await serve(0), base = `http://127.0.0.1:${(s.address() as any).port}/api/`, chiedi = async (p: string, b?: unknown) => { const r = await fetch(base + p, { method: "POST", headers: { "x-vertex": "1", "content-type": "application/json" }, body: JSON.stringify(b || {}) }); return { stato: r.status, j: await r.json() as any }; };
  try { const e = await chiedi("export"); assert.equal(e.stato, 200); assert.match(e.j.nome, /^vertex-modelli-\d{4}-\d\d-\d\d\.json$/); assert.equal(JSON.parse(e.j.text).tipo, "vertex-modelli"); assert.equal(e.j.salvato, undefined);
    const i = await chiedi("import", { a: 1 }); assert.equal(i.stato, 422); assert.match(i.j.error, /non è un elenco/); } finally { s.close(); s.closeAllConnections(); }
});
test("download: lo spazio dei download in corso si conta, così più modelli insieme non riempiono il disco", async () => {
  const vero = globalThis.fetch, libero = fs.statfsSync(DIRS.data), gb = libero.bavail * libero.bsize; globalThis.fetch = (async () => new Response(JSON.stringify([{ type: "file", path: "Un-Q4.gguf", size: 1e9 }]))) as any;
  jobs.set("finto|x", { id: "finto|x", name: "x", done: 0, total: gb - 3e9, state: "scarico", ac: new AbortController() }); try { await assert.rejects(downloadModel("tizio/Un-GGUF", ["Un-Q4.gguf"], "Un"), /spazio su disco insufficiente/); assert.ok(!fs.existsSync(cartellaDi("tizio/Un-GGUF"))); } finally { jobs.delete("finto|x"); globalThis.fetch = vero; }
});
