#!/bin/bash
# Crea Vertex.app e l'immagine disco da distribuire: dentro ci sono Node, il motore già compilato e l'interfaccia. Chi la riceve non installa altro.
# Prima serve il motore (motore/macos/compila.sh). Uso: motore/macos/app/crea.sh [CARTELLA DI USCITA]
# Con un account sviluppatore Apple:  FIRMA="Developer ID Application: Nome (CODICE)" NOTARIZZA=profilo motore/macos/app/crea.sh
#   (il profilo si crea una volta con  xcrun notarytool store-credentials). Senza, la firma è locale e macOS chiede conferma alla prima apertura.
set -euo pipefail
QUI="$(cd "$(dirname "$0")" && pwd)"; P="$(cd "$QUI/../../.." && pwd)"; DATI="$HOME/Library/Application Support"; FUORI="${1:-$DATI/VertexLab/app}"
NODE=v24.24.0; NODE_SHA=a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
V="$(sed -n 's/.*"version": "\(.*\)".*/\1/p' "$P/package.json" | head -1)"; MOTORE="$(ls -d "$DATI/Vertex/engine"/vertex-* 2>/dev/null | sort -t- -k2 -V | tail -1)"
[ -n "$MOTORE" ] || { echo "Manca il motore: prima  motore/macos/compila.sh"; exit 1; }
[ -d "$P/node_modules" ] || { echo "Mancano le librerie: prima  npm install"; exit 1; }
mkdir -p "$FUORI"; cd "$FUORI"; A="$FUORI/Vertex.app"; R="$A/Contents/Resources"
if [ ! -x "node-$NODE/bin/node" ]; then
  curl -fL --progress-bar -o node.tar.gz "https://nodejs.org/dist/$NODE/node-$NODE-darwin-arm64.tar.gz"
  echo "$NODE_SHA  node.tar.gz" | shasum -a 256 -c - >/dev/null || { rm node.tar.gz; echo "Node: impronta non corrispondente"; exit 1; }
  mkdir -p "node-$NODE"; tar -xzf node.tar.gz -C "node-$NODE" --strip-components 1; rm node.tar.gz
fi
rm -rf "$A"; mkdir -p "$A/Contents/MacOS" "$R/node" "$R/vertex/motore/pronto"
cp "node-$NODE/bin/node" "$R/node/node"; cp "node-$NODE/LICENSE" "$R/node/LICENSE"
cp -R "$P/bin" "$P/src" "$P/ui" "$P/package.json" "$R/vertex/"; cp -R "$MOTORE" "$R/vertex/motore/pronto/"; cp "$P/motore/misura.mjs" "$R/vertex/motore/"; cp "$P/LICENSE" "$R/vertex/"
# I motori compilati prima della 0.8.1 contengono i percorsi di chi li ha compilati, e con quelli il nome del suo account: qui diventa "xxxxx", della stessa lunghezza.
IO="$(id -un)"; find "$R/vertex/motore/pronto" -type f -print0 | IO="$IO" LC_ALL=C xargs -0 perl -0777 -pi -e 's{((?:Users|home)/)\Q$ENV{IO}\E(?![A-Za-z0-9])}{$1 . "x" x length($ENV{IO})}gie'
# @napi-rs è la parte facoltativa di pdfjs, che disegna le pagine: Vertex legge solo il testo.
rsync -a --exclude @napi-rs --exclude @types --exclude .bin --exclude .package-lock.json --exclude '*.map' "$P/node_modules" "$R/vertex/"
find "$A" -name .DS_Store -delete
# Le licenze di tutto ciò che l'app contiene.
licenza() { printf '\n\n%s\n%s\n%s\n\n' "======================================================================" "$1" "======================================================================"; cat "$2"; echo; }
{ echo "Vertex è distribuito con licenza MIT: il testo è nel file LICENSE."; echo "Usa questi programmi e librerie di altri autori, ciascuno con la sua licenza."; echo "I modelli si scaricano da Hugging Face e hanno ognuno la propria licenza."
  licenza "Node.js" "$R/node/LICENSE"; licenza "llama.cpp, su cui è costruito il motore di Vertex" "$MOTORE/LICENSE"
  for d in $(sed -n '/"dependencies"/,/}/s/^ *"\([^"]*\)": "[^{]*$/\1/p' "$P/package.json"); do licenza "$d" "$P/node_modules/$d/LICENSE"; done; } > "$R/vertex/LICENZE.txt"
clang -fobjc-arc -arch arm64 -mmacosx-version-min=14.5 -Os -framework Cocoa -framework WebKit -o "$A/Contents/MacOS/Vertex" "$QUI/Vertex.m"
# Icona: il disegno dell'interfaccia, che ha già il suo fondo arrotondato, con i margini e alle misure che chiede macOS.
I="$FUORI/icona.iconset"; rm -rf "$I"; mkdir "$I"; sed -e 's|<svg [^>]*>|<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><g transform="translate(100 100) scale(25.75)">|' -e 's|</svg>|</g></svg>|' "$P/ui/icon.svg" > icona.svg
sips -s format png icona.svg --out icona.png >/dev/null
for d in 16 32 128 256 512; do sips -z $d $d icona.png --out "$I/icon_${d}x$d.png" >/dev/null; sips -z $((d * 2)) $((d * 2)) icona.png --out "$I/icon_${d}x$d@2x.png" >/dev/null; done
iconutil -c icns "$I" -o "$R/Vertex.icns"; rm -rf "$I" icona.svg icona.png
cat > "$A/Contents/Info.plist" <<X
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>app.vertex.mac</string>
  <key>CFBundleName</key><string>Vertex</string>
  <key>CFBundleDisplayName</key><string>Vertex</string>
  <key>CFBundleExecutable</key><string>Vertex</string>
  <key>CFBundleIconFile</key><string>Vertex</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleShortVersionString</key><string>$V</string>
  <key>CFBundleVersion</key><string>$V</string>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>LSMinimumSystemVersion</key><string>14.5</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>NSDesktopFolderUsageDescription</key><string>Per lavorare sui file della cartella che scegli.</string>
  <key>NSDocumentsFolderUsageDescription</key><string>Per lavorare sui file della cartella che scegli.</string>
  <key>NSDownloadsFolderUsageDescription</key><string>Per lavorare sui file della cartella che scegli.</string>
  <key>NSRemovableVolumesUsageDescription</key><string>Per lavorare sui file della cartella che scegli.</string>
</dict></plist>
X
# Le domande di macOS sui permessi, nelle due lingue. Con queste cartelle anche le voci che il sistema aggiunge ai menu seguono la lingua del Mac.
lingue() { mkdir -p "$R/$1.lproj"; for k in Desktop Documents Downloads; do echo "NS${k}FolderUsageDescription = \"$2\";"; done > "$R/$1.lproj/InfoPlist.strings"; echo "NSRemovableVolumesUsageDescription = \"$2\";" >> "$R/$1.lproj/InfoPlist.strings"; }
lingue it "Per lavorare sui file della cartella che scegli."; lingue en "To work on the files of the folder you choose."
# Firma: prima ogni programma e libreria, poi l'app intera.
F="${FIRMA:--}"; OPZ=(--force -s "$F"); [ "$F" = - ] || OPZ+=(--timestamp -o runtime); [ "${INDURITA:-}" = 1 ] && OPZ+=(-o runtime)
find "$R" -type f \( -name '*.dylib' -o -name '*.node' -o -perm +111 \) -print0 | while IFS= read -r -d '' f; do if file -b "$f" | grep -q Mach-O; then codesign "${OPZ[@]}" --entitlements "$QUI/permessi.plist" "$f" 2>/dev/null; fi; done
codesign "${OPZ[@]}" --entitlements "$QUI/permessi.plist" "$A" 2>/dev/null; codesign --verify --deep --strict "$A"
if otool -L "$R/node/node" "$R"/vertex/motore/pronto/*/{llama-server,*.dylib} | grep -q /opt/homebrew; then echo "Attenzione: qualcosa usa Homebrew"; exit 1; fi
if grep -r -a -l -i -E "(Users|home)/$IO([^A-Za-z0-9]|$)" "$A"; then echo "Nell'app resta il nome dell'utente di questo computer: vedi i file qui sopra"; exit 1; fi
D="$FUORI/Vertex-$V-mac.dmg"; T="$(mktemp -d)"; cp -R "$A" "$T/"; cp "$P/LICENSE" "$T/License.txt"; ln -s /Applications "$T/Applications"; [ "$F" != - ] || cp "$QUI/Prima apertura.txt" "$T/Read me first - Prima apertura.txt"; rm -f "$D"; hdiutil create -quiet -volname Vertex -srcfolder "$T" -format ULFO "$D"; rm -rf "$T"
if [ "$F" != - ]; then codesign --force --timestamp -s "$F" "$D"; if [ -n "${NOTARIZZA:-}" ]; then xcrun notarytool submit "$D" --keychain-profile "$NOTARIZZA" --wait; xcrun stapler staple "$D"; fi; fi
echo "App:      $A ($(du -sh "$A" | cut -f1))"; echo "Immagine: $D ($(du -sh "$D" | cut -f1))"
