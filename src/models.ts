// Trova i modelli già presenti sul PC: GGUF (LM Studio e cartella propria) e configurazioni di Strata.
import fs from "node:fs";
import path from "node:path";
import { DIRS, loadSettings } from "./config.ts";
import { tr } from "./lingua.ts";
import { sistema } from "./sistema/index.ts";

export interface Model {
  id: string; name: string; engine: "llama" | "strata" | "lmstudio" | "server"; path: string;
  sizeGB: number; mmproj?: string; arch?: string; ctxTrain?: number; vision: boolean;
  ternario?: boolean;    // pesi a tre valori (Bonsai): solo il nostro motore li calcola sulla scheda
  engram?: boolean;      // tabella n-gram da tenere su disco (Qwen4)
  moe?: boolean;         // a esperti: quelli usati spesso stanno in VRAM, gli altri in RAM
  bozza?: string;        // modello piccolo che propone le parole a questo: su Windows se è denso e più grande della VRAM, sui Mac vedi A_PARTE in piano.ts
  own?: boolean;         // scaricato da Vertex: si può eliminare da qui
  aggiunto?: string;     // scelto dall'utente con "Aggiungi un modello": il percorso del file, che resta dov'è
  where?: string;        // programma che ha scaricato il file, se non è Vertex
  server?: string; tools?: boolean; levels?: string[];
  weights?: Weights;
}
/** MB della memoria del contesto, a 8 bit oltre 32768 o se kv8. ub: gli strati a finestra scorrevole tengono la finestra più un blocco di lettura. */
export const kvMB = (w: Weights, ctx: number, ub = 4096, kv8 = false) => (w.kvPerToken * ctx / 2 ** 20 + w.kvFixed * (w.win ? (w.win + ub) / (w.win + 4096) : 1)) * (kv8 || ctx > 32768 ? 0.54 : 1);
/** Peso in MB per gruppo di tensori: serve a dividere il modello tra VRAM, RAM e disco. win: token della finestra scorrevole, se c'è (kvFixed la conta con blocchi da 4096). bozza: il modello piccolo, quando il file non c'è ancora.
 *  otto: gli esperti che servono per 8 token, uno strato per ogni grandezza. Con meno posto il motore non li cerca più mentre la scheda calcola, e scrive a metà velocità (misurato con Nemotron).
 *  strati: quanti strati hanno esperti, senza quello delle bozze. fuori: gli esperti di quello. leggeri: quanti MB ne restano portandoli a 2 bit in memoria. vaglio: i MB della copia a 2 bit della matrice del vocabolario (vedi Piano). */
export interface Weights { experts: number; lazy: number; rest: number; kvPerToken: number; kvFixed: number; win?: number; head?: number; mtp?: number; emb?: number; ffn?: number[]; bozza?: number; strati?: number; fuori?: number; leggeri?: number; vaglio?: number; otto?: number }

/** Legge solo i metadati di un GGUF (bastano i primi MB). Con "sizes" somma anche il peso dei tensori. */
export function readGguf(file: string, sizes?: Map<string, number>): Record<string, any> {
  const fd = fs.openSync(file, "r");
  try {
    let buf = Buffer.alloc(1 << 20), base = 0, len = fs.readSync(fd, buf, 0, buf.length, 0), pos = 0;
    const need = (n: number) => {
      if (pos + n <= len) return;
      base += pos; pos = 0;
      if (n > buf.length) buf = Buffer.alloc(n);
      len = fs.readSync(fd, buf, 0, buf.length, base);
      if (n > len) throw new Error(tr("GGUF troncato"));
    };
    const u32 = () => { need(4); const v = buf.readUInt32LE(pos); pos += 4; return v; };
    const u64 = () => { need(8); const v = Number(buf.readBigUInt64LE(pos)); pos += 8; return v; };
    const str = () => { const n = u64(); if (n > 1 << 26) throw new Error(tr("GGUF non valido")); need(n); const s = buf.toString("utf8", pos, pos + n); pos += n; return s; };
    const size = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8];
    const skip = (n: number) => { if (pos + n <= len) pos += n; else { base += pos + n; pos = 0; len = fs.readSync(fd, buf, 0, buf.length, base); } };
    const val = (t: number): any => {
      if (t === 8) return str();
      if (t === 9) { const et = u32(), n = u64(); if (et === 8) for (let i = 0; i < n; i++) skip(u64()); else if (et === 9) for (let i = 0; i < n; i++) val(9); else if (n > 512 || et === 6) skip(n * size[et]); else return Array.from({ length: n }, () => val(et)); return undefined; }
      if (!(t in size)) throw new Error(tr("tipo GGUF sconosciuto"));
      need(size[t]); const p = pos; pos += size[t];
      switch (t) {
        case 0: return buf.readUInt8(p); case 1: return buf.readInt8(p); case 2: return buf.readUInt16LE(p); case 3: return buf.readInt16LE(p);
        case 4: return buf.readUInt32LE(p); case 5: return buf.readInt32LE(p); case 6: return buf.readFloatLE(p); case 7: return buf[p] !== 0;
        case 10: return Number(buf.readBigUInt64LE(p)); case 11: return Number(buf.readBigInt64LE(p)); default: return buf.readDoubleLE(p);
      }
    };
    need(4); if (buf.toString("latin1", 0, 4) !== "GGUF") throw new Error(tr("non è un GGUF")); pos = 4;
    u32(); const nt = u64(), n = u64(); const out: Record<string, any> = {};
    for (let i = 0; i < n; i++) { const k = str(), v = val(u32()); if (v !== undefined) out[k] = v; }
    if (sizes) {
      // La dimensione di un tensore è la distanza dal successivo: così non serve conoscere i formati.
      const t: { n: string; o: number }[] = []; for (let i = 0; i < nt; i++) { const name = str(), d = u32(); for (let k = 0; k < d; k++) { const x = u64(); if (k === 1 && name === "output.weight") out["vertex.parole"] = x; } u32(); t.push({ n: name, o: u64() }); }
      const al = Number(out["general.alignment"]) || 32, data = Math.ceil((base + pos) / al) * al, end = fs.fstatSync(fd).size - data;
      t.sort((a, b) => a.o - b.o).forEach((x, i) => sizes.set(x.n, (t[i + 1]?.o ?? end) - x.o));
    }
    return out;
  } finally { fs.closeSync(fd); }
}

const avg = (v: any) => Array.isArray(v) ? v.reduce((a: number, b: number) => a + b, 0) / v.length : Number(v) || 0;
const weighed = new Map<string, Weights>();
export function weigh(m: Pick<Model, "path">): Weights {
  const hit = weighed.get(m.path); if (hit) return hit;
  const n = +(/-00001-of-(\d{5})\.gguf$/i.exec(m.path)?.[1] || 1), sizes = new Map<string, number>(); let kv: Record<string, any> = {};
  for (let i = 1; i <= n; i++) { const one = new Map<string, number>(), k = readGguf(n > 1 ? m.path.replace(/-00001-of-/, `-${String(i).padStart(5, "0")}-of-`) : m.path, one); if (i === 1) kv = k; kv["vertex.parole"] ||= k["vertex.parole"]; for (const [a, b] of one) sizes.set(a, b); }
  // "head": i pesi fuori dai livelli che stanno sempre sulla scheda. La tabella delle parole resta in RAM. "mtp": lo strato che propone le parole
  // successive, usato solo con le bozze. "ffn": la parte di ogni livello che può calcolare anche il processore.
  const w: Weights = { experts: 0, lazy: 0, rest: 0, kvPerToken: 0, kvFixed: 0, head: 0, mtp: 0, emb: 0, ffn: [] }; let attn = 0;
  // Gli strati "lineari" (Qwen3.8) hanno gli stessi nomi dell'attenzione ma una memoria piccola e fissa: contarli dava una finestra quattro volte più stretta.
  const di = (t: string) => +(/^blk\.(\d+)\./.exec(t)?.[1] ?? -1), lineari = new Set([...sizes.keys()].filter(t => /\.ssm_/.test(t)).map(di)), mtp = new Set([...sizes.keys()].filter(t => /\.nextn\./.test(t)).map(di));
  for (const [t, b] of sizes) { const i = di(t); if (t === "token_embd.weight") w.emb = b / 2 ** 20; if (mtp.has(i)) w.mtp! += b / 2 ** 20; else if (/\.ffn_(up|down|gate)\.weight$/.test(t)) w.ffn![i] = (w.ffn![i] || 0) + b / 2 ** 20; if (!/^blk\.|^(token|per_layer_token)_embd\./.test(t)) w.head! += b / 2 ** 20; if (/_exps\./.test(t)) w.experts += b / 2 ** 20; else if (t === "per_layer_token_embd.weight") w.lazy += b / 2 ** 20; else w.rest += b / 2 ** 20; if (/^blk\.\d+\.attn_(q|qkv)\.weight$/.test(t) && !lineari.has(i)) attn++; }
  // Memoria per token di contesto (16 bit): solo gli strati con attenzione. Quelli a finestra scorrevole occupano uno spazio fisso.
  const a = kv["general.architecture"], g = (k: string) => kv[`${a}.attention.${k}`], dim = avg(g("key_length")) || avg(kv[a + ".embedding_length"]) / (avg(g("head_count")) || 1);
  const win = avg(g("sliding_window")), pat = g("sliding_window_pattern"), heads = g("head_count_kv") ?? g("head_count"), blocks = Number(avg(kv[a + ".block_count"])) || attn, at = (v: any, i: number) => Array.isArray(v) ? Number(v[i % v.length]) || 0 : Number(v) || 0;
  // Strato per strato: in alcuni modelli quelli globali hanno molte meno teste di quelli a finestra (Gemma 4).
  // Alcuni strati possono essere percorsi più volte (Inkling 2): ogni passata ha la sua memoria.
  const loop = (k: string) => Number(kv[`${a}.loop.${k}`]) || 0, times = (i: number) => i >= loop("start") && i < loop("end") ? Math.max(1, loop("count")) : 1;
  let grow = 0, fixed = 0; for (let i = 0; i < blocks; i++) { const slides = !!win && (Array.isArray(pat) ? !!at(pat, i) : (i + 1) % (Number(pat) > 1 ? Number(pat) : 6) !== 0), one = at(heads, i) * (slides ? avg(g("key_length_swa")) || dim : dim) * 4 * times(i); if (slides) fixed += one; else grow += one; }
  const part = attn && blocks ? Math.min(1, attn / blocks) : 1; w.kvPerToken = grow * part; w.kvFixed = fixed * part * (win + 4096) / 2 ** 20; if (fixed) w.win = win;
  const max = (v: any) => Math.max(0, ...[v].flat().map(Number)), quanti = max(kv[a + ".expert_count"]), usati = max(kv[a + ".expert_used_count"]), strato = new Map<number, number>(); for (const [t, b] of sizes) if (/_exps\./.test(t)) strato.set(di(t), (strato.get(di(t)) || 0) + b); w.strati = [...strato.keys()].filter(i => !mtp.has(i)).length; w.fuori = [...strato].reduce((s, [i, b]) => s + (mtp.has(i) ? b : 0), 0) / 2 ** 20;
  if (w.fuori) w.leggeri = Math.min(w.fuori, [...mtp].length * quanti * 3 * avg(kv[a + ".embedding_length"]) * max(kv[a + ".expert_feed_forward_length"]) * 2.625 / 8 / 2 ** 20);
  if (avg(kv[a + ".embedding_length"]) === 2048) w.vaglio = (Number(kv["vertex.parole"]) || 0) * (2048 / 4 + 4) / 2 ** 20;
  if (quanti && usati) w.otto = [...new Set(strato.values())].reduce((s, b) => s + b / quanti * Math.min(quanti, 8 * usati + 1), 0) / 2 ** 20; weighed.set(m.path, w); return w;
}

const meta = new Map<string, Record<string, any>>();
function ggufMeta(file: string, mtime: number) {
  const k = file + "|" + mtime;
  if (!meta.has(k)) { try { meta.set(k, readGguf(file)); } catch { meta.set(k, {}); } }
  return meta.get(k)!;
}

function walk(dir: string, depth = 5): string[] {
  let out: string[] = [];
  let entries: fs.Dirent[]; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth > 0) out = out.concat(walk(p, depth - 1));
    else if (e.name.toLowerCase().endsWith(".gguf")) out.push(p);
  }
  return out;
}

export const STRATA = path.join(process.env.LOCALAPPDATA || path.dirname(DIRS.data), "Strata");
export function strataControl(): string | undefined {
  const base = path.join(STRATA, "components", "control");
  try {
    return fs.readdirSync(base).filter(v => /^\d+(\.\d+)+$/.test(v) && fs.existsSync(path.join(base, v, "serve", "server.py")))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map(v => path.join(base, v))[0];
  } catch { return undefined; }
}

/** Le parti di un modello diviso si chiamano "NOME-00001-of-00003.gguf", e il motore pretende proprio quel nome. coda: ciò che ci hanno aggiunto il browser o il Finder, come " (1)" o " copia". */
export const parteDi = (nome: string) => { const p = /^(.+)-(\d{5})-of-(\d{5})(.{0,20})\.gguf$/i.exec(nome); return p && +p[3] > 1 ? { base: p[1], n: +p[2], di: p[3], coda: p[4] } : undefined; };
/** Il nome del file di un modello senza estensione né numero della parte. Non è sempre il suo id: vedi doppioni(). */
export const nomeFile = (f: string) => path.basename(f).replace(/\.gguf$/i, "").replace(/-00001-of-\d+$/, "");
/** Autori diversi danno lo stesso nome a file diversi (l'originale di unsloth e una sua modifica): si mostrano tutti e due, il secondo con il nome della sua cartella accanto.
 *  Il nome semplice resta a quello che c'era prima, così chat e impostazioni che lo usano non cambiano modello da sole. Una copia dello stesso modello (stessa cartella, stesso peso: per esempio in LM Studio) si mostra una volta. */
function doppioni(l: Model[], quando: Map<string, number>): Model[] {
  const casa = (m: Model) => path.basename(path.dirname(m.path)).replace(/-GGUF$/i, ""), via = new Set<Model>(), altri = new Set<Model>(), presi = new Set(l.map(m => m.id));
  for (const id of presi) {
    const g = l.filter(m => m.id === id); if (g.length < 2) continue;
    const copie = new Set<string>(), unici = g.filter(m => { const k = casa(m).toLowerCase() + "|" + quando.get(m.path + "|peso"); if (copie.has(k)) { via.add(m); return false; } copie.add(k); return true; });
    for (const m of unici.sort((a, b) => quando.get(a.path)! - quando.get(b.path)!).slice(1)) { let n = `${id} (${casa(m)})`; for (let i = 2; presi.has(n); i++) n = `${id} (${casa(m)} ${i})`; presi.add(n); altri.add(m); m.id = n; m.name = n.replace(/-/g, " "); }
  }
  // Quelli con la cartella accanto vanno in fondo: senza una scelta si parte dal primo, e deve restare quello di prima.
  return [...l.filter(m => !via.has(m) && !altri.has(m)), ...altri];
}
/** File che da soli non fanno niente: la parte per le immagini e le bozze. */
export const ACCOMPAGNA = /mmproj|^mtp-|dflash|dspark/i;
/** I modelli di bozze stanno accanto a quello grande (DFlash, e sui Mac anche gli "mtp-") o nella sua cartella "bozze". Da soli non si propongono. */
const ACCANTO = sistema.unificata ? /dflash|^mtp-/i : /dflash/i, BOZZE = /[\\/]bozze[\\/][^\\/]+$/;
const pulito = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
/** I file che possono accompagnare un modello scelto a mano: le sue parti, la parte per le immagini, le bozze.
 *  La sua cartella può essere Download, con dentro di tutto: lì un file vale solo se è chiaro che è suo. Se non è chiaro si resta senza immagini, che è meglio di immagini lette a caso. */
function vicini(f: string): string[] {
  const dir = path.dirname(f), nome = nomeFile(f), tutti = walk(dir, 0), parti = tutti.filter(x => nomeFile(x.replace(/-\d{5}(-of-\d{5}\.gguf)$/i, "-00001$1")) === nome), testa = (x: string) => { try { return ggufMeta(x, fs.statSync(x).mtimeMs); } catch { return {}; } };
  const soci = tutti.filter(x => ACCOMPAGNA.test(path.basename(x))), mio = testa(f), solo = tutti.length === parti.length + soci.length, chiamato = pulito(String(mio["general.name"] || "")), largo = mio[mio["general.architecture"] + ".embedding_length"];
  const suo = (x: string) => { const n = pulito(path.basename(x).replace(/\.gguf$/i, "").replace(/^mtp-|mmproj|dflash\d*|\b(b?f\d\d|i?q\d\w*)\b/gi, "")); return solo || n.length > 5 && pulito(nome).startsWith(n) || chiamato.length > 3 && pulito(String(testa(x)["general.name"] || "")) === chiamato; };
  const voto = (x: string) => /(^|[-_.])F16/i.test(path.basename(x)) ? 2 : /BF16/i.test(path.basename(x)) ? 1 : 0;
  // Le immagini arrivano al modello come numeri: se non sono quanti ne aspetta, quel file è di un altro.
  const vista = soci.filter(x => /mmproj/i.test(path.basename(x)) && suo(x) && [undefined, largo].includes(testa(x)["clip.vision.projection_dim"])).sort((a, b) => voto(b) - voto(a));
  return [...parti, ...vista, ...soci.filter(x => ACCANTO.test(path.basename(x)) && suo(x)), ...(solo ? walk(path.join(dir, "bozze"), 0) : [])];
}
export function listModels(): Model[] {
  const out: Model[] = [], visti = new Set<string>(), quando = new Map<string, number>();
  const s = loadSettings(), posti: { root: string; files: string[]; scelto?: string; da?: number }[] = s.modelDirs.map(root => ({ root, files: walk(root) }));
  // Quelli scelti a mano dopo tutti gli altri. Se il disco è staccato il file manca: non si mostra, ma resta segnato per quando torna.
  for (const x of s.modelFiles) if (fs.existsSync(x.path)) posti.push({ root: "", files: vicini(x.path), scelto: x.path, da: x.da });
  for (const { root, files, scelto, da } of posti) {
    for (const f of scelto ? [scelto] : files) {
      const b = path.basename(f);
      if (ACCOMPAGNA.test(b) || BOZZE.test(f) || /-0000[2-9]-of-|-000[1-9]\d-of-/.test(b) || parteDi(b)?.coda) continue; // con un nome cambiato il motore non trova le altre parti
      if (visti.has(f)) continue; visti.add(f); const id = nomeFile(f);
      const mm = files.find(x => path.dirname(x) === path.dirname(f) && /mmproj/i.test(path.basename(x)));
      const st = fs.statSync(f), m = ggufMeta(f, st.mtimeMs), arch = m["general.architecture"], moe = Number(m[arch + ".expert_count"]) > 0 || undefined; if (["dflash", "clip", "gemma4-assistant"].includes(String(arch))) continue;
      const dir = path.dirname(f), bozza = moe && !sistema.unificata ? undefined : files.find(x => path.dirname(x) === dir && ACCANTO.test(path.basename(x))) || files.find(x => path.dirname(x) === path.join(dir, "bozze"));
      const parts = files.filter(x => x !== f && path.dirname(x) === path.dirname(f) && /-\d{5}-of-\d{5}\.gguf$/i.test(x) && path.basename(x).startsWith(id + "-"));
      const want = +(/-of-(\d{5})\.gguf$/i.exec(f)?.[1] || 1); if (parts.length + 1 < want) continue; // download incompleto
      const bytes = [f, ...parts].reduce((s, x) => s + fs.statSync(x).size, 0); quando.set(f, da ?? st.mtimeMs); quando.set(f + "|peso", bytes);
      out.push({ id, name: id.replace(/-/g, " "), engine: "llama", path: f, sizeGB: +(bytes / 1e9).toFixed(1), mmproj: mm, bozza, ternario: m["general.file_type"] === 143 || undefined, engram: /^qwen4/i.test(String(arch)) || undefined, moe, own: root === DIRS.models || undefined, aggiunto: scelto, where: /[\\/]\.lmstudio[\\/]/i.test(f) ? "LM Studio" : undefined, arch, ctxTrain: m[arch + ".context_length"], vision: !!mm });
    }
  }
  if (strataControl()) {
    const dir = path.join(STRATA, "install");
    let names: string[] = []; try { names = fs.readdirSync(dir); } catch {}
    for (const n of names.filter(x => /^strata-.*\.json$/.test(x))) {
      try {
        const c = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")), a: string[] = c.args || [];
        const files = a.filter(x => /^[A-Za-z]:\\.*\.(gguf|strata)$/.test(x));
        if (!c.model_name || !files.length || !files.every(x => fs.existsSync(x))) continue;
        const id = "strata:" + c.model_name; if (visti.has(id)) continue; visti.add(id);
        const i = a.findIndex(x => x === "--max-context" || x === "--max-ctx");
        const bytes = [...new Set(files)].reduce((s, x) => s + fs.statSync(x).size, 0);
        out.push({ id, name: c.model_name.replace(/-/g, " ") + " (Strata)", engine: "strata", path: path.join(dir, n), sizeGB: +(bytes / 1e9).toFixed(1), arch: c.arch, ctxTrain: i >= 0 ? +a[i + 1] : undefined, vision: false });
      } catch {}
    }
  }
  return doppioni(out, quando);
}
