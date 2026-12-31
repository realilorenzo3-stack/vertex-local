// Le due lingue: nessuna voce dimenticata, stessi valori, italiano fermo, e una chat che tiene la lingua con cui è nata.
import { TMP } from "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import http from "node:http"; import path from "node:path";
// @ts-ignore: file senza tipi
import * as T from "./testi.mjs";
// @ts-ignore: file condiviso con il browser
import * as L from "../ui/lingua.js";
const S = await import("../src/lingua.ts"), { INGLESE_MODELLO } = await import("../src/inglese.ts"), { saveSettings } = await import("../src/config.ts"), { store } = await import("../src/store.ts"), A = await import("../src/agent.ts"), C = await import("../src/context.ts");
type Voce = { testo: string; riga: number; segno?: string; file: string };
const usate: Voce[] = T.FILE().flatMap((f: string) => T.leggi(f)).filter((t: Voce) => t.segno), DIZ = ["comune", "browser", "terminale", "servizi", "lavoro"], diz = Object.fromEntries(await Promise.all(DIZ.map(async n => [n, (await import(`../ui/inglese/${n}.js`)).default]))) as Record<string, Record<string, string>>;
const elenco = (x: string[]) => x.slice(0, 25).join("\n") + (x.length > 25 ? `\n… e altre ${x.length - 25}` : "");

test("ogni testo segnato ha la sua voce inglese, con gli stessi valori", () => {
  assert.ok(usate.length > 300); const guai: string[] = [];
  for (const t of usate) { const D = t.segno === "pm" ? INGLESE_MODELLO : L.INGLESE, dove = `${t.file}:${t.riga} ${JSON.stringify(t.testo.slice(0, 120))}`; if (!Object.hasOwn(D, t.testo)) guai.push("manca " + dove); else if (T.posti(D[t.testo]) !== T.posti(t.testo)) guai.push("valori diversi " + dove); }
  assert.equal(elenco(guai), "");
});
test("nei dizionari non restano voci inutilizzate, vuote o in contrasto fra loro", () => {
  const tr = new Set(usate.filter(t => t.segno !== "pm").map(t => t.testo)), pm = new Set(usate.filter(t => t.segno === "pm").map(t => t.testo)), guai: string[] = [], viste = new Map<string, string>();
  for (const n of DIZ) for (const [k, v] of Object.entries(diz[n])) { if (!tr.has(k)) guai.push(`${n}: non la usa nessuno ${JSON.stringify(k.slice(0, 120))}`); if (!v || L.senzaNota(v) !== v) guai.push(`${n}: vuota o con la nota ${JSON.stringify(k)}`); if (viste.has(k) && viste.get(k) !== v) guai.push(`${n}: due traduzioni diverse per ${JSON.stringify(k)}`); viste.set(k, v); }
  for (const [k, v] of Object.entries(INGLESE_MODELLO)) { if (!pm.has(k)) guai.push("modello: non la usa nessuno " + JSON.stringify(k.slice(0, 120))); if (!v) guai.push("modello: vuota " + JSON.stringify(k)); } assert.equal(elenco(guai), "");
});
test("le voci inglesi non contengono parole italiane", () => {
  const IT = /\b(il|gli|della|delle|degli|che|non|sono|questo|questa|nella|chiave|cartella|modello|impostazioni|scegli|errore|riga|righe)\b|[àèìòù]/i;
  assert.equal(elenco([...Object.entries(L.INGLESE), ...Object.entries(INGLESE_MODELLO)].filter(([, v]) => IT.test((v as string).replace(/\{\d+(:[^}]*)?\}/g, ""))).map(([k, v]) => JSON.stringify(k) + " -> " + JSON.stringify(v))), "");
});
test("tr: valori, plurali, note, lingua di prova, numeri", () => {
  const riempi = L.riempi; assert.equal(riempi("{0} {0:file|files} in {1}", [1, "x"]), "1 file in x"); assert.equal(riempi("{0} {0:file|files}", [0]), "0 files"); assert.equal(riempi("{0}", ["{1}$&"]), "{1}$&"); assert.equal(L.senzaNota("Apri##aggettivo"), "Apri");
  const n = 3; assert.equal(S.tr`Una frase che non c'è ${n}`, "Una frase che non c'è 3"); assert.equal(S.dec(1234.56), "1.234,6"); assert.equal(S.decFisso(3), "3,0");
  try { S.impostaLingua("en"); assert.equal(S.tr("Nuova chat"), "New chat"); assert.equal(S.tr`Una frase che non c'è ${n}`, "Una frase che non c'è 3"); assert.equal(S.dec(1234.56), "1,234.6"); S.impostaLingua("prova"); assert.equal(S.tr("Nuova chat"), "⟦New chat⟧"); assert.equal(S.tr(""), ""); } finally { S.impostaLingua("it"); }
  assert.equal(S.tr("Nuova chat"), "Nuova chat");
});

// Un modello finto che chiama tutti gli strumenti, anche sbagliando: serve a leggere ciò che gli arriva.
let copione: any[] = []; const chiesto: any[] = [];
const srv = http.createServer((q, s) => { let b = ""; q.on("data", d => b += d); q.on("end", () => {
  if (q.url === "/v1/models") return void s.end(JSON.stringify({ data: [{ id: "finto", context_length: 32768 }] })); if (q.url !== "/v1/chat/completions") { s.statusCode = 404; return void s.end("{}"); }
  chiesto.push(JSON.parse(b)); const r = copione.shift() ?? { text: "done" }, out = (x: any) => s.write("data: " + JSON.stringify(x) + "\n\n"); s.writeHead(200, { "content-type": "text/event-stream" }); if (r.text) out({ choices: [{ delta: { content: r.text } }] });
  (r.calls || []).forEach(([name, args]: any, i: number) => out({ choices: [{ delta: { tool_calls: [{ index: i, id: "k" + chiesto.length + i, function: { name, arguments: JSON.stringify(args) } }] } }] })); out({ choices: [{ delta: {}, finish_reason: r.finish || (r.calls ? "tool_calls" : "stop") }], usage: { prompt_tokens: 10, completion_tokens: 5 } }); s.end("data: [DONE]\n\n");
}); });
await new Promise<void>(ok => srv.listen(0, "127.0.0.1", ok)); saveSettings({ servers: [{ name: "prova", url: `http://127.0.0.1:${(srv.address() as any).port}`, key: "" }], lmstudio: { url: "http://127.0.0.1:9", key: "" }, model: "server:prova:finto" } as any); srv.unref();
const W = path.join(TMP, "english"); fs.mkdirSync(path.join(W, "src"), { recursive: true });
const manda = async (id: string, text: string, s: any[], ok: any = true) => { copione = s; chiesto.length = 0; const ev: any[] = []; await A.turn(id, { text }, e => ev.push(e), async () => ok, new AbortController().signal); return ev; };
const usa = (...calls: any[]) => ({ calls });
// I pezzi fissi dei testi italiani per il modello, tolti quelli che in inglese sono uguali.
const pezzi = [...new Set(Object.entries(INGLESE_MODELLO).flatMap(([k, v]) => k.split(/\{\d+\}/).map(x => x.trim()).filter(x => x.length > 7 && !v.includes(x))))];
const italiano = (x: any) => { const t = JSON.stringify(x.map((b: any) => b.messages)); return pezzi.filter(p => t.includes(JSON.stringify(p).slice(1, -1))); };

test("chat in inglese: istruzioni ed esiti degli strumenti sono tutti in inglese, anche gli errori", async () => {
  fs.writeFileSync(path.join(W, "src/a.js"), "export const a = 1;\nexport const b = 2;\n"); fs.writeFileSync(path.join(W, "x.bin"), Buffer.from([0, 1, 2, 0])); fs.writeFileSync(path.join(W, "AGENTS.md"), "Use double quotes.\n"); fs.writeFileSync(path.join(W, "empty.txt"), "");
  fs.writeFileSync(path.join(W, "long.txt"), Array.from({ length: 1500 }, (_, i) => `Entry ${i}: the value is ${i * 3}`).join("\n"));
  S.impostaLingua("en"); let c: any; try { c = store.createChat({ model: "server:prova:finto", workspace: W, auto: 2, web: 1 }); assert.equal(c.lingua, "en"); assert.equal(c.title, "New chat");
    const ev = await manda(c.id, "check the files", [usa(["read", { path: "nope.js" }], ["read", { path: "src" }], ["read", { path: "x.bin" }], ["read", { path: "empty.txt" }], ["read", { path: "long.txt" }], ["read", { path: "long.txt", from: 9000 }], ["read", { path: "../out.txt" }], ["read", {}]),
      usa(["search", { query: "nothing like this" }], ["search", { query: "Entry" }], ["search", { query: "export const" }], ["list", {}], ["list", { pattern: "*.zzz" }]), usa(["edit", { path: "src/a.js", old: "a = 7", new: "a = 8" }], ["edit", { path: "src/a.js", old: "const", new: "let" }], ["edit", { path: "src/a.js", old: "a = 1", new: "a = 1" }], ["edit", { path: "src/a.js", old: "a = 1;", new: "a = 1" }], ["edit", { path: "src/a.js", old: "a = 1", new: "a = (" }], ["write", { path: "n.txt", content: "one" }], ["write", { path: "n.docx", content: "one" }]),
      usa(["run", { command: "exit 3" }], ["run", { command: "echo hi" }], ["recall", {}], ["recall", { id: 99999 }], ["banana", {}], ["web_read", { url: "http://127.0.0.1/x" }], ["web_read", { url: "ftp://x.y" }]), usa(["write", { path: "n2.txt", content: "z" }]), { text: "All done." }]);
    assert.equal(ev.at(-1).t, "fine"); assert.deepEqual(italiano(chiesto), []); const s = chiesto[0].messages[0].content; assert.match(s, /^You are Vertex, an assistant\. Reply in the user's language/); assert.match(s, /\nFiles: AGENTS\.md, empty\.txt, long\.txt, src\/a\.js, x\.bin\./); assert.match(s, /Project instructions \(AGENTS\.md\)/);
    const esiti = chiesto.at(-1).messages.filter((m: any) => m.role === "tool").map((m: any) => m.content).join("\n"); for (const r of [/Error: the file nope\.js does not exist/, /no results/, /exit code 3/, /unknown tool: banana/, /text not found/, /text found 2 times/, /written n\.txt \(1 line\)/, /path outside the working folder/]) assert.match(esiti, r);
    // Conferma negata, chiamata troncata, modifica solo descritta, esplorazione, agente, modalità piano.
    store.updateChat(c.id, { auto: 0, team: 1 }); await manda(c.id, "write it", [usa(["write", { path: "no.txt", content: "x" }]), { text: "ok" }], false); assert.match(chiesto.at(-1).messages.at(-1).content, /did not allow/); assert.deepEqual(italiano(chiesto), []);
    store.updateChat(c.id, { auto: 2 }); await manda(c.id, "fix src/a.js", [{ ...usa(["write", { path: "t.txt", content: "x" }]), finish: "length" }, { text: "```js\nexport const a = 1;\n```" }, { text: "ok" }]); assert.match(JSON.stringify(chiesto.at(-1).messages), /No file changed/); assert.deepEqual(italiano(chiesto), []);
    await manda(c.id, "where is a defined?", [usa(["explore", { question: "where is a" }]), { text: "In src/a.js:1 and src/zz.js:3." }, usa(["delegate", { task: "look at a" }]), { text: "Nothing to change." }, { text: "In src/a.js." }]); assert.match(JSON.stringify(chiesto), /Exploration started/); assert.match(JSON.stringify(chiesto), /You work for another assistant/); assert.deepEqual(italiano(chiesto), []);
    store.updateChat(c.id, { auto: 3 }); await manda(c.id, "plan a change", [usa(["write", { path: "p.txt", content: "x" }]), { text: "1. Do it" }]); assert.match(JSON.stringify(chiesto[0].messages.at(-1)), /Plan mode/); assert.deepEqual(italiano(chiesto), []);
  } finally { S.impostaLingua("it"); }
});
test("una chat tiene la lingua con cui è nata, anche se poi l'interfaccia cambia", async () => {
  S.impostaLingua("en"); const en = store.createChat({ model: "server:prova:finto", workspace: W }); S.impostaLingua("it"); const it = store.createChat({ model: "server:prova:finto", workspace: W }); assert.equal(it.lingua, "it");
  await manda(en.id, "hello there", [{ text: "Hi" }]); const prima = chiesto[0].messages[0].content; await manda(it.id, "ciao", [{ text: "Ciao" }]); const italiana = chiesto[0].messages[0].content; assert.match(prima, /^You are Vertex/); assert.match(italiana, /^Sei Vertex, un assistente\. Rispondi nella lingua dell'utente, in modo chiaro e diretto\. Oggi è il /);
  try { S.impostaLingua("en"); await manda(it.id, "ancora", [{ text: "Sì" }]); assert.equal(chiesto[0].messages[0].content, italiana); S.impostaLingua("it"); await manda(en.id, "again", [{ text: "Yes" }]); assert.equal(chiesto[0].messages[0].content, prima); } finally { S.impostaLingua("it"); }
});
test("due chat insieme in lingue diverse non si mescolano", async () => {
  const a = S.conLingua("en", async () => { await new Promise(r => setTimeout(r, 20)); return S.pm("nessun risultato"); }), b = S.conLingua("it", async () => { await new Promise(r => setTimeout(r, 10)); return S.pm("nessun risultato"); }); assert.deepEqual(await Promise.all([a, b]), ["no results", "nessun risultato"]); assert.equal(S.pm("nessun risultato"), "nessun risultato");
  assert.match(C.systemPrompt({ ...store.createChat({}), lingua: "en" } as any), /Today is \d{1,2} \w+ 20\d\d/);
});
