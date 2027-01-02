// L'interfaccia nel terminale. Parla con il motore attraverso il canale interno: nessuna porta di rete, nessun browser.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DIRS, loadSettings } from "../config.ts";
import { sistema } from "../sistema/index.ts";
import { NOME } from "../nome.ts";
import { api, collega, mio, segui } from "../canale.ts";
import { diff } from "../edit.ts";
import { espandi } from "../agenti.ts";
import { conLingua, dec, decFisso, dopo, lingua, pm, tr } from "../lingua.ts";
// @ts-ignore: file condiviso con il browser
import { CONFERME, FINESTRE, RAGIONAMENTO, argText, chiE, conChiocciola, docText, durata, esitoBreve, gruppo, lanci, nomeAgente, nomeCartella, nomeStrumento, nominati, num, quando, spazio, staNominando, trovaModello } from "../../ui/parole.js";
import { corsivo, forte, imposta, profondita, riflesso, t } from "./colori.ts";
import { aiLati, avvolgi, largh, pulisci, taglia, tagliaInizio } from "./larghezza.ts";
import { Testo } from "./markdown.ts";
import { Schermo } from "./schermo.ts";
import { Tasti, type Tasto } from "./tasti.ts";
import { Editor } from "./editor.ts";
import * as D from "./disegni.ts";
import { ALTRI, COMANDI, acceso, nomeDi, riservato, valore } from "./nomi.ts";

interface Menu { titolo: string; voci: D.Voce[]; i: number; filtro: string; aiuto?: string; vuoto?: string; piu?: boolean; scegli: (v: D.Voce, m: Menu) => any; annulla?: () => void; canc?: (v: D.Voce, m: Menu) => any }
interface Allegato { nome: string; id?: string; immagine?: string; nota: string }
interface Conf { model: string; effort: string; workspace: string; web: boolean; auto: number; verify: string; agent: string; mcp: string[]; team: boolean }
const STORICO = path.join(DIRS.data, "storico.json"), leggiJson = (p: string, d: any) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return d; } };
/** Ciò che arriva da modello, file e pagine non deve poter comandare il terminale. */
const pulito = (x: any): any => typeof x === "string" ? pulisci(x) : Array.isArray(x) ? x.map(pulito) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, pulito(v)])) : x;
/** Valori interni che si mostrano con le parole della lingua scelta. */
const LIVELLI: Record<string, string> = { minimo: dopo("minimo"), normale: dopo("normale"), alto: dopo("alto") }, DI: Record<string, string> = { base: "", mio: dopo("mio"), progetto: dopo("progetto") }, STATI: Record<string, string> = { nuovo: dopo("nuovo"), eliminato: dopo("eliminato") }, LINGUE: Record<string, string> = { it: "Italiano", en: "English" };

export async function avvia(o: { cartella?: string; continua?: boolean; modello?: string; agente?: string } = {}): Promise<void> {
  const stdin = process.stdin, out = process.stdout; let s = new Schermo(); const ed = new Editor(leggiJson(STORICO, []));
  // ---- sfondo chiaro o scuro ----
  let suScuro = process.env.COLORFGBG ? !/;(7|15)$/.test(process.env.COLORFGBG) : true, colore: ((x: string) => void) | undefined;
  const tasti = new Tasti(k => { try { tasto(k); } catch (e) { errore(e); } }, x => colore?.(x)); stdin.setRawMode(true); stdin.setEncoding("utf8"); stdin.on("data", (d: any) => tasti.dati(String(d))); stdin.resume();
  const prof = profondita(); const scelto = loadSettings().terminale; if (prof) await new Promise<void>(ok => { const fine = setTimeout(ok, 180); colore = x => { const m = /^11;rgb:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)/i.exec(x); if (!m) return; const v = m.slice(1).map(h => parseInt(h, 16) / (16 ** h.length - 1)); suScuro = v[0] * .299 + v[1] * .587 + v[2] * .114 < .5; clearTimeout(fine); ok(); }; out.write("\x1b]11;?\x1b\\"); });
  const sfondoScuro = suScuro; if (scelto !== "auto") suScuro = scelto === "scuro"; imposta(prof, suScuro); out.write("\x1b[?2004h");

  // ---- stato ----
  let st: any = {}, chat: any = null, conf: Conf = { model: "", effort: "minimo", workspace: "", web: false, auto: 0, verify: "", agent: "", mcp: [], team: false }, uso: D.Uso | null = null, allegati: Allegato[] = [], coda: string[] = [], comandi: any[] = [], agenti: any[] = [];
  let occupato = false, fermo = false, da = 0, attivita = "", letti: { d: number; n: number } | undefined, scrive: Testo | undefined, pensiero = "", pensaDa = 0, conferma: any, attese: any[] = [], confermaDa = 0, ultimoTasto = 0, menu: Menu | undefined, inline: { tipo: "/" | "@"; voci: D.Voce[]; i: number; da: number } | undefined, nascosto = "", avviso = "", tAvviso: any, dettagli = false, ultima = "", ultimoRagionamento = "", ultimiEsiti: { nome: string; args: any; x: string }[] = [], esceDa = 0, fase = 0, orologio: any, disegno: any, storia: string[] = [], righeStoria: string[] = [], lavori: any[] = [], uscita = false, caldo: any, spazioSotto = false, dopoStrumenti = false;
  let squadra: any[] = [], giraSquadra: any; const attesi = new Set<string>(); // gli agenti avviati dall'utente: quelli al lavoro, e quelli di cui manca il resoconto
  const vive = new Map<string, { nome: string; args: any; passi: { nome: string; args: any }[]; da: number; ferma?: boolean }>(), W = () => Math.min(s.larga - 1, 112);
  const metti = (...r: string[]) => { if (!r.length) return; while (r.length && !r[0].trim() && spazioSotto) r.shift(); if (!r.length) return; spazioSotto = !r.at(-1)!.trim(); const max = s.larga - 1; righeStoria.push(...r.filter((x, i) => x || r[i - 1] !== "").map(x => largh(x) > max ? taglia(x, max) : x)); disegna(); }, nota = (x: string, c: any = "tenue") => metti(...avvolgi(t(c, x), W() - 2).map(r => D.RIENTRO + r));
  const errore = (e: any) => nota((e as Error)?.message || String(e), "rosso"), dimmi = (x: string, ms = 4000) => { avviso = x; clearTimeout(tAvviso); tAvviso = setTimeout(() => { avviso = ""; disegna(); }, ms); disegna(); };
  const modello = () => { const m = st.models?.find((m: any) => m.id === conf.model) || (conf.model ? undefined : st.models?.[0]); return pulisci(m?.name || conf.model || tr("nessun modello")); };
  const titolo = (x: string) => out.write(`\x1b]2;${pulisci(x).replace(/\n/g, " ").slice(0, 80)}\x07`), barraTask = (n: number) => { if (process.env.WT_SESSION) out.write(`\x1b]9;4;${n};0\x07`); };

  // ---- disegno ----
  function disegna(subito = false) { if (uscita) return; if (subito) { clearTimeout(disegno); disegno = undefined; return ora(); } disegno ??= setTimeout(() => { disegno = undefined; ora(); }, 16); }
  function ora() {
    if (uscita) return; const w = W(), alt = s.alta, righe: string[] = []; let cur: { r: number; c: number } | undefined;
    if (occupato) {
      const v = scrive?.vivo() || []; if (v.length) righe.push(...v.slice(-(alt - 9)).map(r => D.RIENTRO + r));
      for (const x of vive.values()) { righe.push(D.strumento(x.nome, x.args, w, x.ferma ? tr("aspetta il suo turno") : durata(Date.now() - x.da), "attesa", "", etichetta(x.nome, x.args))); for (const p of x.passi.slice(vive.size > 1 ? -1 : -4)) righe.push(t("linea", "  │ ") + t("tenue", taglia(`${nomeStrumento(p.nome)} ${String(Object.values(p.args || {})[0] ?? "").replace(/\s+/g, " ")}`, w - 6))); }
      if (!conferma) {
        if (righe.length) righe.push(""); const testo = attivita || (pensiero ? tr("Ragiona") : scrive ? tr("Scrive##attività") : tr("Legge il contesto")), sec = Date.now() - da, legge = letti && letti.n > 600; let r = `${t("celeste", D.FILI[fase % D.FILI.length])} ${riflesso(testo, fase)}`; if (legge) r += t("tenue", "  " + tr`${num(letti!.d)} di ${num(letti!.n)} token` + "  ") + D.avanzamento(letti!.d, letti!.n, Math.max(8, Math.min(24, w - 70)));
        righe.push(aiLati(r, t("tenue", tr`${durata(sec)} · Esc ferma`), w)); if (pensiero && !dettagli) { const p = pensiero.trimEnd().split("\n").at(-1)!.trim(); if (p) righe.push(...avvolgi(p, w - 4).slice(-2).map(x => t("linea", "  │ ") + corsivo(t("tenue", x)))); }
      }
      for (const q of coda) righe.push(t("tenue", taglia("  " + tr`In coda: ${q.replace(/\s+/g, " ")}`, w))); righe.push("");
    }
    for (const j of lavori) { righe.push(aiLati(`${t("celeste", D.FILI[fase % D.FILI.length])} ${j.state === "verifico" ? tr`Controllo ${pulisci(j.name)}` : tr`Scarico ${pulisci(j.name)}`}  ${D.avanzamento(j.done, j.total, Math.max(8, Math.min(28, w - 60)))}`, t("tenue", tr`${decFisso(j.done / 1e9)} di ${decFisso(j.total / 1e9)} GB`), w)); }
    for (const [i, a] of squadra.entries()) {
      const su = i < 5 && alt > 20, p = a.passi.at(-1), fa = a.stato === "coda" ? tr("aspetta il suo turno") : a.stato === "conferma" ? tr("aspetta la tua conferma") : p ? `${nomeStrumento(p.name)} ${argText(p.name, p.args)}` : tr("legge il compito"), destra = [a.n ? passaggi(a.n) : "", durata(a.ms + Date.now() - a.visto)].filter(Boolean).join(" · ");
      righe.push(aiLati(`${a.stato === "lavora" ? t("celeste", D.FILI[(fase + i * 3) % D.FILI.length]) : t(a.stato === "conferma" ? "ambra" : "linea", "○")} ${forte(a.nome)} ${t("tenue", taglia(a.compito.replace(/\s+/g, " "), Math.max(10, w - largh(a.nome) - largh(destra) - 6)))}`, t("tenue", destra), w)); if (su) righe.push(t("linea", "  │ ") + t("tenue", taglia(fa.replace(/\s+/g, " "), w - 6)));
    } if (squadra.length) righe.push("");
    if (conferma) righe.push(...riquadroConferma(w));
    if (menu) {
      const m = menu, v = filtrate(m), alto = Math.max(4, Math.min(12, alt - righe.length - 7)); righe.push(forte(t("celeste", m.titolo)) + (m.filtro ? "  " + m.filtro : t("tenue", "  " + tr("scrivi per cercare"))), ...D.elenco(v, m.i, w, alto, m.vuoto), "", t("tenue", taglia(m.aiuto || (m.piu ? tr("Spazio accende e spegne · Invio conferma · Esc annulla") : tr("↑↓ scegli · Invio conferma · Esc annulla")), w)));
      cur = { r: righe.length - 3 - D.elenco(v, m.i, w, alto, m.vuoto).length, c: largh(m.titolo) + 2 + largh(m.filtro) }; return finito(righe, cur);
    }
    for (const a of allegati) righe.push(t("celeste", "  ◆ ") + pulisci(a.nome) + t("tenue", a.nota ? "  " + a.nota : ""));
    const e = ed.disegna(w - 6, Math.max(3, Math.min(10, Math.floor(alt / 3)))), tm = D.tintaModo(conf.workspace ? conf.auto : 0), vuota = ed.vuoto ? t("tenue", conferma ? tr("rispondi qui sopra con un tasto, o scrivi un messaggio") : occupato ? tr("scrivi: partirà alla fine di questa risposta") : chat ? tr("scrivi un messaggio") : tr("che cosa ti serve?   / comandi   @ file e agenti")) : "";
    const corpo = e.righe.map((r, i) => (i ? "  " : t("celeste", "› ")) + (vuota && !i ? vuota : r)); const top = righe.length; righe.push(...D.riquadro(corpo, w, tm)); cur = { r: top + 1 + e.r, c: 4 + e.c };
    if (inline) { const voci = inline.voci; righe.push(...D.elenco(voci, inline.i, w, Math.max(3, Math.min(8, alt - righe.length - 3)), inline.tipo === "@" ? tr("Nessun file con questo nome") : tr("Nessun comando con questo nome"))); return finito(righe, cur); }
    righe.push(piede(w)); finito(righe, cur);
  }
  function finito(righe: string[], cur?: { r: number; c: number }) { const n = righeStoria; righeStoria = []; storia.push(...n); if (storia.length > 4000) storia.splice(0, storia.length - 3000); s.mostra(n, { righe, cursore: cur }); }
  function piede(w: number) {
    if (avviso) return t("celeste", taglia("  " + avviso, w)); const p = [modello(), conf.workspace ? nomeCartella(conf.workspace) : "", conf.agent ? agenti.find(a => a.id === conf.agent)?.nome || conf.agent : "", conf.web ? tr("web") : "", ...conf.mcp, conf.team ? tr("agenti") : "", conf.effort !== "minimo" ? tr`ragionamento ${tr(LIVELLI[conf.effort] ?? conf.effort)}` : ""].filter(Boolean).map(x => t("tenue", x));
    if (conf.workspace) p.push(t(conf.auto ? D.tintaModo(conf.auto) : "tenue", tr(D.modo(conf.auto).corto))); const q = uso ? uso.total / uso.ctx : 0, b = w < 60 ? 0 : Math.max(8, Math.min(20, Math.floor(w / 6))), destra = uso ? `${b ? D.barra(uso, b) + " " : ""}${t(q > .8 ? "ambra" : "tenue", tr`${num(uso.total)} di ${uso.ctx >= 1e4 ? Math.round(uso.ctx / 1024) + "k" : num(uso.ctx)}`)}` : t("tenue", tr("contesto vuoto")); return aiLati("  " + p.join(t("linea", " · ")), destra, w);
  }
  function riquadroConferma(w: number): string[] {
    const e = conferma, a = e.args || {}, alt = Math.max(5, s.alta - 16), regola = !!e.rule; let corpo: string[], tit: string;
    if (e.web) { tit = tr`Aprire una pagina di ${tagliaInizio(e.web, w - 28)}?`; const l = avvolgi(a.url, w - 6); corpo = [...l.slice(0, alt).map(x => t("ghiaccio", x)), ...(l.length > alt ? [t("ambra", tr`altre ${l.length - alt} righe non mostrate: Ctrl+O le stampa tutte`)] : []), ...avvolgi(tr("Indirizzo composto dal modello, non viene da te né da una ricerca: controlla che non contenga pezzi dei tuoi file."), w - 6)]; }
    else if (e.ext) { tit = tr`Usare ${e.ext.tool} di ${e.ext.server}?`; corpo = avvolgi(JSON.stringify(e.ext.args, null, 1).replace(/^\{\n?|\n?\}$/g, "").replace(/^ /gm, "") || tr("nessun parametro"), w - 6); if (corpo.length > alt) corpo = [...corpo.slice(0, alt), t("ambra", tr`altre ${corpo.length - alt} righe non mostrate`)]; }
    else if (e.name === "run") { tit = tr("Eseguire questo comando?"); const l = avvolgi(a.command, w - 6); corpo = l.slice(0, alt).map(x => t("ghiaccio", x)); if (l.length > alt) corpo.push(t("ambra", tr`altre ${l.length - alt} righe non mostrate: Ctrl+O le stampa tutte`)); }
    else if (e.name === "edit") { tit = tr`Modificare ${tagliaInizio(a.path, w - 20)}?`; corpo = D.differenze(diff(a.old, a.new), a.path, w - 2, alt, false).map(x => x.replace(/^ {2}/, "")); }
    else { tit = tr`Scrivere ${tagliaInizio(a.path, w - 20)}?`; const r = diff("", a.content || ""); corpo = D.differenze(r, a.path, w - 2, alt).map(x => x.replace(/^ {2}/, "")); }
    if (e.agente) corpo.unshift(t("tenue", taglia(tr`Lo chiede: ${e.agente}` + (e.compito ? " · " + e.compito.replace(/\s+/g, " ") : ""), w - 6)));
    const k = (x: string, y: string) => forte(t("celeste", x)) + " " + y; return [...D.riquadro(corpo, w, "celeste", tit), "  " + (ed.vuoto ? [k(tr("s##tasto"), tr("sì")), ...(regola ? [k("a", e.web ? tr("sempre, per questo sito") : e.ext ? tr("sempre, per questo strumento") : tr("sempre, questo comando in questa chat"))] : []), k("n", tr("no")), ...(occupato ? [k("Esc", tr("ferma tutto"))] : []), ...(attese.length ? [t("tenue", attese.length === 1 ? tr("poi un'altra domanda") : tr`poi altre ${attese.length} domande`)] : [])].join("    ") : t("tenue", tr("svuota la casella per rispondere con un tasto"))), ""];
  }

  // ---- menu ----
  const filtrate = (m: Menu) => { const q = m.filtro.toLowerCase().split(/\s+/).filter(Boolean); return q.length ? m.voci.filter(v => q.every(x => (v.nome + " " + (v.nota || "") + " " + (v.destra || "")).toLowerCase().includes(x))) : m.voci; };
  function apri(m: Omit<Menu, "filtro" | "i"> & { i?: number }) { inline = undefined; menu = { filtro: "", ...m, i: Math.max(0, m.i || 0) }; disegna(); }
  const chiedi = (titolo: string, voci: D.Voce[], i = 0) => new Promise<string>(ok => apri({ titolo, voci, i, scegli: v => ok(v.id), annulla: () => ok("") }));
  function tastoMenu(k: Tasto) {
    const m = menu!, v = filtrate(m); if (k.nome === "su" || (k.ctrl && k.nome === "p")) m.i = (m.i - 1 + v.length) % Math.max(1, v.length); else if (k.nome === "giu" || k.nome === "tab" || (k.ctrl && k.nome === "n")) m.i = (m.i + 1) % Math.max(1, v.length); else if (k.nome === "pagsu") m.i = Math.max(0, m.i - 8); else if (k.nome === "paggiu") m.i = Math.min(v.length - 1, m.i + 8);
    else if (k.nome === "esc" || (k.ctrl && k.nome === "c")) { menu = undefined; m.annulla?.(); } else if (k.nome === "invio") { const x = v[m.i]; if (!x) return; if (m.piu) { menu = undefined; return void Promise.resolve(m.scegli(x, m)).catch(errore).finally(() => disegna()); } menu = undefined; Promise.resolve(m.scegli(x, m)).catch(errore).finally(() => disegna()); }
    else if (m.piu && k.nome === "spazio") { const x = v[m.i]; if (x) x.acceso = !x.acceso; } else if (k.nome === "canc" && m.canc && v[m.i]) Promise.resolve(m.canc(v[m.i], m)).catch(errore).finally(() => disegna()); else if (k.nome === "indietro") { m.filtro = [...m.filtro].slice(0, -1).join(""); m.i = 0; } else if (k.testo || k.nome === "incolla") { m.filtro += pulisci(k.testo || "").replace(/\n/g, " "); m.i = 0; } disegna();
  }
  /** Suggerimenti mentre si scrive: comandi con /, file con @. Il nome scritto per intero viene prima: /new comincia come un comando dell'utente che si chiama /news. */
  const scritto = (v: D.Voce) => v.dati ? v.id : nomeDi(v.id), punti = (v: D.Voce, q: string) => scritto(v) === q ? 2 : scritto(v).startsWith(q) ? 1 : 0, diVertex = (): D.Voce[] => COMANDI.map(([id, , nota, arg]) => ({ id, nome: "/" + nomeDi(id) + (arg ? " " + tr(arg) : ""), nota: tr(nota) }));
  /** In una chat senza documenti: se la domanda parla di uno già letto in un'altra, si dice come riaprirlo. Una volta sola per documento, e niente entra nel contesto finché non lo si nomina. */
  let pensato: NodeJS.Timeout | undefined; const proposti = new Set<string>();
  function proponi() { clearTimeout(pensato); const t = ed.intero.trim(); if (t.length < 8 || t.startsWith("/") || allegati.length || uso?.docs || nominati(t).length) return; pensato = setTimeout(async () => { const d = await api("GET", `docs?chat=${chat?.id || ""}&text=${encodeURIComponent(t.slice(0, 1500))}`).catch(() => ({})); if (!d.id || proposti.has(d.id) || ed.intero.trim() !== t) return; proposti.add(d.id); dimmi(tr`Ne parla ${pulisci(d.name)}, già letto in un'altra chat. Per riaprirlo scrivi ${conChiocciola(d.name)}`, 9000); }, 500); pensato.unref?.(); }
  let giro = 0; async function suggerisci() {
    const prima = ed.testo.slice(0, ed.pos), c = /^\/([\w-]*)$/.exec(ed.testo), file = staNominando(prima), n = ++giro;
    if (c && nascosto !== ed.testo) {
      const q = c[1].toLowerCase(), voci: D.Voce[] = [...diVertex(), ...comandi.map(x => ({ id: x.id, nome: "/" + x.id, nota: pulisci(x.descrizione), destra: tr(DI[x.da] ?? ""), dati: x }))].filter(v => scritto(v).includes(q)).sort((a, b) => punti(b, q) - punti(a, q));
      // Il nome dell'altra lingua, scritto per intero, non deve finire su un comando dell'utente che lo contiene soltanto.
      const id = COMANDI.some(x => x[0] === q) ? q : ALTRI[q]; if (voci.length && id && !voci.some(v => scritto(v) === q || (!v.dati && v.id === id))) voci.unshift(...diVertex().filter(v => v.id === id));
      inline = voci.length ? { tipo: "/", voci, i: 0, da: 0 } : undefined;
    } else if (file && nascosto !== prima) {
      // A inizio riga la chiocciola chiama un agente; altrove, e se si continua a scrivere, un file della cartella.
      const chi: D.Voce[] = /(^|\n)\s*(?:[-*]\s+)?$/.test(prima.slice(0, file.da)) && !file.q.includes("/") ? agenti.filter(a => `${nomeAgente(a)} ${a.nome}`.toLowerCase().includes(file.q.toLowerCase())).slice(0, 6).map(a => ({ id: nomeAgente(a), nome: "@" + nomeAgente(a), nota: pulisci(a.descrizione), destra: tr("agente"), dati: a })) : [];
      const [l, vecchi] = await Promise.all([conf.workspace ? api("GET", `files?ws=${encodeURIComponent(conf.workspace)}&q=${encodeURIComponent(file.q)}`).catch(() => []) : [], api("GET", `docs?q=${encodeURIComponent(file.q)}`).catch(() => [])]); if (n !== giro) return;
      const voci = [...chi, ...l.map((x: string) => ({ id: x, nome: x })), ...vecchi.slice(0, 5).map((d: any) => ({ id: d.name, nome: pulisci(d.name), nota: tr`letto nella chat “${pulisci(d.titolo)}”`, destra: quando(d.quando) }))]; inline = voci.length ? { tipo: "@", voci, i: 0, da: file.da } : undefined;
    }
    else inline = undefined; disegna();
  }
  function completa(invia: boolean) {
    const x = inline!, v = x.voci[x.i]; inline = undefined; if (!v) return;
    if (x.tipo === "@") { const resto = ed.testo.slice(ed.pos); const nome = v.dati ? "@" + v.id : conChiocciola(v.id); ed.imposta(ed.testo.slice(0, x.da) + nome + " " + resto.replace(/^"?\s/, "")); ed.pos = x.da + nome.length + 1; } else { const arg = v.dati ? /\$(ARGOMENTI|ARGUMENTS)/.test(v.dati.testo) : COMANDI.find(c => c[0] === v.id)?.[3]; if (invia && !(arg && !v.dati && !/^(cartella|verifica|esporta|finestra|allega)$/.test(v.id)) && !v.dati) { ed.svuota(); return void comando("/" + v.id); } ed.imposta("/" + scritto(v) + " "); } disegna();
  }

  // ---- tasti ----
  function tasto(k: Tasto) {
    const prima = ultimoTasto; ultimoTasto = Date.now(); if (uscita) return; if (menu) return tastoMenu(k);
    if (k.ctrl && k.nome === "c") { if (!ed.vuoto) { ed.svuota(); inline = undefined; return disegna(); } if (occupato) return ferma(); if (Date.now() - esceDa < 2500) return void esci(); esceDa = Date.now(); return dimmi(squadra.length && mio ? tr("Ci sono agenti al lavoro: premi ancora Ctrl+C per fermarli e uscire") : tr("Premi ancora Ctrl+C per uscire"), 2500); }
    if (k.ctrl && k.nome === "d" && ed.vuoto) return void esci(); if (k.ctrl && k.nome === "l") { s.pulisci(); return disegna(true); } if (k.ctrl && k.nome === "o") return mostraDettagli(); if (k.nome === "tab" && k.shift) return giraConferme();
    if (conferma && ed.vuoto && !k.ctrl && !k.alt && k.testo && k.testo.length === 1) {
      // Chi sta scrivendo un messaggio non deve autorizzare qualcosa per sbaglio: il tasto vale solo dopo una breve pausa.
      const x = k.testo.toLowerCase(), pausa = Date.now() - confermaDa > 700 && Date.now() - prima > 350; if (/[sy]/.test(x) && pausa) return rispondi(true); if (x === "a" && conferma.rule && pausa) return rispondi(true, true); if (x === "n" && pausa) return rispondi(false); if (/[syan]/.test(x)) return dimmi(tr("Leggi prima che cosa chiede, poi premi il tasto"), 1500);
    }
    if (inline) { if (k.nome === "su" || k.nome === "giu") { inline.i = (inline.i + (k.nome === "su" ? -1 : 1) + inline.voci.length) % inline.voci.length; return disegna(); } if ((k.nome === "tab" || k.nome === "invio") && !k.ctrl && !k.alt && !k.shift) return completa(k.nome === "invio"); if (k.nome === "esc") { nascosto = inline.tipo === "/" ? ed.testo : ed.testo.slice(0, ed.pos); inline = undefined; return disegna(); } }
    if (k.nome === "esc") { if (occupato) return ferma(); if (!ed.vuoto) { ed.svuota(); disegna(); } return; }
    if (k.nome === "invio" && !k.ctrl && !k.alt && !k.shift) { if (ed.testo.endsWith("\\") && ed.pos === ed.testo.length) { ed.testo = ed.testo.slice(0, -1); ed.pos--; ed.scrivi("\n"); return disegna(); } return void invia(); }
    if (k.nome === "?" && ed.vuoto) return aiuto(); if (k.nome === "incolla" && k.testo) { const p = percorso(k.testo); if (p) return void allega(p); }
    if (k.nome === "su" && ed.vuoto && coda.length) { ed.imposta(coda.pop()!); return disegna(); } const era = ed.testo; if (ed.tasto(k, W() - 6)) { if (ed.testo !== era || inline) { void suggerisci(); proponi(); } if (!era && ed.testo) scalda(); disegna(); }
  }
  /** Un file trascinato nella finestra arriva come percorso incollato. */
  const percorso = (x: string) => { let p = x.trim(); if (p.includes("\n") || p.length > 500) return ""; p = p.replace(/^(["'])(.*)\1$/, "$2"); if (process.platform !== "win32") p = p.replace(/\\(.)/g, "$1"); if (/^file:\/\//.test(p)) try { p = decodeURIComponent(new URL(p).pathname); } catch {} try { return path.isAbsolute(p) && fs.statSync(p).isFile() ? p : ""; } catch { return ""; } };
  function giraConferme() { if (!conf.workspace) return dimmi(tr("Le conferme servono quando il modello ha una cartella: /cartella")); const l = [0, 1, 3], n = l[(l.indexOf(conf.auto) + 1) % l.length]; void cambia({ auto: n }).then(() => dimmi(`${tr(D.modo(n).nome)}: ${tr(D.modo(n).nota)}`)); }
  function rispondi(ok: boolean, sempre = false) { const c = conferma; togliConferme(x => x === c); disegna(); api("POST", "approve/" + c.key, { ok, always: sempre }).catch(errore); if (!ok) nota(tr("Hai detto no.")); }
  function ferma() { if (!occupato || fermo) return; fermo = true; attivita = tr("Mi fermo"); coda.length && dimmi(tr("Messaggi in coda tenuti: premi ↑ per riprenderli")); togliConferme(x => !x.tuo); api("POST", `chats/${chat.id}/stop`).catch(() => {}); disegna(); }
  /** Le domande si mostrano una alla volta, nell'ordine in cui arrivano: con più agenti insieme possono essere tante. */
  function domanda(e: any) { if (conferma) attese.push(e); else { conferma = e; confermaDa = Date.now(); } if (Date.now() - ultimoTasto > 8000) out.write("\x07"); disegna(); }
  function togliConferme(quali: (x: any) => boolean) { attese = attese.filter(x => !quali(x)); if (conferma && quali(conferma)) { conferma = attese.shift(); confermaDa = Date.now(); } }
  const etichetta = (nome: string, args: any): string => nome === "delegate" ? pulisci(chiE(agenti, args?.agent)) : nomeStrumento(nome), passaggi = (n: number) => n === 1 ? tr("1 passaggio") : tr`${n} passaggi`;
  const lasciati = new Set<number>(); // turni già annullati per quanto possibile: /annulla passa a quello prima
  function mostraDettagli() {
    if (conferma) { const a = conferma.args; return metti("", ...avvolgi(conferma.ext ? JSON.stringify(conferma.ext.args, null, 2) : a.url || a.command || a.content || `${a.old}\n→\n${a.new}`, W() - 4).map(x => t("linea", "  │ ") + x), ""); }
    dettagli = !dettagli; if (dettagli) { const r: string[] = []; if (ultimoRagionamento) r.push("", t("tenue", "  " + tr("Ragionamento")), ...avvolgi(ultimoRagionamento, W() - 4).map(x => t("linea", "  │ ") + t("tenue", x))); for (const x of ultimiEsiti.slice(-6)) r.push("", D.strumento(x.nome, x.args, W(), "", "ok", "", etichetta(x.nome, x.args)), ...D.coda(x.x, W(), 60)); if (r.length) metti(...r, ""); } dimmi(dettagli ? tr("Dettagli accesi: ragionamento ed esiti per intero. Ctrl+O li spegne") : tr("Dettagli spenti"));
  }

  // ---- impostazioni della chat ----
  const daChat = (c: any): Conf => ({ model: c.model, effort: c.effort, workspace: c.workspace, web: !!c.web, auto: c.auto, verify: c.verify || "", agent: c.agent || "", mcp: leggi(c.mcp), team: !!c.team }), leggi = (x: string) => { try { return JSON.parse(x || "[]"); } catch { return []; } };
  async function cambia(p: Partial<Conf>) { if (chat) { if (occupato) throw new Error(tr("Aspetta la fine della risposta, o fermala con Esc.")); chat = await api("PATCH", "chats/" + chat.id, p); conf = daChat(chat); } else Object.assign(conf, p); if ("workspace" in p) await delProgetto(); if ("workspace" in p || "web" in p || "agent" in p || "mcp" in p || "team" in p || "model" in p) { if (!chat || !uso) void stima(); scalda(500); } disegna(); }
  async function delProgetto() { const ws = encodeURIComponent(conf.workspace); [comandi, agenti] = await Promise.all([api("GET", "commands?ws=" + ws), api("GET", "agents?ws=" + ws)]); comandi = comandi.filter(c => !riservato(c.id)); }
  /** La lingua può cambiare dal browser o da un'altra finestra: agenti e comandi pronti si richiedono con i testi nuovi. */
  let parlava = lingua(); async function seguiLingua() { if (!mio) await api("GET", "state").catch(() => {}); if (lingua() !== parlava) { parlava = lingua(); await delProgetto(); disegna(); } }
  /** Prima di scrivere si vede già quanto costano le scelte fatte. */
  async function stima() { const c = await api("POST", "cost", conf).catch(() => null); if (!c || (chat && uso?.history)) return; const ctx = st.engine?.ctx || st.models?.find((m: any) => m.id === conf.model)?.ctx || 0; if (ctx) { uso = { ctx, limit: ctx - Math.min(4096, Math.floor(ctx / 4)), system: c.system, tools: c.tools + c.mcp, summary: 0, docs: 0, history: 0, total: c.system + c.tools + c.mcp }; disegna(); } }
  function scalda(ms = 0) { clearTimeout(caldo); caldo = setTimeout(() => { if (occupato || !st.models?.length) return; const { mcp, ...d } = conf; api("POST", "warm", chat ? { chat: chat.id, docs: allegati.filter(a => a.id).map(a => a.id) } : { draft: { ...d, mcp: JSON.stringify([...mcp].sort()) } }).catch(() => {}); }, ms); caldo.unref?.(); }
  const assicura = async () => { if (!chat) { chat = await api("POST", "chats", conf); conf = daChat(chat); } return chat.id as string; };
  /** Un allegato lento, come la prima scansione su un Mac: mentre si aspetta si dice che cosa sta succedendo. */
  async function raccontando<T>(id: string, nome: string, f: () => Promise<T>): Promise<T> {
    dimmi(tr`Leggo ${nome}`, 600000); let aspetta = true; const t = setInterval(() => api("GET", `chats/${id}/reading`).then(r => { const x = Object.values(r)[0] as string; if (aspetta && x) dimmi(x, 600000); }).catch(() => {}), 1200);
    try { return await f(); } finally { aspetta = false; clearInterval(t); avviso = ""; }
  }
  async function allega(p: string) { const nome = path.basename(p); try { const id = await assicura(), r = await raccontando(id, nome, () => api("POST", `chats/${id}/files?name=${encodeURIComponent(nome)}`, fs.readFileSync(p))); allegati.push(...(r.immagini ? r.immagini.map((i: any) => ({ nome: i.name, immagine: i.image, nota: tr("immagine") })) : [r.image ? { nome, immagine: r.image, nota: tr("immagine") } : { nome, id: r.id, nota: r.scansioni ? tr`${r.pages} pagine, scansione` : r.pages ? tr`${r.pages} pagine` : tr`${num(r.chars)} caratteri` }])); avviso = ""; if (r.avviso) nota(r.avviso, "ambra"); scalda(); } catch (e) { avviso = ""; errore(e); } disegna(); }

  const attacca = (r: any) => { if (!allegati.some(a => a.id === r.id)) allegati.push({ nome: r.name, id: r.id, nota: r.scansioni ? tr`${r.pages} pagine, scansione` : r.pages ? tr`${r.pages} pagine` : tr`${num(r.chars)} caratteri` }); scalda(); disegna(); };
  /** /allega senza un percorso: i documenti già letti nelle altre chat. */
  async function gia() {
    const l = await api("GET", `docs?chat=${chat?.id || ""}`); if (!l.length) throw new Error(tr("Scrivi il percorso: /allega FILE. Oppure trascina il file in questa finestra."));
    apri({ titolo: tr("Documenti già letti. Per un file nuovo: /allega FILE, oppure trascinalo qui"), voci: l.map((d: any) => ({ id: d.id, nome: pulisci(d.name), nota: tr`letto nella chat “${pulisci(d.titolo)}”`, destra: quando(d.quando) })), scegli: async v => attacca(await api("POST", `chats/${await assicura()}/docs`, { doc: v.id })) });
  }

  // ---- invio e risposta ----
  async function invia() {
    const vero = ed.intero.trim(), visto = ed.visibile.trim(); if (!vero && !allegati.length) return; inline = undefined; nascosto = "";
    const nome = /^\/([\w-]+)(?:\s|$)/.exec(vero)?.[1]?.toLowerCase(); if (nome && (COMANDI.some(c => c[0] === nome) || (ALTRI[nome] && !comandi.some(c => c.id === nome)))) { ed.ricorda(visto); ed.svuota(); disegna(); return comando(vero); }
    if (nome && !comandi.some(c => c.id === nome) && !/[\\/]/.test(vero.slice(1).split(/\s/)[0]) && espandi(vero, conf.workspace) === undefined) return dimmi(tr`Non conosco /${nome}. Scrivi / per vedere i comandi.`); if (!st.models?.length) return errore(tr("Serve un modello: scegline uno con /modello."));
    ed.ricorda(vero.length < 2e5 ? vero : ed.testo.replace(/[\ue100-\ue1ff]/g, "").trim()); ed.svuota(); fs.writeFile(STORICO, JSON.stringify(ed.storia.filter(x => x.length < 4000)), () => {}); // un testo lungo si richiama finché Vertex è aperto, ma non resta sul disco
    const l = lanci(vero, agenti); if (l) { try { await lancia(vero, visto, l); } catch (e) { if (ed.vuoto) ed.imposta(vero); errore(e); } return; }
    if (occupato) { coda.push(vero); return disegna(); } await manda(vero, visto);
  }
  // ---- agenti avviati dall'utente ----
  async function lancia(testo: string, visto: string, l: { compito: string }[]) {
    if (l.some(x => !x.compito)) throw new Error(tr("Scrivi anche il compito, dopo il nome dell'agente.")); if (allegati.some(a => a.immagine)) throw new Error(tr("Gli agenti leggono i documenti, non le immagini."));
    const a = allegati; allegati = []; try { const id = await assicura(), nati = await api("POST", `chats/${id}/agents`, { text: testo, docs: a.filter(x => x.id).map(x => x.id) }); if (!occupato) metti(...D.utente(pulisci(visto), W(), a.map(x => x.nome))); vedi([...squadra, ...nati]); segueSquadra(id); } catch (e) { allegati = a; throw e; }
  }
  /** Aggiorna l'elenco di quelli al lavoro e le loro domande. */
  function vedi(l: any[]) {
    const ora = Date.now(), prima = squadra; squadra = pulito(l.filter(a => a.tuo)).map((a: any) => ({ ...a, visto: ora })); for (const p of prima) if (!squadra.some(a => a.id === p.id)) attesi.add(p.id);
    const chieste = squadra.flatMap(a => a.conferme.map((c: any) => ({ ...c, tuo: true }))); togliConferme(x => x.tuo && !chieste.some(c => c.key === x.key)); for (const c of chieste) if (conferma?.key !== c.key && !attese.some(x => x.key === c.key)) domanda(c);
    if (squadra.length) { if (!prima.length) anima(); } else riposa(); disegna();
  }
  function segueSquadra(id: string) { clearTimeout(giraSquadra); giraSquadra = setTimeout(async () => { if (uscita || chat?.id !== id) return; const l = await api("GET", `chats/${id}/agents`).catch(() => null); if (uscita || chat?.id !== id) return; if (l) vedi(l); if (attesi.size && !occupato) await resoconti().catch(errore); if (squadra.length) segueSquadra(id); }, 800); }
  /** I resoconti arrivati nella chat. Se il modello sta rispondendo arrivano alla fine della risposta. */
  async function resoconti() { if (!chat || !attesi.size) return; const g = pulito(await api("GET", "chats/" + chat.id)); if (g.usage) uso = g.usage; for (const x of g.rows) if (x.meta.agente && attesi.delete(x.meta.agente.id)) { metti("", ...righeResoconto(x)); if (x.meta.agente.stato === "fatto") ultima = x.content; } if (Date.now() - ultimoTasto > 8000) out.write("\x07"); disegna(); }
  function righeResoconto(x: any): string[] {
    const w = W(), a = x.meta.agente, r = [aiLati(`${t(a.stato === "errore" ? "rosso" : "celeste", "●")} ${forte(a.nome)} ${t("tenue", taglia(a.compito.replace(/\s+/g, " "), Math.max(10, w - 46)))}`, t("tenue", [a.n ? passaggi(a.n) : "", durata(a.ms || 0)].filter(Boolean).join(", ")), w)];
    if (a.stato === "errore") r.push(...avvolgi(tr`Non ha finito: ${x.content}`, w - 4).map(y => D.RIENTRO + t("rosso", y))); else if (a.stato === "fermato") r.push(t("ambra", D.RIENTRO + tr("Fermato"))); else { const z = new Testo(() => W() - 4); r.push("", ...[...z.scrivi(x.content), ...z.fine()].map(y => D.RIENTRO + y)); }
    r.push(""); if (a.files?.length) r.push(...piedeFile(a.files), ""); for (const y of x.meta.avvisi || []) r.push(...avvolgi(t("ambra", y), w - 2).map(z => D.RIENTRO + z)); return r;
  }
  async function manda(testo: string, visto = testo) {
    const a = allegati; allegati = []; occupato = true; fermo = false; da = Date.now(); attivita = tr("Preparo"); anima(); const docs = a.filter(x => x.id).map(x => x.id!), foto = a.filter(x => x.immagine).map(x => x.immagine!), note = a.map(x => x.nome + (x.nota ? ` (${x.nota})` : ""));
    try {
      const id = await assicura(); for (const f of nominati(testo)) try { const r = await raccontando(id, f, () => api("POST", `chats/${id}/mention`, { path: f })); if (r.immagini) foto.push(...r.immagini.map((i: any) => i.image)); else if (!docs.includes(r.id)) docs.push(r.id); if (r.avviso) nota(r.avviso, "ambra"); } catch {}
      metti(...D.utente(pulisci(visto), W(), note)); await ascolta("POST", `chats/${id}/send`, { text: testo, docs, images: foto });
    } catch (e) { errore(e); allegati = a; } finally { await finita(); }
  }
  async function ascolta(m: string, p: string, body?: any) { ultimiEsiti = []; ultimoRagionamento = ""; await segui(m, p, body, e => evento(pulito(e))); }
  const riposa = () => { if (!occupato && !lavori.length && !squadra.length) clearInterval(orologio); };
  function anima() { if (occupato || lavori.length) barraTask(3); clearInterval(orologio); orologio = setInterval(() => { fase++; disegna(true); }, 90); disegna(); }
  async function finita() {
    if (scrive) { metti(...scrive.fine().map(r => D.RIENTRO + r)); scrive = undefined; } vive.clear(); togliConferme(x => !x.tuo); pensiero = ""; attivita = ""; letti = undefined; occupato = false; riposa(); barraTask(0); if (Date.now() - da > 15000) out.write("\x07"); disegna(); void seguiLingua().catch(() => {});
    if (chat) try { const c = (await api("GET", "chats")).find((x: any) => x.id === chat.id); if (c) { chat.title = c.title; titolo(`${c.title} · ${NOME}`); } } catch {}
    await resoconti().catch(errore); if (coda.length && !fermo) { const x = coda.shift()!; return void manda(x); } if (coda.length) return;
    if (conf.auto === 3 && conf.workspace && ultima && !fermo && !menu && ed.vuoto) { const v = await chiedi(tr("Il piano va bene?"), [{ id: "0", nome: tr("Procedi"), nota: tr("chiede conferma a ogni modifica") }, { id: "1", nome: tr("Procedi, file senza chiedere"), nota: tr("chiede solo per i comandi") }, { id: "", nome: tr("Continuo a parlarne") }]); if (v) { await cambia({ auto: Number(v) }); await manda(conLingua(chat?.lingua || "it", () => pm("Procedi con il piano."))); } }
  }
  const chiudiTesto = () => { if (scrive) { const r = scrive.fine(); if (r.length) metti(...r.map(x => D.RIENTRO + x), ""); scrive = undefined; } if (pensiero) { ultimoRagionamento += (ultimoRagionamento ? "\n\n" : "") + pensiero.trim(); if (dettagli) metti(...avvolgi(pensiero.trim(), W() - 4).map(x => t("linea", "  │ ") + t("tenue", x)), ""); else if (Date.now() - pensaDa > 3000) nota(tr`Ha ragionato per ${durata(Date.now() - pensaDa)}`); pensiero = ""; } };
  function evento(e: any) {
    switch (e.t) {
      case "stato": attivita = e.x; letti = undefined; break; case "avviso": chiudiTesto(); nota(e.x, "ambra"); break;
      case "utente": attivita = ""; { const n = [...(e.docs || []).map(docText), ...(e.recalled ? [e.recalled === 1 ? tr("1 ricordo di questa chat") : tr`${e.recalled} ricordi di questa chat`] : [])]; if (n.length) nota(tr`Nel contesto: ${n.join(", ")}`); } break;
      case "leggo": attivita = tr("Legge il contesto"); letti = { d: e.d, n: e.n }; break; case "contesto": { const { t: _t, ...u } = e; uso = u; st.engine = { ...st.engine, ctx: u.ctx, state: "pronto" }; break; }
      case "spazio": chiudiTesto(); nota("◇ " + spazio(e), "celeste"); break; case "pensa": attivita = ""; letti = undefined; if (!pensiero) pensaDa = Date.now(); pensiero += e.x; break;
      case "testo": attivita = ""; letti = undefined; if (!scrive) { chiudiTesto(); scrive = new Testo(() => W() - 4); ultima = ""; if (dopoStrumenti) metti(""); dopoStrumenti = false; } ultima += e.x; { const r = scrive.scrivi(e.x); if (r.length) metti(...r.map(x => D.RIENTRO + x)); } break;
      case "strumento": attivita = ""; letti = undefined; chiudiTesto(); vive.set(e.id, { nome: e.name, args: e.args || {}, passi: [], da: Date.now(), ferma: e.name === "delegate" }); break; case "agente": { const v = vive.get(e.id); if (v) { v.ferma = false; v.da = Date.now(); } break; } case "esplora": vive.get(e.id)?.passi.push({ nome: e.name, args: e.args }); break;
      case "ritira": chiudiTesto(); ultima = ""; nota(e.x || tr("Da rifare: rispondeva senza aprire i file."), "ambra"); break;
      case "conferma": attivita = ""; domanda(e); break;
      case "esito": { const v = vive.get(e.id); vive.delete(e.id); togliConferme(x => !x.tuo && (x.id === e.id || x.chi === e.id)); if (!v) break; dopoStrumenti = true; ultimiEsiti.push({ nome: v.nome, args: v.args, x: e.x }); metti(...righeEsito(v.nome, v.args, e.x, e.error, v.passi.length, Date.now() - v.da)); break; }
      case "verifica": metti(aiLati(`${e.ok ? t("verde", tr("✓ Verifica superata")) : t("rosso", tr("✗ Verifica fallita"))} ${t("codice", e.cmd)}`, "", W()), ...(e.ok ? [] : D.coda(e.x, W(), 12)), ""); break;
      case "errore": chiudiTesto(); if (e.x !== "Interrotto") nota(e.x, "rosso"); break;
      case "fine": { chiudiTesto(); const r: string[] = []; if (e.files?.length) r.push(...piedeFile(e.files)); if (e.stopped) r.push(t("ambra", "  " + tr("Fermato"))); if (e.nulla) r.push(t("ambra", "  " + tr("Nessun file è cambiato, anche se il modello dice altro."))); if (e.cut) r.push(t("ambra", "  " + (e.loop ? tr("Il modello si ripeteva: l'ho fermato.") : tr("Risposta troncata: scrivi “continua”.")))); if (e.stats) r.push(D.pie(e.stats, W())); metti(...r, ""); break; }
    } disegna();
  }
  const piedeFile = (l: any[]) => [`  ${forte(l.length === 1 ? tr("1 file cambiato") : tr`${l.length} file cambiati`)}${t("tenue", "   " + tr("/modifiche li mostra, /annulla li riporta a prima"))}`, ...l.slice(0, 12).map(x => `  ${t("codice", tagliaInizio(x.path, W() - 24))}  ${x.grande ? t("tenue", tr("troppo grande per tenerne una copia: non si annulla")) : D.conto(x.add, x.del)}${x.created ? t("tenue", "  " + tr("nuovo")) : ""}`), ...(l.length > 12 ? [t("tenue", "  " + tr`e altri ${l.length - 12}`)] : [])];
  function righeEsito(nome: string, args: any, x: string, err: boolean, passi: number, ms: number): string[] {
    const w = W(), breve = esitoBreve(nome, x, err); if (err) return [D.strumento(nome, args, w, "", "errore", "", etichetta(nome, args)), ...avvolgi(breve, w - 6).slice(0, 4).map(r => t("linea", "  │ ") + t("rosso", r))];
    const tempo = ms > 3000 ? durata(ms) : "";
    if (nome === "edit") { const r = diff(args.old || "", args.new || ""), a = r.filter(z => z.t === "+").length, d = r.filter(z => z.t === "-").length; return [D.strumento(nome, args, w, `+${a} −${d}`), ...D.differenze(r, args.path || "", w, dettagli ? 200 : 14, false)]; }
    if (nome === "write") { const r = diff("", args.content || ""); return [D.strumento(nome, args, w, tr`${num(r.length)} righe##scritte`), ...D.differenze(r, args.path || "", w, dettagli ? 200 : 8)]; }
    if (nome === "run") return [D.strumento(nome, args, w, tempo), ...D.coda(x, w, dettagli ? 60 : 6)]; if (nome === "explore" || nome === "delegate") return [D.strumento(nome, args, w, [passi ? passaggi(passi) : "", tempo].filter(Boolean).join(", "), "ok", "", etichetta(nome, args)), ...D.coda((nome === "delegate" && !dettagli ? x.replace(/\n\n(Righe citate, copiate dai file|Quoted lines, copied from the files):\n[\s\S]*$/, "") : x).replace(/\n\n\[(Esplorazione conclus|Lavoro conclus|Exploration finished|Job finished)[\s\S]*$/, ""), w, dettagli ? 60 : 8)];
    return [D.strumento(nome, args, w, [breve, tempo].filter(Boolean).join(", ")), ...(dettagli ? D.coda(x, w, 40) : /^(list|search|read|web_search|web_read|recall|mcp_find)$/.test(nome) ? [] : D.coda(x, w, 3))];
  }

  // ---- comandi ----
  async function comando(riga: string) { await Promise.race([seguiLingua().catch(() => {}), new Promise(k => setTimeout(k, 300).unref())]); try { await esegui(riga); } catch (e) { errore(e); } disegna(); }
  async function esegui(riga: string) {
    const [, k0, arg0] = /^\/([\w-]+)\s*([\s\S]*)$/.exec(riga.trim())!, k = ALTRI[k0.toLowerCase()] || k0.toLowerCase(), v = arg0.trim().replace(/^"|"$/g, ""); if (occupato && !["contesto", "copia", "aiuto", "esci", "modifiche", "browser", "agenti"].includes(k)) return dimmi(tr("Aspetta la fine della risposta, o fermala con Esc."));
    switch (k) {
      case "nuova": { const { workspace, model, effort } = conf; if (squadra.length) nota(tr("Gli agenti della chat di prima continuano: /chat per ritrovarli."), "celeste"); lasciaSquadra(); chat = null; uso = null; allegati = []; ultima = ""; conf = { ...conf, workspace, model, effort, auto: conf.auto === 2 ? 0 : conf.auto }; titolo(NOME); metti("", t("linea", "─".repeat(W())), t("tenue", "  " + (workspace ? tr`Nuova chat, contesto vuoto. Cartella: ${nomeCartella(workspace)}` : tr("Nuova chat, contesto vuoto"))), ""); void stima(); scalda(); return; }
      case "chat": { const l = await api("GET", "chats"); if (!l.length) return nota(tr("Non ci sono ancora chat.")); return apri({ titolo: tr("Riprendi una chat"), aiuto: tr("↑↓ scegli · Invio apre · Canc elimina · Esc annulla"), voci: l.map((c: any) => ({ id: c.id, nome: pulisci(c.title), nota: nomeCartella(c.workspace), destra: quando(c.updated), gruppo: gruppo(c.updated) })), scegli: x => riprendi(x.id), canc: async (x, m) => { if (!x.dati) { x.dati = 1; x.nota = tr("premi ancora Canc per eliminarla"); return; } await api("DELETE", "chats/" + x.id); m.voci = m.voci.filter(y => y !== x); m.i = Math.min(m.i, m.voci.length - 1); if (chat?.id === x.id) { chat = null; uso = null; } } }); }
      case "modello": return v ? cambiaModello(v) : scegliModello(); case "cartella": return v ? mettiCartella(v) : scegliCartella();
      case "web": await cambia({ web: acceso(v, conf.web) }); return dimmi(conf.web ? tr("Web acceso: può cercare e leggere pagine") : tr("Web spento"));
      case "agente": { await delProgetto(); if (v) { const a = agenti.find(a => a.id === v.toLowerCase() || a.nome.toLowerCase() === v.toLowerCase()); if (!a) throw new Error(tr`Nessun agente si chiama ${v}.`); await cambia({ agent: a.id }); return dimmi(tr`Agente: ${a.nome}`); } return apri({ titolo: tr("Agente"), i: agenti.findIndex(a => a.id === conf.agent) + 1, voci: [{ id: "", nome: tr("Nessuno"), nota: tr("istruzioni di base, tutti gli strumenti della chat") }, ...agenti.map(a => ({ id: a.id, nome: pulisci(a.nome), nota: pulisci(a.descrizione), destra: tr(DI[a.da] ?? "") }))], aiuto: tr`I tuoi agenti sono file di testo in ${path.join(DIRS.data, "agenti")}`, scegli: async x => { await cambia({ agent: x.id }); dimmi(x.id ? tr`Agente: ${x.nome}` : tr("Nessun agente")); } }); }
      case "connessioni": { const l = await api("GET", "mcp"); if (!l.length) return nota(tr("Nessun server MCP configurato. Aggiungilo dal browser (/browser, pagina Connessioni) incollando il blocco mcpServers che trovi nella sua documentazione.")); return apri({ titolo: tr("Strumenti di altri programmi, per questa chat"), piu: true, voci: l.map((m: any) => ({ id: m.name, nome: m.name, nota: m.error ? pulisci(m.error) : m.tools.length ? tr`${m.tools.length} strumenti` : tr("mai collegato: lo collego ora"), destra: m.tokens ? tr`+${num(m.tokens)} token a richiesta` : "", acceso: conf.mcp.includes(m.name) })), scegli: async (_x, m) => { const on = m.voci.filter(v => v.acceso).map(v => v.id); for (const n of on) if (!l.find((x: any) => x.name === n).tools.length) { dimmi(tr`Collego ${n}`, 90000); await api("POST", `mcp/${n}/test`); } await cambia({ mcp: on }); dimmi(on.length ? tr`Attivi: ${on.join(", ")}` : tr("Nessuno strumento esterno")); } }); }
      case "agenti": {
        await delProgetto(); if (/^(acces[oaie]|spent[oaie]|sì|si|no|on|off|yes)$/i.test(v)) return mettiTeam(acceso(v, conf.team)); const tutti: any[] = chat ? pulito(await api("GET", `chats/${chat.id}/agents`)) : [];
        const stop = async (l: any[]) => { for (const a of l) await api("POST", `agents/${encodeURIComponent(a.id)}/stop`).catch(() => {}); dimmi(l.length === 1 ? tr`Fermo ${l[0].nome}` : tr`Fermo ${l.length} agenti`); }; if (/^(ferma|stop)$/i.test(v)) return tutti.length ? stop(tutti) : nota(tr("Nessun agente al lavoro."));
        if (v) { const riga = v.startsWith("@") ? v : "@" + v, l = lanci(riga, agenti); if (!l) throw new Error(tr`Nessun agente si chiama ${v.replace(/^@/, "").split(/\s/)[0]}.`); if (l[0].compito) return lancia(riga, riga, l); ed.imposta(riga.trim() + " "); return; }
        return apri({ titolo: tr("Agenti"), aiuto: tr("↑↓ scegli · Invio conferma · Esc annulla"), voci: [{ id: "team", nome: tr("Il modello può usare agenti"), nota: conf.team ? tr("acceso: divide i lavori grandi e li affida") : tr("spento"), acceso: conf.team }, ...tutti.map(a => ({ id: "x" + a.id, nome: tr`Ferma ${a.nome}`, nota: a.compito.replace(/\s+/g, " "), gruppo: tr("Al lavoro"), dati: a })), ...(conf.agent ? [{ id: "via", nome: tr`Togli ${pulisci(agenti.find(a => a.id === conf.agent)?.nome || conf.agent)} da questa chat`, nota: tr("la chat segue ancora le sue istruzioni") }] : []), ...agenti.map(a => ({ id: "@" + nomeAgente(a), nome: "@" + nomeAgente(a), nota: pulisci(a.descrizione), destra: tr(DI[a.da] ?? ""), gruppo: tr("Avviane uno: scegli, poi scrivi il compito") }))],
          scegli: async x => { if (x.id === "team") return mettiTeam(!conf.team); if (x.id === "via") { await cambia({ agent: "" }); return dimmi(tr("Istruzioni di base")); } if (x.dati) return stop([x.dati]); ed.imposta(x.id + " " + ed.testo); } });
      }
      case "conferme": { const i = ["chiedi", "file", "piano", "mai"].indexOf(valore("conferme", v === "tutto" ? "mai" : v)); if (v && i < 0) throw new Error(tr("Scegli: chiedi, file, piano o mai.")); if (i >= 0) { await cambia({ auto: CONFERME[i].v }); return dimmi(`${tr(CONFERME[i].nome)}: ${tr(CONFERME[i].nota)}`); } return apri({ titolo: tr("Quando chiedere conferma"), i: CONFERME.findIndex((x: any) => x.v === conf.auto), voci: CONFERME.map((x: any) => ({ id: String(x.v), nome: tr(x.nome), nota: tr(x.nota) })), scegli: x => cambia({ auto: Number(x.id) }), aiuto: tr("Shift+Tab passa dall'uno all'altro, tranne l'ultimo") }); }
      case "verifica": if (!conf.workspace && v) throw new Error(tr("La verifica serve quando il modello lavora in una cartella: /cartella.")); await cambia({ verify: v }); return nota(v ? tr`Dopo ogni modifica eseguo: ${v}. Se fallisce, l'errore torna al modello.` : tr("Nessuna verifica. Per esempio: /verifica npm test"));
      case "ragionamento": { const l = valore("ragionamento", v); if (v && !RAGIONAMENTO.some((x: any) => x[0] === l)) throw new Error(tr("Scegli: minimo, normale o alto.")); if (v) { await cambia({ effort: l }); return dimmi(tr`Ragionamento ${tr(LIVELLI[l])}`); } return apri({ titolo: tr("Ragionamento"), i: RAGIONAMENTO.findIndex((x: any) => x[0] === conf.effort), voci: RAGIONAMENTO.map((x: any) => ({ id: x[0], nome: tr(x[1]), nota: tr(x[2]) })), scegli: x => cambia({ effort: x.id }) }); }
      case "contesto": if (chat && !occupato) { const g = await api("GET", "chats/" + chat.id); if (g.usage) uso = g.usage; } return metti(...D.contesto(uso, W())); case "modifiche": return modifiche(v);
      case "annulla": { const u = chat && (await api("GET", "chats/" + chat.id)).rows.filter((r: any) => r.undo && !r.meta.lancio && !lasciati.has(r.id)).at(-1), suo = u?.meta.agente, turno = suo?.turno ?? u?.id; if (!u) return nota(lasciati.size ? tr("Restano solo modifiche a file che hai cambiato anche tu: non le tocco.") : tr("Non ci sono modifiche da annullare.")); const d = await api("GET", `chats/${chat.id}/diff?turn=${turno}${suo ? "&solo=1" : ""}`), quale = pulisci(suo ? `${suo.nome}: ${suo.compito}` : u.content).replace(/\s+/g, " ").slice(0, 40); if (d.length && !await chiedi(d.length === 1 ? tr`Riportare ${d[0].path} a prima di “${quale}”?` : tr`Riportare ${d.length} file a prima di “${quale}”?`, [{ id: "si", nome: tr("Sì, annulla le modifiche") }, { id: "", nome: tr("No") }])) return; const r = await api("POST", `chats/${chat.id}/undo`, { turn: turno, solo: !!suo }); if (r.skipped.length) lasciati.add(u.id); return nota(tr`Ripristinati: ${r.done.join(", ") || tr("nessuno")}.` + (r.skipped.length ? " " + tr`Lasciati com'erano, perché cambiati da te nel frattempo, troppo grandi o aperti in un altro programma: ${r.skipped.join(", ")}.` : "")); }
      case "riprova": { const g = chat && await api("GET", "chats/" + chat.id), u = g?.rows.filter((r: any) => r.role === "user" && !r.meta.auto && !r.meta.lancio && !r.meta.agente).at(-1); if (!u) return nota(tr("Non c'è ancora una risposta da rifare.")); if (u.id < g.chat.keepFrom) return nota(tr("Quel messaggio è già stato riassunto: non si può rifare.")); occupato = true; fermo = false; da = Date.now(); attivita = tr("Riprovo"); anima(); metti(...D.utente(pulisci(u.content), W(), [tr("di nuovo")])); try { await ascolta("POST", `chats/${chat.id}/send`, { text: u.content, docs: (u.meta.docs || []).map((d: any) => d.id), images: u.meta.images || [], from: u.id }); } finally { await finita(); } return; }
      case "finestra": {
        const mettiFinestra = async (x: number) => { await api("POST", "settings", { ctx: x }); st = await api("GET", "state"); const c = st.settings.ctx; nota((c ? tr`Finestra di ${num(c)} token: vale dal prossimo messaggio, che ricarica il modello.` : tr("Finestra automatica: vale dal prossimo messaggio.")) + (c > 131072 ? " " + tr("Con una finestra così ampia le prestazioni potrebbero scendere. Se la memoria non basta, Vertex la riduce e lo dice.") : "")); };
        if (v) { const s = valore("finestra", v.toLowerCase()).replace(/[.,\s]/g, ""), n = /^\d+k$/.test(s) ? parseInt(s) * 1024 : Number(s); if (!Number.isInteger(n) || n && (n < 2048 || n > 524288)) throw new Error(tr("Scrivi quanti token, da 2048 a 524288, oppure: /finestra automatica")); return mettiFinestra(n); }
        st = await api("GET", "state"); return apri({ titolo: tr("Finestra di contesto"), i: Math.max(0, FINESTRE.findIndex((x: any) => x[0] === st.settings.ctx)), voci: FINESTRE.map(([x, n]: any) => ({ id: String(x), nome: x ? num(x) : tr("Automatica"), nota: n && tr(n) })), scegli: x => mettiFinestra(Number(x.id)), aiuto: tr("Vale per tutte le chat") });
      }
      case "copia": if (!ultima.trim()) return nota(tr("Non c'è ancora una risposta da copiare.")); await sistema.appunti(ultima.trim()); return dimmi(tr("Risposta copiata")); case "allega": { if (!v) return gia(); const p = path.resolve(v.replace(/^~(?=$|[\\/])/, os.homedir())); if (!fs.existsSync(p)) throw new Error(tr`Non trovo ${p}`); return allega(p); }
      case "duplica": if (!chat) return nota(tr("Non c'è ancora nulla da duplicare.")); chat = await api("POST", `chats/${chat.id}/fork`, {}); conf = daChat(chat); titolo(`${chat.title} · ${NOME}`); return nota(tr("Da qui in poi scrivi in una copia. L'originale è rimasta com'era: /chat per tornarci."));
      case "titolo": if (!chat || !v) return nota(chat ? tr("Scrivi il nome: /titolo NOME") : tr("La chat prende un nome dal primo messaggio.")); chat = await api("PATCH", "chats/" + chat.id, { title: v }); titolo(`${chat.title} · ${NOME}`); return dimmi(tr("Titolo cambiato"));
      case "esporta": { if (!chat) return nota(tr("Non c'è ancora nulla da esportare.")); const e = await api("GET", `chats/${chat.id}/export`); let p = path.resolve(v || e.name); if (v && fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, e.name); if (fs.existsSync(p) && !await chiedi(tr`${path.basename(p)} esiste già. Sostituirlo?`, [{ id: "si", nome: tr("Sì") }, { id: "", nome: tr("No") }])) return; fs.writeFileSync(p, e.text); return nota(tr`Salvata in ${p}`); }
      case "libera": if (occupato) return nota(tr("Aspetta la fine della risposta, o fermala con Esc.")); clearTimeout(caldo); await api("POST", "unload"); return nota(tr("Memoria liberata. Il modello torna da solo al prossimo messaggio."));
      case "browser": { const { url } = await api("POST", "ui"); sistema.apri(url + (chat ? "/#" + chat.id : "")); return nota(mio ? tr`Aperta nel browser: ${url}. Resta aperta finché non chiudi questa finestra.` : tr`Aperta nel browser: ${url}. Resta aperta finché non chiudi la finestra che tiene il modello.`); }
      case "tema": { const c = valore("tema", v); if (v && !["auto", "scuro", "chiaro"].includes(c)) throw new Error(tr("Scegli: auto, scuro o chiaro.")); const metti2 = async (x: string) => { await api("POST", "settings", { terminale: x }); imposta(prof, x === "auto" ? sfondoScuro : x === "scuro"); disegna(true); }; if (v) return metti2(c); return apri({ titolo: tr("Colori del terminale"), i: ["auto", "scuro", "chiaro"].indexOf(st.settings.terminale), voci: [{ id: "auto", nome: tr("Automatico"), nota: tr("segue lo sfondo di questa finestra") }, { id: "scuro", nome: tr("Per sfondo scuro") }, { id: "chiaro", nome: tr("Per sfondo chiaro") }], scegli: x => metti2(x.id) }); }
      case "lingua": {
        const l = ["auto", "it", "en"], c = valore("lingua", v.toLowerCase()); if (v && !l.includes(c)) throw new Error(tr("Scegli: automatica, italiano o inglese."));
        const parla = async (x: string) => { await api("POST", "settings", { lingua: x }); st = await api("GET", "state"); await seguiLingua(); if (process.env.VERTEX_LINGUA) return nota(tr("Scelta salvata, ma finché c'è VERTEX_LINGUA vale quella.")); dimmi(x === "auto" ? tr`Lingua automatica: ${LINGUE[lingua()]}` : tr`Lingua: ${LINGUE[x]}`); };
        if (v) return parla(c); st = await api("GET", "state"); return apri({ titolo: tr("Lingua"), i: l.indexOf(st.settings.lingua), voci: [{ id: "auto", nome: tr("Automatica"), nota: tr("segue la lingua del computer") }, { id: "it", nome: LINGUE.it }, { id: "en", nome: LINGUE.en }], scegli: x => parla(x.id) });
      }
      case "aiuto": return aiuto(); case "esci": return esci();
    }
  }
  async function modifiche(quale: string) { const l = chat ? await api("GET", `chats/${chat.id}/diff`) : []; if (!l.length) return nota(tr("In questa chat nessun file è cambiato.")); const r: string[] = [""]; for (const d of pulito(l)) { if (quale && !d.path.includes(quale)) continue; r.push(aiLati(`  ${forte(t("codice", d.path))}  ${D.conto(d.add, d.del)}`, d.state === "modificato" ? "" : t("tenue", tr(STATI[d.state] ?? d.state)), W()), ...D.differenze(d.rows, d.path, W(), 80), ""); } metti(...r); }
  async function mettiCartella(v: string) { const p = path.resolve(v.replace(/^~(?=$|[\\/])/, os.homedir())); if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) throw new Error(tr`Non è una cartella: ${p}`); await cambia({ workspace: p }); nota(tr`Può leggere e modificare i file in ${p}. ${tr(D.modo(conf.auto).nome)}: ${tr(D.modo(conf.auto).nota)}.`); }
  async function scegliCartella() {
    const usate = [...new Set((await api("GET", "chats")).map((c: any) => c.workspace).filter(Boolean))].filter((x: any) => x !== process.cwd() && fs.existsSync(x)).slice(0, 8) as string[]; const v = await chiedi(tr("Cartella di lavoro"), [{ id: process.cwd(), nome: tr("Questa cartella"), nota: process.cwd() }, ...usate.map(p => ({ id: p, nome: nomeCartella(p), nota: p })), { id: "?", nome: tr("Scegli un'altra…"), nota: tr("apre la finestra di scelta") }, ...(conf.workspace ? [{ id: "-", nome: tr("Nessuna"), nota: tr("toglie gli strumenti sui file: contesto più leggero") }] : [])]);
    if (!v) return; if (v === "-") { await cambia({ workspace: "" }); return nota(tr("Nessuna cartella: gli strumenti sui file sono usciti dal contesto.")); } if (v === "?") { const p = (await api("POST", "folder")).path; return p ? mettiCartella(p) : undefined; } return mettiCartella(v);
  }
  async function cambiaModello(id: string) { st = await api("GET", "state?fresh"); const m = trovaModello(st.models, id); if (!m) throw new Error(tr("Modello non trovato: /modello mostra quelli disponibili.")); await cambia({ model: m.id }); await api("POST", "settings", { model: m.id }); dimmi(tr`Modello: ${pulisci(m.name)}`); }
  async function scegliModello() {
    st = await api("GET", "state?fresh"); const manca = (st.catalog || []).filter((c: any) => c.state !== "pronto" && c.qui?.esito !== "no").sort((a: any, b: any) => (b.qui?.consigliato ? 1 : 0) - (a.qui?.consigliato ? 1 : 0)), dove: Record<string, string> = { llama: tr("sul computer"), lmstudio: "LM Studio" };
    apri({ titolo: tr("Modello"), i: Math.max(0, st.models.findIndex((m: any) => m.id === (conf.model || st.models[0]?.id))), vuoto: tr("Nessun modello##elenco"), voci: [...st.models.map((m: any) => ({ id: m.id, nome: pulisci(m.name), nota: [m.sizeGB ? dec(m.sizeGB, 3) + " GB" : "", m.vision ? tr("vede le immagini") : ""].filter(Boolean).join(", "), destra: dove[m.engine] || tr("server") })), ...manca.map((c: any) => ({ id: "+" + c.id, nome: tr`Scarica ${c.name}`, nota: c.qui?.misura ? tr`${dec(c.gb, 3)} GB, ${c.qui.misura} token/s nelle nostre prove. ${c.note}` : `${dec(c.gb, 3)} GB. ${c.note}`, destra: c.qui?.consigliato ? tr("consigliato qui") : c.qui?.esito === "lento" ? tr("lento qui") : tr("da scaricare") }))], scegli: x => x.id[0] === "+" ? scarica(x.id.slice(1)) : cambiaModello(x.id) });
  }
  async function scarica(id: string) { if (!st.engineReady) await api("POST", "install"); await api("POST", "download", { id }); nota(tr("Scarico in sottofondo: se chiudi, la prossima volta riparte da dove era.")); segueLavori(); }
  function segueLavori() { anima(); barraTask(0); const giro = async () => { if (uscita) return; const x = await api("GET", "state").catch(() => null); if (!x) return; st = x; const prima = lavori; lavori = x.jobs.filter((j: any) => j.state === "scarico" || j.state === "verifico"); for (const p of prima) { const j = x.jobs.find((y: any) => y.id === p.id); if (j && j.state === "fatto") nota(tr`${pulisci(j.name)}: pronto.`, "verde"); else if (j?.state === "errore") errore(new Error(`${j.name}: ${j.error}`)); } if (!lavori.length) { riposa(); if (!conf.model && x.models[0]) conf.model = x.models[0].id; return disegna(); } setTimeout(giro, 700); }; void giro(); }
  function aiuto() {
    const w = W(), due = (l: [string, string][]) => { const n = Math.max(...l.map(x => largh(x[0]))); return l.map(([a, b]) => `  ${t("celeste", a.padEnd(n))}  ${t("tenue", b)}`); };
    metti("", "  " + forte(tr("Tasti")), ...due([[tr("Invio"), tr("invia. Mentre risponde, mette in coda")], [tr("Ctrl+J, Alt+Invio, \\ e Invio"), tr("va a capo")], ["Esc", tr("ferma la risposta")], ["Shift+Tab", tr("cambia quando chiede conferma, e la modalità piano")], ["@", tr("nomina un file della cartella: entra nel contesto")], [tr("@nome compito"), tr("a inizio riga avvia un agente, e più righe più agenti insieme")], ["↑ ↓", tr("messaggi già scritti")], ["Ctrl+O", tr("mostra ragionamento ed esiti per intero")], ["Ctrl+L", tr("pulisce lo schermo")], [tr("Ctrl+C due volte"), tr("esce")]]), "", "  " + forte(tr("Comandi")), ...due(COMANDI.map(([a, , b, c]) => ["/" + nomeDi(a) + (c ? " " + tr(c) : ""), tr(b)])), ...(comandi.length ? ["", "  " + forte(tr("Messaggi pronti")), ...due(comandi.map(c => ["/" + c.id, taglia(pulisci(c.descrizione), w - 24)]))] : []), "", t("tenue", "  " + tr("Per allegare un file, trascinalo in questa finestra.")), "");
  }

  // ---- riprendere una chat ----
  /** Si cambia chat: gli agenti di quella di prima continuano, ma non si guardano più. */
  function lasciaSquadra() { clearTimeout(giraSquadra); squadra = []; attesi.clear(); togliConferme(x => x.tuo); riposa(); }
  async function mettiTeam(on: boolean) { await cambia({ team: on }); nota(on ? tr("Il modello può usare agenti: divide i lavori grandi e li affida, anche a più agenti insieme. Riceve solo i resoconti.") : tr("Il modello non usa agenti. Tu puoi avviarne quando vuoi, con @nome e il compito.")); }
  async function riprendi(id: string) {
    const g = pulito(await api("GET", "chats/" + id)); lasciaSquadra(); chat = g.chat; conf = daChat(chat); uso = g.usage; allegati = []; await delProgetto(); titolo(`${chat.title} · ${NOME}`); const w = W(), r: string[] = ["", aiLati(t("linea", "── ") + forte(t("celeste", chat.title)) + " ", t("tenue", quando(chat.updated)), w)], tutte = g.rows, primi = tutte.filter((x: any) => x.role === "user" && !x.meta.auto && !x.meta.agente && (!x.meta.lancio || x.content)), daQui = primi.length > 4 ? primi.at(-4).id : 0; if (daQui) r.push(t("tenue", "  " + tr`${primi.length - 4} messaggi più vecchi non mostrati: sono tutti nel browser (/browser) e in memoria.`));
    const nomi = new Map<string, { nome: string; args: any }>(), ultimoU = primi.findLast((x: any) => !x.meta.lancio);
    for (const x of tutte) { if (x.id < daQui || (g.running && ultimoU && x.id >= ultimoU.id && !x.meta.lancio)) continue; if (x.meta.lancio && !x.content) continue; if (x.meta.agente) { if (r.at(-1)) r.push(""); r.push(...righeResoconto(x)); continue; } if (x.role === "user") { if (!x.meta.auto) r.push(...D.utente(x.content, w, (x.meta.docs || []).map(docText))); for (const a of x.meta.avvisi || []) r.push(...avvolgi(t("ambra", a), w - 2).map(y => D.RIENTRO + y)); } else if (x.role === "assistant") { for (const c of leggi(x.calls)) nomi.set(c.id, { nome: c.function.name, args: leggi(c.function.arguments) }); if (x.content.trim()) { const z = new Testo(() => W() - 4); if (r.at(-1)) r.push(""); r.push(...[...z.scrivi(x.content), ...z.fine()].map(y => D.RIENTRO + y), ""); ultima = x.content; } if (x.meta.files?.length) r.push(...piedeFile(x.meta.files), ""); if (x.meta.nulla) r.push(t("ambra", "  " + tr("Nessun file è cambiato, anche se il modello dice altro.")), ""); } else { const n = nomi.get(x.callId); if (n) r.push(...righeEsito(n.nome, n.args, x.content, x.meta.error, x.kids?.length || 0, 0)); } }
    metti(...r); if (g.agenti?.some((a: any) => a.tuo)) { vedi(g.agenti); segueSquadra(id); } if (g.running) { occupato = true; fermo = false; da = Date.now(); attivita = tr("Riprendo la risposta in corso"); anima(); if (ultimoU) metti(...D.utente(ultimoU.content, w)); try { await ascolta("GET", `chats/${id}/live`); } catch (e) { errore(e); } finally { await finita(); } } else if (st.engine?.state === "pronto") scalda(); else void stima();
  }
  async function esci() { if (uscita) return; clearInterval(orologio); clearTimeout(disegno); ora(); uscita = true; const x = chat && ultima ? [t("tenue", "  " + tr`Per riprendere questa chat: ${path.basename(process.argv[1] || "vertex").replace(/\.js$/, "")} chat --continua`)] : []; s.chiudi(x); ripristina(); barraTask(0); if (mio) { const { close } = await import("../server.ts"); await close(); } process.exit(0); }
  const ripristina = () => { out.write("\x1b[?2004l\x1b[?25h\x1b]2;\x07"); try { stdin.setRawMode(false); } catch {} stdin.pause(); };
  process.removeAllListeners("warning"); process.on("warning", w => fs.appendFile(path.join(DIRS.logs, "vertex.log"), new Date().toISOString() + " " + w.message + "\n", () => {})); process.on("exit", () => { if (!uscita) ripristina(); }); process.on("uncaughtException", e => { uscita = true; s.chiudi(); ripristina(); console.error(e); process.exit(1); }); process.on("unhandledRejection", e => errore(e));
  let tR: any; out.on("resize", () => { clearTimeout(tR); tR = setTimeout(() => disegna(true), 60); });

  // ---- avvio ----
  attivita = ""; titolo(NOME); st = await collega(); conf.model = st.settings.model || st.models[0]?.id || ""; conf.effort = st.settings.effort; if (o.cartella) conf.workspace = path.resolve(o.cartella); if (o.agente) conf.agent = o.agente; await delProgetto();
  if (o.modello) { const m = trovaModello(st.models, o.modello); if (!m) throw new Error(tr`Modello non trovato: ${o.modello}`); conf.model = m.id; }
  if (o.agente && !agenti.some(a => a.id === o.agente)) throw new Error(tr`Agente non trovato: ${o.agente}`);
  const qui = process.cwd(), casa = path.resolve(qui) === path.resolve(os.homedir()) || path.resolve(qui) === path.resolve(import.meta.dirname, "../..");
  metti(...D.benvenuto(W(), { nome: st.name || NOME, versione: st.version, modello: modello(), righe: [conf.workspace ? tagliaInizio(conf.workspace, 60) : casa ? tr("Nessuna cartella: /cartella per lavorare sui file") : tr`/cartella per lavorare sui file di ${nomeCartella(qui)}`, tr("/ comandi   @ file e agenti   ? aiuto")] }));
  if (st.jobs?.some((j: any) => j.state === "scarico" || j.state === "verifico")) segueLavori();
  if (o.continua) { const l = await api("GET", "chats"), c = o.cartella ? l.find((x: any) => x.workspace === conf.workspace) : l[0]; if (c) return riprendi(c.id); nota(tr("Non ci sono chat da continuare.")); }
  const serve = !st.engineReady && (st.models.find((m: any) => m.id === conf.model) || st.models[0])?.engine === "llama"; // con un server collegato il motore locale non serve
  for (const x of [...(st.avvisi || []), ...(st.pc?.ostacoli || []), ...(!st.models.length ? st.pc?.avvisi || [] : [])]) nota(x, "ambra");
  if (serve || !st.models.length) { nota(!st.models.length ? tr("Per cominciare serve un modello. Se usi già LM Studio, i suoi modelli compaiono da soli. Se hai già un file GGUF: vertex modelli aggiungi FILE.") : st.guasto ? st.guasto + " " + tr("Lo riscarico ora.") : tr("Manca il motore: lo scarico ora.")); if (st.models.length) { await api("POST", "install"); segueLavori(); } else await scegliModello(); return; }
  void stima(); scalda(); disegna(true);
}
