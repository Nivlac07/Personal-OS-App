# KI-Hub / Lernapp (v2.0)

Persönliches KI-Command-Center mit **Multi-Bereich-Gerüst** (**Lernapp**, **Projekte**, beliebig viele **eigene Bereiche**), **1:1 T3 Code** (KI-Threads, Provider, lokale Ollama-Modelle & CLI-Logins), **Anki-Browser mit FSRS/SM-2-Lernmodus**, **schaltbarer KI-Internetsperre** und **durchgängiger Sprachsteuerung**.

## Starten

Einfach `Start-Lernapp.bat` doppelklicken – prüft/startet Ollama mit 32k-Kontext (`OLLAMA_CONTEXT_LENGTH=32768`), räumt alte Instanzen auf und öffnet die App im eigenen Fenster (`http://127.0.0.1:4330`).

## Architektur (Windows Smart App Control sicher)

- **KI-Hub Server (`127.0.0.1:4330`)**: Node 26 (native TypeScript-Ausführung), React 19 + Tailwind CSS v3 + KaTeX + lokaler Whisper WebGPU/WASM Worker (`esbuild-wasm`, keine unsignierten `.node`-Addons).
- **1:1 T3 Code Server (`127.0.0.1:4331`) & Embed-Proxy (`127.0.0.1:4332`)**: Startet den offiziell installierten, signierten T3 Code Server (`t3.cmd serve --mode web --base-dir %APPDATA%\Lernapp\t3-home`).
- **Lokaler Internet-Guard Proxy (`127.0.0.1:4333`)**: Über `HTTP_PROXY`/`HTTPS_PROXY` vor T3 Code geschaltet (Modi: *Lokal-Fokus*, *Strikt Offline*, *Frei*, inkl. Human-in-the-Loop Freigabe-Popup & 15-Min.-Schnellfreigabe).
- **Sprachsteuerung & Diktat**:
  - Sofort-Diktat (Web Speech API) oder **100 % lokales Whisper auf RTX 5060 Ti (WebGPU)** inkl. VRAM-Freigabe fürs Gaming.
  - Mikrofon-Buttons überall + Shortcut `Alt+Space`, Voice-Command-Router, TTS-Vorlesen für KI-Antworten & Anki-Karten, optionales Wakeword (standardmäßig AUS).
- **Lokale Ollama-Modelle in T3 Code**:
  - Vorkonfiguriert unter `C:\Users\login\.claude-ollama\settings.json` (`ANTHROPIC_BASE_URL=http://127.0.0.1:11434`, `ANTHROPIC_AUTH_TOKEN=ollama`, `OLLAMA_CONTEXT_LENGTH=32768`).
  - In T3 Code unter **Provider** (`/settings/providers`) als zweite Claude-Instanz mit `CLAUDE_CONFIG_DIR = C:\Users\login\.claude-ollama` und Custom Models (`qwen3:14b`, `gemma4:12b`, `qwen3.5:9b`) hinzufügen.

## Datenpfade

- App-Daten & T3-Home: `%APPDATA%\Lernapp\`
- Lokale Ollama-Claude-Config: `C:\Users\login\.claude-ollama\`
- Quellcode: `C:\Users\login\Documents\Github Projects\lernapp`
