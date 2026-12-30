// "Aggiungi un modello dal PC": file che l'utente ha già, controllati e usati da dove si trovano.
import { TMP } from "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path"; import http from "node:http";
const { aggiungi, controlla, togli } = await import("../src/aggiunti.ts"), { listModels } = await import("../src/models.ts"), { DIRS, loadSettings, saveSettings } = await import("../src/config.ts"), { serve } = await import("../src/server.ts");
const D = path.join(TMP, "Download è qui"), qui = (...p: string[]) => path.join(D, ...p); fs.mkdirSync(D, { recursive: true });
fs.writeFileSync(path.join(DIRS.data, "settings.json"), JSON.stringify({ v: 2, modelDirs: [DIRS.models] })); // senza, si vedono anche i modelli veri di chi lancia i test
/** Un GGUF minimo: metadati e pesi vuoti. taglia: byte tolti dalla fine. */
function gguf(f: string, kv: Record<string, string | number>, pesi = ["token_embd.weight", "blk.0.attn_q.weight"], taglia = 0) {
  const p: Buffer[] = [], u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); p.push(b); }, u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); p.push(b); }, str = (s: string) => { u64(Buffer.byteLength(s)); p.push(Buffer.from(s)); };
  p.push(Buffer.from("GGUF")); u32(3); u64(pesi.length); u64(Object.keys(kv).length); for (const [k, v] of Object.entries(kv)) { str(k); if (typeof v === "string") { u32(8); str(v); } else { u32(4); u32(v); } }
  pesi.forEach((t, i) => { str(t); u32(1); u64(32); u32(0); u64(i * 128); }); const b = Buffer.concat(p), dati = Math.ceil(b.length / 32) * 32 + pesi.length * 128; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.concat([b, Buffer.alloc(dati - b.length)]).subarray(0, dati - taglia)); return f;
}
const modello = (f: string, nome = "", largo = 64, altro = {}) => gguf(f, { "general.architecture": "llama", "general.name": nome, "llama.embedding_length": largo, "tokenizer.chat_template": "{{ messages }}", ...altro }), vista = (f: string, nome = "", largo = 64) => gguf(f, { "general.architecture": "clip", "general.type": "mmproj", "general.name": nome, "clip.vision.projection_dim": largo });
const trova = (f: string) => listModels().find(m => m.path === f);

test("si aggiunge un file, resta dov'è e si può togliere dall'elenco", () => {
  const f = modello(qui("Mio-Modello-Q4.gguf")), r = aggiungi(f); assert.deepEqual([r.gia, r.avviso, r.model.id, r.model.aggiunto, r.model.own], [false, undefined, "Mio-Modello-Q4", f, undefined]); assert.equal(aggiungi(f).gia, true); if (process.platform === "win32") assert.equal(aggiungi(f.toUpperCase().replace(/GGUF$/, "gguf")).gia, true); assert.equal(loadSettings().modelFiles.length, 1);
  assert.equal(togli(f), true); assert.equal(togli(f), false); assert.equal(trova(f), undefined); assert.ok(fs.existsSync(f), "il file non si tocca");
});
test("se il file sparisce il modello non si mostra, e torna quando torna il file", () => {
  const f = modello(qui("chiavetta", "Esterno.gguf")); aggiungi(f); fs.renameSync(f, f + ".via"); assert.equal(trova(f), undefined); assert.equal(loadSettings().modelFiles.length, 1); fs.renameSync(f + ".via", f); assert.ok(trova(f)); togli(f);
});
test("un file che non si può usare viene rifiutato con il motivo", () => {
  const no = (f: string, r: RegExp) => assert.throws(() => aggiungi(f), r); fs.writeFileSync(qui("m.safetensors"), "x"); fs.writeFileSync(qui("foto.png"), "x"); fs.writeFileSync(qui("falso.gguf"), "non sono un modello, ma sono abbastanza lungo");
  no(qui("manca.gguf"), /non esiste/); no("relativo.gguf", /non esiste/); no(D, /non esiste/); no(qui("m.safetensors"), /convertito/); no(qui("foto.png"), /solo i file GGUF/); no(qui("falso.gguf"), /non è un GGUF leggibile/);
  no(gguf(qui("a", "tagliato.gguf"), { "general.architecture": "llama" }, undefined, 140), /incompleto/); no(vista(qui("a", "mmproj-F16.gguf")), /accompagna un modello/); no(vista(qui("a", "occhi.gguf")), /accompagna un modello/);
  no(modello(qui("a", "lora.gguf"), "", 64, { "general.type": "adapter" }), /LoRA/); no(modello(qui("a", "cerca.gguf"), "", 64, { "llama.pooling_type": 3 }), /cercare o classificare/); no(gguf(qui("a", "bert.gguf"), { "general.architecture": "nomic-bert" }), /cercare o classificare/); no(gguf(qui("a", "vocabolario.gguf"), { "general.architecture": "llama" }, []), /non c'è un modello/);
  assert.equal(loadSettings().modelFiles.length, 0); assert.match(controlla(gguf(qui("a", "base.gguf"), { "general.architecture": "llama" })).avviso!, /modello di base/);
});
test("un modello diviso in parti: si può scegliere una qualsiasi, ma devono esserci tutte", () => {
  const n = (i: number) => qui("parti", `Grande-Q2-0000${i}-of-00003.gguf`); gguf(n(1), { "general.architecture": "llama" }, []); gguf(n(2), {}); assert.throws(() => aggiungi(n(2)), /diviso in 3 file.*manca Grande-Q2-00003-of-00003\.gguf/); gguf(n(3), {});
  const r = aggiungi(n(3)); assert.deepEqual([r.model.path, r.model.id], [n(1), "Grande-Q2"]); assert.ok(aggiungi(n(1)).gia); togli(n(1));
});
test("la parte per le immagini si prende solo se è di quel modello, anche in una cartella con di tutto", () => {
  const occhi = (f: string) => { const m = trova(f)?.mmproj; return m && path.basename(m); };
  const solo = modello(qui("solo", "Uno-Q4.gguf")); vista(qui("solo", "mmproj-BF16.gguf")); vista(qui("solo", "mmproj-F16.gguf")); aggiungi(solo); assert.equal(occhi(solo), "mmproj-F16.gguf");
  const largo = modello(qui("largo", "Due-Q4.gguf"), "", 128); vista(qui("largo", "mmproj-F16.gguf")); aggiungi(largo); assert.equal(occhi(largo), undefined, "numeri diversi: non è suo");
  const gemma = modello(qui("misto", "gemma-4-12B-it-Q4_0.gguf")), altro = modello(qui("misto", "Altro-7B-Q4.gguf"), "Altro 7B"), ignoto = modello(qui("misto", "Ignoto-9B.gguf"), "Ignoto"); vista(qui("misto", "mmproj-F16.gguf"), "Sconosciuto"); vista(qui("misto", "mmproj-gemma-4-12B-it-BF16.gguf"), "x"); vista(qui("misto", "mmproj-BF16.gguf"), "Altro-7B");
  for (const f of [gemma, altro, ignoto]) aggiungi(f); assert.deepEqual([gemma, altro, ignoto].map(occhi), ["mmproj-gemma-4-12B-it-BF16.gguf", "mmproj-BF16.gguf", undefined]); assert.equal(listModels().filter(m => m.engine === "llama").length, 5, "gli altri file della cartella non entrano da soli"); saveSettings({ modelFiles: [] });
});
test("un modello aggiunto non prende il nome di uno che c'era, e una copia si riconosce", () => {
  const mio = modello(path.join(DIRS.models, "Casa", "Stesso-Q4.gguf"), "a"), dopo = modello(qui("altra", "Stesso-Q4.gguf"), "bb"), copia = modello(qui("Casa", "Stesso-Q4.gguf"), "a"); fs.utimesSync(mio, 9, 9); fs.utimesSync(dopo, 1, 1); // il file aggiunto è più vecchio, ma nell'elenco arriva dopo
  assert.equal(aggiungi(dopo).model.id, "Stesso-Q4 (altra)"); assert.equal(trova(mio)?.id, "Stesso-Q4"); assert.throws(() => aggiungi(copia), /È una copia/); assert.equal(loadSettings().modelFiles.length, 1); saveSettings({ modelFiles: [] }); fs.rmSync(path.join(DIRS.models, "Casa"), { recursive: true });
});
test("dal server: aggiungere, vedere dove sta, sapere che manca, togliere", async () => {
  const P = 48000 + process.pid % 1500 + 1500, s = await serve(P), req = (method: string, p: string, corpo?: any, h: any = { "x-vertex": "1" }) => new Promise<{ s: number; j: any }>((ok, no) => { const r = http.request({ host: "127.0.0.1", port: P, method, path: "/api/" + p, headers: { ...h, ...(corpo ? { "content-length": Buffer.byteLength(JSON.stringify(corpo)) } : {}) } }, x => { let b = ""; x.on("data", d => b += d); x.on("end", () => ok({ s: x.statusCode!, j: JSON.parse(b) })); }); r.on("error", no); r.end(corpo ? JSON.stringify(corpo) : ""); });
  const f = modello(qui("server", "Dal-Server.gguf")); assert.equal((await req("POST", "models", { path: f }, {})).s, 403, "solo dalla pagina di Vertex"); const r = await req("POST", "models", { path: f }); assert.deepEqual([r.s, r.j.id, r.j.gia], [200, "Dal-Server", false]);
  assert.equal((await req("GET", "state?fresh=1")).j.models.find((m: any) => m.id === "Dal-Server").aggiunto, f); const no = await req("POST", "models", { path: qui("falso.gguf") }); assert.equal(no.s, 422); assert.match(no.j.error, /non è un GGUF/);
  assert.equal((await req("POST", "remove", { id: "Dal-Server" })).s, 400, "non si elimina dal disco un file che non è di Vertex"); fs.renameSync(f, f + ".via"); assert.deepEqual((await req("GET", "state?fresh=1")).j.assenti, [f]);
  assert.equal((await req("DELETE", "models", { path: f })).s, 200); assert.equal((await req("DELETE", "models", { path: f })).s, 404); assert.deepEqual((await req("GET", "state?fresh=1")).j.assenti, []); s.close(); s.closeAllConnections();
});
test("Mac: le finestre di scelta sono scritte in un modo che macOS capisce", { skip: process.platform !== "darwin" }, async () => {
  const { spawnSync } = await import("node:child_process"), l = [...fs.readFileSync(new URL("../src/sistema/macos.ts", import.meta.url), "utf8").matchAll(/scegli\('([^']+)'\)/g)].map(m => m[1]); assert.equal(l.length, 2); for (const x of l) { const r = spawnSync("osacompile", ["-o", path.join(TMP, "scelta.scpt"), "-e", `POSIX path of (${x})`], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); }
});
test.after(() => setTimeout(() => process.exit(), 100));
