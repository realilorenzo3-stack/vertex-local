// La memoria dei documenti: ciò che si è allegato in una chat si ritrova nelle altre, senza cercare di nuovo il file.
// Il documento torna intero, non a pezzi: con gli stessi file e le stesse domande, aperto dal modello con gli strumenti risponde bene 9 volte su 16, intero nella chat 16 su 16.
// Non è una copia in più: i documenti stanno nella loro chat, e se si elimina la chat spariscono anche da qui.
import path from "node:path";
import { store, type Doc } from "./store.ts";
import { chunk, terms } from "./docs.ts";

/** Un documento già letto. titolo e quando: della chat in cui sta. */
export interface Letto { id: string; name: string; pages: number; scansione: boolean; titolo: string; quando: number }
/** I documenti già letti, dal più recente. Dello stesso nome si tiene l'ultimo. senza: la chat in cui si è, i suoi non servono. */
export function letti(q = "", senza = "", max = 40): Letto[] {
  const visti = new Set(store.docs(senza).map(d => d.name.toLowerCase())), parole = q.toLowerCase().split(/\s+/).filter(Boolean), out: Letto[] = [];
  for (const d of store.biblioteca()) { const k = d.name.toLowerCase(); if (visti.has(k)) continue; visti.add(k); if (parole.every(p => k.includes(p) || d.titolo.toLowerCase().includes(p))) out.push(d); if (out.length >= max) break; }
  return out;
}
/** Porta in una chat un documento letto in un'altra. */
export function riapri(chat: string, id: string): Doc | undefined {
  const d = store.doc(id); if (!d || d.kind === "img") return; const gia = store.docs(chat).find(x => x.name === d.name && x.text === d.text);
  return gia || store.addDoc({ ...d, chat, tokens: 0 }); // i token si ricontano: ogni modello divide le parole a modo suo
}

// ---- di quale documento parla la domanda ----
interface Indice { brani: number; dove: Map<string, number[]> }
const indici = new Map<string, Indice>(), QUANTI = 30, LUNGHI = 1.5e6;
function indice(id: string): Indice {
  const gia = indici.get(id); if (gia) return gia; const b = chunk((store.doc(id)?.text || "").slice(0, LUNGHI)), dove = new Map<string, number[]>();
  b.forEach((c, i) => { for (const w of new Set(terms(c.text))) { const l = dove.get(w); if (l) l.push(i); else dove.set(w, [i]); } }); const r = { brani: b.length, dove }; indici.set(id, r); return r;
}
/** Parole che dicono che cosa si vuole, non di che cosa si parla: "scrivi", "spiegami", "oggi". */
const RICHIESTA = new Set(terms("ciao salve buongiorno grazie oggi domani ieri adesso stai sai vuoi serve servono scrivi scrivimi scrive scrivere riscrivi correggi crea creami fammi dammi dammela aiutami aiuto spiega spiegami spiegare elenca elencami riassumi traduci converti calcola calcolare consigli consigliami prepara preparami trova trovami cerca cercami genera significa parola parole frase testo codice funziona funzionano differenza esempio esempi cose modo semplice veloce breve lista tabella pagina idea idee perche nome nomi hello hi thanks today tomorrow write rewrite create make help explain list summarize translate convert calculate find search generate mean word sentence text code work works difference example examples thing way simple short table page idea ideas name names"));
/** Parole che nel nome di un file non dicono di che cosa parla. */
const VUOTE = new Set(terms("documento documenti file scansione scan copia definitivo finale nuovo nuova bozza versione allegato immagine document final draft copy version new"));
const nome = (n: string) => [...new Set(terms(path.parse(n).name.replace(/[_\-.]+/g, " ").replace(/([a-z\d])([A-Z])/g, "$1 $2")))].filter(w => w.length > 3 && !/^\d+$/.test(w) && !VUOTE.has(w));
/** Il documento già letto di cui parla ciò che si sta scrivendo, se ce n'è uno. Serve a proporlo, non ad aggiungerlo: chi scrive decide. Prudente: meglio non proporre niente che un documento che non c'entra. */
export async function ricorda(testo: string, senza = ""): Promise<Letto | undefined> {
  const parole = terms(testo.slice(0, 1500)).filter(w => (w.length > 2 || /\d/.test(w)) && !RICHIESTA.has(w)), q = [...new Set(parole)]; if (!q.length) return; const l = letti("", senza, QUANTI), vivi = new Set(l.map(d => d.id)); for (const k of indici.keys()) if (!vivi.has(k)) indici.delete(k);
  const tutti: { d: Letto; x: Indice }[] = []; for (const d of l) { if (!indici.has(d.id)) await new Promise(r => setImmediate(r)); tutti.push({ d, x: indice(d.id) }); }
  const n = tutti.reduce((s, t) => s + t.x.brani, 0), peso = new Map(q.map(w => { const f = tutti.reduce((s, t) => s + (t.x.dove.get(w)?.length || 0), 0); return [w, Math.log(1 + (n + 1) / (f + .5)) * (f ? 1 : .4)]; })), somma = q.reduce((s, w) => s + peso.get(w)!, 0), massimo = Math.log(1 + (n + 1) / 1.5), raro = massimo * .8; let meglio: { d: Letto; s: number } | undefined;
  const coppie = parole.slice(1).map((w, i): [string, string] => [parole[i], w]).filter(([a, b]) => a !== b && Math.max(peso.get(a)!, peso.get(b)!) >= massimo * .6);
  for (const { d, x } of tutti) {
    const conta = new Map<number, { p: number; n: number; rare: number }>(); for (const w of q) for (const i of x.dove.get(w) || []) { const c = conta.get(i) || { p: 0, n: 0, rare: 0 }; c.p += peso.get(w)!; c.n++; if (peso.get(w)! >= raro) c.rare++; conta.set(i, c); }
    const c = [...conta.values()].reduce((a, b) => b.p > a.p ? b : a, { p: 0, n: 0, rare: 0 }), copre = c.p / somma, nn = nome(d.name), suoi = nn.filter(w => q.includes(w)), chiamato = suoi.length > 0 && suoi.length >= nn.length / 2 && (suoi.length > 1 || c.n > 1 && copre > .35);
    const s = copre + (chiamato ? .5 : 0); if (s > (meglio?.s || 0) && (chiamato || copre >= .6 && (c.n >= 3 || c.rare >= 2) || copre >= .5 && diFila(d.id, x, coppie))) meglio = { d, s };
  }
  return meglio?.d;
}
/** Due parole di fila nella domanda, di fila anche nel documento: "magazzino di Ancona", "gita sociale". Dice molto più delle stesse due parole sparse. */
function diFila(id: string, x: Indice, coppie: [string, string][]): boolean {
  let brani: string[] | undefined; for (const [a, b] of coppie) { const con = new Set(x.dove.get(b)), insieme = (x.dove.get(a) || []).filter(i => con.has(i)).slice(0, 30); if (!insieme.length) continue; brani ??= chunk((store.doc(id)?.text || "").slice(0, LUNGHI)).map(c => c.text);
    for (const i of insieme) { const t = terms(brani[i] || ""); if (t.some((w, k) => w === a && (t[k + 1] === b || t[k - 1] === b))) return true; } }
  return false;
}
