// I pezzi che si vedono nel terminale. Solo funzioni: ricevono dati, restituiscono righe.
// @ts-ignore: file condiviso con il browser
import { CONFERME, PARTI, argText, durata, nomeStrumento, num } from "../../ui/parole.js";
import { cime, f, forte, t, type Tinta } from "./colori.ts";
import { evidenzia } from "./markdown.ts";
import { aiLati, avvolgi, largh, riempi, taglia, tagliaInizio } from "./larghezza.ts";
import type { Riga } from "../edit.ts";
import { decFisso, tr } from "../lingua.ts";

export const RIENTRO = "  ", FILI = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";
const COLORI: Record<string, Tinta> = { system: "p1", tools: "p2", summary: "p5", docs: "p3", history: "p4" };
export interface Uso { ctx: number; limit: number; system: number; tools: number; summary: number; docs: number; history: number; total: number }

/** La barra del contesto: ogni colore è una parte. */
export function barra(u: Uso | null, w: number): string {
  if (!u) return t("linea", "─".repeat(w)); const piene = Math.min(w, Math.max(u.total ? 1 : 0, Math.round(u.total / u.ctx * w))), parti = PARTI.map(([k]: string[]) => ({ k, n: (u as any)[k] || 0 })).filter((x: any) => x.n), out: string[] = []; let fatte = 0, somma = 0;
  for (const p of parti) { somma += p.n; const fino = Math.round(somma / u.total * piene), n = Math.max(0, fino - fatte); if (n) out.push(t(COLORI[p.k], "━".repeat(n))); fatte += n; } return out.join("") + t("linea", "─".repeat(Math.max(0, w - fatte)));
}
export const avanzamento = (fatto: number, totale: number, w: number) => { const n = Math.round(Math.min(1, fatto / Math.max(1, totale)) * w); return t("celeste", "━".repeat(n)) + t("linea", "─".repeat(w - n)); };

export function benvenuto(w: number, o: { nome: string; versione: string; modello: string; righe: string[] }): string[] {
  const lato = w >= 76 ? cime(34) : [], dx = [forte(t("ghiaccio", o.nome)) + t("tenue", "  " + o.versione), t("celeste", o.modello), ...o.righe.map(x => t("tenue", x))], posto = w - (lato.length ? 38 : 2);
  const righe = dx.map(x => taglia(x, posto)); if (!lato.length) return ["", ...righe.map(x => RIENTRO + x), ""]; const su = Math.max(0, lato.length - righe.length - (righe.length < lato.length ? 0 : 0)); return ["", ...lato.map((r, i) => riempi(r, 36) + "  " + (righe[i - su] || "")), t("linea", "─".repeat(w)), ""];
}
/** Il messaggio dell'utente, su una fascia di sfondo. */
export function utente(testo: string, w: number, note: string[] = []): string[] {
  const l = avvolgi(testo || tr("(solo allegati)"), w - 4), n = w; return ["", ...l.map((r, i) => f("utente", riempi((i ? "   " : t("celeste", " › ")) + r, n))), ...note.map(x => t("tenue", "   " + taglia(x, w - 4))), ""];
}
export function strumento(nome: string, args: any, w: number, esito = "", stato: "ok" | "errore" | "attesa" = "ok", spazio = "", et: string = nomeStrumento(nome)): string {
  const punto = stato === "errore" ? t("rosso", "●") : stato === "attesa" ? t("tenue", "○") : t("celeste", "●"), posto = w - largh(spazio) - largh(et) - 4 - (esito && stato !== "errore" ? largh(esito) + 2 : 0), a = argText(nome, args), arg = nome === "read" || nome === "edit" || nome === "write" ? tagliaInizio(a, Math.max(8, posto)) : taglia(a, Math.max(8, posto));
  return aiLati(`${spazio}${punto} ${et} ${t("codice", arg)}`, esito && stato !== "errore" ? t("tenue", esito) : "", w);
}
const LINGUE: Record<string, string> = { ts: "typescript", tsx: "typescript", js: "javascript", mjs: "javascript", jsx: "javascript", py: "python", rs: "rust", cs: "csharp", md: "markdown", yml: "yaml", sh: "bash", ps1: "powershell", h: "cpp", html: "xml", vue: "xml", svg: "xml", kt: "kotlin", rb: "ruby" };
export const linguaDi = (p: string) => { const e = p.split(".").pop()?.toLowerCase() || ""; return LINGUE[e] || e; };
/** Differenze, con i numeri di riga. numeri = false quando non si conosce la posizione nel file. */
export function differenze(r: Riga[], file: string, w: number, massime = 40, numeri = true): string[] {
  const largo = numeri ? String(Math.max(1, ...r.map(x => x.n))).length : 0, posto = w - largo - 5, vive = r.slice(0, massime), colorate = evidenzia(vive.map(x => x.x.replace(/\t/g, "  ").slice(0, 400)).join("\n"), linguaDi(file));
  const out = vive.map((x, i) => { if (x.t === "…") return t("linea", RIENTRO + " ".repeat(largo) + " ⋮"); const n = numeri ? t("tenue", String(x.n).padStart(largo)) + " " : "", s = taglia(colorate[i] || "", posto); return RIENTRO + (x.t === " " ? `${n}  ${s}` : f(x.t === "+" ? "piu" : "meno", riempi(`${n}${t(x.t === "+" ? "verde" : "rosso", x.t === "+" ? "+" : "−")} ${s}`, w - 2))); });
  if (r.length > massime) out.push(t("tenue", RIENTRO + " ".repeat(largo) + " " + tr`altre ${num(r.length - massime)} righe`)); return out;
}
export const conto = (add: number, del: number) => `${t("verde", "+" + add)} ${t("rosso", "−" + del)}`;
/** Ultime righe di un esito, rientrate. */
export function coda(x: string, w: number, n: number, tinta: Tinta = "tenue"): string[] { const l = x.trim().split("\n").filter((r, i, a) => r.trim() || a[i - 1]?.trim()), v = l.slice(-n); return [...(l.length > n ? [t("linea", `${RIENTRO}│ `) + t("tenue", tr`altre ${num(l.length - n)} righe sopra`)] : []), ...v.map(r => t("linea", RIENTRO + "│ ") + t(tinta, taglia(r.replace(/\t/g, "  "), w - 5)))]; }

export function pie(s: any, w: number): string {
  if (!s) return ""; const p = s.blind ? [tr`${num(s.prompt)} nel contesto`] : [tr`${num(s.evaluated)} letti`, ...(s.cached ? [tr`${num(s.cached)} riusati`] : [])]; return t("tenue", taglia(RIENTRO + [...p, tr`${num(s.output)} scritti a ${Math.round(s.tgSpeed || 0)}/s`, durata(s.totalMs || 0)].join(" · "), w));
}
/** Che cosa occupa il contesto, parte per parte. */
export function contesto(u: Uso | null, w: number): string[] {
  if (!u) return [t("tenue", RIENTRO + tr("Il contesto si calcola quando il modello è in memoria."))]; const l = Math.min(36, w - 40), max = Math.max(...PARTI.map(([k]: string[]) => (u as any)[k] || 0), 1);
  return ["", RIENTRO + forte(tr("Contesto")) + t("tenue", "  " + tr`${num(u.total)} di ${num(u.ctx)} token, ${decFisso(u.total / u.ctx * 100, u.total / u.ctx < .1 ? 1 : 0)}%`), "", RIENTRO + barra(u, Math.min(w - 4, 72)), "",
    ...PARTI.filter(([k]: string[]) => (u as any)[k]).map(([k, n]: string[]) => `${RIENTRO}${t(COLORI[k], "■")} ${riempi(tr(n), 14)}${num((u as any)[k]).padStart(8)}  ${l > 6 ? t(COLORI[k], "━".repeat(Math.max(1, Math.round((u as any)[k] / max * l)))) : ""}`), `${RIENTRO}${t("linea", "□")} ${riempi(tr("Liberi"), 14)}${num(Math.max(0, u.ctx - u.total)).padStart(8)}`, "", t("tenue", RIENTRO + tr`Oltre ${num(u.limit)} si libera spazio da solo: prima i testi già usati, poi un riassunto.`), ""];
}

/** Riquadro con gli angoli tondi. */
export function riquadro(righe: string[], w: number, tinta: Tinta = "linea", titolo = ""): string[] {
  const n = w - 2, testa = titolo ? `─ ${titolo} ` : ""; return [t(tinta, "╭") + (testa ? t(tinta, "─ ") + forte(titolo) + " " : "") + t(tinta, "─".repeat(Math.max(0, n - largh(testa))) + "╮"), ...righe.map(r => t(tinta, "│") + riempi(taglia(" " + r, n), n) + t(tinta, "│")), t(tinta, "╰" + "─".repeat(n) + "╯")];
}
export interface Voce { id: string; nome: string; nota?: string; destra?: string; gruppo?: string; acceso?: boolean; dati?: any }
/** Elenco di voci: quella scelta è in evidenza, le altre scorrono. */
export function elenco(voci: Voce[], i: number, w: number, massime: number, vuoto = tr("Nessun risultato")): string[] {
  if (!voci.length) return [t("tenue", RIENTRO + vuoto)]; const da = Math.max(0, Math.min(voci.length - massime, i - Math.floor(massime / 2))), vive = voci.slice(da, da + massime), largo = Math.min(Math.max(...vive.map(v => largh(v.nome))), Math.floor(w * .5)), out: string[] = []; let g = da ? voci[da - 1].gruppo : undefined;
  vive.forEach((v, k) => { if (v.gruppo && v.gruppo !== g) out.push(t("tenue", RIENTRO + v.gruppo)); g = v.gruppo; const su = da + k === i, segno = v.acceso === undefined ? "" : v.acceso ? t("verde", "● ") : t("linea", "○ "), nome = riempi(taglia(v.nome, largo), largo), riga = `${su ? t("celeste", "❯ ") : "  "}${segno}${su ? forte(t("ghiaccio", nome)) : nome}  ${t("tenue", v.nota || "")}`; const r = aiLati(riga, v.destra ? t("tenue", v.destra) : "", w); out.push(su ? f("utente", riempi(r, w)) : r); });
  const sotto = voci.length - da - vive.length; if (da || sotto) out.push(t("linea", RIENTRO + [da ? tr`${da} sopra` : "", sotto ? tr`${sotto} sotto` : ""].filter(Boolean).join(", "))); return out;
}
export const modo = (auto: number) => CONFERME.find((x: any) => x.v === auto) || CONFERME[0];
export const tintaModo = (auto: number): Tinta => auto === 2 ? "ambra" : auto === 3 ? "viola" : auto === 1 ? "celeste" : "linea";
