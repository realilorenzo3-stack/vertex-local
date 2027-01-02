#!/bin/bash
# Compila il motore di Vertex per Mac: scarica llama.cpp b13718, applica la nostra modifica, compila, prova e installa.
# Il risultato funziona su tutti i Mac con processore Apple, da M1 in su, con macOS 13.5 o successivo, e non dipende da Homebrew.
# Servono gli strumenti di Apple (xcode-select --install) e "brew install cmake ninja". Uso: motore/macos/compila.sh [NUMERO]
# SENZA_PROVE=1 salta le prove sulla scheda: serve solo sui computer di GitHub, che ne hanno una virtuale. PIANO=1 usa due core soli: più lento, ma un portatile senza ventola non arriva a 95 gradi.
set -euo pipefail
QUI="$(cd "$(dirname "$0")" && pwd)"; DATI="$HOME/Library/Application Support"; V=b13718; N="${1:-7}"
LAB="$DATI/VertexLab/motore-$N"; DOVE="$DATI/Vertex/engine/vertex-$N"
for c in git cmake ninja clang; do command -v $c >/dev/null || { echo "Manca $c: vedi le istruzioni in $QUI/LEGGIMI.md"; exit 1; }; done
[ -e "$DOVE" ] && { echo "Esiste già $DOVE: scegli un altro numero, per esempio  motore/macos/compila.sh $((N + 1))"; exit 1; }
# Una cartella rimasta da una compilazione con un'altra versione della modifica farebbe provare e installare il motore vecchio.
MODIFICA="$V $(shasum -a 256 "$QUI/vertex.patch" | cut -c1-12)"
if [ -d "$LAB" ] && [ "$(cat "$LAB/.vertex" 2>/dev/null)" != "$MODIFICA" ]; then echo "In $LAB ci sono sorgenti di un'altra versione: cancella quella cartella e riprova"; exit 1; fi
if [ ! -d "$LAB" ]; then git clone -q --depth 1 --branch $V https://github.com/ggml-org/llama.cpp "$LAB"; git -C "$LAB" apply "$QUI/vertex.patch"; echo "$MODIFICA" > "$LAB/.vertex"; fi
cd "$LAB"
# I programmi cercano le librerie accanto a sé, così la cartella si può spostare. OpenSSL non serve: il motore ascolta solo questo computer.
# Le istruzioni del processore sono quelle di M1, non quelle di questo Mac: i calcoli li fa la scheda grafica, quindi non si perde velocità.
# Senza PULITO nelle librerie resterebbero i percorsi di chi compila, e con quelli il nome del suo account.
PULITO="\"-ffile-prefix-map=$LAB=.\""
cmake -B build -G Ninja -DCMAKE_C_FLAGS="$PULITO" -DCMAKE_CXX_FLAGS="$PULITO" -DCMAKE_OBJC_FLAGS="$PULITO" -DCMAKE_ASM_FLAGS="$PULITO" -DCMAKE_BUILD_TYPE=Release -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON -DGGML_NATIVE=OFF -DGGML_CPU_ARM_ARCH=armv8.4-a+dotprod+fp16 \
  -DCMAKE_OSX_DEPLOYMENT_TARGET=13.5 -DCMAKE_OSX_ARCHITECTURES=arm64 -DGGML_OPENMP=OFF -DLLAMA_OPENSSL=OFF \
  -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_TESTS=ON -DCMAKE_BUILD_WITH_INSTALL_RPATH=ON -DCMAKE_INSTALL_RPATH=@loader_path > configura.log
POCHI=(); [ "${PIANO:-}" = 1 ] && POCHI=(-j 2)
nice -n 5 cmake --build build ${POCHI[@]+"${POCHI[@]}"} --target llama-server llama-fit-params llama-perplexity test-llama-archs test-backend-ops > compila.log 2>&1 || { tail -20 compila.log; exit 1; }
if [ "${SENZA_PROVE:-}" = 1 ]; then echo "Compilato, prove saltate"; else
echo "Compilato, provo"
# Una prova alla volta: usano lo stesso file temporaneo. Con Qwen4 la cache del test va ingrandita, altrimenti non contiene gli esperti di un token.
prova() { LLAMA_MOE_CACHE_DIRECT_IO=1 VERTEX_TEST_TUTTI=1 VERTEX_TEST_CACHE=$2 VERTEX_TEST_UB=$3 build/bin/test-llama-archs -a "$1" -v 5 > "prova-$1-$3.log" 2>&1 || { echo "Le prove di $1 non passano: vedi $LAB/prova-$1-$3.log"; exit 1; }
  grep -q "$4" "prova-$1-$3.log" || { echo "Nelle prove di $1 manca \"$4\": vedi $LAB/prova-$1-$3.log"; exit 1; }; }
prova deepseek2 1 2 "Vertex: gli esperti si leggono"
prova inkling2_loop 1 2 "Summary"
prova qwen4exp 8 2 "letti in anticipo"
prova qwen4exp 20 8 "letti in anticipo"
# Il motore serve qualsiasi modello a esperti: due strutture comuni e una ibrida, senza parti scritte apposta.
prova qwen3moe 8 2 "direttamente nella memoria"
prova glm4moe 8 2 "direttamente nella memoria"
prova granitehybrid 8 2 "Summary"
# I calcoli scritti per Inkling, a confronto con il processore: attenzione con le posizioni relative e prodotto esterno. Poi gli esperti in tutti i formati. Dal 6 anche le matrici: da M3 in poi, fino a 4 token, le calcolano i nuclei nostri, e i due calcoli nuovi: la convoluzione di Qwen4 in un colpo solo e la scelta delle parole con la copia a 2 bit. Dal 7 anche l'attenzione: le teste che condividono la memoria della chat la leggono insieme, tutta (Gemma, Inkling) o solo nelle righe scelte (Qwen4).
calcolo() { build/bin/test-backend-ops -b MTL0 "$@" > "prova-$2.log" 2>&1 || { echo "Il calcolo $2 non passa: vedi $LAB/prova-$2.log"; exit 1; }; }
calcolo -o FLASH_ATTN_EXT -p n_bins; calcolo -o FLASH_ATTN_EXT -p 'hsk=(512|256|128),hsv=(512|256|128),nh=(1|2|8),nr23=\[(16|8|2|3),1\],kv=(544|3328|4096)'; calcolo -o OUT_PROD; calcolo -o MUL_MAT_ID; calcolo -o MUL_MAT; calcolo -o VERTEX_CONV; calcolo -o VERTEX_VAGLIO
fi
mkdir -p "$DOVE"; cp -R build/bin/llama-server build/bin/llama-fit-params build/bin/llama-perplexity build/bin/*.dylib LICENSE "$DOVE/"
# Da dove viene questo motore: lo legge anche la diagnosi di Vertex.
echo "motore $N, llama.cpp $V, modifica $(shasum -a 256 "$QUI/vertex.patch" | cut -c1-12)$([ "${SENZA_PROVE:-}" = 1 ] && echo ", senza prove sulla scheda")" > "$DOVE/VERSIONE"
"$DOVE/llama-server" --version 2>&1 | grep version; if otool -L "$DOVE"/llama-server "$DOVE"/*.dylib | grep -q /opt/homebrew; then echo "Attenzione: usa librerie di Homebrew"; fi
echo "Installato in $DOVE"
