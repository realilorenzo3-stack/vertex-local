@echo off
rem Ricostruisce il motore di Vertex: llama.cpp b13718 + vertex.patch. Uso: compila.cmd [cartella di lavoro] [numero di versione]
rem Servono Git, Visual Studio Build Tools 2022 (C++) e CUDA Toolkit 13.5. Senza numero prende il primo libero dal 7 in poi:
rem fino al 6 i motori si chiamavano nocciolo-N e leggevano variabili con quel nome.
rem Un motore solo per tutte le schede NVIDIA dalla GTX 16 in poi e per i processori con AVX2 (dal 2013): stessa velocita di uno fatto su misura.
rem Il primo giro richiede circa 18 minuti.
setlocal
set "QUI=%~dp0"
set "LAVORO=%~1"
if "%LAVORO%"=="" set "LAVORO=%LOCALAPPDATA%\Vertex\costruzione"
set "NUM=%~2"
if not "%NUM%"=="" goto scelto
set "NUM=6"
:prossimo
set /a NUM+=1
if exist "%LOCALAPPDATA%\Vertex\engine\vertex-%NUM%" goto prossimo
:scelto
set "FUORI=%LOCALAPPDATA%\Vertex\engine\vertex-%NUM%"
if exist "%FUORI%" echo Esiste gia' %FUORI%: scegli un altro numero di versione & exit /b 1
set "VS=C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools"
set "CUDA_PATH=C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA\v13.5"
if not exist "%VS%\VC\Auxiliary\Build\vcvars64.bat" echo Manca Visual Studio Build Tools 2022 & exit /b 1
if not exist "%CUDA_PATH%\bin\nvcc.exe" echo Manca CUDA Toolkit 13.5 & exit /b 1
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul
set "PATH=%CUDA_PATH%\bin\x64;%CUDA_PATH%\bin;%VS%\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin;%VS%\Common7\IDE\CommonExtensions\Microsoft\CMake\Ninja;%PATH%"
if not exist "%LAVORO%\llama.cpp\.git" (
  git -c core.autocrlf=false clone -q -c advice.detachedHead=false --depth 1 --branch b13718 https://github.com/ggml-org/llama.cpp "%LAVORO%\llama.cpp" || exit /b 1
)
rem Anche se la cartella c'era gia': potrebbe avere la modifica di una versione precedente.
git -C "%LAVORO%\llama.cpp" -c core.autocrlf=false reset -q --hard || exit /b 1
git -C "%LAVORO%\llama.cpp" clean -fdq || exit /b 1
git -C "%LAVORO%\llama.cpp" -c core.autocrlf=false apply --whitespace=nowarn "%QUI%vertex.patch" || exit /b 1
rem Le architetture delle schede: 75 = GTX 16 e RTX 20, 86 = RTX 30, 89 = RTX 40, 120 = RTX 50. NATIVE=OFF: niente istruzioni che ha solo questo processore.
cmake -S "%LAVORO%\llama.cpp" -B "%LAVORO%\build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON "-DCMAKE_CUDA_ARCHITECTURES=75-real;86-real;89-real;120-real" -DGGML_NATIVE=OFF -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON -DGGML_BMI2=ON -DGGML_BACKEND_DL=OFF -DBUILD_SHARED_LIBS=OFF -DLLAMA_CURL=OFF -DLLAMA_BUILD_TESTS=ON -DLLAMA_BUILD_EXAMPLES=OFF || exit /b 1
if "%PROCESSI%"=="" set "PROCESSI=%NUMBER_OF_PROCESSORS%"
cmake --build "%LAVORO%\build" --target llama-server test-moe-cache-ops -j %PROCESSI% || exit /b 1
"%LAVORO%\build\bin\test-moe-cache-ops.exe" || exit /b 1
rem Prima in una cartella provvisoria: Vertex potrebbe avviarsi a meta' della copia.
set "TMPM=%FUORI%.tmp"
if exist "%TMPM%" rmdir /s /q "%TMPM%"
mkdir "%TMPM%" || exit /b 1
copy /y "%LAVORO%\build\bin\llama-server.exe" "%TMPM%" >nul || exit /b 1
copy /y "%CUDA_PATH%\bin\x64\cublas64_13.dll" "%TMPM%" >nul || exit /b 1
copy /y "%CUDA_PATH%\bin\x64\cublasLt64_13.dll" "%TMPM%" >nul || exit /b 1
copy /y "%LAVORO%\llama.cpp\LICENSE" "%TMPM%\LICENSE-llama.cpp.txt" >nul
move "%TMPM%" "%FUORI%" >nul || exit /b 1
echo Motore pronto in %FUORI%
