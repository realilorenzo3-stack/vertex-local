// Quali modelli si propongono su ogni computer, e che cosa si dice di quelli che ci sono già.
import "./setup.ts"; import fs from "node:fs"; import test from "node:test"; import assert from "node:assert/strict";
const { catalogo, CATALOG, giudizio, perPrimo } = await import("../src/consigli.ts"), { tipicaMac } = await import("../src/sistema/macos.ts"), { saveSettings, loadSettings, RITMO } = await import("../src/config.ts"), { VERSION } = await import("../src/server.ts"), { resoconto } = await import("../src/computer.ts");
const di = (gb: number) => Object.fromEntries(catalogo(gb).map(m => [m.id, m]));

test("consigli: su Windows e sui Mac piccoli i modelli provati, sui grandi versioni più precise e un modello più grande", () => {
  const base = CATALOG.filter(m => !m.grande).map(m => m.files); assert.deepEqual(catalogo(Infinity), CATALOG); assert.deepEqual(catalogo(Infinity, false).map(m => m.files), base); for (const gb of [16, 24]) assert.deepEqual(catalogo(gb).filter(m => !/^gemma26|bonsai/.test(m.id)).map(m => m.files), base, String(gb)); assert.deepEqual(catalogo(8).map(m => m.id), ["qwen4", "gemma26", "inkling", "gemma"]);
  assert.match(di(8).gemma26.files.join(), /IQ2_M\.gguf$/); assert.deepEqual(di(16).gemma26.files, CATALOG.find(m => m.id === "gemma26")!.files); assert.deepEqual([8, 16, 128].map(gb => di(gb).bonsai?.lento), [undefined, true, true]); assert.ok(!di(8).bonsai && !di(32).nemotron.lento);
  // La versione leggera di Gemma 4 26B serve solo dove quella normale non sta tutta in memoria. I modelli per le bozze si scaricano solo dove convengono, e contano nel peso.
  assert.deepEqual([8, 16, 24].map(gb => !!di(gb)["gemma26-leggero"]), [false, true, false]); const con = Object.fromEntries(catalogo(16, true, true).map(m => [m.id, m])), senza = Object.fromEntries(catalogo(16, true, false).map(m => [m.id, m])); assert.deepEqual(Object.values(con).filter(m => m.bozza).map(m => m.id), ["gemma26-leggero", "gemma26", "inkling", "gemma"]);
  assert.ok(Object.values(senza).every(m => !m.bozza) && catalogo(8, true, true).every(m => !m.bozza) && catalogo(16, false, true).every(m => !m.bozza)); assert.deepEqual([con.inkling.gb, senza.inkling.gb, con.qwen4.gb], [10.3, 9.8, senza.qwen4.gb]); assert.equal(catalogo(32, true, true).find(m => m.id === "inkling")!.gb, 18.8); assert.equal(CATALOG.find(m => m.id === "inkling")!.gb, 9.8);
  // Dei modelli più grandi della memoria, sui Mac si propone solo Nemotron e solo dove sta tutto in memoria: quelli densi vogliono la giostra, che è per Windows.
  assert.deepEqual([24, 32, 128].map(gb => catalogo(gb).filter(m => /nemotron|llama70|ripple/.test(m.id)).map(m => m.id).join()), ["", "nemotron", "nemotron"]); assert.ok(!di(32).nemotron.mac && !di(32).nemotron.lento && CATALOG.find(m => m.id === "nemotron")!.lento);
  assert.match(di(32).inkling.files[0], /Q4_K_XL/); assert.match(di(32).qwen4.files[0], /IQ2_XXS/); assert.match(di(48).qwen4.files[0], /Q4_K_XL/); assert.equal(di(48).flash, undefined); assert.match(di(64).flash.files[0], /IQ2_XS.*-00001-of-00003/); assert.match(di(128).flash.files[3], /Q4_K_XL.*-00004-of-00004/); assert.equal(catalogo(192)[0].id, "qwen4");
});
test("consigli: una velocità misurata vale solo per il file misurato, e ogni voce è completa", () => {
  const misurati = new Set([8, 16].flatMap(gb => catalogo(gb)).filter(m => m.mac).map(m => m.files[0])); assert.equal(misurati.size, 7); for (const gb of [8, 16, 32, 48, 64, 128]) for (const m of catalogo(gb)) { assert.equal(!!m.mac, misurati.has(m.files[0]), `${gb} ${m.id}`); assert.ok(m.name && m.repo.includes("/") && m.gb > 1 && m.files.length); }
});
test("giudizio: tutto in memoria, in parte dal disco, troppo grande", () => {
  const w = { experts: 9312, lazy: 10987, rest: 2004, kvPerToken: 22528, kvFixed: 0 }, q = (gb: number, x = w, moe = true) => giudizio({ moe }, x, tipicaMac(gb * 1024));
  assert.match(q(8).testo, /^1\d% degli esperti in memoria/); assert.ok(q(8).si); assert.equal(q(24).testo, "sta tutto in memoria"); assert.deepEqual([q(8, { ...w, experts: 40000 }).si, q(32, { ...w, experts: 40000 }).si], [false, true]);
  // Un M4 da 16 GB: il file vero di Qwen4 ci sta tutto, quello a 4 bit no.
  const vero = { ...w, mtp: 464, emb: 273 }; assert.match(giudizio({ moe: true }, vero, 10884).testo, /^89%/); assert.equal(giudizio({ moe: true }, vero, 10884, 11458).testo, "sta tutto in memoria"); assert.match(giudizio({ moe: true }, { ...vero, experts: 20928 }, 10884, 11458).testo, /esperti in memoria/);
  assert.equal(q(8, { experts: 0, lazy: 0, rest: 6500, kvPerToken: 30000, kvFixed: 0 }, false).si, false); assert.equal(q(16, { experts: 0, lazy: 0, rest: 6500, kvPerToken: 30000, kvFixed: 0 }, false).si, true);
});
test("memoria tipica dei Mac: cresce con il computer e non supera il limite di Apple", () => { assert.deepEqual([8, 16, 24, 36, 64].map(g => tipicaMac(g * 1024)), [4096, 10884, 16384, 24576, 49152]); });
test("primo modello: quello consigliato, non il primo in ordine alfabetico, e mai uno troppo grande se ce n'è un altro", () => {
  const m = (name: string): any => ({ id: name, name }), l = ["Altro", "Inkling 2 Mini X", "Qwen4 35B A3B Y"].map(m), nomi = (f: (x: any) => boolean) => perPrimo(l, f).map(x => x.name[0]).join(""); assert.equal(nomi(() => true), "QIA"); assert.equal(nomi(x => x.name[0] !== "Q"), "IAQ");
});
test("ritmo: si salva fra 20 e 100 e il motore lo trova nel suo file", () => { assert.equal(loadSettings().ritmo, 100); assert.equal(saveSettings({ ritmo: 70 }).ritmo, 70); assert.equal(fs.readFileSync(RITMO, "utf8"), "70"); assert.equal(saveSettings({ ritmo: 3 }).ritmo, 20); assert.equal(saveSettings({ ritmo: 100 }).ritmo, 100); });
test("resoconto intero: dice il computer e i modelli, senza percorsi né nomi della persona", async () => { const os = await import("node:os"), t = await resoconto(VERSION), io = os.userInfo().username; assert.match(t, /^Vertex \d+\.\d+\.\d+/); assert.match(t, /GB di RAM|RAM \d/); assert.match(t, /Modelli:/); assert.ok(!t.includes(os.homedir()) && !(io.length > 2 && t.includes(io)) && !t.includes(os.hostname()) && !/[\\/](Users|home)[\\/]/.test(t)); });
