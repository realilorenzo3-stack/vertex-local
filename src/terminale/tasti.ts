// Dai byte del terminale ai tasti. Un incolla arriva come un solo evento, anche se contiene degli a capo.
export interface Tasto { nome: string; testo?: string; ctrl?: boolean; alt?: boolean; shift?: boolean }
const CSI: Record<string, string> = { A: "su", B: "giu", C: "destra", D: "sinistra", H: "inizio", F: "fine", Z: "tab", "1~": "inizio", "3~": "canc", "4~": "fine", "5~": "pagsu", "6~": "paggiu", "7~": "inizio", "8~": "fine" };
const NUM: Record<number, string> = { 9: "tab", 13: "invio", 27: "esc", 32: "spazio", 127: "indietro", 8: "indietro" };

export class Tasti {
  private buf = ""; private incolla: string | undefined; private t?: NodeJS.Timeout; private su: (t: Tasto) => void; private risposta?: (s: string) => void;
  constructor(su: (t: Tasto) => void, risposta?: (s: string) => void) { this.su = su; this.risposta = risposta; }
  dati(s: string) {
    clearTimeout(this.t); const intero = this.buf + s; this.buf = "";
    // Terminali che non segnalano l'incolla: più righe arrivate insieme non le ha scritte nessuno a mano.
    if (this.incolla === undefined && !intero.includes("\x1b") && /[\r\n](?=[^\r\n])/.test(intero) && intero.length > 6) return this.su({ nome: "incolla", testo: intero });
    this.leggi(intero); if (this.buf && this.incolla === undefined) this.t = setTimeout(() => { const b = this.buf; this.buf = ""; if (b === "\x1b") this.su({ nome: "esc" }); else if (b.length > 1 && b[0] === "\x1b" && !/^\x1b[[\]O]/.test(b)) this.leggi(b, true); }, 40);
  }
  private leggi(s: string, tutto = false) {
    while (s) {
      if (this.incolla !== undefined) { const i = s.indexOf("\x1b[201~"); if (i < 0) { const k = s.lastIndexOf("\x1b"), tieni = k >= 0 && s.length - k < 6 ? k : s.length; this.incolla += s.slice(0, tieni); this.buf = s.slice(tieni); return; } const x = this.incolla + s.slice(0, i); this.incolla = undefined; s = s.slice(i + 6); this.su({ nome: "incolla", testo: x }); continue; }
      if (s[0] === "\x1b") {
        if (s.startsWith("\x1b[200~")) { this.incolla = ""; s = s.slice(6); continue; }
        let m = /^\x1b\](\d+);([^\x07\x1b]*)(?:\x07|\x1b\\)/.exec(s); if (m) { this.risposta?.(m[1] + ";" + m[2]); s = s.slice(m[0].length); continue; } if (/^\x1b\][^\x07]*$/.test(s) && s.length < 100) { this.buf = s; return; }
        m = /^\x1b(?:\[|O)([0-9;:<?]*)([A-Za-z~])/.exec(s); if (m) { s = s.slice(m[0].length); this.sequenza(m[1], m[2]); continue; }
        if (/^\x1b(\[[0-9;:<?]*|O)?$/.test(s) && !tutto) { this.buf = s; return; }
        const c = [...s.slice(1)][0]; s = s.slice(1 + (c?.length || 0)); if (!c) { this.su({ nome: "esc" }); continue; } if (c === "\r" || c === "\n") this.su({ nome: "invio", alt: true }); else if (c === "\x7f" || c === "\b") this.su({ nome: "indietro", alt: true }); else this.su({ nome: c.toLowerCase(), alt: true }); continue;
      }
      const c = [...s][0], n = c.codePointAt(0)!; if (n >= 32 && n !== 127) { const m = /^[^\u0000-\u001f\u007f]+/.exec(s)!; s = s.slice(m[0].length); this.su({ nome: m[0] === " " ? "spazio" : m[0], testo: m[0] }); continue; }
      s = s.slice(1); if (n === 13) this.su({ nome: "invio" }); else if (n === 10) this.su({ nome: "invio", ctrl: true }); else if (n === 9) this.su({ nome: "tab" }); else if (n === 127 || n === 8) this.su({ nome: "indietro" }); else if (n) this.su({ nome: String.fromCharCode(n + 96), ctrl: true });
    }
  }
  private sequenza(p: string, f: string) {
    const a = p.split(";").map(x => parseInt(x) || 0), mod = Math.max(0, (a[1] || 1) - 1), extra = { shift: !!(mod & 1) || undefined, alt: !!(mod & 2) || undefined, ctrl: !!(mod & 4) || undefined };
    if (f === "u") { const n = NUM[a[0]] || String.fromCodePoint(a[0] || 32); this.su({ nome: n, ...extra, ...(!extra.ctrl && !extra.alt && n.length === 1 ? { testo: n } : {}) }); return; }
    if (f === "~" && a[0] === 27 && a[2]) { this.su({ nome: NUM[a[2]] || String.fromCodePoint(a[2]), ...extra }); return; }
    const nome = CSI[f === "~" ? a[0] + "~" : f]; if (nome) this.su({ nome, ...extra, ...(f === "Z" ? { shift: true } : {}) });
  }
}
