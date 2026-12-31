// I nomi che scrive chi usa Vertex: comandi con la barra e valori delle opzioni. Dentro il programma restano quelli italiani.
// Si mostrano nella lingua scelta, ma funzionano sempre tutti e due.
import { dopo, lingua } from "../lingua.ts";

/** Comando, nome in inglese, che cosa fa, che cosa va scritto dopo. */
export const COMANDI: [id: string, inglese: string, nota: string, arg?: string][] = [
  ["nuova", "new", dopo("ricomincia con il contesto vuoto")], ["chat", "resume", dopo("riprende una chat precedente")], ["modello", "model", dopo("sceglie o scarica un modello")], ["cartella", "folder", dopo("dà al modello i file di una cartella"), dopo("PERCORSO")], ["web", "web", dopo("ricerca sul web, accesa o spenta")],
  ["agenti", "agents", dopo("lavorano per conto loro, anche insieme: li avvii tu o il modello")], ["connessioni", "connections", dopo("strumenti di altri programmi (MCP)")], ["conferme", "approvals", dopo("quando chiedere prima di agire")], ["verifica", "check", dopo("comando da eseguire dopo ogni modifica"), dopo("COMANDO")], ["ragionamento", "thinking", dopo("quanto riflette prima di rispondere")],
  ["contesto", "context", dopo("che cosa occupa la memoria del modello")], ["finestra", "window", dopo("quanto contesto tiene il modello: più ampia per i progetti grandi"), dopo("TOKEN")], ["modifiche", "changes", dopo("i file cambiati in questa chat")], ["annulla", "undo", dopo("riporta i file a prima dell'ultimo messaggio")], ["riprova", "retry", dopo("rifà l'ultima risposta")], ["copia", "copy", dopo("copia l'ultima risposta")], ["allega", "attach", dopo("legge un documento o un'immagine"), dopo("FILE")],
  ["duplica", "duplicate", dopo("copia la chat, per provare un'altra strada")], ["titolo", "title", dopo("cambia nome alla chat"), dopo("NOME")], ["esporta", "export", dopo("salva la chat in un file Markdown"), dopo("FILE")], ["browser", "browser", dopo("apre la stessa chat nel browser")], ["libera", "free", dopo("toglie il modello dalla memoria: torna da solo al prossimo messaggio")], ["tema", "theme", dopo("colori per sfondo scuro o chiaro")], ["lingua", "language", dopo("lingua dell'interfaccia: italiano o inglese")], ["aiuto", "help", dopo("tasti e comandi")], ["esci", "exit", dopo("chiude e libera la memoria")],
];
/** Altri modi di chiamarli, che non si mostrano. Un comando dell'utente con lo stesso nome vince su questi. */
export const ALTRI: Record<string, string> = {
  modelli: "modello", autonomia: "conferme", mcp: "connessioni", resume: "chat", riprendi: "chat", agente: "agenti", aiutanti: "agenti", quit: "esci", exit: "esci", help: "aiuto", clear: "nuova", diff: "modifiche", model: "modello", ui: "browser", rinomina: "titolo",
  chats: "chat", models: "modello", agent: "agenti", helpers: "agenti", rename: "titolo", fork: "duplica", unload: "libera", ...Object.fromEntries(COMANDI.filter(([id, en]) => id !== en).map(([id, en]) => [en, id])),
};
/** Il nome da mostrare per un comando. */
export const nomeDi = (id: string): string => lingua() === "en" ? COMANDI.find(c => c[0] === id)?.[1] ?? id : id;
/** Un comando dell'utente con questo nome non si potrebbe richiamare: è già di Vertex. */
export const riservato = (x: string): boolean => COMANDI.some(([id]) => id === x || nomeDi(id) === x);

const VALORI = {
  conferme: { ask: "chiedi", files: "file", plan: "piano", never: "mai" },
  ragionamento: { minimal: "minimo", normal: "normale", high: "alto" },
  tema: { dark: "scuro", light: "chiaro" },
  finestra: { auto: "0", automatica: "0", automatic: "0" },
  lingua: { automatica: "auto", automatic: "auto", italiano: "it", italian: "it", inglese: "en", english: "en" },
};
/** Il valore con il nome che ha nel codice, in qualunque lingua sia scritto. Quelli sconosciuti restano come sono. */
export const valore = (di: keyof typeof VALORI, x: string): string => { const v: Record<string, string> = VALORI[di]; return Object.hasOwn(v, x) ? v[x] : x; };
/** "acceso" o "spento", in tutte e due le lingue. Se non è scritto, il contrario di adesso. */
export const acceso = (x: string, ora: boolean): boolean => /^(acces[oaie]|sì|si|on|yes)$/i.test(x) ? true : /^(spent[oaie]|no|off)$/i.test(x) ? false : !ora;
