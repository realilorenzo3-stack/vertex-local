// I documenti già letti: si ritrovano nelle chat nuove, interi, e spariscono con la loro chat. E ciò che si dice a chi aspetta un allegato lento.
import "./setup.ts";
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path"; import { TMP } from "./setup.ts";
const { store } = await import("../src/store.ts"), { letti, riapri, ricorda } = await import("../src/biblioteca.ts"), { serve } = await import("../src/server.ts"), { sistema } = await import("../src/sistema/index.ts");
const P = Number(process.env.VERTEX_PORT), srv = await serve(P); test.after(() => { srv.closeAllConnections(); srv.close(); });
const api = async (m: string, u: string, b?: any) => { const r = await fetch(`http://127.0.0.1:${P}/api/${u}`, { method: m, headers: { "x-vertex": "1", "content-type": "application/json" }, body: b === undefined ? undefined : Buffer.isBuffer(b) ? new Uint8Array(b) : JSON.stringify(b) }); return { s: r.status, j: await r.json() as any }; };
const doc = (titolo: string, name: string, text: string, o: any = {}) => { const c = store.createChat({ title: titolo }); store.addDoc({ chat: c.id, name, kind: "txt", text, path: "", tokens: 9, pages: 0, ...o }); store.updateChat(c.id, { updated: Date.now() + store.chats().length }); return c.id; };
const affitto = "Contratto di locazione.\n\nIl canone mensile è di 640 euro, da versare entro il giorno 5.\n\nIl deposito cauzionale corrisponde a tre mensilità e viene restituito alla riconsegna delle chiavi.\n\nIl conduttore può recedere con preavviso di sei mesi, tramite raccomandata.";

test("documenti già letti: dal più recente, una volta sola, senza foto, testi incollati e file delle cartelle", () => {
  const a = doc("vecchia", "Contratto_affitto.pdf", affitto); doc("ricetta", "torta.docx", "Farina, uova e zucchero. Si inforna a 180 gradi per quaranta minuti."); const b = doc("nuova", "contratto_affitto.pdf", affitto + "\n\nRinnovato nel 2026.");
  doc("foto", "gatto.png", "", { kind: "img", path: "x.png" }); doc("incollo", "testo incollato", "parole parole"); doc("progetto", "main.ts", "export const x = 1", { path: path.join(TMP, "main.ts") }); doc("progetto vecchio", "src/main.ts", "export const x = 1");
  assert.deepEqual(letti().map(d => [d.name, d.titolo]), [["contratto_affitto.pdf", "nuova"], ["torta.docx", "ricetta"]]); assert.deepEqual(letti("affitto").map(d => d.titolo), ["nuova"]); assert.deepEqual(letti("", b).map(d => d.name), ["torta.docx"]);
  const n = store.createChat({}), l = letti("affitto")[0], d = riapri(n.id, l.id)!; assert.match(d.text, /Rinnovato nel 2026/); assert.equal(store.docs(n.id).length, 1); assert.equal(store.docs(n.id)[0].tokens, 0, "ogni modello conta i suoi"); assert.equal(riapri(n.id, l.id)!.id, d.id, "due volte non si aggiunge"); assert.equal(riapri(n.id, "non-esiste"), undefined);
  store.deleteChat(n.id); store.deleteChat(b); assert.deepEqual(letti("affitto").map(d => d.titolo), ["vecchia"]); store.deleteChat(a); assert.deepEqual(letti("affitto"), [], "con la chat se ne va anche il documento"); assert.equal(store.doc(l.id), undefined);
});
test("documenti già letti: la domanda ritrova il suo, le altre nessuno", async () => {
  const c = doc("casa", "Contratto_affitto.pdf", affitto), chi = async (q: string, senza = "") => (await ricorda(q, senza))?.name;
  assert.equal(await chi("quanto preavviso serve per recedere dal contratto?"), "Contratto_affitto.pdf"); assert.equal(await chi("il deposito cauzionale quando viene restituito?"), "Contratto_affitto.pdf"); assert.equal(await chi("che cosa dice il contratto di affitto?"), "Contratto_affitto.pdf"); assert.equal(await chi("a quanti gradi si inforna la torta con farina e uova?"), "torta.docx");
  for (const q of ["ciao, come stai?", "scrivi una poesia sul mare", "scrivi una funzione che ordina una lista", "quanto fa 640 per 3?", "traduci in inglese: buongiorno a tutti"]) assert.equal(await chi(q), undefined, q);
  assert.equal(await chi("quanto preavviso serve per recedere dal contratto?", c), undefined, "nella sua chat non serve proporlo"); store.deleteChat(c); assert.equal(await chi("quanto preavviso serve per recedere dal contratto?"), undefined);
});
test("documenti già letti: dal browser e dal terminale", async () => {
  const c = doc("casa", "Contratto affitto.pdf", affitto, { kind: "scansione", pages: 3 }), n = store.createChat({ title: "nuova" }).id, l = (await api("GET", "docs?q=affitto")).j; assert.equal(l.length, 1); assert.equal(l[0].titolo, "casa"); assert.ok(!JSON.stringify(l).includes("cauzionale"), "nell'elenco non c'è il testo");
  assert.equal((await api("GET", `docs?chat=${n}&text=${encodeURIComponent("quanto preavviso per recedere dal contratto?")}`)).j.id, l[0].id); assert.deepEqual((await api("GET", "docs?text=ciao")).j, {});
  const r = await api("POST", `chats/${n}/docs`, { doc: l[0].id }); assert.deepEqual([r.s, r.j.name, r.j.pages, r.j.scansioni], [200, "Contratto affitto.pdf", 3, 3]); assert.equal(store.docs(n)[0].text, affitto);
  // Nominato con la chiocciola in una chat senza cartella.
  const m = store.createChat({}).id, x = await api("POST", `chats/${m}/mention`, { path: "contratto affitto.pdf" }); assert.equal(x.s, 200); assert.equal(store.docs(m)[0].id, x.j.id); assert.equal((await api("POST", `chats/${m}/mention`, { path: "mario" })).s, 404); assert.equal((await api("POST", `chats/${m}/docs`, { doc: "xx" })).s, 404); for (const k of [c, n, m]) store.deleteChat(k);
});
test("allegato lento: a chi aspetta si dice che cosa sta succedendo", async () => {
  const vero = sistema.pagine, attesa = sistema.attesaScansione, c = store.createChat({}).id, u = `chats/${c}/reading`, buf = fs.readFileSync(path.join(import.meta.dirname, "scansione.pdf")); let via!: () => void; const p = new Promise<void>(ok => via = ok);
  sistema.attesaScansione = () => "si prepara"; sistema.pagine = async r => { await p; return r.pagine.map(n => ({ pagina: n, w: 100, h: 100, angolo: 0, pezzi: [{ x: 1, y: 1, w: 50, h: 9, t: "Testo riconosciuto nella pagina, abbastanza lungo" }] })); };
  try { const r = api("POST", `chats/${c}/files?name=prova.pdf`, buf); await new Promise(k => setTimeout(k, 600)); assert.deepEqual((await api("GET", u)).j, {}, "se è veloce non si dice niente"); let detto = {}; for (let i = 0; i < 80 && !Object.keys(detto).length; i++) { await new Promise(k => setTimeout(k, 150)); detto = (await api("GET", u)).j; } assert.deepEqual(detto, { "prova.pdf": "si prepara" }); via(); assert.equal((await r).s, 200); assert.deepEqual((await api("GET", u)).j, {}); } finally { via(); sistema.pagine = vero; sistema.attesaScansione = attesa; }
});
