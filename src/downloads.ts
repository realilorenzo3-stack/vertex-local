// Modelli e motore: tutto ciò che serve per partire, senza altri programmi.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { motivo } from "./testo.ts";
import { DIRS } from "./config.ts";
import { tr } from "./lingua.ts";
import { sistema } from "./sistema/index.ts";
import { catalogo, MEMORIA, type Bozza } from "./consigli.ts";

// Versione provata di llama.cpp, con le impronte dei file ufficiali.
export const BUILD = { v: "b13718", files: sistema.motore.files };

// Due autori possono pubblicare un repository con lo stesso nome: il primo che si scarica prende la cartella, l'altro una con il proprio nome accanto. Altrimenti i file dell'uno passerebbero per quelli dell'altro.
export const ORIGINE = "origine.txt";
export const origine = (d: string) => { try { return fs.readFileSync(path.join(d, ORIGINE), "utf8").trim() || undefined; } catch { return undefined; } };
/** Fino alla 0.8.2 le cartelle non dicevano di chi erano. Se ci sono già dei modelli, sono del catalogo o di qualcuno che non si sa: chi arriva adesso non ci mette i suoi. */
export const senzaNome = (d: string) => { try { if (!fs.readdirSync(d).some(x => /\.gguf$/i.test(x))) return undefined; } catch { return undefined; } return catalogo().find(c => c.repo.split("/")[1].replace(/-GGUF$/i, "") === path.basename(d))?.repo || "?"; };
export const cartellaDi = (repo: string) => { const [autore, nome] = repo.split("/"), d = path.join(DIRS.models, nome.replace(/-GGUF$/i, "")), di = origine(d) ?? senzaNome(d); return di && di !== repo ? `${d} (${autore})` : d; };
/** I DFlash si riconoscono dal nome; gli altri sono modelli normali, e senza una cartella a parte finirebbero nell'elenco. */
const bozzaAt = (repo: string, b: Bozza) => path.join(cartellaDi(repo), /dflash/i.test(b.file) ? "" : "bozze", path.basename(b.file));
/** Stato dei modelli da mostrare: pronti (anche se li ha scaricati un altro programma, ma non se è il file omonimo di un altro autore), incompleti o da scaricare. "manca": c'è tutto tranne il modello piccolo che propone le parole, quindi funziona ma va più piano. "presi": GB già sul disco di un download a metà. */
export function catalogState(have: { path: string }[], nostro = true, gb = MEMORIA) {
  return catalogo(gb, nostro).map(c => { const f = path.basename(c.files[0]), uguali = have.filter(m => path.basename(m.path) === f && [undefined, c.repo].includes(origine(path.dirname(m.path)))), at = uguali.find(m => path.dirname(m.path) === cartellaDi(c.repo)) || uguali[0], miss = at && path.dirname(at.path) === cartellaDi(c.repo) ? [...c.files.map(x => path.join(cartellaDi(c.repo), path.basename(x))), ...(c.bozza ? [bozzaAt(c.repo, c.bozza)] : [])].filter(x => !fs.existsSync(x)) : []; const peso = (f: string) => { for (const p of [f, f + ".part"]) try { return fs.statSync(p).size; } catch {} return 0; };
    const nostri = [...c.files.map(x => path.join(cartellaDi(c.repo), path.basename(x))), ...(c.bozza ? [bozzaAt(c.repo, c.bozza)] : [])];
    return { ...c, state: !at ? "assente" : miss.length ? "incompleto" : "pronto", ...(c.bozza && miss.length === 1 && miss[0] === nostri.at(-1) ? { manca: "bozze" as const } : {}), presi: at && !miss.length ? c.gb : nostri.reduce((s, x) => s + peso(x), 0) / 1e9 }; });
}
/** repo e files: per riprendere un download fermo che non è nel catalogo. */
export interface Job { id: string; name: string; done: number; total: number; state: "scarico" | "verifico" | "fatto" | "errore" | "fermo"; error?: string; repo?: string; files?: string[] }
export const jobs = new Map<string, Job & { ac: AbortController }>();
export const jobList = (): Job[] => [...jobs.values()].map(({ ac: _a, ...j }) => j);

/** Una richiesta che segue i rinvii. Non si usa fetch: con i file grandi si ferma a 3-5 MB/s dove questa, e curl, arrivano a 100 (misurato con Node 26 e Hugging Face). */
const richiesta = (url: string, headers: Record<string, string>, signal: AbortSignal, giri = 5) => new Promise<http.IncomingMessage>((ok, no) => {
  const r = (url.startsWith("https:") ? https : http).get(url, { headers: { "user-agent": "vertex", ...headers }, signal }, x => {
    const via = x.headers.location; if (!via || x.statusCode! < 300 || x.statusCode! > 399) return ok(x);
    x.resume(); const poi = new URL(via, url).href; if (!giri || url.startsWith("https:") && !poi.startsWith("https:")) return no(new Error(tr("rinvio non valido"))); richiesta(poi, headers, signal, giri - 1).then(ok, no);
  }); r.on("error", no);
});
/** Scarica con ripresa: se la connessione cade o si chiude il programma, riparte da dove era. */
export async function fetchFile(url: string, dest: string, sha: string | undefined, onBytes: (n: number) => void, signal?: AbortSignal, onCheck?: () => void, muta = 60000) {
  const part = dest + ".part"; fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (fs.existsSync(dest)) { onBytes(fs.statSync(dest).size); return; }
  // Se nel frattempo l'autore ha sostituito il file, la metà già scaricata non serve più: lo si scoprirebbe solo alla fine, dopo ore.
  const segno = part + ".sha"; if (sha) { let prima = ""; try { prima = fs.readFileSync(segno, "utf8"); } catch {} if (prima && prima !== sha) fs.rmSync(part, { force: true }); fs.writeFileSync(segno, sha); }
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0; onBytes(have);
  for (let tries = 0; ; ) {
    // Una connessione che resta muta senza cadere si riapre: da sola aspetterebbe cinque minuti.
    const fermo = new AbortController(), orologio = setTimeout(() => fermo.abort(new Error(tr("la connessione è rimasta ferma"))), muta);
    try {
      const r = await richiesta(url, have ? { range: `bytes=${have}-` } : {}, signal ? AbortSignal.any([signal, fermo.signal]) : fermo.signal), stato = r.statusCode!;
      if (stato === 416) { r.destroy(); break; }
      if (stato < 200 || stato > 299) { r.destroy(); throw Object.assign(new Error(tr`download non riuscito (${stato})`), { fatal: stato < 500 && stato !== 429 }); }
      if (have && stato !== 206) { onBytes(-have); have = 0; }
      const out = fs.createWriteStream(part, { flags: have ? "a" : "w", highWaterMark: 4 << 20 }); let bad: Error | undefined; out.on("error", e => { bad = e; });
      try { for await (const c of r) { if (bad) throw bad; orologio.refresh(); have += c.length; onBytes(c.length); tries = 0; if (!out.write(c)) await new Promise<void>(k => { const via = () => { out.off("drain", via); out.off("error", via); k(); }; out.on("drain", via); out.on("error", via); }); } }
      finally { await new Promise<void>(k => out.end(() => k())); have = fs.existsSync(part) ? fs.statSync(part).size : 0; }
      break;
    } catch (e: any) { if (signal?.aborted || e.fatal || /ENOSPC/.test(e.code || "") || ++tries > 6) throw fermo.signal.aborted ? fermo.signal.reason : e; await new Promise(k => setTimeout(k, 1000 * tries)); } finally { clearTimeout(orologio); }
  }
  if (sha) {
    onCheck?.(); const h = crypto.createHash("sha256"); for await (const c of fs.createReadStream(part, { highWaterMark: 4 << 20 })) { signal?.throwIfAborted(); h.update(c); }
    if (h.digest("hex") !== sha) { fs.rmSync(part, { force: true }); fs.rmSync(segno, { force: true }); throw new Error(tr("file danneggiato: impronta non corrispondente, riprova")); }
  }
  fs.renameSync(part, dest); fs.rmSync(segno, { force: true });
}

/** Elenco dei file GGUF di un repository Hugging Face, con dimensione e impronta. */
export async function repoFiles(repo: string, rev = "main"): Promise<{ path: string; size: number; sha?: string }[]> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(tr("scrivi il repository come autore/nome"));
  const r = await fetch(`https://huggingface.co/api/models/${repo}/tree/${rev}?recursive=true`, { signal: AbortSignal.timeout(20000) }); const assente = r.status === 404 || r.status === 401; if (!r.ok) throw Object.assign(new Error(assente ? tr("repository non trovato") : tr`Hugging Face ha risposto ${r.status}`), { assente });
  return (await r.json() as any[]).filter(f => f.type === "file" && /\.gguf$/i.test(f.path)).map(f => ({ path: f.path, size: f.size, sha: f.lfs?.oid }));
}
export async function downloadModel(repo: string, files: string[], name: string, bozza?: Bozza, rev?: string): Promise<Job> {
  const id = repo + "|" + files[0], old = jobs.get(id); if (old && (old.state === "scarico" || old.state === "verifico")) return old;
  const pick = async (from: string, names: string[], to: (f: string) => string, rev = "main"): Promise<{ path: string; size: number; sha?: string; repo: string; rev: string; dest: string }[]> => {
    // Si prende la versione provata. Se l'autore l'ha tolta, quella di adesso: meglio di niente.
    let all: Awaited<ReturnType<typeof repoFiles>>; try { all = await repoFiles(from, rev); } catch (e) { if (rev === "main" || !(e as any).assente) throw e; return pick(from, names, to); }
    return names.map(f => { const x = all.find(y => y.path === f); if (!x) throw new Error(tr`file non trovato: ${f}`); return { ...x, repo: from, rev, dest: to(f) }; });
  };
  const list = [...await pick(repo, files, f => path.join(cartellaDi(repo), path.basename(f)), rev), ...(bozza ? await pick(bozza.repo, [bozza.file], () => bozzaAt(repo, bozza), bozza.rev) : [])];
  const total = list.reduce((s, f) => s + f.size, 0), free = fs.statfsSync(DIRS.data), have = list.reduce((s, f) => { for (const p of [f.dest, f.dest + ".part"]) if (fs.existsSync(p)) return s + fs.statSync(p).size; return s; }, 0);
  // Gli altri download in corso occuperanno ancora posto: senza contarli, più modelli insieme riempirebbero il disco.
  const altri = [...jobs.values()].filter(j => j.state === "scarico").reduce((s, j) => s + Math.max(0, j.total - j.done), 0);
  if (free.bavail * free.bsize < total - have + altri + 5e9) throw new Error(tr`spazio su disco insufficiente: servono ${((total - have + altri) / 1e9).toFixed(0)} GB più un margine di 5`);
  const job = { id, name, done: 0, total, state: "scarico" as Job["state"], repo, files, ac: new AbortController() } as Job & { ac: AbortController }; jobs.set(id, job);
  fs.mkdirSync(cartellaDi(repo), { recursive: true }); if (!fs.existsSync(path.join(cartellaDi(repo), ORIGINE))) fs.writeFileSync(path.join(cartellaDi(repo), ORIGINE), repo);
  const riposa = sistema.sveglio(); (async () => {
    try { for (const f of list) { job.state = "scarico"; await fetchFile(`https://huggingface.co/${f.repo}/resolve/${f.rev}/${f.path.split("/").map(encodeURIComponent).join("/")}`, f.dest, f.sha, n => { job.done += n; }, job.ac.signal, () => { job.state = "verifico"; }); } job.state = "fatto"; }
    catch (e) { job.state = job.ac.signal.aborted ? "fermo" : "errore"; job.error = job.ac.signal.aborted ? undefined : motivo(e); } finally { riposa(); }
  })(); return job;
}

/** Il pacchetto da scaricare porta con sé il motore di Vertex già compilato e le librerie di Microsoft, che su un Windows appena installato mancano.
 *  Le librerie NVIDIA (550 MB) sono le stesse del motore ufficiale: si collegano, senza occupare altro spazio. */
export const PACCHETTO = path.join(import.meta.dirname, "..", "motore", "pronto");
/** File del motore ufficiale che non ci sono più. Capita con gli antivirus: tolgono una libreria a un programma che non conoscono, e il motore non parte senza dire perché. */
export const mancanti = (engine = DIRS.engine): string[] => { const d = path.join(engine, BUILD.v); return fs.existsSync(d) ? [sistema.server, ...sistema.pezzi].filter(f => !fs.existsSync(path.join(d, f))) : []; };
export const GUASTO = (m: string[]) => { const quali = m.slice(0, 3).join(", ") + (m.length > 3 ? "…" : ""); return m.length === 1 ? tr`Al motore manca un file (${quali}), forse tolto dall'antivirus.` : tr`Al motore mancano dei file (${quali}), forse tolti dall'antivirus.`; };
export function completaMotore(da = PACCHETTO, engine = DIRS.engine): string[] {
  // Dove il motore non prende librerie da quello ufficiale (Mac) si usa da dov'è: vedi PLACES in llama.ts.
  const uff = path.join(engine, BUILD.v), fatti: string[] = []; if (da === PACCHETTO && !sistema.librerie.length) return fatti; if (!fs.existsSync(da) || !fs.existsSync(path.join(uff, sistema.server))) return fatti;
  const comuni = path.join(da, "comuni"), dll = fs.existsSync(comuni) ? fs.readdirSync(comuni) : []; for (const f of dll) if (!fs.existsSync(path.join(uff, f))) fs.copyFileSync(path.join(comuni, f), path.join(uff, f));
  for (const v of fs.readdirSync(da).filter(x => /^vertex-\d+$/.test(x))) {
    const dest = path.join(engine, v), tmp = dest + ".tmp";
    // C'è già: si rimettono solo i file spariti.
    if (fs.existsSync(path.join(dest, sistema.server))) { for (const [d, l] of [[path.join(da, v), fs.readdirSync(path.join(da, v))], [comuni, dll], [uff, sistema.librerie]] as [string, string[]][]) for (const f of l) if (!fs.existsSync(path.join(dest, f)) && fs.existsSync(path.join(d, f))) try { fs.linkSync(path.join(d, f), path.join(dest, f)); } catch { fs.cpSync(path.join(d, f), path.join(dest, f), { recursive: true }); } continue; }
    fs.rmSync(tmp, { recursive: true, force: true }); fs.cpSync(path.join(da, v), tmp, { recursive: true }); for (const f of dll) fs.copyFileSync(path.join(comuni, f), path.join(tmp, f));
    for (const f of sistema.librerie) try { fs.linkSync(path.join(uff, f), path.join(tmp, f)); } catch { fs.copyFileSync(path.join(uff, f), path.join(tmp, f)); } // il collegamento non riesce su dischi non NTFS
    fs.rmSync(dest, { recursive: true, force: true }); fs.renameSync(tmp, dest); fatti.push(v);
  }
  return fatti;
}
export async function installEngine(say: (s: string) => void = () => {}): Promise<Job> {
  const id = "motore", old = jobs.get(id), dir = path.join(DIRS.engine, BUILD.v); if (old && old.state === "scarico") return old;
  const job = { id, get name() { return tr`Motore llama.cpp ${BUILD.v}`; }, done: 0, total: sistema.motore.byte, state: "scarico" as Job["state"], ac: new AbortController() } as Job & { ac: AbortController }; jobs.set(id, job);
  if (fs.existsSync(path.join(dir, sistema.server)) && !mancanti().length) { completaMotore(); job.state = "fatto"; job.done = job.total; return job; }
  const tmp = path.join(DIRS.engine, "tmp-" + BUILD.v);
  try {
    const disco = fs.statfsSync(DIRS.data); if (disco.bavail * disco.bsize < job.total * 3 + 1e9) throw new Error(tr`spazio su disco insufficiente: per il motore servono ${Math.ceil((job.total * 3 + 1e9) / 1e9)} GB liberi`);
    await Promise.all(BUILD.files.map(([f, sha]) => { say(tr`Scarico ${f}`); return fetchFile(`https://github.com/ggml-org/llama.cpp/releases/download/${BUILD.v}/${f}`, path.join(tmp, f), sha, n => { job.done += n; }, job.ac.signal); }));
    const out = path.join(tmp, "out"); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out);
    for (const [f] of BUILD.files) if (!sistema.estrai(path.join(tmp, f), out)) throw new Error(tr`estrazione non riuscita: ${f}`);
    // Il pacchetto per Mac ha tutto dentro una cartella.
    const inside = fs.readdirSync(out), root = inside.length === 1 && !fs.existsSync(path.join(out, sistema.server)) ? path.join(out, inside[0]) : out; if (!fs.existsSync(path.join(root, sistema.server))) throw new Error(tr`nel pacchetto manca ${sistema.server}`);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { throw new Error(tr("un file del motore è in uso: libera la memoria dalle impostazioni e riprova")); } fs.renameSync(root, dir); fs.rmSync(tmp, { recursive: true, force: true }); completaMotore(); job.state = "fatto";
  } catch (e) { job.state = job.ac.signal.aborted ? "fermo" : "errore"; job.error = motivo(e); }
  return job;
}
