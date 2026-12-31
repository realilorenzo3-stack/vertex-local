// Riconoscimento del testo nelle pagine scansionate, con ciò che Windows e macOS hanno già dentro: niente da scaricare, niente esce dal computer, la scheda video resta libera.
// I due programmi scrivono la stessa cosa: per ogni pagina "= numero larghezza altezza angolo", poi una riga per ogni pezzo di testo: x, y, larghezza, altezza e testo, separati da tabulazioni.
import { execFile } from "node:child_process";
import os from "node:os";

/** Un pezzo di testo e dove sta nella pagina. */
export interface Pezzo { x: number; y: number; w: number; h: number; t: string }
export interface Foglio { pagina: number; w: number; h: number; angolo: number; pezzi: Pezzo[] }
/** pagine: numeri da 1. cartella: ci si mettono le immagini delle pagine (pagina-N.png) invece di leggerle. avanza: chiamata a ogni pagina finita, con quante lo sono. */
export interface Richiesta { file: string; pagine: number[]; cartella?: string; segno?: AbortSignal; avanza?: (fatte: number) => void }

export function fogli(testo: string): Foglio[] {
  const out: Foglio[] = []; for (const r of testo.split(/\r?\n/)) {
    if (r.startsWith("= ")) { const [pagina, w, h, angolo] = r.slice(2).split(" ").map(Number); if (pagina) out.push({ pagina, w, h, angolo: angolo || 0, pezzi: [] }); continue; }
    const [x, y, w, h, ...t] = r.split("\t"), s = t.join(" ").trim(); if (s && out.length && +h > 0) out.at(-1)!.pezzi.push({ x: +x, y: +y, w: +w, h: +h, t: s });
  } return out;
}
/** Un programma del sistema ogni otto pagine, al massimo quattro insieme: una scansione lunga si legge in un quarto del tempo e il computer resta usabile. */
export async function inParallelo(o: Richiesta, avvia: (pagine: number[]) => [exe: string, args: string[], env: Record<string, string>]): Promise<Foglio[]> {
  const n = Math.max(1, Math.min(4, Math.ceil(o.pagine.length / 8), Math.floor(os.availableParallelism() / 2))), gruppi = Array.from({ length: n }, (_, k) => o.pagine.filter((_, i) => i % n === k));
  // Ogni pagina finita si annuncia con la riga "= numero": Windows la scrive insieme al testo, macOS a parte, perché il testo lo consegna solo alla fine.
  const fatte = new Set<string>(), conta = (f: NodeJS.ReadableStream | null) => { let resto = ""; f?.on("data", (x: string) => { const righe = (resto + x).split("\n"), prima = fatte.size; resto = righe.pop()!; for (const r of righe) if (/^= \d/.test(r)) fatte.add(r.split(" ")[1].trim()); if (fatte.size > prima) o.avanza!(fatte.size); }); };
  const uno = (pagine: number[]) => new Promise<Foglio[]>((ok, no) => { const [exe, args, env] = avvia(pagine), p = execFile(exe, args, { windowsHide: true, encoding: "utf8", maxBuffer: 1 << 28, signal: o.segno, env: { ...process.env, ...env } }, (e, out, err) => e ? no(o.segno?.aborted ? e : new Error((err.replace(/^= .*\r?\n?/gm, "").trim() || e.message).split(/\r?\n/)[0].slice(0, 300))) : ok(fogli(out))); if (o.avanza) { conta(p.stdout); conta(p.stderr); } });
  return (await Promise.all(gruppi.map(uno))).flat().sort((a, b) => a.pagina - b.pagina);
}

/** 3.000 punti sul lato lungo: circa 260 per pollice su un A4. Misurato fra 1.200 e 3.500: è dove si sbaglia meno, anche con caratteri piccoli o pagine un po' storte. */
export const LATO = 3000, LATO_FOTO = 1600;
/** Windows: le pagine le disegna Windows.Data.Pdf e le legge Windows.Media.Ocr, nella lingua dell'utente. Le posizioni sono già raddrizzate, se la pagina è un po' storta.
 *  Una pagina larga o quasi senza parole si prova anche girata: con il telefono capita spesso. */
export const OCR_WINDOWS = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$tutti=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$conEsito=($tutti | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]; $senza=($tutti | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
function Get-Esito($o,$t) { $k=$conEsito.MakeGenericMethod($t).Invoke($null,@($o)); $k.Wait(); $k.Result }
[void][Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]; [void][Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]; [void][Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
[void][Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$file=Get-Esito ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:VERTEX_PDF)) ([Windows.Storage.StorageFile]); $doc=Get-Esito ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$dove=$env:VERTEX_IMMAGINI; $lato=[int]$env:VERTEX_LATO
if(-not $dove){ $ocr=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages(); if(-not $ocr){ $l=[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages; if($l.Count){ $ocr=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($l[0]) } }; if(-not $ocr){ throw 'nessuna lingua per il riconoscimento del testo' }; $lato=[Math]::Min($lato,[Windows.Media.Ocr.OcrEngine]::MaxImageDimension) }
# Quante lettere stanno in parole vere: dice se la pagina e' per il verso giusto.
function Get-Voto($r) { $n=0; foreach($w in [regex]::Matches($r.Text,'(?<![\\p{L}\\d])\\p{L}{4,}(?![\\p{L}\\d])')){ $n+=$w.Length }; $n }
foreach($n in $env:VERTEX_PAGINE.Split(',')){
  $p=$doc.GetPage([uint32]$n-1); $s=New-Object Windows.Storage.Streams.InMemoryRandomAccessStream; $o=New-Object Windows.Data.Pdf.PdfPageRenderOptions
  $k=$lato/[Math]::Max($p.Size.Width,$p.Size.Height); $o.DestinationWidth=[uint32][Math]::Max(1,$p.Size.Width*$k); $o.DestinationHeight=[uint32][Math]::Max(1,$p.Size.Height*$k)
  $senza.Invoke($null,@($p.RenderToStreamAsync($s,$o))).Wait()
  if($dove){ $v=[System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($s.GetInputStreamAt(0)); $u=[IO.File]::Create([IO.Path]::Combine($dove,"pagina-$n.png")); $v.CopyTo($u); $u.Close(); $v.Close(); "= $n $($o.DestinationWidth) $($o.DestinationHeight) 0" }
  else {
    $q=Get-Esito ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder]); $m=Get-Esito ($q.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap]); $r=Get-Esito ($ocr.RecognizeAsync($m)) ([Windows.Media.Ocr.OcrResult])
    $voto=Get-Voto $r; if($voto -lt 40 -or $m.PixelWidth -gt $m.PixelHeight){ foreach($g in 1,3,2){ $t=New-Object Windows.Graphics.Imaging.BitmapTransform; $t.Rotation=[Windows.Graphics.Imaging.BitmapRotation]$g; $z=Get-Esito ($q.GetSoftwareBitmapAsync($q.BitmapPixelFormat,$q.BitmapAlphaMode,$t,[Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,[Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap]); $r2=Get-Esito ($ocr.RecognizeAsync($z)) ([Windows.Media.Ocr.OcrResult]); $v2=Get-Voto $r2; if($v2 -gt $voto){ $r=$r2; $voto=$v2; $m.Dispose(); $m=$z } else { $z.Dispose() } } }
    "= $n $($m.PixelWidth) $($m.PixelHeight) 0"
    foreach($l in $r.Lines){ $x=1e9; $y=1e9; $x2=0; $y2=0; foreach($w in $l.Words){ $b=$w.BoundingRect; $x=[Math]::Min($x,$b.X); $y=[Math]::Min($y,$b.Y); $x2=[Math]::Max($x2,$b.X+$b.Width); $y2=[Math]::Max($y2,$b.Y+$b.Height) }; [int]$x,[int]$y,[int]($x2-$x),[int]($y2-$y),$l.Text -join [char]9 }
    $m.Dispose()
  }
  $p.Dispose(); $s.Dispose()
}`;
/** macOS: le pagine le disegna PDFKit e le legge Vision, che riconosce da solo la lingua (da macOS 13). */
export const OCR_MAC = `function run([file, pagine, lato, dove]) { for (const x of ["Foundation", "AppKit", "Quartz", "Vision"]) ObjC.import(x); const doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(file)); if (!doc.js) throw new Error("PDF non leggibile"); const out = [];
const leggi = cg => { const r = $.VNRecognizeTextRequest.alloc.init; r.recognitionLevel = 0; r.usesLanguageCorrection = true; try { r.recognitionLanguages = $(["it-IT", "en-US", "fr-FR", "de-DE", "es-ES", "pt-BR"]); } catch (e) {} try { r.automaticallyDetectsLanguage = true; } catch (e) {}
  const h = $.VNImageRequestHandler.alloc.initWithCGImageOptions(cg, $.NSDictionary.dictionary); if (!h.performRequestsError($([r]), null)) throw new Error("riconoscimento del testo non riuscito"); const l = [], n = r.results.count; for (let i = 0; i < n; i++) l.push(r.results.objectAtIndex(i)); return l; };
for (const n of pagine.split(",")) { const p = doc.pageAtIndex(+n - 1), b = p.boundsForBox(1), giro = p.rotation % 180 !== 0, pw = giro ? b.size.height : b.size.width, ph = giro ? b.size.width : b.size.height, k = lato / Math.max(pw, ph), W = Math.max(1, Math.round(pw * k)), H = Math.max(1, Math.round(ph * k));
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, W, H, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0), ctx = $.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep);
  $.NSGraphicsContext.saveGraphicsState; $.NSGraphicsContext.setCurrentContext(ctx); $.NSColor.whiteColor.setFill; $.NSRectFill($.NSMakeRect(0, 0, W, H)); const cg = ctx.CGContext; $.CGContextScaleCTM(cg, k, k); p.drawWithBoxToContext(1, cg); $.NSGraphicsContext.restoreGraphicsState;
  if (dove) { rep.representationUsingTypeProperties(4, $.NSDictionary.dictionary).writeToFileAtomically(dove + "/pagina-" + n + ".png", true); out.push(["=", n, W, H, 0].join(" ")); continue; }
  const righe = leggi(rep.CGImage); console.log("= " + n); let a = 0, peso = 0; const pezzi = righe.map(o => { const r = o.boundingBox, s = o.topLeft, d = o.topRight, w = (d.x - s.x) * W; if (w > W / 8) { a += Math.atan2((s.y - d.y) * H, w) * w; peso += w; } return [r.origin.x * W, (1 - r.origin.y - r.size.height) * H, r.size.width * W, r.size.height * H].map(Math.round).join("\\t") + "\\t" + o.topCandidates(1).objectAtIndex(0).string.js.replace(/\\s+/g, " "); });
  out.push(["=", n, W, H, peso ? a / peso * 180 / Math.PI : 0].join(" "), ...pezzi); }
return out.join("\\n"); }`;

/** Un PDF con una riga di testo: serve solo a far leggere qualcosa al sistema, per prepararlo. */
export const RIGA = "Vertex legge le scansioni";
export function paginaFinta(): Buffer {
  const scritta = `BT /F 24 Tf 30 60 Td (${RIGA}) Tj ET`, pezzi = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 140]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>", `<</Length ${scritta.length}>>\nstream\n${scritta}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let t = "%PDF-1.4\n"; const dove = pezzi.map((p, i) => { const k = t.length; t += `${i + 1} 0 obj\n${p}\nendobj\n`; return k; }), x = t.length;
  return Buffer.from(t + `xref\n0 ${pezzi.length + 1}\n0000000000 65535 f \n${dove.map(k => String(k).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<</Size ${pezzi.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`, "latin1");
}

/** Rimette in ordine i pezzi di una pagina. Il riconoscimento li dà per colonna, e una tabella diventerebbe un elenco di nomi seguito da un elenco di numeri.
 *  Una riga con più pezzi corti è una riga di tabella: si riscrive con " | ". Due o più pezzi lunghi affiancati sono colonne di testo: si leggono una alla volta. */
export function impagina(f: Foglio): string {
  // Pagina un po' storta: si raddrizzano i centri, altrimenti le celle di una stessa riga finirebbero su righe diverse.
  const a = Math.abs(f.angolo) > 20 ? 0 : -f.angolo * Math.PI / 180, cx = f.w / 2, cy = f.h / 2, pp = f.pezzi.map(p => { const mx = p.x + p.w / 2 - cx, my = p.y + p.h / 2 - cy, alto = Math.max(4, p.h - Math.abs(Math.sin(a)) * p.w); return { ...p, m: cy + mx * Math.sin(a) + my * Math.cos(a), h: alto, f: p.x + p.w }; }).sort((x, y) => x.m - y.m);
  const righe: (typeof pp)[] = []; for (const p of pp) { const r = righe.at(-1), media = r && r.reduce((s, x) => s + x.m, 0) / r.length; if (r && p.m - media! < Math.min(p.h, r[0].h) * .55 && !r.some(x => Math.min(x.f, p.f) - Math.max(x.x, p.x) > 4)) r.push(p); else righe.push([p]); }
  for (const r of righe) r.sort((x, y) => x.x - y.x); const parole = (t: string) => t.split(" ").length, out: string[] = []; let fine = 0;
  const scrivi = (t: string, p: { m: number; h: number }) => { if (fine && p.m - fine > p.h * 2.2) out.push(""); out.push(t); fine = p.m; };
  for (let i = 0; i < righe.length;) {
    // Colonne: righe di fila in cui i pezzi sono frasi, non celle. Una riga sola non basta per dirlo.
    let j = i, frasi = 0, affiancate = 0; const taglio = righe[i].length === 2 ? (righe[i][0].f + righe[i][1].x) / 2 : 0;
    if (taglio) for (; j < righe.length && righe[j].every(p => p.f <= taglio + 6 || p.x >= taglio - 6); j++) { if (righe[j].length > 2) break; if (righe[j].length === 2) { affiancate++; frasi += (parole(righe[j][0].t) + parole(righe[j][1].t)) / 2; } }
    if (affiancate >= 4 && frasi / affiancate >= 3.5) { const blocco = righe.slice(i, j).flat(); for (const lato of [blocco.filter(p => p.f <= taglio + 6), blocco.filter(p => p.f > taglio + 6)]) { fine = 0; if (out.length && lato.length) out.push(""); for (const p of lato) scrivi(p.t, p); } fine = Math.max(...blocco.map(p => p.m)); i = j; continue; }
    scrivi(righe[i].map(p => p.t).join(" | "), righe[i][0]); i++;
  }
  return out.join("\n").trim();
}
