// Come si vedono i messaggi: quello dell'utente, la risposta, i passaggi fatti con gli strumenti.
import { api, copia, el, icona, prova } from "/base.js";
import { argText, docText, durata, esitoBreve, nomeStrumento, num } from "/parole.js";
import { differenze, md, primaDopo } from "/testo.js";

const ICONE = { list: "cartella", search: "cerca", read: "file", edit: "matita", write: "matita", run: "terminale", web_search: "web", web_read: "web", explore: "cerca", recall: "strati", delegate: "squadra" };
export function utente(r, azioni) {
  const m = r.meta || {}, note = el("div.note"), w = el("article.utente", (m.images || []).map(f => el("img", { src: "/files/" + encodeURIComponent(f), alt: "Immagine allegata" })), r.content ? el("div.bolla", r.content) : null, note);
  w.note = (docs, ricordi) => note.replaceChildren(...(docs || []).map(d => el("span", icona("file"), docText(d))), ...(ricordi ? [el("span", icona("strati"), ricordi === 1 ? "1 ricordo di questa chat" : ricordi + " ricordi di questa chat")] : [])); w.note(m.docs, m.recalled?.length);
  if (azioni?.length) w.append(el("div.azioni", azioni.map(a => el("button", { type: "button", title: a.nome, "aria-label": a.nome, onclick: a.f }, icona(a.icona))))); return w;
}
const righe = n => n === 1 ? "1 passaggio" : n + " passaggi";
export function risposta(giu = () => {}) {
  const stato = el("div.stato", el("span.testo"), el("span.barretta", el("i")), el("span.tempo")), w = el("article.risposta", stato), passi = new Map(); let parte = null, gruppo = null, disegno = 0, da = Date.now(), orologio = 0; stato.hidden = true;
  const testo = () => parte ??= (() => { chiudiGruppo(); const p = { pensa: null, box: el("div.md"), testo: "", pensiero: "" }; w.insertBefore(p.box, stato); return p; })(), chiudiGruppo = () => { gruppo = null; };
  const metti = e => { if (!gruppo) { gruppo = el("details.passi", { open: true, dati: { n: 0 } }, el("summary")); w.insertBefore(gruppo, stato); } gruppo.append(e); gruppo.dataset.n = +gruppo.dataset.n + 1; gruppo.firstChild.textContent = righe(+gruppo.dataset.n); };
  const io = {
    w, vivo() { da = Date.now(); orologio = setInterval(() => { stato.querySelector(".tempo").textContent = durata(Date.now() - da); }, 500); }, ferma() { clearInterval(orologio); io.stato(""); },
    stato(t, fatto, totale) { stato.hidden = !t; stato.firstChild.textContent = t || ""; const b = stato.children[1]; b.hidden = !totale; if (totale) b.firstChild.style.width = Math.min(100, fatto / totale * 100) + "%"; giu(); },
    pensa(x, aperto) { const p = testo(); if (!p.pensa) { p.corpo = el("div"); p.pensa = el("details.pensa", { open: !!aperto }, el("summary", "Ragionamento"), p.corpo); w.insertBefore(p.pensa, p.box); } p.pensiero += x; p.corpo.textContent = p.pensiero; giu(); },
    testo(x, subito) { const p = testo(); if (p.pensa?.open && !p.testo) p.pensa.open = false; p.testo += x; const d = () => { disegno = 0; md(p.box, p.testo); giu(); }; if (subito) d(); else disegno ||= setTimeout(d, 60); },
    passo(id, nome, args = {}) {
      parte = null; const corpo = el("div.corpo"), esito = el("span.esito"), d = el("details.passo.corre", el("summary", icona(ICONE[nome] || "spina"), el("b", nomeStrumento(nome)), el("code", argText(nome, args)), esito), corpo); if (nome === "edit") corpo.append(primaDopo(args.old || "", args.new || "", args.path || "")); else if (nome === "write") corpo.append(primaDopo("", args.content || "", args.path || "")); else if (nome === "run") corpo.append(el("pre.comando", args.command || "")); else if (nome === "delegate") corpo.append(el("p", args.task || "")); else if (!argText(nome, args) || nome.includes("_") && !ICONE[nome]) corpo.append(el("pre", JSON.stringify(args, null, 2)));
      const p = { d, corpo, esito, nome, args, da: Date.now() }; passi.set(id, p); metti(d); giu(); return p;
    },
    dentro(id, nome, args, x, errore) { const p = passi.get(id); if (!p) return; let l = p.corpo.querySelector(".interni"); if (!l) { p.corpo.append(l = el("div.interni")); if (x === undefined) p.d.open = true; } const testa = [el("b", nomeStrumento(nome) + " "), el("code", argText(nome, args || {}))]; l.append(x === undefined ? el("div" + (errore ? ".errore" : ""), testa) : el("details" + (errore ? ".errore" : ""), el("summary", testa), el("pre", x))); p.n = (p.n || 0) + 1; p.esito.textContent = righe(p.n); giu(); },
    esito(id, x, errore, vivo) { const p = passi.get(id); if (!p) return; p.d.classList.remove("corre"); const ms = vivo ? Date.now() - p.da : 0, b = esitoBreve(p.nome, x, errore); if (errore) p.d.classList.add("errore"); p.esito.textContent = [errore ? b : p.n ? righe(p.n) : p.nome === "edit" ? "" : b, ms > 3000 ? durata(ms) : ""].filter(Boolean).join(", "); if (p.nome !== "edit" && p.nome !== "write" || errore) p.corpo.append(el("pre", x)); if (vivo && p.n) p.d.open = false; giu(); },
    verifica(v) { parte = null; metti(el("details.passo" + (v.ok ? ".buona" : ".errore"), el("summary", icona(v.ok ? "ok" : "x"), el("b", v.ok ? "Verifica superata" : "Verifica fallita"), el("code", v.cmd), el("span.esito")), el("div.corpo", el("pre", v.x || v.out || "(nessun output)")))); giu(); },
    chiedi(e, fatto) {
      const a = e.args || {}, titolo = e.ext ? `Usare ${e.ext.tool} di ${e.ext.server}?` : { run: "Eseguire questo comando?", edit: `Modificare ${a.path}?`, write: `Scrivere ${a.path}?` }[e.name] || nomeStrumento(e.name), corpo = e.ext ? el("pre", JSON.stringify(e.ext.args, null, 2)) : e.name === "run" ? el("pre.comando", a.command) : e.name === "edit" ? primaDopo(a.old, a.new, a.path) : primaDopo("", a.content || "", a.path);
      const rispondi = (ok, always) => prova(async () => { b.remove(); fatto?.(); await api("POST", "approve/" + e.key, { ok, always }); })(), b = el("div.conferma", { role: "group", "aria-label": titolo }, el("h3", titolo), corpo, el("div.fila", el("button.primo", { onclick: () => rispondi(true) }, e.name === "run" && !e.ext ? "Esegui" : "Consenti"), e.rule ? el("button", { onclick: () => rispondi(true, true) }, e.ext ? "Sempre, per questo strumento" : "Sempre, questo comando") : null, el("button", { onclick: () => rispondi(false) }, "Rifiuta"))); w.insertBefore(b, stato); giu(); return b;
    },
    errore(x) { w.insertBefore(el("p.guasto", { role: "alert" }, x), stato); giu(); },
    piede(m, o = {}) {
      w.querySelectorAll(".conferma").forEach(x => x.remove()); for (const g of w.querySelectorAll(".passi")) if (+g.dataset.n > 4) g.open = false; for (const p of w.querySelectorAll(".corre")) p.classList.remove("corre");
      if (m?.files?.length) w.append(el("div.cambiati", el("div.testa", el("b", m.files.length === 1 ? "1 file cambiato" : m.files.length + " file cambiati"), el("span.spazio"), o.vedi ? el("button", { onclick: o.vedi }, "Mostra") : null, o.annulla ? el("button", { onclick: o.annulla }, icona("annulla"), "Annulla") : null), m.files.map(x => el("div.riga", el("code", x.path), el("span.piu", "+" + x.add), el("span.meno", "−" + x.del), x.created ? el("span.tenue", "nuovo") : null))));
      const s = m?.stats, t = o.testo?.() || ""; w.append(el("div.piede", t ? el("button", { title: "Copia la risposta", onclick: e => copia(t, e.currentTarget) }, icona("copia")) : null, o.rifai ? el("button", { title: "Rifai la risposta", "aria-label": "Rifai la risposta", onclick: o.rifai }, icona("rifai")) : null, m?.stopped ? el("span.ambra", "Fermata") : null, m?.cut ? el("span.ambra", m.loop ? "Fermata: il modello si ripeteva" : "Troncata: scrivi “continua”") : null, s ? el("span", { title: `Prima parola dopo ${durata(s.firstTokenMs || 0)}` }, [...(s.blind ? [`${num(s.prompt)} token nel contesto`] : [`${num(s.evaluated)} token letti`, ...(s.cached ? [`${num(s.cached)} riusati`] : [])]), `${num(s.output)} scritti a ${Math.round(s.tgSpeed || 0)}/s`, durata(s.totalMs || 0)].join(" · ")) : null));
    },
  }; return io;
}
export { differenze };
