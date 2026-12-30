// Trova i testi nel codice e li confronta con i dizionari. Lo usano lingua.test.ts e, da solo, chi traduce: node test/testi.mjs FILE…
import fs from "node:fs"; import path from "node:path"; import { pathToFileURL } from "node:url";
const RADICE = path.join(import.meta.dirname, "..");
/** Tutti i testi di un file JavaScript o TypeScript: { testo, riga, segno }. segno: tr, dopo o pm se il testo passa da lì. Commenti ed espressioni regolari non contano. */
export function testi(codice) {
  const out = [], fine = codice.length; let i = 0, prima = "", parola = "";
  const riga = p => { let n = 1; for (let k = 0; k < p; k++) if (codice.charCodeAt(k) === 10) n++; return n; }, scarta = "return typeof case in of delete void throw new else do await yield";
  const segno = (p, apice) => /(?:^|[^\w$.])(tr|dopo|pm)\s*$/.exec(codice.slice(Math.max(0, p - 12), p))?.[1] && apice === "`" ? /(tr|dopo|pm)\s*$/.exec(codice.slice(0, p))[1] : /(?:^|[^\w$.])(tr|dopo|pm)\(\s*$/.exec(codice.slice(Math.max(0, p - 12), p))?.[1];
  const letterale = x => { try { return (0, eval)(x); } catch { return x.slice(1, -1); } };
  function modello() { // dopo l'apice inverso: testo e valori, con {0} {1} al posto dei valori
    const da = i++, s = segno(da, "`"); let t = "", pezzo = "", n = 0; const chiudi = () => { t += letterale("`" + pezzo + "`"); pezzo = ""; };
    for (;;) { if (i >= fine) break; const c = codice[i]; if (c === "\\") { pezzo += c + codice[i + 1]; i += 2; } else if (c === "`") { i++; break; } else if (c === "$" && codice[i + 1] === "{") { chiudi(); t += `{${n++}}`; i += 2; prima = "("; parola = ""; corpo(true); } else { pezzo += c; i++; } }
    chiudi(); out.push({ testo: t, riga: riga(da), segno: s, da, fine: i }); prima = "x"; parola = "";
  }
  function corpo(dentro) {
    let g = 0; while (i < fine) {
      const c = codice[i], d = codice[i + 1];
      if (c === "/" && d === "/") { while (i < fine && codice[i] !== "\n") i++; continue; } if (c === "/" && d === "*") { i = codice.indexOf("*/", i + 2) + 2 || fine; continue; }
      if (c === '"' || c === "'") { const da = i++; while (i < fine && codice[i] !== c) i += codice[i] === "\\" ? 2 : 1; i++; out.push({ testo: letterale(codice.slice(da, i)), riga: riga(da), segno: segno(da, c), da, fine: i }); prima = "x"; parola = ""; continue; }
      if (c === "`") { modello(); continue; }
      if (c === "/" && (/[(,=:[!&|?{};+\-*%<>~^]/.test(prima) || !prima || scarta.split(" ").includes(parola))) { i++; let q = false; while (i < fine && (q || codice[i] !== "/") && codice[i] !== "\n") { if (codice[i] === "\\") i++; else if (codice[i] === "[") q = true; else if (codice[i] === "]") q = false; i++; } i++; while (/[a-z]/.test(codice[i] || "")) i++; prima = "x"; parola = ""; continue; }
      if (dentro && c === "{") g++; if (dentro && c === "}" && !g--) { i++; return; }
      if (/[\w$]/.test(c)) { const da = i; while (/[\w$]/.test(codice[i] || "")) i++; parola = codice.slice(da, i); prima = "x"; continue; } if (!/\s/.test(c)) { prima = c; parola = ""; } i++;
    }
  }
  corpo(false); return out;
}
/** Un testo che sembra italiano e non passa da nessuna parte: di solito è da tradurre. */
const ITALIANO = /[àèéìòù]|\b(il|lo|la|gli|le|un|una|di|del|della|dei|delle|che|non|sono|per|con|nel|nella|questo|questa|dal|dalla|alla|al|da|chat|modello|modelli|file|cartella|motore|nessun|nessuna|errore)\b.*\s|^[A-Z][a-z]+(are|ere|ire|ato|ata|ati|ate|a|o|i|e)( [a-z]+)*$/;
export const sospetto = x => /[a-zA-Z]{3}/.test(x) && ITALIANO.test(x) && !/^[\w./-]+\.(ts|js|mjs|css|html)$/.test(x);
export const posti = s => [...new Set([...s.matchAll(/\{(\d+)(:[^|{}]*\|[^{}]*)?\}/g)].map(m => +m[1]))].sort().join();
export const FILE = () => ["ui", "src", "src/backends", "src/sistema", "src/terminale"].flatMap(d => fs.readdirSync(path.join(RADICE, d)).filter(f => /\.(js|ts)$/.test(f) && !/^(lingua\.(js|ts)|inglese\.ts)$/.test(f)).map(f => d + "/" + f)).concat("motore/misura.mjs", "ui/index.html");
/** La pagina non passa da tr(): avvio.js traduce ogni testo e questi tre attributi appena si apre. */
const pagina = h => { const b = h.replace(/<(script|style|svg|head|kbd)\b.*?<\/\1>/gs, m => m.replace(/[^\n]/g, " ")), riga = i => b.slice(0, i).split("\n").length; return [...b.matchAll(/\b(?:aria-label|title|placeholder)="([^"]+)"|>([^<]*[a-zà-ù]{2}[^<]*)</gi)].map(m => ({ testo: m[1] ?? m[2], riga: riga(m.index), segno: "tr" })).filter(t => !/\{\{/.test(t.testo)); };
export const leggi = f => { const c = fs.readFileSync(path.join(RADICE, f), "utf8"); return (f.endsWith(".html") ? pagina(c) : testi(c)).map(t => ({ ...t, file: f })); };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { INGLESE } = await import("../ui/lingua.js"), { INGLESE_MODELLO } = await import("../src/inglese.ts"), scelti = process.argv.slice(2).map(f => f.replaceAll("\\", "/")); let guai = 0;
  for (const f of scelti.length ? scelti : FILE()) for (const t of leggi(f)) {
    const D = t.segno === "pm" ? INGLESE_MODELLO : INGLESE, dove = `${f}:${t.riga}`; if (!t.segno) { if (sospetto(t.testo)) console.log(`da guardare  ${dove}  ${JSON.stringify(t.testo.slice(0, 160))}`); continue; }
    if (!Object.hasOwn(D, t.testo)) { guai++; console.log(`MANCA        ${dove}  ${JSON.stringify(t.testo)}`); } else if (posti(D[t.testo]) !== posti(t.testo)) console.log(`valori       ${dove}  ${JSON.stringify(t.testo)} -> ${JSON.stringify(D[t.testo])}`);
  }
  console.log(`${guai} voci mancanti`);
}
