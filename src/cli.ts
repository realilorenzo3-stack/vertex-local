// Il comando "vertex": interfaccia nel terminale, interfaccia nel browser, domande singole, modelli e motore.
import { parseArgs } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { NOME } from "./nome.ts";
import { dec, dopo, impostaLingua, lingua, tr } from "./lingua.ts";

const VERSIONE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8")).version as string;
/** I modi di usarlo. I nomi inglesi funzionano quanto quelli italiani: qui si vedono quelli della lingua scelta. */
const USI: [string, string][][] = [[
  [dopo("vertex chat"), dopo("interfaccia nel terminale")],
  [dopo("vertex chat CARTELLA"), dopo("la stessa, con i file di una cartella (. per quella in cui sei)")],
  [dopo("vertex chat --continua"), dopo("riprende l'ultima chat (-c)")],
  [dopo("vertex"), dopo("interfaccia nel browser")],
  [dopo('vertex -p "DOMANDA"'), dopo("risponde ed esce; legge anche ciò che arriva da un altro comando")],
], [
  [dopo("vertex modelli"), dopo("elenca i modelli trovati")],
  [dopo("vertex modelli scarica NOME"), dopo("scarica un modello consigliato")],
  [dopo("vertex modelli aggiungi FILE"), dopo("usa un modello GGUF che hai già, senza copiarlo")],
  [dopo("vertex modelli esporta FILE"), dopo("salva l'elenco dei modelli scaricati")],
  [dopo("vertex modelli importa FILE"), dopo("scarica i modelli di un elenco")],
  [dopo("vertex motore installa"), dopo("scarica e prepara il motore")],
  [dopo("vertex controlla"), dopo("dice se questo computer è adatto, e prepara un resoconto da mandare; con --prova misura anche la velocità (un minuto o due)")],
  [dopo("vertex server"), dopo("avvia l'interfaccia del browser senza aprirla")],
]];
const aiuto = () => `${NOME} ${VERSIONE}\n\n${USI.map(g => g.map(([a, b]) => `  ${tr(a).padEnd(29)}${tr(b)}\n`).join("")).join("\n")}\n${tr("Opzioni di chat e -p:")}\n  ${tr("--modello NOME   --agente NOME   --cartella PERCORSO   --web   --file FILE")}\n  ${tr("--ragionamento minimo|normale|alto   --conferme chiedi|file|piano|mai   --json")}\n`;
/** La lingua la decide config.ts, ma caricarlo crea le cartelle dei dati. Per un aiuto o un errore basta sapere se delle impostazioni ci sono già: se no vale la lingua del computer. */
async function scegliLingua() {
  if (process.env.VERTEX_LINGUA) return impostaLingua(process.env.VERTEX_LINGUA); const { sistema } = await import("./sistema/index.ts");
  if (fs.existsSync(path.join(process.env.VERTEX_DATA || sistema.dati, "settings.json"))) await import("./config.ts"); else impostaLingua(/^it\b/i.test(sistema.lingua()) ? "it" : "en");
}
/** Per ciò che si dice prima di aver caricato il resto. */
const errore = async (x: () => string) => { await scegliLingua(); return new Error(x()); }, spiega = async (x: () => string): Promise<never> => { console.error((await errore(x)).message + "\n\n" + aiuto()); process.exit(2); };
const testo = { type: "string" } as const, segno = { type: "boolean" } as const;
const { values: s, positionals: p } = await (async () => { try { return parseArgs({ allowPositionals: true, options: { p: { type: "boolean", short: "p" }, continua: { type: "boolean", short: "c" }, modello: { type: "string", short: "m" }, agente: { type: "string", short: "a" }, cartella: testo, web: segno, file: { type: "string", multiple: true }, ragionamento: testo, conferme: testo, json: segno, prova: segno, rinomina: segno, rename: segno, help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" }, aiuto: segno, versione: segno, continue: segno, model: testo, agent: testo, folder: testo, thinking: testo, approvals: testo, test: segno } }); } catch (e) { return spiega(() => (e as Error).message.split(". ")[0].replace(/(?<=-\w, --)(modello|agente)/, x => lingua() === "en" ? x === "modello" ? "model" : "agent" : x)); } })();
const v = { ...s, continua: s.continua ?? s.continue, modello: s.modello ?? s.model, agente: s.agente ?? s.agent, cartella: s.cartella ?? s.folder, ragionamento: s.ragionamento ?? s.thinking, conferme: s.conferme ?? s.approvals, prova: s.prova ?? s.test, rinomina: s.rinomina ?? s.rename };
/** I nomi inglesi dei comandi. */
const COMANDI: Record<string, string> = { terminal: "chat", terminale: "chat", models: "modelli", engine: "motore", check: "controlla", help: "aiuto" }, AZIONI: Record<string, string> = { download: "scarica", add: "aggiungi", install: "installa", export: "esporta", import: "importa" };
const [cmd0 = "", ...resto] = p, cmd = COMANDI[cmd0] ?? cmd0, azione = AZIONI[resto[0]] ?? resto[0];

/** Avanzamento di un download. */
async function guarda(job: { name: string; done: number; total: number; state: string; error?: string }) {
  for (;;) { process.stdout.write(`\r${job.name}: ${job.state === "verifico" ? tr("verifico l'integrità") : tr`${(job.done / 1e9).toFixed(1)} di ${(job.total / 1e9).toFixed(1)} GB`}      `); if (job.state !== "scarico" && job.state !== "verifico") break; await new Promise(r => setTimeout(r, 500)); }
  console.log(); if (job.error) throw new Error(job.error); console.log(job.state === "fatto" ? tr("Pronto") : tr("Interrotto"));
}
async function browser(apri: boolean) {
  const canale = await import("./canale.ts"), st = await canale.collega(), { api, mio } = canale; if (st.version !== VERSIONE) throw new Error(tr`È ancora aperta la versione ${st.version}: chiudi la sua finestra e riprova.`);
  // Dentro l'app (Mac e Windows): quando la finestra si chiude, anche male, il filo si interrompe e ci si chiude insieme a lei.
  if (mio && process.env.VERTEX_APP) process.stdin.resume().on("end", () => process.emit("SIGTERM"));
  const { url } = await api("POST", "ui"); console.log(tr`${NOME} è aperto su ${url}` + "\n" + (process.env.VERTEX_APP ? "" : mio ? tr("Tieni aperta questa finestra. Ctrl+C per chiudere.") : tr("Il modello lo tiene un'altra finestra già aperta."))); if (apri) (await import("./sistema/index.ts")).sistema.apri(url); if (!mio) process.exit(0);
}

try {
  if (v.help || v.aiuto || cmd === "aiuto") { await scegliLingua(); console.log(aiuto()); } else if (v.version || v.versione) console.log(VERSIONE);
  else if (v.p) { const { stampa } = await import("./terminale/stampa.ts"); await stampa({ testo: p.join(" "), cartella: v.cartella, web: v.web, modello: v.modello, agente: v.agente, ragionamento: v.ragionamento, conferme: v.conferme, file: v.file, json: v.json }); process.exit(); }
  else if (cmd === "chat") {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw await errore(() => tr('L\'interfaccia nel terminale ha bisogno di una finestra vera. Per gli script usa: vertex -p "domanda"'));
    const dir = resto[0] || v.cartella; if (dir && !(fs.existsSync(dir) && fs.statSync(dir).isDirectory())) throw await errore(() => tr`La cartella non esiste: ${path.resolve(dir)}`); const { avvia } = await import("./terminale/app.ts"); await avvia({ cartella: dir, continua: v.continua, modello: v.modello, agente: v.agente });
  }
  else if (cmd === "controlla" && !v.prova) { const { resoconto } = await import("./computer.ts"); console.log(await resoconto(VERSIONE)); }
  else if (cmd === "controlla") {
    const canale = await import("./canale.ts"); await canale.collega(); const { api, mio } = canale;
    await api("POST", "prova"); let fase = ""; for (;;) { const { prova: p } = await api("GET", "prova"); if (p.fase && p.fase !== fase) console.error((fase = p.fase) + "…"); if (p.stato === "errore") throw new Error(p.testo); if (p.stato === "fatta") { console.log(p.testo); break; } await new Promise(k => setTimeout(k, 1000)); }
    if (mio) await (await import("./server.ts")).close(); process.exit(0);
  }
  else if (cmd === "motore" && azione === "installa") { const { installEngine } = await import("./downloads.ts"); const j = await installEngine(console.log); if (j.error) throw new Error(j.error); console.log(tr("Motore pronto")); }
  else if (cmd === "modelli" && azione === "scarica") {
    const { downloadModel, jobs } = await import("./downloads.ts"), { catalogo } = await import("./consigli.ts"), { catalogoQui } = await import("./computer.ts"), c = catalogo().find(x => x.id === resto[1]);
    if (!c) for (const x of (await catalogoQui()).catalogo) console.log(`${x.id.padEnd(9)} ${x.name}, ${dec(x.gb, 3)} GB. ${x.qui.esito === "no" ? tr`Non adatto a questo computer: ${x.qui.perche}` : [x.note, x.qui.misura && tr`${x.qui.misura} token/s nelle nostre prove`, x.qui.perche, x.qui.esito === "lento" ? tr("Lento") : x.qui.consigliato && tr("CONSIGLIATO")].filter(Boolean).join(". ")}`); else { const j = await downloadModel(c.repo, c.files, c.name, c.bozza, c.rev); await guarda(jobs.get(j.id)!); }
  }
  else if (cmd === "modelli" && azione === "aggiungi") {
    if (!resto[1]) throw await errore(() => tr("Serve il file: vertex modelli aggiungi PERCORSO.gguf")); const { aggiungiTutti, DaRinominare } = await import("./aggiunti.ts"); let l; try { l = aggiungiTutti(resto.slice(1).map(x => path.resolve(x)), v.rinomina); } catch (e) { throw e instanceof DaRinominare ? new Error(e.message + "\n" + tr("Per far correggere il nome a Vertex, ripeti il comando con --rinomina alla fine.")) : e; }
    for (const r of l) console.log(`${r.model.id}: ${r.gia ? tr("c'è già") : tr("aggiunto, il file resta dov'è")}${r.parti > 1 ? ", " + tr`tutte e ${r.parti} le parti` : ""}${r.model.vision ? ", " + tr("vede le immagini") : ""}${r.avviso ? "\n" + r.avviso : ""}`);
  }
  else if (cmd === "modelli" && azione === "esporta") {
    const { esporta } = await import("./elenco.ts"), { elenco, fuori } = esporta(), f = path.resolve(resto[1] || `vertex-${tr("modelli")}-${elenco.creato}.json`); fs.writeFileSync(f, JSON.stringify(elenco, null, 2) + "\n", { flag: "wx" });
    console.log(tr`${elenco.modelli.length} modelli nell'elenco: ${f}` + (fuori ? "\n" + tr`${fuori} restano fuori: non li ha scaricati Vertex.` : ""));
  }
  else if (cmd === "modelli" && azione === "importa") {
    if (!resto[1]) throw await errore(() => tr("Serve il file: vertex modelli importa ELENCO.json")); const { controlla } = await import("./elenco.ts"), { downloadModel, jobs } = await import("./downloads.ts"), { catalogo } = await import("./consigli.ts");
    let dati; try { dati = JSON.parse(fs.readFileSync(resto[1], "utf8")); } catch (e: any) { throw e.code ? e : new Error(tr("Questo file non è un elenco di modelli di Vertex.")); } const l = await controlla(dati), nuovi = l.filter(m => m.stato === "scaricabile");
    for (const m of l) console.log(`${m.nome}  ${m.gb} GB  ${m.stato === "presente" ? tr("c'è già") : m.stato === "assente" ? m.perche : tr("da scaricare")}`);
    if (!nuovi.length) console.log(tr("Non c'è niente da scaricare.")); else {
      if (process.stdin.isTTY) { const r = (await import("node:readline/promises")).createInterface({ input: process.stdin, output: process.stdout }), x = await r.question(tr`Scarico ${Math.ceil(nuovi.reduce((s, m) => s + m.gb, 0))} GB, uno alla volta? (s/n) `); r.close(); if (!/^\s*[sy]/i.test(x)) process.exit(0); }
      for (const m of nuovi) { const c = catalogo().find(x => x.id === m.id), j = await downloadModel(m.repo, m.files!, m.nome, c?.bozza, c?.rev); await guarda(jobs.get(j.id)!); }
    }
  }
  else if (cmd === "modelli") { const { allModels } = await import("./agent.ts"); for (const m of await allModels()) console.log(`${m.id}  ${m.sizeGB} GB  ${m.engine}${m.vision ? "  " + tr("visione") : ""}`); }
  else if (cmd === "" || cmd === "server") await browser(!cmd); else await spiega(() => tr`Comando sconosciuto: ${cmd0}`);
} catch (e) { if (process.stdout.isTTY) process.stdout.write("\x1b[?25h"); console.error((e as Error).message); process.exit(1); }
