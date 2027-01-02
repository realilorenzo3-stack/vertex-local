// Il piano della memoria per qualsiasi modello a esperti, su Mac di ogni grandezza. La stima del motore qui è finta: serve a verificare le scelte.
import "./setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "vertex-piano-")); process.env.VERTEX_DATA = path.join(TMP, "dati");
const { ambienteBozze, conBozze, haBozze, pianifica, leggiStima, opzioni, RIPRENDI } = await import("../src/backends/piano.ts"), { llamaArgs, enginesFor } = await import("../src/backends/llama.ts"), { cacheUnica, ctxUnica, misto } = await import("../src/backends/unica.ts");
const nuovo: any = { path: "n.gguf", arch: "mai-visto", moe: true, ctxTrain: 262144 }, w = { experts: 8000, lazy: 0, rest: 1500, kvPerToken: 20000, kvFixed: 0 };
/** Un motore finto: contesto e memoria di lavoro crescono con finestra e blocco. */
const finta = (extra = 0) => { const viste: string[] = []; return { viste, s: async (ctx: number, ub: number, cache: number) => { viste.push([ctx, ub, cache].join()); const fisso = w.rest + w.kvPerToken * ctx / 2 ** 20 * (ctx > 32768 ? .54 : 1) + ub * .3 + 60 + extra; return { fisso, tutto: fisso + (cache || w.experts) }; } }; };
const per = async (mem: number, ctx = 0, extra = 0) => { const f = finta(extra); return { ...await pianifica(nuovo, w, mem, ctx, false, f.s), viste: f.viste }; };

test("piano: con poca memoria finestra piccola ed esperti dal disco, con tanta tutto in memoria", async () => {
  const m8 = await per(4096), m16 = await per(10900), m64 = await per(49000);
  assert.deepEqual([m8.ctx, (await per(3500)).ctx], [32768, 16384]); assert.ok(!m8.intero && m8.cache >= 1600 && m8.cache < 2300, String(m8.cache)); assert.equal(m8.ub, 1024);
  assert.ok(m16.ctx >= 65536 && (m16.intero || m16.cache >= w.experts / 2)); assert.deepEqual([m64.ctx, m64.ub, m64.intero, m64.cache], [131072, 2048, true, 0]);
  assert.ok(m8.viste.length <= 4 && m64.viste.length === 1, "poche stime: " + m8.viste.length);
});
test("piano: più memoria non peggiora mai la scelta, e la somma non supera mai la memoria", async () => {
  // Il passaggio a "tutto in memoria" può costare finestra, mai sotto 32768: vale di più la velocità.
  let prima = { ctx: 0, intero: false }; for (let mem = 3000; mem <= 20000; mem += 500) { const p = await per(mem), f = await finta().s(p.ctx, p.ub, p.intero ? 0 : p.cache); assert.ok(f.tutto <= mem + 1, `${mem}: ${f.tutto}`); assert.ok(p.intero === prima.intero ? p.ctx >= prima.ctx : p.intero && p.ctx >= 32768, `${mem}: finestra ${p.ctx} dopo ${prima.ctx}`); prima = p; } assert.ok(prima.intero);
});
test("piano: rispetta la finestra chiesta, e dice quanto manca se il modello è troppo grande", async () => {
  assert.equal((await per(4096, 32768)).ctx, 32768); await assert.rejects(per(1900), /troppo grande per questo computer: servono circa 2,\d GB/); await assert.rejects(per(4096, 0, 3000), /troppo grande/);
  await assert.rejects(pianifica(nuovo, w, 4096, 0, false, async () => undefined), /non riesce a stimare/);
});
test("piano: se la finestra chiesta non ci sta vale quella automatica, non un altro motore", async () => {
  // Qwen4 su un Mac da 8 GB, 65536 scelta a mano: con il testo ci sta, con un'immagine no. Prima passava al motore ufficiale, a 1,5 token/s.
  const q: any = { path: "q.gguf", arch: "qwen4exp", moe: true, engram: true, ctxTrain: 1048576 }, wq = { experts: 9312, lazy: 10987, rest: 2004, kvPerToken: 22528, kvFixed: 0 }, no = async () => assert.fail("non serve");
  const testo = await pianifica(q, wq, 4096, 65536, false, no), foto = await pianifica(q, wq, 4096, 65536, true, no); assert.equal(testo.ctx, 65536); assert.ok(testo.cache >= 500); assert.equal(foto.ctx, ctxUnica(q, 4096, wq, true)); assert.ok(foto.ctx < 65536 && foto.cache >= 500, JSON.stringify(foto));
  assert.ok(llamaArgs({ model: q, ctx: foto.ctx, vision: true }, 4096, wq, 8, true, true, foto).includes(String(foto.cache)));
  // Gli altri modelli: è grande la finestra, non il modello. Una finestra piccola che non ci sta resta un errore.
  const g = await per(3500, 131072); assert.ok(g.ctx === (await per(3500)).ctx && g.ctx < 131072); await assert.rejects(per(1900, 65536), /troppo grande/); await assert.rejects(per(1900, 4096), /troppo grande/);
});
test("piano: per i modelli misurati valgono le regole provate, senza stime", async () => {
  const q: any = { path: "q.gguf", arch: "qwen4exp", moe: true, engram: true, ctxTrain: 1048576 }, wq = { experts: 9312, lazy: 10987, rest: 2004, kvPerToken: 22528, kvFixed: 0 };
  const p = await pianifica(q, wq, 4096, 0, false, async () => assert.fail("non serve")); assert.equal(p.ctx, ctxUnica(q, 4096, wq)); assert.deepEqual(p, { ctx: p.ctx, mb: 4096, ...cacheUnica(q, p.ctx, false, 4096, wq) });
});
/** Qwen4 com'è davvero, e la stima che ne dà il motore su un M4 da 16 GB: 10.578 MB di pesi, più contesto e memoria di lavoro. */
const qwen: any = { path: "q.gguf", arch: "qwen4exp", moe: true, engram: true, ctxTrain: 1048576 }, pesi = { experts: 9312, lazy: 10987, rest: 2004, kvPerToken: 22528, kvFixed: 0, mtp: 464, emb: 273, strati: 40, fuori: 432, leggeri: 252, vaglio: 122.2 };
const vera = async (ctx: number, ub: number, _cache: number, otto?: boolean) => ({ fisso: 0, tutto: 10578 + 112 + 22528 * ctx / 2 ** 20 * (ctx > 32768 || otto ? .54 : 1) + ub * .44 });
test("piano, Mac da 16 GB: Qwen4 sta tutto in memoria, con la finestra che basta e il contesto a 8 bit", async () => {
  const p = await pianifica(qwen, pesi, 10922, 0, false, vera, 11465); assert.deepEqual([p.ctx, p.ub, p.intero, p.otto, p.cache], [32768, 512, true, true, 0]); assert.ok(p.mb! <= 11465);
  const a = llamaArgs({ model: qwen, ctx: p.ctx, vision: false }, 10922, pesi, 10, true, true, p); assert.equal(a[a.indexOf("-ctk") + 1], "q8_0"); assert.ok(!a.some(x => /moe/.test(x)));
  // Una finestra più ampia che ci sta per un soffio non si sceglie da soli; se la chiede l'utente, o un documento, sì.
  assert.equal((await pianifica(qwen, pesi, 10922, 0, false, vera, 11650)).ctx, 32768); const largo = await pianifica(qwen, pesi, 10922, 49152, false, vera, 11650); assert.deepEqual([largo.ctx, largo.intero], [49152, true]);
  // Con più memoria la finestra cresce, e il contesto torna a 16 bit dove è piccola.
  assert.equal((await pianifica(qwen, pesi, 16384, 0, false, vera, 17000)).ctx, 131072); assert.equal((await pianifica({ ...qwen, ctxTrain: 32768 }, pesi, 16384, 0, false, vera, 17000)).otto, undefined);
  // Un motore che non sa stimare, o un Mac da 8 GB: valgono le regole di prima.
  assert.equal((await pianifica(qwen, pesi, 10922, 0, false, async () => undefined, 11465)).intero, false); assert.equal((await pianifica(qwen, pesi, 4096, 0, false, vera)).strati, undefined);
});
test("piano, Mac da 16 GB con le bozze: vengono prima della finestra ampia, lo strato si alleggerisce se non avanza posto, e il vaglio si lascia per ultimo", async () => {
  // La stima vera del motore 6, e i MB in più misurati per le bozze.
  const s = async (ctx: number, ub: number, _c: number, otto?: boolean) => ({ fisso: 0, tutto: 10578 + 63 + ctx * .02441 * (otto || ctx > 32768 ? .54 : 1) + ub * .33 }), con = (mb: number, ctx = 0, bozze = true) => pianifica(qwen, pesi, 10922, ctx, false, s, mb, bozze, true), dico = (p: any) => [p.ctx, p.ub, !!p.bozze, !!p.leggera], tutto = (p: any) => [...dico(p), !!p.vaglio, !!p.otto];
  assert.deepEqual(tutto(await con(12050)), [16384, 512, true, false, true, false]); assert.deepEqual(tutto(await con(11970)), [16384, 256, true, false, true, false]); assert.deepEqual(tutto(await con(11775)), [16384, 512, true, true, true, false]); assert.deepEqual(tutto(await con(11700)), [16384, 512, true, true, true, false]); assert.deepEqual(tutto(await con(11600)), [16384, 256, true, true, true, false]); assert.deepEqual(tutto(await con(11500)), [16384, 256, true, true, false, false]);
  // Meno memoria: il contesto va a 8 bit, poi la finestra a 8192, sempre con le bozze. Ancora meno: senza.
  assert.deepEqual(tutto(await con(11430)), [16384, 256, true, true, true, true]); assert.deepEqual(tutto(await con(11300)), [16384, 256, true, true, false, true]); assert.deepEqual(tutto(await con(11250)), [8192, 256, true, true, false, false]); assert.ok(!(await con(11000)).bozze);
  // Quando serve più spazio: prima con lo strato leggero, poi con il contesto a 8 bit, che le tiene anche in una chat lunga, e solo alla fine senza bozze. E dove non convengono non si usano mai.
  assert.deepEqual(tutto(await con(11800, 24576)), [24576, 256, true, true, true, false]); assert.deepEqual(tutto(await con(11700, 24576)), [24576, 256, true, true, false, false]); assert.deepEqual(tutto(await con(11775, 32768)), [32768, 512, true, true, true, true]); assert.deepEqual(tutto(await con(11750, 49152)), [49152, 256, true, true, false, false]); assert.deepEqual(tutto(await con(11775, 65536)).slice(2, 4), [true, true]); assert.deepEqual(tutto(await con(11640, 0, false)), [32768, 512, false, false, false, false]);
  // Su un Mac prima di M3 il vaglio non è misurato: non si usa.
  assert.deepEqual(tutto(await pianifica(qwen, pesi, 10922, 0, false, s, 11775)), [49152, 512, false, false, false, false]);
  // Un file di cui non si sa il vocabolario, o un modello con un'altra grandezza: niente vaglio, il resto non cambia.
  assert.deepEqual(tutto(await pianifica(qwen, { ...pesi, vaglio: undefined }, 10922, 0, false, s, 11775, true)), [16384, 512, true, true, false, false]);
  assert.deepEqual(dico(await pianifica(qwen, { ...pesi, mtp: 0 }, 10922, 0, false, s, 11775, true)), [32768, 512, false, false]); assert.deepEqual(dico(await pianifica({ ...qwen, arch: "gemma4" }, pesi, 10922, 0, false, s, 11775, true)).slice(2), [false, false]);
  for (let mb = 11000; mb < 14500; mb += 50) { const p = await con(mb); if (p.intero) assert.ok(p.mb! <= mb, String(mb)); } assert.ok((await con(14500)).ctx >= 65536);
  const p = await con(11850), a = llamaArgs({ model: qwen, ctx: p.ctx, vision: false }, 10922, pesi, 10, true, true, p), v = (k: string) => a[a.indexOf(k) + 1]; assert.deepEqual([v("--spec-type"), v("--spec-draft-n-max"), v("-ub"), a.includes("-ctk")], ["draft-mtp", RIPRENDI, "512", false]); assert.equal(RIPRENDI, "3");
  assert.ok(!llamaArgs({ model: qwen, ctx: 32768, vision: false }, 10922, pesi, 10, true, true, await con(11300, 32768)).includes("--spec-type")); const b = llamaArgs({ model: qwen, ctx: 32768, vision: false }, 10922, pesi, 10, true, true, await con(11775, 32768)); assert.ok(b.includes("--spec-type") && b[b.indexOf("-ctk") + 1] === "q8_0");
});
test("piano, Mac da 16 GB, chat molto lunga: le bozze restano, e solo pochi strati leggono dal disco", async () => {
  // Misurato con questo piano a 65536: 50 token/s con la chat vuota, 45 con 65.000 token. Il motore occupava 11.758 MB.
  const s = async (ctx: number, ub: number, _c: number, otto?: boolean) => ({ fisso: 0, tutto: 10578 + 63 + ctx * .02441 * (otto || ctx > 32768 ? .54 : 1) + ub * .33 }), con = (mb: number, ctx: number, bozze = true) => pianifica(qwen, pesi, 10922, ctx, false, s, mb, bozze, true), v = (x: string[], k: string) => +x[x.indexOf(k) + 1];
  const p = await con(11775, 65536); assert.deepEqual([p.ctx, p.intero, p.bozze, p.leggera, p.vaglio, p.strati], [65536, false, true, true, true, 5]); assert.ok(p.mb! <= 11775 && p.cache - p.fissi! >= 500);
  const a = llamaArgs({ model: qwen, ctx: p.ctx, vision: false }, 10922, pesi, 10, true, true, p); assert.deepEqual([v(a, "-ncmoe"), v(a, "--moe-cache-mib"), v(a, "--spec-draft-n-max"), a.includes("-cmoe"), a.includes("-nr")], [5, 500, 3, false, true]);
  // Più è ampia la finestra, o meno memoria c'è, più strati vanno sul disco. Senza bozze non cambia niente, e una finestra che nessuno ha chiesto non si apre così.
  const quanti = async (mb: number, c: number) => (await con(mb, c)).strati!; assert.ok(await quanti(11775, 98304) > 5 && await quanti(11775, 131072) > await quanti(11775, 98304) && await quanti(11500, 65536) > 5); assert.equal((await con(11775, 65536, false)).bozze, undefined); assert.equal((await con(11000, 0)).bozze, undefined);
  for (let mb = 10800; mb < 13000; mb += 50) for (const c of [49152, 65536, 98304, 131072]) { const p = await con(mb, c); if (p.bozze) assert.ok(p.mb! <= mb && (p.intero || p.strati! <= 20 && p.cache - p.fissi! >= 500), `${mb} ${c}`); } assert.ok(!(await con(8000, 65536)).bozze);
});
test("piano: le bozze di un modello piccolo accanto, per Inkling e Gemma 4, e solo dove convengono", async () => {
  const ink: any = { path: "i.gguf", arch: "inkling2_loop", moe: true, ctxTrain: 1048576, bozza: path.join("x", "Inkling-DFlash2-Q8_0.gguf") }, wi = { experts: 7523, lazy: 0, rest: 1181, kvPerToken: 32768, kvFixed: 800, emb: 235, bozza: 513 }, s = async (ctx: number, ub: number, _c: number, otto?: boolean) => ({ fisso: 0, tutto: 8469 + 32768 * ctx / 2 ** 20 * (ctx > 32768 || otto ? .54 : 1) + 380 + ub * .3 });
  const p = await pianifica(ink, wi, 10922, 0, false, s, 11600, true), senza = await pianifica(ink, wi, 10922, 0, false, s, 11600, false); assert.ok(p.bozze && p.intero && p.ctx >= 32768 && !p.leggera && !p.vaglio); assert.equal(senza.bozze, undefined); assert.ok(p.mb! <= 11600);
  const a = llamaArgs({ model: ink, ctx: p.ctx, vision: false }, 10922, wi, 10, true, true, p), v = (k: string) => a[a.indexOf(k) + 1]; assert.deepEqual([v("--spec-type"), v("-md"), v("-ngld")], ["draft-dflash2", ink.bozza, "99"]);
  // Il file giusto per il modello giusto: un DFlash accanto a Gemma, o un modello qualunque, non si usa.
  assert.ok(haBozze({ arch: "gemma4", bozza: path.join("bozze", "mtp-gemma.gguf") }) && !haBozze({ arch: "gemma4", bozza: "gemma-DFlash.gguf" }) && !haBozze({ arch: "gemma4" }) && !haBozze({ arch: "llama", bozza: "mtp-x.gguf" })); assert.ok(haBozze(qwen, pesi) && !haBozze(qwen, { mtp: 0 })); assert.ok(conBozze({ arch: "gemma4", bozza: "mtp-g.gguf" }).includes("draft-mtp") && !conBozze(qwen).includes("-md"));
  assert.equal((await pianifica({ ...ink, bozza: undefined }, wi, 10922, 0, false, s, 11600, true)).bozze, undefined);
  // Si comincia da 32768 anche dove ne starebbero di più: oltre, il contesto è a 8 bit e rallenta anche le chat corte. Chi la chiede più ampia la ottiene, con le bozze.
  assert.equal((await pianifica(ink, wi, 20000, 0, false, s, 20000, true)).ctx, 32768); const larga = await pianifica(ink, wi, 10922, 65536, false, s, 11775, true); assert.deepEqual([larga.ctx, larga.bozze], [65536, true]);
});
test("piano: un modello denso azzarda più bozze di uno a esperti", () => {
  const n = (x: any) => { const a = conBozze(x); return [a[a.indexOf("--spec-draft-n-max") + 1], ambienteBozze(x).VERTEX_SEGUE]; }, g = { arch: "gemma4", bozza: "mtp-g.gguf" };
  assert.deepEqual(n(g), ["7", "0.5"]); assert.deepEqual(n({ ...g, moe: true }), ["4", undefined]); assert.deepEqual(n(qwen), ["3", undefined]); assert.ok(haBozze(g) && haBozze({ ...g, moe: true }));
  // Bonsai le ha nel file: nessun modello accanto, e una parola per volta. Un altro modello della stessa famiglia, non misurato, resta senza.
  const b = { arch: "qwen35", ternario: true }; assert.deepEqual(n(b), ["1", undefined]); assert.ok(!conBozze(b).includes("-md") && haBozze(b, { mtp: 228 }) && !haBozze(b, { mtp: 0 }) && !haBozze({ arch: "qwen35" }, { mtp: 228 }));
});
test("piano, Mac da 16 GB con altri programmi: metà degli strati fissi in memoria, e il conto torna", async () => {
  const p = await pianifica(qwen, pesi, 9518, 0, false, vera, 9900), v = (x: string[], k: string) => +x[x.indexOf(k) + 1]; assert.deepEqual([p.ctx, p.intero], [65536, false]); assert.ok(p.strati! > 15 && p.strati! < 30, String(p.strati));
  const a = llamaArgs({ model: qwen, ctx: p.ctx, vision: false }, 9518, pesi, 10, true, true, p); assert.ok(!a.includes("-cmoe") && a.includes("-nr")); assert.equal(v(a, "-ncmoe"), p.strati); assert.equal(v(a, "--moe-cache-mib"), p.cache - p.fissi!); assert.ok(p.cache - p.fissi! >= 500);
  const uno = (pesi.experts - pesi.fuori) / 40; assert.ok(Math.abs(p.fissi! - uno * (40 - p.strati!)) < 2); assert.ok(p.cache + 500 <= cacheUnica(qwen, p.ctx, false, 9518, pesi).cache);
  // Con meno di metà degli esperti in memoria non conviene, e per gli altri modelli non è mai convenuto.
  assert.equal(misto(qwen, pesi, 4500), undefined); assert.equal(misto({ arch: "gemma4" }, pesi, 7000), undefined); assert.equal(misto(qwen, { ...pesi, strati: undefined }, 7000), undefined);
  let prima = 41; for (let mb = 5000; mb < 9300; mb += 100) { const x = misto(qwen, pesi, mb)!; assert.ok(x.strati <= prima && x.strati > 0 && x.cache - x.fissi >= 500, String(mb)); prima = x.strati; }
});
test("piano: gli argomenti del motore sono gli stessi della stima", () => {
  const v = (x: string[], k: string) => x[x.indexOf(k) + 1], a = llamaArgs({ model: nuovo, ctx: 65536, vision: false }, 9000, w, 8, true, true, { ctx: 65536, ub: 1024, cache: 4321, intero: false }), b = llamaArgs({ model: nuovo, ctx: 32768, vision: false }, 30000, w, 8, true, true, { ctx: 32768, ub: 2048, cache: 0, intero: true });
  assert.deepEqual([v(a, "--moe-cache-mib"), v(a, "-ub"), v(a, "-ctk"), a.includes("-nr"), v(a, "-t")], ["4321", "1024", "q8_0", true, "4"]); assert.ok(a.join(" ").includes(opzioni(nuovo, 65536, 1024, 4321).join(" "))); assert.ok(!b.some(x => /moe|-nr|-ctk/.test(x)));
});
test("piano: legge la stima del motore", () => {
  assert.deepEqual(leggiStima("MTL0 1698 1862 294 \nHost 20139 0 113 \n", 1000), { fisso: 2967, tutto: 3967 }); assert.equal(leggiStima("error: failed\n", 0), undefined); assert.equal(leggiStima("", 0), undefined);
});
test("piano: il motore nostro serve ogni modello, e la gestione degli esperti si accende solo se sa stimare", () => {
  const d = path.join(TMP, "m"), b = { exe: "u", label: "ufficiale" }; for (const x of ["con", "senza"]) fs.mkdirSync(path.join(d, x), { recursive: true }); fs.writeFileSync(path.join(d, "con", "llama-fit-params"), "");
  const quali = (x: string, m: any) => enginesFor(m, 4096, { exe: path.join(d, x, "llama-server"), label: "nostro", own: true }, b, true).map(e => e.label + (e.own ? "*" : "")).join(); assert.equal(quali("con", nuovo), "nostro*,ufficiale"); assert.equal(quali("senza", nuovo), "nostro,ufficiale"); assert.equal(quali("con", { arch: "llama" }), "nostro,ufficiale"); assert.equal(quali("con", { arch: "gemma4", bozza: "mtp-g.gguf" }), "nostro*,nostro,ufficiale", "un modello denso con le bozze accanto"); assert.equal(quali("senza", { arch: "gemma4", bozza: "mtp-g.gguf" }), "nostro,ufficiale");
});
test("motore ufficiale di riserva su Mac: un modello a esperti che non ci sta legge dal disco, non riempie lo swap", () => {
  const uff = (mem: number, unica = true) => llamaArgs({ model: nuovo, ctx: 16384, vision: false }, mem, w, 8, false, unica).join(" ");
  assert.match(uff(4096), /-cmoe -nr --moe-cache-mib \d+/); assert.match(uff(2000), /-cmoe -nr$/); assert.match(uff(16000), /--moe-cache-fit/); assert.ok(!uff(4096).includes("--moe-cache-fit")); assert.match(uff(4096, false), /--moe-cache-fit/);
});
