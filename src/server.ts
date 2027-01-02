// L'API di Vertex, usata dall'interfaccia nel browser e da quella nel terminale.
//  - Terminale: passa da un canale interno del sistema (named pipe su Windows, socket su Mac). Nessuna porta di rete aperta.
//  - Browser: la stessa API su 127.0.0.1, aperta solo quando serve.
// Il canale interno serve anche a non avere due copie: chi arriva dopo si collega alla prima, che ha già il modello in memoria.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { sistema } from "./sistema/index.ts";
import { dopo, lingua, locale, tr } from "./lingua.ts";
import { DATA, DIRS, impostazioniRotte, linguaDi, loadSettings, registra, saveSettings } from "./config.ts";
import { findLlama, speeds } from "./engine.ts";
import { conRitmo } from "./backends/llama.ts";
import { aggiungiTutti, DaRinominare, togli } from "./aggiunti.ts";
import { catalogoQui, giudizioPc, interaRiposo, resoconto } from "./computer.ts";
import { cadute, dimenticaCadute, fermato } from "./backends/cadute.ts";
import { reapOrphan } from "./backends/process.ts";
import { lmsInstalled, startLms } from "./backends/remote.ts";
import { memoriaFinita, nomeMotore } from "./backends/types.ts";
import { controlla, esporta, salva } from "./elenco.ts";
import { completaMotore, downloadModel, GUASTO, installEngine, jobList, jobs, mancanti, ORIGINE, repoFiles } from "./downloads.ts";
import { listModels, nomeFile } from "./models.ts";
import { catalogo, giudizioDi } from "./consigli.ts";
import { archivioRotto, store, type Doc } from "./store.ts";
import { allModels, allowed, engine, modelFor, prepare, settle, turn, undo, type Call } from "./agent.ts";
import * as squadra from "./squadra.ts";
import { measure, metaOf, systemPrompt } from "./context.ts";
import { avvisoVuote, disegnaPagine, extract, IMAGE, SCANSIONE, SoloImmagini } from "./docs.ts";
import { letti, riapri, ricorda } from "./biblioteca.ts";
import { agenti, comandi, eliminaAgente, eliminaComando, salvaAgente, salvaComando } from "./agenti.ts";
import { attivi, chiudiMcp, collegaMcp, mcpTools, pesoMcp, provaMcp, statoMcp } from "./mcp.ts";
import { diff } from "./edit.ts";
import { leggi, motivo, pieno } from "./testo.ts";
// @ts-ignore: file condiviso con il browser
import { lanci } from "../ui/parole.js";
import { projectFiles } from "./search.ts";
import { existing, toolsOf, type Kit } from "./tools.ts";
import { NOME } from "./nome.ts";
import { PIPE } from "./canale.ts";
import { misura, prova } from "./diagnosi.ts";

const ROOT = path.join(import.meta.dirname, ".."), NM = path.join(ROOT, "node_modules");
export const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version as string;
const STATIC: Record<string, string> = {
  ...Object.fromEntries(fs.readdirSync(path.join(ROOT, "ui")).map(f => ["/" + (f === "index.html" ? "" : f), path.join(ROOT, "ui", f)])),
  ...Object.fromEntries(fs.readdirSync(path.join(ROOT, "ui", "inglese")).map(f => ["/inglese/" + f, path.join(ROOT, "ui", "inglese", f)])),
  ...Object.fromEntries([["testo", "hanken-grotesk"], ["codice", "jetbrains-mono"]].flatMap(([n, p]) => ["", "-ext"].map(x => [`/caratteri/${n}${x}.woff2`, path.join(NM, "@fontsource-variable", p, "files", `${p}-latin${x}-wght-normal.woff2`)]))),
  "/lib/marked.js": path.join(NM, "marked/lib/marked.esm.js"), "/lib/purify.js": path.join(NM, "dompurify/dist/purify.es.mjs"), "/lib/highlight.js": path.join(NM, "@highlightjs/cdn-assets/es/highlight.min.js"),
};
/** Conta il contenuto, non il nome: un file sbagliato si scoprirebbe solo quando il motore prova a leggerlo. */
export const immagineVera = (b: Buffer): boolean => /^(\x89PNG\r\n\x1a\n|\xff\xd8\xff|GIF8[79]a|BM|RIFF[\s\S]{4}WEBP)/.test(b.toString("latin1", 0, 12));
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp", ".woff2": "font/woff2" };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

class Http extends Error { code: number; constructor(code: number, m: string) { super(m); this.code = code; } }
const read = async (q: http.IncomingMessage, max: number) => { const p: Buffer[] = []; let n = 0; for await (const c of q) { if ((n += c.length) > max) throw new Http(413, tr("file troppo grande (massimo 100 MB)")); p.push(c as Buffer); } return Buffer.concat(p); };
const waiting = new Map<string, (ok: boolean) => void>();
/** Chiede il permesso all'utente. mostra: come fargli arrivare la domanda; via: quando ha risposto, o chi la faceva è stato fermato. */
const chiedi = (chat: string, c: Call, signal: AbortSignal, mostra: (e: any) => void, via: (key: string) => void = () => {}) => new Promise<boolean>(ok => {
  if (signal.aborted) return ok(false); const key = crypto.randomBytes(8).toString("hex"), done = (v: boolean) => { waiting.delete(key); signal.removeEventListener("abort", no); via(key); ok(v); }, no = () => done(false);
  waiting.set(key, (v: any) => { const c2 = store.chat(chat); if (v === "sempre" && c2) store.updateChat(chat, { allow: JSON.stringify([...new Set([...allowed(c2), c.rule || String(c.args.command)])].slice(-50)) }); done(!!v); }); signal.addEventListener("abort", no);
  mostra({ key, id: c.id, name: c.name, args: c.args, ext: c.ext, rule: c.rule, web: c.web, agente: c.agente, chi: c.chi, compito: c.compito });
});
/** Una risposta in corso. Continua anche se si chiude la pagina: riaprendola si riprende a seguirla. */
interface Live { ac: AbortController; events: any[]; subs: Set<http.ServerResponse> }
const running = new Map<string, Live>();
const line = (e: any) => JSON.stringify(e) + "\n";
function push(l: Live, e: any) {
  const last = l.events.at(-1); if (last && last.t === e.t && (e.t === "testo" || e.t === "pensa")) last.x += e.x; else if (last && last.t === e.t && (e.t === "leggo" || e.t === "stato")) l.events[l.events.length - 1] = { ...e }; else l.events.push({ ...e });
  for (const s of l.subs) if (!s.destroyed && !s.writableEnded) s.write(line(e));
}
function follow(l: Live, s: http.ServerResponse) {
  s.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" }); for (const e of l.events) if (e.t !== "conferma" || waiting.has(e.key)) s.write(line(e)); l.subs.add(s); s.on("close", () => l.subs.delete(s));
}
/** Lavoro nei tempi morti: si ferma appena l'utente chiede qualcosa, e non parte se il computer è caldo. */
let quiet: AbortController | undefined;
const hush = () => { quiet?.abort(); quiet = undefined; };
function later(fn: (s: AbortSignal) => Promise<void>) {
  if (running.size || engine.posti < 2 && squadra.alLavoro().length) return; hush(); const ac = quiet = new AbortController();
  engine.exclusive(async () => { if (!ac.signal.aborted && await sistema.calore() < 2) await fn(ac.signal); }).catch(e => { if (!ac.signal.aborted) fs.appendFile(path.join(DIRS.logs, "vertex.log"), new Date().toISOString() + " tempi morti: " + (e as Error).message + "\n", () => {}); });
}
squadra.ganci.occupata = id => running.has(id); squadra.ganci.consegnato = id => { if (store.chat(id)) later(sig => settle(id, sig)); };
const conAgenti = () => tr("Ci sono agenti al lavoro: aspetta che finiscano, oppure fermali.");
/** Le finestre di scelta del sistema, una alla volta: chiederne un'altra chiude la prima, così non se ne accumulano di nascoste. Si chiude anche se la pagina rinuncia o sparisce. */
let scelta: AbortController | undefined;
async function scegli<T>(apri: (segno: AbortSignal) => Promise<T>, s: http.ServerResponse): Promise<T | undefined> {
  scelta?.abort(); const mia = scelta = new AbortController(), via = () => mia.abort(); s.on("close", via);
  try { return await apri(mia.signal); } catch (e) { if (mia.signal.aborted) return; throw e; } finally { s.off("close", via); if (scelta === mia) scelta = undefined; }
}
/** Accetta sia un server solo sia il blocco "mcpServers" copiato dalla documentazione di un altro programma. Le chiavi nascoste restano quelle già salvate. */
function mcpDa(b: any): Record<string, any> {
  const g = b.mcpServers || b.servers || b.mcp; if (g && typeof g === "object" && !Array.isArray(g)) return g; if (b.name && (b.command || b.url)) { const { name, ...x } = b; return { [name]: x }; }
  if (b && typeof b === "object" && Object.values(b).every((x: any) => x?.command || x?.url) && Object.keys(b).length) return b; throw new Http(400, tr("Configurazione non riconosciuta: servono un nome e un comando, oppure un indirizzo."));
}
/** Le scelte di una chat che cambiano strumenti o istruzioni. */
const scelte = (b: any): any => ({ ...(typeof b.agent === "string" ? { agent: b.agent.slice(0, 80) } : {}), ...(Array.isArray(b.mcp) ? { mcp: JSON.stringify(b.mcp.filter((x: any) => typeof x === "string").sort()) } : {}), ...(b.team !== undefined ? { team: b.team ? 1 : 0 } : {}) });
const isDir = (p: string) => { try { return path.isAbsolute(p) && fs.statSync(p).isDirectory(); } catch { return false; } };

/** GB liberi sul disco dei modelli. */
/** Ciò che l'utente deve sapere sui suoi dati. */
const avvisi = () => [...(archivioRotto ? [tr`L'archivio delle chat era rovinato e non si apriva. L'ho messo da parte, senza cancellarlo, e ne ho iniziato uno nuovo: ${archivioRotto}`] : []), ...(impostazioniRotte() ? [tr`Il file delle impostazioni non si leggeva: sono tornate quelle iniziali. Quello di prima è qui: ${impostazioniRotte()}`] : [])];
/** Pagine di una scansione illeggibile da dare al modello come foto: ognuna occupa più di mille token. */
const MAX_FOTO = 8;
const riaperto = (d: Doc) => ({ id: d.id, name: d.name, pages: d.pages, chars: d.text.length, scansioni: d.kind === SCANSIONE ? d.pages : 0 });
/** Gli allegati lenti da leggere: chat e nome del file, e che cosa dire a chi aspetta. */
const letture = new Map<string, string>();
/** Il testo di un allegato. Se non se ne riconosce (scritto a mano, disegni), o il riconoscimento manca, le pagine diventano foto e le guarda il modello: una scansione non si rifiuta mai. */
async function leggiAllegato(chat: string, name: string, buf: Buffer): Promise<{ r: Awaited<ReturnType<typeof extract>>; foto?: undefined } | { r?: undefined; foto: object }> {
  const k = chat + "\n" + name; try { return { r: await extract(name, buf, x => letture.set(k, x)) }; } catch (e) {
    if (e instanceof SoloImmagini) try {
      const n = Math.min(MAX_FOTO, e.pagine), foto = await disegnaPagine(buf, Array.from({ length: n }, (_, i) => i + 1)), immagini = foto.map((b, i) => { // Il nome viene dal contenuto: la stessa pagina, chiesta di nuovo nella stessa chat, non si aggiunge due volte.
        const f = crypto.createHash("sha256").update(chat).update(b).digest("hex").slice(0, 24) + ".png", nome = tr`${name}, pagina ${i + 1}`; if (!store.docs(chat).some(d => d.path === f)) { fs.writeFileSync(path.join(DIRS.files, f), b); store.addDoc({ chat, name: nome, kind: "img", text: "", path: f, tokens: 0, pages: 0 }); }
        return { image: f, name: nome }; });
      return { foto: { immagini, name, avviso: n < e.pagine ? tr`${name}: non riesco a riconoscere il testo, quindi allego le pagine come foto. Sono ${e.pagine}: prendo le prime ${n}, per le altre dividi il PDF.` : tr`${name}: non riesco a riconoscere il testo, quindi allego le pagine come foto. Serve un modello che veda le immagini.` } };
    } catch (x) { registra(`pagine di ${path.extname(name)} non disegnate: ${(x as Error).message}`); }
    throw new Http(422, `${name}: ${(e as Error).message}`); } finally { letture.delete(k); }
}
const HIDDEN = "••••";
/** Le chiavi dei server non tornano mai all'interfaccia. */
const nascosti = (o: Record<string, string> = {}) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v ? HIDDEN : ""]));
/** La finestra dell'app per Mac non sa scaricare un file fatto nella pagina: al posto di Vertex mostrerebbe il suo testo. Lì lo salva il programma. */
const finestraMuta = () => !!process.env.VERTEX_APP && sistema.unificata;
const masked = () => { const s = loadSettings(); return { ...s, mcp: Object.fromEntries(Object.entries(s.mcp).map(([k, m]) => [k, { ...m, ...(m.env ? { env: nascosti(m.env) } : {}), ...(m.headers ? { headers: nascosti(m.headers) } : {}) }])), lmstudio: { ...s.lmstudio, key: s.lmstudio.key ? HIDDEN : "" }, servers: s.servers.map(x => ({ ...x, key: x.key ? HIDDEN : "" })) }; };

async function api(q: http.IncomingMessage, s: http.ServerResponse, url: URL, opts: { pipe?: boolean } = {}) {
  const send = (x: any, code = 200) => { s.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); s.end(JSON.stringify(x)); };
  const json = async () => { try { const v = JSON.parse((await read(q, 20e6)).toString("utf8") || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { if (e instanceof Http) throw e; throw new Http(400, tr("JSON non valido")); } };
  const [, , a, id, sub] = url.pathname.split("/"), key = `${q.method} ${a}${id ? "/:id" : ""}${sub ? "/" + sub : ""}`;
  const chat = () => store.chat(id) || (() => { throw new Http(404, tr("chat inesistente")); })();
  switch (key) {
    case "GET state": { const { pc, catalogo } = await catalogoQui(url.searchParams.has("fresh") ? 20 : 600), giu = cadute(), v = speeds(); return send({ app: "vertex", name: NOME, version: VERSION, lingua: lingua(), agents: agenti().length, squadra: squadra.alLavoro().length, engine: { state: engine.state, model: engine.model?.id || "", ctx: engine.ctx, insieme: engine.insieme(squadra.richiesti()), label: nomeMotore(engine.label || findLlama()?.label || "") }, models: await Promise.all((await allModels(url.searchParams.has("fresh"))).map(async m => { const { path: _p, mmproj: _m, bozza: _b, weights: _w, ...x } = m; return { ...x, adatto: giudizioDi(m, interaRiposo()) ?? await giudizioPc(m).catch(() => undefined), qui: v[m.id]?.write ? Math.round(v[m.id].write) : undefined, riserva: giu[m.id] && fermato(m.id, giu[m.id].motore) ? true : undefined }; })), assenti: loadSettings().modelFiles.filter(x => !fs.existsSync(x.path)).map(x => x.path), pc, ritmo: conRitmo(), calore: engine.state === "pronto" ? await sistema.calore() : 0, settings: masked(), avvisi: avvisi(), jobs: jobList(), catalog: catalogo, engineReady: !!findLlama() && !mancanti().length, guasto: mancanti().length ? GUASTO(mancanti()) : "", lmstudio: lmsInstalled() }); }
    // Copia Vertex e non la pagina: Safari lo vieta quando fra il clic e la copia passa del tempo.
    case "POST report": { const text = await resoconto(VERSION); await sistema.appunti(text); return send({ text }); }
    case "POST retry": { const b = await json(); dimenticaCadute(String(b.id || "")); return send({ ok: true }); }
    case "POST settings": {
      const b = await json(), cur = loadSettings(); if (b.lmstudio?.key === HIDDEN) b.lmstudio.key = cur.lmstudio.key;
      if (Array.isArray(b.servers)) for (const x of b.servers) if (x?.key === HIDDEN) x.key = cur.servers.find(y => y.name === x.name)?.key || ""; saveSettings(b); return send(masked());
    }
    case "POST warm": { const b = await json(); later(sig => prepare(typeof b.chat === "string" ? b.chat : undefined, b.draft && (!b.draft.workspace || isDir(b.draft.workspace)) ? b.draft : {}, Array.isArray(b.docs) ? b.docs : [], sig)); return send({ ok: true }); }
    // Modelli e motore
    case "POST install": { if (mancanti().length) { if (squadra.alLavoro().length) throw new Http(409, conAgenti()); hush(); await engine.exclusive(() => engine.unload()); } const j = installEngine(); j.catch(() => {}); return send({ ok: true }); }
    case "POST download": { const b = await json(), c = catalogo().find(x => x.id === b.id); if (!c && !(typeof b.repo === "string" && Array.isArray(b.files) && b.files.length && b.files.every((f: any) => typeof f === "string"))) throw new Http(400, tr("modello non valido")); if (!findLlama()) installEngine().catch(() => {}); await downloadModel(c?.repo || b.repo, c?.files || b.files, c?.name || path.basename(b.files[0], ".gguf"), c?.bozza, c?.rev); return send({ jobs: jobList() }); }
    // L'elenco dei modelli da portare su un altro computer. Nell'app per Mac la finestra non sa salvare un file: lo mette Vertex in Download.
    case "POST export": { const { elenco, fuori } = esporta(), nome = `vertex-${tr("modelli")}-${elenco.creato}.json`, text = JSON.stringify(elenco, null, 2) + "\n"; return send({ nome, text, quanti: elenco.modelli.length, fuori, ...(finestraMuta() && elenco.modelli.length ? { salvato: salva(nome, text) } : {}) }); }
    case "POST import": try { return send({ modelli: await controlla(await json()) }); } catch (e) { if (e instanceof Http) throw e; throw new Http(422, (e as Error).message); }
    case "POST cancel": { const b = await json(); jobs.get(b.id)?.ac.abort(); return send({ ok: true }); }
    // Diagnosi: il computer, e quanto va veloce davvero
    case "GET prova": return send({ prova: { ...prova, fase: tr(prova.fase) } });
    case "POST prova": hush(); misura(VERSION).catch(() => {}); return send({ ok: true });
    // Agenti, comandi, server esterni
    case "GET agents": { const ws = url.searchParams.get("ws") || ""; return send(agenti(isDir(ws) ? ws : "")); }
    case "POST agents": { const b = await json(); try { return send(salvaAgente(b)); } catch (e) { throw new Http(400, (e as Error).message); } }
    // Agenti al lavoro: quelli di una chat, avviarne, fermarne uno
    case "GET chats/:id/agents": return send(squadra.alLavoro(id).map(squadra.vista));
    case "POST chats/:id/agents": {
      const c = chat(), b = await json(), testo = String(b.text || "").trim(), l = lanci(testo, agenti(c.workspace)); if (!l) throw new Http(400, tr("Per avviare un agente scrivi @nome e il compito, per esempio: @revisore controlla src/a.js"));
      try { return send((await squadra.lancia(id, testo, l, Array.isArray(b.docs) ? b.docs : [], { modello: modelFor, approve: l => c => chiedi(id, c, l.ac.signal, e => l.conferme.push(e), k => { l.conferme = l.conferme.filter(x => x.key !== k); }), collega: n => collegaMcp(n, () => {}) })).map(squadra.vista)); } catch (e) { throw new Http(422, (e as Error).message); }
    }
    case "POST agents/:id/stop": if (!squadra.ferma(id)) throw new Http(404, tr("Questo agente ha già finito.")); return send({ ok: true });
    case "DELETE agents/:id": eliminaAgente(decodeURIComponent(id)); return send({ ok: true });
    case "GET commands": { const ws = url.searchParams.get("ws") || ""; return send(comandi(isDir(ws) ? ws : "")); }
    case "POST commands": { const b = await json(); try { return send(salvaComando(b)); } catch (e) { throw new Http(400, (e as Error).message); } }
    case "DELETE commands/:id": eliminaComando(decodeURIComponent(id)); return send({ ok: true });
    case "GET mcp": { const conf = masked().mcp; return send(statoMcp().map(s => ({ ...s, tools: s.tools.map(t => ({ name: t.name, description: t.description.slice(0, 300) })), conf: conf[s.name], tokens: s.tools.length ? Math.round(pesoMcp(s.name) / 3.6) : 0 }))); }
    case "POST mcp": {
      const add = mcpDa(await json()), cur = loadSettings().mcp, tieni = (n: string, k: "env" | "headers", v: any) => v && Object.fromEntries(Object.entries(v).map(([a, x]) => [a, x === HIDDEN ? cur[n]?.[k]?.[a] || "" : x]));
      for (const [n, m] of Object.entries<any>(add)) { m.env = tieni(n, "env", m.env); m.headers = tieni(n, "headers", m.headers); } const before = Object.keys(cur).length, s = saveSettings({ mcp: { ...cur, ...add } }); if (!Object.keys(add).some(n => s.mcp[n]) && Object.keys(s.mcp).length === before) throw new Http(400, tr("Nome, comando o indirizzo non validi.")); return send(masked().mcp);
    }
    case "DELETE mcp/:id": { const { [decodeURIComponent(id)]: _via, ...resto } = loadSettings().mcp; saveSettings({ mcp: resto }); return send({ ok: true }); }
    case "POST mcp/:id/test": try { await provaMcp(decodeURIComponent(id)); return send({ ok: true }); } catch (e) { throw new Http(422, (e as Error).message); }
    case "GET files": {
      const ws = url.searchParams.get("ws") || "", t = (url.searchParams.get("q") || "").toLowerCase(); if (!isDir(ws)) return send([]);
      const punti = (f: string) => { const l = f.toLowerCase(), n = l.split("/").at(-1)!; if (!t) return l.split("/").length < 3 ? 1 : 0; if (n.startsWith(t)) return 100 - n.length / 100; if (n.includes(t)) return 60 - n.length / 100; if (l.includes(t)) return 40 - l.length / 100; let i = 0; for (const c of l) if (c === t[i]) i++; return i === t.length ? 10 - l.length / 100 : 0; };
      return send(projectFiles(ws).map(f => ({ f, p: punti(f) })).filter(x => x.p > 0).sort((a, b) => b.p - a.p).slice(0, 12).map(x => x.f));
    }
    /** Quanto costa ogni scelta prima ancora di scrivere: istruzioni e strumenti di una chat nuova. */
    case "POST cost": {
      const b = await json(), k: Kit = { workspace: isDir(b.workspace) ? b.workspace : "", web: b.web ? 1 : 0, agent: String(b.agent || ""), mcp: JSON.stringify(b.mcp || []), team: b.team ? 1 : 0 }, conta = async (s: string) => engine.state === "pronto" ? engine.count(s) : Math.round(s.length / 3.4), t = toolsOf(k), ext = mcpTools(attivi(k)).length;
      const base = ext ? t.slice(0, -ext) : t; return send({ system: await conta(systemPrompt(k)), tools: base.length ? await conta(JSON.stringify(base)) : 0, mcp: ext ? await conta(JSON.stringify(t.slice(-ext))) : 0, exact: engine.state === "pronto" });
    }
    case "POST ui": if (!opts.pipe) throw new Http(404, tr("non trovato")); return send({ url: await openPort() });
    case "GET repo": return send(await repoFiles(url.searchParams.get("name") || ""));
    case "POST remove": {
      const b = await json(), m = listModels().find(x => x.id === b.id); if (!m?.own) throw new Http(400, tr("Si possono eliminare solo i modelli scaricati da Vertex.")); if (engine.model?.id === m.id && squadra.alLavoro().length) throw new Http(409, conAgenti()); hush();
      await engine.exclusive(async () => { if (engine.model?.id === m.id) await engine.unload(); const dir = path.dirname(m.path), keep = listModels().some(x => x.id !== m.id && path.dirname(x.path) === dir);
        // Solo i file di questo modello: "Qwen" è anche l'inizio di "Qwen-Coder", che va lasciato.
        const suo = new RegExp("^" + nomeFile(m.path).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(-\\d{5}-of-\\d{5})?\\.gguf(\\.part(\\.sha)?)?$", "i"); for (const f of fs.readdirSync(dir)) if (suo.test(f) || (!keep && /mmproj.*\.gguf$|dflash.*\.gguf$/i.test(f)) || (!keep && f === ORIGINE)) fs.rmSync(path.join(dir, f), { force: true }); if (!keep && dir !== DIRS.models) fs.rmSync(path.join(dir, "bozze"), { recursive: true, force: true }); if (!fs.readdirSync(dir).length && dir !== DIRS.models) fs.rmdirSync(dir); }); return send({ ok: true });
    }
    // Un modello che c'è già sul computer: si sceglie il file, si controlla e si usa da dove sta. Senza percorsi si apre la finestra di scelta. Se il nome di una parte va corretto si chiede prima all'utente.
    case "POST models": {
      const b = await json(), dati = [b.path].flat().filter((x): x is string => typeof x === "string" && !!x), f = dati.length ? dati : await scegli(x => sistema.modello(x), s) || []; if (!f.length) return send({}); let l; try { l = aggiungiTutti(f, b.rinomina === true); } catch (e) { if (e instanceof DaRinominare) return send({ rinomina: e.nomi.map(x => ({ da: path.basename(x.da), a: path.basename(x.a) })), path: f }); throw new Http(422, (e as Error).message); }
      await allModels(true); return send({ modelli: l.map(r => ({ id: r.model.id, name: r.model.name, vision: r.model.vision, gia: r.gia, parti: r.parti, avviso: r.avviso })) });
    }
    case "DELETE models": {
      const b = await json(), m = listModels().find(x => x.aggiunto && x.aggiunto === b.path); if (m && (running.size || squadra.alLavoro().length) && engine.model?.id === m.id) throw new Http(409, tr("Questo modello sta rispondendo: fermalo, oppure aspetta che finisca.")); if (!togli(String(b.path || ""))) throw new Http(404, tr("Questo modello non è fra quelli aggiunti."));
      hush(); if (m) await engine.exclusive(async () => { if (engine.model?.id === m.id) await engine.unload(); }); await allModels(true); return send({ ok: true });
    }
    case "POST lmstudio": await startLms(); await allModels(true); return send({ ok: true });
    case "POST unload": if (squadra.alLavoro().length) throw new Http(409, conAgenti()); if (running.size) throw new Http(409, tr("C'è una risposta in corso: fermala, oppure aspetta che finisca.")); hush(); await engine.exclusive(() => engine.unload()); return send({ ok: true });
    case "GET chats": { const t = url.searchParams.get("q")?.trim(); return send(t ? store.search(t) : store.chats()); }
    case "POST chats": { const b = await json(); if (b.workspace && !isDir(b.workspace)) throw new Http(400, tr("La cartella non esiste.")); return send(store.createChat({ model: b.model || loadSettings().model, effort: b.effort || loadSettings().effort, workspace: b.workspace || "", web: b.web ? 1 : 0, auto: [1, 2, 3].includes(Number(b.auto)) ? Number(b.auto) : 0, verify: typeof b.verify === "string" ? b.verify.trim().slice(0, 400) : "", ...scelte(b) })); }
    case "GET chats/:id": {
      const c = chat(), kids = new Map<string, any[]>(); for (const r of store.side(id)) if (r.side !== "fold" && r.side !== "lancio") kids.set(r.side, [...(kids.get(r.side) || []), { name: r.name, args: metaOf(r).args, x: r.content.slice(0, 1500), error: metaOf(r).error }]);
      const rows = [...store.rows(id), ...store.side(id, "fold"), ...store.side(id, "lancio")].sort((a, b) => a.id - b.id), snaps = new Set(store.snapTurns(id).map(x => x.turn));
      return send({ chat: c, running: running.has(id), agenti: squadra.alLavoro(id).map(squadra.vista), rows: rows.map(({ sent: _s, chat: _c, ...r }) => ({ ...r, meta: metaOf(r as any), kids: kids.get(r.callId || metaOf(r as any).agente?.id), undo: snaps.has(metaOf(r as any).agente?.turno ?? r.id) || undefined, content: r.role === "tool" ? r.content.slice(0, 4000) : r.content })), docs: store.docs(id).map(({ text, ...d }) => ({ ...d, chars: text.length })), usage: engine.state === "pronto" ? await measure(engine, c, store.rows(id, c.keepFrom)) : null });
    }
    case "PATCH chats/:id": {
      const c = chat(), b = await json(), p: any = {}; if (running.has(id)) throw new Http(409, tr("Attendi la fine della risposta."));
      if (typeof b.title === "string" && b.title.trim()) p.title = b.title.trim().slice(0, 120);
      if (typeof b.model === "string") p.model = b.model; if (["minimo", "normale", "alto"].includes(b.effort)) p.effort = b.effort;
      if ([0, 1, 2, 3].includes(Number(b.auto)) && b.auto !== undefined) p.auto = Number(b.auto); if (typeof b.verify === "string") p.verify = b.verify.trim().slice(0, 400); if (typeof b.web === "boolean") p.web = b.web ? 1 : 0;
      if (typeof b.workspace === "string") { if (b.workspace && !isDir(b.workspace)) throw new Http(400, tr("La cartella non esiste.")); p.workspace = b.workspace; }
      Object.assign(p, scelte(b)); if ((["workspace", "web", "agent", "mcp", "team"] as const).some(k => p[k] !== undefined && p[k] !== c[k])) p.system = c.system ? systemPrompt({ ...c, ...p }) : "";
      store.updateChat(id, p); return send(store.chat(id));
    }
    case "DELETE chats/:id": {
      chat(); squadra.fermaTutti(id); running.get(id)?.ac.abort(); if (!running.size) hush(); const imgs = store.docs(id).filter(d => d.kind === "img");
      const busy = running.has(id), clean = engine.exclusive(async () => { store.deleteChat(id); engine.forget(id); });
      // Se risponde un'altra chat non la si aspetta: questa sparisce subito e la sua memoria si libera dopo.
      if (busy) await clean; else { store.deleteChat(id); clean.catch(() => {}); } for (const d of imgs) fs.rmSync(path.join(DIRS.files, path.basename(d.path)), { force: true }); return send({ ok: true });
    }
    case "POST chats/:id/files": {
      chat(); const name = path.basename(url.searchParams.get("name") || "file").slice(0, 150).replace(/[<>"]/g, "_"), buf = await read(q, 100e6);
      if (IMAGE.test(name)) { if (!immagineVera(buf)) throw new Http(422, tr`${name}: non è un'immagine leggibile (PNG, JPEG, WebP, GIF o BMP)`); const f = crypto.randomBytes(12).toString("hex") + path.extname(name).toLowerCase(); fs.writeFileSync(path.join(DIRS.files, f), buf); store.addDoc({ chat: id, name, kind: "img", text: "", path: f, tokens: 0, pages: 0 }); return send({ image: f, name }); }
      const { r, foto } = await leggiAllegato(id, name, buf); if (foto) return send(foto);
      const d = store.addDoc({ chat: id, name, kind: r.kind, text: r.text, path: "", tokens: 0, pages: r.pages }); return send({ id: d.id, name, pages: r.pages, chars: r.text.length, scansioni: r.scansioni, avviso: avvisoVuote(name, r.vuote) });
    }
    // I documenti letti in altre chat. testo: ciò che si sta scrivendo, per proporre quello di cui parla.
    case "GET docs": { const p = url.searchParams, senza = p.get("chat") || ""; if (!p.has("text")) return send(letti(p.get("q") || "", senza)); return send(await ricorda(p.get("text")!, senza) || {}); }
    case "POST chats/:id/docs": { chat(); const d = riapri(id, String((await json()).doc || "")); if (!d) throw new Http(404, tr("Questo documento non c'è più: la sua chat è stata eliminata.")); return send(riaperto(d)); }
    // Un file del progetto nominato con @: entra come documento, con le stesse regole (intero se corto, altrimenti a brani).
    case "POST chats/:id/mention": {
      const c = chat(), b = await json(); let f; try { if (!c.workspace) throw new Error(tr("Questa chat non ha una cartella.")); f = existing(c.workspace, String(b.path || "")); } catch (e) {
        // Non è nella cartella, o la cartella non c'è: può essere un documento letto in un'altra chat.
        const n = String(b.path || "").toLowerCase(), l = n && letti("", "", 400).find(x => x.name.toLowerCase() === n), d = l && riapri(id, l.id); if (d) return send(riaperto(d)); throw new Http(404, (e as Error).message);
      } if (fs.statSync(f.full).size > (/\.pdf$/i.test(f.full) ? 100e6 : 30e6)) throw new Http(413, tr("file troppo grande"));
      const { r, foto } = await leggiAllegato(id, f.rel, fs.readFileSync(f.full)); if (foto) return send(foto);
      const same = store.docs(id).find(d => d.name === f.rel && d.text === r.text); if (same) return send({ id: same.id, name: f.rel, pages: r.pages, chars: r.text.length }); return send({ id: store.addDoc({ chat: id, name: f.rel, kind: r.kind, text: r.text, path: f.full, tokens: 0, pages: r.pages }).id, name: f.rel, pages: r.pages, chars: r.text.length });
    }
    // Che cosa c'è da dire a chi aspetta un allegato lento da leggere: file e scritta.
    case "GET chats/:id/reading": return send(Object.fromEntries([...letture].filter(([k]) => k.startsWith(id + "\n")).map(([k, x]) => [k.slice(id.length + 1), x])));
    case "POST chats/:id/fork": { chat(); const b = await json(); return send(store.fork(id, Number(b.before) || Number.MAX_SAFE_INTEGER)); }
    case "GET chats/:id/export": {
      const c = chat(), quando = new Date(c.created).toLocaleString(locale()), out = [`# ${c.title}`, c.workspace ? tr`${quando}, ${c.model}, cartella ${c.workspace}` : `${quando}, ${c.model}`]; for (const r of [...store.rows(id), ...store.side(id, "lancio")].sort((a, b) => a.id - b.id)) { const m = metaOf(r); if (m.agente) out.push(tr`**Agente ${m.agente.nome}**` + `\n\n${r.content.trim()}`); else if (r.role === "user" && !m.auto && (r.content || m.docs?.length)) out.push(`## ${[r.content, ...(m.docs || []).map(d => tr`_Allegato: ${d.name}_`)].filter(Boolean).join("\n\n")}`); else if (r.role === "assistant" && r.content.trim()) out.push(r.content.trim()); else if (r.role === "tool") out.push(`> ${r.name} ${String(Object.values(m.args || {})[0] ?? "").replace(/\s+/g, " ").slice(0, 120)}${m.error ? tr(" (errore)") : ""}`); }
      const name = c.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").trim().slice(0, 80) + ".md", text = out.join("\n\n") + "\n"; return send({ name, text, ...(url.searchParams.has("salva") && finestraMuta() ? { salvato: salva(name, text) } : {}) });
    }
    // Che cosa è cambiato nei file da un messaggio in poi, o in tutta la chat. "state" è un valore: chi lo mostra lo traduce.
    case "GET chats/:id/diff": {
      chat(); const first = new Map<string, { path: string; root: string; before: Uint8Array | null; after: string }>(), testo = (b: Uint8Array | null) => b ? leggi(Buffer.from(b))?.testo ?? tr("(file binario)") : ""; for (const s of store.snaps(id, Number(url.searchParams.get("turn")) || 0)) { if (url.searchParams.has("solo") && s.turn !== Number(url.searchParams.get("turn"))) continue; const k = path.join(s.root, s.path); if (!first.has(k)) first.set(k, s); }
      return send([...first].slice(0, 200).map(([full, s]) => { let now: Buffer | null = null; try { now = fs.readFileSync(full); } catch {} if (s.after === "-") return { path: s.path, state: dopo("troppo grande per tenerne una copia: non si annulla"), add: 0, del: 0, rows: [{ t: "…", n: 0, x: "" }], more: 0 }; const r = diff(testo(s.before), testo(now)); return { path: s.path, state: s.before === null ? dopo("nuovo") : now === null ? dopo("eliminato") : dopo("modificato"), add: r.filter(x => x.t === "+").length, del: r.filter(x => x.t === "-").length, rows: r.slice(0, 600), more: Math.max(0, r.length - 600) }; }).filter(x => x.rows.length));
    }
    case "POST chats/:id/stop": running.get(id)?.ac.abort(); return send({ ok: true });
    case "GET chats/:id/live": { const l = running.get(id); if (!l) throw new Http(404, tr("nessuna risposta in corso")); return follow(l, s); }
    case "POST chats/:id/undo": { chat(); if (running.has(id)) throw new Http(409, tr("Attendi la fine della risposta.")); if (squadra.alLavoro(id).length) throw new Http(409, conAgenti()); const b = await json(); return send(undo(id, Number(b.turn) || Infinity, b.solo === true)); }
    case "POST approve/:id": { const w = waiting.get(id), b = await json(); if (!w) throw new Http(404, tr("richiesta scaduta")); (w as any)(b.ok === true ? (b.always === true ? "sempre" : true) : false); return send({ ok: true }); }
    case "POST folder": return send({ path: await scegli(x => sistema.cartella(x), s) || "" });
    case "POST chats/:id/send": {
      chat(); const b = await json(); if (typeof b.text !== "string" || (!b.text.trim() && !b.docs?.length && !b.images?.length)) throw new Http(400, tr("Scrivi un messaggio."));
      if (running.has(id)) throw new Http(409, tr("Questa chat sta già rispondendo."));
      const ac = new AbortController(), l: Live = { ac, events: [], subs: new Set() }, busy = running.size > 0; hush(); running.set(id, l); follow(l, s); const emit = (e: any) => push(l, e);
      const approve = (c: Call, suo?: AbortSignal) => chiedi(id, c, suo ? AbortSignal.any([ac.signal, suo]) : ac.signal, e => emit({ t: "conferma", ...e }));
      try { if (busy) emit({ t: "stato", x: tr("In attesa di un'altra chat") }); else if (engine.posti < 2 && squadra.alLavoro().length) emit({ t: "stato", x: tr("In attesa dell'agente: con questo modello lavorano uno alla volta") }); else if (engine.state === "caricamento") emit({ t: "stato", x: tr("Carico il modello"), carica: true }); await engine.exclusive(async () => { ac.signal.throwIfAborted(); await turn(id, { text: b.text, docs: b.docs, images: b.images, from: Number(b.from) || undefined }, emit, approve, ac.signal); }); }
      catch (e) { if (pieno(e)) engine.trim(); emit({ t: "errore", x: ac.signal.aborted ? dopo("Interrotto") : motivo(e) }); } finally { running.delete(id); squadra.consegna(id); for (const x of l.subs) x.end(); if (!ac.signal.aborted) later(sig => settle(id, sig)); } return;
    }
  }
  throw new Http(404, tr("non trovato"));
}

/** Il testo di una richiesta di un altro programma, senza le immagini, e quanti token servono oltre a quello: con la finestra automatica dicono quanto dev'essere ampia. */
export function pesoFuori(b: any): { testo: string; altro: number } {
  let foto = 0; const testo = JSON.stringify([b?.messages || [], b?.tools || []], (_k, v) => typeof v === "string" && v.startsWith("data:") ? (foto++, "") : v);
  return { testo, altro: foto * 1000 + Math.min(Number(b?.max_completion_tokens ?? b?.max_tokens) || 2000, 8000) };
}
/**
 * API compatibile OpenAI, se l'utente la attiva: altri programmi del PC possono usare il modello già in memoria.
 * Una richiesta alla volta, in coda con le chat. La memoria della chat aperta si salva prima.
 */
async function openai(q: http.IncomingMessage, s: http.ServerResponse, url: URL) {
  if (!loadSettings().api) throw new Http(403, tr("L'accesso per altri programmi è spento: si attiva nelle impostazioni.")); const send = (x: any) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify(x)); };
  if (q.method === "GET" && url.pathname === "/v1/models") return send({ object: "list", data: (await allModels()).filter(m => m.engine === "llama").map(m => ({ id: m.id, object: "model", owned_by: "locale" })) });
  if (q.method !== "POST" || url.pathname !== "/v1/chat/completions") throw new Http(404, tr("non trovato")); let b: any; try { b = JSON.parse((await read(q, 50e6)).toString("utf8")); } catch (e) { if (e instanceof Http) throw e; throw new Http(400, tr("JSON non valido")); }
  const m = await modelFor(listModels().some(x => x.id === b.model) ? b.model : loadSettings().model), ac = new AbortController(); s.on("close", () => { if (!s.writableEnded) ac.abort(); }); hush();
  await engine.exclusive(async () => {
    ac.signal.throwIfAborted(); const finestra = loadSettings().ctx, vista = JSON.stringify(b.messages || []).includes('"image_url"'), { testo, altro } = pesoFuori(b), n = engine.state === "pronto" && engine.model?.id === m.id ? await engine.count(testo) : Math.ceil(testo.length / 3); engine.riprendiEsterno();
    // Se il modello va aperto o allargato si prende metà in più: questi programmi rimandano ogni volta una conversazione più lunga.
    await engine.ensure(m, finestra, vista, ac.signal, 0, engine.pronto(m, finestra, vista, 0, n + altro) ? n + altro : Math.ceil(n * 1.5) + altro); await engine.switchTo("esterno"); const chiedi = () => engine.b!.chat({ ...b, ...(engine.b!.modelName ? { model: engine.b!.modelName } : {}), cache_prompt: true, ...(engine.b!.caps.slots && engine.posti > 1 ? { id_slot: 0 } : {}) }, ac.signal); let r = await chiedi();
    if (r.status === 500) { const t = await r.text(); r = memoriaFinita(t) && await engine.riapri(false, true, ac.signal) ? await chiedi() : new Response(t, r); } s.writeHead(r.status, { "content-type": r.headers.get("content-type") || "application/json", "cache-control": "no-store" });
    try { for await (const c of r.body as any) if (!s.write(c)) await new Promise<void>(k => { s.once("drain", k); s.once("close", k); }); } finally { engine.detach(n); } s.end();
  }).catch(e => { if (!ac.signal.aborted) throw e; });
}

const handler = (port: number) => async (q: http.IncomingMessage, s: http.ServerResponse) => {
  try {
    const pipe = !port; if (!pipe) {
      // Solo richieste nate da questa pagina: blocca altri siti (CSRF) e il DNS rebinding.
      const own = [`127.0.0.1:${port}`, `localhost:${port}`]; if (!own.includes(q.headers.host || "")) throw new Http(403, tr("host non ammesso"));
      if (q.headers.origin && !own.some(h => q.headers.origin === "http://" + h)) throw new Http(403, tr("origine non ammessa"));
    }
    const url = new URL(q.url || "/", "http://127.0.0.1"); s.setHeader("x-content-type-options", "nosniff"); s.setHeader("referrer-policy", "no-referrer"); if (url.pathname.startsWith("/v1/") && !pipe) return await openai(q, s, url);
    // Anche le letture che nominano una cartella: un'altra pagina potrebbe farle partire con un collegamento o un'immagine, senza origine.
    if (!pipe && (q.method !== "GET" || url.searchParams.has("ws")) && q.headers["x-vertex"] !== "1") throw new Http(403, tr("intestazione mancante"));
    if (url.pathname.startsWith("/api/")) return await api(q, s, url, { pipe }); if (pipe) throw new Http(404, tr("non trovato"));
    const f = url.pathname.startsWith("/files/") ? path.join(DIRS.files, path.basename(url.pathname)) : STATIC[url.pathname]; if (!f || !fs.existsSync(f)) throw new Http(404, tr("non trovato"));
    s.writeHead(200, { "content-type": (TYPES[path.extname(f)] || "application/octet-stream") + (/\.(html|m?js|css)$/.test(f) ? "; charset=utf-8" : ""), "content-security-policy": CSP, "cache-control": f.endsWith(".woff2") ? "max-age=604800" : "no-cache" });
    if (url.pathname === "/") return void s.end(fs.readFileSync(f, "utf8").replaceAll("{{NOME}}", NOME).replaceAll("{{TEMA}}", loadSettings().tema).replaceAll("{{LINGUA}}", linguaDi())); fs.createReadStream(f).pipe(s);
  } catch (e) { if (s.headersSent) return void s.end(); s.writeHead(e instanceof Http ? e.code : 500, { "content-type": "application/json" }); if (pieno(e)) engine.trim(); s.end(JSON.stringify({ error: motivo(e) })); }
};

let ready = false, closing: Promise<void> | undefined;
/** Chiude tutto: ferma le risposte, salva la memoria della chat e libera la scheda. */
export const close = () => closing ??= (async () => { hush(); chiudiMcp(); squadra.fermaTutti(); for (const a of running.values()) a.ac.abort(); setTimeout(() => { engine.killNow(); process.exit(0); }, 20000).unref(); await engine.exclusive(() => engine.unload()).catch(() => {}); store.svuotaRegistro(); })();
function start() {
  if (ready) return; ready = true; reapOrphan();
  // Dopo un aggiornamento il pacchetto può avere un motore più recente di quello installato.
  try { completaMotore(); } catch (e) { registra("motore del pacchetto: " + (e as Error).message); }
  void sistema.preparaScansioni(path.join(DATA, "scansioni"));
  const bye = () => close().then(() => process.exit(0)); for (const x of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(x, bye); process.on("exit", () => engine.killNow());
}
const listen = (srv: http.Server, where: number | string) => new Promise<http.Server>((ok, no) => { srv.once("error", no); srv.listen(...(typeof where === "number" ? [where, "127.0.0.1"] : [where]) as [any], () => { srv.off("error", no); ok(srv); }); });

export async function servePipe(): Promise<http.Server> {
  const srv = http.createServer(handler(0)); srv.keepAliveTimeout = 1000; const s = await listen(srv, PIPE); if (process.platform !== "win32") fs.chmodSync(PIPE, 0o600); start(); return s;
}
/** Node chiude dopo 5 secondi le connessioni ferme: un programma che ne riusa una proprio in quel momento perde la richiesta. Con 75 le chiude sempre prima lui. */
export async function serve(port: number): Promise<http.Server> { const srv = http.createServer(handler(port)); srv.keepAliveTimeout = 75_000; const s = await listen(srv, port); start(); return s; }
export const PORT = Number(process.env.VERTEX_PORT) || 47800;
let open: Promise<string> | undefined;
/** Apre l'interfaccia per il browser, se non è già aperta. */
export const openPort = () => open ??= serve(PORT).then(() => `http://127.0.0.1:${PORT}`, e => { open = undefined; throw new Error(e.code === "EADDRINUSE" ? tr`La porta ${PORT} è occupata da un altro programma. Se è una versione precedente ancora aperta, chiudi la sua finestra.` : e.message); });
