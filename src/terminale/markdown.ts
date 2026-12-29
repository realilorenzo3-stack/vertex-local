// Markdown nel terminale, mentre arriva. Ogni riga finita passa nello storico del terminale e non si ridisegna più; resta viva solo quella in corso.
// @ts-ignore: la libreria non ha i tipi
import hljs from "@highlightjs/cdn-assets/es/highlight.min.js";
import { barrato, collegamenti, corsivo, forte, link, sotto, t, type Tinta } from "./colori.ts";
import { avvolgi, largh, riempi } from "./larghezza.ts";

const STILI: [RegExp, Tinta | "corsivo"][] = [[/comment|quote/, "tenue"], [/string|regexp|addition|attr\b|template/, "verde"], [/keyword|built_in|type|selector-tag|literal|meta/, "celeste"], [/number|symbol|bullet/, "ambra"], [/title|section|name/, "ghiaccio"], [/variable|params|property|attribute/, "codice"], [/deletion/, "rosso"]];
const ENT: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"', "&#x27;": "'" };
/** Codice colorato, riga per riga. */
export function evidenzia(codice: string, lingua: string): string[] {
  if (!lingua || !hljs.getLanguage(lingua)) return codice.split("\n"); let html; try { html = hljs.highlight(codice, { language: lingua, ignoreIllegals: true }).value as string; } catch { return codice.split("\n"); }
  const pila: string[] = [], tinta = (s: string) => { for (let i = pila.length - 1; i >= 0; i--) { const k = STILI.find(([re]) => re.test(pila[i])); if (k) return t(k[1] as Tinta, s); } return s; }; let out = "";
  for (const m of html.matchAll(/<span class="([^"]*)">|<\/span>|([^<]+)/g)) if (m[2] !== undefined) out += m[2].replace(/&(?:lt|gt|amp|quot|#x27);/g, e => ENT[e]).split("\n").map(x => tinta(x)).join("\n"); else if (m[1] !== undefined) pila.push(m[1]); else pila.pop();
  return out.split("\n");
}
/** Grassetto, corsivo, codice e collegamenti dentro una riga. */
export function dentro(s: string): string {
  const messi: string[] = [], metti = (x: string) => `\ue000${messi.push(x) - 1}\ue001`;
  s = s.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (_, _a, x) => metti(t("codice", x.replace(/^ (.*) $/, "$1"))));
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, (_, x) => metti(x)).replace(/!?\[([^\]\n]+)\]\((?:<([^>\n]+)>|([^)\s]+))(?:\s+"[^"]*")?\)/g, (_, x, a, b) => { const u = a || b; return metti(/^https?:/.test(u) ? link(u, sotto(t("celeste", x))) + (x === u || collegamenti ? "" : t("tenue", ` (${u})`)) : t("celeste", x)); });
  s = s.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, (_, _a, x) => forte(x)).replace(/~~(?=\S)([\s\S]*?\S)~~/g, (_, x) => barrato(x)).replace(/(?<![\w*])\*(?=[^\s*])([^*]*?[^\s*])\*(?![\w*])/g, (_, x) => corsivo(x)).replace(/(?<![\w_])_(?=[^\s_])([^_]*?[^\s_])_(?![\w_])/g, (_, x) => corsivo(x)).replace(/<br\s*\/?>/gi, "\n");
  for (let i = 0; i < 3 && s.includes("\ue000"); i++) s = s.replace(/\ue000(\d+)\ue001/g, (_, n) => messi[+n]); return s;
}

const celle = (r: string) => { const l = r.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/); return l.map(x => x.trim().replaceAll("\\|", "|")); };
const divide = (r: string) => /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/.test(r) && r.includes("-") && r.includes("|");
function tabella(righe: string[], w: number): string[] {
  const [testa, sep, ...corpo] = righe.map(celle), n = testa.length, verso = Array.from({ length: n }, (_, i) => /^:-+:$/.test(sep[i] || "") ? 1 : /-:$/.test(sep[i] || "") ? 2 : 0), tutte = [testa.map(x => forte(dentro(x))), ...corpo.map(r => Array.from({ length: n }, (_, i) => dentro(r[i] || "")))];
  const largo = Array.from({ length: n }, (_, i) => Math.max(3, ...tutte.map(r => Math.max(...r[i].split("\n").map(largh))))), minimo = Array.from({ length: n }, (_, i) => Math.min(largo[i], Math.max(6, ...tutte.map(r => Math.max(...r[i].split(/\s/).map(largh)))))), posto = w - 3 * (n - 1);
  // Se non ci sta, si stringono le colonne più larghe, senza scendere sotto la parola più lunga finché si può.
  for (const base of [minimo, minimo.map(() => 4)]) while (largo.reduce((a, b) => a + b, 0) > posto) { let k = -1; for (let i = 0; i < n; i++) if (largo[i] > base[i] && (k < 0 || largo[i] > largo[k])) k = i; if (k < 0) break; largo[k]--; }
  const out: string[] = [], riga = (r: string[]) => { const c = r.map((x, i) => avvolgi(x, largo[i])), h = Math.max(...c.map(x => x.length)); for (let y = 0; y < h; y++) out.push(c.map((x, i) => { const s = x[y] || "", v = largo[i] - largh(s), prima = verso[i] === 2 ? v : verso[i] === 1 ? v >> 1 : 0; return " ".repeat(Math.max(0, prima)) + riempi(s, largo[i] - Math.max(0, prima)); }).join(t("linea", " │ ")).trimEnd()); };
  riga(tutte[0]); out.push(t("linea", largo.map(x => "─".repeat(x)).join("─┼─"))); const alte = tutte.slice(1).some(r => r.some((x, i) => largh(x) > largo[i])); tutte.slice(1).forEach((r, i) => { if (alte && i) out.push(t("linea", largo.map(x => "┄".repeat(x)).join("┄┼┄"))); riga(r); }); return out;
}

export class Testo {
  private riga = ""; private codice?: { segno: string; lingua: string; rientro: number; righe: string[] }; private tab: string[] = []; private vuota = true; private larga: () => number;
  constructor(larga: () => number) { this.larga = larga; }
  /** Aggiunge un pezzo e restituisce le righe finite. */
  scrivi(x: string): string[] { this.riga += x; const l = this.riga.split("\n"); this.riga = l.pop()!; return l.flatMap(r => this.finita(r)); }
  /** La parte ancora in corso. */
  vivo(): string[] {
    const w = this.larga(); if (this.codice) return this.riga && !new RegExp("^\\s*" + this.codice.segno[0]).test(this.riga) ? this.rigaCodice([...this.codice.righe, this.riga]) : [];
    const l = [...this.tab, ...(this.riga ? [this.riga] : [])]; if (this.tab.length) return this.tab.length > 1 && divide(this.tab[1]) ? tabella(l, w) : l.flatMap(r => this.blocco(r)); return this.riga.trim() && !/^\s*(`{1,3}|~{2,3})\w*$/.test(this.riga) ? this.blocco(this.riga) : [];
  }
  fine(): string[] { const out = this.riga ? this.finita(this.riga) : []; this.riga = ""; out.push(...this.chiudiTab()); this.codice = undefined; while (out.length && !out.at(-1)) out.pop(); return out; }
  private chiudiTab(): string[] { const l = this.tab; this.tab = []; return !l.length ? [] : l.length > 1 && divide(l[1]) ? tabella(l, this.larga()) : l.flatMap(r => this.blocco(r)); }
  private rigaCodice(righe: string[]): string[] {
    // Si colora l'ultimo tratto, non solo la riga: così commenti e testi su più righe restano giusti.
    const c = this.codice!, da = Math.max(0, righe.length - 150), x = evidenzia(righe.slice(da).join("\n"), c.lingua).at(-1)!; return avvolgi(x, this.larga() - 2).map(r => "  " + r);
  }
  private finita(r: string): string[] {
    const c = this.codice; if (c) {
      if (new RegExp(`^\\s*${c.segno[0]}{${c.segno.length},}\\s*$`).test(r)) { this.codice = undefined; this.vuota = true; return [""]; } c.righe.push(r.slice(Math.min(c.rientro, /^ */.exec(r)![0].length))); return this.rigaCodice(c.righe);
    }
    const f = /^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(r); if (f) { const prima = this.chiudiTab(); this.codice = { segno: f[2], lingua: f[3].toLowerCase(), rientro: f[1].length, righe: [] }; const out = [...prima, ...(this.vuota ? [] : [""]), ...(f[3] ? [t("tenue", "  " + f[3])] : [])]; this.vuota = false; return out; }
    if (/^\s*\|.*\|/.test(r) || (this.tab.length && r.includes("|")) || (/\S\s\|\s\S/.test(r) && !/`[^`]*\|[^`]*`/.test(r))) { this.tab.push(r); if (this.tab.length === 2 && !divide(this.tab[1])) return this.chiudiTab(); return []; }
    const prima = this.chiudiTab(); if (prima.length) this.vuota = false; if (!r.trim()) { if (this.vuota) return prima; this.vuota = true; return [...prima, ""]; } const titolo = /^#{1,6}\s/.test(r) && !this.vuota ? [""] : []; this.vuota = false; return [...prima, ...titolo, ...this.blocco(r)];
  }
  private blocco(r: string): string[] {
    const w = this.larga(); let m; if ((m = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(r))) return avvolgi(m[1].length < 3 ? forte(t("celeste", dentro(m[2]))) : forte(t("ghiaccio", dentro(m[2]))), w);
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(r)) return [t("linea", "─".repeat(Math.min(w, 40)))];
    if ((m = /^\s*((?:>\s?)+)(.*)$/.exec(r))) return avvolgi(t("tenue", dentro(m[2])), w - 2).map(x => t("profondo", "│ ") + x);
    if ((m = /^(\s*)([-*+]|\d{1,4}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(r))) { const n = " ".repeat(Math.min(12, m[1].length)), segno = m[3] !== undefined ? (m[3] === " " ? t("tenue", "☐") : t("verde", "☑")) : /\d/.test(m[2]) ? t("celeste", m[2]) : t("celeste", m[1].length > 1 ? "◦" : "•"), k = n.length + largh(segno) + 1; return avvolgi(dentro(m[4]), w - k).map((x, i) => (i ? " ".repeat(k) : n + segno + " ") + x); }
    return avvolgi(dentro(r.trimEnd()), w);
  }
}
