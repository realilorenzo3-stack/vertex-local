// Quali modelli proporre su questo computer, e che cosa aspettarsi da quelli che ci sono già.
import os from "node:os";
import { sistema } from "./sistema/index.ts";
import { dopo, tr } from "./lingua.ts";
import { kvMB, weigh, type Model, type Weights } from "./models.ts";

/** GB di memoria comune a processore e scheda. Infinity dove la scheda ha la sua: lì i modelli sono scelti per 8 GB di VRAM e 16 di RAM. */
export const MEMORIA = sistema.unificata ? Math.round(os.totalmem() / 2 ** 30) : Infinity;
/** gb: quanto aggiunge al download, dove non è già contato in quello del modello. */
export interface Bozza { repo: string; file: string; rev?: string; gb?: number }
/** bozza: il modello piccolo che propone le parole a uno denso, da un altro repository. grande: gira solo con il motore di Vertex per Windows; sui Mac compare solo se è in GRANDI, dove si dice di nuovo se è "lento".
 *  lento: va bene per qualche domanda, non per lavorarci. misure: token/s in scrittura misurati con quei GB di VRAM; mac: con quei GB di memoria su un Mac. pesi: voce di pesi.json, se non è l'id. */
export interface Suggested { id: string; name: string; repo: string; files: string[]; gb: number; note: string; bozza?: Bozza; grande?: true; lento?: true; misure?: Misure; mac?: Misure; pesi?: string; /** La versione del repository che abbiamo provato: gli autori a volte sostituiscono i file, e con quelli nuovi memoria e velocità cambiano. */ rev?: string }
type Misure = [gb: number, valori: string, solo?: "bozze"][]; // bozze: velocità misurata con le bozze, che su un Mac prima di M3 non si usano
/** Pochi modelli, tutti provati su 8 GB di VRAM e 16 GB di RAM. Qwen4 e Inkling anche su un Mac da 8 GB. L'ordine è quello in cui si consigliano. */
export const CATALOG: Suggested[] = [
  { id: "qwen4", name: "Qwen4 35B A3B", repo: "unsloth/Qwen4-35B-A3B-GGUF", files: ["UD-IQ2_XXS/Qwen4-35B-A3B-UD-IQ2_XXS-00001-of-00002.gguf", "UD-IQ2_XXS/Qwen4-35B-A3B-UD-IQ2_XXS-00002-of-00002.gguf", "mmproj-F16.gguf"], rev: "3260a77d6f04ad2a5b227b1915b6a1d148140fad", gb: 24.3, note: dopo("Il più capace per codice, strumenti e testi lunghi. Vede le immagini"), misure: [[8, "71-78"], [6, "60-62"]], mac: [[16, "44-69", "bozze"], [8, "11-15"]] },
  { id: "inkling", name: "Inkling 2 Mini", repo: "unsloth/Inkling-2-Mini-GGUF", files: ["Inkling-2-Mini-UD-Q2_K_XL.gguf", "mmproj-F16.gguf"], rev: "8078d149286eec7193795413b9e0643da6d11fa1", gb: 9.8, note: dopo("Occupa poco disco. Vede le immagini"), misure: [[8, "61-68"], [6, "51-53"]], mac: [[16, "34-53", "bozze"], [8, "6-7"]] },
  { id: "gemma26", name: "Gemma 4 26B A4B", repo: "unsloth/gemma-4-26B-A4B-it-qat-GGUF", files: ["gemma-4-26B-A4B-it-qat-UD-Q4_K_XL.gguf", "mmproj-BF16.gguf"], rev: "7b92b5b28818151e8669af2e45e88d6086f490dd", gb: 15.4, grande: true, note: dopo("Ottimo in italiano. Vede le immagini"), misure: [[8, "50-54"], [6, "25-30"]], mac: [[16, "21-22"]] },
  { id: "bonsai", name: "Ternary Bonsai 2.5 27B", repo: "prism-ml/Ternary-Bonsai-2.5-27B-GGUF", files: ["Ternary-Bonsai-2.5-27B-PTQ1_0-mtp.gguf", "Ternary-Bonsai-2.5-27B-mmproj-Q8_0.gguf"], rev: "28a7093cc25bc151cc2b284c5570f12ce343fdcf", gb: 6.9, grande: true, note: dopo("Qwen3.8 27B compresso a tre valori: forte in codice e problemi, meno preciso in italiano"), misure: [[8, "65-110"]] },
  { id: "gemma", name: "Gemma 4 12B", repo: "lmstudio-community/gemma-4-12B-it-QAT-GGUF", files: ["gemma-4-12B-it-QAT-Q4_0.gguf", "mmproj-gemma-4-12B-it-QAT-BF16.gguf"], rev: "aaec3dd9d1012557147a627142759994d1fd8d37", gb: 7.2, note: dopo("Il più rapido ad avviarsi, vede le immagini"), misure: [[8, "16-18"]], mac: [[16, "22-53", "bozze"]] },
  // Più grandi di VRAM e RAM insieme: solo con il motore di Vertex. Il disco lavora a ogni parola, quindi le velocità dipendono dall'SSD.
  { id: "nemotron", name: "Nemotron 3.5 Bolt 74B", repo: "nvidia/NVIDIA-Nemotron-3.5-Bolt-74B-A9B-24GB-GGUF", files: ["NVIDIA-Nemotron-3.5-Bolt-74B-A9B-24GB.gguf"], rev: "e0fecb69cb3e5e4c5e8a056fa2aec98c78e91246", gb: 22, grande: true, lento: true, note: dopo("Grande e affidabile, anche in italiano e con gli strumenti"), misure: [[8, "12-16"]] },
  { id: "flash", name: "Qwen3.8 Flash-Next", repo: "unsloth/Qwen3.8-Flash-Next-GGUF", files: [1, 2, 3].map(i => `UD-IQ2_XS/Qwen3.8-Flash-Next-UD-IQ2_XS-0000${i}-of-00003.gguf`), rev: "f5d175de2cf7f720d45d6064019a81fcf056e986", gb: 75.8, grande: true, lento: true, note: dopo("Enorme. Per domande difficili, non per lavorare tutto il giorno"), misure: [[8, "4-7"]] },
  { id: "llama70", name: "Llama 3.3 70B", repo: "bartowski/Llama-3.3-70B-Instruct-GGUF", files: ["Llama-3.3-70B-Instruct-IQ2_XXS.gguf"], bozza: { repo: "bartowski/Llama-3.2-1B-Instruct-GGUF", file: "Llama-3.2-1B-Instruct-Q4_K_M.gguf", rev: "067b946cf014b7c697f3654f621d577a3e3afd1c" }, rev: "b6c5c9f176f3279204034e1d16d393105e95cb88", gb: 19.9, grande: true, lento: true, note: dopo("Per qualche domanda, non per lavorare sui file"), misure: [[8, "2-8"]] },
  { id: "ripple", name: "Ripple 65B Preview", repo: "AtomicChat/Ripple-65B-Preview-GGUF", files: ["Ripple-65B-Preview-AD-IQ2_XXS.gguf"], bozza: { repo: "Beinsezii/Ripple-65B-Preview-DFlash2-GGUF", file: "Ripple-65B-Preview-DFlash2-Q4_0.gguf", rev: "de43be00d552bbb603955c37fe6d378f2c59abe9" }, rev: "df550a7178a87bbfb6ee2bdbd37603c553d536ee", gb: 22.3, grande: true, lento: true, note: dopo("In italiano scende sotto le 2 parole al secondo"), misure: [[8, "2-8"]] },
];
const parti = (n: string, k: number) => Array.from({ length: k }, (_, i) => `${n}-${String(i + 1).padStart(5, "0")}-of-${String(k).padStart(5, "0")}.gguf`);
/** Per i Mac, dove conviene: i modelli piccoli che propongono le parole a quelli a esperti (vedi A_PARTE in piano.ts). Q4_0 per Gemma: propone bene come Q8_0, e occupa la metà. */
const GEMMA = (b: string, rev: string): Bozza => ({ repo: `unsloth/gemma-4-${b}-it-qat-GGUF`, file: `MTP/mtp-gemma-4-${b}-it-Q4_0.gguf`, rev, gb: .25 }), GEMMA26 = GEMMA("26B-A4B", "7b92b5b28818151e8669af2e45e88d6086f490dd");
/** Per i Mac. Gemma 4 26B: con 8 GB una versione più leggera, da 16 la stessa di Windows. Con più memoria: gli stessi modelli meno compressi, e un fratello maggiore di Qwen4 con la stessa struttura. `da`: i GB da cui stanno tutti in memoria,
 *  secondo la stima del motore (prove/piani.mjs nel laboratorio, tabella in motore/macos/LEGGIMI.md). `fino`: i GB oltre i quali non serve. Chi viene dopo vince. Senza `mac` la pagina dice che è calcolato e non provato. */
const GRANDI: (Partial<Suggested> & { id: string; da: number; fino?: number })[] = [
  // Provata su un M2 da 8 GB: 10,9 token/s, 3 lavori sui file su 3. Senza la parte per le immagini, che con 8 GB di solito non ci sta.
  { id: "gemma26", da: 8, fino: 15, repo: "unsloth/gemma-4-26B-A4B-it-GGUF", files: ["gemma-4-26B-A4B-it-UD-IQ2_M.gguf"], rev: "c099eb48e663fd284577b04978a94ffccb261841", gb: 10, pesi: "gemma26/IQ2_M", note: dopo("Occupa meno della metà di Qwen4 sul disco. Solo testo"), mac: [[8, "10-11"]] },
  // Con 16 GB il 53% degli esperti sta in memoria, da 24 GB tutti. La versione leggera ci sta intera già con 16: nelle nostre 108 domande ne sbaglia 5 invece di 4.
  { id: "gemma26", da: 16, bozza: GEMMA26 },
  { id: "gemma26-leggero", da: 16, fino: 23, name: dopo("Gemma 4 26B A4B leggero"), repo: "unsloth/gemma-4-26B-A4B-it-GGUF", files: ["gemma-4-26B-A4B-it-UD-Q2_K_XL.gguf", "mmproj-BF16.gguf"], rev: "c099eb48e663fd284577b04978a94ffccb261841", gb: 11.7, bozza: GEMMA26, pesi: "gemma26/Q2_K_XL", note: dopo("Lo stesso modello più compresso: sta tutto in memoria e scrive al doppio della velocità. Vede le immagini"), mac: [[16, "41-55", "bozze"]] },
  { id: "gemma", da: 16, bozza: GEMMA("12B", "980b060c40a8539ac159e0501a3e0f66a6365af3") },
  { id: "inkling", da: 16, bozza: { repo: "maternion/Inkling-2-Mini-DFlash2-GGUF", file: "Inkling-2-Mini-DFlash2-Draft-Q8_0.gguf", rev: "376876d5c1a89df5d7987fa0c2bcbf125e920f3d", gb: .54 } },
  { id: "inkling", da: 32, files: ["Inkling-2-Mini-UD-Q4_K_XL.gguf", "mmproj-F16.gguf"], gb: 18.3, pesi: "inkling/Q4_K_XL", note: dopo("Versione meno compressa, più precisa. Vede le immagini") },
  // I pesi a tre valori su Mac li calcola solo il motore 7. Scrive a 17-18 token/s ma legge a 54: un documento da 5.000 token sono un minuto e mezzo.
  { id: "bonsai", da: 16, lento: true, mac: [[16, "17-19", "bozze"]] },
  { id: "nemotron", da: 32 },
  { id: "qwen4", da: 48, files: [...parti("UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL", 2), "mmproj-F16.gguf"], gb: 37.1, pesi: "qwen4/Q4_K_XL", note: dopo("Il più capace per codice, strumenti e testi lunghi, in versione meno compressa. Vede le immagini") },
  { id: "flash", da: 64, files: [...parti("UD-IQ2_XS/Qwen3.8-Flash-Next-UD-IQ2_XS", 3), "mmproj-F16.gguf"], gb: 76.7, note: dopo("177 miliardi di parametri, fatto come Qwen4. Vede le immagini") },
  { id: "flash", da: 128, files: [...parti("UD-Q4_K_XL/Qwen3.8-Flash-Next-UD-Q4_K_XL", 4), "mmproj-F16.gguf"], gb: 112.2, pesi: "flash/Q4_K_XL" },
];
/** Sui Mac Gemma 4 26B viene prima di Inkling: con 8 GB è più veloce (10-11 token/s contro 6-7) e pesa uguale sul disco. */
const posto = (id: string, mac: boolean) => mac && id === "gemma26-leggero" ? .4 : mac && id === "gemma26" ? .5 : CATALOG.findIndex(x => x.id === id);
/** I modelli da mostrare con questa memoria, nell'ordine in cui si consigliano. nostro: c'è il motore di Vertex. Con quello ufficiale i modelli "grande"
 *  impiegherebbero decine di secondi per parola, e lo stesso vale per i Mac dove non stanno tutti in memoria. Se poi girano davvero lo dice computer.ts. bozze: su questo Mac convengono, quindi si scarica anche il modello che le propone. */
export function catalogo(gb = MEMORIA, nostro = true, bozze = sistema.bozze): Suggested[] {
  const mac = gb !== Infinity, l: Suggested[] = CATALOG.filter(x => !x.grande || (nostro && !mac)).map(x => ({ ...x })); if (!mac) return l;
  for (const { da, fino = Infinity, ...g } of GRANDI) if (gb >= da && gb <= fino) {
    const i = l.findIndex(x => x.id === g.id), base = i < 0 ? CATALOG.find(x => x.id === g.id) || g as Suggested : l[i], x: Suggested = { ...base, ...g, ...(g.files ? { mac: g.mac } : {}), rev: g.repo && g.repo !== base.repo ? g.rev : base.rev, grande: undefined, lento: g.lento }; if (i < 0) l.push(x); else l[i] = x;
  }
  for (const x of l) x.name = tr(x.name); // "leggero" va detto nella lingua di chi legge, gli altri nomi restano com'è scritto
  for (const x of l) if (x.bozza && bozze && nostro) x.gb = +(x.gb + (x.bozza.gb || 0)).toFixed(1); else delete x.bozza;
  return l.sort((a, b) => posto(a.id, mac) - posto(b.id, mac));
}
/** Chi non ha mai scelto un modello parte dal più adatto fra quelli che ha, non dal primo in ordine alfabetico. In fondo quelli troppo grandi. */
export const perPrimo = (l: Model[], adatto = (m: Model) => giudizioDi(m)?.si !== false): Model[] => { const dove = (m: Model) => { const i = CATALOG.findIndex(c => m.name.toLowerCase().startsWith(c.name.toLowerCase())); return (i < 0 ? CATALOG.length : i) + (adatto(m) ? 0 : 100); }; return l.map((m, i) => ({ m, i })).sort((a, b) => dove(a.m) - dove(b.m) || a.i - b.i).map(x => x.m); };

/** Che cosa aspettarsi da un modello su un Mac, prima di caricarlo. Conto veloce sui pesi: il piano vero lo fa piano.ts al momento di caricarlo. */
export function giudizio(m: Pick<Model, "moe">, w: Weights, mem: number, intera = 0): { si: boolean; testo: string } {
  // intera: dai 16 GB in su un modello che ci sta tutto può occupare di più. Il conto è quello di piano.ts, con la finestra da 32768 e il contesto a 8 bit.
  const base = w.rest + kvMB(w, 8192, 1024) + 400, tutto = base + w.experts; if (tutto <= mem || m.moe && w.rest + w.experts - (w.mtp || 0) - (w.emb || 0) + kvMB(w, 32768, 512, true) + 340 <= intera) return { si: true, testo: tr("sta tutto in memoria") };
  if (m.moe && mem - base >= Math.max(500, w.experts * .06)) return { si: true, testo: tr`${Math.round((mem - base) / w.experts * 100)}% degli esperti in memoria, gli altri letti dal disco` };
  return { si: false, testo: tr("troppo grande per questo computer") };
}
export function giudizioDi(m: Model, intera = 0): { si: boolean; testo: string } | undefined { if (!sistema.capienza || m.engine !== "llama") return undefined; try { return giudizio(m, weigh(m), sistema.capienza, intera); } catch { return undefined; } }
