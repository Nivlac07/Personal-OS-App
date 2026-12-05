# macOS Installation (KI-Hub / Lernapp)

Die App läuft nativ auf **macOS (Apple Silicon & Intel)** – inkl. 1:1 T3 Code, Finder-Ordnerdialogen, Internetsperre, On-Demand Ollama, Sprachsteuerung und 2-Wege-Anki-Sync.

## Voraussetzungen auf dem Mac

1. **Node.js (v22.18+ / v24 / v26)** (für native TypeScript-Ausführung):
   ```bash
   brew install node
   node -v
   ```
2. **T3 Code für macOS** installieren (damit das `t3` CLI unter `~/.t3/bin/t3` verfügbar ist).
3. Optional für lokale Modelle: **Ollama für macOS** (`brew install --cask ollama`).
4. Optional für Anki-Account-Sync: **Anki Desktop** (mit deinem AnkiWeb-Account eingeloggt) + Add-on **AnkiConnect** (Code `2055492159`).

## Installation & Start

```bash
git clone <DEIN-REPO-URL> lernapp
cd lernapp
npm install
npm run build
chmod +x Start-Lernapp.command
```

Danach kannst du jederzeit einfach **`Start-Lernapp.command`** im Finder doppelklicken (oder `./Start-Lernapp.command` im Terminal ausführen).

## Sync zwischen Windows-PC und Mac (z. B. über Nextcloud)

1. Öffne in der App **Einstellungen → Speicherorte**.
2. Setze **App-Daten (Bereiche, Aufgaben)** und/oder **Anki-Speicherort** auf einen gemeinsamen **Nextcloud-Ordner** (auf Windows z. B. `C:\Users\login\Nextcloud\Lernapp-Daten`, auf Mac `~/Nextcloud/Lernapp-Daten`).
3. Wähle beim ersten Einrichten am Mac **„Daten aus Zielordner laden“**, dann übernimmt der Mac sofort deine Aufgaben & Anki-Karten.
4. **Wichtig:** Lass den **T3 Code Datenordner (`t3-home`)** lokal auf dem jeweiligen Gerät (nicht in Nextcloud legen, da SQLite-Datenbanken keine Cloud-Datei-Synchronisation mögen).
