// Memoria senza perdite: ciò che esce dalla finestra resta in archivio e torna quando serve.
//  - recall: il modello lo richiede per numero o per parole
//  - richiamo automatico: a ogni messaggio l'archivio viene confrontato con la domanda
//  - lettura completa: i documenti più grandi della finestra si leggono tutti, a tappe, tenendo solo gli appunti
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Engine } from "./engine.ts";
import { store, type Chat, type Doc, type Row } from "./store.ts";
import { metaOf, PENSA } from "./context.ts";
import { chunk, numeriPagina, rank, terms, type Chunk } from "./docs.ts";
import { existing } from "./tools.ts";
import { projectFiles } from "./search.ts";
import { pm } from "./lingua.ts";

export interface Piece { id: number; label: string; text: string; live: boolean }
const NAME = (): Record<string, string> => ({ read: pm("file"), search: pm("ricerca"), list: pm("elenco"), run: pm("comando"), web_read: pm("pagina"), web_search: pm("ricerca web"), edit: pm("modifica"), write: pm("scrittura"), explore: pm("esplorazione"), delegate: pm("lavoro affidato") });
export const labelOf = (r: Row) => { const a = metaOf(r).args || {}; return `${NAME()[r.name] || r.name} ${String(a.path ?? a.command ?? a.url ?? a.regex ?? a.query ?? a.question ?? a.pattern ?? a.task ?? "").slice(0, 90)}`.trim(); };
/** Tutto ciò che la chat ha visto e che il modello non ha più davanti. live = può essere cambiato nel frattempo, conviene rileggerlo. */
export function archive(chat: Chat): Piece[] {
  const out: Piece[] = [];
  for (const r of [...store.rows(chat.id), ...store.side(chat.id)]) {
    const gone = r.id < chat.keepFrom || !!r.side || !!metaOf(r).elided; if (!gone || !r.content) continue;
    if (r.role === "tool") { if (r.name !== "recall" && !metaOf(r).error) out.push({ id: r.id, label: labelOf(r), text: r.content, live: ["read", "search", "list"].includes(r.name) }); }
    else if (!r.side && r.id < chat.keepFrom) out.push({ id: r.id, label: r.role === "user" ? pm("messaggio dell'utente") : pm("tua risposta"), text: r.content, live: false });
  }
  return out;
}
const pieces = (a: Piece[], size = 700) => a.flatMap(p => chunk(p.text, size).map(c => ({ p, text: c.text })));

export function recall(chat: Chat, id: number | undefined, query: string | undefined, maxChars: number): string {
  if (id) { const r = store.row(chat.id, id); if (!r) throw new Error(pm`niente in archivio con id ${id}`); return `[${labelOf(r)}]\n${r.content}`; }
  const all = pieces(archive(chat)), got = rank(all.map((x, i): Chunk => ({ i, text: x.p.label + "\n" + x.text })), query!); let out = "";
  for (const { c } of got) { const t = `[id ${all[c.i].p.id}, ${all[c.i].p.label}]\n${all[c.i].text}\n\n`; if (out.length + t.length > maxChars) break; out += t; }
  return out.trim() || pm("niente in archivio su questo");
}
/** Richiamo automatico, prudente: solo se la domanda corrisponde davvero, e mai per file che possono essere cambiati. */
export function autoRecall(chat: Chat, text: string, maxChars: number, already: Set<number>): { text: string; ids: number[] } {
  const none = { text: "", ids: [] as number[] }, q = [...new Set(terms(text))]; if (q.length < 2 || text.length > 1500) return none;
  const all = pieces(archive(chat).filter(p => !p.live && !already.has(p.id))); if (!all.length) return none;
  const bag = all.map(x => new Set(terms(x.text))), df = new Map(q.map(w => [w, bag.filter(b => b.has(w)).length])), 
    // Una parola mai comparsa nell'archivio pesa meno: di solito fa parte della domanda, non dell'argomento.
    idf = (w: string) => Math.log(1 + (all.length + 1) / (df.get(w)! + 0.5)) * (df.get(w) ? 1 : 0.4), sum = q.reduce((s, w) => s + idf(w), 0);
  const parts: string[] = [], ids: number[] = []; let used = 0;
  for (const { c } of rank(all.map((x, i) => ({ i, text: x.text })), text).slice(0, 4)) {
    const hit = q.filter(w => bag[c.i].has(w)); if (hit.length < 2 || hit.reduce((s, w) => s + idf(w), 0) < sum * 0.5) continue;
    const { p, text: t } = all[c.i]; if (used + t.length > maxChars) break; used += t.length; parts.push(`[${p.label}] ${t}`); ids.push(p.id);
  }
  return parts.length ? { text: pm`<ricordi>\n${parts.join("\n")}\n</ricordi>\n(Brani di questa chat tornati utili per la domanda.)`, ids: [...new Set(ids)] } : none;
}

const FILE = "(?:[\\w@.()-]+[\\\\/])*[\\w@-][\\w@.()-]*\\.[A-Za-z]\\w{0,7}", ROWS = "rig(?:a|he)|lines?|L", SPAN = "(\\d+)(?:\\s*[-–]\\s*(\\d+))?";
// "src/a.ts:12", "a.ts (righe 3-5)", "a.ts riga 7", e "riga 9" riferito all'ultimo file nominato.
const REF = new RegExp(`(${FILE})(?:[\`*]*(?:\\s*[:(]\\s*(?:${ROWS})?|,?\\s*(?:all[ae] )?(?:${ROWS}))\\s*${SPAN})?|\\b(?:rig(?:a|he)|lines?)\\s+${SPAN}`, "gi");
/** Controlla i riferimenti file:riga negli appunti del modello e allega le righe vere: i fatti sono suoi, le citazioni no. */
export function cite(root: string, notes: string, maxChars = 2600): { text: string; ok: number; bad: number } {
  if (!root) return { text: notes, ok: 0, bad: 0 }; const seen = new Set<string>(), lines: string[] = [], wrong: string[] = []; let used = 0, ok = 0, last = "", names: Set<string> | undefined;
  for (const m of notes.matchAll(REF)) {
    if (m[1]?.startsWith("(") && !m[1].includes(")")) m[1] = m[1].slice(1);
    if (m[1] && !m[2]) { names ??= new Set(projectFiles(root).map(f => path.basename(f).toLowerCase())); if (names.has(path.basename(m[1].replaceAll("\\", "/")).toLowerCase())) last = m[1]; continue; }
    if (m[1]) last = m[1]; else if (!last) continue;
    const from = +(m[2] || m[4]), to = Math.min(+(m[3] || m[5] || from), from + 11), key = last + from; if (seen.has(key) || !from) continue; seen.add(key);
    try {
      const { full, rel } = existing(root, last); if (fs.statSync(full).size > 3e6) continue; const l = fs.readFileSync(full, "utf8").split(/\r?\n/); if (from > l.length) { wrong.push(m[0]); continue; } ok++;
      const t = l.slice(from - 1, to).map((x, i) => `${rel}:${from + i}: ${x.slice(0, 200)}`).join("\n"); if (used + t.length > maxChars) continue; used += t.length; lines.push(t);
    } catch { wrong.push(m[0]); }
  }
  return { ok, bad: wrong.length, text: notes + (lines.length ? pm`\n\nRighe citate, copiate dai file:\n${lines.join("\n")}` : "") + (wrong.length ? pm`\n\nRiferimenti inesistenti, da ignorare: ${[...new Set(wrong)].slice(0, 6).join(", ")}` : "") };
}

// ---- lettura completa ----
export const WANTS_ALL = /\b(riassum\w*|riassunto|sintesi|sintetizza\w*|panoramica|di (?:che )?cosa (?:parla|tratta)|summar\w*|overview|tutt[oaie] (?:il|la|i|le|gli) \w+|leggi(?:lo|la)? (?:per intero|tutto)|elenca tutt\w+|quant[ie] volte|what (?:is )?(?:it|this|that|the \w+) (?:is )?about|(?:whole|entire) \w+|all (?:of )?the \w+|read (?:it |this |that )?(?:all|in full)|list (?:all|every)|how many times)\b/i;
export interface Plan { parts: string[]; todo: number; seconds: number }
// Il numero nella chiave cambia quando cambia il modo di prendere gli appunti: quelli vecchi non si riusano.
const PART = 3500, NOTES = 220, keyOf = (model: string, t: string) => crypto.createHash("sha256").update("2|" + model + "|" + t).digest("hex").slice(0, 32);
export function planWhole(engine: Pick<Engine, "ctx" | "speed"> & { model?: { id: string } }, d: Doc): Plan {
  const size = Math.floor(Math.min(PART, engine.ctx * 0.45) * d.text.length / Math.max(1, d.tokens)), parts: string[] = []; let cur = "";
  for (const c of chunk(d.text, 1200)) { if (cur && cur.length + c.text.length > size) { parts.push(cur); cur = ""; } cur += c.text + "\n"; } if (cur) parts.push(cur);
  const todo = parts.filter(p => store.note(keyOf(engine.model?.id || "", p)) === undefined).length;
  return { parts, todo, seconds: todo * (PART / (engine.speed.read || 500) + NOTES * 0.8 / (engine.speed.write || 25)) };
}
/** Legge ogni parte e ne tiene gli appunti. Se gli appunti superano lo spazio, li condensa allo stesso modo. */
export async function readWhole(engine: Engine, d: Doc, budget: number, onPart: (k: number, n: number) => void, signal?: AbortSignal): Promise<string> {
  let parts = planWhole(engine, d).parts;
  for (let round = 0; ; round++) {
    const notes: string[] = [];
    for (const [i, p] of parts.entries()) {
      const key = keyOf(engine.model!.id, p); let n = store.note(key);
      if (n === undefined) {
        onPart(i + 1, parts.length);
        const r = await engine.generate({ messages: [{ role: "system", content: pm("Prendi appunti fedeli da un testo.") }, { role: "user", content: pm`<testo>\n${numeriPagina(p)}\n</testo>\n\nScrivi gli appunti di questa parte: fatti, numeri, nomi, date, conclusioni. Massimo 120 parole, nella lingua del testo. Solo gli appunti, senza introduzione.` }], effort: "minimo", pensa: PENSA, maxTokens: NOTES + 260 + PENSA, temperature: 0.3, signal });
        n = r.content.trim(); if (n.length < 15) n = p.slice(0, 500); store.setNote(key, n, d.chat);
      }
      notes.push(n);
    }
    const text = notes.map((n, i) => pm`[parte ${i + 1} di ${parts.length}]\n${n}`).join("\n\n"), size = await engine.count(text);
    if (size <= budget || parts.length < 2 || round > 2) return size <= budget ? text : text.slice(0, Math.floor(text.length * budget / size));
    const next: string[] = []; let cur = ""; for (const n of notes) { if (cur && cur.length + n.length > 9000) { next.push(cur); cur = ""; } cur += n + "\n\n"; } if (cur) next.push(cur); if (next.length >= parts.length) return text.slice(0, Math.floor(text.length * budget / size)); parts = next;
  }
}
