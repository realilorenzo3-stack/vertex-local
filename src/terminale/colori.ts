// Colori del terminale: palette ghiaccio, in due versioni (sfondo scuro e chiaro). Il testo normale resta del colore scelto dall'utente nel suo terminale.
const SCURO = { tenue: 0x7d98ab, celeste: 0x8fd3ff, ghiaccio: 0xd3effd, profondo: 0x4a9ccb, linea: 0x3b5568, verde: 0x7fd6b0, rosso: 0xf29a9a, ambra: 0xf2c879, viola: 0xb9b4f5, utente: 0x15303f, codice: 0xa9dcf7, piu: 0x12362c, meno: 0x40242a, p1: 0x2f7fb0, p2: 0x5fb4e0, p3: 0x9ddcff, p4: 0xe6f7ff, p5: 0xb9b4f5 };
const CHIARO: typeof SCURO = { tenue: 0x5a7588, celeste: 0x1a7bb0, ghiaccio: 0x0f4a6e, profondo: 0x3a98c8, linea: 0xa9c4d4, verde: 0x1b7a57, rosso: 0xb4373b, ambra: 0x8f5b00, viola: 0x5b52b8, utente: 0xe3f1fb, codice: 0x14618c, piu: 0xdcf4e8, meno: 0xfbe2e2, p1: 0x0a4870, p2: 0x1a7bb0, p3: 0x57a8d8, p4: 0xa6d3ef, p5: 0x5b52b8 };
export type Tinta = keyof typeof SCURO;

/** 0 = senza colori, 256, oppure 2^24. */
export let livello = 0, scuro = true; let tavola = SCURO;
export function profondita(env = process.env, tty = !!process.stdout.isTTY, win = process.platform === "win32"): number {
  if (env.NO_COLOR || env.TERM === "dumb") return 0; if (env.FORCE_COLOR === "3") return 2 ** 24; if (!tty && !env.FORCE_COLOR) return 0;
  return win || /truecolor|24bit/i.test(env.COLORTERM || "") || /iTerm|vscode|WezTerm|ghostty/i.test(env.TERM_PROGRAM || "") || /kitty|direct/.test(env.TERM || "") ? 2 ** 24 : 256;
}
export function imposta(l: number, suScuro: boolean) { livello = l; scuro = suScuro; tavola = suScuro ? SCURO : CHIARO; }

const rgb = (n: number) => [n >> 16 & 255, n >> 8 & 255, n & 255];
const a256 = (n: number) => { const [r, g, b] = rgb(n), q = (v: number) => v < 48 ? 0 : v < 115 ? 1 : Math.round((v - 35) / 40), s = Math.max(r, g, b) - Math.min(r, g, b); return s < 12 ? r < 8 ? 16 : r > 246 ? 231 : 232 + Math.min(23, Math.round((r - 8) / 10)) : 16 + 36 * q(r) + 6 * q(g) + q(b); };
const codice = (n: number, sfondo: boolean) => { const k = sfondo ? 48 : 38; return livello === 256 ? `\x1b[${k};5;${a256(n)}m` : `\x1b[${k};2;${rgb(n).join(";")}m`; };
/** Applica uno stile. Se dentro ce n'è già uno uguale che si chiude, dopo si riprende questo. */
const stile = (apri: string, chiudi: string, s: string) => !livello || !s ? s : apri + (s.includes(chiudi) ? s.replaceAll(chiudi, chiudi + apri) : s) + chiudi;
export const colora = (n: number, s: string) => stile(codice(n, false), "\x1b[39m", s), sfondo = (n: number, s: string) => stile(codice(n, true), "\x1b[49m", s);
export const t = (c: Tinta, s: string) => colora(tavola[c], s), f = (c: Tinta, s: string) => sfondo(tavola[c], s);
export const forte = (s: string) => stile("\x1b[1m", "\x1b[22m", s), corsivo = (s: string) => stile("\x1b[3m", "\x1b[23m", s), sotto = (s: string) => stile("\x1b[4m", "\x1b[24m", s), barrato = (s: string) => stile("\x1b[9m", "\x1b[29m", s);
/** Il terminale di Mac non apre i collegamenti nascosti: lì si scrive l'indirizzo per esteso. */
export const collegamenti = process.env.TERM_PROGRAM !== "Apple_Terminal";
export const link = (url: string, s: string) => livello && collegamenti ? `\x1b]8;;${url}\x1b\\${s}\x1b]8;;\x1b\\` : s;
const mescola = (a: number, b: number, k: number) => { const x = rgb(a), y = rgb(b); return x.reduce((n, v, i) => n << 8 | Math.round(v + (y[i] - v) * k), 0); };
/** Un riflesso che scorre sul testo: dice che il lavoro va avanti. */
export function riflesso(s: string, fase: number): string {
  if (livello < 2 ** 24) return t("celeste", s); const l = [...s], p = fase % (l.length + 14) - 7; let out = "", prima = -1;
  for (let i = 0; i < l.length; i++) { const n = mescola(tavola.profondo, tavola.ghiaccio, Math.max(0, 1 - Math.abs(i - p) / 5)); if (n !== prima) { out += codice(n, false); prima = n; } out += l[i]; } return out + "\x1b[39m";
}

/** Le cime. Ogni carattere vale due punti, uno sopra l'altro. */
export function cime(larghe = 34): string[] {
  if (!livello) return []; const H = 12, W = larghe, picchi = [[.19, 7.4, 1.05, .8, 0], [.49, 11.6, .92, 1.1, -.2], [.71, 7.6, 1.2, .85, 0], [.88, 5, .9, 1.1, 0]].map(([x, h, a, b, k]) => ({ x: x * W, h, a, b, k }));
  const neve = scuro ? 0xf6fcff : 0xffffff, chiara = scuro ? 0xbfe6fb : 0xcdeafa, media = scuro ? 0x7cc4ee : 0x7cc0e8, ombra = scuro ? 0x3a86b6 : 0x3f93c6, fondo = scuro ? 0x1d4f70 : 0x2b78a8;
  const punto = (x: number, y: number) => {
    let s = 0, chi: typeof picchi[0] | undefined; for (const p of picchi) { const h = p.h - Math.abs(x - p.x) * (x < p.x ? p.a : p.b); if (h > s) { s = h; chi = p; } } if (!chi || y >= s) return -1;
    const luce = x < chi.x + (chi.h - y) * chi.k, giu = (chi.h - y) / chi.h, orlo = chi.h * .27 + (Math.round(x - chi.x) % 3 === 0 ? 1 : 0); if (chi.h - y < orlo) return luce ? neve : chiara; return luce ? mescola(chiara, media, giu) : mescola(ombra, fondo, giu * .9);
  };
  const out: string[] = []; for (let y = H - 2; y >= 0; y -= 2) { let r = ""; for (let x = 0; x < W; x++) { const su = punto(x, y + 1), giu = punto(x, y); r += su < 0 && giu < 0 ? " " : su < 0 ? colora(giu, "▄") : giu < 0 ? colora(su, "▀") : su === giu ? colora(su, "█") : sfondo(giu, colora(su, "▀")); } out.push(r); } return out;
}
