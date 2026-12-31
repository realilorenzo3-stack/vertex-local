// Una domanda, una risposta, e si esce: per gli script e per concatenare comandi. La risposta va su stdout, l'avanzamento su stderr.
import path from "node:path";
import fs from "node:fs";
import { api, collega, mio, segui } from "../canale.ts";
// @ts-ignore: file condiviso con il browser
import { argText, nomeStrumento, num, trovaModello } from "../../ui/parole.js";
import { impostaLingua, lingua, tr } from "../lingua.ts";
import { pulisci, taglia } from "./larghezza.ts";
import { valore } from "./nomi.ts";

export interface Richiesta { testo: string; cartella?: string; web?: boolean; modello?: string; agente?: string; ragionamento?: string; conferme?: string; file?: string[]; json?: boolean }
/** Ciò che si scrive con --json lo leggono dei programmi: resta uguale in tutte le lingue. */
const fisso = (f: () => string): string => { const l = process.env.VERTEX_LINGUA || lingua(); impostaLingua("it"); try { return f(); } finally { impostaLingua(l); } };
export async function stampa(o: Richiesta): Promise<void> {
  let testo = o.testo; if (!process.stdin.isTTY) { let b = ""; process.stdin.setEncoding("utf8");
    // Uno script può lasciare l'ingresso aperto senza mandare nulla: si aspetta (un comando lento è normale), ma dicendolo.
    const avviso = setTimeout(() => process.stderr.write(tr`Aspetto il testo dall'altro comando. Se non deve arrivare nulla, aggiungi: < ${process.platform === "win32" ? "NUL" : "/dev/null"}` + "\n"), 3000); for await (const d of process.stdin) { clearTimeout(avviso); b += d; } clearTimeout(avviso); if (b.trim()) testo = testo ? `${testo}\n\n${b.trim()}` : b.trim(); } if (!testo.trim() && !o.file?.length) throw new Error(tr('Scrivi la domanda: vertex -p "domanda"'));
  const st = await collega(), err = process.stderr, vivo = !!err.isTTY && !o.json, dì = (x: string) => { if (vivo) err.write("\r\x1b[2K" + (x ? "\x1b[2m" + taglia(pulisci(x), (err.columns || 80) - 1) + "\x1b[22m" : "")); }, model = o.modello ? trovaModello(st.models, o.modello)?.id : undefined; if (o.modello && !model) throw new Error(tr`Modello non trovato: ${o.modello}`);
  const auto = ({ chiedi: 0, file: 1, mai: 2, piano: 3 } as any)[valore("conferme", o.conferme || "chiedi")]; if (auto === undefined) throw new Error(tr("--conferme: chiedi, file, piano o mai")); const c = await api("POST", "chats", { workspace: o.cartella ? path.resolve(o.cartella) : "", web: !!o.web, model, agent: o.agente || "", effort: o.ragionamento && valore("ragionamento", o.ragionamento), auto }), docs: string[] = [], images: string[] = [];
  for (const f of o.file || []) { const r = await api("POST", `chats/${c.id}/files?name=${encodeURIComponent(path.basename(f))}`, fs.readFileSync(f)); if (r.immagini) images.push(...r.immagini.map((i: any) => i.image)); else r.image ? images.push(r.image) : docs.push(r.id); if (r.avviso) err.write(pulisci(r.avviso) + "\n"); }
  let parte = "", tutto = "", fine: any, guasto = ""; const negati: string[] = [], avvisi: string[] = []; let soloFile = true; process.once("SIGINT", () => { void api("POST", `chats/${c.id}/stop`).catch(() => {}); });
  await segui("POST", `chats/${c.id}/send`, { text: testo, docs, images }, e => {
    if (e.t === "stato") dì(e.x); else if (e.t === "leggo") dì(tr`Legge ${num(e.d)} di ${num(e.n)} token`); else if (e.t === "ritira") parte = ""; else if (e.t === "strumento") { parte = ""; dì(`${nomeStrumento(e.name)} ${argText(e.name, e.args)}`); } else if (e.t === "testo") { parte += e.x; if (!o.json && !o.cartella && !o.web && !o.agente) { dì(""); process.stdout.write(process.stdout.isTTY ? pulisci(e.x) : e.x); tutto += e.x; } }
    // Senza nessuno davanti non si può chiedere: ciò che non è già permesso viene rifiutato.
    else if (e.t === "avviso") avvisi.push(e.x); else if (e.t === "conferma") { if (e.ext || !["edit", "write"].includes(e.name)) soloFile = false; const che = () => `${nomeStrumento(e.name)} ${argText(e.name, e.args)}`; negati.push(o.json ? fisso(che) : che()); void api("POST", "approve/" + e.key, { ok: false }); } else if (e.t === "errore") guasto = e.x; else if (e.t === "fine") fine = e;
  }); dì(""); if (fine?.nulla) { const che = () => tr("Nessun file è cambiato, anche se il modello dice altro."); avvisi.push(o.json ? fisso(che) : che()); };
  if (o.json) process.stdout.write(JSON.stringify({ chat: c.id, testo: parte.trim(), file: fine?.files || [], token: fine?.stats ? { letti: fine.stats.evaluated, riusati: fine.stats.cached, scritti: fine.stats.output, alSecondo: Math.round(fine.stats.tgSpeed) } : undefined, rifiutati: negati.length ? negati : undefined, avvisi: avvisi.length ? avvisi : undefined, errore: guasto || undefined }) + "\n"); else process.stdout.write(tutto ? tutto.endsWith("\n") ? "" : "\n" : (process.stdout.isTTY ? pulisci(parte) : parte).trim() + "\n");
  if (!o.json && avvisi.length) err.write(pulisci(avvisi.join("\n")) + "\n");
  if (!o.json && negati.length) err.write(pulisci(tr`Rifiutati perché serviva una conferma: ${negati.join("; ")}.` + " " + (soloFile ? tr("Con --conferme file li permetti.") : tr("Li permette solo --conferme mai, che non chiede più nulla."))) + "\n"); if (guasto) { if (!o.json) err.write(guasto + "\n"); process.exitCode = 1; }
  if (mio) await (await import("../server.ts")).close();
}
