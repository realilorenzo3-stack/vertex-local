// Le scansioni: PDF fatti di sole immagini. Il testo lo riconosce il sistema operativo, quindi qui si prova quello vero, su Windows e su macOS.
import { TMP } from "./setup.ts";
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const { avvisoVuote, disegnaPagine, extract, SCANSIONE } = await import("../src/docs.ts"), { fogli, impagina, paginaFinta, RIGA } = await import("../src/sistema/ocr.ts"), { sistema } = await import("../src/sistema/index.ts");
const file = path.join(import.meta.dirname, "scansione.pdf"), buf = fs.readFileSync(file);
// Un Windows senza nessuna lingua per il riconoscimento esiste, ma è raro: lì la scansione si allega come foto.
const manca = await sistema.pagine({ file, pagine: [1] }).then(() => false, e => /nessuna lingua/.test(e.message) && e.message as string);

test("scansione: si legge, con la tabella in ordine", { skip: manca }, async () => {
  const r = await extract("fattura.pdf", buf); assert.deepEqual([r.kind, r.pages, r.scansioni, r.vuote.length], [SCANSIONE, 1, 1, 0]); assert.match(r.text, /^\[pagina 1\]\n/);
  assert.match(r.text, /Fattura numero 4471/); assert.match(r.text, /entro trenta giorni/); assert.match(r.text, /Cuscinetto \| 24 \| 176,40/); assert.match(r.text, /Manodopera \| 9 \| 342,00/); assert.ok(r.text.indexOf("Officine") < r.text.indexOf("Descrizione") && r.text.indexOf("Manodopera") < r.text.indexOf("pagamento"), r.text);
});
test("scansione: le pagine si possono anche disegnare, per guardarle come foto", async () => { const [p] = await disegnaPagine(buf, [1]); assert.equal(p.subarray(1, 4).toString(), "PNG"); assert.ok(p.readUInt32BE(16) >= 1000 && p.readUInt32BE(16) <= 1600, String(p.readUInt32BE(16))); });
const foglio = (righe: [number, number, string][], angolo = 0) => impagina(fogli(`= 1 2000 3000 ${angolo}\n` + righe.map(([x, y, t]) => [x, y, t.length * 20, 40, t].join("\t")).join("\n"))[0]);
test("scansione: celle affiancate sono una riga di tabella, anche se il riconoscimento le dà per colonna", () => {
  assert.equal(foglio([[100, 100, "Voce"], [100, 160, "Pane"], [100, 220, "Latte"], [900, 102, "Prezzo"], [900, 158, "3,20"], [900, 223, "1,75"]]), "Voce | Prezzo\nPane | 3,20\nLatte | 1,75");
});
test("scansione: due colonne di testo si leggono una alla volta", () => {
  const riga = (l: string, i: number) => `${l} riga ${i} con abbastanza parole`, r = Array.from({ length: 6 }, (_, i) => i), t = foglio(r.flatMap(i => [[100, 100 + i * 60, riga("sinistra", i)], [1100, 101 + i * 60, riga("destra", i)]] as [number, number, string][]));
  assert.equal(t.replace(/\n+/g, "\n"), [...r.map(i => riga("sinistra", i)), ...r.map(i => riga("destra", i))].join("\n")); assert.ok(!t.includes("|"));
});
test("scansione: una pagina un po' storta resta in riga", () => { const s = Math.sin(2 * Math.PI / 180), y = (x: number, b: number) => b + (x - 1000) * s; assert.equal(foglio([[100, y(140, 500), "Voce"], [1500, y(1560, 500), "Prezzo"], [100, y(140, 560), "Pane"], [1500, y(1540, 560), "3,20"]], 2), "Voce | Prezzo\nPane | 3,20"); });
test("scansione: le pagine senza testo si dicono all'utente", () => { assert.equal(avvisoVuote("a.pdf", []), ""); assert.match(avvisoVuote("a.pdf", [3]), /la pagina 3 è un'immagine/); assert.match(avvisoVuote("a.pdf", [1, 2, 5]), /3 pagine .*\(1, 2, 5\)/); });
test("scansione: la pagina finta che prepara il sistema si legge davvero, e ogni pagina finita si annuncia", { skip: manca }, async () => {
  const f = path.join(TMP, "finta.pdf"), fatte: number[] = []; fs.writeFileSync(f, paginaFinta()); const [p] = await sistema.pagine({ file: f, pagine: [1], avanza: n => fatte.push(n) }); assert.match(p.pezzi.map(x => x.t).join(" "), new RegExp(RIGA)); assert.deepEqual(fatte, [1]);
});
test("scansione: su Mac il riconoscimento si prepara prima che serva, una volta sola", { skip: process.platform !== "darwin" }, async () => {
  const nota = path.join(TMP, "nota-scansioni"); await sistema.preparaScansioni(nota); assert.equal(fs.readFileSync(nota, "utf8"), os.release()); assert.match(sistema.attesaScansione(), /solo la prima volta/);
});
