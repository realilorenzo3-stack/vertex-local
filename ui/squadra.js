// Gli agenti avviati dall'utente: una striscia sopra la casella dice che cosa stanno facendo, porta le loro domande e li ferma.
import { $, S, annuncia, api, el, icona, notifica, prova } from "/base.js";
import { argText, durata, nomeStrumento, num } from "/parole.js";
import { conferma } from "/messaggi.js";
import { tr } from "/lingua.js";

let chat = "", vivi = [], timer = 0; const righe = new Map(), domande = new Map();
const ferma = id => prova(() => api("POST", `agents/${encodeURIComponent(id)}/stop`))();
const fa = a => { if (a.stato === "coda") return tr("aspetta il suo turno"); if (a.stato === "conferma") return tr("aspetta la tua conferma"); const p = a.passi.at(-1); return p ? `${nomeStrumento(p.name)} ${argText(p.name, p.args)}` : tr("legge il compito"); };
function riga(a) {
  const passo = el("span.passo-ora"), conto = el("span.conto"), r = el("div.vivo", icona("squadra"), el("b", a.nome), el("span.compito", { title: a.compito }, a.compito), passo, conto, el("button.icona", { type: "button", title: tr("Ferma questo agente"), "aria-label": tr`Ferma ${a.nome}`, onclick: () => ferma(a.id) }, icona("stop")));
  r.agg = b => { r.dataset.stato = b.stato; passo.textContent = passo.title = fa(b); conto.textContent = [b.n ? b.n === 1 ? tr("1 passaggio") : tr`${b.n} passaggi` : "", b.token ? tr`${num(b.token)} token` : "", durata(b.ms)].filter(Boolean).join(", "); }; return r;
}
/** Mostra gli agenti di questa chat e continua a seguirli finché lavorano. Quelli avviati dal modello si vedono già nella risposta. */
export function squadra(l, id) {
  clearTimeout(timer); if (id !== chat) { righe.clear(); domande.clear(); vivi = []; } chat = id; const miei = (l || []).filter(a => a.tuo), box = $("squadra"), ci = new Set(miei.map(a => a.id)), finiti = vivi.some(a => !ci.has(a.id)); if (S.stato && miei.length !== vivi.length) { S.stato.squadra = miei.length; annuncia("stato"); } vivi = miei; if (S.cur?.chat.id === id) S.cur.agenti = l;
  for (const k of [...righe.keys()]) if (!ci.has(k)) righe.delete(k); for (const a of miei) { if (!righe.has(a.id)) righe.set(a.id, riga(a)); righe.get(a.id).agg(a); }
  const chieste = new Map(miei.flatMap(a => a.conferme.map(c => [c.key, c]))); for (const [k, e] of domande) if (!chieste.has(k)) { e.remove(); domande.delete(k); } for (const [k, c] of chieste) if (!domande.has(k)) { domande.set(k, conferma(c)); if (document.hidden) notifica(tr("Serve una conferma"), c.args?.command || c.args?.path || c.name); }
  const testa = miei.length > 1 ? el("div.testa", el("b", tr`${miei.length} agenti al lavoro`), el("span.spazio"), el("button", { type: "button", onclick: () => miei.forEach(a => ferma(a.id)) }, tr("Ferma tutti"))) : null;
  // Le righe e le domande già a schermo non si toccano: chi sta per premere un pulsante non deve vederselo spostare sotto il dito.
  const nuovi = [testa, ...righe.values(), ...domande.values()].filter(Boolean), ferme = [...box.children].filter(x => !x.classList.contains("testa")), altre = nuovi.filter(x => x !== testa); if (ferme.length !== altre.length || ferme.some((x, i) => x !== altre[i]) || !!testa !== !!box.querySelector(":scope > .testa")) box.replaceChildren(...nuovi); else if (testa) box.querySelector(":scope > .testa b").textContent = testa.firstChild.textContent;
  if (miei.length) timer = setTimeout(() => void guarda(id), document.hidden ? 4000 : 900); if (finiti) annuncia("resoconto", id);
}
async function guarda(id) { let l; try { l = await api("GET", `chats/${id}/agents`); } catch { if (id === chat) timer = setTimeout(() => void guarda(id), 4000); return; } if (id === chat) squadra(l, id); }
