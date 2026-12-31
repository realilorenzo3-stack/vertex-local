// Agenti e comandi: file di testo con un'intestazione, uno per agente. Non costano nulla finché non si usano.
//  - Agente: istruzioni, più gli strumenti che può usare. Meno strumenti = meno token in ogni richiesta.
//  - Comando: un messaggio già scritto, richiamato con /nome. Il modello riceve solo il testo, quando lo si usa.
// Si leggono anche i file già scritti per Claude Code (.claude/agents, .claude/commands, .claude/skills) presenti nel progetto.
import fs from "node:fs";
import path from "node:path";
import { DIRS, type Effort } from "./config.ts";
import { pm, tr } from "./lingua.ts";
// @ts-ignore: file condiviso con il browser
import { nomeAgente } from "../ui/parole.js";
/** Come si chiama scrivendo @: il nome che si legge, senza spazi né accenti. */
export const menzione: (a: Pick<Agente, "id" | "nome" | "da">) => string = nomeAgente;

export interface Agente { id: string; nome: string; descrizione: string; strumenti?: string[]; ragionamento?: Effort; testo: string; da: "base" | "mio" | "progetto"; file?: string }
export interface Comando { id: string; descrizione: string; testo: string; da: "base" | "mio" | "progetto"; file?: string }

/** Nomi di strumenti usati da altri programmi. */
const NOTI: Record<string, string[]> = { read: ["read"], grep: ["search"], glob: ["list"], ls: ["list"], edit: ["edit"], multiedit: ["edit"], write: ["write"], bash: ["run"], websearch: ["web_search"], webfetch: ["web_read"], task: ["delegate"], agent: ["delegate"], tutti: [], nessuno: [] };

/** Intestazione fra due righe ---: solo coppie nome: valore ed elenchi semplici. */
export function intestazione(t: string): { campi: Record<string, string>; testo: string } {
  const m = /^\ufeff?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(t), campi: Record<string, string> = {}; if (!m) return { campi, testo: t.trim() };
  let ultimo = ""; for (const r of m[1].split(/\r?\n/)) {
    const v = /^\s+-\s+(.+)$/.exec(r); if (v && ultimo) { campi[ultimo] += (campi[ultimo] ? ", " : "") + v[1].trim(); continue; }
    const k = /^([\w-]+)\s*:\s*(.*)$/.exec(r); if (k) campi[ultimo = k[1].toLowerCase()] = k[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { campi, testo: m[2].trim() };
}
const elenco = (s: string) => s.replace(/^\[|\]$/g, "").split(",").map(x => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

function leggiAgente(file: string, da: Agente["da"]): Agente | undefined {
  try {
    const { campi: c, testo } = intestazione(fs.readFileSync(file, "utf8")), nome = c.nome || c.name || path.basename(file, ".md"), s = c.strumenti ?? c.tools; if (!testo && s === undefined) return undefined;
    const strumenti = s === undefined || /^(\*|tutti)$/i.test(s) ? undefined : [...new Set(elenco(s).flatMap(x => NOTI[x.toLowerCase().replace(/\(.*$/, "")] ?? [x.toLowerCase()]))];
    const r = c.ragionamento as Effort; return { id: (da === "progetto" ? "progetto:" : "") + slug(nome), nome, descrizione: (c.descrizione || c.description || "").slice(0, 300), strumenti, ragionamento: ["minimo", "normale", "alto"].includes(r) ? r : undefined, testo: testo.slice(0, 12000), da, file };
  } catch { return undefined; }
}
const LETTURA = ["list", "search", "read", "explore", "recall"];
const BASE = (): Agente[] => [
  { id: "agente", nome: pm("Agente"), descrizione: pm("Qualunque compito, con tutti gli strumenti della chat"), da: "base", testo: "" },
  { id: "revisore", nome: pm("Revisore"), descrizione: pm("Rilegge il codice e segnala i difetti, senza modificare nulla"), strumenti: [...LETTURA, "run"], da: "base",
    testo: pm("Fai la revisione del codice. Cerca difetti veri: errori, casi limite, perdite di dati, problemi di sicurezza. Per ognuno indica file:riga, che cosa succede e con quali dati, e la correzione in una frase. Metti prima i più gravi. Usa run solo per comandi che leggono, come git diff. Se non trovi nulla di serio dillo, senza riempire.") },
  { id: "collaudatore", nome: pm("Collaudatore"), descrizione: pm("Scrive i test che mancano e li esegue finché passano"), da: "base",
    testo: pm("Ti occupi dei test. Guarda prima come sono fatti quelli già presenti e segui lo stesso stile. Prova il comportamento, non i dettagli interni. Esegui i test dopo averli scritti. Se un test scopre un errore nel codice, segnalalo: non piegare il test per farlo passare.") },
  { id: "ricercatore", nome: pm("Ricercatore"), descrizione: pm("Cerca sul web, confronta le fonti e cita gli indirizzi"), strumenti: ["web_search", "web_read", "explore", "recall"], da: "base",
    testo: pm("Fai ricerche sul web. Leggi le pagine, non fermarti ai titoli dei risultati. Confronta almeno due fonti per i fatti importanti e scrivi l'indirizzo accanto a ogni fatto. Se le fonti non sono d'accordo, dillo. Separa ciò che hai trovato da ciò che deduci.") },
  { id: "redattore", nome: pm("Redattore"), descrizione: pm("Scrive e corregge testi e documenti"), da: "base",
    testo: pm("Scrivi e correggi testi. Se parlano di un progetto o di un file, leggilo prima e scrivi solo ciò che hai verificato. Frasi brevi, parole comuni, niente formule vuote. Mantieni la voce di chi scrive. Quando correggi un testo consegna la versione corretta e poi, in poche righe, le modifiche che ne cambiano il senso.") },
];
const COMANDI_BASE = (): Comando[] => [
  { id: pm("spiega"), descrizione: pm("Spiega come funziona un progetto o un file"), da: "base", testo: pm("Spiegami come funziona $ARGOMENTI. Parti da che cosa fa, poi i pezzi principali con file:riga, poi il percorso di una richiesta tipica. Se non ho indicato nulla, spiega l'intero progetto.") },
  { id: pm("revisiona"), descrizione: pm("Cerca i difetti nelle ultime modifiche o in un file"), da: "base", testo: pm("Cerca difetti veri in $ARGOMENTI (se non ho indicato nulla, nelle modifiche non ancora salvate in git: usa git diff). Per ognuno: file:riga, che cosa succede e quando, come si corregge. Prima i più gravi. Non modificare nulla.") },
  { id: "commit", descrizione: pm("Prepara il messaggio e salva le modifiche in git"), da: "base", testo: pm("Guarda le modifiche con git status e git diff, poi fai un commit con un messaggio breve che dica che cosa cambia e perché, nello stile dei commit già presenti. Non aggiungere file estranei e non fare push. $ARGOMENTI") },
];
/** Un comando di serie si trova con il nome di tutte e due le lingue, qualunque sia quella della chat. */
const ALTRA_LINGUA: Record<string, string> = { spiega: "explain", explain: "spiega", revisiona: "review", review: "revisiona" };
const md = (d: string) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(f => f.isFile() && /\.md$/i.test(f.name)).slice(0, 100).map(f => path.join(d, f.name)); } catch { return []; } };
export const CARTELLE = { agenti: path.join(DIRS.data, "agenti"), comandi: path.join(DIRS.data, "comandi") };

/** Prima i propri, che possono sostituire quelli di serie con lo stesso nome. Quelli del progetto restano riconoscibili. */
export function agenti(workspace = ""): Agente[] {
  const miei = md(CARTELLE.agenti).map(f => leggiAgente(f, "mio")), prj = workspace ? [path.join(workspace, ".vertex", "agenti"), path.join(workspace, ".claude", "agents")].flatMap(md).map(f => leggiAgente(f, "progetto")) : [];
  const out = new Map<string, Agente>(); for (const a of [...miei, ...BASE(), ...prj]) if (a?.id && !out.has(a.id)) out.set(a.id, a); return [...out.values()];
}
export const agente = (id: string, workspace = "") => id ? agenti(workspace).find(a => a.id === id) : undefined;

export function comandi(workspace = ""): Comando[] {
  const uno = (f: string, da: Comando["da"], id = slug(path.basename(f, ".md"))): Comando | undefined => { try { const { campi: c, testo } = intestazione(fs.readFileSync(f, "utf8")); return testo ? { id, descrizione: (c.descrizione || c.description || testo.split("\n")[0]).replace(/^#+\s*/, "").slice(0, 200), testo: testo.slice(0, 30000), da, file: f } : undefined; } catch { return undefined; } };
  const skill = (d: string) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(x => x.isDirectory()).slice(0, 100).map(x => uno(path.join(d, x.name, "SKILL.md"), "progetto", slug(x.name))); } catch { return []; } };
  const prj = workspace ? [...[path.join(workspace, ".vertex", "comandi"), path.join(workspace, ".claude", "commands")].flatMap(md).map(f => uno(f, "progetto")), ...skill(path.join(workspace, ".claude", "skills"))] : [];
  const out = new Map<string, Comando>(); for (const c of [...md(CARTELLE.comandi).map(f => uno(f, "mio")), ...COMANDI_BASE(), ...prj]) if (c?.id && !out.has(c.id)) out.set(c.id, c); return [...out.values()];
}
/** "/spiega src/a.ts" diventa il testo del comando. Le parole senza $ARGOMENTI vanno in fondo. */
export function espandi(text: string, workspace = ""): string | undefined {
  const m = /^\/([\w-]+)(?:\s+([\s\S]*))?$/.exec(text.trim()), c = m && comandi(workspace).find(x => x.id === m[1].toLowerCase()) || m && COMANDI_BASE().find(x => x.id === ALTRA_LINGUA[m[1].toLowerCase()]); if (!m || !c) return undefined;
  const a = (m[2] || "").trim(), re = /\$(ARGOMENTI|ARGUMENTS)\b/g; return re.test(c.testo) ? c.testo.replace(re, () => a).trim() : c.testo + (a ? "\n\n" + a : "");
}

const pulito = (s: unknown, max: number) => String(s ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, max);
export function salvaAgente(a: { id?: string; nome: string; descrizione?: string; strumenti?: string[]; ragionamento?: string; testo: string }): Agente {
  const nome = pulito(a.nome, 40), id = slug(nome); if (!id) throw new Error(tr("Scrivi un nome.")); if (!String(a.testo || "").trim()) throw new Error(tr("Scrivi le istruzioni."));
  fs.mkdirSync(CARTELLE.agenti, { recursive: true }); if (a.id && a.id !== id) eliminaAgente(a.id);
  const f = path.join(CARTELLE.agenti, id + ".md"); fs.writeFileSync(f, `---\nnome: ${nome}\ndescrizione: ${pulito(a.descrizione, 300)}\n${a.strumenti ? `strumenti: ${a.strumenti.map(x => pulito(x, 40)).join(", ") || "nessuno"}\n` : ""}${a.ragionamento ? `ragionamento: ${pulito(a.ragionamento, 10)}\n` : ""}---\n${String(a.testo).trim()}\n`); return leggiAgente(f, "mio")!;
}
export function eliminaAgente(id: string) { const f = path.join(CARTELLE.agenti, slug(id) + ".md"); fs.rmSync(f, { force: true }); }
export function salvaComando(c: { id: string; descrizione?: string; testo: string }): Comando {
  const id = slug(c.id); if (!id) throw new Error(tr("Scrivi un nome.")); if (!String(c.testo || "").trim()) throw new Error(tr("Scrivi il testo del comando.")); fs.mkdirSync(CARTELLE.comandi, { recursive: true });
  fs.writeFileSync(path.join(CARTELLE.comandi, id + ".md"), `---\ndescrizione: ${pulito(c.descrizione, 200)}\n---\n${String(c.testo).trim()}\n`); return comandi().find(x => x.id === id)!;
}
export function eliminaComando(id: string) { fs.rmSync(path.join(CARTELLE.comandi, slug(id) + ".md"), { force: true }); }
