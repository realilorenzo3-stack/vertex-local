// Sui Mac la memoria grafica è di tutti: quando un altro programma la prende, il motore si riapre più piccolo e la risposta riparte da sola.
import "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path";
const { Engine } = await import("../src/engine.ts"), { DIRS } = await import("../src/config.ts"), { memoriaFinita } = await import("../src/backends/types.ts");
const righe = (...x: any[]) => new Response(x.map(j => "data: " + JSON.stringify(j) + "\n\n").join(""), { headers: { "content-type": "text/event-stream" } }), testo = (t: string) => ({ choices: [{ delta: { content: t } }] }), FINE = { choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 3000, completion_tokens: 5 } };
const errore = { error: { code: 500, message: "Compute error.", type: "server_error" } }, buona = () => righe(testo("tutto bene"), FINE), guasto = () => Response.json(errore, { status: 500 });
/** Un motore finto: risponde con ciò che c'è in lista. Quello che si riapre ha la lista dopo. */
function prova(liste: (() => Response)[][], x: { pressato?: boolean; otto?: boolean[]; traduce?: boolean } = {}) {
  const e: any = new Engine(), n = { stretto: 0, aperto: 0, chiuso: 0, salvati: [] as string[], ripresi: [] as string[], serve: 0 }; let giro = 0;
  const motore = () => { const mie = liste[giro], k = giro++; return { label: "prova", ctx: 32768, otto: x.otto?.[k] ?? true, traduce: x.traduce, caps: { slots: true, levels: [], effort: false }, alive: () => true, stop: async () => { n.chiuso++; }, stringi: () => { n.stretto++; }, pressato: async () => !!x.pressato && k === 0, chat: async () => mie.shift()!(),
    save: async (f: string) => { n.salvati.push(f); fs.writeFileSync(path.join(DIRS.kv, f), "x"); }, restore: async (f: string) => { n.ripresi.push(f); return 3000; } }; };
  e.b = motore(); e.model = { id: "m", engine: "llama" }; e.state = "pronto"; e.come = { model: e.model, ctx: 0, vision: false, agenti: 0, serve: 0 }; e.chat = "c1"; e.chatTokens = 3000; e.dirty = true; e.speed = { read: 300, write: 30 }; e.rallentato = !!x.pressato;
  e.ensure = async (m: any, _c: number, _v: boolean, _s: any, _a: number, serve: number) => { n.aperto++; n.serve = serve; e.b = motore(); e.model = m; e.state = "pronto"; e.chat = ""; e.chatTokens = 0; }; return { e, n };
}
const chiede = (e: any, x: any = {}) => e.generate({ messages: [{ role: "user", content: "ciao" }], effort: "minimo", maxTokens: 100, ...x });

test("memoria grafica finita: si riapre più piccolo e la risposta arriva lo stesso", async () => {
  const { e, n } = prova([[guasto], [buona]]), r = await chiede(e); assert.equal(r.content, "tutto bene"); assert.deepEqual([n.stretto, n.aperto, n.chiuso, e.chat], [1, 1, 1, "c1"]); assert.ok(n.serve >= 28000, "la finestra nuova non è più stretta di prima"); assert.deepEqual(n.salvati, [], "dopo un calcolo fallito la memoria della chat non è sicura");
});
test("memoria grafica finita a metà risposta: chi mostra il testo lo toglie e riparte, chi non può riceve un messaggio chiaro", async () => {
  const meta = () => righe(testo("mezza "), errore), a = prova([[meta], [buona]]); let visto = "", tolti = 0; assert.equal((await chiede(a.e, { onText: (t: string) => { visto += t; }, onRiparto: () => { visto = ""; tolti++; } })).content, "tutto bene"); assert.deepEqual([visto, tolti], ["tutto bene", 1]);
  const b = prova([[meta], [buona]]); await assert.rejects(chiede(b.e, { onText: () => {} }), /memoria grafica è finita.*Manda di nuovo/); assert.deepEqual([b.n.aperto, b.n.chiuso, b.e.b], [0, 1, undefined], "il prossimo messaggio lo riapre");
  const c = prova([[guasto], [guasto], [guasto], [buona]]); await assert.rejects(chiede(c.e), /memoria grafica/); assert.equal(c.n.aperto, 2, "non riprova all'infinito");
});
test("memoria grafica al limite: si riapre prima di rallentare, e la chat non si rilegge", async () => {
  const a = prova([[], [buona]], { pressato: true }); assert.equal((await chiede(a.e)).content, "tutto bene"); assert.deepEqual([a.n.stretto, a.n.aperto, a.n.salvati, a.n.ripresi], [1, 1, ["riapri.bin"], ["riapri.bin"]]); assert.ok(!fs.existsSync(path.join(DIRS.kv, "riapri.bin")));
  const b = prova([[], [buona]], { pressato: true, otto: [false, true] }); await chiede(b.e); assert.deepEqual(b.n.ripresi, [], "a 16 bit e a 8 bit non si capiscono"); assert.ok(!fs.existsSync(path.join(DIRS.kv, "riapri.bin")));
  const c = prova([[], [buona]], { pressato: true, otto: [false, true], traduce: true }); await chiede(c.e); assert.deepEqual(c.n.ripresi, ["riapri.bin"], "un motore che la sa tradurre la riprende");
});
test("il limite toccato senza rallentare non è un motivo per riaprire", async () => {
  const { e, n } = prova([[buona]], { pressato: true }); e.rallentato = false; assert.equal((await chiede(e)).content, "tutto bene"); assert.equal(n.aperto, 0);
  // Si rallenta rispetto a sé stessi: la prima risposta veloce fa da riferimento, e basta che l'ultima sia sotto l'80%.
  const veloce = (v: number) => () => righe(testo("ok"), { ...FINE, usage: { prompt_tokens: 100, completion_tokens: 50 }, timings: { predicted_per_second: v, prompt_n: 10, prompt_per_second: 100, cache_n: 90 } }), a = prova([[veloce(33), veloce(30), veloce(22)]]);
  await chiede(a.e); await chiede(a.e); assert.equal(a.e.rallentato, false); await chiede(a.e); assert.equal(a.e.rallentato, true);
});
test("gli altri programmi in affanno: dopo due risposte di fila il modello lascia loro il posto, e una sola non basta", async () => {
  const lenta = async () => { await new Promise(r => setTimeout(r, 3100)); return buona(); }, { e, n } = prova([[lenta, lenta, buona], [buona]] as any), chiesti: any[] = []; let presi = 0; e.b.rientri = async () => presi += 400; const stringi = e.b.stringi; e.b.stringi = (a: boolean) => { chiesti.push(a); stringi(); };
  await chiede(e); assert.equal(e.affanno, 1); await chiede(e); assert.deepEqual([e.affanno, n.aperto], [2, 0]); await chiede(e); assert.deepEqual([n.aperto, chiesti, n.ripresi], [1, [true], ["riapri.bin"]]);
  const q = prova([[lenta, buona], [buona]] as any); q.e.b.rientri = async () => 0; q.e.affanno = 1; await chiede(q.e); assert.equal(q.e.affanno, 0, "tornati tranquilli si ricomincia a contare");
});
test("la memoria si è liberata: si guarda ogni cinque minuti, e non con gli agenti al lavoro", async () => {
  const { e } = prova([[]]); let viste = 0; e.b.migliora = async (serve: number) => { viste++; return serve === 700; };
  e.guardato = Date.now(); assert.equal(await e.migliora(700), false); e.guardato = 0; assert.equal(await e.migliora(700), true); assert.equal(await e.migliora(700), false); assert.equal(viste, 1);
  e.guardato = 0; e.presi.set(1, 8192); assert.equal(await e.migliora(700), false); e.presi.clear(); e.b.migliora = async () => { throw new Error("vm_stat"); }; assert.equal(await e.migliora(700), false); assert.equal(viste, 1);
});
test("la conversazione di un programma esterno si ritrova solo se dopo non ha lavorato nessun altro", async () => {
  const { e } = prova([[]]); e.saveChat = async () => {}; e.read = async () => false; e.detach(9000); e.riprendiEsterno(); assert.deepEqual([e.chat, e.chatTokens], ["esterno", 9000]); assert.equal(await e.switchTo("esterno"), false);
  e.detach(9000); await e.switchTo("c2"); e.riprendiEsterno(); assert.equal(e.chat, "c2"); e.detach(); e.riprendiEsterno(); assert.equal(e.chat, "", "una chat staccata per altri motivi non è sua");
});
test("gli agenti al lavoro non si fermano: il motore si riapre alla richiesta dopo", async () => {
  const { e, n } = prova([[guasto], [buona]]); e.presi.set(1, 8192); await assert.rejects(chiede(e, { posto: { n: 1, finestra: 8192, lascia: async () => {} } }), /memoria grafica/); assert.deepEqual([n.aperto, n.chiuso], [0, 0]); assert.equal(e.pronto(e.model, 0, false), false);
});
test("gli altri errori del motore restano quello che sono", async () => {
  const { e, n } = prova([[() => Response.json({ error: { message: "request exceeds the available context size" } }, { status: 400 })]]); await assert.rejects(chiede(e), /context size/); assert.equal(n.stretto, 0);
  assert.ok(memoriaFinita("Compute error.") && memoriaFinita("decode() failed: failed to process speculative batch")); assert.ok(!memoriaFinita("Invalid input batch.") && !memoriaFinita("the request exceeds the available context size"));
});
