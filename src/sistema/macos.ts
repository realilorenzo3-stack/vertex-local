// Mac con processore Apple. Scritto e provato nelle parti di calcolo su un altro computer: vedi motore/macos/LEGGIMI.md per ciò che va ancora verificato qui.
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Sistema } from "./tipi.ts";
import { tr } from "../lingua.ts";
import { inParallelo, LATO, LATO_FOTO, OCR_MAC, paginaFinta, RIGA, type Richiesta } from "./ocr.ts";

const MB = 2 ** 20, TOTALE = os.totalmem() / MB;
/** Quanta memoria Apple concede alla scheda: due terzi, tre quarti sui Mac grandi. */
const tettoMac = (totale: number) => totale * (totale > 36 * 1024 ? .75 : 2 / 3);
/** MB che il motore può usare. limite: impostato dall'utente con iogpu.wired_limit_mb (0 = quello di Apple: due terzi della memoria, tre quarti sui Mac grandi).
 *  vmstat: esito di vm_stat. Sotto metà della memoria non si scende: macOS comprime gli altri programmi per fare posto. */
export function memoriaMac(totale: number, limite: number, vmstat: string): number {
  const pagina = Number(/page size of (\d+)/.exec(vmstat)?.[1]) || 16384, n = (k: string) => Number(new RegExp(`Pages ${k}:\\s+(\\d+)`).exec(vmstat)?.[1]) || 0;
  const libera = (n("free") + n("inactive") + n("speculative") + n("purgeable")) * pagina / MB, tetto = limite || tettoMac(totale);
  return Math.floor(Math.min(tetto, Math.max(libera - 500, totale / 2)));
}
/** Memoria per il motore su un Mac usato normalmente: gli altri programmi ne tengono circa 5,5 GB. */
export const tipicaMac = (totale: number) => Math.floor(Math.min(tettoMac(totale), Math.max(totale / 2, totale - 5500)));
/** Il pannello di scelta di macOS, aperto da osascript. "" se si annulla. Titolo e tipo arrivano come argomenti, fuori dal codice.
 *  Non è "choose file" preceduto da "activate": su macOS 27 quel comando aspetta due secondi, non ottiene niente e la tastiera resta al programma di sotto.
 *  Livello 8 (pannello modale): sta sopra le finestre normali anche se macOS non lo rende attivo. 1 e 256: si unisce allo spazio in uso, anche a tutto schermo. */
export const PANNELLO = `function run([titolo, cartella]) { ObjC.import("AppKit"); const app = $.NSApplication.sharedApplication, p = $.NSOpenPanel.openPanel; app.setActivationPolicy(1);
p.message = titolo; p.canChooseDirectories = !!cartella; p.canChooseFiles = !cartella; p.canCreateDirectories = !!cartella; p.allowsMultipleSelection = !cartella; p.level = 8; p.collectionBehavior = 1 | 256; app.activateIgnoringOtherApps(true); return p.runModal == 1 ? p.URLs.js.map(x => x.path.js).join("\\n") : ""; }`;
const scegli = (titolo: string, cartella: boolean, signal?: AbortSignal) => new Promise<string>((ok, no) => execFile("osascript", ["-l", "JavaScript", "-e", PANNELLO, titolo, cartella ? "1" : ""], { encoding: "utf8", signal }, (e, o) => e ? no(e) : ok(o.replace(/\n$/, ""))));
/** Legge le pagine di un PDF. calmo: con poca precedenza, per un lavoro che nessuno sta aspettando. */
const pagine = (r: Richiesta, calmo = false) => inParallelo(r, p => { const a = ["osascript", "-l", "JavaScript", "-e", OCR_MAC, r.file, p.join(","), String(r.cartella ? LATO_FOTO : LATO), r.cartella || ""]; return calmo ? ["nice", ["-n", "10", ...a], {}] : [a[0], a.slice(1), {}]; });
/** La prima volta che osascript riconosce un testo, macOS prepara il riconoscimento per il chip del Mac e lo conserva qui: 44 secondi su un M2 con 8 GB, poi mezzo secondo a scansione. Dopo un aggiornamento di macOS può rifarlo. */
const TENUTO = path.join(os.homedir(), "Library", "Caches", "com.apple.osascript"); let preparo: Promise<void> | undefined;
/** Fa preparare il riconoscimento in anticipo, leggendo una pagina finta. Se non riesce non succede niente: lo farà la prima scansione vera. */
async function prepara(nota: string): Promise<void> {
  const ora = os.release(); let dir = ""; try {
    if (fs.existsSync(TENUTO) && fs.existsSync(nota) && fs.readFileSync(nota, "utf8") === ora) return;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "vertex-")); const file = path.join(dir, "prova.pdf"); fs.writeFileSync(file, paginaFinta());
    if ((await pagine({ file, pagine: [1] }, true)).some(f => f.pezzi.some(p => p.t.includes(RIGA.split(" ")[0])))) fs.writeFileSync(nota, ora);
  } catch {} finally { if (dir) fs.rmSync(dir, { recursive: true, force: true }); }
}
const leggi = (exe: string, a: string[]) => new Promise<string>(ok => execFile(exe, a, { timeout: 6000, encoding: "utf8" }, (e, o) => ok(e ? "" : o)));

export const macos: Sistema = {
  nome: "macOS, zsh", shell: "zsh", server: "llama-server", gruppo: true, motoreDa: 5, unificata: true, finestraMax: TOTALE < 12 * 1024 ? 16384 : Infinity,
  get versione() { try { return "macOS " + /<key>ProductVersion<\/key>\s*<string>([\d.]+)</.exec(fs.readFileSync("/System/Library/CoreServices/SystemVersion.plist", "utf8"))![1]; } catch { return `macOS (Darwin ${os.release()})`; } },
  // La prima delle lingue scelte nelle Impostazioni. L'app aperta dal Finder non riceve LANG, e senza quello Node direbbe sempre inglese.
  lingua: () => { try { return /[a-z]{2,3}(-\w+)*/i.exec(execFileSync("defaults", ["read", "-g", "AppleLanguages"], { encoding: "utf8", timeout: 3000 }))?.[0] || ""; } catch { return ""; } },
  librerie: [], pezzi: [],
  dati: path.join(os.homedir(), "Library", "Application Support", "Vertex"),
  motore: { files: [["llama-b13718-bin-macos-arm64.tar.gz", "51e7cdb802fd2cf885bee0ef85ae0af97c4d39527b25d0cc19825ac86fbfd852"]], byte: 17924462 },
  lms: path.join(os.homedir(), ".lmstudio", "bin", "lms"), python: "python3",
  comando: c => ["/bin/zsh", ["-c", c]],
  verifica: c => ["/bin/zsh", ["-c", c]],
  programma: (exe, args) => [exe, args, false],
  chiudi: pid => { for (const p of [-pid, pid]) try { process.kill(p, "SIGKILL"); return; } catch {} },
  attivo: (pid, exe) => { try { return path.basename(execFileSync("ps", ["-p", String(pid), "-o", "comm="], { encoding: "utf8" }).trim()) === path.basename(exe); } catch { return false; } },
  cartella: segno => scegli(tr("Cartella di lavoro per Vertex"), true, segno),
  // Senza filtro sul tipo: macOS non conosce i GGUF, e con un filtro sbagliato non si potrebbe scegliere niente. Se il file non va bene lo dice Vertex.
  modello: segno => scegli(tr("Scegli il file del modello (.gguf). Se è diviso in parti, ne basta una"), false, segno).then(x => x.split("\n").filter(Boolean)),
  // Una scansione arrivata durante la preparazione la aspetta: farne partire un'altra le rallenterebbe tutte e due.
  pagine: async r => { await preparo; return pagine(r); },
  preparaScansioni: nota => preparo ??= prepara(nota),
  attesaScansione: () => tr("macOS sta preparando la lettura delle scansioni. Succede solo la prima volta, e può volerci un minuto."),
  appunti: testo => new Promise((ok, no) => { const p = execFile("pbcopy", [], { env: { ...process.env, LC_CTYPE: "UTF-8" } }, e => e ? no(e) : ok()); p.stdin!.end(testo); }),
  apri: url => { spawn("open", [url], { stdio: "ignore", detached: true }).unref(); },
  estrai: (file, dove) => spawnSync("tar", ["-xf", file, "-C", dove]).status === 0,
  // Senza tastiera e mouse un Mac va in stop anche a metà di una lettura o di un download, sui portatili dopo pochi minuti. Lo schermo può spegnersi, e chiudendo il coperchio si ferma comunque.
  sveglio: () => { const p = spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" }); p.on("error", () => {}); p.unref(); return () => { p.kill(); }; },
  scambio: async () => { const v = await leggi("vm_stat", []); return Math.round((Number(/Swapouts:\s+(\d+)/.exec(v)?.[1]) || 0) * (Number(/page size of (\d+)/.exec(v)?.[1]) || 16384) / MB); },
  capienza: tipicaMac(TOTALE),
  // Il livello di "pressione termica" di macOS: si legge senza permessi. I gradi invece li vede solo l'amministratore.
  calore: async () => Number(/(\d+)\s*$/.exec(await leggi("notifyutil", ["-g", "com.apple.system.thermalpressurelevel"]))?.[1]) || 0,
  scheda: async () => {
    const [l, v, nome] = await Promise.all([leggi("sysctl", ["-n", "iogpu.wired_limit_mb"]), leggi("vm_stat", []), leggi("sysctl", ["-n", "machdep.cpu.brand_string"])]); if (!v) return; const limite = parseInt(l) || 0;
    return { nome: nome.trim() || "Mac", totale: Math.floor(limite || tettoMac(TOTALE)), libera: memoriaMac(TOTALE, limite, v) };
  },
  // Darwin 22.4 è macOS 13.3: prima il motore ufficiale non si avvia.
  ostacoli: () => { const [a, b] = os.release().split(".").map(Number); return process.arch !== "arm64" ? [tr("Serve un Mac con processore Apple (M1 o successivo).")] : a < 22 || a === 22 && b < 4 ? [tr("Serve macOS 13.3 o successivo: aggiorna il sistema da Impostazioni, Generali.")] : []; },
};
