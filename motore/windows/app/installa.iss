; L'installazione di Vertex per Windows. La crea pacchetto\crea.mjs, che passa:
;   VERSIONE, PROGRAMMA (la cartella del pacchetto, con Node, motore e interfaccia), FINESTRA (Vertex.exe), FUORI (dove scrivere)
; Non chiede la password di amministratore: tutto va nella cartella dell'utente. I dati (modelli, chat, impostazioni) stanno altrove, in %LOCALAPPDATA%\Vertex,
; e un aggiornamento non li tocca. Su disco: Vertex.exe, e accanto "programma", che è tutta nostra e a ogni aggiornamento si rifà da capo.

[Setup]
AppId={{7C1B5E0A-3D54-4C0B-9E52-6A0F6C2D8B17}
AppName=Vertex
AppVersion={#VERSIONE}
AppVerName=Vertex {#VERSIONE}
AppPublisher=Lorenzo Reali
AppPublisherURL=https://github.com/realilorenzo3-stack/vertex-local
AppSupportURL=https://github.com/realilorenzo3-stack/vertex-local/issues
VersionInfoVersion={#VERSIONE}
VersionInfoDescription=Vertex
SetupArchitecture=x64
MinVersion=10.0
PrivilegesRequired=lowest
DefaultDirName={autopf}\Vertex
DisableProgramGroupPage=yes
DisableReadyPage=yes
; Si accorge di Vertex aperto e chiede di chiuderlo: il nome è quello che si dà Vertex.exe.
AppMutex=VertexApp
SetupMutex=VertexInstallazione
UninstallDisplayIcon={app}\Vertex.exe
UninstallDisplayName=Vertex
Compression=lzma2/max
SolidCompression=yes
LZMAUseSeparateProcess=yes
OutputDir={#FUORI}
OutputBaseFilename=Vertex-{#VERSIONE}-windows-setup
SetupIconFile=vertex.ico
WizardStyle=modern dynamic
WizardImageFile=lato-1.png,lato-2.png
WizardImageFileDynamicDark=lato-scuro-1.png,lato-scuro-2.png
WizardSmallImageFile=segno-1.png,segno-2.png
WizardSmallImageFileDynamicDark=segno-1.png,segno-2.png
; Questa protezione serve a chi installa da amministratore. Qui passerebbe a Vertex, se lo si apre dall'ultima pagina, e gli impedirebbe di seguire le cartelle collegate.
RedirectionGuard=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "it"; MessagesFile: "compiler:Languages\Italian.isl"

[Messages]
en.FinishedLabel=Vertex is installed.%n%nThe first time, open the page Models and press Download next to the recommended model. The engine comes with it.
it.FinishedLabel=Vertex è installato.%n%nLa prima volta apri la pagina Modelli e premi Scarica accanto al modello consigliato. Insieme arriva anche il motore.
en.FinishedLabelNoIcons=Vertex is installed.%n%nThe first time, open the page Models and press Download next to the recommended model. The engine comes with it.
it.FinishedLabelNoIcons=Vertex è installato.%n%nLa prima volta apri la pagina Modelli e premi Scarica accanto al modello consigliato. Insieme arriva anche il motore.

[CustomMessages]
en.Terminale=Vertex in the terminal
it.Terminale=Vertex nel terminale
en.Dati=Do you also want to delete the chats, the settings and the downloaded models?%n%nThey take up %1 in%n%2%n%nModels you added from this PC stay where they are.
it.Dati=Vuoi eliminare anche le chat, le impostazioni e i modelli scaricati?%n%nOccupano %1 in%n%2%n%nI modelli che hai aggiunto dal tuo PC restano dove sono.
en.Aperto=Vertex is still open in another window, for example in the terminal.%n%nClose it, then press Retry.
it.Aperto=Vertex è ancora aperto in un'altra finestra, per esempio nel terminale.%n%nChiudila, poi premi Riprova.
en.Restano=Some files could not be deleted. They are in%n%1
it.Restano=Non è stato possibile eliminare alcuni file. Sono in%n%1

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"

[Files]
Source: "{#FINESTRA}"; DestDir: "{app}"; Flags: ignoreversion
; Le istruzioni nello zip parlano di estrarre e aprire vertex.cmd: qui confonderebbero.
Source: "{#PROGRAMMA}\*"; DestDir: "{app}\programma"; Excludes: "\LEGGIMI.txt,\README.txt"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Vertex"; Filename: "{app}\Vertex.exe"; AppUserModelID: "Vertex.Vertex"
Name: "{autoprograms}\{cm:Terminale}"; Filename: "{app}\programma\terminale.cmd"; WorkingDir: "{%USERPROFILE}"; IconFilename: "{app}\Vertex.exe"
Name: "{autodesktop}\Vertex"; Filename: "{app}\Vertex.exe"; AppUserModelID: "Vertex.Vertex"; Tasks: desktopicon

[Run]
Filename: "{app}\Vertex.exe"; Description: "{cm:LaunchProgram,Vertex}"; Flags: nowait postinstall skipifsilent

[Code]
{ La stessa cartella che usa il programma (src/sistema/windows.ts). }
function Dati: String; begin Result := AddBackslash(GetEnv('LOCALAPPDATA')) + 'Vertex'; end;

{ Un collegamento a un'altra cartella non è roba nostra: non si conta e non ci si entra. }
function Peso(Cartella: String): Int64;
var F: TFindRec;
begin
  Result := 0; if FindFirst(Cartella + '\*', F) then try
    repeat if (F.Name <> '.') and (F.Name <> '..') and (F.Attributes and $400 = 0) then if F.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then Result := Result + Peso(Cartella + '\' + F.Name) else Result := Result + (Int64(F.SizeHigh) shl 32) + F.SizeLow; until not FindNext(F);
  finally FindClose(F); end;
end;
function InParole(B: Int64): String; begin if B >= 1000000000 then Result := Format('%.1f GB', [B / 1000000000.0]) else Result := IntToStr(B div 1000000 + 1) + ' MB'; end;

{ Dopo la pagina dell'icona si installa subito: il pulsante deve dirlo. }
procedure CurPageChanged(Pagina: Integer); begin if Pagina = wpSelectTasks then WizardForm.NextButton.Caption := SetupMessage(msgButtonInstall); end;

{ AppMutex si accorge solo della finestra di Vertex. Chi lo usa dal terminale tiene occupato node.exe: va scoperto prima di cominciare,
  altrimenti si cancellano i file vecchi e poi ci si ferma a metà, con un Vertex che non parte più. }
function Occupato: Boolean;
var F: TFileStream; N: String;
begin
  N := ExpandConstant('{app}\programma\node\node.exe'); Result := False; if not FileExists(N) then exit;
  try F := TFileStream.Create(N, fmOpenReadWrite or fmShareExclusive); F.Free; except Result := True; end;
end;
function Libero: Boolean; begin Result := True; while Result and Occupato do Result := SuppressibleMsgBox(CustomMessage('Aperto'), mbError, MB_RETRYCANCEL, IDCANCEL) = IDRETRY; end;
function PrepareToInstall(var Riavvio: Boolean): String; begin if Libero then Result := '' else Result := CustomMessage('Aperto'); end;
function InitializeUninstall: Boolean; begin Result := Libero; end;

{ I file di una versione vecchia che nella nuova non ci sono più resterebbero lì. "programma" la crea solo questa installazione, e Vertex non ci scrive. }
procedure CurStepChanged(Passo: TSetupStep);
begin if (Passo = ssInstall) and FileExists(ExpandConstant('{app}\programma\bin\vertex.js')) then DelTree(ExpandConstant('{app}\programma'), True, True, True); end;

{ Togliendo Vertex resterebbero anche decine di GB di modelli, senza che nessuno lo dica. Si chiede, e la risposta già pronta è no. }
procedure CurUninstallStepChanged(Passo: TUninstallStep);
begin
  if (Passo <> usPostUninstall) or not DirExists(Dati) then exit;
  DelTree(Dati + '\finestra', True, True, True);
  if SuppressibleMsgBox(FmtMessage(CustomMessage('Dati'), [InParole(Peso(Dati)), Dati]), mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
    if not DelTree(Dati, True, True, True) then SuppressibleMsgBox(FmtMessage(CustomMessage('Restano'), [Dati]), mbInformation, MB_OK, IDOK);
end;
