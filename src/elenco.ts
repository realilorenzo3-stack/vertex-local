// L'elenco dei modelli scaricati da Hugging Face, in un file JSON: si porta su un altro computer, e di là si riscaricano. I modelli non sono nel file: pesano decine di GB.
import fs from "node:fs";
import path from "node:path";
import { HOME } from "./config.ts";
import { catalogo } from "./consigli.ts";
import { cartellaDi, origine, repoFiles, senzaNome } from "./downloads.ts";
import { tr } from "./lingua.ts";
import { listModels, nomeFile, type Model } from "./models.ts";

/** repo: autore/nome su Hugging Face. file: solo i nomi, perché la cartella dentro il repository si ritrova da sola. */
export interface Voce { nome: string; repo: string; file: string[]; gb: number }
export interface Elenco { tipo: "vertex-modelli"; versione: 1; creato: string; modelli: Voce[] }
/** Che cosa si può fare di una voce su questo computer. files: i percorsi veri nel repository, da dare al download. id: se è un modello del catalogo, così arrivano la versione provata e le sue bozze. */
export interface Trovato { nome: string; repo: string; gb: number; stato: "presente" | "scaricabile" | "assente"; perche?: string; files?: string[]; id?: string }

/** Solo i modelli scaricati da Vertex: degli altri non si sa da dove vengono. fuori: quanti restano esclusi. */
export function esporta(l: Model[] = listModels()): { elenco: Elenco; fuori: number } {
  const modelli: Voce[] = []; let fuori = 0;
  for (const m of l.filter(m => m.engine === "llama")) {
    const dir = path.dirname(m.path), repo = m.own && (origine(dir) ?? senzaNome(dir)); if (!repo || !repo.includes("/")) { fuori++; continue; }
    const base = nomeFile(m.path), parti = fs.readdirSync(dir).filter(f => /\.gguf$/i.test(f) && nomeFile(f.replace(/-\d{5}(-of-\d{5}\.gguf)$/i, "-00001$1")) === base).sort(), file = [...parti, ...(m.mmproj ? [path.basename(m.mmproj)] : [])];
    modelli.push({ nome: m.name, repo, file, gb: +(file.reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0) / 1e9).toFixed(1) });
  }
  return { elenco: { tipo: "vertex-modelli", versione: 1, creato: new Date().toISOString().slice(0, 10), modelli }, fuori };
}
/** Legge un elenco e guarda su Hugging Face che cosa c'è ancora. Il file può averlo scritto chiunque: si accettano solo nomi di repository e di file GGUF, senza percorsi. */
export async function controlla(x: unknown, cerca = repoFiles): Promise<Trovato[]> {
  const voci = (x as Elenco)?.tipo === "vertex-modelli" && Array.isArray((x as Elenco).modelli) ? (x as Elenco).modelli.slice(0, 200) : undefined; if (!voci) throw new Error(tr("Questo file non è un elenco di modelli di Vertex."));
  const buone = voci.filter(v => v && typeof v.repo === "string" && /^[\w.-]+\/[\w.-]+$/.test(v.repo) && Array.isArray(v.file) && v.file.length > 0 && v.file.length < 200 && v.file.every(f => typeof f === "string" && /^[^\\/]+\.gguf$/i.test(f))); if (!buone.length) throw new Error(tr("In questo elenco non c'è nessun modello."));
  const visti = new Map<string, ReturnType<typeof repoFiles>>(), dentro = (repo: string) => { let p = visti.get(repo); if (!p) { visti.set(repo, p = cerca(repo)); p.catch(() => {}); } return p; };
  return Promise.all(buone.map(async v => {
    const nome = String(v.nome || nomeFile(v.file[0])).slice(0, 120), base = { nome, repo: v.repo, gb: Number(v.gb) || 0 }, dir = cartellaDi(v.repo);
    if (v.file.every(f => fs.existsSync(path.join(dir, f)))) return { ...base, stato: "presente" as const };
    const noto = catalogo().find(c => c.repo === v.repo && path.basename(c.files[0]) === v.file[0]); if (noto) return { ...base, nome: noto.name, gb: noto.gb, stato: "scaricabile" as const, id: noto.id, files: noto.files };
    let tutti: Awaited<ReturnType<typeof repoFiles>>; try { tutti = await dentro(v.repo); } catch (e) { return { ...base, stato: "assente" as const, perche: (e as Error).message }; }
    // Lo stesso nome può esserci in due cartelle (di solito mmproj): vale quello accanto al modello, poi quello più in alto.
    const casa = path.posix.dirname(tutti.find(t => path.posix.basename(t.path) === v.file[0])?.path || ""), files = v.file.map(f => { const l = tutti.filter(t => path.posix.basename(t.path) === f); return l.find(t => path.posix.dirname(t.path) === casa) || l.sort((a, b) => a.path.length - b.path.length)[0]; });
    if (files.some(f => !f)) return { ...base, stato: "assente" as const, perche: tr("l'autore ha tolto o rinominato il file") };
    return { ...base, gb: +(files.reduce((s, f) => s + f.size, 0) / 1e9).toFixed(1), stato: "scaricabile" as const, files: files.map(f => f.path) };
  }));
}
/** Dove salvare un file quando la finestra non sa scaricarlo da sola: la cartella Download, senza sovrascrivere niente. */
export function salva(nome: string, testo: string, dir = path.join(HOME, "Downloads")): string {
  const { name, ext } = path.parse(nome); for (let i = 1; ; i++) { const f = path.join(dir, i < 2 ? nome : `${name} (${i})${ext}`); try { fs.writeFileSync(f, testo, { flag: "wx" }); return f; } catch (e: any) { if (e.code !== "EEXIST" || i > 99) throw e; } }
}
