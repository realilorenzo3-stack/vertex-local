// Parole usate allo stesso modo nel browser e nel terminale.
import { decFisso, dopo, locale, tr } from "./lingua.js";
export const num = n => Math.round(n).toLocaleString(locale(), { useGrouping: "always" });
const LABEL = { list: dopo("Elenca i file"), search: dopo("Cerca"), read: dopo("Legge"), edit: dopo("Modifica"), write: dopo("Scrive"), run: dopo("Esegue"), web_search: dopo("Cerca sul web"), web_read: dopo("Legge la pagina"), explore: dopo("Esplora"), recall: dopo("Riprende dalla memoria"), delegate: dopo("Agente"), mcp_find: dopo("Cerca fra gli strumenti esterni"), mcp_call: dopo("Usa") };
export const nomeStrumento = n => LABEL[n] ? tr(LABEL[n]) : n;
export const argText = (n, a = {}) => n === "mcp_call" ? `${a.name || ""} ${testoArgomenti(a.arguments)}`.trim() : String(a.path ?? a.command ?? a.query ?? a.url ?? a.regex ?? a.pattern ?? a.question ?? a.task ?? a.names ?? (a.id ? tr`n. ${a.id}` : LABEL[n] ? "" : testoArgomenti(a))).replace(/\s+/g, " ").slice(0, 300);
const testoArgomenti = a => { try { const o = typeof a === "string" ? JSON.parse(a) : a || {}; return Object.values(o).map(v => typeof v === "string" ? v : JSON.stringify(v)).join(", ").slice(0, 200); } catch { return String(a).slice(0, 200); } };
export const docText = d => d.mode === "intero" ? d.name : d.mode === "appunti" ? tr`${d.name}: letto per intero` : tr`${d.name}: ${d.ids?.length ?? 0} brani su ${d.total}`;
// Queste tabelle contengono testi italiani segnati con dopo(): chi le mostra li passa da tr().
/** Le parti del contesto, dall'alto verso il basso come le legge il modello. */
export const PARTI = [["system", dopo("Istruzioni")], ["tools", dopo("Strumenti")], ["summary", dopo("Riassunto")], ["docs", dopo("Documenti")], ["history", dopo("Conversazione")]];
export const CONFERME = [
  { v: 0, nome: dopo("Chiede conferma"), corto: dopo("chiede conferma"), nota: dopo("prima di modificare file ed eseguire comandi") },
  { v: 1, nome: dopo("File senza chiedere"), corto: dopo("file senza chiedere"), nota: dopo("modifica i file da solo, chiede per i comandi") },
  { v: 3, nome: dopo("Piano"), corto: dopo("piano"), nota: dopo("legge e propone, non modifica nulla") },
  { v: 2, nome: dopo("Senza conferme"), corto: dopo("senza conferme"), nota: dopo("esegue anche i comandi: usalo solo in cartelle di prova") },
];
/** Le finestre che si possono scegliere. 0: decide Vertex. Le ultime due servono ai progetti grandi, e il motore le riduce se la memoria non basta. */
export const FINESTRE = [[0, dopo("si allarga da sola se un documento non ci sta")], ...[8192, 16384, 32768, 65536, 131072].map(x => [x, ""]), [262144, dopo("le prestazioni potrebbero scendere")], [524288, dopo("le prestazioni potrebbero scendere")]];
export const RAGIONAMENTO = [["minimo", dopo("Minimo"), dopo("risponde subito")], ["normale", dopo("Normale"), dopo("ragiona se serve")], ["alto", dopo("Alto"), dopo("ragiona a lungo, più lento")]];
export const spazio = e => e.did === "riassunto" ? tr`Ho riassunto i messaggi più vecchi: da ${num(e.before)} a ${num(e.after)} token` : e.did === "appunti" ? tr`Ho trasformato in appunti i passaggi già fatti: da ${num(e.before)} a ${num(e.after)} token` : tr`Ho tolto dal contesto i testi già usati: da ${num(e.before)} a ${num(e.after)} token`;
/** Quando è successo, detto come lo direbbe una persona. */
export function quando(t, ora = Date.now()) {
  const g = d => new Date(d).setHours(0, 0, 0, 0), n = Math.round((g(ora) - g(t)) / 864e5), h = new Date(t).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  return n <= 0 ? tr`oggi, ${h}` : n === 1 ? tr`ieri, ${h}` : n < 7 ? new Date(t).toLocaleDateString(locale(), { weekday: "long" }) : new Date(t).toLocaleDateString(locale(), { day: "numeric", month: "long", ...(new Date(t).getFullYear() !== new Date(ora).getFullYear() ? { year: "numeric" } : {}) });
}
export const gruppo = (t, ora = Date.now()) => { const g = d => new Date(d).setHours(0, 0, 0, 0), n = Math.round((g(ora) - g(t)) / 864e5); return n <= 0 ? tr("Oggi") : n === 1 ? tr("Ieri") : n < 7 ? tr("Ultimi 7 giorni") : n < 31 ? tr("Ultimo mese") : tr("Prima"); };
/** Esito di uno strumento in poche parole. */
export function esitoBreve(n, x = "", err) {
  if (err) return x.replace(/^(Errore|Error): /, "").split("\n")[0].slice(0, 200); const r = x.trim() ? x.trim().split("\n").length : 0;
  if (n === "read" || n === "web_read" || n === "recall") return r === 1 ? tr("1 riga") : tr`${num(r)} righe`; if (n === "list") return r === 1 ? tr("1 voce") : tr`${num(r)} voci`; if (n === "search" || n === "web_search") return /^\(?(nessun|no result)/i.test(x.trim()) ? tr("nessun risultato") : r === 1 ? tr("1 risultato") : tr`${num(r)} risultati`; if (n === "explore" || n === "delegate") return tr("concluso"); if (n === "run") return tr("riuscito"); return "";
}
/** I file nominati con @ in un messaggio. Se il nome ha degli spazi va fra virgolette: @"verbale di marzo.docx". */
export const nominati = t => [...t.matchAll(/(?:^|\s)@(?:"([^"\n]+)"|([^\s@"]+))/g)].map(m => m[1] || m[2].replace(/[.,;:!?)]+$/, "")).filter(Boolean);
/** Nomi che valgono sempre, in tutte e due le lingue, per un agente senza un mestiere preciso e per quelli di serie. */
export const ALIAS = [["agente", "agente"], ["agent", "agente"], ["revisore", "revisore"], ["reviewer", "revisore"], ["collaudatore", "collaudatore"], ["tester", "collaudatore"], ["ricercatore", "ricercatore"], ["researcher", "ricercatore"], ["redattore", "redattore"], ["writer", "redattore"]].map(([nome, id]) => ({ id, nome, da: "alias" }));
export const nomeAgente = a => a.da === "progetto" ? a.id.replace("progetto:", "") : a.da === "mio" ? a.id : a.nome.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-");
/** L'agente che il modello ha nominato, scritto come lo conosce l'utente. */
export const chiE = (agenti, chiave) => { const k = String(chiave || "").trim().toLowerCase().replace(/^@/, ""); return (k && agenti.find(a => a.id === k || a.id === "progetto:" + k || a.nome.toLowerCase() === k || nomeAgente(a) === k)?.nome) || tr("Agente"); };
/** "@revisore controlla a.js" avvia un agente. Più righe che cominciano con @nome ne avviano più di uno, insieme. undefined: è un messaggio normale (anche "@file.js che cosa fa?"). */
export function lanci(testo, agenti) {
  const per = new Map(); for (const a of [...agenti, ...ALIAS]) if (!per.has(nomeAgente(a))) per.set(nomeAgente(a), a.id); const out = [];
  for (const r of testo.trim().split("\n")) { const m = /^\s*(?:[-*]\s+)?@([\w-]+)(?=[\s:,]|$)[\s:,]*(.*)$/.exec(r), id = m && per.get(m[1].toLowerCase()); if (id) out.push({ agente: id, compito: m[2] }); else if (!out.length) return undefined; else out.at(-1).compito += "\n" + r; }
  return out.length ? out.map(x => ({ ...x, compito: x.compito.trim() })) : undefined;
}
export const conChiocciola = f => /\s/.test(f) ? `@"${f}"` : "@" + f;
/** Il nome che si sta scrivendo dopo la chiocciola, con il punto in cui comincia. */
export const staNominando = t => { const m = /(?:^|\s)(@(?:"([^"\n]*)|([^\s@"]*)))$/.exec(t); return m && { q: m[2] ?? m[3] ?? "", da: t.length - m[1].length }; };
/** La parte per le immagini sta di solito nella stessa cartella del modello. In un repository con più modelli, quella di un altro non andrebbe bene. */
export function visionePer(f, tutti) {
  const dir = p => p.split("/").slice(0, -1).join("/"), voto = p => /(^|[-_.])F16/i.test(p) ? 2 : /BF16/i.test(p) ? 1 : 0, mm = tutti.filter(x => /mmproj/i.test(x.path)).sort((a, b) => voto(b.path) - voto(a.path));
  for (let d = dir(f.path); ; d = dir(d)) { const x = mm.find(y => dir(y.path) === d); if (x) return x; if (!d) break; } return new Set(mm.map(x => dir(x.path))).size === 1 ? mm[0] : undefined;
}
/** File che da soli non fanno niente: accompagnano un modello (immagini, bozze DFlash e DSpark) o sono serviti a comprimerlo. */
export const accompagna = f => /mmproj|imatrix|^mtp-|dflash|dspark/i.test(f.split("/").pop());
export const nomeCartella = p => p ? p.split(/[\\/]/).filter(Boolean).pop() || p : "";
/** Tempo in parole brevi. */
export const durata = ms => ms < 9950 ? decFisso(ms / 1000) + " s" : ms < 6e4 ? Math.round(ms / 1000) + " s" : `${Math.floor(ms / 6e4)} min ${Math.round(ms % 6e4 / 1000)} s`;
/** Un modello cercato per nome, anche scritto a metà: "inkling", "qwen4 35b". */
export function trovaModello(l, q) { const n = s => s.toLowerCase().replace(/[^a-z0-9]/g, ""), k = n(q); return l.find(m => m.id === q) || (k ? l.find(m => n(m.id).startsWith(k) || n(m.name).startsWith(k)) || l.find(m => n(m.id).includes(k) || n(m.name).includes(k)) : undefined); }
