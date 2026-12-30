@echo off
rem Compila Vertex.exe, la finestra di Vertex. Lo chiama pacchetto\crea.mjs, che scarica anche WebView2.
rem Uso: crea.cmd CARTELLA_DI_WEBVIEW2 CARTELLA_DI_USCITA VERSIONE      Serve Visual Studio Build Tools 2022 (C++), lo stesso del motore.
setlocal
set "WV=%~1"
set "FUORI=%~2"
set "VER=%~3"
if "%VER%"=="" echo Uso: crea.cmd CARTELLA_DI_WEBVIEW2 CARTELLA_DI_USCITA VERSIONE & exit /b 2
set "VCV=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if not exist "%VCV%" echo Manca Visual Studio Build Tools 2022 & exit /b 1
call "%VCV%" >nul 2>nul || exit /b 1
if not exist "%FUORI%" mkdir "%FUORI%"
cd /d "%~dp0"
rc /nologo /d NUMERI=%VER:.=,%,0 /d VERSIONE=\"%VER%\" /fo "%FUORI%\Vertex.res" Vertex.rc || exit /b 1
rem /MT: tutto dentro un file solo, senza librerie di Microsoft da installare prima. /Brepro: stesso sorgente, stesso file.
cl /nologo /utf-8 /std:c++17 /O1 /MT /W4 /EHsc /GS /guard:cf /Brepro /DUNICODE /D_UNICODE /D_WIN32_WINNT=0x0A00 /I"%WV%\build\native\include" /Fo"%FUORI%\Vertex.obj" /Fe"%FUORI%\Vertex.exe" Vertex.cpp "%FUORI%\Vertex.res" ^
  /link /SUBSYSTEM:WINDOWS /MANIFEST:NO /Brepro /guard:cf /DYNAMICBASE /HIGHENTROPYVA /CETCOMPAT "%WV%\build\native\x64\WebView2LoaderStatic.lib" user32.lib gdi32.lib shell32.lib ole32.lib advapi32.lib dwmapi.lib winhttp.lib comctl32.lib version.lib || exit /b 1
del "%FUORI%\Vertex.obj" "%FUORI%\Vertex.res"
