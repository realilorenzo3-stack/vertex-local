// Documenti lunghi: interi quando ci stanno, la finestra automatica che si allarga per farceli stare, e un avviso quando il modello ne vede solo una parte.
import { TMP } from "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const { store } = await import("../src/store.ts"), C = await import("../src/context.ts"), { chunk, pick, rank } = await import("../src/docs.ts"), { gradino, utile, GRANDE } = await import("../src/config.ts"), { allarga } = await import("../src/backends/llama.ts");
const conta = (t: string) => Math.ceil((t || "").length / 4), eng = (ctx: number, reply = "Obiettivo: parlare del diario. Fatto importante: il codice segreto è 8812. Nulla in sospeso.") => ({ ctx, count: async (t: string) => conta(t), rereadSec: (n: number) => n / 1000, generate: async () => ({ content: reply, reasoning: "", toolCalls: [], finish: "stop", stats: {} }) }) as any;
const mk = (p: any = {}) => { const c = store.createChat(p); c.system = C.systemPrompt(c); store.updateChat(c.id, { system: c.system }); return c; };
const diario = (giorni: number) => Array.from({ length: giorni }, (_, i) => `Giorno ${i + 1}. La goletta ha percorso ${(i * 37) % 90 + 20} miglia con vento da ponente, e il mozzo ha annotato la voce ${i * 13}.`).join("\n") + "\nEpilogo. La goletta è stata venduta a una vedova di nome Teresa.";
const doc = (c: any, text: string, name = "diario.txt", kind = "txt") => store.addDoc({ chat: c.id, name, kind, text, path: "", tokens: conta(text), pages: 0 });

test("un documento che ci sta entra intero, anche se passa un terzo della finestra", async () => {
  const c = mk(), e = eng(32768), d = doc(c, diario(600)), spazio = await C.spazioDoc(e, c, [], "come finisce?"); assert.ok(d.tokens > 32768 * .35 && d.tokens < spazio, `${d.tokens} ${spazio}`);
  const r = await C.composeUser(e, "come finisce?", [d], [d], [], { chat: c, spazio }); assert.deepEqual(r.docs.map(x => x.mode), ["intero"]); assert.match(r.sent, /Teresa/); assert.deepEqual(C.avvisoBrani(r.docs, [d], e.ctx, true), []);
  assert.deepEqual((await C.composeUser(e, "come finisce?", [d], [d], [], { chat: c })).docs.map(x => x.mode), ["brani"]); // senza sapere quanto spazio c'è vale la quota prudente
});
test("troppo lungo per la finestra: i brani riempiono lo spazio, con inizio e fine, e l'utente lo sa", async () => {
  const c = mk(), e = eng(32768), d = doc(c, diario(1500)), spazio = await C.spazioDoc(e, c, [], "x"); assert.ok(d.tokens > spazio);
  const r = await C.composeUser(e, "Come si conclude la storia?", [d], [d], [], { chat: c, spazio }), u = r.docs[0]; assert.equal(u.mode, "brani"); assert.ok(u.ids.includes(0) && u.ids.includes(u.total - 1), "mancano inizio o fine"); assert.match(r.sent, /Teresa/); assert.ok(conta(r.sent) > 32768 * .15 && conta(r.sent) < 32768 * .4, String(conta(r.sent)));
  const [a] = C.avvisoBrani(r.docs, [d], e.ctx, true), [b] = C.avvisoBrani(r.docs, [d], e.ctx, false); assert.match(a, /non entra intero nella finestra da 32\.768.*parti su \d+.*Automatica/); assert.match(b, /leggi tutto il documento/); assert.equal(C.avvisoBrani(r.docs, [], e.ctx, true).length, 0);
});
test("brani: una parola con accanto un numero si cerca insieme", () => {
  const t = diario(400); for (const g of [20, 37, 113, 390]) assert.ok(rank(chunk(t), `Che cosa succede il giorno ${g}?`)[0].c.text.includes(`Giorno ${g}.`), String(g));
});
test("brani: riempire non ripete quelli già dati e non passa il limite", () => {
  const t = diario(1500), p = pick(t, "la voce 1300", 12000, new Set([0, 1, 2]), true); assert.ok(p.text.length <= 12500 && p.text.length > 9000, String(p.text.length)); assert.ok(!p.ids.some(i => i < 3)); assert.equal(new Set(p.ids).size, p.ids.length); assert.deepEqual(p.ids, [...p.ids].sort((a, b) => a - b)); assert.match(p.text, /voce 1300\b/); assert.ok(pick(t, "Epilogo", 12000).ids.length < 3 && pick(t, "Epilogo", 12000, new Set(), true).ids.length > 8);
});
test("quanta finestra serve: documento e chat insieme, ma non se leggerlo richiederebbe troppi minuti", async () => {
  const c = mk(), d = doc(c, diario(400)), veloce = (n: number) => n / 1000, lento = (n: number) => n / 20; assert.equal(await C.servono(c, [], [], "ciao", conta, veloce), 0);
  const s = await C.servono(c, [], [d], "come finisce?", conta, veloce); assert.ok(s >= d.tokens / .8 && s < d.tokens / .8 + 400, String(s)); assert.ok(await C.servono(c, [], [d], "come finisce?", conta, lento) < d.tokens); const con = mk({ workspace: TMP }); assert.ok(await C.servono(con, [], [d], "x", conta, veloce) > s, "con gli strumenti serve più spazio");
});
test("finestra automatica: si allarga al gradino più stretto che basta, e resta com'è se nessuno basta", () => {
  assert.equal(gradino(20000), 32768); assert.ok(utile(gradino(60000)!) >= 60000); assert.equal(gradino(9e6), undefined); assert.equal(gradino(20000, c => c > 40000), 49152);
  const q: any = { path: "q.gguf", arch: "qwen4exp", moe: true, engram: true, ctxTrain: 1048576 }, w = { experts: 9312, lazy: 10987, rest: 2004, kvPerToken: 22528, kvFixed: 0 }, a = (base: number, serve: number, vram = 7581, m = q) => allarga(m, base, serve, false, vram, w, true);
  assert.equal(a(131072, 0), 131072); assert.equal(a(131072, 100000), 131072); const g = a(131072, 150000); assert.ok(g > GRANDE && utile(g) >= 150000, String(g)); assert.equal(a(32768, 40000), 49152); assert.equal(a(131072, 5e6), 131072); assert.equal(a(32768, 40000, 7581, { ...q, ctxTrain: 32768 }), 32768);
});
const parla = (c: any, n: number, lungo = 600) => { for (let i = 0; i < n; i++) { store.add({ chat: c.id, role: "user", content: `domanda ${i} ` + "x".repeat(lungo) }); store.add({ chat: c.id, role: "assistant", content: `risposta ${i} ` + "y".repeat(lungo) }); } };
test("chat lunga: per fare spazio si riassume il resto, il documento intero resta davanti al modello", async () => {
  const c = mk(), e = eng(32768), d = doc(c, diario(400)), r = await C.composeUser(e, "come finisce?", [d], [d], [], { chat: c, spazio: 20000 }); store.add({ chat: c.id, role: "user", content: "come finisce?", sent: r.sent, meta: JSON.stringify({ docs: r.docs }) }); store.add({ chat: c.id, role: "assistant", content: "Viene venduta." });
  let u = await C.measure(e, c, store.rows(c.id)); assert.equal(await C.affollata(e, store.rows(c.id), u, .6), false, "un documento appena letto non è una finestra piena"); assert.equal((await C.makeRoom(e, c)).did, "");
  parla(c, 65); store.add({ chat: c.id, role: "user", content: "ultima" }); const m = await C.makeRoom(e, c); assert.notEqual(m.did, ""); assert.ok(m.after < m.before); u = await C.measure(e, c, store.rows(c.id, c.keepFrom)); assert.ok(u.total < u.limit, `${u.total}`);
  // Se il riassunto si è portato via il documento, alla domanda che lo riguarda ci torna intero.
  const righe = store.rows(c.id, c.keepFrom), vivo = righe.some(x => x.sent.includes("Teresa")), poi = await C.composeUser(e, "come finisce il diario, la goletta è venduta?", [], [d], righe, { chat: c, spazio: await C.spazioDoc(e, c, righe, "") }); assert.ok(vivo || poi.docs.some(x => x.mode === "intero"), JSON.stringify(poi.docs));
});
test("arriva un altro documento: quello vecchio lascia il posto, e una domanda che non lo riguarda non lo riporta", async () => {
  const c = mk(), e = eng(32768), d = doc(c, diario(400)), r = await C.composeUser(e, "leggi", [d], [d], [], { chat: c, spazio: 20000 }); store.add({ chat: c.id, role: "user", content: "leggi", sent: r.sent, meta: JSON.stringify({ docs: r.docs }) }); store.add({ chat: c.id, role: "assistant", content: "Fatto." });
  const m = await C.makeRoom(e, c, { arrivo: 18000 }); assert.equal(m.did, "alleggerito"); const righe = store.rows(c.id, c.keepFrom); assert.ok(!righe.some(x => x.sent.includes("Teresa"))); assert.match(righe[0].sent, /documenti già letti: diario\.txt/);
  assert.equal((await C.composeUser(e, "grazie", [], [d], righe, { chat: c, spazio: 20000 })).sent, "grazie"); assert.deepEqual((await C.composeUser(e, "quanto vento da ponente c'era il giorno 300?", [], [d], righe, { chat: c, spazio: 20000 })).docs.map(x => x.mode), ["intero"]);
});
test("al modello si dice che il testo viene da una scansione", async () => { const c = mk(), d = doc(c, "Fattura 4471", "f.pdf", "scansione"); assert.match((await C.composeUser(eng(32768), "quanto?", [d], [d], [], { chat: c })).sent, /riconosciuto da una scansione/); });
test.after(() => { store.close(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); });
test("la finestra molto ampia resta aperta per qualche minuto: un saluto in un'altra chat non ricarica il modello", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 }); const { Engine } = await import("../src/engine.ts"), e: any = new Engine(), m: any = { id: "m", engine: "llama", ctxTrain: 1048576 };
  e.b = { alive: () => true, ctx: 196608, base: 98304, caps: {}, perServire: () => 196608, kill() {}, stop: async () => {} }; e.model = m; e.state = "pronto"; e.wantedCtx = 0; e.usata = Date.now();
  const ciao = () => e.pronto(m, 0, false, 0, 500), lungo = () => e.pronto(m, 0, false, 0, 150000); assert.ok(lungo() && ciao()); t.mock.timers.tick(4 * 60e3); assert.ok(ciao() && lungo()); t.mock.timers.tick(4 * 60e3); assert.ok(ciao(), "usata quattro minuti fa"); t.mock.timers.tick(2 * 60e3); assert.ok(!ciao(), "torna a quella normale"); assert.ok(lungo());
});
test("con le bozze la finestra comincia stretta, si allarga quando la chat la riempie e dopo un po' torna stretta", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 }); const { Engine } = await import("../src/engine.ts"), { perChat } = await import("../src/agent.ts"), e: any = new Engine(), m: any = { id: "m", engine: "llama", ctxTrain: 1048576 };
  const b = (ctx: number, x: object = {}) => ({ alive: () => true, ctx, base: 16384, caps: {}, perServire: (n: number) => n > 20480 ? 32768 : n > 12288 ? 24576 : 16384, kill() {}, stop: async () => {}, ...x }), va = (n: number) => e.pronto(m, 0, false, 0, perChat(n));
  e.b = b(16384, { ampia: 32768 }); e.model = m; e.state = "pronto"; e.wantedCtx = 0; e.totale = 16384; e.usata = Date.now(); assert.equal(e.ampia, 32768); assert.ok(va(3000) && va(9800)); assert.ok(!va(10000), "la chat è piena per otto decimi: si passa alla finestra dopo");
  e.b = b(24576, { ampia: 32768 }); assert.ok(va(16000)); assert.ok(!va(17000)); t.mock.timers.tick(60 * 60e3); assert.ok(va(100), "le bozze ci sono ancora: niente da guadagnare a tornare indietro");
  e.b = b(32768, { persa: true }); e.usata = Date.now(); assert.ok(va(25000) && va(400000), "oltre la più ampia si riassume, non si ricarica"); t.mock.timers.tick(40e3); assert.ok(va(100)); t.mock.timers.tick(30e3); assert.ok(!va(100), "senza bozze e con una chat corta si torna indietro"); assert.ok(va(20000));
});
