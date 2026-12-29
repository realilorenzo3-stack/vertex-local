// Riscrive src/pesi.json dai file veri dei modelli del catalogo, che devono essere già sul PC: serve a dire se un modello gira prima di scaricarlo.
// Si lancia dopo aver aggiunto un modello al catalogo:  node bench/pesi.mjs   I modelli che qui non ci sono restano com'erano.
import fs from "node:fs"; import path from "node:path"; import { listModels, weigh } from "../src/models.ts"; import { CATALOG } from "../src/consigli.ts";
const F = path.join(import.meta.dirname, "..", "src", "pesi.json"), prima = JSON.parse(fs.readFileSync(F, "utf8")), l = listModels(), tondo = x => typeof x === "number" ? Math.round(x) : Array.isArray(x) ? x.map(Math.round) : x, fuori = { ...prima }; // le voci con la barra sono le versioni per i Mac: restano
for (const c of CATALOG) {
  const m = l.find(x => path.basename(x.path) === path.basename(c.files[0])); if (!m) { console.log(`${c.id}: non è sul PC, resta com'era`); continue; } const w = Object.fromEntries(Object.entries(weigh(m)).map(([k, v]) => [k, tondo(v)])); if (m.arch !== "qwen35") delete w.ffn; // serve solo ai modelli divisi col processore
  fuori[c.id] = { arch: m.arch, moe: m.moe, engram: m.engram, ternario: m.ternario, sizeGB: m.sizeGB, ctxTrain: m.ctxTrain, w: { ...w, ...(m.bozza ? { bozza: tondo(fs.statSync(m.bozza).size / 2 ** 20) } : {}) } }; console.log(`${c.id}: ${m.sizeGB} GB`);
}
fs.writeFileSync(F, "{\n" + Object.entries(fuori).filter(([, v]) => v).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n") + "\n}\n");
