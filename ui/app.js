// Avvio. Questo file non importa nulla: se in memoria c'è ancora una versione vecchia, deve comunque riuscire a dirlo. Per questo i suoi testi sono qui in tutte e due le lingue.
const VERSIONE = "0.10.0";
const inglese = document.documentElement.lang === "en", fermo = (titolo, testo) => { document.title = titolo; document.body.replaceChildren(Object.assign(document.createElement("div"), { className: "fermo" })); const d = document.body.firstChild, h = document.createElement("h1"), p = document.createElement("p"); h.textContent = titolo; p.textContent = testo; d.append(h, p); };
try {
  const s = await fetch("/api/state").then(r => r.json());
  if (s.version !== VERSIONE) inglese ? fermo("Update ready", "The previous version is still open. Close the terminal window that keeps it running, start the program again and reload this page.") : fermo("Aggiornamento pronto", "È ancora aperta la versione precedente. Chiudi la finestra del terminale che la tiene attiva, avvia di nuovo il programma e ricarica questa pagina.");
  else (await import("/avvio.js")).avvia(s);
} catch (e) { inglese ? fermo("Not responding", "The program is closed, or it is still starting. Start it and reload this page.") : fermo("Non risponde", "Il programma è chiuso, oppure si sta ancora avviando. Avvialo e ricarica questa pagina."); console.error(e); }
