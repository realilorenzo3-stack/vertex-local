@echo off
rem Interfaccia nel terminale. Trascina una cartella su questo file per lavorarci.
setlocal
rem Il pacchetto porta con se' Node. In una copia presa da GitHub si usa quello installato.
if not exist "%~dp0bin\vertex.js" echo Prima estrai tutta la cartella dallo zip: tasto destro, Estrai tutto. & echo First extract the whole folder from the zip: right-click, then Extract All. & pause & exit /b 1
set "NODO=%~dp0node\node.exe"
if exist "%NODO%" (set "PATH=%PATH%;%~dp0node") else (set "NODO=node" & where node >nul 2>nul || goto sorgente)
"%NODO%" "%~dp0bin\vertex.js" chat %*
if errorlevel 1 pause
exit /b

:sorgente
rem Chi arriva qui di solito ha preso il codice da GitHub credendo che fosse il programma: prima gli si dice dov'e' quello pronto.
echo Questa e' la copia del codice sorgente, non il programma pronto.
echo Il programma pronto ha gia' tutto dentro, motore compreso. Si scarica da:
echo   https://github.com/realilorenzo3-stack/vertex-local/releases
echo Per usare lo stesso il codice sorgente serve Node.js 24 o successivo: https://nodejs.org
echo.
echo This is the source code, not the ready-made program.
echo The ready-made program has everything inside, engine included. Get it from:
echo   https://github.com/realilorenzo3-stack/vertex-local/releases
echo To run the source code anyway you need Node.js 24 or later: https://nodejs.org
pause
exit /b 1
