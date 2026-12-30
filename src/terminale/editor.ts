// La casella in cui si scrive: più righe, storico, testi incollati lunghi mostrati come etichetta.
import { tr } from "../lingua.ts";
import { t } from "./colori.ts";
import { caratteri, largh } from "./larghezza.ts";
import type { Tasto } from "./tasti.ts";

const LUNGO = 900, RIGHE = 9, BASE = 0xe100; // un incolla lungo occupa un solo carattere speciale nel testo, e si scioglie all'invio
export class Editor {
  testo = ""; pos = 0; private blocchi: string[] = []; private storico: string[]; private h = -1; private bozza = ""; private tolto = "";
  constructor(storico: string[] = []) { this.storico = storico; }
  get vuoto() { return !this.testo; }
  imposta(s: string) { this.testo = s; this.pos = s.length; this.h = -1; }
  svuota() { const x = this.testo; this.imposta(""); this.blocchi = []; return x; }
  /** Il testo vero, con gli incolla al loro posto. */
  get intero() { return this.testo.replace(/[\ue100-\ue1ff]/g, c => this.blocchi[c.charCodeAt(0) - BASE] ?? ""); }
  etichetta(c: string) { const x = this.blocchi[c.charCodeAt(0) - BASE] || "", n = x.split("\n").length; return n > 1 ? tr`[incollato: ${n} righe]` : tr`[incollato: ${x.length} caratteri]`; }
  /** Il testo come si vede, per il messaggio inviato. */
  get visibile() { return this.testo.replace(/[\ue100-\ue1ff]/g, c => this.etichetta(c)); }
  scrivi(s: string) { s = s.replace(/[\ue000-\uf8ff]/g, ""); this.testo = this.testo.slice(0, this.pos) + s + this.testo.slice(this.pos); this.pos += s.length; this.h = -1; }
  incolla(s: string) {
    s = s.replace(/\r\n?/g, "\n").replace(/\t/g, "  ").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ""); if ((s.length > LUNGO || s.split("\n").length > RIGHE) && this.blocchi.length < 250) { this.blocchi.push(s); const c = String.fromCharCode(BASE + this.blocchi.length - 1); this.testo = this.testo.slice(0, this.pos) + c + this.testo.slice(this.pos); this.pos++; } else this.scrivi(s);
  }
  ricorda(s: string) { if (s.trim() && this.storico.at(-1) !== s) this.storico.push(s); if (this.storico.length > 300) this.storico.splice(0, this.storico.length - 300); this.h = -1; }
  get storia() { return this.storico; }
  private prima() { const c = caratteri(this.testo.slice(0, this.pos)).at(-1); return this.pos - (c?.length || 0); }
  private dopo() { const c = caratteri(this.testo.slice(this.pos))[0]; return this.pos + (c?.length || 0); }
  private parola(v: 1 | -1) { if (v < 0) return this.testo.slice(0, this.pos).replace(/[^\s]+\s*$|\s+$/, "").length; return this.pos + /^\s*[^\s]*/.exec(this.testo.slice(this.pos))![0].length; }
  private inizio() { return this.testo.lastIndexOf("\n", this.pos - 1) + 1; } private fine() { const i = this.testo.indexOf("\n", this.pos); return i < 0 ? this.testo.length : i; }
  private togli(a: number, b: number) { this.tolto = this.testo.slice(a, b) || this.tolto; this.testo = this.testo.slice(0, a) + this.testo.slice(b); this.pos = a; }
  /** true se il tasto è stato usato. */
  tasto(k: Tasto, w: number): boolean {
    const n = k.nome, c = k.ctrl, a = k.alt; if (n === "incolla") { this.incolla(k.testo || ""); return true; } if (k.testo) { this.scrivi(k.testo); return true; }
    if (n === "invio" && (c || a || k.shift)) this.scrivi("\n"); else if (n === "indietro") { if (!this.pos) return true; this.togli(a || c ? this.parola(-1) : this.prima(), this.pos); } else if (n === "canc" || (c && n === "d")) { const p = this.pos; this.togli(p, c && n === "canc" ? this.parola(1) : this.dopo()); }
    else if (n === "sinistra") this.pos = c || a ? this.parola(-1) : this.prima(); else if (n === "destra") this.pos = c || a ? this.parola(1) : this.dopo(); else if (a && n === "b") this.pos = this.parola(-1); else if (a && n === "f") this.pos = this.parola(1);
    else if (n === "inizio" || (c && n === "a")) this.pos = this.inizio(); else if (n === "fine" || (c && n === "e")) this.pos = this.fine(); else if (c && n === "w") this.togli(this.parola(-1), this.pos); else if (c && n === "u") this.togli(this.inizio(), this.pos); else if (c && n === "k") { const p = this.pos; this.togli(p, this.fine() === p ? this.dopo() : this.fine()); } else if (c && n === "y") this.scrivi(this.tolto);
    else if (n === "su" || n === "giu") return this.verticale(n === "su" ? -1 : 1, w); else return false; return true;
  }
  private verticale(v: 1 | -1, w: number): boolean {
    const r = this.righe(w), y = r.findLastIndex(x => x.da <= this.pos), z = y + v;
    if (z >= 0 && z < r.length && (this.h < 0 || this.testo.includes("\n"))) { const col = largh(this.testo.slice(r[y].da, this.pos)); let p = r[z].da; for (const g of caratteri(r[z].x)) { if (largh(this.testo.slice(r[z].da, p + g.length)) > col) break; p += g.length; } this.pos = Math.min(p, z < r.length - 1 && !r[z].capo ? r[z].da + r[z].x.length - 1 : p); return true; }
    if (!this.storico.length || (v > 0 && this.h < 0)) return true; if (this.h < 0) { this.bozza = this.testo; this.h = this.storico.length; } this.h += v; if (this.h < 0) this.h = 0; const h = this.h; if (h >= this.storico.length) { this.imposta(this.bozza); return true; } this.imposta(this.storico[h]); this.h = h; return true;
  }
  private righe(w: number): { x: string; da: number; capo: boolean }[] {
    const out: { x: string; da: number; capo: boolean }[] = []; let da = 0; for (const l of this.testo.split("\n")) {
      let r = "", n = 0, i = da, sp = -1; for (const g of caratteri(l)) { const k = /[\ue100-\ue1ff]/.test(g) ? this.etichetta(g).length : largh(g); if (n + k > w && r) { if (sp > 0 && g !== " ") { const coda = r.slice(sp); out.push({ x: r.slice(0, sp), da: i, capo: false }); i += sp; r = coda; n = largh(coda); } else { out.push({ x: r, da: i, capo: false }); i += r.length; r = ""; n = 0; } sp = -1; } r += g; n += k; if (g === " ") sp = r.length; }
      out.push({ x: r, da: i, capo: true }); da += l.length + 1;
    } return out;
  }
  /** Righe da mostrare e posizione del cursore. Se sono troppe si vede la parte intorno al cursore. */
  disegna(w: number, massime: number): { righe: string[]; r: number; c: number; sopra: number; sotto: number } {
    const l = this.righe(w), y = l.findLastIndex(x => x.da <= this.pos), mostra = (s: string) => s.replace(/[\ue100-\ue1ff]/g, c => this.etichetta(c)), c = largh(mostra(this.testo.slice(l[y].da, this.pos))), da = Math.max(0, Math.min(l.length - massime, y - Math.floor(massime / 2)));
    return { righe: l.slice(da, da + massime).map(x => x.x.replace(/[\ue100-\ue1ff]/g, c => t("celeste", this.etichetta(c))).replace(/(^|\s)(@\S+)/g, (_, a, b) => a + t("celeste", b)).replace(/^(\/[\w-]+)/, (_, a) => x.da === 0 ? t("celeste", a) : a)), r: y - da, c, sopra: da, sotto: Math.max(0, l.length - da - massime) };
  }
}
