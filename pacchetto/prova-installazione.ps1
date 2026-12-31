# Prova l'installazione su un computer pulito, senza Node: prova-installazione.ps1 INSTALLAZIONE CARTELLA_FOTO [INSTALLAZIONE_PRECEDENTE]
# Con la terza, prima mette quella e ci crea una chat: poi quella nuova si installa sopra, come fa chi aggiorna.
# Da non usare dove Vertex si usa davvero: apre e toglie quello installato.
param([Parameter(Mandatory)][string]$setup, [Parameter(Mandatory)][string]$foto, [string]$prima)
$ErrorActionPreference = 'Stop'; if (Test-Path "$env:LOCALAPPDATA\Vertex") { throw 'Qui Vertex si usa gia: questa prova lo toglierebbe.' }
$P = "$env:LOCALAPPDATA\Programs\Vertex"; $no = 0; New-Item -ItemType Directory -Force $foto | Out-Null; Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Esito($che, $bene, $nota = '') { if ($bene) { "ok  $che  $nota" } else { $script:no++; "NO  $che  $nota" } }
function Fotografa($nome) { try { $r = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $b = New-Object Drawing.Bitmap $r.Width, $r.Height; $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(0, 0, 0, 0, $b.Size); $b.Save("$foto\$nome.png") } catch { "    foto non riuscita: $($_.Exception.Message)" } }
function Stato { try { (Invoke-WebRequest 'http://127.0.0.1:47800/api/state' -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json } catch { $null } }
function Aspetta($secondi, $cosa) { $t = [Diagnostics.Stopwatch]::StartNew(); while ($t.Elapsed.TotalSeconds -lt $secondi) { $x = & $cosa; if ($x) { return [math]::Round($t.Elapsed.TotalSeconds, 1) }; Start-Sleep -Milliseconds 200 }; return $null }
function Nostri { Get-Process node, Vertex, llama-server -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$P*" } }

$env:PATH = "$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0"; Esito 'qui Node non si trova' (-not (Get-Command node -ErrorAction SilentlyContinue))
"    $((Get-CimInstance Win32_OperatingSystem).Caption), lingua $((Get-Culture).Name)"
if ($prima) {
$e = (Start-Process $prima '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru).ExitCode; $v = Start-Process "$P\Vertex.exe" -PassThru; [void](Aspetta 90 { Stato }); $vecchia = (Stato).version
$chat = (Invoke-WebRequest 'http://127.0.0.1:47800/api/chats' -Method Post -Body '{}' -ContentType 'application/json' -Headers @{ 'x-vertex' = '1' } -UseBasicParsing).Content | ConvertFrom-Json
Esito 'versione precedente installata, con una chat' ($e -eq 0 -and $vecchia -and $chat.id) "$vecchia"; Start-Sleep 4; [void]$v.CloseMainWindow(); [void](Aspetta 25 { $v.HasExited -and -not (Nostri) })
}
$t = [Diagnostics.Stopwatch]::StartNew(); $e = (Start-Process $setup '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru).ExitCode; Esito 'si installa' ($e -eq 0 -and (Test-Path "$P\Vertex.exe") -and (Test-Path "$P\programma\node\node.exe")) "esito $e, $([int]$t.Elapsed.TotalSeconds) s"
Esito 'icona sul desktop e nel menu' ((Test-Path "$([Environment]::GetFolderPath('Desktop'))\Vertex.lnk") -and (Test-Path "$([Environment]::GetFolderPath('Programs'))\Vertex.lnk"))

$v = Start-Process "$P\Vertex.exe" -PassThru; $s = Aspetta 90 { Stato }; $st = Stato; Esito 'si apre' ($st.app -eq 'vertex') "$s s, versione $($st.version), lingua $($st.lingua)"; Start-Sleep 6; Fotografa '1-finestra'
if ($prima) {
$c = (Invoke-WebRequest "http://127.0.0.1:47800/api/chats/$($chat.id)" -Headers @{ 'x-vertex' = '1' } -UseBasicParsing).Content | ConvertFrom-Json; Esito 'aggiornata, e la chat di prima si ritrova' ($st.version -ne $vecchia -and $c) "da $vecchia a $($st.version)"
$m = @(Get-ChildItem "$P\programma\motore\pronto\vertex-*" -Directory | ForEach-Object Name); Esito 'resta solo il motore nuovo' ($m.Count -eq 1) ($m -join ', ')
}
Esito 'usa il Node suo' (@(Nostri | Where-Object Name -eq 'node').Count -eq 1); Esito 'la pagina sta nella sua finestra' ([bool](Get-Process msedgewebview2 -ErrorAction SilentlyContinue))
[void]$v.CloseMainWindow(); Esito 'chiudendo la finestra si chiude tutto' ($null -ne (Aspetta 25 { $v.HasExited -and -not (Nostri) }))

# WebView2 si toglie davvero: la variabile che dovrebbe nasconderlo (WEBVIEW2_BROWSER_EXECUTABLE_FOLDER) con una cartella che non esiste viene ignorata. Solo sulle macchine di GitHub, che poi si buttano.
if ($env:GITHUB_ACTIONS) {
Get-Process msedgewebview2, msedge -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2; Rename-Item "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView" 'EdgeWebView-via'
foreach ($k in 'Clients', 'ClientState') { foreach ($d in 'HKLM:\SOFTWARE\WOW6432Node', 'HKLM:\SOFTWARE', 'HKCU:\SOFTWARE') { Remove-Item "$d\Microsoft\EdgeUpdate\$k\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" -Recurse -Force -ErrorAction SilentlyContinue } }
$v = Start-Process "$P\Vertex.exe" -PassThru; $s = Aspetta 60 { Stato }; Start-Sleep 8; Fotografa '2-senza-webview2'; Esito 'senza WebView2 apre il browser e resta acceso' ($null -ne $s -and -not $v.HasExited -and [bool](Get-Process msedge, chrome, firefox -ErrorAction SilentlyContinue) -and -not (Get-Process msedgewebview2 -ErrorAction SilentlyContinue)) "$s s"
[void]$v.CloseMainWindow(); Esito 'e si chiude anche cosi' ($null -ne (Aspetta 25 { $v.HasExited -and -not (Nostri) }))
}

$r = & "$env:SystemRoot\System32\cmd.exe" /d /c "`"$P\programma\vertex.cmd`" controlla"; Esito 'il comando nel terminale risponde' (($r -join "`n") -match '^Vertex \d+\.\d+\.\d+ \(') ($r | Select-Object -First 1)
$e = (Start-Process "$P\unins000.exe" '/VERYSILENT', '/SUPPRESSMSGBOXES' -Wait -PassThru).ExitCode; [void](Aspetta 20 { -not (Test-Path "$P\Vertex.exe") }); Esito 'si toglie' (-not (Test-Path "$P\programma") -and -not (Test-Path "$([Environment]::GetFolderPath('Desktop'))\Vertex.lnk")) "esito $e"
Esito 'i dati restano, se nessuno chiede di cancellarli' (Test-Path "$env:LOCALAPPDATA\Vertex\vertex.db"); "`n$no non riuscite"; exit $no
