// L'interfaccia nel terminale. Parla con il motore attraverso il canale interno: nessuna porta di rete, nessun browser.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DIRS, loadSettings } from "../config.ts";
import { sistema } from "../sistema/index.ts";
import { NOME } from "../nome.ts";
import { api, collega, mio, segui } from "../canale.ts";
import { diff } from "../edit.ts";
// @ts-ignore: file condiviso con il browser
import { CONFERME, RAGIONAMENTO, conChiocciola, docText, durata, esitoBreve, gruppo, nomeCartella, nomeStrumento, nominati, num, quando, spazio, staNominando, trovaModello } from "../../ui/parole.js";
import { corsivo, forte, imposta, profondita, riflesso, t } from "./colori.ts";
import { aiLati, avvolgi, largh, pulisci, taglia, tagliaInizio } from "./larghezza.ts";
import { Testo } from "./markdown.ts";
import { Schermo } from "./schermo.ts";
import { Tasti, type Tasto } from "./tasti.ts";
import { Editor } from "./editor.ts";
import * as D from "./disegni.ts";

interface Menu { titolo: string; voci: D.Voce[]; i: number; filtro: string; aiuto?: string; vuoto?: string; piu?: boolean; scegli: (v: D.Voce, m: Menu) => any; annulla?: () => void; canc?: (v: D.Voce, m: Menu) => any }
interface Allegato { nome: string; id?: string; immagine?: string; nota: string }
interface Conf { model: string; effort: string; workspace: string; web: boolean; auto: number; verify: string; agent: string; mcp: string[]; team: boolean }
const STORICO = path.join(DIRS.data, "storico.json"), leggiJson = (p: string, d: any) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return d; } };
/** Ciò che arriva da modello, file e pagine non deve poter comandare il terminale. */
const pulito = (x: any): any => typeof x === "string" ? pulisci(x) : Array.isArray(x) ? x.map(pulito) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, pulito(v)])) : x;
const PENSA = ["Ragiona", "Ragiona ancora"];

const COMANDI: [string, string, string?][] = [
  ["nuova", "ricomincia con il contesto vuoto"], ["chat", "riprende una chat precedente"], ["modello", "sceglie o scarica un modello"], ["cartella", "dà al modello i file di una cartella", "PERCORSO"], ["web", "ricerca sul web, accesa o spenta"],
  ["agente", "istruzioni e strumenti per un lavoro preciso"], ["connessioni", "strumenti di altri programmi (MCP)"], ["conferme", "quando chiedere prima di agire"], ["verifica", "comando da eseguire dopo ogni modifica", "COMANDO"], ["ragionamento", "quanto riflette prima di rispondere"], ["aiutanti", "può affidare lavori ad aiutanti con il contesto vuoto"],
  ["contesto", "che cosa occupa la memoria del modello"], ["modifiche", "i file cambiati in questa chat"], ["annulla", "riporta i file a prima dell'ultimo messaggio"], ["riprova", "rifà l'ultima risposta"], ["copia", "copia l'ultima risposta"], ["allega", "legge un documento o un'immagine", "FILE"],
  ["duplica", "copia la chat, per provare un'altra strada"], ["titolo", "cambia nome alla chat", "NOME"], ["esporta", "salva la chat in un file Markdown", "FILE"], ["browser", "apre la stessa chat nel browser"], ["libera", "toglie il modello dalla memoria: torna da solo al prossimo messaggio"], ["tema", "colori per sfondo scuro o chiaro"], ["aiuto", "tasti e comandi"], ["esci", "chiude e libera la memoria"],
];
const ALTRI: Record<string, string> = { modelli: "modello", autonomia: "conferme", mcp: "connessioni", resume: "chat", riprendi: "chat", agenti: "agente", quit: "esci", exit: "esci", help: "aiuto", clear: "nuova", diff: "modifiche", model: "modello", ui: "browser", rinomina: "titolo" };

export async function avvia(o: { cartella?: string; continua?: boolean; modello?: string; agente?: string } = {}): Promise<void> {
  const stdin = process.stdin, out = process.stdout; let s = new Schermo(); const ed = new Editor(leggiJson(STORICO, []));
  // ---- sfondo chiaro o scuro ----
  let suScuro = process.env.COLORFGBG ? !/;(7|15)$/.test(process.env.COLORFGBG) : true, colore: ((x: string) => void) | undefined;
  const tasti = new Tasti(k => { try { tasto(k); } catch (e) { errore(e); } }, x => colore?.(x)); stdin.setRawMode(true); stdin.setEncoding("utf8"); stdin.on("data", (d: any) => tasti.dati(String(d))); stdin.resume();
  const prof = profondita(); const scelto = loadSettings().terminale; if (prof) await new Promise<void>(ok => { const fine = setTimeout(ok, 180); colore = x => { const m = /^11;rgb:([0-9a-f]+)\/([0-9a-f]+)\/([0-9a-f]+)/i.exec(x); if (!m) return; const v = m.slice(1).map(h => parseInt(h, 16) / (16 ** h.length - 1)); suScuro = v[0] * .299 + v[1] * .587 + v[2] * .114 < .5; clearTimeout(fine); ok(); }; out.write("\x1b]11;?\x1b\\"); });
  const sfondoScuro = suScuro; if (scelto !== "auto") suScuro = scelto === "scuro"; imposta(prof, suScuro); out.write("\x1b[?2004h");

  // ---- stato ----
  let st: any = {}, chat: any = null, conf: Conf = { model: "", effort: "minimo", workspace: "", web: false, auto: 0, verify: "", agent: "", mcp: [], team: false }, uso: D.Uso | null = null, allegati: Allegato[] = [], coda: string[] = [], comandi: any[] = [], agenti: any[] = [];
  let occupato = false, fermo = false, da = 0, attivita = "", letti: { d: number; n: number } | undefined, scrive: Testo | undefined, pensiero = "", pensaDa = 0, conferma: any, confermaDa = 0, ultimoTasto = 0, menu: Menu | undefined, inline: { tipo: "/" | "@"; voci: D.Voce[]; i: number; da: number } | undefined, nascosto = "", avviso = "", tAvviso: any, dettagli = false, ultima = "", ultimoRagionamento = "", ultimiEsiti: { nome: string; args: any; x: string }[] = [], esceDa = 0, fase = 0, orologio: any, disegno: any, storia: string[] = [], righeStoria: string[] = [], lavori: any[] = [], uscita = false, caldo: any, spazioSotto = false, dopoStrumenti = false;
  const vive = new Map<string, { nome: string; args: any; passi: { nome: string; args: any }[]; da: number }>(), W = () => Math.min(s.larga - 1, 112);
  const metti = (...r: string[]) => { if (!r.length) return; while (r.length && !r[0].trim() && spazioSotto) r.shift(); if (!r.length) return; spazioSotto = !r.at(-1)!.trim(); const max = s.larga - 1; righeStoria.push(...r.filter((x, i) => x || r[i - 1] !== "").map(x => largh(x) > max ? taglia(x, max) : x)); disegna(); }, nota = (x: string, c: any = "tenue") => metti(...avvolgi(t(c, x), W() - 2).map(r => D.RIENTRO + r));
  const errore = (e: any) => nota((e as Error)?.message || String(e), "rosso"), dimmi = (x: string, ms = 4000) => { avviso = x; clearTimeout(tAvviso); tAvviso = setTimeout(() => { avviso = ""; disegna(); }, ms); disegna(); };
  const modello = () => { const m = st.models?.find((m: any) => m.id === conf.model) || (conf.model ? undefined : st.models?.[0]); return pulisci(m?.name || conf.model || "nessun modello"); };
  const titolo = (x: string) => out.write(`\x1b]2;${pulisci(x).replace(/\n/g, " ").slice(0, 80)}\x07`), barraTask = (n: number) => { if (process.env.WT_SESSION) out.write(`\x1b]9;4;${n};0\x07`); };

  // ---- disegno ----
  function disegna(subito = false) { if (uscita) return; if (subito) { clearTimeout(disegno); disegno = undefined; return ora(); } disegno ??= setTimeout(() => { disegno = undefined; ora(); }, 16); }
  function ora() {
    if (uscita) return; const w = W(), alt = s.alta, righe: string[] = []; let cur: { r: number; c: number } | undefined;
    if (occupato) {
      const v = scrive?.vivo() || []; if (v.length) righe.push(...v.slice(-(alt - 9)).map(r => D.RIENTRO + r));
      for (const x of vive.values()) { righe.push(D.strumento(x.nome, x.args, w, durata(Date.now() - x.da), "attesa")); for (const p of x.passi.slice(-4)) righe.push(t("linea", "  │ ") + t("tenue", taglia(`${nomeStrumento(p.nome)} ${String(Object.values(p.args || {})[0] ?? "").replace(/\s+/g, " ")}`, w - 6))); }
      if (!conferma) {
        if (righe.length) righe.push(""); const testo = attivita || (pensiero ? PENSA[0] : scrive ? "Scrive" : "Legge il contesto"), sec = Date.now() - da, legge = letti && letti.n > 600; let r = `${t("celeste", D.FILI[fase % D.FILI.length])} ${riflesso(testo, fase)}`; if (legge) r += t("tenue", `  ${num(letti!.d)} di ${num(letti!.n)} token  `) + D.avanzamento(letti!.d, letti!.n, Math.max(8, Math.min(24, w - 70)));
        righe.push(aiLati(r, t("tenue", `${durata(sec)} · Esc ferma`), w)); if (pensiero && !dettagli) { const p = pensiero.trimEnd().split("\n").at(-1)!.trim(); if (p) righe.push(...avvolgi(p, w - 4).slice(-2).map(x => t("linea", "  │ ") + corsivo(t("tenue", x)))); }
      }
      for (const q of coda) righe.push(t("tenue", taglia(`  In coda: ${q.replace(/\s+/g, " ")}`, w))); righe.push("");
    }
    for (const j of lavori) { righe.push(aiLati(`${t("celeste", D.FILI[fase % D.FILI.length])} ${j.state === "verifico" ? "Controllo" : "Scarico"} ${pulisci(j.name)}  ${D.avanzamento(j.done, j.total, Math.max(8, Math.min(28, w - 60)))}`, t("tenue", `${(j.done / 1e9).toFixed(1).replace(".", ",")} di ${(j.total / 1e9).toFixed(1).replace(".", ",")} GB`), w)); }
    if (conferma) righe.push(...riquadroConferma(w));
    if (menu) {
      const m = menu, v = filtrate(m), alto = Math.max(4, Math.min(12, alt - righe.length - 7)); righe.push(forte(t("celeste", m.titolo)) + (m.filtro ? "  " + m.filtro : t("tenue", "  scrivi per cercare")), ...D.elenco(v, m.i, w, alto, m.vuoto), "", t("tenue", taglia(m.aiuto || (m.piu ? "Spazio accende e spegne · Invio conferma · Esc annulla" : "↑↓ scegli · Invio conferma · Esc annulla"), w)));
      cur = { r: righe.length - 3 - D.elenco(v, m.i, w, alto, m.vuoto).length, c: largh(m.titolo) + 2 + largh(m.filtro) }; return finito(righe, cur);
    }
    for (const a of allegati) righe.push(t("celeste", "  ◆ ") + pulisci(a.nome) + t("tenue", a.nota ? "  " + a.nota : ""));
    const e = ed.disegna(w - 6, Math.max(3, Math.min(10, Math.floor(alt / 3)))), tm = D.tintaModo(conf.workspace ? conf.auto : 0), vuota = ed.vuoto ? t("tenue", conferma ? "rispondi qui sopra con un tasto, o scrivi un messaggio" : occupato ? "scrivi: partirà alla fine di questa risposta" : chat ? "scrivi un messaggio" : "che cosa ti serve?   / comandi   @ file") : "";
    const corpo = e.righe.map((r, i) => (i ? "  " : t("celeste", "› ")) + (vuota && !i ? vuota : r)); const top = righe.length; righe.push(...D.riquadro(corpo, w, tm)); cur = { r: top + 1 + e.r, c: 4 + e.c };
    if (inline) { const voci = inline.voci; righe.push(...D.elenco(voci, inline.i, w, Math.max(3, Math.min(8, alt - righe.length - 3)), inline.tipo === "@" ? "Nessun file con questo nome" : "Nessun comando con questo nome")); return finito(righe, cur); }
    righe.push(piede(w)); finito(righe, cur);
  }
  function finito(righe: string[], cur?: { r: number; c: number }) { const n = righeStoria; righeStoria = []; storia.push(...n); if (storia.length > 4000) storia.splice(0, storia.length - 3000); s.mostra(n, { righe, cursore: cur }); }
  function piede(w: number) {
    if (avviso) return t("celeste", taglia("  " + avviso, w)); const p = [modello(), conf.workspace ? nomeCartella(conf.workspace) : "", conf.agent ? agenti.find(a => a.id === conf.agent)?.nome || conf.agent : "", conf.web ? "web" : "", ...conf.mcp, conf.team ? "aiutanti" : "", conf.effort !== "minimo" ? "ragionamento " + conf.effort : ""].filter(Boolean).map(x => t("tenue", x));
    if (conf.workspace) p.push(t(conf.auto ? D.tintaModo(conf.auto) : "tenue", D.modo(conf.auto).corto)); const q = uso ? uso.total / uso.ctx : 0, b = w < 60 ? 0 : Math.max(8, Math.min(20, Math.floor(w / 6))), destra = uso ? `${b ? D.barra(uso, b) + " " : ""}${t(q > .8 ? "ambra" : "tenue", `${num(uso.total)} di ${uso.ctx >= 1e4 ? Math.round(uso.ctx / 1024) + "k" : num(uso.ctx)}`)}` : t("tenue", "contesto vuoto"); return aiLati("  " + p.join(t("linea", " · ")), destra, w);
  }
  function riquadroConferma(w: number): string[] {
    const e = conferma, a = e.args || {}, alt = Math.max(5, s.alta - 16), regola = !!e.rule; let corpo: string[], tit: string;
    if (e.web) { tit = `Aprire una pagina di ${tagliaInizio(e.web, w - 28)}?`; const l = avvolgi(a.url, w - 6); corpo = [...l.slice(0, alt).map(x => t("ghiaccio", x)), ...(l.length > alt ? [t("ambra", `altre ${l.length - alt} righe non mostrate: Ctrl+O le stampa tutte`)] : []), ...avvolgi("Indirizzo composto dal modello, non viene da te né da una ricerca: controlla che non contenga pezzi dei tuoi file.", w - 6)]; }
    else if (e.ext) { tit = `Usare ${e.ext.tool} di ${e.ext.server}?`; corpo = avvolgi(JSON.stringify(e.ext.args, null, 1).replace(/^\{\n?|\n?\}$/g, "").replace(/^ /gm, "") || "nessun parametro", w - 6); if (corpo.length > alt) corpo = [...corpo.slice(0, alt), t("ambra", `altre ${corpo.length - alt} righe non mostrate`)]; }
    else if (e.name === "run") { tit = "Eseguire questo comando?"; const l = avvolgi(a.command, w - 6); corpo = l.slice(0, alt).map(x => t("ghiaccio", x)); if (l.length > alt) corpo.push(t("ambra", `altre ${l.length - alt} righe non mostrate: Ctrl+O le stampa tutte`)); }
    else if (e.name === "edit") { tit = `Modificare ${tagliaInizio(a.path, w - 20)}?`; corpo = D.differenze(diff(a.old, a.new), a.path, w - 2, alt, false).map(x => x.replace(/^ {2}/, "")); }
    else { tit = `Scrivere ${tagliaInizio(a.path, w - 20)}?`; const r = diff("", a.content || ""); corpo = D.differenze(r, a.path, w - 2, alt).map(x => x.replace(/^ {2}/, "")); }
    const k = (x: string, y: string) => forte(t("celeste", x)) + " " + y; return [...D.riquadro(corpo, w, "celeste", tit), "  " + (ed.vuoto ? [k("s", "sì"), ...(regola ? [k("a", e.web ? "sempre, per questo sito" : e.ext ? "sempre, per questo strumento" : "sempre, questo comando in questa chat")] : []), k("n", "no"), k("Esc", "ferma tutto")].join("    ") : t("tenue", "svuota la casella per rispondere con un tasto")), ""];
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
  /** Suggerimenti mentre si scrive: comandi con /, file con @. */
  let giro = 0; async function suggerisci() {
    const prima = ed.testo.slice(0, ed.pos), c = /^\/([\w-]*)$/.exec(ed.testo), file = staNominando(prima), n = ++giro;
    if (c && nascosto !== ed.testo) {
      const q = c[1].toLowerCase(), voci: D.Voce[] = [...COMANDI.map(([id, nota, arg]) => ({ id, nome: "/" + id + (arg ? " " + arg : ""), nota })), ...comandi.map(x => ({ id: x.id, nome: "/" + x.id, nota: pulisci(x.descrizione), destra: x.da === "progetto" ? "progetto" : x.da === "mio" ? "mio" : "", dati: x }))].filter(v => v.id.includes(q)).sort((a, b) => Number(b.id.startsWith(q)) - Number(a.id.startsWith(q)));
      inline = voci.length ? { tipo: "/", voci, i: 0, da: 0 } : undefined;
    } else if (file && conf.workspace && nascosto !== prima) { const l = await api("GET", `files?ws=${encodeURIComponent(conf.workspace)}&q=${encodeURIComponent(file.q)}`).catch(() => []); if (n !== giro) return; inline = l.length ? { tipo: "@", voci: l.map((x: string) => ({ id: x, nome: x })), i: 0, da: file.da } : undefined; }
    else inline = undefined; disegna();
  }
  function completa(invia: boolean) {
    const x = inline!, v = x.voci[x.i]; inline = undefined; if (!v) return;
    if (x.tipo === "@") { const resto = ed.testo.slice(ed.pos); const nome = conChiocciola(v.id); ed.imposta(ed.testo.slice(0, x.da) + nome + " " + resto.replace(/^"?\s/, "")); ed.pos = x.da + nome.length + 1; } else { const arg = v.dati ? /\$(ARGOMENTI|ARGUMENTS)/.test(v.dati.testo) : COMANDI.find(c => c[0] === v.id)?.[2]; if (invia && !(arg && !v.dati && v.id !== "cartella" && v.id !== "verifica" && v.id !== "esporta") && !v.dati) { ed.svuota(); return void comando("/" + v.id); } ed.imposta("/" + v.id + " "); } disegna();
  }

  // ---- tasti ----
  function tasto(k: Tasto) {
    const prima = ultimoTasto; ultimoTasto = Date.now(); if (uscita) return; if (menu) return tastoMenu(k);
    if (k.ctrl && k.nome === "c") { if (!ed.vuoto) { ed.svuota(); inline = undefined; return disegna(); } if (occupato) return ferma(); if (Date.now() - esceDa < 2500) return void esci(); esceDa = Date.now(); return dimmi("Premi ancora Ctrl+C per uscire", 2500); }
    if (k.ctrl && k.nome === "d" && ed.vuoto) return void esci(); if (k.ctrl && k.nome === "l") { s.pulisci(); return disegna(true); } if (k.ctrl && k.nome === "o") return mostraDettagli(); if (k.nome === "tab" && k.shift) return giraConferme();
    if (conferma && ed.vuoto && !k.ctrl && !k.alt && k.testo && k.testo.length === 1) {
      // Chi sta scrivendo un messaggio non deve autorizzare qualcosa per sbaglio: il tasto vale solo dopo una breve pausa.
      const x = k.testo.toLowerCase(), pausa = Date.now() - confermaDa > 700 && Date.now() - prima > 350; if (/[sy]/.test(x) && pausa) return rispondi(true); if (x === "a" && conferma.rule && pausa) return rispondi(true, true); if (x === "n" && pausa) return rispondi(false); if (/[syan]/.test(x)) return dimmi("Leggi prima che cosa chiede, poi premi il tasto", 1500);
    }
    if (inline) { if (k.nome === "su" || k.nome === "giu") { inline.i = (inline.i + (k.nome === "su" ? -1 : 1) + inline.voci.length) % inline.voci.length; return disegna(); } if ((k.nome === "tab" || k.nome === "invio") && !k.ctrl && !k.alt && !k.shift) return completa(k.nome === "invio"); if (k.nome === "esc") { nascosto = inline.tipo === "/" ? ed.testo : ed.testo.slice(0, ed.pos); inline = undefined; return disegna(); } }
    if (k.nome === "esc") { if (occupato) return ferma(); if (!ed.vuoto) { ed.svuota(); disegna(); } return; }
    if (k.nome === "invio" && !k.ctrl && !k.alt && !k.shift) { if (ed.testo.endsWith("\\") && ed.pos === ed.testo.length) { ed.testo = ed.testo.slice(0, -1); ed.pos--; ed.scrivi("\n"); return disegna(); } return void invia(); }
    if (k.nome === "?" && ed.vuoto) return aiuto(); if (k.nome === "incolla" && k.testo) { const p = percorso(k.testo); if (p) return void allega(p); }
    if (k.nome === "su" && ed.vuoto && coda.length) { ed.imposta(coda.pop()!); return disegna(); } const era = ed.testo; if (ed.tasto(k, W() - 6)) { if (ed.testo !== era || inline) void suggerisci(); if (!era && ed.testo) scalda(); disegna(); }
  }
  /** Un file trascinato nella finestra arriva come percorso incollato. */
  const percorso = (x: string) => { let p = x.trim(); if (p.includes("\n") || p.length > 500) return ""; p = p.replace(/^(["'])(.*)\1$/, "$2"); if (process.platform !== "win32") p = p.replace(/\\(.)/g, "$1"); if (/^file:\/\//.test(p)) try { p = decodeURIComponent(new URL(p).pathname); } catch {} try { return path.isAbsolute(p) && fs.statSync(p).isFile() ? p : ""; } catch { return ""; } };
  function giraConferme() { if (!conf.workspace) return dimmi("Le conferme servono quando il modello ha una cartella: /cartella"); const l = [0, 1, 3], n = l[(l.indexOf(conf.auto) + 1) % l.length]; void cambia({ auto: n }).then(() => dimmi(`${D.modo(n).nome}: ${D.modo(n).nota}`)); }
  function rispondi(ok: boolean, sempre = false) { const c = conferma; conferma = undefined; disegna(); api("POST", "approve/" + c.key, { ok, always: sempre }).catch(errore); if (!ok) nota("Hai detto no."); }
  function ferma() { if (!occupato || fermo) return; fermo = true; attivita = "Mi fermo"; coda.length && dimmi("Messaggi in coda tenuti: premi ↑ per riprenderli"); conferma = undefined; api("POST", `chats/${chat.id}/stop`).catch(() => {}); disegna(); }
  const lasciati = new Set<number>(); // turni già annullati per quanto possibile: /annulla passa a quello prima
  function mostraDettagli() {
    if (conferma) { const a = conferma.args; return metti("", ...avvolgi(conferma.ext ? JSON.stringify(conferma.ext.args, null, 2) : a.url || a.command || a.content || `${a.old}\n→\n${a.new}`, W() - 4).map(x => t("linea", "  │ ") + x), ""); }
    dettagli = !dettagli; if (dettagli) { const r: string[] = []; if (ultimoRagionamento) r.push("", t("tenue", "  Ragionamento"), ...avvolgi(ultimoRagionamento, W() - 4).map(x => t("linea", "  │ ") + t("tenue", x))); for (const x of ultimiEsiti.slice(-6)) r.push("", D.strumento(x.nome, x.args, W()), ...D.coda(x.x, W(), 60)); if (r.length) metti(...r, ""); } dimmi(dettagli ? "Dettagli accesi: ragionamento ed esiti per intero. Ctrl+O li spegne" : "Dettagli spenti");
  }

  // ---- impostazioni della chat ----
  const daChat = (c: any): Conf => ({ model: c.model, effort: c.effort, workspace: c.workspace, web: !!c.web, auto: c.auto, verify: c.verify || "", agent: c.agent || "", mcp: leggi(c.mcp), team: !!c.team }), leggi = (x: string) => { try { return JSON.parse(x || "[]"); } catch { return []; } };
  async function cambia(p: Partial<Conf>) { if (chat) { if (occupato) throw new Error("Aspetta la fine della risposta, o fermala con Esc."); chat = await api("PATCH", "chats/" + chat.id, p); conf = daChat(chat); } else Object.assign(conf, p); if ("workspace" in p) await delProgetto(); if ("workspace" in p || "web" in p || "agent" in p || "mcp" in p || "team" in p || "model" in p) { if (!chat || !uso) void stima(); scalda(500); } disegna(); }
  async function delProgetto() { const ws = encodeURIComponent(conf.workspace); [comandi, agenti] = await Promise.all([api("GET", "commands?ws=" + ws), api("GET", "agents?ws=" + ws)]); comandi = comandi.filter(c => !COMANDI.some(x => x[0] === c.id)); }
  /** Prima di scrivere si vede già quanto costano le scelte fatte. */
  async function stima() { const c = await api("POST", "cost", conf).catch(() => null); if (!c || (chat && uso?.history)) return; const ctx = st.engine?.ctx || st.models?.find((m: any) => m.id === conf.model)?.ctx || 0; if (ctx) { uso = { ctx, limit: ctx - Math.min(4096, Math.floor(ctx / 4)), system: c.system, tools: c.tools + c.mcp, summary: 0, docs: 0, history: 0, total: c.system + c.tools + c.mcp }; disegna(); } }
  function scalda(ms = 0) { clearTimeout(caldo); caldo = setTimeout(() => { if (occupato || !st.models?.length) return; const { mcp, ...d } = conf; api("POST", "warm", chat ? { chat: chat.id, docs: allegati.filter(a => a.id).map(a => a.id) } : { draft: { ...d, mcp: JSON.stringify([...mcp].sort()) } }).catch(() => {}); }, ms); caldo.unref?.(); }
  const assicura = async () => { if (!chat) { chat = await api("POST", "chats", conf); conf = daChat(chat); } return chat.id as string; };
  async function allega(p: string) { const nome = path.basename(p); dimmi("Leggo " + nome, 60000); try { const id = await assicura(), r = await api("POST", `chats/${id}/files?name=${encodeURIComponent(nome)}`, fs.readFileSync(p)); allegati.push(r.image ? { nome, immagine: r.image, nota: "immagine" } : { nome, id: r.id, nota: r.pages ? `${r.pages} pagine` : `${num(r.chars)} caratteri` }); avviso = ""; scalda(); } catch (e) { avviso = ""; errore(e); } disegna(); }

  // ---- invio e risposta ----
  async function invia() {
    const vero = ed.intero.trim(), visto = ed.visibile.trim(); if (!vero && !allegati.length) return; inline = undefined; nascosto = "";
    const nome = /^\/([\w-]+)(?:\s|$)/.exec(vero)?.[1]?.toLowerCase(); if (nome && (COMANDI.some(c => c[0] === nome) || (ALTRI[nome] && !comandi.some(c => c.id === nome)))) { ed.ricorda(visto); ed.svuota(); disegna(); return comando(vero); }
    if (nome && !comandi.some(c => c.id === nome) && !/[\\/]/.test(vero.slice(1).split(/\s/)[0])) return dimmi(`Non conosco /${nome}. Scrivi / per vedere i comandi.`); if (!st.models?.length) return errore("Serve un modello: scegline uno con /modello.");
    ed.ricorda(vero.length < 2e5 ? vero : ed.testo.replace(/[\ue100-\ue1ff]/g, "").trim()); ed.svuota(); fs.writeFile(STORICO, JSON.stringify(ed.storia.filter(x => x.length < 4000)), () => {}); // un testo lungo si richiama finché Vertex è aperto, ma non resta sul disco
    if (occupato) { coda.push(vero); return disegna(); } await manda(vero, visto);
  }
  async function manda(testo: string, visto = testo) {
    const a = allegati; allegati = []; occupato = true; fermo = false; da = Date.now(); attivita = "Preparo"; anima(); const docs = a.filter(x => x.id).map(x => x.id!), note = a.map(x => x.nome + (x.nota ? ` (${x.nota})` : ""));
    try {
      const id = await assicura(); if (conf.workspace) for (const f of nominati(testo)) try { const r = await api("POST", `chats/${id}/mention`, { path: f }); if (!docs.includes(r.id)) docs.push(r.id); } catch {}
      metti(...D.utente(pulisci(visto), W(), note)); await ascolta("POST", `chats/${id}/send`, { text: testo, docs, images: a.filter(x => x.immagine).map(x => x.immagine) });
    } catch (e) { errore(e); allegati = a; } finally { await finita(); }
  }
  async function ascolta(m: string, p: string, body?: any) { ultimiEsiti = []; ultimoRagionamento = ""; await segui(m, p, body, e => evento(pulito(e))); }
  function anima() { barraTask(3); clearInterval(orologio); orologio = setInterval(() => { fase++; disegna(true); }, 90); disegna(); }
  async function finita() {
    if (scrive) { metti(...scrive.fine().map(r => D.RIENTRO + r)); scrive = undefined; } vive.clear(); conferma = undefined; pensiero = ""; attivita = ""; letti = undefined; occupato = false; if (!lavori.length) clearInterval(orologio); barraTask(0); if (Date.now() - da > 15000) out.write("\x07"); disegna();
    if (chat) try { const c = (await api("GET", "chats")).find((x: any) => x.id === chat.id); if (c) { chat.title = c.title; titolo(`${c.title} · ${NOME}`); } } catch {}
    if (coda.length && !fermo) { const x = coda.shift()!; return void manda(x); } if (coda.length) return;
    if (conf.auto === 3 && conf.workspace && ultima && !fermo && !menu && ed.vuoto) { const v = await chiedi("Il piano va bene?", [{ id: "0", nome: "Procedi", nota: "chiede conferma a ogni modifica" }, { id: "1", nome: "Procedi, file senza chiedere", nota: "chiede solo per i comandi" }, { id: "", nome: "Continuo a parlarne" }]); if (v) { await cambia({ auto: Number(v) }); await manda("Procedi con il piano."); } }
  }
  const chiudiTesto = () => { if (scrive) { const r = scrive.fine(); if (r.length) metti(...r.map(x => D.RIENTRO + x), ""); scrive = undefined; } if (pensiero) { ultimoRagionamento += (ultimoRagionamento ? "\n\n" : "") + pensiero.trim(); if (dettagli) metti(...avvolgi(pensiero.trim(), W() - 4).map(x => t("linea", "  │ ") + t("tenue", x)), ""); else if (Date.now() - pensaDa > 3000) nota(`Ha ragionato per ${durata(Date.now() - pensaDa)}`); pensiero = ""; } };
  function evento(e: any) {
    switch (e.t) {
      case "stato": attivita = e.x; letti = undefined; break; case "avviso": chiudiTesto(); nota(e.x, "ambra"); break;
      case "utente": attivita = ""; { const n = [...(e.docs || []).map(docText), ...(e.recalled ? [e.recalled === 1 ? "1 ricordo di questa chat" : e.recalled + " ricordi di questa chat"] : [])]; if (n.length) nota("Nel contesto: " + n.join(", ")); } break;
      case "leggo": attivita = "Legge il contesto"; letti = { d: e.d, n: e.n }; break; case "contesto": { const { t: _t, ...u } = e; uso = u; st.engine = { ...st.engine, ctx: u.ctx, state: "pronto" }; break; }
      case "spazio": chiudiTesto(); nota("◇ " + spazio(e), "celeste"); break; case "pensa": attivita = ""; letti = undefined; if (!pensiero) pensaDa = Date.now(); pensiero += e.x; break;
      case "testo": attivita = ""; letti = undefined; if (!scrive) { chiudiTesto(); scrive = new Testo(() => W() - 4); ultima = ""; if (dopoStrumenti) metti(""); dopoStrumenti = false; } ultima += e.x; { const r = scrive.scrivi(e.x); if (r.length) metti(...r.map(x => D.RIENTRO + x)); } break;
      case "strumento": attivita = ""; letti = undefined; chiudiTesto(); vive.set(e.id, { nome: e.name, args: e.args || {}, passi: [], da: Date.now() }); break; case "esplora": vive.get(e.id)?.passi.push({ nome: e.name, args: e.args }); break;
      case "conferma": conferma = e; confermaDa = Date.now(); attivita = ""; if (Date.now() - ultimoTasto > 8000) out.write("\x07"); break;
      case "esito": { const v = vive.get(e.id); vive.delete(e.id); if (conferma?.id === e.id) conferma = undefined; if (!v) break; dopoStrumenti = true; ultimiEsiti.push({ nome: v.nome, args: v.args, x: e.x }); metti(...righeEsito(v.nome, v.args, e.x, e.error, v.passi.length, Date.now() - v.da)); break; }
      case "verifica": metti(aiLati(`${e.ok ? t("verde", "✓ Verifica superata") : t("rosso", "✗ Verifica fallita")} ${t("codice", e.cmd)}`, "", W()), ...(e.ok ? [] : D.coda(e.x, W(), 12)), ""); break;
      case "errore": chiudiTesto(); if (e.x !== "Interrotto") nota(e.x, "rosso"); break;
      case "fine": { chiudiTesto(); const r: string[] = []; if (e.files?.length) r.push(...piedeFile(e.files)); if (e.stopped) r.push(t("ambra", "  Fermato")); if (e.nulla) r.push(t("ambra", "  Nessun file è cambiato, anche se il modello dice altro.")); if (e.cut) r.push(t("ambra", e.loop ? "  Il modello si ripeteva: l'ho fermato." : "  Risposta troncata: scrivi “continua”.")); if (e.stats) r.push(D.pie(e.stats, W())); metti(...r, ""); break; }
    } disegna();
  }
  const piedeFile = (l: any[]) => [`  ${forte(l.length === 1 ? "1 file cambiato" : l.length + " file cambiati")}${t("tenue", "   /modifiche li mostra, /annulla li riporta a prima")}`, ...l.slice(0, 12).map(x => `  ${t("codice", tagliaInizio(x.path, W() - 24))}  ${x.grande ? t("tenue", "troppo grande per tenerne una copia: non si annulla") : D.conto(x.add, x.del)}${x.created ? t("tenue", "  nuovo") : ""}`), ...(l.length > 12 ? [t("tenue", `  e altri ${l.length - 12}`)] : [])];
  function righeEsito(nome: string, args: any, x: string, err: boolean, passi: number, ms: number): string[] {
    const w = W(), breve = esitoBreve(nome, x, err); if (err) return [D.strumento(nome, args, w, "", "errore"), ...avvolgi(breve, w - 6).slice(0, 4).map(r => t("linea", "  │ ") + t("rosso", r))];
    const tempo = ms > 3000 ? durata(ms) : "";
    if (nome === "edit") { const r = diff(args.old || "", args.new || ""), a = r.filter(z => z.t === "+").length, d = r.filter(z => z.t === "-").length; return [D.strumento(nome, args, w, `+${a} −${d}`), ...D.differenze(r, args.path || "", w, dettagli ? 200 : 14, false)]; }
    if (nome === "write") { const r = diff("", args.content || ""); return [D.strumento(nome, args, w, `${num(r.length)} righe`), ...D.differenze(r, args.path || "", w, dettagli ? 200 : 8)]; }
    if (nome === "run") return [D.strumento(nome, args, w, tempo), ...D.coda(x, w, dettagli ? 60 : 6)]; if (nome === "explore" || nome === "delegate") return [D.strumento(nome, args, w, [passi ? `${passi} ${passi === 1 ? "passaggio" : "passaggi"}` : "", tempo].filter(Boolean).join(", ")), ...D.coda(x.replace(/\n\n\[(Esplorazione|Lavoro) conclus[\s\S]*$/, ""), w, dettagli ? 60 : 8)];
    return [D.strumento(nome, args, w, [breve, tempo].filter(Boolean).join(", ")), ...(dettagli ? D.coda(x, w, 40) : /^(list|search|read|web_search|web_read|recall|mcp_find)$/.test(nome) ? [] : D.coda(x, w, 3))];
  }

  // ---- comandi ----
  async function comando(riga: string) { try { await esegui(riga); } catch (e) { errore(e); } disegna(); }
  async function esegui(riga: string) {
    const [, k0, arg0] = /^\/([\w-]+)\s*([\s\S]*)$/.exec(riga.trim())!, k = ALTRI[k0.toLowerCase()] || k0.toLowerCase(), v = arg0.trim().replace(/^"|"$/g, ""); if (occupato && !["contesto", "copia", "aiuto", "esci", "modifiche", "browser"].includes(k)) return dimmi("Aspetta la fine della risposta, o fermala con Esc.");
    switch (k) {
      case "nuova": { const { workspace, model, effort } = conf; chat = null; uso = null; allegati = []; ultima = ""; conf = { ...conf, workspace, model, effort, auto: conf.auto === 2 ? 0 : conf.auto }; titolo(NOME); metti("", t("linea", "─".repeat(W())), t("tenue", "  Nuova chat, contesto vuoto" + (workspace ? `. Cartella: ${nomeCartella(workspace)}` : "")), ""); void stima(); scalda(); return; }
      case "chat": { const l = await api("GET", "chats"); if (!l.length) return nota("Non ci sono ancora chat."); return apri({ titolo: "Riprendi una chat", aiuto: "↑↓ scegli · Invio apre · Canc elimina · Esc annulla", voci: l.map((c: any) => ({ id: c.id, nome: pulisci(c.title), nota: nomeCartella(c.workspace), destra: quando(c.updated), gruppo: gruppo(c.updated) })), scegli: x => riprendi(x.id), canc: async (x, m) => { if (!x.dati) { x.dati = 1; x.nota = "premi ancora Canc per eliminarla"; return; } await api("DELETE", "chats/" + x.id); m.voci = m.voci.filter(y => y !== x); m.i = Math.min(m.i, m.voci.length - 1); if (chat?.id === x.id) { chat = null; uso = null; } } }); }
      case "modello": return v ? cambiaModello(v) : scegliModello(); case "cartella": return v ? mettiCartella(v) : scegliCartella();
      case "web": await cambia({ web: !conf.web }); return dimmi(conf.web ? "Web acceso: può cercare e leggere pagine" : "Web spento");
      case "agente": { await delProgetto(); if (v) { const a = agenti.find(a => a.id === v.toLowerCase() || a.nome.toLowerCase() === v.toLowerCase()); if (!a) throw new Error(`Nessun agente si chiama ${v}.`); await cambia({ agent: a.id }); return dimmi("Agente: " + a.nome); } return apri({ titolo: "Agente", i: agenti.findIndex(a => a.id === conf.agent) + 1, voci: [{ id: "", nome: "Nessuno", nota: "istruzioni di base, tutti gli strumenti della chat" }, ...agenti.map(a => ({ id: a.id, nome: pulisci(a.nome), nota: pulisci(a.descrizione), destra: a.da === "base" ? "" : a.da }))], aiuto: `I tuoi agenti sono file di testo in ${path.join(DIRS.data, "agenti")}`, scegli: async x => { await cambia({ agent: x.id }); dimmi(x.id ? `Agente: ${x.nome}` : "Nessun agente"); } }); }
      case "connessioni": { const l = await api("GET", "mcp"); if (!l.length) return nota("Nessun server MCP configurato. Aggiungilo dal browser (/browser, pagina Connessioni) incollando il blocco mcpServers che trovi nella sua documentazione."); return apri({ titolo: "Strumenti di altri programmi, per questa chat", piu: true, voci: l.map((m: any) => ({ id: m.name, nome: m.name, nota: m.error ? pulisci(m.error) : m.tools.length ? `${m.tools.length} strumenti` : "mai collegato: lo collego ora", destra: m.tokens ? `+${num(m.tokens)} token a richiesta` : "", acceso: conf.mcp.includes(m.name) })), scegli: async (_x, m) => { const on = m.voci.filter(v => v.acceso).map(v => v.id); for (const n of on) if (!l.find((x: any) => x.name === n).tools.length) { dimmi(`Collego ${n}`, 90000); await api("POST", `mcp/${n}/test`); } await cambia({ mcp: on }); dimmi(on.length ? "Attivi: " + on.join(", ") : "Nessuno strumento esterno"); } }); }
      case "conferme": { const i = ["chiedi", "file", "piano", "mai"].indexOf(v === "tutto" ? "mai" : v); if (v && i < 0) throw new Error("Scegli: chiedi, file, piano o mai."); if (i >= 0) { await cambia({ auto: CONFERME[i].v }); return dimmi(`${CONFERME[i].nome}: ${CONFERME[i].nota}`); } return apri({ titolo: "Quando chiedere conferma", i: CONFERME.findIndex((x: any) => x.v === conf.auto), voci: CONFERME.map((x: any) => ({ id: String(x.v), nome: x.nome, nota: x.nota })), scegli: x => cambia({ auto: Number(x.id) }), aiuto: "Shift+Tab passa dall'uno all'altro, tranne l'ultimo" }); }
      case "verifica": if (!conf.workspace && v) throw new Error("La verifica serve quando il modello lavora in una cartella: /cartella."); await cambia({ verify: v }); return nota(v ? `Dopo ogni modifica eseguo: ${v}. Se fallisce, l'errore torna al modello.` : "Nessuna verifica. Per esempio: /verifica npm test");
      case "ragionamento": if (v && !RAGIONAMENTO.some((x: any) => x[0] === v)) throw new Error("Scegli: minimo, normale o alto."); if (v) { await cambia({ effort: v }); return dimmi("Ragionamento " + v); } return apri({ titolo: "Ragionamento", i: RAGIONAMENTO.findIndex((x: any) => x[0] === conf.effort), voci: RAGIONAMENTO.map((x: any) => ({ id: x[0], nome: x[1], nota: x[2] })), scegli: x => cambia({ effort: x.id }) });
      case "aiutanti": if (!conf.workspace) throw new Error("Gli aiutanti lavorano sui file: scegli prima una cartella con /cartella."); await cambia({ team: !conf.team }); return nota(conf.team ? "Aiutanti accesi: per lavori grandi il modello può affidarne una parte a un aiutante che parte con il contesto vuoto, e riceve solo il resoconto." : "Aiutanti spenti.");
      case "contesto": if (chat && !occupato) { const g = await api("GET", "chats/" + chat.id); if (g.usage) uso = g.usage; } return metti(...D.contesto(uso, W())); case "modifiche": return modifiche(v);
      case "annulla": { const u = chat && (await api("GET", "chats/" + chat.id)).rows.filter((r: any) => r.undo && !lasciati.has(r.id)).at(-1); if (!u) return nota(lasciati.size ? "Restano solo modifiche a file che hai cambiato anche tu: non le tocco." : "Non ci sono modifiche da annullare."); const d = await api("GET", `chats/${chat.id}/diff?turn=${u.id}`); if (d.length && !await chiedi(`Riportare ${d.length === 1 ? d[0].path : d.length + " file"} a prima di “${pulisci(u.content).replace(/\s+/g, " ").slice(0, 40)}”?`, [{ id: "si", nome: "Sì, annulla le modifiche" }, { id: "", nome: "No" }])) return; const r = await api("POST", `chats/${chat.id}/undo`, { turn: u.id }); if (r.skipped.length) lasciati.add(u.id); return nota(`Ripristinati: ${r.done.join(", ") || "nessuno"}.${r.skipped.length ? ` Lasciati com'erano, perché cambiati da te nel frattempo, troppo grandi o aperti in un altro programma: ${r.skipped.join(", ")}.` : ""}`); }
      case "riprova": { const g = chat && await api("GET", "chats/" + chat.id), u = g?.rows.filter((r: any) => r.role === "user" && !r.meta.auto).at(-1); if (!u) return nota("Non c'è ancora una risposta da rifare."); if (u.id < g.chat.keepFrom) return nota("Quel messaggio è già stato riassunto: non si può rifare."); occupato = true; fermo = false; da = Date.now(); attivita = "Riprovo"; anima(); metti(...D.utente(pulisci(u.content), W(), ["di nuovo"])); try { await ascolta("POST", `chats/${chat.id}/send`, { text: u.content, docs: (u.meta.docs || []).map((d: any) => d.id), images: u.meta.images || [], from: u.id }); } finally { await finita(); } return; }
      case "copia": if (!ultima.trim()) return nota("Non c'è ancora una risposta da copiare."); await sistema.appunti(ultima.trim()); return dimmi("Risposta copiata"); case "allega": { const p = path.resolve(v.replace(/^~(?=$|[\\/])/, os.homedir())); if (!v) throw new Error("Scrivi il percorso: /allega FILE. Oppure trascina il file in questa finestra."); if (!fs.existsSync(p)) throw new Error("Non trovo " + p); return allega(p); }
      case "duplica": if (!chat) return nota("Non c'è ancora nulla da duplicare."); chat = await api("POST", `chats/${chat.id}/fork`, {}); conf = daChat(chat); titolo(`${chat.title} · ${NOME}`); return nota("Da qui in poi scrivi in una copia. L'originale è rimasta com'era: /chat per tornarci.");
      case "titolo": if (!chat || !v) return nota(chat ? "Scrivi il nome: /titolo NOME" : "La chat prende un nome dal primo messaggio."); chat = await api("PATCH", "chats/" + chat.id, { title: v }); titolo(`${chat.title} · ${NOME}`); return dimmi("Titolo cambiato");
      case "esporta": { if (!chat) return nota("Non c'è ancora nulla da esportare."); const e = await api("GET", `chats/${chat.id}/export`); let p = path.resolve(v || e.name); if (v && fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, e.name); if (fs.existsSync(p) && !await chiedi(`${path.basename(p)} esiste già. Sostituirlo?`, [{ id: "si", nome: "Sì" }, { id: "", nome: "No" }])) return; fs.writeFileSync(p, e.text); return nota("Salvata in " + p); }
      case "libera": if (occupato) return nota("Aspetta la fine della risposta, o fermala con Esc."); clearTimeout(caldo); await api("POST", "unload"); return nota("Memoria liberata. Il modello torna da solo al prossimo messaggio.");
      case "browser": { const { url } = await api("POST", "ui"); sistema.apri(url + (chat ? "/#" + chat.id : "")); return nota(`Aperta nel browser: ${url}. Resta aperta finché non chiudi ${mio ? "questa finestra" : "la finestra che tiene il modello"}.`); }
      case "tema": { const i = ["auto", "scuro", "chiaro"].indexOf(v); if (v && i < 0) throw new Error("Scegli: auto, scuro o chiaro."); const metti2 = async (x: string) => { await api("POST", "settings", { terminale: x }); imposta(prof, x === "auto" ? sfondoScuro : x === "scuro"); disegna(true); }; if (v) return metti2(v); return apri({ titolo: "Colori del terminale", i: ["auto", "scuro", "chiaro"].indexOf(st.settings.terminale), voci: [{ id: "auto", nome: "Automatico", nota: "segue lo sfondo di questa finestra" }, { id: "scuro", nome: "Per sfondo scuro" }, { id: "chiaro", nome: "Per sfondo chiaro" }], scegli: x => metti2(x.id) }); }
      case "aiuto": return aiuto(); case "esci": return esci();
    }
  }
  async function modifiche(quale: string) { const l = chat ? await api("GET", `chats/${chat.id}/diff`) : []; if (!l.length) return nota("In questa chat nessun file è cambiato."); const r: string[] = [""]; for (const d of pulito(l)) { if (quale && !d.path.includes(quale)) continue; r.push(aiLati(`  ${forte(t("codice", d.path))}  ${D.conto(d.add, d.del)}`, d.state === "modificato" ? "" : t("tenue", d.state), W()), ...D.differenze(d.rows, d.path, W(), 80), ""); } metti(...r); }
  async function mettiCartella(v: string) { const p = path.resolve(v.replace(/^~(?=$|[\\/])/, os.homedir())); if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) throw new Error("Non è una cartella: " + p); await cambia({ workspace: p }); nota(`Può leggere e modificare i file in ${p}. ${D.modo(conf.auto).nome}: ${D.modo(conf.auto).nota}.`); }
  async function scegliCartella() {
    const usate = [...new Set((await api("GET", "chats")).map((c: any) => c.workspace).filter(Boolean))].filter((x: any) => x !== process.cwd() && fs.existsSync(x)).slice(0, 8) as string[]; const v = await chiedi("Cartella di lavoro", [{ id: process.cwd(), nome: "Questa cartella", nota: process.cwd() }, ...usate.map(p => ({ id: p, nome: nomeCartella(p), nota: p })), { id: "?", nome: "Scegli un'altra…", nota: "apre la finestra di scelta" }, ...(conf.workspace ? [{ id: "-", nome: "Nessuna", nota: "toglie gli strumenti sui file: contesto più leggero" }] : [])]);
    if (!v) return; if (v === "-") { await cambia({ workspace: "" }); return nota("Nessuna cartella: gli strumenti sui file sono usciti dal contesto."); } if (v === "?") { const p = (await api("POST", "folder")).path; return p ? mettiCartella(p) : undefined; } return mettiCartella(v);
  }
  async function cambiaModello(id: string) { st = await api("GET", "state?fresh"); const m = trovaModello(st.models, id); if (!m) throw new Error("Modello non trovato: /modello mostra quelli disponibili."); await cambia({ model: m.id }); await api("POST", "settings", { model: m.id }); dimmi("Modello: " + pulisci(m.name)); }
  async function scegliModello() {
    st = await api("GET", "state?fresh"); const manca = (st.catalog || []).filter((c: any) => c.state !== "pronto" && c.qui?.esito !== "no").sort((a: any, b: any) => (b.qui?.consigliato ? 1 : 0) - (a.qui?.consigliato ? 1 : 0)), dove: Record<string, string> = { llama: "sul computer", lmstudio: "LM Studio" };
    apri({ titolo: "Modello", i: Math.max(0, st.models.findIndex((m: any) => m.id === (conf.model || st.models[0]?.id))), vuoto: "Nessun modello", voci: [...st.models.map((m: any) => ({ id: m.id, nome: pulisci(m.name), nota: [m.sizeGB ? String(m.sizeGB).replace(".", ",") + " GB" : "", m.vision ? "vede le immagini" : ""].filter(Boolean).join(", "), destra: dove[m.engine] || "server" })), ...manca.map((c: any) => ({ id: "+" + c.id, nome: "Scarica " + c.name, nota: `${String(c.gb).replace(".", ",")} GB${c.qui?.misura ? `, ${c.qui.misura} token/s nelle nostre prove` : ""}. ${c.note}`, destra: c.qui?.consigliato ? "consigliato qui" : c.qui?.esito === "lento" ? "lento qui" : "da scaricare" }))], scegli: x => x.id[0] === "+" ? scarica(x.id.slice(1)) : cambiaModello(x.id) });
  }
  async function scarica(id: string) { if (!st.engineReady) await api("POST", "install"); await api("POST", "download", { id }); nota("Scarico in sottofondo: se chiudi, la prossima volta riparte da dove era."); segueLavori(); }
  function segueLavori() { anima(); barraTask(0); const giro = async () => { if (uscita) return; const x = await api("GET", "state").catch(() => null); if (!x) return; st = x; const prima = lavori; lavori = x.jobs.filter((j: any) => j.state === "scarico" || j.state === "verifico"); for (const p of prima) { const j = x.jobs.find((y: any) => y.id === p.id); if (j && j.state === "fatto") nota(`${pulisci(j.name)}: pronto.`, "verde"); else if (j?.state === "errore") errore(new Error(`${j.name}: ${j.error}`)); } if (!lavori.length) { if (!occupato) clearInterval(orologio); if (!conf.model && x.models[0]) conf.model = x.models[0].id; return disegna(); } setTimeout(giro, 700); }; void giro(); }
  function aiuto() {
    const w = W(), due = (l: [string, string][]) => { const n = Math.max(...l.map(x => largh(x[0]))); return l.map(([a, b]) => `  ${t("celeste", a.padEnd(n))}  ${t("tenue", b)}`); };
    metti("", "  " + forte("Tasti"), ...due([["Invio", "invia. Mentre risponde, mette in coda"], ["Ctrl+J, Alt+Invio, \\ e Invio", "va a capo"], ["Esc", "ferma la risposta"], ["Shift+Tab", "cambia quando chiede conferma, e la modalità piano"], ["@", "nomina un file della cartella: entra nel contesto"], ["↑ ↓", "messaggi già scritti"], ["Ctrl+O", "mostra ragionamento ed esiti per intero"], ["Ctrl+L", "pulisce lo schermo"], ["Ctrl+C due volte", "esce"]]), "", "  " + forte("Comandi"), ...due(COMANDI.map(([a, b, c]) => ["/" + a + (c ? " " + c : ""), b])), ...(comandi.length ? ["", "  " + forte("Messaggi pronti"), ...due(comandi.map(c => ["/" + c.id, taglia(pulisci(c.descrizione), w - 24)]))] : []), "", t("tenue", "  Per allegare un file, trascinalo in questa finestra."), "");
  }

  // ---- riprendere una chat ----
  async function riprendi(id: string) {
    const g = pulito(await api("GET", "chats/" + id)); chat = g.chat; conf = daChat(chat); uso = g.usage; allegati = []; await delProgetto(); titolo(`${chat.title} · ${NOME}`); const w = W(), r: string[] = ["", aiLati(t("linea", "── ") + forte(t("celeste", chat.title)) + " ", t("tenue", quando(chat.updated)), w)], tutte = g.rows, primi = tutte.filter((x: any) => x.role === "user" && !x.meta.auto), daQui = primi.length > 4 ? primi.at(-4).id : 0; if (daQui) r.push(t("tenue", `  ${primi.length - 4} messaggi più vecchi non mostrati: sono tutti nel browser (/browser) e in memoria.`));
    const nomi = new Map<string, { nome: string; args: any }>(), ultimoU = primi.at(-1);
    for (const x of tutte) { if (x.id < daQui || (g.running && ultimoU && x.id >= ultimoU.id)) continue; if (x.role === "user") { if (!x.meta.auto) r.push(...D.utente(x.content, w, (x.meta.docs || []).map(docText))); for (const a of x.meta.avvisi || []) r.push(...avvolgi(t("ambra", a), w - 2).map(y => D.RIENTRO + y)); } else if (x.role === "assistant") { for (const c of leggi(x.calls)) nomi.set(c.id, { nome: c.function.name, args: leggi(c.function.arguments) }); if (x.content.trim()) { const z = new Testo(() => W() - 4); if (r.at(-1)) r.push(""); r.push(...[...z.scrivi(x.content), ...z.fine()].map(y => D.RIENTRO + y), ""); ultima = x.content; } if (x.meta.files?.length) r.push(...piedeFile(x.meta.files), ""); if (x.meta.nulla) r.push(t("ambra", "  Nessun file è cambiato, anche se il modello dice altro."), ""); } else { const n = nomi.get(x.callId); if (n) r.push(...righeEsito(n.nome, n.args, x.content, x.meta.error, x.kids?.length || 0, 0)); } }
    metti(...r); if (g.running) { occupato = true; fermo = false; da = Date.now(); attivita = "Riprendo la risposta in corso"; anima(); if (ultimoU) metti(...D.utente(ultimoU.content, w)); try { await ascolta("GET", `chats/${id}/live`); } catch (e) { errore(e); } finally { await finita(); } } else if (st.engine?.state === "pronto") scalda(); else void stima();
  }
  async function esci() { if (uscita) return; clearInterval(orologio); clearTimeout(disegno); ora(); uscita = true; const x = chat && ultima ? [t("tenue", `  Per riprendere questa chat: ${path.basename(process.argv[1] || "vertex").replace(/\.js$/, "")} chat --continua`)] : []; s.chiudi(x); ripristina(); barraTask(0); if (mio) { const { close } = await import("../server.ts"); await close(); } process.exit(0); }
  const ripristina = () => { out.write("\x1b[?2004l\x1b[?25h\x1b]2;\x07"); try { stdin.setRawMode(false); } catch {} stdin.pause(); };
  process.removeAllListeners("warning"); process.on("warning", w => fs.appendFile(path.join(DIRS.logs, "vertex.log"), new Date().toISOString() + " " + w.message + "\n", () => {})); process.on("exit", () => { if (!uscita) ripristina(); }); process.on("uncaughtException", e => { uscita = true; s.chiudi(); ripristina(); console.error(e); process.exit(1); }); process.on("unhandledRejection", e => errore(e));
  let tR: any; out.on("resize", () => { clearTimeout(tR); tR = setTimeout(() => disegna(true), 60); });

  // ---- avvio ----
  attivita = ""; titolo(NOME); st = await collega(); conf.model = st.settings.model || st.models[0]?.id || ""; conf.effort = st.settings.effort; if (o.cartella) conf.workspace = path.resolve(o.cartella); if (o.agente) conf.agent = o.agente; await delProgetto();
  if (o.modello) { const m = trovaModello(st.models, o.modello); if (!m) throw new Error("Modello non trovato: " + o.modello); conf.model = m.id; }
  if (o.agente && !agenti.some(a => a.id === o.agente)) throw new Error("Agente non trovato: " + o.agente);
  const qui = process.cwd(), casa = path.resolve(qui) === path.resolve(os.homedir()) || path.resolve(qui) === path.resolve(import.meta.dirname, "../..");
  metti(...D.benvenuto(W(), { nome: st.name || NOME, versione: st.version, modello: modello(), righe: [conf.workspace ? tagliaInizio(conf.workspace, 60) : casa ? "Nessuna cartella: /cartella per lavorare sui file" : `/cartella per lavorare sui file di ${nomeCartella(qui)}`, "/ comandi   @ file   ? aiuto"] }));
  if (st.jobs?.some((j: any) => j.state === "scarico" || j.state === "verifico")) segueLavori();
  if (o.continua) { const l = await api("GET", "chats"), c = o.cartella ? l.find((x: any) => x.workspace === conf.workspace) : l[0]; if (c) return riprendi(c.id); nota("Non ci sono chat da continuare."); }
  const serve = !st.engineReady && (st.models.find((m: any) => m.id === conf.model) || st.models[0])?.engine === "llama"; // con un server collegato il motore locale non serve
  for (const x of [...(st.avvisi || []), ...(st.pc?.ostacoli || []), ...(!st.models.length ? st.pc?.avvisi || [] : [])]) nota(x, "ambra");
  if (serve || !st.models.length) { nota(!st.models.length ? "Per cominciare serve un modello. Se usi già LM Studio, i suoi modelli compaiono da soli. Se hai già un file GGUF: vertex modelli aggiungi FILE." : st.guasto ? st.guasto + " Lo riscarico ora." : "Manca il motore: lo scarico ora."); if (st.models.length) { await api("POST", "install"); segueLavori(); } else await scegliModello(); return; }
  void stima(); scalda(); disegna(true);
}
