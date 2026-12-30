#!/bin/bash
# Doppio clic per avviare Vertex nel terminale su Mac.
cd "$(dirname "$0")" || exit 1
# Il pacchetto porta con sé Node. In una copia presa da GitHub si usa quello installato.
if [ -x node/bin/node ]; then NODO="$PWD/node/bin/node"; export PATH="$PATH:$PWD/node/bin"
elif command -v node >/dev/null; then NODO=node
else echo "Manca Node.js 24 o successivo: scaricalo da https://nodejs.org e riprova."; echo "Node.js 24 or later is missing: download it from https://nodejs.org and try again."; read -r -p "Invio per chiudere / Enter to close"; exit 1; fi
exec "$NODO" bin/vertex.js chat "$@"
