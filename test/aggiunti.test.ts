// "Aggiungi un modello dal PC": file che l'utente ha già, controllati e usati da dove si trovano.
import { TMP } from "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path"; import http from "node:http";
const { aggiungi, aggiungiTutti, controlla, DaRinominare, togli } = await import("../src/aggiunti.ts"), { listModels } = await import("../src/models.ts"), { DIRS, loadSettings, saveSettings } = await import("../src/config.ts"), { serve } = await import("../src/server.ts");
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
/** Un modello vero in due parti e la sua parte per le immagini, con i nomi dati. */
const inParti = (dir: string, nomi: string[], di = nomi.length) => nomi.map((x, i) => gguf(qui(dir, x), { ...(i ? {} : { "general.architecture": "llama", "llama.embedding_length": 64, "tokenizer.chat_template": "{{ messages }}" }), "split.no": i, "split.count": di }, i ? ["blk." + i + ".attn_q.weight"] : undefined));
test("una parte rinominata dal browser: si riconosce, si chiede, si rinomina e il modello è uno solo", () => {
  const [una, due] = inParti("doppio", ["Qwen-IQ4-00001-of-00002 (1).gguf", "Qwen-IQ4-00002-of-00002.gguf"]), giusta = qui("doppio", "Qwen-IQ4-00001-of-00002.gguf"), occhi = vista(qui("doppio", "mmproj-BF16.gguf"));
  saveSettings({ modelFiles: [{ path: una, da: 1 }], model: "Qwen-IQ4-00001-of-00002 (1)" }); assert.equal(trova(una), undefined, "da sola non è un modello intero, anche se la 0.8.3 l'aveva accettata");
  for (const scelti of [[una], [due], [una, due, occhi]]) assert.throws(() => aggiungiTutti(scelti), (e: any) => e instanceof DaRinominare && e.nomi.length === 1 && e.nomi[0].da === una && e.nomi[0].a === giusta && /\(1\)\.gguf → Qwen-IQ4-00001-of-00002\.gguf/.test(e.message)); assert.ok(fs.existsSync(una), "senza un sì non si tocca niente");
  const r = aggiungiTutti([una, due, occhi], true); assert.equal(r.length, 1); assert.deepEqual([r[0].model.id, r[0].model.path, r[0].model.vision, r[0].parti, r[0].gia], ["Qwen-IQ4", giusta, true, 2, false]); assert.deepEqual([fs.existsSync(una), fs.existsSync(giusta)], [false, true]);
  assert.deepEqual(loadSettings().modelFiles.map(x => x.path), [giusta]); assert.equal(loadSettings().model, "Qwen-IQ4"); for (const x of [giusta, due, occhi]) { const g = aggiungi(x); assert.deepEqual([g.gia, g.model.id, g.parti], [true, "Qwen-IQ4", 2]); } saveSettings({ modelFiles: [], model: "" });
});
test("parti: nomi del Finder, copie, nomi persi o scambiati", () => {
  const [a, b] = inParti("copie", ["M-00001-of-00002 copia.gguf", "M-00002-of-00002(2).gguf"]); assert.deepEqual(controlla(b).nomi.map(x => path.basename(x.da)), [a, b].map(x => path.basename(x))); assert.equal(aggiungi(a, true).parti, 2); togli(qui("copie", "M-00001-of-00002.gguf"));
  inParti("buono", ["M-00001-of-00002.gguf", "M-00002-of-00002.gguf"]); const doppia = inParti("buono", ["M-00001-of-00002 (1).gguf"], 2)[0]; assert.deepEqual(controlla(doppia).nomi, [], "la parte con il nome giusto c'è già"); assert.equal(aggiungi(doppia).model.path, qui("buono", "M-00001-of-00002.gguf")); saveSettings({ modelFiles: [] });
  assert.throws(() => aggiungi(inParti("perso", ["modello.gguf", "M-00002-of-00002.gguf"])[0]), /parte 1 di un modello diviso in 2.*-00001-of-00002\.gguf/); inParti("scambio", ["M-00002-of-00002.gguf", "M-00001-of-00002.gguf"]); assert.throws(() => aggiungi(qui("scambio", "M-00001-of-00002.gguf")), /scambiati/);
  assert.throws(() => aggiungi(inParti("manca", ["M-00001-of-00003 (1).gguf", "M-00002-of-00003.gguf"], 3)[1]), /manca M-00003-of-00003\.gguf/); const unico = inParti("unico", ["M-00001-of-00001 (1).gguf"])[0]; assert.deepEqual([controlla(unico).file, controlla(unico).nomi], [unico, []]);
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
  const f = modello(qui("server", "Dal-Server.gguf")); assert.equal((await req("POST", "models", { path: f }, {})).s, 403, "solo dalla pagina di Vertex"); const r = await req("POST", "models", { path: f }); assert.deepEqual([r.s, r.j.modelli.length, r.j.modelli[0].id, r.j.modelli[0].gia, r.j.modelli[0].parti], [200, 1, "Dal-Server", false, 1]);
  const due = inParti("server2", ["S-00001-of-00002 (1).gguf", "S-00002-of-00002.gguf"]), chiede = await req("POST", "models", { path: due }); assert.deepEqual([chiede.s, chiede.j], [200, { rinomina: [{ da: "S-00001-of-00002 (1).gguf", a: "S-00001-of-00002.gguf" }], path: due }]); const fatto = await req("POST", "models", { path: chiede.j.path, rinomina: true }); assert.deepEqual([fatto.s, fatto.j.modelli[0].id, fatto.j.modelli[0].parti], [200, "S", 2]); assert.equal((await req("DELETE", "models", { path: qui("server2", "S-00001-of-00002.gguf") })).s, 200);
  assert.equal((await req("GET", "state?fresh=1")).j.models.find((m: any) => m.id === "Dal-Server").aggiunto, f); const no = await req("POST", "models", { path: qui("falso.gguf") }); assert.equal(no.s, 422); assert.match(no.j.error, /non è un GGUF/);
  assert.equal((await req("POST", "remove", { id: "Dal-Server" })).s, 400, "non si elimina dal disco un file che non è di Vertex"); fs.renameSync(f, f + ".via"); assert.deepEqual((await req("GET", "state?fresh=1")).j.assenti, [f]);
  assert.equal((await req("DELETE", "models", { path: f })).s, 200); assert.equal((await req("DELETE", "models", { path: f })).s, 404); assert.deepEqual((await req("GET", "state?fresh=1")).j.assenti, []); s.close(); s.closeAllConnections();
});
test("Mac: un nome con gli accenti, come lo restituisce la finestra di scelta, è lo stesso file", { skip: process.platform !== "darwin" }, () => {
  const [una, due] = inParti("università", ["Modèle-Q4-00001-of-00002.gguf", "Modèle-Q4-00002-of-00002.gguf"]), scomposto = (x: string) => x.normalize("NFD"); assert.notEqual(scomposto(due), due);
  const r = aggiungi(scomposto(due)); assert.deepEqual([r.gia, r.parti, r.model.path.normalize(), r.model.id.normalize()], [false, 2, una.normalize(), "Modèle-Q4"]); assert.equal(aggiungi(una).gia, true); assert.equal(aggiungiTutti([una, scomposto(una), scomposto(due)]).length, 1); assert.equal(loadSettings().modelFiles.length, 1); assert.equal(togli(una), true); assert.equal(loadSettings().modelFiles.length, 0);
});
test("Mac: la finestra di scelta è scritta in un modo che macOS capisce", { skip: process.platform !== "darwin" }, async () => {
  // Il pannello si prepara davvero, ma non si mostra: al posto della scelta si rilegge ciò che è stato impostato.
  const { spawnSync } = await import("node:child_process"), { PANNELLO } = await import("../src/sistema/macos.ts"), mostra = 'p.runModal == 1 ? p.URLs.js.map(x => x.path.js).join("\\n") : ""', attiva = "app.activateIgnoringOtherApps(true);"; assert.ok(PANNELLO.includes(mostra) && PANNELLO.includes(attiva));
  for (const cartella of ["1", ""]) { const titolo = `L'"è" \\ $(boh)`, r = spawnSync("osascript", ["-l", "JavaScript", "-e", PANNELLO.replace(attiva, "").replace(mostra, "JSON.stringify([p.message.js, p.canChooseDirectories, p.canChooseFiles, p.allowsMultipleSelection, Number(p.level)])"), titolo, cartella], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); assert.deepEqual(JSON.parse(r.stdout), [titolo, !!cartella, !cartella, !cartella, 8]); }
  // Più file scelti: al posto del pannello risponde un elenco già pronto, letto con lo stesso codice.
  const scelti = ["/tmp/uno (1).gguf", "/tmp/è due.gguf"], r = spawnSync("osascript", ["-l", "JavaScript", "-e", PANNELLO.replace(attiva, "").replace("p.runModal == 1", "true").replace("p.URLs.js", `$([${scelti.map(x => `$.NSURL.fileURLWithPath(${JSON.stringify(x)})`)}]).js`), "t", ""], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); assert.deepEqual(r.stdout.trim().normalize().split("\n"), scelti); // la "è" torna in due caratteri
});
test.after(() => setTimeout(() => process.exit(), 100));
