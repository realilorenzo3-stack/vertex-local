import "./setup.ts"; import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import path from "node:path"; import { DatabaseSync } from "node:sqlite"; import { TMP } from "./setup.ts";
const { trasloca } = await import("../src/trasloco.ts"); let n = 0;
/** Una cartella come la lasciava la versione 0.6.0. */
function prepara() {
  const base = path.join(TMP, "trasloco " + ++n), v = path.join(base, "Nocciolo"), a = path.join(base, "Vertex"), scrivi = (f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(v, f)), { recursive: true }); fs.writeFileSync(path.join(v, f), t); };
  scrivi("models/Prova/p.gguf", "pesi"); scrivi("logs/nocciolo.log", "righe"); scrivi("engine/b1/x", "motore"); scrivi("settings.json", JSON.stringify({ v: 2, modelDirs: [path.join(v, "models"), v + "Lab", "/altro/models"], instructions: "Nocciolo" }));
  const db = new DatabaseSync(path.join(v, "nocciolo.db")); db.exec("PRAGMA journal_mode=WAL; CREATE TABLE t(x); INSERT INTO t VALUES('chat')"); return { base, v, a, db };
}
const leggi = (a: string) => { const d = new DatabaseSync(path.join(a, "vertex.db")), r = d.prepare("SELECT x FROM t").all().map((r: any) => r.x); d.close(); return r; };
test("trasloco: modelli, chat e impostazioni passano nella cartella nuova", () => {
  const { v, a, db } = prepara(); db.close(); assert.equal(trasloca(v, a), true); assert.ok(!fs.existsSync(v)); assert.deepEqual(leggi(a), ["chat"]); assert.equal(fs.readFileSync(path.join(a, "models/Prova/p.gguf"), "utf8"), "pesi"); assert.ok(fs.existsSync(path.join(a, "logs/vertex.log")));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a, "settings.json"), "utf8")), { v: 2, modelDirs: [path.join(a, "models"), v + "Lab", "/altro/models"], instructions: "Nocciolo" }); assert.equal(trasloca(v, a), false);
});
test("trasloco: se la versione vecchia è aperta si ferma senza perdere nulla, poi riprende", () => {
  const { v, a, db } = prepara(); assert.throws(() => trasloca(v, a), /Chiudi le finestre/); assert.ok(!fs.existsSync(a)); db.exec("INSERT INTO t VALUES('dopo')"); db.close(); assert.equal(trasloca(v, a), true); assert.deepEqual(leggi(a), ["chat", "dopo"]);
});
test("trasloco: si unisce a una cartella nuova già iniziata, e riprende se era stato interrotto", () => {
  const { v, a, db } = prepara(); db.close(); fs.mkdirSync(path.join(a, "engine/vertex-7"), { recursive: true }); fs.writeFileSync(path.join(a, "engine/vertex-7/y"), "nuovo"); trasloca(v, a); assert.deepEqual(fs.readdirSync(path.join(a, "engine")).sort(), ["b1", "vertex-7"]); assert.ok(!fs.existsSync(v)); assert.deepEqual(leggi(a), ["chat"]);
  fs.renameSync(path.join(a, "vertex.db"), path.join(a, "nocciolo.db")); assert.equal(trasloca(v, a), true); assert.deepEqual(leggi(a), ["chat"]);
});
test("trasloco: chi parte da zero, o usa già il nome nuovo, non se ne accorge", () => { const { v, a, db } = prepara(); db.close(); trasloca(v, a); fs.mkdirSync(v); assert.equal(trasloca(v, a), false); assert.ok(fs.existsSync(v)); assert.equal(trasloca(path.join(v, "x"), path.join(v, "y")), false); });
