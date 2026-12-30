@echo off
rem Interfaccia nel terminale. Trascina una cartella su questo file per lavorarci.
setlocal
rem Il pacchetto porta con se' Node. In una copia presa da GitHub si usa quello installato.
if not exist "%~dp0bin\vertex.js" echo Prima estrai tutta la cartella dallo zip: tasto destro, Estrai tutto. & echo First extract the whole folder from the zip: right-click, then Extract All. & pause & exit /b 1
set "NODO=%~dp0node\node.exe"
if exist "%NODO%" (set "PATH=%PATH%;%~dp0node") else (set "NODO=node" & where node >nul 2>nul || (echo Manca Node.js 24 o successivo: scaricalo da https://nodejs.org e riprova. & echo Node.js 24 or later is missing: download it from https://nodejs.org and try again. & pause & exit /b 1))
"%NODO%" "%~dp0bin\vertex.js" chat %*
if errorlevel 1 pause
