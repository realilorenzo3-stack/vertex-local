// Fino alla 0.6.0 il progetto si chiamava Nocciolo. Al primo avvio modelli, chat e motori passano nella cartella con il nome nuovo.
// Si rinomina soltanto, sullo stesso disco: niente copie, quindi è immediato anche con centinaia di GB.
import fs from "node:fs";
import path from "node:path";
import { tr } from "./lingua.ts";

const c = (p: string) => fs.existsSync(p), cartella = (p: string) => fs.lstatSync(p).isDirectory();
/** Sposta tutto da una cartella all'altra. Se quella nuova c'è già le unisce, senza toccare ciò che contiene. */
function unisci(da: string, a: string) {
  if (!c(a)) return fs.renameSync(da, a); if (!cartella(da) || !cartella(a)) return;
  for (const n of fs.readdirSync(da)) unisci(path.join(da, n), path.join(a, n)); if (!fs.readdirSync(da).length) fs.rmdirSync(da);
}
/** Riporta nel file delle chat ciò che SQLite tiene a parte (-wal): dopo, l'archivio è un file solo e si può rinominare. */
function chiudiArchivio(file: string) {
  if (!c(file)) return; const { DatabaseSync } = process.getBuiltinModule("node:sqlite"), db = new DatabaseSync(file); try { db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } finally { db.close(); }
  if (c(file + "-wal")) throw new Error(tr("l'archivio delle chat è in uso"));
}
/** true se ha spostato qualcosa. vertex.db si crea per ultimo: finché manca, il lavoro non è finito e al prossimo avvio riprende. */
export function trasloca(vecchia: string, nuova: string): boolean {
  const fine = path.join(nuova, "vertex.db"), archivio = path.join(nuova, "nocciolo.db"); if (c(fine) || (!c(vecchia) && !c(archivio))) return false;
  try {
    chiudiArchivio(path.join(vecchia, "nocciolo.db")); if (c(vecchia)) unisci(vecchia, nuova);
    // La cartella dei modelli è scritta per intero nelle impostazioni.
    const f = path.join(nuova, "settings.json"), json = (p: string) => JSON.stringify(p).slice(1, -1); if (c(f)) { const t = fs.readFileSync(f, "utf8"), n = t.replace(new RegExp(json(vecchia).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '(?=[\\\\/"])', "gi"), () => json(nuova)); if (n !== t) { fs.writeFileSync(f + ".tmp", n); fs.renameSync(f + ".tmp", f); } }
    const log = path.join(nuova, "logs", "nocciolo.log"); if (c(log) && !c(log.replace("nocciolo.log", "vertex.log"))) fs.renameSync(log, log.replace("nocciolo.log", "vertex.log")); fs.rmSync(path.join(nuova, "nocciolo.sock"), { force: true });
    chiudiArchivio(archivio); if (c(archivio)) fs.renameSync(archivio, fine); return true;
  } catch (e) {
    if (c(fine)) return true; // l'ha appena fatto un'altra finestra
    throw new Error(tr`Il programma ora si chiama Vertex e deve spostare i suoi dati da ${vecchia} a ${nuova}, ma non ci riesce. Chiudi le finestre della versione precedente e riprova. Se non ce ne sono, riavvia il computer. Non si è perso nulla. (${(e as Error).message})`);
  }
}
