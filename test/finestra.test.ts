import { TMP } from "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path";
const { autoCtx, llamaArgs, ownCache, ownCtx, riduci } = await import("../src/backends/llama.ts"), { listModels, weigh } = await import("../src/models.ts"), { DIRS, loadSettings, saveSettings } = await import("../src/config.ts");
const { catalogo } = await import("../src/consigli.ts"), { haBozze } = await import("../src/backends/piano.ts"), { sistema } = await import("../src/sistema/index.ts"), consigliati = (nostro: boolean) => catalogo(Infinity, nostro).map(c => c.id);
/** Un GGUF minimo: metadati e intestazioni dei tensori, senza pesi veri. */
function gguf(name: string, kv: Record<string, any>, tensors: string[]) {
  const p: Buffer[] = [], u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); p.push(b); }, u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); p.push(b); }, str = (s: string) => { u64(Buffer.byteLength(s)); p.push(Buffer.from(s)); };
  p.push(Buffer.from("GGUF")); u32(3); u64(tensors.length); u64(Object.keys(kv).length);
  for (const [k, v] of Object.entries(kv)) { str(k); if (typeof v === "string") { u32(8); str(v); } else if (Array.isArray(v)) { u32(9); u32(4); u64(v.length); v.forEach(u32); } else { u32(4); u32(v); } }
  tensors.forEach((t, i) => { str(t); u32(1); u64(32); u32(0); u64(i * 128); }); const f = path.join(TMP, name); fs.writeFileSync(f, Buffer.concat([...p, Buffer.alloc(64 + tensors.length * 128)])); return f;
}
test("memoria del contesto calcolata strato per strato (Gemma 4: pochi strati globali, con una sola testa)", () => {
  const A = "gemma4", f = gguf("g.gguf", { "general.architecture": A, [A + ".block_count"]: 12, [A + ".embedding_length"]: 3840, [A + ".attention.head_count"]: 16, [A + ".attention.head_count_kv"]: [8, 8, 8, 8, 8, 1, 8, 8, 8, 8, 8, 1], [A + ".attention.key_length"]: 512, [A + ".attention.key_length_swa"]: 256, [A + ".attention.sliding_window"]: 1024, [A + ".attention.sliding_window_pattern"]: [1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0] }, Array.from({ length: 12 }, (_, i) => `blk.${i}.attn_q.weight`)), w = weigh({ path: f });
  assert.equal(w.kvPerToken, 2 * 1 * 512 * 4); assert.equal(Math.round(w.kvFixed), Math.round(10 * 8 * 256 * 4 * 5120 / 2 ** 20));
  // Inkling 2: 24 strati, quelli da 6 a 17 percorsi tre volte. Misurato: 8 strati globali e 40 a finestra.
  const I = "inkling2_loop", k = weigh({ path: gguf("i.gguf", { "general.architecture": I, [I + ".block_count"]: 24, [I + ".embedding_length"]: 2304, [I + ".loop.count"]: 3, [I + ".loop.start"]: 6, [I + ".loop.end"]: 18, [I + ".attention.head_count"]: 24, [I + ".attention.head_count_kv"]: Array(24).fill(8), [I + ".attention.key_length"]: 128, [I + ".attention.key_length_swa"]: 128, [I + ".attention.sliding_window"]: 1024, [I + ".attention.sliding_window_pattern"]: Array.from({ length: 24 }, (_, i) => +(i % 6 !== 5)) }, Array.from({ length: 24 }, (_, i) => `blk.${i}.attn_q.weight`)) }); assert.equal(k.kvPerToken, 8 * 4096); assert.equal(k.kvFixed, 40 * 4096 * 5120 / 2 ** 20); assert.equal(k.win, 1024);
});
test("finestra automatica: ampia quando costa poco, ridotta quando toglierebbe spazio al modello", () => {
  const moe: any = { moe: true, ctxTrain: 1048576 }, q = { experts: 9312, lazy: 10987, rest: 2004, kvPerToken: 22528, kvFixed: 0 }, dense: any = { ctxTrain: 262144 }, d = { experts: 0, lazy: 0, rest: 4000, kvPerToken: 65536, kvFixed: 0 };
  assert.equal(autoCtx(moe, 7300, q), 65536); assert.ok(autoCtx(moe, 5000, q) < 65536); assert.equal(autoCtx(dense, 7300, d), 65536); assert.ok(autoCtx(dense, 6000, d) < 65536); assert.equal(autoCtx({ ctxTrain: 8192 } as any, 7300, d), 8192); assert.equal(autoCtx(dense, undefined, undefined), 32768);
});
test("finestra oltre 131.072: solo a mano, solo con i modelli misurati, e mai più di quanto ci sta", () => {
  const q: any = { path: "q.gguf", arch: "qwen4exp", moe: true, engram: true, sizeGB: 21, ctxTrain: 1048576, mmproj: "f.gguf" }, w = { experts: 9312, lazy: 10987, rest: 2004, kvPerToken: 22528, kvFixed: 0 }, i: any = { path: "i.gguf", arch: "inkling2_loop", moe: true, ctxTrain: 1048576 }, k = { experts: 6915, lazy: 0, rest: 1166, kvPerToken: 32768, kvFixed: 800, win: 1024 };
  const g: any = { path: "g.gguf", arch: "gemma4", moe: true, sizeGB: 14.2, ctxTrain: 262144 }, wg = { experts: 12251, lazy: 0, rest: 1323, kvPerToken: 20480, kvFixed: 1000, win: 1024 }, r = (m: any, x: any, mb: number, c = 524288, foto = false) => riduci(m, c, foto, mb, x, true);
  assert.deepEqual([7581, 7340, 7000, 6600, 6000].map(mb => r(q, w, mb)), [524288, 524288, 524288, 393216, 262144]); assert.deepEqual([r(i, k, 7581), r(g, wg, 7581), r(q, w, 7581, 100000), r(q, w, 7581, 32768)], [262144, 131072, 100000, 32768]); assert.equal(ownCtx(q, 16000, w, false, 30000, false), 131072);
  // Le foto le legge il processore: la finestra resta quella, altrimenti la chat dovrebbe buttare via metà di ciò che ricorda.
  const a = (ctx: number, vision = false, own = true) => llamaArgs({ model: q, ctx, vision }, 7581, w, 20, own, false), v = (x: string[], o: string) => x[x.indexOf(o) + 1]; assert.equal(r(q, w, 7581, 524288, true), 524288); assert.ok(a(524288, true).includes("--no-mmproj-offload") && !a(131072, true).includes("--no-mmproj-offload"));
  assert.deepEqual([a(131072), a(262144), a(524288), a(262144, false, false)].map(x => v(x, "-ctk")), ["q8_0", "q4_0", "q4_0", "q8_0"]); assert.deepEqual([7581, 7340, 7000].map(mb => { const c = ownCache(q, 524288, false, mb, w, false); return [c.ub, c.cache >= 250]; }), [[3072, true], [2048, true], [1024, true]]); assert.throws(() => a(1048576), /VRAM insufficiente/);
  // Con il motore ufficiale: fino a 131.072 decide l'utente, oltre solo se resta tutto sulla scheda. Senza sapere quanta memoria c'è non si va oltre.
  const d: any = { ctxTrain: 1048576 }, wd = { experts: 0, lazy: 0, rest: 4000, kvPerToken: 8192, kvFixed: 0 }, u = (c: number, mb?: number) => riduci(d, c, false, mb, wd, false); assert.deepEqual([u(262144, 7500), u(524288, 7500), u(524288, 5000), u(131072, 3000), u(524288)], [262144, 524288, 65536, 131072, 131072]);
  assert.deepEqual([600000, 524288, 0, 100].map(ctx => saveSettings({ ctx }).ctx), [524288, 524288, 0, 2048]); fs.rmSync(path.join(DIRS.data, "settings.json"));
});
test("finestra ampia: alla seconda domanda non si rileggono decine di migliaia di token di brani", async () => {
  const { composeUser } = await import("../src/context.ts"), text = Array.from({ length: 12000 }, (_, i) => `Il magazzino ${i} riceve le consegne il giorno ${i % 28 + 1} e poi le manda alla filiale vicina.`).join("\n\n"), count = async (t: string) => Math.ceil(t.length / 3), d: any = { id: "g", chat: "x", name: "grande.txt", kind: "txt", text, path: "", tokens: await count(text), pages: 0 };
  const n = async (ctx: number, nuovo: boolean) => count((await composeUser({ ctx, count } as any, "In quale giorno riceve il magazzino?", nuovo ? [d] : [], [d], [])).sent), [stretta, ampia] = [await n(131072, false), await n(524288, false)];
  assert.equal(ampia, stretta); assert.ok(ampia > 9000 && ampia < 17000, String(ampia)); assert.ok(await n(524288, true) > 3 * await n(131072, true), "il primo messaggio invece usa la finestra che c'è");
});
test("impostazioni della 0.1: la finestra fissa di serie diventa automatica, una scelta diversa resta", () => {
  const f = path.join(DIRS.data, "settings.json"); fs.writeFileSync(f, '{"ctx":32768,"model":"x"}'); assert.equal(loadSettings().ctx, 0); assert.equal(loadSettings().model, "x"); saveSettings({ ctx: 32768 }); assert.equal(loadSettings().ctx, 32768);
  fs.writeFileSync(f, '{"ctx":16384}'); assert.equal(loadSettings().ctx, 16384); fs.rmSync(f);
});
test("modelli più grandi della memoria: consigliati solo dove c'è il motore di Vertex", () => {
  assert.deepEqual(consigliati(true).filter(c => !consigliati(false).includes(c)), ["gemma26", "bonsai", "nemotron", "flash", "llama70", "ripple"]);
});
test("un livello di contesto su quattro nei modelli ibridi, bozze nello stesso file, pesi ternari", () => {
  // Come in Qwen3.8 27B: il livello 0 tiene uno stato fisso e non occupa memoria del contesto, l'ultimo è quello delle bozze.
  const A = "qwen35", kv = { "general.architecture": A, "general.file_type": 143, [A + ".block_count"]: 3, [A + ".nextn_predict_layers"]: 1, [A + ".embedding_length"]: 512, [A + ".attention.head_count"]: 8, [A + ".attention.head_count_kv"]: 2, [A + ".attention.key_length"]: 64, [A + ".attention.value_length"]: 64 };
  fs.mkdirSync(DIRS.models, { recursive: true }); const f = path.join(DIRS.models, "Bonsai-mtp.gguf"); fs.renameSync(gguf("t.gguf", kv, ["token_embd.weight", "blk.0.ssm_in.weight", "blk.0.attn_norm.weight", "blk.0.ffn_up.weight", "blk.1.attn_q.weight", "blk.1.ffn_up.weight", "blk.1.ffn_down.weight", "blk.2.nextn.eh_proj.weight", "blk.2.ffn_up.weight", "output.weight"]), f); fs.renameSync(gguf("t.gguf", { "general.architecture": "clip" }, ["v.blk.0.attn_q.weight"]), path.join(DIRS.models, "Bonsai-mmproj-Q8_0.gguf"));
  const w = weigh({ path: f }), mb = (n: number) => n * 128 / 2 ** 20; assert.equal(w.mtp, mb(2)); assert.deepEqual(w.ffn, [mb(1), mb(2)]); assert.equal(w.emb, mb(1)); assert.equal(w.kvPerToken, 2 * 2 * 64 * 2);
  const l = listModels().filter(m => m.own); assert.deepEqual(l.map(m => [m.id, m.ternario, m.vision]), [["Bonsai-mtp", true, true]]); fs.rmSync(DIRS.models, { recursive: true });
});
test("modelli di bozze: si abbinano a quello denso accanto e non compaiono da soli", () => {
  const dir = path.join(DIRS.models, "Grande"); fs.mkdirSync(path.join(dir, "bozze"), { recursive: true }); fs.mkdirSync(path.join(DIRS.models, "Onda"), { recursive: true }); const fai = (n: string, arch: string, altro = {}) => fs.renameSync(gguf("t.gguf", { "general.architecture": arch, ...altro }, ["output.weight", "token_embd.weight", "blk.0.attn_q.weight"]), path.join(DIRS.models, n));
  fai("Grande/Grande-IQ2.gguf", "llama"); fai("Grande/bozze/Piccolo-Q4.gguf", "llama"); fai("Grande/Esperti.gguf", "x", { "x.expert_count": 8 }); fai("Onda/Onda.gguf", "ricursive"); fai("Onda/Onda-DFlash2-Q4.gguf", "dflash");
  const l = listModels().filter(m => m.own), b = (id: string) => l.find(m => m.id === id)?.bozza; assert.deepEqual(l.map(m => m.id).sort(), ["Esperti", "Grande-IQ2", "Onda"]); assert.equal(b("Grande-IQ2"), path.join(dir, "bozze", "Piccolo-Q4.gguf")); assert.equal(b("Onda"), path.join(DIRS.models, "Onda", "Onda-DFlash2-Q4.gguf"));
  // A quelli a esperti si abbina solo sui Mac, e si usa soltanto se è quello giusto per quel tipo di modello: qui non lo è.
  assert.equal(b("Esperti"), sistema.unificata ? path.join(dir, "bozze", "Piccolo-Q4.gguf") : undefined); assert.equal(haBozze({ arch: "x", moe: true, bozza: path.join(dir, "bozze", "Piccolo-Q4.gguf") }), false);
  // Fuori dai livelli resta sulla scheda solo l'uscita: la tabella delle parole sta in RAM.
  assert.equal(weigh({ path: path.join(dir, "Grande-IQ2.gguf") }).head, 128 / 2 ** 20); fs.rmSync(DIRS.models, { recursive: true });
});
test("due modelli con lo stesso nome si vedono tutti e due, e quello di prima non cambia nome", async () => {
  const { catalogState, ORIGINE } = await import("../src/downloads.ts"), F = "Inkling-2-Mini-UD-Q2_K_XL", dir = (d: string) => path.join(DIRS.models, d), mio = dir("Inkling-2-Mini"), suo = dir("Huihui-Inkling-2-Mini-abliterated");
  const fai = (d: string, giorno: number, n = F, arch = "x") => { fs.mkdirSync(d, { recursive: true }); const f = path.join(d, n + ".gguf"); fs.renameSync(gguf("t.gguf", { "general.architecture": arch }, ["output.weight"]), f); fs.utimesSync(f, giorno, giorno); return f; }, ids = () => Object.fromEntries(listModels().filter(m => m.own).map(m => [m.id, path.dirname(m.path)])), accanto = (d: string) => `${F} (${path.basename(d)})`;
  const qui = () => catalogState(listModels(), true, 8).find(c => c.id === "inkling")!.state, s = path.join(DIRS.data, "settings.json"); fs.rmSync(DIRS.models, { recursive: true, force: true }); // se la prova prima si è interrotta
  fs.writeFileSync(s, JSON.stringify({ modelDirs: [DIRS.models] })); // senza, si vedono anche i modelli veri di chi lancia i test (LM Studio)
  fai(suo, 2000); assert.deepEqual(ids(), { [F]: suo }); fs.writeFileSync(path.join(suo, ORIGINE), "huihui-ai/Huihui-Inkling-2-Mini-abliterated-GGUF"); assert.equal(qui(), "assente", "quello di un altro autore non è quello del catalogo");
  // Nell'ordine dei file viene prima "Huihui", ma il nome semplice è di chi c'era già. E viceversa.
  const f = fai(mio, 1000); assert.deepEqual(ids(), { [F]: mio, [accanto(suo)]: suo }); assert.equal(listModels()[0].path, f); fs.utimesSync(f, 3000, 3000); assert.deepEqual(ids(), { [F]: suo, [accanto(mio)]: mio });
  assert.equal(qui(), "incompleto", "manca la parte per le immagini"); fs.writeFileSync(path.join(mio, "mmproj-F16.gguf"), ""); assert.equal(qui(), "pronto");
  // La stessa cosa scaricata anche da LM Studio non si ripete; i pezzi che accompagnano un modello non compaiono.
  const lm = path.join(TMP, "lm", "unsloth", "Inkling-2-Mini-GGUF"); fai(lm, 4000); fai(suo, 1, "dspark-Inkling-2-Mini-BF16", "altro"); fs.writeFileSync(s, JSON.stringify({ modelDirs: [DIRS.models, path.join(TMP, "lm")] }));
  assert.deepEqual(listModels().filter(m => m.engine === "llama").map(m => m.path).sort(), [path.join(mio, F + ".gguf"), path.join(suo, F + ".gguf")].sort()); fs.rmSync(s); fs.rmSync(DIRS.models, { recursive: true });
});
test.after(() => { setTimeout(() => process.exit(), 50); });
