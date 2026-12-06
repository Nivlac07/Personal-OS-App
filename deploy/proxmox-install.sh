#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# KI-Hub — Zentrale T3 Code Einheit für Proxmox LXC (Debian 12 / Ubuntu 24.04)
# ==============================================================================
# Installiert Node.js 24 LTS, T3 Code CLI, baut die KI-Hub Bridge und richtet
# einen systemd-Dienst ein, der T3 Code (Port 4331) + KI-Hub Bridge (Port 4330)
# dauerhaft im Hintergrund betreibt.
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${APP_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
ENV_DIR="/etc/ki-hub"
ENV_FILE="$ENV_DIR/env"
SERVICE_FILE="/etc/systemd/system/ki-hub-server.service"

LERNAPP_PORT="${LERNAPP_PORT:-4330}"
LERNAPP_HOST="${LERNAPP_HOST:-0.0.0.0}"
T3_HOST="${T3_HOST:-0.0.0.0}"
LERNAPP_BRIDGE_ONLY="${LERNAPP_BRIDGE_ONLY:-1}"

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "Bitte als root im Proxmox-LXC ausführen (oder mit sudo)." >&2
  exit 1
fi

echo "==> [1/6] Systempakete prüfen & installieren..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl git ca-certificates gnupg openssl

echo "==> [2/6] Node.js 24 LTS prüfen..."
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
  if [[ "$NODE_MAJOR" -ge 22 ]]; then
    NEED_NODE=0
    echo "    Node.js $(node -v) bereits installiert."
  fi
fi
if [[ "$NEED_NODE" -eq 1 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y -qq nodejs
  echo "    Node.js $(node -v) installiert."
fi

echo "==> [3/6] Offizielle T3 Code CLI installieren..."
export PATH="$HOME/.local/bin:$HOME/.t3/bin:/usr/local/bin:$PATH"
if ! command -v t3 >/dev/null 2>&1; then
  if curl -fsSL https://t3.codes/install.sh | sh; then
    echo "    T3 Code CLI über offizielles Install-Skript installiert."
  else
    echo "    Fallback: Installiere T3 Code CLI via npm..."
    npm install -g t3@latest
  fi
fi

T3_BIN="$(command -v t3 || true)"
if [[ -z "$T3_BIN" ]]; then
  for cand in "$HOME/.local/bin/t3" "$HOME/.t3/bin/t3" "/usr/local/bin/t3"; do
    if [[ -x "$cand" ]]; then
      T3_BIN="$cand"
      break
    fi
  done
fi

if [[ -z "$T3_BIN" ]]; then
  echo "FEHLER: t3 CLI wurde nicht gefunden. Bitte manuell prüfen." >&2
  exit 1
fi

if [[ "$T3_BIN" != "/usr/local/bin/t3" && ! -e "/usr/local/bin/t3" ]]; then
  ln -sf "$T3_BIN" /usr/local/bin/t3
fi
echo "    T3 Binary: $T3_BIN"

echo "==> [4/6] KI-Hub Abhängigkeiten installieren & bauen ($APP_DIR)..."
cd "$APP_DIR"
npm install
npm run build

echo "==> [5/6] Konfiguration & Bridge-Token unter $ENV_FILE anlegen..."
mkdir -p "$ENV_DIR" /srv/nextcloud
chmod 700 "$ENV_DIR"

if [[ -f "$ENV_FILE" ]] && grep -q '^LERNAPP_STATIC_TOKEN=' "$ENV_FILE"; then
  LERNAPP_STATIC_TOKEN="$(grep '^LERNAPP_STATIC_TOKEN=' "$ENV_FILE" | head -n1 | cut -d'=' -f2-)"
  echo "    Vorhandener Bridge-Token wird weiterverwendet."
else
  LERNAPP_STATIC_TOKEN="$(openssl rand -hex 24)"
  cat > "$ENV_FILE" <<EOF
LERNAPP_HOST=$LERNAPP_HOST
LERNAPP_PORT=$LERNAPP_PORT
T3_HOST=$T3_HOST
LERNAPP_STATIC_TOKEN=$LERNAPP_STATIC_TOKEN
LERNAPP_BRIDGE_ONLY=$LERNAPP_BRIDGE_ONLY
PATH=$HOME/.local/bin:$HOME/.t3/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
EOF
  chmod 600 "$ENV_FILE"
fi

echo "==> [6/6] systemd-Service einrichten & starten..."
NODE_BIN="$(command -v node)"
cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=KI-Hub Zentrale T3 Code Einheit & Bridge
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
ExecStart=$NODE_BIN $APP_DIR/src/server/index.ts
Restart=on-failure
RestartSec=3
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable ki-hub-server.service
systemctl restart ki-hub-server.service

sleep 2
LXC_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
LXC_IP="${LXC_IP:-<LXC-IP>}"

echo ""
echo "=============================================================================="
echo "  KI-Hub Zentrale T3 Code Einheit läuft!"
echo "=============================================================================="
echo ""
echo "  Trage diese Werte in deiner KI-Hub App (PC & Laptop) unter"
echo "  Einstellungen -> T3 Code & Provider (1:1) -> Zentraler Server ein:"
echo ""
echo "    T3 Code Server URL : http://${LXC_IP}:4331"
echo "    KI-Hub Bridge URL  : http://${LXC_IP}:${LERNAPP_PORT}"
echo "    Bridge Token       : ${LERNAPP_STATIC_TOKEN}"
echo ""
echo "  Nützliche Befehle im LXC:"
echo "    Status prüfen      : systemctl status ki-hub-server"
echo "    Logs ansehen       : journalctl -u ki-hub-server -f"
echo "    Neu starten        : systemctl restart ki-hub-server"
echo ""
echo "  WICHTIG: Falls du unterwegs zugreifen willst, installiere Tailscale"
echo "  im LXC (oder nutze WireGuard/Reverse Proxy mit HTTPS) und verwende"
echo "  statt der LAN-IP einfach deine Tailscale-IP / HTTPS-Domain."
echo "=============================================================================="
