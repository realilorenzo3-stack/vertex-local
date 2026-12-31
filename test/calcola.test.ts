// I modelli che nessuno ha misurato: partono con il motore di Vertex e con numeri calcolati, non con quello di riserva.
import "./setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "vertex-calcola-")); process.env.VERTEX_DATA = path.join(TMP, "dati");
const { chiedi, leggiConto, serve, stimato } = await import("../src/backends/calcola.ts"), { disponiDenso, enginesFor, llamaArgs, ownCache, ownCtx, prevedi, riduci, allarga } = await import("../src/backends/llama.ts"), { kvMB } = await import("../src/models.ts");
const a = { exe: "n", label: "nostro", own: true }, b = { exe: "u", label: "ufficiale" }, v = (x: string[], k: string) => x[x.indexOf(k) + 1];
// I pesi veri di Gemma 4 12B, che Vertex non ha mai misurato: la tabella delle parole serve anche da uscita, quindi sta due volte.
const denso: any = { path: "g12.gguf", arch: "gemma4", sizeGB: 7, ctxTrain: 262144 }, wd = { experts: 0, lazy: 0, rest: 6637, kvPerToken: 16384, kvFixed: 1600, win: 1024, head: 0, mtp: 0, emb: 787, ffn: Array(48).fill(95) };
// Pochi esperti: stanno in RAM su qualunque computer su cui girano le prove.
const esperti: any = { path: "e.gguf", arch: "uscito-domani", moe: true, sizeGB: 7, ctxTrain: 262144 }, we = { experts: 5000, lazy: 0, rest: 1500, kvPerToken: 22528, kvFixed: 0 };

test("modello mai visto: prima il motore di Vertex, quello ufficiale solo in fondo", () => {
  const n = (m: any, vram?: number, x: any = a, y: any = b, unica = false) => enginesFor(m, vram, x, y, unica).map(e => e.exe + (e.own ? "*" : e.semplice ? "s" : "")).join();
  for (const m of [denso, esperti, { arch: "altro", moe: true, sizeGB: 60 }, { arch: "llama", sizeGB: 5 }, { arch: "llama", sizeGB: 19 }, { arch: "altro", sizeGB: 40, bozza: "b" }]) assert.equal(n(m, 7700), "n*,ns,u", JSON.stringify(m));
  assert.equal(n({ arch: "altro", ternario: true }, 7700), "n*,ns"); assert.equal(n(denso, 7700, a, null), "n*,ns"); assert.equal(n(denso, 7700, null), "u");
  // Senza una scheda adatta il nostro non serve. Sui Mac i densi vanno con il nostro, senza opzioni sue.
  assert.equal(n(denso), "u"); assert.equal(n(esperti), "u"); assert.equal(n(denso, 5400, a, b, true), "ns,u"); assert.equal(n(esperti, 5400, a, b, true), "ns,u");
});
test("il conto del motore: legge le righe, e fra le due finestre va in linea retta", () => {
  assert.deepEqual(leggiConto("CUDA0 1698 2682 1344 \nHost 20139 0 211 \n", 65536, 1500), [65536, 1698, 1182, 1344]); assert.deepEqual(leggiConto("CUDA0 100 20 30\r\nCUDA1 200 10 5\r\nHost 1 0 1\r\n", 8192, 0), [8192, 300, 30, 35]);
  for (const x of ["", "error: unknown argument", "Host 1 2 3\n"]) assert.equal(leggiConto(x, 8192, 0), undefined);
  const x = { ub: 512, ahead: 0, punti: [[10000, 1000, 100, 50], [20000, 1000, 200, 150]] as any }, d = serve(x, 0, true) - 1000; assert.equal(serve(x, 15000, true) - serve(x, 10000, true), 100); assert.equal(serve(x, 10000, true), 1000 + 100 + 50 + 330); assert.ok(d >= 330); assert.ok(Math.abs(serve(x, 10000, false) - serve(x, 10000, true) - (100 / .53125 - 100)) < 1); assert.equal(serve(x, 10000, true) - serve(x, 10000, true, false), 200);
});
test("se il motore non sa fare il conto si va avanti con numeri prudenti", async () => {
  const f = path.join(TMP, "finto.gguf"); fs.writeFileSync(f, "x"); assert.equal(await chiedi(process.execPath, { ...esperti, path: f }, false), undefined);
  // Per ogni blocco i numeri prudenti non sono mai sotto quelli misurati con Qwen4 e Inkling.
  const s = stimato(esperti, we, false), mb = (ub: number, ahead: number) => { const x = s.find(x => x.ub === ub && x.ahead === ahead)!; return serve(x, 65536, true) - we.rest - kvMB(we, 65536); };
  for (const [ub, ahead, misurato] of [[4096, 2, 1736], [4096, 1, 1525], [3072, 1, 1288], [2048, 1, 1101], [1024, 0, 690]]) assert.ok(mb(ub, ahead) >= misurato - 20, `${ub}/${ahead}: ${mb(ub, ahead)}`);
});
test("denso mai misurato: tutto sulla scheda se ci sta, altrimenti la parte finale dei primi livelli al processore", () => {
  const poca = disponiDenso(denso, 16384, false, 6950, wd)!, tanta = disponiDenso(denso, 16384, false, 11000, wd)!; assert.ok(poca.cpu >= 7 && poca.cpu <= 18 && poca.otto, JSON.stringify(poca)); assert.deepEqual(tanta, { cpu: 0, otto: false, foto: false });
  let prima = 99; for (let mb = 4000; mb <= 9000; mb += 500) { const c = disponiDenso(denso, 16384, false, mb, wd)?.cpu ?? 99; assert.ok(c <= prima, `${mb}: ${c} dopo ${prima}`); prima = c; } assert.equal(prima, 0); assert.equal(disponiDenso(denso, 16384, false, 2500, wd), undefined);
  assert.equal(ownCtx(denso, 6950, wd, false, 8000, false), 16384); assert.equal(ownCtx(denso, 14000, wd, false, 8000, false), 65536); assert.equal(ownCtx({ ...denso, ctxTrain: 4096 }, 14000, wd, false, 8000, false), 4096);
  const x = llamaArgs({ model: denso, ctx: 16384, vision: false }, 6950, wd, 20, true, false), y = llamaArgs({ model: denso, ctx: 65536, vision: false }, 14000, wd, 20, true, false);
  assert.deepEqual([v(x, "--n-cpu-ffn"), v(x, "-ngl"), v(x, "-ctk"), v(x, "-t"), v(x, "-c")], [String(poca.cpu), "99", "q8_0", "16", "16384"]); assert.ok(!y.includes("--n-cpu-ffn") && y.filter(k => k === "-ctk").length === 1 && !x.concat(y).some(k => /moe|giostra/.test(k)));
  assert.throws(() => llamaArgs({ model: denso, ctx: 16384, vision: false }, 2500, wd, 20, true, false), /VRAM insufficiente/); assert.equal(disponiDenso({ ...denso, ternario: true }, 16384, false, 6950, wd), undefined);
  // Lo strato delle bozze, se il file ce l'ha: solo quando tutto resta sulla scheda.
  const wb = { ...wd, mtp: 300 }, con = (mb: number, c = 16384) => disponiDenso(denso, c, false, mb, wb)!; assert.equal(con(12000).bozze, 512);
  // Se con il blocco grande le bozze non entrano per poco, se ne usa uno più piccolo. Mai al posto di tenere tutto sulla scheda.
  const l = Array.from({ length: 300 }, (_, i) => con(6900 + i * 10)), k = l.findIndex(x => x.bozze); assert.ok(k > 0 && l[k].bozze === 256 && l[k].cpu === 0); assert.ok(l.slice(0, k).some(x => x.cpu === 0)); assert.ok(l.slice(k).every(x => x.bozze)); assert.ok(l.at(-1)!.bozze === 512);
  assert.ok(llamaArgs({ model: denso, ctx: 16384, vision: false }, 12000, wb, 20, true, false).includes("draft-mtp")); for (const mb of [6950, 8500]) assert.ok(!llamaArgs({ model: denso, ctx: 16384, vision: false }, mb, wb, 20, true, false).includes("draft-mtp"), String(mb));
});
test("denso mai misurato: la finestra scelta a mano e quella che serve a un documento restano entro ciò che ci sta", () => {
  assert.equal(riduci(denso, 65536, false, 6950, wd, true), 65536); assert.ok(riduci(denso, 262144, false, 4500, wd, true) < 262144); assert.ok([32768, 49152].includes(allarga(denso, 16384, 27000, false, 6950, wd, true))); assert.equal(allarga(denso, 16384, 9000, false, 6950, wd, true), 16384);
});
test("a esperti mai misurato: tutto sulla scheda, oppure la cache più grande con il blocco più grande", () => {
  const g = ownCache(esperti, 65536, false, 24000, we, false); assert.ok(g.intero && g.ub === 2048); const p = llamaArgs({ model: esperti, ctx: 65536, vision: false }, 24000, we, 20, true, false); assert.ok(!p.some(k => /moe/.test(k))); assert.equal(v(p, "-ngl"), "99");
  const m = ownCache(esperti, 65536, false, 6900, we, false); assert.ok(m.cache >= 1500 && !m.intero && m.ub >= 2048, JSON.stringify(m)); assert.equal(ownCtx(esperti, 6900, we, false, 9000, false), 65536);
  let prima = 0; for (let mb = 3500; mb < 12000; mb += 500) { const c = ownCtx(esperti, mb, we, false, 9000, false); assert.ok(c >= prima, `${mb}: ${c} dopo ${prima}`); prima = c; const r = ownCache(esperti, c, false, mb, we, false); assert.ok(r.intero || r.cache <= mb - we.rest, String(mb)); }
  const x = llamaArgs({ model: esperti, ctx: 65536, vision: false }, 6900, we, 20, true, false); assert.ok(x.includes("-cmoe") && !x.includes("--moe-cache-fit")); assert.equal(v(x, "--moe-cache-mib"), String(m.cache)); assert.throws(() => llamaArgs({ model: esperti, ctx: 65536, vision: false }, 2500, we, 20, true, false), /VRAM insufficiente/);
});
test("a esperti mai misurato e più grande della RAM: blocchi grandi, poca cache, contesto a 8 bit", () => {
  const w = { ...we, experts: 400_000, rest: 2500 }, r = ownCache(esperti, 32768, false, 7700, w, false); assert.deepEqual([r.ub, r.ahead], [2048, 0]); assert.ok(r.cache >= 700); assert.equal(ownCtx(esperti, 7700, w, false, 9000, false), 32768); assert.ok(llamaArgs({ model: esperti, ctx: 16384, vision: false }, 7700, w, 20, true, false).includes("q8_0"));
});
test("prima di scaricarlo: il giudizio dice se una parte la calcola il processore, e non dà per impossibile ciò che il motore sa dividere", () => {
  assert.equal(prevedi(denso, wd, 11000, 9000, true, false)!.intero, true); assert.equal(prevedi(denso, wd, 6950, 9000, true, false)!.intero, false); assert.equal(prevedi(denso, wd, 2500, 9000, true, false)!.intero, false); assert.equal(prevedi(esperti, we, 6900, 9000, true, false)!.intero, true);
});
