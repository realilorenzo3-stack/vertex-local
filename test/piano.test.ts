// Il piano della memoria per qualsiasi modello a esperti, su Mac di ogni grandezza. La stima del motore qui è finta: serve a verificare le scelte.
import "./setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "vertex-piano-")); process.env.VERTEX_DATA = path.join(TMP, "dati");
const { pianifica, leggiStima, opzioni } = await import("../src/backends/piano.ts"), { llamaArgs, enginesFor } = await import("../src/backends/llama.ts"), { cacheUnica, ctxUnica } = await import("../src/backends/unica.ts");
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
  const p = await pianifica(q, wq, 4096, 0, false, async () => assert.fail("non serve")); assert.equal(p.ctx, ctxUnica(q, 4096, wq)); assert.deepEqual(p, { ctx: p.ctx, ...cacheUnica(q, p.ctx, false, 4096, wq) });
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
  const quali = (x: string, m: any) => enginesFor(m, 4096, { exe: path.join(d, x, "llama-server"), label: "nostro", own: true }, b, true).map(e => e.label + (e.own ? "*" : "")).join(); assert.equal(quali("con", nuovo), "nostro*,ufficiale"); assert.equal(quali("senza", nuovo), "nostro,ufficiale"); assert.equal(quali("con", { arch: "llama" }), "nostro,ufficiale");
});
test("motore ufficiale di riserva su Mac: un modello a esperti che non ci sta legge dal disco, non riempie lo swap", () => {
  const uff = (mem: number, unica = true) => llamaArgs({ model: nuovo, ctx: 16384, vision: false }, mem, w, 8, false, unica).join(" ");
  assert.match(uff(4096), /-cmoe -nr --moe-cache-mib \d+/); assert.match(uff(2000), /-cmoe -nr$/); assert.match(uff(16000), /--moe-cache-fit/); assert.ok(!uff(4096).includes("--moe-cache-fit")); assert.match(uff(4096, false), /--moe-cache-fit/);
});
