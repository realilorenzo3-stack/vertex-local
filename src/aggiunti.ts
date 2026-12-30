// "Aggiungi un modello": un file GGUF che l'utente ha già, usato dove si trova. Prima si controlla che si possa usare, perché altrimenti il motivo si scoprirebbe solo al caricamento, in inglese.
import fs from "node:fs";
import path from "node:path";
import { loadSettings, saveSettings } from "./config.ts";
import { tr } from "./lingua.ts";
import { ACCOMPAGNA, listModels, nomeFile, parteDi, readGguf, type Model } from "./models.ts";

// Per macOS "è" in un carattere solo o in due è lo stesso nome, e la finestra di scelta restituisce quello in due: si confronta senza differenza, e si usa il nome scritto sul disco.
const forma = (x: string) => process.platform === "linux" ? x : (process.platform === "darwin" ? x.normalize() : x).toLowerCase(), uguali = (a: string, b: string) => forma(a) === forma(b);
const suDisco = (f: string) => { if (process.platform !== "darwin") return f; try { const x = fs.readdirSync(path.dirname(f)).find(x => x.normalize() === path.basename(f).normalize()); return x ? path.join(path.dirname(f), x) : f; } catch { return f; } };
export interface Nome { da: string; a: string }
/** Il modello c'è tutto, ma una o più parti hanno il nome cambiato: per caricarlo vanno rinominate, e lo decide l'utente. */
export class DaRinominare extends Error { nomi: Nome[]; constructor(nomi: Nome[]) { super(tr`Per usare questo modello va corretto il nome di un file: ${nomi.map(x => `${path.basename(x.da)} → ${path.basename(x.a)}`).join(", ")}.`); this.nomi = nomi; } }
/** Controlla il file scelto e restituisce quello da cui si carica il modello: se è diviso in parti, la prima. avviso: si può usare, ma c'è qualcosa da sapere. nomi: parti da rinominare prima di usarlo. */
export function controlla(file: string): { file: string; parti: number; nomi: Nome[]; avviso?: string } {
  const nome = path.basename(file); if (!path.isAbsolute(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(tr`Il file non esiste: ${file}`);
  if (/\.(safetensors|bin|pt|pth)$/i.test(nome)) throw new Error(tr("Vertex legge solo i file GGUF. Un modello in questo formato va prima convertito, oppure cerca su Hugging Face la sua versione GGUF."));
  if (!/\.gguf$/i.test(nome)) throw new Error(tr("Vertex legge solo i file GGUF: questo non lo è."));
  const SOLO = tr("Questo file accompagna un modello e da solo non funziona. Scegli il file del modello: se questo sta nella stessa cartella, Vertex lo trova da solo."); if (ACCOMPAGNA.test(nome)) throw new Error(SOLO);
  const p = parteDi(nome), dir = path.dirname(file), quante = p ? +p.di : 1, giusto = (i: number) => p ? path.join(dir, `${p.base}-${String(i).padStart(5, "0")}-of-${p.di}.gguf`) : file;
  // Una parte può avere un nome cambiato: scaricando due volte lo stesso file il browser ci aggiunge " (1)". Vale quella scelta, poi quella con il nome più corto.
  const altre = p ? fs.readdirSync(dir).map(x => ({ x, q: parteDi(x) })).filter(({ q }) => q?.coda && q.di === p.di && uguali(q.base, p.base)).sort((a, b) => +(b.x === nome) - +(a.x === nome) || a.x.length - b.x.length) : [];
  const vere = Array.from({ length: quante }, (_, i) => { const g = giusto(i + 1), x = fs.existsSync(g) ? undefined : altre.find(({ q }) => q!.n === i + 1)?.x; return x ? path.join(dir, x) : g; }), parte = (i: number) => vere[i - 1];
  const mancano = vere.filter(x => !fs.existsSync(x)); if (mancano.length) { const quali = mancano.slice(0, 3).map(x => path.basename(x)).join(", "); throw new Error(mancano.length === 1 ? tr`Il modello è diviso in ${quante} file e nella cartella manca ${quali}.` : mancano.length < 4 ? tr`Il modello è diviso in ${quante} file e nella cartella mancano ${quali}.` : tr`Il modello è diviso in ${quante} file e nella cartella mancano ${quali} e altri.`); }
  let kv: Record<string, any> = {}, pesi = 0; for (let i = 1; i <= quante; i++) {
    const s = new Map<string, number>(); let k; try { k = readGguf(parte(i), s); } catch { throw new Error(tr`${path.basename(parte(i))} non è un GGUF leggibile: forse lo scaricamento non è finito, o il file è rovinato.`); } if (i === 1) kv = k; pesi += s.size;
    // Il file sa da solo che parte è: il nome da solo può ingannare.
    const di = Number(k["split.count"]) || 0; if (di > 1 && !p) throw new Error(tr`Questo file è la parte ${Number(k["split.no"]) + 1} di un modello diviso in ${di}, ma il suo nome è stato cambiato. Deve finire con ${`-${String(Number(k["split.no"]) + 1).padStart(5, "0")}-of-${String(di).padStart(5, "0")}.gguf`}, e per il resto essere uguale a quello delle altre parti.`);
    if (di > 1 && (di !== quante || Number(k["split.no"]) !== i - 1)) throw new Error(tr`${path.basename(parte(i))} non è la parte ${i} di ${quante}: i nomi dei file sono stati scambiati.`);
    // L'ultimo peso comincia oltre la fine del file: manca un pezzo.
    if ([...s.values()].some(x => x <= 0)) throw new Error(tr`${path.basename(parte(i))} è incompleto: lo scaricamento non è finito.`);
  }
  const arch = String(kv["general.architecture"] || ""), tipo = String(kv["general.type"] || "model");
  if (arch === "clip" || arch === "dflash" || tipo === "mmproj") throw new Error(SOLO);
  if (tipo === "adapter") throw new Error(tr("Questo è un LoRA, cioè una modifica da applicare a un altro modello: Vertex non li usa. Serve il modello con la modifica già dentro."));
  if (!arch || !pesi || tipo !== "model") throw new Error(tr("In questo file non c'è un modello: contiene solo dati di servizio."));
  if (Number(kv[arch + ".pooling_type"]) > 0 || /bert|^t5encoder$|whisper|tokenizer/i.test(arch)) throw new Error(tr("Questo modello serve per cercare o classificare testi, non per conversare."));
  return { file: giusto(1), parti: quante, nomi: vere.flatMap((da, i) => da === giusto(i + 1) ? [] : [{ da, a: giusto(i + 1) }]), avviso: kv["tokenizer.chat_template"] ? undefined : tr("Nel file non c'è il formato delle conversazioni: è forse un modello di base, che continua i testi invece di rispondere.") };
}
export interface Aggiunta { model: Model; gia: boolean; parti: number; avviso?: string }
/** Aggiunge all'elenco i modelli scelti, senza copiarli. Insieme al modello si possono scegliere tutte le sue parti e i file che lo accompagnano: resta un modello solo. gia: c'era.
 *  rinomina: l'utente ha detto sì a correggere i nomi delle parti. */
export function aggiungiTutti(scelti: string[], rinomina = false): Aggiunta[] {
  scelti = scelti.map(suDisco);
  const qui = (file: string) => listModels().find(m => m.engine === "llama" && uguali(m.path, file)), veri = scelti.filter(x => !ACCOMPAGNA.test(path.basename(x)));
  // Scelto da solo un file che un modello dell'elenco usa già (di solito quello per le immagini): non è un errore, è già al suo posto.
  if (!veri.length && scelti.length) { const m = listModels().find(m => scelti.some(x => uguali(m.mmproj || "", x) || uguali(m.bozza || "", x))); if (m) return [{ model: m, gia: true, parti: +(parteDi(path.basename(m.path))?.di || 1) }]; }
  const l = new Map<string, ReturnType<typeof controlla>>(); for (const x of veri.length ? veri : scelti.slice(0, 1)) { const c = controlla(x); l.set(forma(c.file), c); }
  const nomi = [...l.values()].flatMap(x => x.nomi); if (nomi.length) {
    if (!rinomina) throw new DaRinominare(nomi);
    for (const { da, a } of nomi) try { fs.renameSync(da, a); } catch { throw new Error(tr`Non riesco a rinominare ${path.basename(da)}: forse un altro programma lo sta usando. Chiudilo e riprova.`); }
  }
  // Con il nome cambiato la prima parte passava per un modello intero, che poi non partiva (0.8.3): la voce vecchia si toglie.
  const vecchi = (x: { path: string }) => nomi.some(n => uguali(n.da, x.path)); if (loadSettings().modelFiles.some(vecchi)) saveSettings({ modelFiles: loadSettings().modelFiles.filter(x => !vecchi(x)) });
  return [...l.values()].map(({ file, parti, avviso, nomi }) => {
    const c = qui(file); if (c) return { model: c, gia: true, parti };
    const prima = loadSettings().modelFiles, senza = prima.filter(x => !uguali(x.path, file)); saveSettings({ modelFiles: [...senza, { path: file, da: Date.now() }] }); const model = qui(file);
    // Stessa cartella e stesso peso di uno che c'è già: è una copia, e l'elenco la mostra una volta sola.
    if (!model) { saveSettings({ modelFiles: prima }); throw new Error(tr("È una copia di un modello che è già nell'elenco.")); }
    if (nomi.some(n => nomeFile(n.da) === loadSettings().model)) saveSettings({ model: model.id }); return { model, gia: false, parti, avviso };
  });
}
export const aggiungi = (scelto: string, rinomina = false): Aggiunta => aggiungiTutti([scelto], rinomina)[0];
/** Toglie dall'elenco, non dal disco. */
export function togli(file: string): boolean { const l = loadSettings().modelFiles, r = l.filter(x => !uguali(x.path, file)); if (r.length === l.length) return false; saveSettings({ modelFiles: r }); return true; }
