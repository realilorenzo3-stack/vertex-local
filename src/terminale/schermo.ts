// Lo schermo ha due parti. Sopra: ciò che è concluso, scritto una volta sola nello storico del terminale (si scorre e si copia come sempre).
// Sotto: la zona viva, che si ridisegna: testo in arrivo, avanzamento, casella per scrivere.
import { largh, nudo, taglia } from "./larghezza.ts";

export interface Quadro { righe: string[]; cursore?: { r: number; c: number } }
interface Uscita { write(s: string): any; columns?: number; rows?: number }
export class Schermo {
  private out: Uscita; private viva: string[] = []; private dove = { r: 0, c: 0 }; private cols = 0; private chiuso = false;
  constructor(out: Uscita = process.stdout) { this.out = out; this.cols = out.columns || 80; }
  get larga() { return this.out.columns || 80; } get alta() { return this.out.rows || 24; }
  /** Righe concluse da aggiungere sopra (possono mancare) e nuovo aspetto della zona viva. */
  mostra(nuove: string[], q: Quadro) {
    if (this.chiuso) return; const w = this.larga - 1, alt = Math.max(3, this.alta - 1); let righe = q.righe.map(r => largh(r) > w ? taglia(r, w) : r), cur = q.cursore; const via = Math.max(0, righe.length - alt); if (via) { righe = righe.slice(via); if (cur) cur = { r: Math.max(0, cur.r - via), c: cur.c }; }
    let s = "\x1b[?25l"; const cambio = this.cols !== this.larga;
    if (cambio) {
      // Il terminale ha già mandato a capo le vecchie righe alla nuova larghezza: si calcola quante ne occupano ora.
      const n = this.larga, alte = (r: string) => Math.max(1, Math.ceil(largh(r) / n)); let su = Math.floor(this.dove.c / n); for (let i = 0; i < this.dove.r; i++) su += alte(this.viva[i] || ""); s += (su ? `\x1b[${su}A` : "") + "\r\x1b[J"; this.cols = n; this.viva = []; this.dove = { r: 0, c: 0 };
    }
    const inizio = () => (this.dove.r ? `\x1b[${this.dove.r}A` : "") + "\r";
    if (nuove.length || cambio || !this.viva.length) { s += inizio() + "\x1b[J" + nuove.map(r => r + "\x1b[0m\r\n").join("") + righe.join("\x1b[0m\r\n") + "\x1b[0m"; }
    else {
      // Si riscrivono solo le righe cambiate.
      if (righe.length === this.viva.length && righe.every((r, i) => r === this.viva[i]) && (cur?.r ?? righe.length - 1) === this.dove.r && (cur?.c ?? 0) === this.dove.c) return;
      s += inizio(); const n = Math.max(righe.length, this.viva.length); for (let i = 0; i < n; i++) { if (i >= righe.length) { s += (i ? "\r\n" : "") + "\x1b[J"; s += i ? "\x1b[A" : ""; break; } if (i) s += i < this.viva.length ? "\x1b[B\r" : "\r\n"; if (righe[i] !== this.viva[i]) s += "\x1b[2K" + righe[i] + "\x1b[0m"; }
    }
    this.viva = righe; const ultima = Math.max(0, righe.length - 1), r = Math.min(ultima, cur?.r ?? ultima), c = Math.min(w, cur?.c ?? 0); if (ultima > r) s += `\x1b[${ultima - r}A`; s += "\r" + (c ? `\x1b[${c}C` : "") + (cur ? "\x1b[?25h" : ""); this.dove = { r, c };
    this.out.write("\x1b[?2026h" + s + "\x1b[?2026l");
  }
  /** Toglie la zona viva e lascia il cursore su una riga pulita. */
  chiudi(ultime: string[] = []) { if (this.chiuso) return; this.out.write((this.dove.r ? `\x1b[${this.dove.r}A` : "") + "\r\x1b[J" + ultime.map(r => r + "\x1b[0m\r\n").join("") + "\x1b[?25h"); this.chiuso = true; }
  pulisci() { this.out.write("\x1b[2J\x1b[H"); this.viva = []; this.dove = { r: 0, c: 0 }; }
  get testo() { return this.viva.map(nudo); }
}
