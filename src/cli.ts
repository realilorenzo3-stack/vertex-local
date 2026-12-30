// Il comando "vertex": interfaccia nel terminale, interfaccia nel browser, domande singole, modelli e motore.
import { parseArgs } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { NOME } from "./nome.ts";

const VERSIONE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8")).version as string;
const AIUTO = `${NOME} ${VERSIONE}

  vertex chat                  interfaccia nel terminale
  vertex chat CARTELLA         la stessa, con i file di una cartella (. per quella in cui sei)
  vertex chat --continua       riprende l'ultima chat (-c)
  vertex                       interfaccia nel browser
  vertex -p "DOMANDA"          risponde ed esce; legge anche ciò che arriva da un altro comando

  vertex modelli               elenca i modelli trovati
  vertex modelli scarica NOME  scarica un modello consigliato
  vertex modelli aggiungi FILE usa un modello GGUF che hai già, senza copiarlo
  vertex motore installa       scarica e prepara il motore
  vertex controlla             dice se questo computer è adatto, e prepara un resoconto da mandare; con --prova misura anche la velocità (un minuto o due)
  vertex server                avvia l'interfaccia del browser senza aprirla

Opzioni di chat e -p:
  --modello NOME   --agente NOME   --cartella PERCORSO   --web   --file FILE
  --ragionamento minimo|normale|alto   --conferme chiedi|file|piano|mai   --json
`;
const { values: v, positionals: p } = (() => { try { return parseArgs({ allowPositionals: true, options: { p: { type: "boolean", short: "p" }, continua: { type: "boolean", short: "c" }, modello: { type: "string", short: "m" }, agente: { type: "string", short: "a" }, cartella: { type: "string" }, web: { type: "boolean" }, file: { type: "string", multiple: true }, ragionamento: { type: "string" }, conferme: { type: "string" }, json: { type: "boolean" }, prova: { type: "boolean" }, help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" }, aiuto: { type: "boolean" }, versione: { type: "boolean" } } }); } catch (e) { console.error((e as Error).message.split(". ")[0] + "\n\n" + AIUTO); process.exit(2); } })();
const [cmd = "", ...resto] = p;

/** Avanzamento di un download. */
async function guarda(job: { name: string; done: number; total: number; state: string; error?: string }) {
  for (;;) { process.stdout.write(`\r${job.name}: ${job.state === "verifico" ? "verifico l'integrità" : `${(job.done / 1e9).toFixed(1)} di ${(job.total / 1e9).toFixed(1)} GB`}      `); if (job.state !== "scarico" && job.state !== "verifico") break; await new Promise(r => setTimeout(r, 500)); }
  console.log(); if (job.error) throw new Error(job.error); console.log(job.state === "fatto" ? "Pronto" : "Interrotto");
}
async function browser(apri: boolean) {
  const canale = await import("./canale.ts"), st = await canale.collega(), { api, mio } = canale; if (st.version !== VERSIONE) throw new Error(`È ancora aperta la versione ${st.version}: chiudi la sua finestra e riprova.`);
  // Dentro l'app per Mac: quando la finestra si chiude, anche male, il filo si interrompe e ci si chiude insieme a lei.
  if (mio && process.env.VERTEX_APP) process.stdin.resume().on("end", () => process.emit("SIGTERM"));
  const { url } = await api("POST", "ui"); console.log(`${NOME} è aperto su ${url}` + (mio ? "\nTieni aperta questa finestra. Ctrl+C per chiudere." : "\nIl modello lo tiene un'altra finestra già aperta.")); if (apri) (await import("./sistema/index.ts")).sistema.apri(url); if (!mio) process.exit(0);
}

try {
  if (v.help || v.aiuto || cmd === "aiuto" || cmd === "help") console.log(AIUTO); else if (v.version || v.versione) console.log(VERSIONE);
  else if (v.p) { const { stampa } = await import("./terminale/stampa.ts"); await stampa({ testo: p.join(" "), cartella: v.cartella, web: v.web, modello: v.modello, agente: v.agente, ragionamento: v.ragionamento, conferme: v.conferme, file: v.file, json: v.json }); process.exit(); }
  else if (cmd === "chat" || cmd === "terminale") {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('L\'interfaccia nel terminale ha bisogno di una finestra vera. Per gli script usa: vertex -p "domanda"');
    const dir = resto[0] || v.cartella; if (dir && !(fs.existsSync(dir) && fs.statSync(dir).isDirectory())) throw new Error("La cartella non esiste: " + path.resolve(dir)); const { avvia } = await import("./terminale/app.ts"); await avvia({ cartella: dir, continua: v.continua, modello: v.modello, agente: v.agente });
  }
  else if (cmd === "controlla" && !v.prova) { const { resoconto } = await import("./computer.ts"); console.log(await resoconto(VERSIONE)); }
  else if (cmd === "controlla") {
    const canale = await import("./canale.ts"); await canale.collega(); const { api, mio } = canale;
    await api("POST", "prova"); let fase = ""; for (;;) { const { prova: p } = await api("GET", "prova"); if (p.fase && p.fase !== fase) console.error((fase = p.fase) + "…"); if (p.stato === "errore") throw new Error(p.testo); if (p.stato === "fatta") { console.log(p.testo); break; } await new Promise(k => setTimeout(k, 1000)); }
    if (mio) await (await import("./server.ts")).close(); process.exit(0);
  }
  else if (cmd === "motore" && resto[0] === "installa") { const { installEngine } = await import("./downloads.ts"); const j = await installEngine(console.log); if (j.error) throw new Error(j.error); console.log("Motore pronto"); }
  else if (cmd === "modelli" && resto[0] === "scarica") {
    const { downloadModel, jobs } = await import("./downloads.ts"), { catalogo } = await import("./consigli.ts"), { catalogoQui } = await import("./computer.ts"), c = catalogo().find(x => x.id === resto[1]);
    if (!c) for (const x of (await catalogoQui()).catalogo) console.log(`${x.id.padEnd(9)} ${x.name}, ${String(x.gb).replace(".", ",")} GB. ${x.qui.esito === "no" ? "Non adatto a questo computer: " + x.qui.perche : x.note + (x.qui.misura ? `. ${x.qui.misura} token/s nelle nostre prove` : "") + (x.qui.perche ? ". " + x.qui.perche : "") + (x.qui.esito === "lento" ? ". Lento" : x.qui.consigliato ? ". CONSIGLIATO" : "")}`); else { const j = await downloadModel(c.repo, c.files, c.name, c.bozza); await guarda(jobs.get(j.id)!); }
  }
  else if (cmd === "modelli" && resto[0] === "aggiungi") {
    if (!resto[1]) throw new Error("Serve il file: vertex modelli aggiungi PERCORSO.gguf"); const { aggiungi } = await import("./aggiunti.ts"), r = aggiungi(path.resolve(resto[1])); console.log(`${r.model.id}: ${r.gia ? "c'è già" : "aggiunto, il file resta dov'è"}${r.model.vision ? ", vede le immagini" : ""}${r.avviso ? "\n" + r.avviso : ""}`);
  }
  else if (cmd === "modelli") { const { allModels } = await import("./agent.ts"); for (const m of await allModels()) console.log(`${m.id}  ${m.sizeGB} GB  ${m.engine}${m.vision ? "  visione" : ""}`); }
  else if (cmd === "" || cmd === "server") await browser(!cmd); else { console.error(`Comando sconosciuto: ${cmd}\n\n${AIUTO}`); process.exit(2); }
} catch (e) { process.stdout.write("\x1b[?25h"); console.error((e as Error).message); process.exit(1); }
