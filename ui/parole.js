// Parole usate allo stesso modo nel browser e nel terminale.
export const num = n => Math.round(n).toLocaleString("it-IT", { useGrouping: "always" });
export const LABEL = { list: "Elenca i file", search: "Cerca", read: "Legge", edit: "Modifica", write: "Scrive", run: "Esegue", web_search: "Cerca sul web", web_read: "Legge la pagina", explore: "Esplora", recall: "Riprende dalla memoria", delegate: "Affida a un aiutante", mcp_find: "Cerca fra gli strumenti esterni", mcp_call: "Usa" };
export const nomeStrumento = n => LABEL[n] || n;
export const argText = (n, a = {}) => n === "mcp_call" ? `${a.name || ""} ${testoArgomenti(a.arguments)}`.trim() : String(a.path ?? a.command ?? a.query ?? a.url ?? a.regex ?? a.pattern ?? a.question ?? a.task ?? a.names ?? (a.id ? "n. " + a.id : LABEL[n] ? "" : testoArgomenti(a))).replace(/\s+/g, " ").slice(0, 300);
const testoArgomenti = a => { try { const o = typeof a === "string" ? JSON.parse(a) : a || {}; return Object.values(o).map(v => typeof v === "string" ? v : JSON.stringify(v)).join(", ").slice(0, 200); } catch { return String(a).slice(0, 200); } };
export const docText = d => d.mode === "intero" ? d.name : d.mode === "appunti" ? `${d.name}: letto per intero` : `${d.name}: ${d.ids?.length ?? 0} brani su ${d.total}`;
/** Le parti del contesto, dall'alto verso il basso come le legge il modello. */
export const PARTI = [["system", "Istruzioni"], ["tools", "Strumenti"], ["summary", "Riassunto"], ["docs", "Documenti"], ["history", "Conversazione"]];
export const CONFERME = [
  { v: 0, nome: "Chiede conferma", corto: "chiede conferma", nota: "prima di modificare file ed eseguire comandi" },
  { v: 1, nome: "File senza chiedere", corto: "file senza chiedere", nota: "modifica i file da solo, chiede per i comandi" },
  { v: 3, nome: "Piano", corto: "piano", nota: "legge e propone, non modifica nulla" },
  { v: 2, nome: "Senza conferme", corto: "senza conferme", nota: "esegue anche i comandi: usalo solo in cartelle di prova" },
];
export const RAGIONAMENTO = [["minimo", "Minimo", "risponde subito"], ["normale", "Normale", "ragiona se serve"], ["alto", "Alto", "ragiona a lungo, più lento"]];
export const spazio = e => (({ riassunto: "Ho riassunto i messaggi più vecchi", appunti: "Ho trasformato in appunti i passaggi già fatti" })[e.did] || "Ho tolto dal contesto i testi già usati") + `: da ${num(e.before)} a ${num(e.after)} token`;
/** Quando è successo, detto come lo direbbe una persona. */
export function quando(t, ora = Date.now()) {
  const g = d => new Date(d).setHours(0, 0, 0, 0), n = Math.round((g(ora) - g(t)) / 864e5), h = new Date(t).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  return n <= 0 ? "oggi, " + h : n === 1 ? "ieri, " + h : n < 7 ? new Date(t).toLocaleDateString("it-IT", { weekday: "long" }) : new Date(t).toLocaleDateString("it-IT", { day: "numeric", month: "long", ...(new Date(t).getFullYear() !== new Date(ora).getFullYear() ? { year: "numeric" } : {}) });
}
export const gruppo = (t, ora = Date.now()) => { const g = d => new Date(d).setHours(0, 0, 0, 0), n = Math.round((g(ora) - g(t)) / 864e5); return n <= 0 ? "Oggi" : n === 1 ? "Ieri" : n < 7 ? "Ultimi 7 giorni" : n < 31 ? "Ultimo mese" : "Prima"; };
/** Esito di uno strumento in poche parole. */
export function esitoBreve(n, x = "", err) {
  if (err) return x.replace(/^Errore: /, "").split("\n")[0].slice(0, 200); const r = x.trim() ? x.trim().split("\n").length : 0;
  if (n === "read" || n === "web_read" || n === "recall") return `${num(r)} ${r === 1 ? "riga" : "righe"}`; if (n === "list") return `${num(r)} ${r === 1 ? "voce" : "voci"}`; if (n === "search" || n === "web_search") return /^(nessun|\(nessun)/i.test(x.trim()) ? "nessun risultato" : `${num(r)} ${r === 1 ? "risultato" : "risultati"}`; if (n === "explore" || n === "delegate") return "concluso"; if (n === "run") return "riuscito"; return "";
}
/** I file nominati con @ in un messaggio. Se il nome ha degli spazi va fra virgolette: @"verbale di marzo.docx". */
export const nominati = t => [...t.matchAll(/(?:^|\s)@(?:"([^"\n]+)"|([^\s@"]+))/g)].map(m => m[1] || m[2].replace(/[.,;:!?)]+$/, "")).filter(Boolean);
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
export const durata = ms => ms < 9950 ? (ms / 1000).toFixed(1).replace(".", ",") + " s" : ms < 6e4 ? Math.round(ms / 1000) + " s" : `${Math.floor(ms / 6e4)} min ${Math.round(ms % 6e4 / 1000)} s`;
/** Un modello cercato per nome, anche scritto a metà: "inkling", "qwen4 35b". */
export function trovaModello(l, q) { const n = s => s.toLowerCase().replace(/[^a-z0-9]/g, ""), k = n(q); return l.find(m => m.id === q) || (k ? l.find(m => n(m.id).startsWith(k) || n(m.name).startsWith(k)) || l.find(m => n(m.id).includes(k) || n(m.name).includes(k)) : undefined); }
