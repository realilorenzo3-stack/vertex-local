// La carota di ghiaccio: la colonna a destra mostra che cosa occupa il contesto, strato per strato, dal più antico (in fondo) al più recente.
import { $, S, api, avviso, conf, el, icona, prova, quando, sicuro } from "/base.js";
import { PARTI, num } from "/parole.js";
import { differenze } from "/testo.js";
import { tr } from "/lingua.js";

const CONTI = { system: "a", tools: "b", summary: "e", docs: "c", history: "d" }; let vista = "contesto";
export function carota() {
  const c = $("carota"), u = S.uso; if (!c.firstChild) c.append(el("div.vuoto"), ...[...PARTI].reverse().map(([k, n]) => el("div.strato." + CONTI[k], { dati: { k }, title: tr(n) })));
  for (const s of c.querySelectorAll(".strato")) { const n = u?.[s.dataset.k] || 0; s.style.height = n ? `max(3px, ${(n / u.ctx * 100).toFixed(3)}%)` : "0"; s.title = tr`${tr(PARTI.find(p => p[0] === s.dataset.k)[1])}: ${num(n)} token`; } c.setAttribute("aria-label", u ? tr`Contesto: ${num(u.total)} di ${num(u.ctx)} token. Apri i dettagli` : tr("Contesto vuoto. Apri i dettagli")); c.classList.toggle("piena", !!u && u.total > u.limit * .8); if ($("pannello").classList.contains("on") && vista === "contesto") disegna();
}
const aperto = () => $("pannello").classList.contains("on");
export function pannello(v, forza) { if (aperto() && (!v || v === vista) && !forza) { $("pannello").classList.remove("on"); document.body.classList.remove("con-pannello"); localStorage.pannello = ""; return; } if (v) vista = v; $("pannello").classList.add("on"); document.body.classList.add("con-pannello"); if (innerWidth > 1180) localStorage.pannello = vista; disegna(); }
const disegna = prova(async () => {
  const p = $("pannello"), tab = (id, n) => el("button" + (vista === id ? ".on" : ""), { role: "tab", "aria-selected": vista === id, onclick: () => { vista = id; disegna(); } }, n), testa = el("div.schede", { role: "tablist" }, tab("contesto", tr("Contesto")), tab("file", tr("File cambiati")), el("span.spazio"), el("button.icona", { "aria-label": tr("Chiudi"), onclick: () => pannello() }, icona("x")));
  if (vista === "contesto") {
    const u = S.uso; p.replaceChildren(testa, !u ? el("p.tenue", S.cur?.rows.length ? tr("Si calcola quando il modello è in memoria: scrivi la prima lettera e si carica.") : tr("Ancora vuoto. Qui vedi che cosa legge il modello a ogni richiesta, e quanto pesa.")) : el("div",
      el("p.grande", num(u.total), el("small", tr` di ${num(u.ctx)} token`)), el("dl.parti", el("div", el("dt", el("i.libero"), tr("Liberi")), el("dd", num(Math.max(0, u.ctx - u.total)))), ...[...PARTI].reverse().filter(([k]) => u[k]).map(([k, n]) => el("div", el("dt", el("i." + CONTI[k]), tr(n)), el("dd", num(u[k]))))),
      el("p.tenue", tr`Oltre ${num(u.limit)} si fa spazio da solo: escono prima i testi già usati, che restano ritrovabili, poi i messaggi più vecchi diventano un riassunto.`), S.cur?.chat.summary ? el("details", el("summary", tr("Leggi il riassunto")), el("p.riassunto", S.cur.chat.summary)) : null)); return;
  }
  const id = S.cur?.chat.id, l = id ? await api("GET", `chats/${id}/diff`) : []; if (vista !== "file" || id !== S.cur?.chat.id) return; p.replaceChildren(testa, ...(l.length ? l.map((d, i) => el("details.modifica", { open: i < 3 }, el("summary", el("code", d.path), el("span.piu", "+" + d.add), el("span.meno", "−" + d.del), d.state === "modificato" ? null : el("span.tenue", { nuovo: tr("nuovo"), eliminato: tr("eliminato") }[d.state] || tr(d.state))), differenze(d.rows, d.path), d.more ? el("p.tenue", tr`Altre ${num(d.more)} righe non mostrate`) : null)) : [el("p.tenue", conf().workspace ? tr("In questa chat nessun file è cambiato.") : tr("Qui compaiono i file cambiati dal modello, riga per riga. Serve una chat con una cartella."))]));
});
/** agente: solo le modifiche fatte da lui. */
export async function annullaDa(turno, riapri, agente) {
  if (!await sicuro(tr("Annullare le modifiche?"), agente ? tr("I file cambiati da questo agente tornano com'erano prima. Le altre modifiche restano.") : tr("I file tornano com'erano prima di questo messaggio. Si annullano anche le modifiche dei messaggi successivi."), tr("Annulla le modifiche"))) return; const r = await api("POST", `chats/${S.cur.chat.id}/undo`, { turn: turno, solo: !!agente });
  avviso(r.skipped.length ? (r.done.length ? tr`Riportati a prima: ${r.done.length}.` + " " : "") + tr`Lasciati com'erano, perché cambiati da te nel frattempo, troppo grandi o aperti in un altro programma: ${r.skipped.join(", ")}` : r.done.length === 1 ? tr("1 file riportato a prima") : tr`${r.done.length} file riportati a prima`); await riapri();
}
quando("uso", carota); quando("chat", () => { if (aperto()) disegna(); }); quando("fine", () => { if (aperto() && vista === "file") disegna(); });
export const ripristina = () => { if (localStorage.pannello && innerWidth > 1180) pannello(localStorage.pannello, true); };
