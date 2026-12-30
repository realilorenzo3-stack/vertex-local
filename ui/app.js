// Avvio. Questo file non importa nulla: se in memoria c'è ancora una versione vecchia, deve comunque riuscire a dirlo.
const VERSIONE = "0.8.3";
const fermo = (titolo, testo) => { document.title = titolo; document.body.replaceChildren(Object.assign(document.createElement("div"), { className: "fermo" })); const d = document.body.firstChild, h = document.createElement("h1"), p = document.createElement("p"); h.textContent = titolo; p.textContent = testo; d.append(h, p); };
try {
  const s = await fetch("/api/state").then(r => r.json());
  if (s.version !== VERSIONE) fermo("Aggiornamento pronto", "È ancora aperta la versione precedente. Chiudi la finestra del terminale che la tiene attiva, avvia di nuovo il programma e ricarica questa pagina.");
  else (await import("/avvio.js")).avvia(s);
} catch (e) { fermo("Non risponde", "Il programma è chiuso, oppure si sta ancora avviando. Avvialo e ricarica questa pagina."); console.error(e); }
