// Prepara il pacchetto da dare a chi non ha né Node né altro: una cartella da estrarre e aprire.
//   node pacchetto/crea.mjs windows [CARTELLA]    serve un motore già compilato con motore/windows/compila.cmd. Crea lo zip e l'installazione (Vertex-…-windows-setup.exe)
//   node pacchetto/crea.mjs mac [CARTELLA]        si lancia su un Mac: solo lì restano i permessi dei file. Usa il motore ufficiale e serve alle prove
//                                                 automatiche su GitHub: agli utenti si dà l'app, più veloce, fatta da motore/macos/app/crea.sh
import { execFileSync, execSync } from "node:child_process"; import crypto from "node:crypto"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";

const NODE = "v26.15.1", FILE = { windows: ["node-v26.15.1-win-x64.zip", "d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e"], mac: ["node-v26.15.1-darwin-arm64.tar.gz", "61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515"] };
const [cosa, dove = path.join(os.tmpdir(), "vertex-pacchetto")] = process.argv.slice(2), qui = path.join(import.meta.dirname, ".."), win = cosa === "windows"; if (!FILE[cosa]) { console.error("Uso: node pacchetto/crea.mjs windows|mac [CARTELLA]"); process.exit(2); } if (win !== (process.platform === "win32")) { console.error("Il pacchetto si prepara sul sistema a cui è destinato."); process.exit(1); }
const v = JSON.parse(fs.readFileSync(path.join(qui, "package.json"), "utf8")).version, nome = `Vertex-${v}-${cosa}`, base = path.join(dove, nome), V = path.join(base, "Vertex"), scorta = path.join(dove, "scorta"), tar = win ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar", sha = f => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const copia = (da, a = da) => fs.cpSync(path.join(qui, da), path.join(V, a), { recursive: true });
fs.rmSync(base, { recursive: true, force: true }); fs.mkdirSync(V, { recursive: true }); fs.mkdirSync(scorta, { recursive: true });

// Vertex
for (const x of ["LICENSE", "bin", "src", "ui", "package.json", "package-lock.json", "motore/profili", "motore/misura.mjs", ...(win ? ["vertex.cmd", "terminale.cmd"] : ["vertex.command", "terminale.command"])]) copia(x);
// Senza la parte facoltativa di pdfjs (disegno delle pagine, 38 MB): Vertex legge solo il testo.
execSync("npm ci --omit=dev --omit=optional --no-audit --no-fund", { cwd: V, stdio: ["ignore", "ignore", "inherit"] });
for (const x of ["pdfjs-dist/web", "pdfjs-dist/types", "pdfjs-dist/image_decoders", "@highlightjs/cdn-assets/languages", "@highlightjs/cdn-assets/es/languages", "@highlightjs/cdn-assets/styles"]) fs.rmSync(path.join(V, "node_modules", x), { recursive: true, force: true });
for (const f of fs.readdirSync(path.join(V, "node_modules"), { recursive: true })) if (f.endsWith(".map")) fs.rmSync(path.join(V, "node_modules", f));

// Node, dal sito ufficiale e con l'impronta controllata
const prendi = async (da, f, impronta) => { const p = path.join(scorta, f); if (!fs.existsSync(p)) { const r = await fetch(da + f); if (!r.ok) throw new Error(`${f}: ${r.status}`); fs.writeFileSync(p, Buffer.from(await r.arrayBuffer())); } if (sha(p) !== impronta) throw new Error(`impronta diversa: ${f} ${sha(p)}`); return p; };
const [arch, impronta] = FILE[cosa], zip = await prendi(`https://nodejs.org/dist/${NODE}/`, arch, impronta), aperto = path.join(scorta, "node-aperto"); fs.rmSync(aperto, { recursive: true, force: true }); fs.mkdirSync(aperto); execFileSync(tar, ["-xf", zip, "-C", aperto]); const N = path.join(aperto, fs.readdirSync(aperto)[0]), exe = win ? "node.exe" : "bin/node";
fs.mkdirSync(path.join(V, "node", path.dirname(exe)), { recursive: true }); fs.copyFileSync(path.join(N, exe), path.join(V, "node", exe)); if (!win) fs.chmodSync(path.join(V, "node", exe), 0o755);

const licenze = [["Node.js", path.join(N, "LICENSE")]], wv = path.join(scorta, "webview2");
if (win) {
  // Per la finestra (motore/windows/app) serve WebView2 di Microsoft: qui solo la parte da mettere dentro Vertex.exe, il resto è già in Windows.
  const z = await prendi("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/", "microsoft.web.webview2.1.0.4402.50.nupkg", "ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b"); fs.rmSync(wv, { recursive: true, force: true }); fs.mkdirSync(wv); execFileSync(tar, ["-xf", z, "-C", wv]); licenze.push(["WebView2 di Microsoft, nella finestra di Vertex", path.join(wv, "LICENSE.txt")]);
  // Il motore di Vertex e le librerie di Microsoft che Windows non ha di serie (ridistribuibili). Quelle di NVIDIA si scaricano con il motore ufficiale.
  const E = path.join(process.env.LOCALAPPDATA, "Vertex", "engine"), m = fs.readdirSync(E).filter(x => /^vertex-\d+$/.test(x)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0]; if (!m) throw new Error("manca il motore: motore\\windows\\compila.cmd"); const M = path.join(V, "motore", "pronto", m), C = path.join(V, "motore", "pronto", "comuni"); fs.mkdirSync(M, { recursive: true }); fs.mkdirSync(C);
  for (const f of ["llama-server.exe", "LICENSE-llama.cpp.txt"]) fs.copyFileSync(path.join(E, m, f), path.join(M, f)); licenze.push(["llama.cpp, su cui è costruito il motore di Vertex", path.join(E, m, "LICENSE-llama.cpp.txt")]);
  const R = "C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Redist\\MSVC", r = fs.readdirSync(R).filter(x => /^\d/.test(x)).sort().at(-1); for (const [d, f] of [["CRT", "msvcp140.dll"], ["CRT", "vcruntime140.dll"], ["CRT", "vcruntime140_1.dll"], ["OpenMP", "vcomp140.dll"]]) fs.copyFileSync(path.join(R, r, "x64", "Microsoft.VC143." + d, f), path.join(C, f)); console.log("motore", m, "con le librerie Microsoft", r);
}
// Il compilatore scrive nei messaggi d'errore il percorso dei sorgenti, e con quello il nome dell'utente di questo computer: qui diventa "xxxxx", della stessa lunghezza.
const io = os.userInfo().username, mio = new RegExp(`((?:Users|home)[\\\\/]+)${io.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "gi"), tutti = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? tutti(path.join(d, e.name)) : [path.join(d, e.name)]);
if (win) for (const f of tutti(path.join(V, "motore", "pronto"))) { const t = fs.readFileSync(f, "latin1"), n = (t.match(mio) || []).length; if (n) { fs.writeFileSync(f, t.replace(mio, (_, a) => a + "x".repeat(io.length)), "latin1"); console.log(path.basename(f) + ": tolti", n, "percorsi di questo computer"); } }
const pacchi = Object.keys(JSON.parse(fs.readFileSync(path.join(V, "package.json"), "utf8")).dependencies); for (const p of pacchi) licenze.push([p, path.join(V, "node_modules", p, "LICENSE")]);
fs.writeFileSync(path.join(V, "LICENZE.txt"), "Vertex è distribuito con licenza MIT: il testo è nel file LICENSE.\nUsa questi programmi e librerie di altri autori, ciascuno con la sua licenza.\n" + (win ? "Contiene anche le librerie Microsoft Visual C++ Redistributable, distribuite secondo i termini di Microsoft.\n" : "") + "Il motore ufficiale llama.cpp (MIT) e, su Windows, le librerie CUDA di NVIDIA si scaricano al primo avvio dalla pagina ufficiale di llama.cpp.\nI modelli si scaricano da Hugging Face e hanno ognuno la propria licenza.\n" + licenze.map(([n, f]) => `\n\n${"=".repeat(70)}\n${n}\n${"=".repeat(70)}\n\n${fs.readFileSync(f, "utf8").trim()}\n`).join("").replace(/\r?\n/g, "\n"));
const guida = fs.readFileSync(path.join(import.meta.dirname, `LEGGIMI-${cosa}.txt`), "utf8").replaceAll("{{VERSIONE}}", v); fs.writeFileSync(path.join(V, "LEGGIMI.txt"), win ? guida.replace(/\r?\n/g, "\r\n") : guida); if (win) fs.writeFileSync(path.join(V, "README.txt"), fs.readFileSync(path.join(import.meta.dirname, "README-windows.txt"), "utf8").replaceAll("{{VERSIONE}}", v).replace(/\r?\n/g, "\r\n"));

const resta = tutti(V).filter(f => { const b = fs.readFileSync(f); return b.toString("latin1").search(mio) >= 0 || b.includes(Buffer.from("\\" + io + "\\", "utf16le")); }); if (resta.length) throw new Error("nel pacchetto resta il nome dell'utente di questo computer: " + resta.join(", "));

// Archivio
const esce = path.join(dove, nome + ".zip"); fs.rmSync(esce, { force: true }); if (win) execFileSync(tar, ["-a", "-cf", esce, "-C", base, "Vertex"]); else { for (const f of ["vertex.command", "terminale.command"]) fs.chmodSync(path.join(V, f), 0o755); execFileSync("ditto", ["-c", "-k", "--keepParent", V, esce]); }
const peso = d => fs.readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? peso(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0); console.log(`${esce}\n${(fs.statSync(esce).size / 1e6).toFixed(0)} MB, estratto ${(peso(V) / 1e6).toFixed(0)} MB\nsha256 ${sha(esce)}`);

// L'installazione: la finestra e tutto il pacchetto in un file solo, da aprire con un doppio clic.
if (win) {
  const A = path.join(base, "finestra"), cmd = path.join(qui, "motore", "windows", "app", "crea.cmd"); execFileSync(process.env.COMSPEC || "cmd.exe", ["/d", "/s", "/c", `""${cmd}" "${wv}" "${A}" ${v}"`], { stdio: ["ignore", "inherit", "inherit"], windowsVerbatimArguments: true });
  if (fs.readFileSync(path.join(A, "Vertex.exe"), "latin1").search(mio) >= 0) throw new Error("in Vertex.exe resta il nome dell'utente di questo computer");
  // Inno Setup, estratto in una cartella nostra senza installarlo.
  const inno = path.join(scorta, "inno-7.1.1"), iscc = path.join(inno, "ISCC.exe"); if (!fs.existsSync(iscc)) execFileSync(await prendi("https://github.com/jrsoftware/issrc/releases/download/is-7_1_1/", "innosetup-7.1.1-x64.exe", "8a5a6711c3766a6e5fb74f280ba0e3551e719ce94538d901fdbd1f8f9920b3f0"), ["/PORTABLE=1", "/CURRENTUSER", "/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART", "/DIR=" + inno]);
  execFileSync(iscc, ["/Q", "/DVERSIONE=" + v, "/DPROGRAMMA=" + V, "/DFINESTRA=" + path.join(A, "Vertex.exe"), "/DFUORI=" + dove, path.join(qui, "motore", "windows", "app", "installa.iss")], { stdio: "inherit" });
  const s = path.join(dove, nome + "-setup.exe"); console.log(`${s}\n${(fs.statSync(s).size / 1e6).toFixed(0)} MB\nsha256 ${sha(s)}`);
}
