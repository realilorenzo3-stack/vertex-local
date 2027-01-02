import { execFile, execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Scheda, Sistema } from "./tipi.ts";
import { tr } from "../lingua.ts";
import { inParallelo, LATO, LATO_FOTO, OCR_WINDOWS } from "./ocr.ts";

// Windows cerca un programma prima nella cartella corrente e poi nel PATH: un "git.exe" messo dentro un progetto scaricato partirebbe al posto di quello vero, solo aprendo la cartella.
// Con questa variabile si cerca solo nel PATH. Vale per ciò che avvia Vertex; i comandi approvati dall'utente la ritrovano com'era, altrimenti "build.cmd" dentro uno script smetterebbe di funzionare.
const VIA = "NoDefaultCurrentDirectoryInExePath", prima = process.env[VIA]; if (process.platform === "win32") process.env[VIA] = "1";
/** Le variabili per i comandi approvati dall'utente. */
export const ambiente = (): NodeJS.ProcessEnv => { const e = { ...process.env }; if (prima === undefined) delete e[VIA]; return e; };

const PS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"], UTF8 = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ";
// Windows PowerShell legge i file UTF-8 come ANSI e rovina gli accenti quando li riscrive: qui l'UTF-8 diventa la regola.
const PRELUDE = UTF8 + "foreach($c in 'Get-Content','Set-Content','Add-Content','Out-File','Select-String','Import-Csv','Export-Csv'){$PSDefaultParameterValues[$c+':Encoding']='utf8'}; ";

/** Un testo dentro gli apici di PowerShell. Per lui valgono come apici anche quelli tipografici. */
const fraApici = (s: string) => `'${s.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
/** Il file che si avvierebbe scrivendo questo nome nel terminale. */
function cerca(exe: string): string {
  const est = path.extname(exe) ? [""] : [".com", ".exe", ".bat", ".cmd"], posti = /[\\/]/.test(exe) ? [""] : (process.env.PATH || "").split(";").filter(Boolean);
  for (const d of posti) for (const e of est) { const f = d ? path.join(d, exe + e) : exe + e; if (fs.existsSync(f)) return f; } return exe;
}

/** Sceglie fra le schede elencate da nvidia-smi quella con più memoria. Con più di una, il motore va legato a quella: da solo le userebbe tutte. */
export function scegliScheda(csv: string): Scheda | undefined {
  const l = csv.trim().split(/\r?\n/).map(r => r.split(",").map(x => x.trim())).filter(r => r.length >= 6 && +r[2] > 0).map(([id, nome, tot, lib, driver, cc]) => ({ id, nome, totale: +tot, libera: +lib || 0, driver, calcolo: parseFloat(cc) || undefined }));
  const buone = l.filter(s => !s.calcolo || s.calcolo >= 7.5), s = (buone.length ? buone : l).sort((a, b) => b.totale - a.totale)[0]; if (!s) return;
  const { id, ...resto } = s; return l.length > 1 ? { ...resto, env: { CUDA_VISIBLE_DEVICES: id } } : resto;
}
let lavori = 0, veglia: NodeJS.Timeout | undefined, riposo: NodeJS.Timeout | undefined, guardia: ChildProcess | undefined;
const accendiGuardia = () => { const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$t = Add-Type -PassThru -Name Sveglio -Namespace Vertex -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint e);'; [void]$t::SetThreadExecutionState([uint32]2147483649); Wait-Process -Id ${process.pid}`], { stdio: "ignore", windowsHide: true }); p.on("error", () => {}); p.unref(); return p; };
/** Una finestra di scelta di Windows, aperta da un processo a parte: per stare davanti al browser deve dirsi "sempre in primo piano". Il segno la chiude.
 *  Ripetere più volte "in primo piano" non serve e toglie la tastiera alla finestra: provato il 30/12/2026. */
const scegli = (finestra: string, esito: string, signal?: AbortSignal) => new Promise<string>((ok, no) => execFile("powershell.exe", ["-NoProfile", "-STA", "-Command", UTF8 + "Add-Type -AssemblyName System.Windows.Forms; $o=New-Object Windows.Forms.Form -Property @{TopMost=$true}; " + finestra + "; if($d.ShowDialog($o) -eq 'OK'){" + esito + "}"], { windowsHide: true, encoding: "utf8", signal }, (e, o) => e ? no(e) : ok(o.trim())));
export const windows: Sistema = {
  nome: "Windows, PowerShell", shell: "PowerShell", server: "llama-server.exe", gruppo: false, motoreDa: 11, unificata: false, bozze: false, finestraMax: Infinity,
  lingua: () => Intl.DateTimeFormat().resolvedOptions().locale,
  versione: `Windows ${+os.release().split(".")[2] >= 22000 ? 11 : 10} (${os.release()})`, librerie: ["cublas64_13.dll", "cublasLt64_13.dll"], pezzi: ["ggml.dll", "ggml-base.dll", "ggml-cuda.dll", "llama.dll", "llama-common.dll", "llama-server-impl.dll", "mtmd.dll", "cudart64_13.dll", "cublas64_13.dll", "cublasLt64_13.dll"],
  dati: path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Vertex"),
  motore: { files: [["llama-b13718-bin-win-cuda-13.5-x64.zip", "c82712c64e9c43b500985209d66b53414360cecfc157a5c15eabd0a692b8bc48"], ["cudart-llama-bin-win-cuda-13.5-x64.zip", "c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba"]], byte: 656131090 },
  lms: path.join(os.homedir(), ".lmstudio", "bin", "lms.exe"), python: "python",
  comando: c => ["powershell.exe", [...PS, PRELUDE + c]],
  verifica: c => ["powershell.exe", [...PS, UTF8 + c + "; if ($LASTEXITCODE) { exit $LASTEXITCODE } elseif (-not $?) { exit 1 }"]],
  programma: (exe, args) => {
    const vero = cerca(exe); if (!/\.(cmd|bat)$/i.test(vero)) return [vero, args, false];
    // npx, uvx e simili su Windows sono file .cmd: li può avviare solo cmd.exe, e gli argomenti vanno protetti due volte, per lui e per il programma.
    const speciali = /[()%!^"<>&|;,\s]/g, q = (s: string) => `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`.replace(speciali, "^$&"); return [process.env.COMSPEC || "cmd.exe", ["/d", "/s", "/c", `"${[vero.replace(speciali, "^$&"), ...args.map(q)].join(" ")}"`], true];
  },
  chiudi: pid => { try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); } catch {} },
  attivo: (pid, exe) => { try { return execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true }).toLowerCase().includes(`"${path.basename(exe).toLowerCase()}"`); } catch { return false; } },
  cartella: segno => scegli("$d=New-Object Windows.Forms.FolderBrowserDialog; $d.Description=" + fraApici(tr("Cartella di lavoro per Vertex")), "$d.SelectedPath", segno),
  modello: segno => scegli("$d=New-Object Windows.Forms.OpenFileDialog; $d.Multiselect=$true; $d.Title=" + fraApici(tr("Scegli il file del modello. Se è diviso in parti, ne basta una")) + "; $d.Filter=" + fraApici(tr("Modelli GGUF") + " (*.gguf)|*.gguf"), "$d.FileNames", segno).then(x => x.split(/\r?\n/).filter(Boolean)),
  preparaScansioni: async () => {}, attesaScansione: () => "",
  pagine: r => inParallelo(r, p => ["powershell.exe", [...PS, OCR_WINDOWS], { VERTEX_PDF: r.file, VERTEX_PAGINE: p.join(","), VERTEX_LATO: String(r.cartella ? LATO_FOTO : LATO), VERTEX_IMMAGINI: r.cartella || "" }]),
  appunti: testo => new Promise((ok, no) => { const p = execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())"], { windowsHide: true }, e => e ? no(e) : ok()); p.stdin!.end(testo); }),
  apri: url => { spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", detached: true, windowsHide: true }).unref(); },
  estrai: (file, dove) => spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe"), ["-xf", file, "-C", dove], { windowsHide: true }).status === 0,
  scambio: async () => 0,
  capienza: undefined, calore: async () => 0, graficaPiena: async () => false, rientri: async () => 0,
  // Windows tiene conto della richiesta finché chi l'ha fatta è vivo: un piccolo PowerShell che aspetta la fine di Vertex, o che lo si chiuda. Lo schermo si spegne lo stesso.
  // Parte solo se il lavoro dura (occupa 65 MB) e resta acceso un minuto dopo l'ultimo: fra una risposta e l'altra di un lavoro lungo il conto non riparte.
  sveglio: () => { lavori++; clearTimeout(riposo); veglia ??= setTimeout(() => { if (lavori) guardia = accendiGuardia(); else veglia = undefined; }, 20000).unref(); let fatto = false; return () => { if (fatto) return; fatto = true; if (!--lavori) riposo = setTimeout(() => { clearTimeout(veglia); veglia = undefined; guardia?.kill(); guardia = undefined; }, 60000).unref(); }; },
  // undefined se non c'è una scheda NVIDIA: in quel caso decide llama.cpp.
  scheda: () => new Promise(ok => execFile("nvidia-smi", ["--query-gpu=uuid,name,memory.total,memory.free,driver_version,compute_cap", "--format=csv,noheader,nounits"], { windowsHide: true, timeout: 6000 }, (e, o) => ok(e ? undefined : scegliScheda(o)))),
  ostacoli: s => !s ? [tr("Non trovo una scheda NVIDIA. Questa versione è fatta per le schede NVIDIA: senza, i modelli girano solo sul processore, a poche parole al secondo. Se la scheda c'è, installa il driver da nvidia.com e riapri Vertex.")]
    : s.calcolo && s.calcolo < 7.5 ? [tr`${s.nome} è di una generazione che il motore non supporta: servono una GTX 16 o una RTX.`]
    : [...(parseInt(s.driver || "999") < 580 ? [tr`Il driver NVIDIA è il ${s.driver}: serve il 580 o uno più recente. Aggiornalo da nvidia.com, poi riapri Vertex.`] : []), ...(s.totale < 5600 ? [tr`${s.nome} ha ${Math.round(s.totale / 1024)} GB di memoria: il motore di Vertex ne chiede almeno 6.`] : [])],
};
