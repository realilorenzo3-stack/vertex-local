// "Aggiungi un modello": un file GGUF che l'utente ha già, usato dove si trova. Prima si controlla che si possa usare, perché altrimenti il motivo si scoprirebbe solo al caricamento, in inglese.
import fs from "node:fs";
import path from "node:path";
import { loadSettings, saveSettings } from "./config.ts";
import { ACCOMPAGNA, listModels, readGguf, type Model } from "./models.ts";

const uguali = (a: string, b: string) => process.platform === "linux" ? a === b : a.toLowerCase() === b.toLowerCase();
/** Controlla il file scelto e restituisce quello da cui si carica il modello: se è diviso in parti, la prima. avviso: si può usare, ma c'è qualcosa da sapere. */
export function controlla(file: string): { file: string; avviso?: string } {
  const nome = path.basename(file); if (!path.isAbsolute(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error("Il file non esiste: " + file);
  if (/\.(safetensors|bin|pt|pth)$/i.test(nome)) throw new Error("Vertex legge solo i file GGUF. Un modello in questo formato va prima convertito, oppure cerca su Hugging Face la sua versione GGUF.");
  if (!/\.gguf$/i.test(nome)) throw new Error("Vertex legge solo i file GGUF: questo non lo è.");
  const ACCANTO = "Scegli il file del modello: se questo sta nella stessa cartella, Vertex lo trova da solo."; if (ACCOMPAGNA.test(nome)) throw new Error("Questo file accompagna un modello e da solo non funziona. " + ACCANTO);
  const p = /-(\d{5})-of-(\d{5})\.gguf$/i.exec(nome), quante = p ? +p[2] : 1, parte = (i: number) => p ? path.join(path.dirname(file), nome.slice(0, p.index) + `-${String(i).padStart(5, "0")}-of-${p[2]}.gguf`) : file;
  const mancano = Array.from({ length: quante }, (_, i) => parte(i + 1)).filter(x => !fs.existsSync(x)); if (mancano.length) throw new Error(`Il modello è diviso in ${quante} file e nella cartella ${mancano.length === 1 ? "manca" : "mancano"} ${mancano.slice(0, 3).map(x => path.basename(x)).join(", ")}${mancano.length > 3 ? " e altri" : ""}.`);
  let kv: Record<string, any> = {}, pesi = 0; for (let i = 1; i <= quante; i++) {
    const s = new Map<string, number>(); let k; try { k = readGguf(parte(i), s); } catch { throw new Error(`${path.basename(parte(i))} non è un GGUF leggibile: forse lo scaricamento non è finito, o il file è rovinato.`); } if (i === 1) kv = k; pesi += s.size;
    // L'ultimo peso comincia oltre la fine del file: manca un pezzo.
    if ([...s.values()].some(x => x <= 0)) throw new Error(`${path.basename(parte(i))} è incompleto: lo scaricamento non è finito.`);
  }
  const arch = String(kv["general.architecture"] || ""), tipo = String(kv["general.type"] || "model");
  if (arch === "clip" || arch === "dflash" || tipo === "mmproj") throw new Error("Questo file accompagna un modello e da solo non funziona. " + ACCANTO);
  if (tipo === "adapter") throw new Error("Questo è un LoRA, cioè una modifica da applicare a un altro modello: Vertex non li usa. Serve il modello con la modifica già dentro.");
  if (!arch || !pesi || tipo !== "model") throw new Error("In questo file non c'è un modello: contiene solo dati di servizio.");
  if (Number(kv[arch + ".pooling_type"]) > 0 || /bert|^t5encoder$|whisper|tokenizer/i.test(arch)) throw new Error("Questo modello serve per cercare o classificare testi, non per conversare.");
  return { file: parte(1), avviso: kv["tokenizer.chat_template"] ? undefined : "Nel file non c'è il formato delle conversazioni: è forse un modello di base, che continua i testi invece di rispondere." };
}
/** Aggiunge un modello all'elenco senza copiarlo. gia: c'era. */
export function aggiungi(scelto: string): { model: Model; gia: boolean; avviso?: string } {
  const { file, avviso } = controlla(scelto), qui = (l: Model[]) => l.find(m => m.engine === "llama" && uguali(m.path, file)), c = qui(listModels()); if (c) return { model: c, gia: true };
  const prima = loadSettings().modelFiles, senza = prima.filter(x => !uguali(x.path, file)); saveSettings({ modelFiles: [...senza, { path: file, da: Date.now() }] }); const model = qui(listModels());
  // Stessa cartella e stesso peso di uno che c'è già: è una copia, e l'elenco la mostra una volta sola.
  if (!model) { saveSettings({ modelFiles: prima }); throw new Error("È una copia di un modello che è già nell'elenco."); } return { model, gia: false, avviso };
}
/** Toglie dall'elenco, non dal disco. */
export function togli(file: string): boolean { const l = loadSettings().modelFiles, r = l.filter(x => !uguali(x.path, file)); if (r.length === l.length) return false; saveSettings({ modelFiles: r }); return true; }
