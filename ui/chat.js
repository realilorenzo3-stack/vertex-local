// La conversazione: aprire, scrivere, inviare, seguire la risposta.
import { $, S, annuncia, api, avviso, conf, dialogo, el, elenco, icona, notifica, prova, quando, sicuro } from "/base.js";
import { gruppo, lanci, nomeCartella, nominati, num, quando as tempo, spazio } from "/parole.js";
import { resoconto, risposta, utente } from "/messaggi.js";
import { squadra } from "/squadra.js";
import { annullaDa, pannello } from "/pannello.js";
import { ghiacciaio } from "/ghiaccio.js";
import { INGLESE, dopo, tr } from "/lingua.js";

const filo = $("filo"), mess = $("messaggi"), text = $("text"); let attaccato = true, daMessaggio = 0, salto = 0;
filo.addEventListener("scroll", () => { attaccato = filo.scrollHeight - filo.scrollTop - filo.clientHeight < 70; $("giu").hidden = attaccato; }, { passive: true });
export const giu = forza => { if (forza) attaccato = true; if (attaccato && !salto) salto = requestAnimationFrame(() => { salto = 0; filo.scrollTop = filo.scrollHeight; }); };
const uso = u => { S.uso = u; annuncia("uso"); }; export const cresci = () => { text.style.height = "auto"; text.style.height = Math.min(text.scrollHeight, innerHeight * .4) + "px"; };

// ---------- elenco ----------
export async function aggiorna() { const q = $("cerca").value.trim(); S.chat = await api("GET", "chats" + (q ? "?q=" + encodeURIComponent(q) : "")); disegnaElenco(); }
export function disegnaElenco() {
  const n = $("chat"); let g; n.replaceChildren(...S.chat.flatMap(c => { const k = gruppo(c.updated), t = k !== g ? [el("h2", k)] : []; g = k; return [...t, el("div.voce-chat" + (c.id === S.cur?.chat.id ? ".on" : ""), el("button.t", { title: `${c.title}\n${tempo(c.updated)}`, onclick: prova(() => apri(c.id)), "aria-current": c.id === S.cur?.chat.id ? "page" : null }, el("span", c.title), c.workspace ? el("small", nomeCartella(c.workspace)) : null), el("button.icona", { "aria-label": tr`Elimina ${c.title}`, onclick: prova(() => elimina(c)) }, icona("cestino")))]; }));
  if (!S.chat.length) n.append(el("p.tenue", $("cerca").value ? tr("Nessun risultato") : tr("Le chat compariranno qui."))); else if (S.chat.length >= ($("cerca").value.trim() ? 100 : 500)) n.append(el("p.tenue", $("cerca").value.trim() ? tr("Sono le 100 più recenti: aggiungi una parola per trovare le altre.") : tr("Le chat più vecchie si trovano con la ricerca qui sopra.")));
}
export async function elimina(c) { if (!await sicuro(tr("Eliminare la chat?"), tr`“${c.title}” e i suoi allegati vengono eliminati dal computer. I file della tua cartella non si toccano.`, tr("Elimina"))) return; await api("DELETE", "chats/" + c.id); if (S.cur?.chat.id === c.id) { S.occupato = false; nuova(); } await aggiorna(); }

// ---------- vista ----------
function vuota() {
  const c = conf(), b = (i, t, n, f) => el("button", { onclick: f }, icona(i), el("b", t), el("small", n)); const d = el("div.vuota", el("h2", tr("Che cosa ti serve?")), el("p", c.workspace ? tr`Il modello può lavorare sui file di ${nomeCartella(c.workspace)}.` : tr("Il modello riceve solo il tuo messaggio e poche righe di istruzioni. Il resto lo aggiungi tu, quando serve.")),
    el("div.inizi", c.workspace ? b("file", tr("Spiega il progetto"), tr("parte da ciò che fa"), () => scrivi(tr("/spiega "))) : b("cartella", tr("Apri una cartella"), tr("legge e modifica i tuoi file"), () => $("s-cartella").click()), c.workspace ? b("verifica", tr("Cerca difetti"), tr("nelle ultime modifiche"), () => scrivi(tr("/revisiona "))) : b("graffetta", tr("Chiedi a un documento"), tr("PDF, Word, Excel, immagini"), () => $("allega").click()), b("web", c.web ? tr("Web acceso") : tr("Cerca sul web"), c.web ? tr("può leggere pagine") : tr("con gli indirizzi delle fonti"), () => cambia({ web: !conf().web })), b("squadra", tr("Usa gli agenti"), tr("più lavori insieme, ognuno per conto suo"), () => $("s-agenti").click()))); return [d, ghiacciaio()];
}
export const scrivi = t => { text.value = t; cresci(); text.focus(); text.setSelectionRange(t.length, t.length); text.dispatchEvent(new Event("input")); };
export function disegna(fermo) {
  const c = S.cur, dove = fermo && !attaccato ? filo.scrollTop : -1; squadra(c?.agenti || [], c?.chat.id || ""); $("titolo").textContent = c?.chat.title || tr("Nuova chat"); $("titolo").title = c ? tr("Clicca per cambiare nome") : ""; document.title = (c ? c.chat.title + " · " : "") + S.stato.name; document.body.classList.toggle("inizio", !c?.rows.length && !S.occupato); mess.replaceChildren(); uso(c?.usage || null); annuncia("scelte");
  if (!c?.rows.length) { mess.append(...vuota()); return; }
  let box = null, user = null, testo = "", meta = null, annulla = 0; const fine = () => { if (box) chiudi(); attende = false; for (const r of lanciati.splice(0)) mess.append(bollaLancio(r)); }, chiudi = () => { const t = testo, u = user, a = annulla; box.piede(meta, { testo: () => t, rifai: u && u.id >= c.chat.keepFrom ? () => rifai(u) : null, annulla: a ? prova(() => annullaDa(a, () => apri(c.chat.id))) : null, vedi: () => pannello("file", true) }); box = null; }; const lanciati = []; let attende = false;
  for (const r of c.rows) {
    // Un agente avviato mentre il modello rispondeva: la richiesta si mostra dopo la risposta, non in mezzo.
    if (r.meta.lancio) { if (r.content || r.meta.docs) { if (box || attende) lanciati.push(r); else mess.append(bollaLancio(r)); } continue; }
    if (r.id === c.chat.keepFrom && c.chat.summary) { fine(); mess.append(el("details.riassunto", el("summary", tr("Da qui in su il modello ricorda solo un riassunto")), el("p", c.chat.summary))); } if (r.role === "user" && r.meta.auto) { if (!r.meta.goes) box?.capo(); continue; }
    if (r.meta.agente) { fine(); const a = r.meta.agente; mess.append(resoconto(r, { annulla: r.undo && a.files?.length ? prova(() => annullaDa(a.turno, () => apri(c.chat.id), a.nome)) : null, vedi: () => pannello("file", true) }), ...(r.meta.avvisi || []).map(notaAvviso)); continue; }
    if (r.role === "user") { fine(); attende = true; user = r; annulla = r.undo ? r.id : 0; mess.append(utente(r, [...(r.id >= c.chat.keepFrom ? [{ icona: "matita", nome: tr("Riscrivi e rimanda"), f: () => riscrivi(r) }] : []), { icona: "ramo", nome: tr("Continua da qui in una copia"), f: prova(() => duplica(r.id, r.content)) }]), ...(r.meta.avvisi || []).map(notaAvviso)); continue; } if (!box) { box = risposta(); mess.append(box.w); }
    if (r.role === "assistant") { if (r.reasoning) box.pensa(r.reasoning); if (r.content) box.testo(r.content, true); testo = r.content; meta = r.meta; for (const k of elenco(r.calls)) { let a = {}; try { a = JSON.parse(k.function.arguments); } catch {} box.passo(k.id, k.function.name, a); } if (r.meta.verify) box.verifica(r.meta.verify); }
    else { for (const k of r.kids || []) box.dentro(r.callId, k.name, k.args, k.x, k.error); box.esito(r.callId, r.content, r.meta.error); }
  } fine(); if (dove >= 0) filo.scrollTop = dove; else giu(true);
}
const bollaLancio = r => utente(r, [{ icona: "matita", nome: tr("Riprendi il testo"), f: () => scrivi(r.content) }]);
/** Un agente ha finito: il suo resoconto è già nella chat. Se il modello sta rispondendo arriva alla fine della risposta. */
quando("resoconto", prova(async id => { if (S.occupato || S.cur?.chat.id !== id) return; const c = await api("GET", "chats/" + id); if (S.occupato || S.cur?.chat.id !== id) return; S.cur = c; disegna(true); annuncia("fine"); if (document.hidden) notifica(tr("Un agente ha finito"), c.chat.title); aggiorna().catch(() => {}); }));
const notaAvviso = x => el("p.nota-avviso", { role: "status" }, x);
const chiudiPagina = () => { $("pagina").hidden = true; $("scena").hidden = false; document.body.classList.remove("nav", "in-pagina"); annuncia("pagina", ""); };
export async function apri(id) {
  if (S.occupato && S.cur?.chat.id === id) return chiudiPagina(); if (S.occupato) S.segue = null; const c = await api("GET", "chats/" + id); S.occupato = false; S.coda = []; S.cur = c; S.allegati = []; daMessaggio = 0; chiudiPagina(); disegnaAllegati(); disegnaCoda(); disegna(); disegnaElenco(); location.hash = id; annuncia("chat"); text.focus();
  // Risposta ancora in corso, magari avviata prima di ricaricare la pagina o dal terminale: si riprende a seguirla.
  if (c.running) { const u = c.rows.findLast(r => r.role === "user" && !r.meta.auto && !r.meta.lancio && !r.meta.agente), poi = u ? c.rows.filter(r => r.id > u.id && r.meta.lancio && r.content) : []; if (u) { c.rows = c.rows.filter(r => r.id < u.id); disegna(); } await segui(id, () => fetch(`/api/chats/${id}/live`), { text: u?.content || "", images: u?.meta.images || [] }, poi); }
  else { S.caldo = false; if (c.rows.length && S.stato.engine?.state === "pronto" && S.stato.engine.model === c.chat.model) scalda(); } // leggere una vecchia chat non carica il modello
}
export function nuova() { if (S.occupato) S.segue = null; S.occupato = false; const w = S.bozza.workspace; S.cur = null; S.allegati = []; S.coda = []; daMessaggio = 0; S.bozza = { workspace: w, web: false, auto: S.bozza.auto === 2 ? 0 : S.bozza.auto, verify: w ? S.bozza.verify : "", effort: S.stato.settings.effort, model: S.stato.settings.model, agent: "", mcp: [], team: false }; S.caldo = false; chiudiPagina(); disegnaAllegati(); disegnaCoda(); disegna(); disegnaElenco(); history.replaceState(null, "", "/"); annuncia("chat"); text.focus(); }
async function assicura() { if (!S.cur) { const c = await api("POST", "chats", S.bozza); S.cur = { chat: c, rows: [], docs: [], usage: null }; history.replaceState(null, "", "#" + c.id); } return S.cur.chat.id; }
export const cambia = prova(async p => { if (S.occupato) return avviso(tr("Aspetta la fine della risposta, o fermala.")); if (S.cur) S.cur.chat = await api("PATCH", "chats/" + S.cur.chat.id, p); else Object.assign(S.bozza, p); if ("workspace" in p) annuncia("cartella"); if (!S.cur?.rows.length) disegna(); else annuncia("scelte"); if (S.caldo || "workspace" in p || "web" in p || "agent" in p || "mcp" in p) scalda(); });
/** Prepara il modello mentre l'utente scrive: la prima parola arriva prima. */
let tc; export const scalda = () => { S.caldo = true; if (S.occupato || !S.stato.models.length) return; clearTimeout(tc); tc = setTimeout(() => { if (S.occupato) return; const { mcp, ...b } = S.bozza; api("POST", "warm", S.cur ? { chat: S.cur.chat.id, docs: S.allegati.filter(a => a.id).map(a => a.id) } : { draft: { ...b, mcp: JSON.stringify([...mcp].sort()) } }).catch(() => {}); }, 150); };
export async function duplica(prima, testo) { const c = await api("POST", `chats/${S.cur.chat.id}/fork`, prima ? { before: prima } : {}); S.occupato = false; await aggiorna(); await apri(c.id); if (testo) scrivi(testo); avviso(tr("Sei in una copia. L'originale è rimasta com'era.")); }
export async function rinomina() { if (!S.cur) return; const i = el("input", { value: S.cur.chat.title, maxLength: 120 }), v = await dialogo(tr("Nome della chat"), i, [{ nome: tr("Annulla"), v: "" }, { nome: tr("Salva"), v: "ok", primo: true }]); if (!v || !i.value.trim()) return; S.cur.chat = await api("PATCH", "chats/" + S.cur.chat.id, { title: i.value }); $("titolo").textContent = S.cur.chat.title; await aggiorna(); }
export async function esporta() { if (!S.cur) return; const e = await api("GET", `chats/${S.cur.chat.id}/export`), a = el("a", { href: URL.createObjectURL(new Blob([e.text], { type: "text/markdown" })), download: e.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

// ---------- allegati e coda ----------
export function disegnaAllegati() { $("allegati").replaceChildren(...(daMessaggio ? [el("span.riscrive", icona("matita"), tr("Riscrivi: sostituisce il messaggio e ciò che segue"), el("button", { "aria-label": tr("Lascia stare"), onclick: () => { daMessaggio = 0; text.value = ""; cresci(); disegnaAllegati(); } }, icona("x")))] : []), ...S.allegati.map(a => el("span" + (a.attesa ? ".attesa" : ""), icona("file"), a.nome, a.pagine ? el("small", tr`${a.pagine} pagine`) : null, el("button", { "aria-label": tr`Togli ${a.nome}`, onclick: () => { S.allegati = S.allegati.filter(x => x !== a); disegnaAllegati(); } }, icona("x"))))); }
export const allega = prova(async fs => { const id = await assicura(); await Promise.all([...fs].map(async f => { const a = { nome: f.name || "immagine.png", attesa: true }; S.allegati.push(a); disegnaAllegati(); try { const r = await api("POST", `chats/${id}/files?name=${encodeURIComponent(a.nome)}`, f, true); Object.assign(a, { id: r.id, immagine: r.image, pagine: r.pages, attesa: false }); } catch (e) { S.allegati = S.allegati.filter(x => x !== a); avviso(e.message); } disegnaAllegati(); })); if (S.allegati.some(a => a.id)) scalda(); });
export function disegnaCoda() { $("coda").replaceChildren(...S.coda.map(q => el("div", el("span", q.text || tr("(allegati)")), el("button", { onclick: () => { S.coda = S.coda.filter(x => x !== q); riprendi(q); disegnaCoda(); } }, tr("Riprendi##messaggio in coda")), S.occupato ? null : el("button", { onclick: () => { S.coda = S.coda.filter(x => x !== q); disegnaCoda(); void manda(q); } }, tr("Invia ora"))))); }
function riscrivi(r) { if (S.occupato) return avviso(tr("Aspetta la fine della risposta, o fermala.")); daMessaggio = r.id; S.allegati = [...(r.meta.docs || []).map(d => ({ nome: d.name, id: d.id })), ...(r.meta.images || []).map(x => ({ nome: tr("immagine"), immagine: x }))]; disegnaAllegati(); scrivi(r.content); }
const rifai = prova(async u => { if (S.occupato) return; S.cur.rows = S.cur.rows.filter(x => x.id < u.id); disegna(); await manda({ text: u.content, docs: (u.meta.docs || []).map(d => d.id), images: u.meta.images || [], from: u.id }); });

// ---------- invio ----------
export const ferma = prova(async () => { if (S.cur) await api("POST", `chats/${S.cur.chat.id}/stop`); });
export const invia = prova(async () => {
  const testo = text.value.trim(), a = S.allegati; if (a.some(x => x.attesa)) return avviso(tr("Sto ancora leggendo gli allegati.")); if (!testo && !a.length) return S.occupato ? ferma() : undefined; if (!S.stato.models.length) return location.hash = "#/modelli"; const l = lanci(testo, S.agenti); if (l) return avvia(testo, a, l);
  const q = { text: testo, docs: a.filter(x => x.id).map(x => x.id), images: a.filter(x => x.immagine).map(x => x.immagine), ...(daMessaggio ? { from: daMessaggio } : {}) }, da = daMessaggio; q.riprendi = () => { daMessaggio = da; S.allegati = [...a, ...S.allegati]; scrivi(testo); disegnaAllegati(); }; if (q.from) S.cur.rows = S.cur.rows.filter(x => x.id < q.from); daMessaggio = 0; S.allegati = []; text.value = ""; cresci(); disegnaAllegati(); if (S.occupato) { S.coda.push(q); return disegnaCoda(); } if (q.from) disegna(); await manda(q);
});
/** "@revisore controlla…": gli agenti partono subito, anche mentre il modello risponde, e con la chat si può continuare. */
async function avvia(testo, a, l) {
  if (a.some(x => x.immagine)) return avviso(tr("Gli agenti leggono i documenti, non le immagini: togli l'immagine, oppure scrivi un messaggio normale.")); if (l.some(x => !x.compito)) return avviso(tr("Scrivi anche il compito, dopo il nome dell'agente.")); const docs = a.filter(x => x.id).map(x => x.id);
  daMessaggio = 0; S.allegati = []; text.value = ""; cresci(); disegnaAllegati(); annuncia("scelte"); let id; try { id = await assicura(); const r = await api("POST", `chats/${id}/agents`, { text: testo, docs }); if (S.cur?.chat.id !== id) return; if (S.occupato) { mess.append(bollaLancio({ content: testo, meta: {} })); squadra([...(S.cur.agenti || []).filter(x => !r.some(y => y.id === x.id)), ...r], id); return giu(true); } } catch (e) { S.allegati = [...a, ...S.allegati]; if (!text.value) scrivi(testo); disegnaAllegati(); throw e; }
  const c = await api("GET", "chats/" + id); if (S.cur?.chat.id === id && !S.occupato) { S.cur = c; disegna(); } await aggiorna();
}
/** Un messaggio non partito torna nella casella com'era: testo, allegati, e la scritta se ne sostituisce un altro. */
const riprendi = q => q.riprendi ? q.riprendi() : q.from ? undefined : scrivi(q.text);
async function manda(q) {
  S.occupato = true; let id; try { id = await assicura(); if (conf().workspace) for (const f of nominati(q.text)) try { const r = await api("POST", `chats/${id}/mention`, { path: f }); if (!q.docs.includes(r.id)) q.docs.push(r.id); } catch {} } catch (e) { S.occupato = false; if (!text.value) riprendi(q); avviso(e.message); return; }
  await segui(id, () => fetch(`/api/chats/${id}/send`, { method: "POST", headers: { "x-vertex": "1", "content-type": "application/json" }, body: JSON.stringify(q) }), q);
}
/** Segue una risposta, appena chiesta o già in corso. Cambiando chat si smette di guardarla, ma continua. */
async function segui(id, avvia, q, poi = []) {
  const io = S.segue = {}, qui = () => S.segue === io; S.occupato = true; document.body.classList.remove("inizio"); mess.querySelector(".vuota")?.remove(); mess.querySelector(".paesaggio")?.remove(); const u = utente({ content: q.text, meta: { images: q.images } }), box = risposta(() => giu()); mess.append(u, box.w, ...poi.map(bollaLancio)); box.vivo(); box.stato(tr("Preparo")); giu(true); annuncia("scelte"); let guasto = "", preso = false, fermata = false; const da = Date.now(), ac = new AbortController();
  try {
    const r = await avvia(); if (!r.ok) throw new Error((await r.json()).error); const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = "";
    for (;;) {
      const { value, done } = await rd.read(); if (done) break; if (!qui()) { rd.cancel().catch(() => {}); break; } buf += value; let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const e = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        switch (e.t) {
          case "stato": box.stato(e.x); if (e.carica) { S.stato.engine.state = "caricamento"; annuncia("stato"); } break; case "avviso": mess.insertBefore(notaAvviso(e.x), u.nextSibling); break; case "utente": preso = true; u.note(e.docs, e.recalled); box.stato(tr("Legge##stato")); api("GET", "state").then(x => { S.stato = x; annuncia("stato"); }).catch(() => {}); aggiorna().then(() => { const c = S.chat.find(x => x.id === id); if (c && qui()) { S.cur.chat.title = c.title; $("titolo").textContent = c.title; document.title = c.title + " · " + S.stato.name; } }).catch(() => {}); break;
          case "leggo": box.stato(e.n > 600 ? tr`Legge ${num(e.d)} di ${num(e.n)} token` : tr("Legge##stato"), e.d, e.n > 600 ? e.n : 0); break; case "contesto": uso(e); break; case "spazio": mess.insertBefore(el("p.nota-spazio", icona("strati"), spazio(e)), u); break;
          case "pensa": box.stato(tr("Ragiona")); box.pensa(e.x, true); break; case "testo": box.stato(""); box.testo(e.x); break; case "ritira": box.ritira(); break; case "strumento": box.stato(tr("Lavora")); box.passo(e.id, e.name, e.args); if (e.name === "delegate") box.attesa(e.id); break; case "agente": box.parte(e.id); break; case "esplora": box.stato(tr("Lavora")); box.dentro(e.id, e.name, e.args); break;
          case "verifica": box.verifica(e); box.stato(tr("Legge##stato")); break; case "conferma": box.stato(tr("Aspetta la tua conferma")); box.chiedi(e, () => box.stato(tr("Lavora"))); if (document.hidden) notifica(tr("Serve una conferma"), e.args?.command || e.args?.path || e.name); break; case "esito": box.esito(e.id, e.x, e.error, true); box.stato(tr("Legge##stato")); break; case "errore": guasto = e.x; break; case "fine": fermata = !!e.stopped; break;
        }
      }
    }
  } catch (e) { guasto = e.message; } void ac; box.ferma(); if (!qui()) return;
  S.occupato = false; const perso = guasto && guasto !== "Interrotto" && !preso && !text.value; if (perso) riprendi(q); if (document.hidden && Date.now() - da > 15000 && !guasto) notifica(tr("Risposta pronta"), S.cur.chat.title);
  try { S.cur = await api("GET", "chats/" + id); } catch { return; } if (!qui()) return; disegna(); if (guasto && guasto !== "Interrotto") { mess.append(el("p.guasto", { role: "alert" }, guasto)); giu(); } annuncia("fine"); disegnaCoda(); aggiorna().catch(() => {}); annuncia("stato"); if (guasto) api("GET", "state").then(x => { S.stato = x; annuncia("stato"); }).catch(() => {}); if (!$("pagina").hidden) return; if (document.activeElement === document.body) text.focus();
  if (S.coda.length && !fermata && !guasto) { const x = S.coda.shift(); disegnaCoda(); return manda(x); }
  // Fine del piano: si decide con un clic.
  if (conf().auto === 3 && conf().workspace && !guasto && !fermata) { const via = dopo("Procedi con il piano."), p = async a => { b.remove(); await cambia({ auto: a }); await manda({ text: S.cur.chat.lingua === "en" ? INGLESE[via] : via, docs: [], images: [] }); }, b = el("div.conferma.piano", el("h3", tr("Il piano va bene?")), el("div.fila", el("button.primo", { onclick: () => p(0) }, tr("Procedi")), el("button", { onclick: () => p(1) }, tr("Procedi, file senza chiedere")), el("button", { onclick: () => { b.remove(); text.focus(); } }, tr("Continuo a parlarne")))); mess.append(b); giu(); }
}

