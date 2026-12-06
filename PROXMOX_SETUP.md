# Zentrale T3 Code Einheit auf Proxmox (LXC)

Mit einem schlanken **Proxmox LXC-Container** läuft T3 Code zentral 24/7 auf deinem Homeserver.
Alle deine Geräte (**PC, Laptop, später auch Smartphone**) verbinden sich mit dieser einen Instanz – damit sind **alle Chats & Threads live gespiegelt**, ohne SQLite-Konflikte über Nextcloud.

> **Wichtig:** Deine lokalen Funktionen auf PC/Laptop (App-Launcher, Voice-Diktat, lokale Dateien öffnen, Gaming-Mode, KI-Sandbox) bleiben komplett lokal auf deinem jeweiligen Gerät erhalten. Nur die **T3 Code Chat-Engine** läuft zentral im Container!

---

## 1. Neuen LXC-Container in Proxmox erstellen

Empfohlene Ressourcen (sehr genügsam):

- **Template:** Debian 12 (Bookworm) oder Ubuntu 24.04 LTS
- **Unprivileged Container:** Ja (Standard)
- **Features:** `nesting=1` aktivieren
- **CPU:** 2 vCPUs
- **RAM:** 2048 MB (4096 MB empfohlen, wenn viele Agents/CLIs parallel laufen)
- **Disk:** 16–32 GB
- **Netzwerk:** Statische LAN-IP (z. B. `192.168.178.50/24`) oder DHCP-Reservierung im Router

---

## 2. Repo klonen & Setup-Skript ausführen

In der Proxmox-Konsole des neuen LXC-Containers (als `root`):

```bash
apt update && apt install -y git curl
git clone <DEINE-GIT-REPO-URL> /opt/ki-hub
cd /opt/ki-hub
chmod +x deploy/proxmox-install.sh
./deploy/proxmox-install.sh
```

Das Skript erledigt alles automatisch:
1. Installiert **Node.js 24 LTS**
2. Installiert die offizielle **T3 Code CLI (`t3`)**
3. Baut KI-Hub und legt einen sicheren **Bridge-Token** in `/etc/ki-hub/env` an
4. Richtet den `systemd`-Dienst `ki-hub-server.service` ein (Autostart bei Reboot)
5. Gibt am Ende genau die 3 Werte aus, die du in KI-Hub einträgst:
   - **T3 Code Server URL:** `http://<LXC-IP>:4331`
   - **KI-Hub Bridge URL:** `http://<LXC-IP>:4330`
   - **Bridge Token:** `<generierter Token>`

---

## 3. Cloud-Provider einmalig im LXC anmelden

Da die KI-Agents zentral im LXC laufen, meldest du deine genutzten Cloud-CLIs **einmalig im Container** an (z. B. Claude Code, Codex, Gemini):

```bash
# Beispiel Claude Code CLI:
npm install -g @anthropic-ai/claude-code
claude login

# Beispiel OpenAI Codex CLI:
npm install -g @openai/codex
codex login
```

Alternativ kannst du Provider & API-Keys auch direkt in der KI-Hub UI über **Einstellungen → T3 Code & Provider (1:1) → „T3 Code Provider-Einstellungen öffnen“** konfigurieren – diese Einstellungen werden direkt auf dem Proxmox-Server gespeichert!

---

## 4. Ordner / Nextcloud im LXC bereitstellen (für Datei-Kontext)

Damit T3 Code im LXC deine Lern- und Projektordner lesen kann, hast du zwei saubere Wege:

### Option A: Proxmox Bind-Mount (wenn Nextcloud/NAS schon auf dem Proxmox-Host liegt)
Auf dem **Proxmox-Host** (nicht im Container):
```bash
pct set <CTID> -mp0 /pfad/auf/proxmox/nextcloud,mp=/srv/nextcloud
```

### Option B: Nextcloud Sync per `nextcloudcmd` (Timer alle 2 Minuten)
Direkt im **LXC-Container**:
```bash
apt install -y nextcloud-desktop-cmd
# Einmal testen (App-Passwort aus Nextcloud -> Sicherheit nutzen):
nextcloudcmd --non-interactive --user <USER> --password <APP_PASSWORT> /srv/nextcloud https://deine-nextcloud.tld
```
Anschließend per Cron/Systemd-Timer alle 2 Minuten synchronisieren.

> Hinweis: Auch **ohne** Nextcloud-Mount funktionieren alle Chats sofort! Das Pfad-Mapping brauchst du nur, wenn T3 Code im Container auch direkt in deinen Studien-/Projektdateien lesen oder schreiben soll.

---

## 5. PC & Laptop mit dem Proxmox-Container verbinden

Öffne **KI-Hub** auf deinem PC (und genauso auf deinem Laptop):

1. Gehe zu **Einstellungen → T3 Code & Provider (1:1)**
2. Wähle ganz oben **„Zentraler Server (Proxmox LXC / Remote)“**
3. Trage ein:
   - **Zentrale T3 Code Server URL:** `http://<LXC-IP>:4331` (oder Tailscale-URL)
   - **KI-Hub Bridge URL:** `http://<LXC-IP>:4330`
   - **Bridge Token:** `<Token aus proxmox-install.sh>`
4. *(Optional, für Datei-Zugriff)* Unter **Pfad-Mapping** hinzufügen:
   - Auf Windows-PC: `C:\Users\login\Nextcloud` → `/srv/nextcloud`
   - Auf MacBook/Laptop: `/Users/<name>/Nextcloud` → `/srv/nextcloud`
5. Klicke auf **„Verbindung testen“** → beide Häkchen grün → **„Remote-Konfiguration speichern & verbinden“**.

Fertig! Ab sofort greifen PC und Laptop auf **exakt dieselben Live-Chats** zu. Die Einstellungen werden lokal in `device-profile.json` gespeichert, sodass sich PC und Laptop niemals gegenseitig die Pfade überschreiben.

---

## 6. Sicherer Zugriff von unterwegs (Laptop in der Uni / Smartphone)

Gib Port `4330` / `4331` **niemals ungeschützt** direkt im Router frei!
Empfohlene, sichere Wege:

1. **Tailscale (am einfachsten, 2 Minuten):**
   - Im Proxmox-LXC, auf PC, Laptop & Handy installieren (`curl -fsSL https://tailscale.com/install.sh | sh && tailscale up`).
   - In KI-Hub einfach die **Tailscale-IP** (`http://100.x.y.z:4331` / `:4330`) eintragen – funktioniert automatisch zuhause **und** im Uni-WLAN, Ende-zu-Ende verschlüsselt!
2. **WireGuard VPN** über Router / Proxmox (funktioniert direkt mit deiner normalen LAN-IP).
3. **Reverse Proxy mit HTTPS** (Caddy / Nginx Proxy Manager + Authentik/BasicAuth) für spätere Mobile-PWA-Nutzung.

### Später auf dem Smartphone (Phase 4 Web-App)
Wenn du später auch die volle KI-Hub Web-UI direkt aus dem Proxmox-LXC im Handy-Browser öffnen willst, stelle in `/etc/ki-hub/env` einfach `LERNAPP_BRIDGE_ONLY=0` ein (nur über Tailscale/VPN oder Reverse Proxy mit Auth!) und starte den Dienst neu (`systemctl restart ki-hub-server`).
