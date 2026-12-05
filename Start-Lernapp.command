#!/bin/bash
set -e
cd "$(dirname "$0")"

echo "Pruefe laufende Lernapp-Instanzen auf Ports 4330-4334..."
for p in 4330 4331 4332 4333 4334; do
  PIDS=$(lsof -ti tcp:$p -sTCP:LISTEN 2>/dev/null || true)
  if [ -n "$PIDS" ]; then
    kill -9 $PIDS 2>/dev/null || true
  fi
done

if [ ! -d "node_modules" ]; then
  echo "Installiere Abhaengigkeiten..."
  npm install
fi

if [ ! -f "dist/web/app.js" ]; then
  echo "Baue Frontend..."
  npm run build
fi

export LERNAPP_OPEN_APP=1
exec node src/server/index.ts
