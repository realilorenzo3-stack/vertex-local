// Mette insieme i pezzi e collega i tasti.
import { $, S, annuncia, api, conf, el, icona, prova, quando } from "/base.js";
import { aggiorna, allega, apri, cambia, cresci, disegnaElenco, ferma, giu, invia, nuova, rinomina, scalda } from "/chat.js";
import { carota, pannello, ripristina } from "/pannello.js";
import { disegnaScelte, menuAzioni, menuModello, suggerisci, tastoSuggerimenti, tavolozza } from "/scelte.js";
import { PAGINE, mostra } from "/pagine.js";
import { tr } from "/lingua.js";

/** I testi scritti in index.html. Finché non passano di qui, in inglese non si vedono (style.css): così non lampeggiano in italiano. */
function testiFissi() {
  for (const a of ["aria-label", "title", "placeholder"]) for (const e of document.querySelectorAll(`[${a}]`)) e.setAttribute(a, tr(e.getAttribute(a)));
  const g = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; n = g.nextNode();) if (n.data.trim()) n.data = tr(n.data); document.documentElement.dataset.pronta = "";
}
export async function avvia(stato) {
  S.stato = stato; testiFissi(); $("nome").textContent = stato.name; for (const [id, i] of [["menu", "menu"], ["azioni", "punti"], ["apri-pannello", "strati"], ["allega", "graffetta"], ["giu", "giu"], ["chiudi-lato", "x"]]) $(id).append(icona(i)); $("nuova").prepend(icona("piu"));
  document.querySelector("main").append(el("button", { id: "carota", type: "button", onclick: () => pannello("contesto") }));
  $("pagine").append(...PAGINE.map(([id, n, i]) => el("a", { href: "#/" + id, dati: { p: id } }, icona(i), n))); quando("pagina", p => { for (const a of $("pagine").children) a.classList.toggle("on", a.dataset.p === p); if (!p) $("titolo").textContent = S.cur?.chat.title || tr("Nuova chat"); });
  const tema = () => { document.documentElement.dataset.tema = S.stato.settings.tema; }; tema(); quando("impostazioni", tema); quando("scelte", disegnaScelte); quando("cartella", progetto); quando("chat", progetto); quando("stato", () => aggiornaStato());
  const text = $("text"); text.oninput = () => { cresci(); if (!S.caldo && text.value.trim()) scalda(); disegnaScelte(); void suggerisci(); };
  text.onkeydown = e => { if (e.isComposing || tastoSuggerimenti(e)) return; if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void invia(); } else if (e.key === "Tab" && e.shiftKey && conf().workspace) { e.preventDefault(); const l = [0, 1, 3], a = l[(l.indexOf(conf().auto) + 1) % 3]; void cambia({ auto: a }); } else if (e.key === "ArrowUp" && !text.value && S.coda.length) { const q = S.coda.pop(); text.value = q.text; cresci(); annuncia("scelte"); $("coda").lastChild?.remove(); } };
  $("invia").onclick = () => S.occupato && !text.value.trim() && !S.allegati.length ? ferma() : invia(); $("nuova").onclick = nuova; $("menu").onclick = () => document.body.classList.add("nav"); $("velo").onclick = $("chiudi-lato").onclick = () => document.body.classList.remove("nav"); $("modello").onclick = menuModello; $("azioni").onclick = menuAzioni; $("apri-pannello").onclick = () => pannello(); $("giu").onclick = () => giu(true); $("titolo").onclick = prova(rinomina); $("titolo").onkeydown = e => { if (e.key === "Enter") prova(rinomina)(); };
  let tc; $("cerca").oninput = () => { clearTimeout(tc); tc = setTimeout(prova(aggiorna), 200); }; $("allega").onclick = () => $("file").click(); $("file").onchange = e => { void allega([...e.target.files]); e.target.value = ""; }; text.onpaste = e => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); void allega(f); } };
  const s = $("scena"); s.ondragover = e => { e.preventDefault(); $("casella").classList.add("cade"); }; s.ondragleave = e => { if (!s.contains(e.relatedTarget)) $("casella").classList.remove("cade"); }; s.ondrop = e => { e.preventDefault(); $("casella").classList.remove("cade"); if (e.dataTransfer.files.length) void allega([...e.dataTransfer.files]); };
  // Su Mac il tasto si chiama Opzione, e con la N scrive un accento: per questo si guarda anche quale tasto è, non solo che cosa scrive.
  if (/Mac/.test(navigator.platform)) $("nuova").querySelector("kbd").textContent = "⌥ N";
  document.addEventListener("keydown", e => { const fermo = document.querySelector("dialog[open]"); if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (!fermo) tavolozza(); } else if (e.altKey && (e.key.toLowerCase() === "n" || e.code === "KeyN")) { e.preventDefault(); if (!fermo) nuova(); } else if (e.key === "Escape" && !fermo) { if (document.body.classList.contains("nav")) document.body.classList.remove("nav"); else if (S.occupato && $("pagina").hidden) void ferma(); } });
  addEventListener("hashchange", () => { const h = location.hash.slice(1); if (h.startsWith("/")) void mostra(h.slice(1)); else if (h && h !== S.cur?.chat.id) void prova(apri)(h); else if (!$("pagina").hidden) { $("pagina").hidden = true; $("scena").hidden = false; document.body.classList.remove("in-pagina"); annuncia("pagina", ""); } });
  S.bozza.effort = stato.settings.effort; S.bozza.model = stato.settings.model; await Promise.all([progetto(), aggiorna()]); for (const x of stato.avvisi || []) $("scena").prepend(el("p.guasto", { role: "alert" }, x)); const h = location.hash.slice(1); carota(); aggiornaStato(); if (S.chat.some(c => c.id === h)) await prova(apri)(h); else { nuova(); if (h.startsWith("/")) { location.hash = "#" + h; await mostra(h.slice(1)); } else if (!stato.models.length) location.hash = "#/modelli"; } ripristina();
  setInterval(() => { if (!S.occupato && !document.hidden) api("GET", "state").then(x => { S.stato = x; annuncia("stato"); }).catch(() => { $("motore").textContent = tr("Il programma è chiuso"); $("motore").className = "chiuso"; }); }, 15000);
}
/** Agenti e comandi dipendono dalla cartella: possono stare nel progetto. */
async function progetto() { const ws = encodeURIComponent(conf().workspace || ""); try { [S.agenti, S.comandi] = await Promise.all([api("GET", "agents?ws=" + ws), api("GET", "commands?ws=" + ws)]); } catch {} disegnaScelte(); disegnaElenco(); }
function aggiornaStato() { const e = S.stato.engine, m = $("motore"), giu = S.stato.jobs?.some(j => j.state === "scarico" || j.state === "verifico"); m.className = giu ? "lavora" : e.state; m.textContent = giu ? tr("Scarico un modello") : { spento: tr("Modello non in memoria"), caricamento: tr("Carico il modello"), pronto: S.stato.calore > 1 ? tr("Modello in memoria. Il computer è caldo e rallenta") : tr("Modello in memoria") }[e.state] || ""; }
