#!/bin/bash
# Erstellt eine echte native macOS-App (/Applications/KI-Hub.app oder ~/Applications/KI-Hub.app)
# fuer Spotlight, Launchpad und Dock – ohne sichtbares Terminal-Fenster!
set -e

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT_DIR"

if [ ! -d "node_modules" ]; then
  echo "[KI-Hub] Installiere Abhaengigkeiten..."
  npm install
fi

if [ ! -f "assets/icon.png" ]; then
  node scripts/generate-icons.mjs
fi

if [ ! -f "dist/web/index.html" ]; then
  echo "[KI-Hub] Baue Frontend..."
  npm run build
fi

TARGET_APPS="/Applications"
if [ ! -w "$TARGET_APPS" ]; then
  TARGET_APPS="$HOME/Applications"
  mkdir -p "$TARGET_APPS"
fi

APP_BUNDLE="$TARGET_APPS/KI-Hub.app"
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"

# Generate native macOS .icns from assets/icon.png using built-in sips + iconutil
ICONSET_DIR="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$ICONSET_DIR"
for sz in 16 32 64 128 256 512; do
  sips -z $sz $sz "$ROOT_DIR/assets/icon.png" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null 2>&1 || true
done
iconutil -c icns "$ICONSET_DIR" -o "$APP_BUNDLE/Contents/Resources/AppIcon.icns" 2>/dev/null || cp "$ROOT_DIR/assets/icon.png" "$APP_BUNDLE/Contents/Resources/AppIcon.png"

cat > "$APP_BUNDLE/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>KI-Hub</string>
  <key>CFBundleDisplayName</key>
  <string>KI-Hub</string>
  <key>CFBundleIdentifier</key>
  <string>de.calvin.kihub</string>
  <key>CFBundleVersion</key>
  <string>3.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>3.0.0</string>
  <key>CFBundleExecutable</key>
  <string>KI-Hub</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>LSUIElement</key>
  <false/>
</dict>
</plist>
EOF

cat > "$APP_BUNDLE/Contents/MacOS/KI-Hub" <<EOF
#!/bin/bash
export PATH="/opt/homebrew/bin:/usr/local/bin:\$HOME/.nvm/versions/node/\$(ls "\$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:\$PATH"
cd "$ROOT_DIR"
exec node "$ROOT_DIR/scripts/app-launcher.mjs"
EOF
chmod +x "$APP_BUNDLE/Contents/MacOS/KI-Hub"

echo ""
echo "[OK] Native macOS-App installiert: $APP_BUNDLE"
echo "Du kannst 'KI-Hub' jetzt per Spotlight (Cmd+Leertaste), Launchpad oder Dock starten!"
