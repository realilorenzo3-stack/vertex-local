import { zip } from "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict";
const { extract, pick, chunk } = await import("../src/docs.ts");
test("docx: titoli, tabelle, entità", async () => { const r = await extract("a.docx", zip({ "word/document.xml": `<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Titolo &amp; co</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>` })); assert.match(r.text, /^# Titolo & co/); assert.match(r.text, /\| A \| B \|/); });
test("xlsx: stringhe condivise e celle vuote", async () => { const r = await extract("a.xlsx", zip({ "xl/workbook.xml": `<sheets><sheet name="Dati" sheetId="1" r:id="rId1"/></sheets>`, "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`, "xl/sharedStrings.xml": `<sst><si><t>Nome</t></si></sst>`, "xl/worksheets/sheet1.xml": `<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"/><c r="C1"><v>42</v></c></row></sheetData>` })); assert.equal(r.text, "## Foglio Dati\nNome\t\t42"); });
test("pdf: testo e numero di pagina", async () => {
  const s = "BT /F1 12 Tf 50 700 Td (Fattura numero 4471 del fornitore Rossi) Tj ET", o = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", `<</Length ${s.length}>>stream\n${s}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let b = "%PDF-1.4\n"; const at = o.map((x, i) => { const p = b.length; b += `${i + 1} 0 obj${x}endobj\n`; return p; }); const x = b.length; b += `xref\n0 6\n0000000000 65535 f \n${at.map(p => String(p).padStart(10, "0") + " 00000 n \n").join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  const r = await extract("a.pdf", Buffer.from(b)); assert.equal(r.pages, 1); assert.match(r.text, /\[pagina 1\]\nFattura numero 4471/);
});
test("binari e file vuoti rifiutati", async () => { await assert.rejects(extract("a.exe", Buffer.from([1, 0, 2])), /non supportato/); await assert.rejects(extract("a.txt", Buffer.from("  ")), /non contiene testo/); });
test("pdf rovinato: si dice che cosa fare", async () => { await assert.rejects(extract("a.pdf", Buffer.from("%PDF-1.4\nniente")), /rovinato o incompleto/); });
test("testo ANSI italiano", async () => assert.equal((await extract("a.txt", Buffer.from([0x70, 0x65, 0x72, 0x63, 0x68, 0xe9]))).text, "perché"));
const long = Array.from({ length: 200 }, (_, i) => `Articolo ${i}. Disposizioni generali numero ${i * 3}, testo di riempimento per rendere lungo il paragrafo.`).join("\n") + "\nLa penale per recesso anticipato ammonta a 750 euro.\n" + "Altro testo finale.\n".repeat(50);
test("trova il brano giusto e rispetta il limite", () => { const p = pick(long, "Quanto costa la penale di recesso?", 2500); assert.match(p.text, /750 euro/); assert.ok(p.text.length <= 2600); assert.equal(p.sampled, false); });
test("non ripete i brani già presenti", () => { const a = pick(long, "penale recesso", 2500), b = pick(long, "penale recesso", 2500, new Set(a.ids)); assert.ok(!b.ids.some(i => a.ids.includes(i))); });
test("il riassunto campiona tutto il testo", () => { const p = pick(long, "Riassumi il documento", 5000), n = chunk(long).length; assert.ok(p.sampled && p.ids[0] === 0 && p.ids.at(-1)! > n / 2); });
{
  const { focus } = await import("../src/docs.ts");
  test("lettura mirata: struttura più parti pertinenti, molto più corta del file", () => {
    const l = Array.from({ length: 60 }, (_, i) => [`export function ${i === 41 ? "liberaSpazio" : "passo" + i}(x) {`, `  const valore = x * ${i} + ${i * 7};`, i === 41 ? "  // quando il contesto è pieno si tolgono i testi vecchi" : "  // calcolo ordinario del passo", "  return valore;", "}", ""]).flat(), t = focus(l, "come si libera spazio nel contesto?", 3000);
    assert.ok(t.length < 3400 && l.join("\n").length > 6000, String(t.length)); assert.match(t, /247: export function liberaSpazio/); assert.match(t, /249: .*contesto è pieno/); assert.match(t, /^\[file di 360 righe/); assert.equal(focus(["a", "b"], "zzz", 500), "");
  });
}
test("nomi con numeri: passo287 non si confonde con passo288", async () => { const { focus } = await import("../src/docs.ts"); const l = Array.from({ length: 400 }, (_, i) => [`export function passo${i}(x) {`, `  const base = ${i} * 3;`, "  return x > base ? x : base;", "}", ""]).flat(); assert.match(focus(l, "la funzione passo287 deve restituire x + 500", 4000), /1436: export function passo287/); });
