// Testo formattato, codice e differenze.
import { marked } from "/lib/marked.js";
import DOMPurify from "/lib/purify.js";
import hljs from "/lib/highlight.js";
import { copia, el, icona } from "/base.js";
import { tr } from "/lingua.js";
marked.setOptions({ gfm: true, breaks: true });
export function md(box, testo) {
  box.innerHTML = DOMPurify.sanitize(marked.parse(testo), { FORBID_TAGS: ["style", "form", "input", "iframe", "button", "select", "textarea"], FORBID_ATTR: ["style", "id"] });
  for (const a of box.querySelectorAll("a")) { a.target = "_blank"; a.rel = "noopener noreferrer"; } for (const t of box.querySelectorAll("table")) { const w = el("div.tabella"); t.replaceWith(w); w.append(t); }
  for (const p of box.querySelectorAll("pre")) { const c = p.querySelector("code"), lingua = /language-([\w+#-]+)/.exec(c?.className || "")?.[1] || ""; if (c && lingua && hljs.getLanguage(lingua)) try { c.innerHTML = hljs.highlight(c.textContent, { language: lingua }).value; } catch {} const b = el("button", { type: "button" }, icona("copia"), tr("Copia")), w = el("div.codice", el("div.barra", el("span", lingua), b)); p.replaceWith(w); w.append(p); b.onclick = () => copia(p.textContent, b); }
}
const LINGUE = { ts: "typescript", tsx: "typescript", js: "javascript", mjs: "javascript", jsx: "javascript", py: "python", rs: "rust", cs: "csharp", yml: "yaml", sh: "bash", html: "xml", vue: "xml", svg: "xml", kt: "kotlin", rb: "ruby", md: "markdown" };
const colora = (righe, file) => { const e = file.split(".").pop().toLowerCase(), l = LINGUE[e] || e; if (!hljs.getLanguage(l) || righe.length > 3000) return null; try { return hljs.highlight(righe.join("\n"), { language: l, ignoreIllegals: true }).value.split("\n"); } catch { return null; } };
/** Differenze già calcolate dal programma: [{ t: "+|-| |…", n, x }] */
export function differenze(righe, file) {
  const vive = righe.filter(r => r.t !== "…"), c = colora(vive.map(r => r.x), file), t = el("div.diff"); let k = 0, aperti = [];
  for (const r of righe) { if (r.t === "…") { t.append(el("div.salto", "⋮")); continue; } const s = el("span.x"), h = c?.[k++]; if (h !== undefined) { const pieno = aperti.join("") + h; aperti = []; for (const m of pieno.matchAll(/<span[^>]*>|<\/span>/g)) m[0] === "</span>" ? aperti.pop() : aperti.push(m[0]); s.innerHTML = DOMPurify.sanitize(pieno + "</span>".repeat(aperti.length)); } else s.textContent = r.x; t.append(el("div." + (r.t === "+" ? "piu" : r.t === "-" ? "meno" : "pari"), el("span.n", r.n ? String(r.n) : ""), el("span.s", r.t === "+" ? "+" : r.t === "-" ? "−" : ""), s)); } return t;
}
/** Differenze fra due testi brevi: prima le righe tolte, poi quelle aggiunte. */
export const primaDopo = (a, b, file) => { const x = a ? a.replace(/\n$/, "").split("\n") : [], y = b ? b.replace(/\n$/, "").split("\n") : []; let i = 0, j = 0; while (i < x.length && i < y.length && x[i] === y[i]) i++; while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++; return differenze([...x.slice(0, i).map(l => ({ t: " ", x: l })), ...x.slice(i, x.length - j).map(l => ({ t: "-", x: l })), ...y.slice(i, y.length - j).map(l => ({ t: "+", x: l })), ...(j ? x.slice(-j) : []).map(l => ({ t: " ", x: l }))], file); };
