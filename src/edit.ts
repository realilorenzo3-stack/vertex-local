// Modifica dei file pensata per modelli piccoli: tollera ciò che è innocuo, e quando rifiuta dice esattamente cosa fare.
import { execFile } from "node:child_process";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { sistema } from "./sistema/index.ts";
import { DECL } from "./docs.ts";
import { pm } from "./lingua.ts";

const plain = (s: string) => s.replace(/^\uFEFF/, "").normalize("NFKC").replace(/[\u2018\u2019\u201A\u2032]/g, "'").replace(/[\u201C\u201D\u201E\u2033]/g, '"').replace(/[\u2010-\u2015\u2212]/g, "-").replace(/\s+$/, "");
const indent = (s: string) => /^[ \t]*/.exec(s)![0];
const pairs = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) || 0) + 1); } return m; };
/** Somiglianza tra due righe, da 0 a 1 (coefficiente di Dice sulle coppie di caratteri). */
function alike(a: string, b: string) { a = plain(a).trim(); b = plain(b).trim(); if (a === b) return 1; if (a.length < 2 || b.length < 2) return 0; const x = pairs(a), y = pairs(b); let k = 0; for (const [p, n] of x) k += Math.min(n, y.get(p) || 0); return 2 * k / (a.length + b.length - 2); }
const numbered = (l: string[], from: number, to: number) => l.slice(from, to).map((x, i) => `${from + i + 1}: ${x.replace(/\r$/, "").slice(0, 200)}`).join("\n");

const largo = (s: string) => indent(s).replace(/\t/g, "    ").length, conTab = (l: string[]) => l.some(x => /^\t/.test(x)) && !l.some(x => /^ {2}/.test(x));
/** La distanza tra un livello e il successivo, come la scrive il modello. Uno spazio solo non è un livello: è l'allineamento dei commenti (" * testo"). */
const passo = (l: string[]) => { const tutti = [...new Set(l.filter(x => x.trim()).map(largo))].sort((a, b) => a - b), v = tutti.filter(x => !tutti.includes(x - 1)), d = v.slice(1).map((x, i) => x - v[i]); return d.length ? Math.min(...d) : 4; };
/** Traduce i rientri scritti dal modello in quelli del file: si guarda a che livello sta ogni riga, partendo dalle righe che corrispondono. */
function rientra(want: string[], have: string[], put: string[], tab: boolean): string[] {
  const m = new Map<number, string>(); want.forEach((l, k) => { if (l.trim() && !m.has(largo(l))) m.set(largo(l), indent(have[k])); }); if (!m.size) return put;
  const noti = [...m.keys()].sort((a, b) => a - b), a = noti[0], b = noti.findLast(n => n === a || !m.has(n - 1))!, salto = b > a ? (m.get(b)!.length - m.get(a)!.length) / (b - a) : tab ? 1 / passo([...want, ...put]) : 1;
  return put.map(l => { if (!l.trim()) return l; const w = largo(l), x = m.get(w); if (x !== undefined) return x + l.trimStart(); const p = noti.findLast(n => n <= w && (n === a || !m.has(n - 1))) ?? a, base = m.get(p)!; if (tab && w - p === 1) return base + " " + l.trimStart(); const n = Math.max(0, base.length + Math.round((w - p) * salto)); return (n <= base.length ? base.slice(0, n) : base + (tab ? "\t" : " ").repeat(n - base.length)) + l.trimStart(); });
}
/** In un file rientrato solo con i tab, gli spazi scritti dal modello diventano tab: mescolarli rompe Python e i Makefile. */
export function comeIlFile(t: string, neu: string): string { const l = neu.split("\n"); if (!conTab(t.split("\n")) || !l.some(x => /^ {2}/.test(x)) || l.some(x => /^\t/.test(x))) return neu; const p = Math.max(2, Math.min(8, passo(["", "x", ...l]))); return l.map(x => { const n = indent(x).length, k = Math.floor(n / p); return (n - k * p === 1 ? "\t".repeat(k) + " " : "\t".repeat(Math.round(n / p))) + x.slice(n); }).join("\n"); }

export interface Edited { text: string; line: number; how: "" | "spazi" | "rientro" | "presente" }
/** Più punti uguali: si cerca un nome della richiesta che nel file compare poco, e si danno le righe che rendono unico il punto più vicino.
 *  Con il solo "aggiungi le righe vicine" i modelli piccoli ripetono la stessa chiamata: Gemma 12B anche 54 volte. */
function ambiguo(lines: string[], at: number[], n: number, chiesto: string): Error {
  const base = pm`testo trovato ${at.length} volte (righe ${at.slice(0, 8).map(i => i + 1).join(", ")}): aggiungi a "old" le righe vicine per renderlo unico`, w = lines.map(l => plain(l).trim()); let qui = -1, nome = "", dist = 41;
  for (const x of new Set((chiesto.match(/[\p{L}_$][\p{L}\p{N}_$]{2,}/gu) || []).slice(0, 60))) {
    const parola = new RegExp(`(?<![\\p{L}\\p{N}_$])${x.replace(/\$/g, "\\$")}(?![\\p{L}\\p{N}_$])`, "u"), codice = /[\d_$]|\p{Ll}\p{Lu}/u.test(x), dove = lines.flatMap((l, i) => l.includes(x) && parola.test(l) && (codice || DECL.test(l)) ? [i] : []); if (dove.length > 3) continue;
    for (const d of dove) for (const a of at) { const k = a >= d ? a - d : d - a + 10; if (k < dist) { dist = k; qui = a; nome = x; } } // il nome di solito sta sopra
  }
  if (qui >= 0) for (let su = 1; su <= 12 && qui - su >= 0; su++) { const a = qui - su; if (!w[a]) continue; const b = w.slice(a, qui + n); let volte = 0; for (let i = 0; i + b.length <= w.length; i++) if (b.every((x, k) => x === w[i + k])) volte++;
    if (volte === 1) return new Error(pm`${base}. Se intendi la riga ${qui + 1}, vicina a "${nome}", copia in "old" queste righe, e in "new" le stesse con la modifica:\n${lines.slice(a, qui + n).map(l => l.replace(/\r$/, "")).join("\n")}`); }
  return new Error(base);
}
/** chiesto: la richiesta dell'utente. Serve solo a indicare il punto giusto quando il testo compare più volte. */
export function applyEdit(t: string, old: string, neu: string, chiesto = ""): Edited {
  if (!old.trim()) throw new Error(pm('"old" è vuoto: indica il testo da sostituire, oppure usa write'));
  if (old === neu) throw new Error(pm('"old" e "new" sono uguali: nessuna modifica da fare'));
  const lineAt = (i: number) => t.slice(0, i).split("\n").length;
  // 1. Testo identico, a parte il tipo di a capo.
  const eol = t.includes("\r\n") ? "\r\n" : "\n", fix = (s: string) => s.replace(/\r?\n/g, eol);
  for (const o of new Set([old, fix(old)])) {
    const at: number[] = []; for (let i = t.indexOf(o); i >= 0; i = t.indexOf(o, i + o.length)) at.push(i);
    if (at.length === 1) return { text: t.slice(0, at[0]) + (o === old && eol === "\n" ? comeIlFile(t, neu) : fix(comeIlFile(t, neu))) + t.slice(at[0] + o.length), line: lineAt(at[0]), how: "" };
    if (at.length > 1) throw ambiguo(t.split("\n"), at.map(i => lineAt(i) - 1), o.replace(/\n$/, "").split("\n").length, chiesto);
  }
  // 2-3. Righe uguali a meno di spazi finali e virgolette tipografiche, poi a meno del rientro.
  const lines = t.split("\n"); let want = old.replace(/\r/g, "").replace(/^\n+|\n+$/g, "").split("\n"), put = neu.replace(/\r/g, "").replace(/^\n+|\n+$/g, "").split("\n");
  // Numeri di riga copiati per sbaglio dall'uscita di uno strumento.
  const num = /^\s*\d+[:|]\s?/; if (want.every(l => num.test(l))) { want = want.map(l => l.replace(num, "")); if (put.every(l => num.test(l))) put = put.map(l => l.replace(num, "")); }
  for (const how of ["spazi", "rientro"] as const) {
    const n = how === "spazi" ? plain : (s: string) => plain(s).trim(), w = want.map(n), f = lines.map(n), at: number[] = [];
    for (let i = 0; i + w.length <= f.length; i++) if (w.every((x, k) => x === f[i + k])) at.push(i);
    if (at.length > 1) throw ambiguo(lines, at, want.length, chiesto);
    if (at.length !== 1) continue;
    let out = put;
    if (how === "rientro") {
      const have = lines.slice(at[0], at[0] + want.length); out = rientra(want, have, put, conTab(have.some(l => /^\s/.test(l)) ? have : lines));
    }
    const cr = lines[at[0]].endsWith("\r") ? "\r" : "", last = at[0] + want.length === lines.length;
    const mid = neu === "" ? [] : out.map((l, i) => l + (last && i === out.length - 1 ? "" : cr));
    return { text: [...lines.slice(0, at[0]), ...mid, ...lines.slice(at[0] + want.length)].join("\n"), line: at[0] + 1, how };
  }
  // Nessuna corrispondenza: mostra il punto più simile, così il modello corregge senza rileggere il file.
  const simile = (i: number) => { let s = 0; const n = Math.min(want.length, 12); for (let k = 0; k < n; k++) s += i + k < lines.length ? alike(want[k], lines[i + k]) : 0; return s / n; };
  let best = 0, at = 0; for (let i = 0; i < lines.length; i++) { const s = simile(i); if (s > best) { best = s; at = i; } }
  // Modifica già fatta: capita quando il modello ripete una chiamata. Vale solo se "old" non somiglia di più a un altro punto: lì "new" c'è per caso, e la modifica manca.
  const qui = Math.max(t.indexOf(neu), t.indexOf(fix(neu))); if (neu.trim().length >= 12 && qui >= 0) { const l = lineAt(qui); if (best < 0.45 || (at >= l - 1 && at < l - 1 + put.length) || simile(l - 1) >= best - 0.1) return { text: t, line: l, how: "presente" }; }
  throw new Error(best < 0.45 ? pm("testo non trovato nel file: leggilo e copia le righe esatte") : pm`testo non trovato. Il punto più simile è questo, copia da qui le righe esatte in "old":\n${numbered(lines, Math.max(0, at - 1), Math.min(lines.length, at + Math.min(want.length, 14) + 1))}`);
}

/** Righe aggiunte e tolte, contando solo la parte cambiata. */
export function changed(a: string, b: string): { add: number; del: number } {
  const x = a ? a.replace(/\r/g, "").split("\n") : [], y = b ? b.replace(/\r/g, "").split("\n") : []; let i = 0, j = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++; while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  return { add: y.length - i - j, del: x.length - i - j };
}

export interface Riga { t: " " | "+" | "-" | "…"; n: number; x: string }
/** Differenze riga per riga, con qualche riga intorno. n: numero di riga nel file nuovo (in quello vecchio per le righe tolte). */
export function diff(a: string, b: string, around = 2): Riga[] {
  const righe = (s: string) => s ? s.replace(/\r/g, "").replace(/\n$/, "").split("\n") : [], x = righe(a), y = righe(b); let i = 0, j = 0; const all: Riga[] = [];
  while (i < x.length && i < y.length && x[i] === y[i]) i++; while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  const p = x.slice(i, x.length - j), q = y.slice(i, y.length - j), W = q.length + 1; for (let k = Math.max(0, i - around); k < i; k++) all.push({ t: " ", n: k + 1, x: x[k] });
  if (p.length * q.length > 2e6) { p.forEach((l, k) => all.push({ t: "-", n: i + k + 1, x: l })); q.forEach((l, k) => all.push({ t: "+", n: i + k + 1, x: l })); }
  else {
    const L = new Uint32Array((p.length + 1) * W); for (let r = p.length - 1; r >= 0; r--) for (let c = q.length - 1; c >= 0; c--) L[r * W + c] = p[r] === q[c] ? L[(r + 1) * W + c + 1] + 1 : Math.max(L[(r + 1) * W + c], L[r * W + c + 1]);
    for (let r = 0, c = 0; r < p.length || c < q.length;) if (r < p.length && c < q.length && p[r] === q[c]) { all.push({ t: " ", n: i + c + 1, x: q[c] }); r++; c++; } else if (r < p.length && (c >= q.length || L[(r + 1) * W + c] >= L[r * W + c + 1])) all.push({ t: "-", n: i + ++r, x: p[r - 1] }); else all.push({ t: "+", n: i + ++c, x: q[c - 1] });
  }
  for (let k = y.length - j; k < Math.min(y.length, y.length - j + around); k++) all.push({ t: " ", n: k + 1, x: y[k] });
  // Le parti uguali in mezzo si accorciano.
  const near = all.map((_, k) => all.slice(Math.max(0, k - around), k + around + 1).some(z => z.t !== " ")), out: Riga[] = []; all.forEach((z, k) => { if (near[k]) out.push(z); else if (out.length && out.at(-1)!.t !== "…") out.push({ t: "…", n: 0, x: "" }); }); while (out.at(-1)?.t === "…") out.pop(); return out;
}

const call = (exe: string, args: string[], cwd: string) => new Promise<{ code: number; err: string } | null>(ok => execFile(exe, args, { cwd, windowsHide: true, timeout: 8000, encoding: "utf8" }, (e: any, _o, err) => ok(e && typeof e.code !== "number" ? null : { code: e ? e.code : 0, err })));
/** Controllo di sintassi dopo una modifica. Non esegue il codice. Restituisce "" se va bene o se non c'è un controllo adatto. */
export async function syntax(file: string, text: string): Promise<string> {
  const ext = path.extname(file).toLowerCase(), cwd = path.dirname(file);
  if (ext === ".json") { if (/^(ts|js)config|\.vscode/i.test(path.basename(file)) || /^\s*\/[/*]/m.test(text)) return ""; try { JSON.parse(text.replace(/^\uFEFF/, "")); return ""; } catch (e) { return (e as Error).message; } }
  if (ext === ".ts" || ext === ".mts") {
    // Solo la sintassi: enum e simili sono validi, anche se Node non li esegue.
    try { stripTypeScriptTypes(text); return ""; } catch (e: any) { if (e.code !== "ERR_INVALID_TYPESCRIPT_SYNTAX") return ""; const [at, line] = String(e.stack).split("\n"), n = /^:(\d+)$/.exec(at)?.[1]; return (n ? pm`riga ${n}: ` : "") + String(e.message).slice(0, 200) + (n && line ? "\n" + line.slice(0, 200) : ""); }
  }
  if ([".js", ".mjs", ".cjs"].includes(ext)) {
    const r = await call(process.execPath, ["--check", file], cwd); if (!r?.code || !/SyntaxError/.test(r.err) || /outside a module|import statement/.test(r.err)) return "";
    const l = r.err.replace(/\r/g, "").split("\n").filter(x => x.trim()), n = /:(\d+)$/.exec(l[0])?.[1];
    return (n ? pm`riga ${n}: ` : "") + (l.find(x => /SyntaxError/.test(x)) || l[0]).replace(/^SyntaxError( \[\w+\])?: /, "").trim().slice(0, 200) + (n && l[1] ? "\n" + l[1].slice(0, 200) : "");
  }
  if (ext === ".py") {
    const code = "import ast,sys\ntry:\n ast.parse(open(sys.argv[1],encoding='utf-8-sig').read())\nexcept SyntaxError as e:\n sys.stderr.write('" + pm("riga") + " %s: %s\\n%s' % (e.lineno, e.msg, (e.text or '').rstrip())); sys.exit(3)";
    const r = await call(sistema.python, ["-I", "-c", code, file], cwd); return r?.code === 3 ? r.err.trim().slice(0, 400) : "";
  }
  return "";
}
