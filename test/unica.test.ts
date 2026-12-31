// Impostazioni del motore per i computer con la memoria unica (Mac). Valgono ovunque si eseguano i test: "unica" si passa a mano.
import "./setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "vertex-unica-")); process.env.VERTEX_DATA = path.join(TMP, "dati");
const { llamaArgs, enginesFor, ownCtx, newest } = await import("../src/backends/llama.ts"), { sistema } = await import("../src/sistema/index.ts");
const v = (x: string[], k: string) => x[x.indexOf(k) + 1], a = { exe: "n", label: "nostro", own: true }, b = { exe: "u", label: "ufficiale" };
const q: any = { path: "q.gguf", arch: "qwen4exp", moe: true, engram: true, ctxTrain: 1048576 }, w = { experts: 9312, lazy: 10987, rest: 2004, kvPerToken: 22528, kvFixed: 0 };
const i: any = { path: "i.gguf", arch: "inkling2_loop", moe: true, ctxTrain: 1048576 }, wi = { experts: 7523, lazy: 0, rest: 1181, kvPerToken: 32768, kvFixed: 800, win: 1024 };
const per = (m: any, w: any) => (mem: number, vista = false) => { const ctx = ownCtx(m, mem, w, vista, 8000, true); return { ctx, a: llamaArgs({ model: m, ctx, vision: vista }, mem, w, 8, true, true) }; }, qwen = per(q, w), ink = per(i, wi), cache = (x: { a: string[] }) => +v(x.a, "--moe-cache-mib");

test("memoria unica: il motore nostro per tutti, con le sue opzioni solo dove è stato misurato o sa stimare", () => {
  for (const [m, atteso] of [[q, "n,u"], [i, "n,u"], [{ arch: "altro", moe: true }, "n,u"], [{ arch: "llama" }, "n,u"]] as [any, string][]) { const l = enginesFor(m, 4096, a, b, true); assert.equal(l.map(e => e.exe).join(), atteso); assert.equal(!!l[0].own, m === q || m === i); }
});
test("memoria unica, Qwen4: 8 GB con finestra da 32768 e circa 1 GB di esperti, 16 GB più ampia, da 24 GB tutto in memoria", () => {
  const m8 = qwen(4096), m16 = qwen(8192), m24 = qwen(16384);
  assert.equal(m8.ctx, 32768); assert.ok(cache(m8) >= 900 && cache(m8) < 1200, String(cache(m8))); assert.equal(v(m8.a, "-ub"), "1024"); assert.equal(v(m8.a, "-t"), "4"); assert.ok(m8.a.includes("-nr") && !m8.a.includes("-ctk"));
  assert.ok(m16.ctx >= 65536); assert.equal(v(m16.a, "-ub"), "2048"); assert.ok(cache(m16) >= w.experts / 2);
  assert.equal(m24.ctx, 131072); assert.ok(!m24.a.some(x => /moe/.test(x))); assert.equal(v(m24.a, "-ngl"), "99"); assert.ok(m24.a.includes("--lazy-mode"));
  assert.equal(qwen(3700).ctx, 16384); assert.equal(cache(qwen(4096, true)), 560); assert.throws(() => llamaArgs({ model: q, ctx: 16384, vision: false }, 2700, w, 8, true, true), /insufficiente/);
});
test("memoria unica, Inkling: la finestra scorrevole pesa in proporzione al blocco di lettura", () => {
  const m8 = ink(4096), foto = ink(4096, true), grande = ink(12000);
  assert.equal(m8.ctx, 16384); assert.equal(ink(5461).ctx, 32768); assert.equal(v(m8.a, "-ub"), "512"); assert.equal(cache(m8), 4096 - 1181 - 512 - 240 - 400); assert.ok(m8.a.includes("-nr"));
  assert.equal(foto.ctx, 16384); assert.ok(cache(foto) >= 900); assert.ok(!grande.a.some(z => /moe|-nr/.test(z))); assert.equal(v(grande.a, "-ub"), "1024");
});
test("memoria unica: due punti di ritorno sotto i 24 GB, quattro sopra e su Windows", () => {
  const punti = (x: string[]) => v(x, "--ctx-checkpoints"); assert.deepEqual([ink(4096).a, ink(12000).a, qwen(16384).a, llamaArgs({ model: q, ctx: 65536, vision: false }, 7724, w, 20, true, false)].map(punti), ["2", "2", "4", "4"]);
});
test("motori: vale il più recente, anche fra quelli portati dal programma, e non quelli prima delle misure", () => {
  const d = path.join(TMP, "motori"), metti = (p: string) => { fs.mkdirSync(path.join(d, p), { recursive: true }); fs.writeFileSync(path.join(d, p, sistema.server), ""); }, quale = () => newest(/^vertex-\d+$/, x => ({ label: x }), [path.join(d, "dati"), path.join(d, "manca"), path.join(d, "app")])?.label;
  assert.equal(quale(), undefined); metti("dati/vertex-1"); assert.equal(quale(), undefined); metti("dati/vertex-108"); metti("app/vertex-110"); fs.mkdirSync(path.join(d, "app/vertex-111"), { recursive: true }); assert.equal(quale(), "vertex-110"); metti("dati/vertex-112"); assert.equal(quale(), "vertex-112");
});
