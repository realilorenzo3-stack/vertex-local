import { TMP } from "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path";
const { applyEdit, changed, syntax } = await import("../src/edit.ts"), T = await import("../src/tools.ts"), S = await import("../src/search.ts");
const src = "function a() {\n    if (x) {\n        return “uno”;  \n    }\n}\n\nfunction b() {\n    return 2;\n}\n";
test("modifica esatta, con a capo Windows conservati", () => { const r = applyEdit("a\r\nb\r\nc\r\n", "a\nb", "a\nB\nB2"); assert.equal(r.text, "a\r\nB\r\nB2\r\nc\r\n"); assert.equal(r.how, ""); });
test("spazi finali e virgolette tipografiche tollerati", () => { const r = applyEdit(src, '        return "uno";', '        return "due";'); assert.equal(r.how, "spazi"); assert.match(r.text, /return "due";\n    }/); assert.equal(r.line, 3); });
test("rientro sbagliato: si adatta a quello del file", () => { const r = applyEdit(src, "if (x) {\n    return \"uno\";\n}", "if (x && y) {\n    return \"uno\";\n}"); assert.equal(r.how, "rientro"); assert.match(r.text, /^    if \(x && y\) \{\n        return "uno";\n    \}\n\}/m); });
test("numeri di riga copiati per sbaglio", () => assert.match(applyEdit(src, "7: function b() {\n8:     return 2;", "7: function b() {\n8:     return 3;").text, /function b\(\) \{\n    return 3;\n\}/));
test("modifica già fatta: nessun danno", () => { const r = applyEdit(src, "    return 9;", "function b() {\n    return 2;"); assert.equal(r.how, "presente"); assert.equal(r.text, src); });
test("testo ambiguo o assente: errore con indicazioni utili", () => { assert.throws(() => applyEdit("x\ny\nx\n", "x", "z"), /2 volte \(righe 1, 3\)/); assert.throws(() => applyEdit(src, "function b() {\n    return 22;\n    fine();", "q"), /7: function b\(\) \{\n8: {5}return 2;/); assert.throws(() => applyEdit(src, "zzz qqq www", "q"), /leggilo/); assert.throws(() => applyEdit(src, " ", "q"), /vuoto/); assert.throws(() => applyEdit(src, "a", "a"), /uguali/); });
test("testo ripetuto: si indica il punto vicino a ciò che è stato chiesto", () => {
  const s = Array.from({ length: 30 }, (_, i) => `function passo${i}(x) {\n  const base = ${i} * 3;\n  if (x > base) {\n    return x - 1;\n  }\n}\n`).join(""), err = (t: string, old: string, chiesto?: string) => { try { applyEdit(t, old, "nuovo", chiesto); } catch (e) { return (e as Error).message; } return ""; };
  for (const f of [s, s.replaceAll("\n", "\r\n")]) for (const old of ["    return x - 1;", "  return x - 1;"]) { const m = err(f, old, "In passi.js passo12 deve restituire x + 5"); assert.match(m, /riga 76, vicina a "passo12"/); const righe = m.split("\n").slice(1).join("\n"); assert.equal(righe, "  const base = 12 * 3;\n  if (x > base) {\n    return x - 1;"); const r = applyEdit(f, righe, righe.replace("- 1", "+ 5")); assert.equal(r.line, 74); assert.match(r.text, /const base = 12 \* 3;\r?\n  if \(x > base\) \{\r?\n    return x \+ 5;/); }
  for (const q of [undefined, "correggi il difetto", "la funzione passo99"]) assert.match(err(s, "    return x - 1;", q), /per renderlo unico$/); // niente da indicare: il messaggio di sempre
  assert.match(err("function login() {\n  a();\n  esci();\n}\nfunction altro() {\n  a();\n  esci();\n}\n", "  esci();", "La funzione login non deve uscire"), /riga 3, vicina a "login"/);
});
test("cancellare righe intere non lascia righe vuote", () => assert.equal(applyEdit("a\n  b  \nc\n", "b", "").text, "a\n    \nc\n".replace("    ", "    ")));
test("conta le righe cambiate", () => { assert.deepEqual(changed("a\nb\nc", "a\nX\nY\nc"), { add: 2, del: 1 }); assert.deepEqual(changed("", "a\nb"), { add: 2, del: 0 }); });
test("controllo di sintassi: js, ts, json, python", async () => {
  const f = (n: string, t: string) => { const p = path.join(TMP, n); fs.writeFileSync(p, t); return syntax(p, t); };
  assert.equal(await f("a.js", "const a = 1;"), ""); assert.match(await f("b.js", "const a = ;"), /riga 1: .*Unexpected token/); assert.equal(await f("c.ts", "import x from 'y'; const a: number = 1; export { a };"), ""); assert.match(await f("d.ts", "let k = 1;\nconst a: = 1;\n"), /^riga 2: /); assert.equal(await f("e.ts", "enum A { B }"), "");
  assert.notEqual(await f("a.json", "{a:1}"), ""); assert.equal(await f("b.json", '{"a":1}'), ""); assert.match(await f("a.py", "def f(:\n  pass\n"), /riga 1/); assert.equal(await f("b.py", "def f():\n  pass\n"), "");
});
test("nomi e parametri presi da altri programmi", () => {
  assert.deepEqual(T.repairCall("str_replace", '{"file_path":"a.ts","old_string":"x","new_string":"y"}'), { name: "edit", args: { path: "a.ts", old: "x", new: "y" }, bad: false });
  assert.deepEqual(T.repairCall("bash", '{"cmd":"dir"}').args, { command: "dir" }); assert.deepEqual(T.repairCall("grep", '{"pattern":"foo","path":"src"}'), { name: "search", args: { regex: "foo", glob: "src" }, bad: false });
  assert.equal(T.repairCall("write", '{"path":"a.txt","content":"riga 1\nriga 2"}').args.content, "riga 1\nriga 2"); assert.equal(T.repairCall("read", "{rotto").bad, true); assert.equal(T.repairCall("read", '"{\\"path\\":\\"a\\"}"').args.path, "a"); assert.match(T.repairCall("write", '{"path":"a.json","content":{"a":1}}').args.content, /"a": 1/);
});
test("chiamate finite nel testo", () => { assert.deepEqual(T.leakedCalls('ok <tool_call>\n{"name":"read","arguments":{"path":"a"}}\n</tool_call>'), [{ name: "read", raw: '{"path":"a"}' }]); assert.deepEqual(T.leakedCalls("<function=run>\n<parameter=command>\ndir\n</parameter>\n</function>"), [{ name: "run", raw: '{"command":"dir"}' }]); assert.deepEqual(T.leakedCalls("testo normale"), []); });
test("percorso sbagliato: corretto se il nome è unico, altrimenti suggerito", async () => {
  const w = path.join(TMP, "prog"); fs.mkdirSync(path.join(w, "src/x"), { recursive: true }); fs.writeFileSync(path.join(w, "src/x/unico.ts"), "const k = 1;\n"); fs.writeFileSync(path.join(w, "src/x/index.ts"), ""); fs.writeFileSync(path.join(w, "src/index.ts"), ""); const c = { workspace: w, maxChars: 4000 };
  assert.match(await T.runTool("read", { path: "unico.ts" }, c), /percorso corretto: src\/x\/unico\.ts\]\nconst k/); await assert.rejects(T.runTool("read", { path: "lib/index.ts" }, c), /Forse: src\/index\.ts, src\/x\/index\.ts/); await assert.rejects(T.runTool("read", { path: "src" }, c), /è una cartella/); await assert.rejects(T.runTool("read", { path: "../fuori.ts" }, c), /fuori dalla cartella/);
  let saved: any; const r = await T.runTool("edit", { path: "src/x/unico.ts", old: "const k = 1;", new: "const k = ;" }, { ...c, snap: (_r, rel, before, after) => { saved = { rel, before: before!.toString(), after: after.toString() }; } }); assert.match(r, /errore di sintassi/); assert.deepEqual(saved, { rel: "src/x/unico.ts", before: "const k = 1;\n", after: "const k = ;\n" });
});
test("aggiunta in fondo con old vuoto", async () => { const f = path.join(TMP, "coda.js"); fs.writeFileSync(f, "const a = 1;\r\n\r\n"); assert.match(await T.runTool("edit", { path: "coda.js", old: "", new: "const b = 2;\n" }, { workspace: TMP, maxChars: 1000 }), /aggiunto in fondo a coda\.js$/); assert.equal(fs.readFileSync(f, "utf8"), "const a = 1;\r\n\r\nconst b = 2;\r\n"); });
test("ricerca: espressione regolare vera, glob, e fermata se patologica", async () => {
  const w = path.join(TMP, "cerca"); fs.mkdirSync(path.join(w, "node_modules/x"), { recursive: true }); fs.writeFileSync(path.join(w, "a.js"), "let foo1 = 2\nlet bar = 3\n"); fs.writeFileSync(path.join(w, "node_modules/x/b.js"), "foo1"); fs.writeFileSync(path.join(w, "c.md"), "foo9\n");
  assert.deepEqual(await S.searchSafe(w, "foo\\d"), ["a.js:1: let foo1 = 2", "c.md:1: foo9"]); assert.deepEqual(await S.searchSafe(w, "foo\\d", "*.md"), ["c.md:1: foo9"]); assert.deepEqual(await S.searchSafe(w, "bar ("), []);
  fs.writeFileSync(path.join(w, "male.txt"), "a".repeat(3000) + "!"); const ac = new AbortController(); setTimeout(() => ac.abort(), 700); await assert.rejects(S.searchSafe(w, "^(a+)+$", undefined, ac.signal), /interrotto/);
});
test.after(() => fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }));
{
  const { spread } = await import("../src/search.ts");
  test("troppi risultati: qualche riga da ogni file", () => {
    const l = ["a.js", "b/c.js", "d.js"].flatMap(f => Array.from({ length: 40 }, (_, i) => `${f}:${i + 1}: riga con testo abbastanza lungo numero ${i}`)), t = spread([...l, "[altri 30 risultati: restringi la ricerca]"], 1500);
    assert.ok(t.length <= 1560, String(t.length)); for (const f of ["a.js (40 righe)", "b/c.js (40 righe)", "d.js (40 righe)"]) assert.ok(t.includes(f), f); assert.match(t, /di 150: restringi/); assert.equal(spread(l.slice(0, 2), 1500), l.slice(0, 2).join("\n"));
  });
}
{
  const { runTool } = await import("../src/tools.ts"), fs = await import("node:fs"), path = await import("node:path"), os = await import("node:os"); const d = fs.mkdtempSync(path.join(os.tmpdir(), "noc-lungo-"));
  test("file lungo: la prima lettura dà le parti vicine alla domanda, le altre restano normali", async () => {
    fs.writeFileSync(path.join(d, "capitolato.md"), Array.from({ length: 400 }, (_, i) => `## Articolo ${i + 1}\nIl fornitore consegna il materiale entro ${i % 30} giorni.${i === 262 ? " Per il lotto Aurora la penale è di 1.350 euro." : ""}\n`).join("\n")); const c = { workspace: d, maxChars: 4000 }, q = "quanto si paga di penale per il lotto Aurora?";
    const a = await runTool("read", { path: "capitolato.md" }, { ...c, ask: q }); assert.match(a, /\d+: .*Aurora.*1\.350/); assert.ok(a.length < 4300); assert.match(await runTool("read", { path: "capitolato.md" }, c), /usa search/); assert.doesNotMatch(await runTool("read", { path: "capitolato.md", from: 5 }, { ...c, ask: q }), /Aurora/);
  }); test.after(() => fs.rmSync(d, { recursive: true, force: true }));
}
{
  const { runTool } = await import("../src/tools.ts"), fs = await import("node:fs"), path = await import("node:path"), os = await import("node:os");
  test("gli script .ps1 creati dal modello partono anche se Windows li blocca di serie", { skip: process.platform !== "win32" }, async () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "noc-ps-")); fs.writeFileSync(path.join(d, "a.ps1"), "Write-Output ('fatto ' + (2+3))"); assert.match(await runTool("run", { command: ".\\a.ps1" }, { workspace: d, maxChars: 2000 }), /fatto 5/); fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 }); });
}
