// Quanto spazio occupa un testo nel terminale, e come mandarlo a capo senza rompere i colori.
const ANSI = /\x1b\[[0-9;]*m|\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, seg = new Intl.Segmenter("it", { granularity: "grapheme" });
/** Toglie i comandi per il terminale da un testo arrivato da fuori: un file o una pagina potrebbero contenerne di ostili. */
export const pulisci = (s: string) => s.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[PX^_][^\x1b]*(?:\x1b\\)?|.)?/g, "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");
export const nudo = (s: string) => s.replace(ANSI, "");
function larghezza(g: string): number {
  const c = g.codePointAt(0)!; if (c < 0x300) return 1; if (/^[\p{M}\u200b-\u200d\ufe00-\ufe0f]/u.test(g)) return 0; if (g.includes("\ufe0f") || /^\p{Emoji_Presentation}/u.test(g)) return 2;
  return c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf && c !== 0x303f) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6) || (c >= 0x20000 && c <= 0x3fffd)) ? 2 : 1;
}
const semplice = (s: string) => /^[\x20-\x7e\u00a0-\u02ff\u2010-\u2027\u2500-\u259f]*$/.test(s);
export const caratteri = (s: string): string[] => semplice(s) ? [...s] : [...seg.segment(s)].map(x => x.segment);
export const largh = (s: string): number => { s = nudo(s); if (semplice(s)) return s.length; let n = 0; for (const x of seg.segment(s)) n += larghezza(x.segment); return n; };
interface Atomo { x: string; w: number; sgr?: boolean }
function atomi(s: string): Atomo[] { const out: Atomo[] = []; let i = 0; for (const m of s.matchAll(ANSI)) { for (const g of caratteri(s.slice(i, m.index))) out.push({ x: g, w: larghezza(g) }); out.push({ x: m[0], w: 0, sgr: true }); i = m.index + m[0].length; } for (const g of caratteri(s.slice(i))) out.push({ x: g, w: larghezza(g) }); return out; }

/** Gli stili aperti in un certo punto, per riaprirli sulla riga dopo. */
class Stili {
  s = new Map<string, string>();
  segui(x: string) {
    if (x.startsWith("\x1b]8")) { const u = x.replace(/^\x1b\]8;[^;]*;/, "").replace(/(\x07|\x1b\\)$/, ""); u ? this.s.set("l", x) : this.s.delete("l"); return; }
    const c = x.slice(2, -1).split(";").map(Number); for (let i = 0; i < c.length; i++) {
      const n = c[i]; if (!n) this.s.clear(); else if (n === 38 || n === 48) { const k = c[i + 1] === 2 ? 5 : 3; this.s.set(n === 38 ? "f" : "b", `\x1b[${c.slice(i, i + k).join(";")}m`); i += k - 1; } else if (n === 39) this.s.delete("f"); else if (n === 49) this.s.delete("b"); else if (n === 22) { this.s.delete("1"); this.s.delete("2"); } else if (n > 22 && n < 30) this.s.delete(String(n - 20)); else if (n < 10) this.s.set(String(n), `\x1b[${n}m`);
    }
  }
  apri() { return [...this.s.values()].join(""); }
  chiudi() { return this.s.size ? (this.s.has("l") ? "\x1b]8;;\x1b\\" : "") + "\x1b[0m" : ""; }
}
/** Manda a capo fra le parole. rientro: spazio davanti alle righe dopo la prima. */
export function avvolgi(s: string, w: number, rientro = ""): string[] {
  const out: string[] = [], stili = new Stili(), rw = largh(rientro); w = Math.max(4, w);
  for (const pezzo of s.split("\n")) {
    if (!stili.s.size && !pezzo.includes("\x1b") && semplice(pezzo) && pezzo.length <= w - (out.length ? rw : 0)) { out.push((out.length ? rientro : "") + pezzo); continue; }
    let riga: Atomo[] = [], n = 0, sp = -1; const max = () => w - (out.length ? rw : 0);
    const manda = (r: Atomo[]) => { while (r.length && r.at(-1)!.x === " ") r.pop(); let x = (out.length ? rientro : "") + stili.apri(); for (const a of r) { x += a.x; if (a.sgr) stili.segui(a.x); } out.push(x + stili.chiudi()); };
    for (const a of atomi(pezzo)) {
      if (a.sgr) { riga.push(a); continue; }
      if (n + a.w > max()) {
        if (a.x === " ") { manda(riga); riga = []; n = 0; sp = -1; continue; }
        if (sp > 0) { const coda = riga.slice(sp); manda(riga.slice(0, sp)); riga = coda; } else { manda(riga); riga = []; } n = riga.reduce((k, x) => k + x.w, 0); sp = -1;
      }
      riga.push(a); n += a.w; if (a.x === " ") sp = riga.length;
    }
    manda(riga);
  } return out;
}
export function taglia(s: string, w: number): string {
  if (largh(s) <= w) return s; if (w < 1) return ""; let n = 0, out = ""; const stili = new Stili(); for (const a of atomi(s)) { if (a.sgr) { stili.segui(a.x); out += a.x; continue; } if (n + a.w > w - 1) break; out += a.x; n += a.w; } return out + "…" + stili.chiudi();
}
/** Taglia l'inizio: per i percorsi conta la fine. */
export const tagliaInizio = (s: string, w: number) => { if (largh(s) <= w) return s; const l = caratteri(s); let n = 1, i = l.length; while (i > 0 && n + larghezza(l[i - 1]) <= w) n += larghezza(l[--i]); return "…" + l.slice(i).join(""); };
export const riempi = (s: string, w: number) => s + " ".repeat(Math.max(0, w - largh(s)));
/** Due testi alle estremità della stessa riga. Se non c'è posto, si accorcia il primo. */
export const aiLati = (a: string, b: string, w: number) => { const n = largh(b); if (n + 6 > w) return taglia(a, w); a = taglia(a, w - n - 2); return a + " ".repeat(Math.max(1, w - largh(a) - n)) + b; };
