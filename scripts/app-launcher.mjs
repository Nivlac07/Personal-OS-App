/**
 * Silent native desktop app launcher for KI-Hub (Windows & macOS).
 * - If KI-Hub is already running on 127.0.0.1:4330, immediately opens/focuses the app window.
 * - Otherwise boots the backend completely hidden (no black console window!), waits for HTTP ready,
 *   and launches the standalone borderless app window with its own dedicated profile & icon.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { execFileSync, spawn } from 'child_process'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const APP_PORT = Number(process.env.LERNAPP_PORT || 4330)
const APP_URL = `http://127.0.0.1:${APP_PORT}`

function getLogDir() {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Lernapp')
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Lernapp')
  }
  return path.join(os.homedir(), '.config', 'lernapp')
}

function isServerAlive() {
  return new Promise((resolve) => {
    const req = http.get(APP_URL, { timeout: 1200 }, (res) => {
      res.resume()
      resolve(res.statusCode >= 200 && res.statusCode < 500)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
  })
}

function openStandaloneWindow() {
  const profileDir = path.join(getLogDir(), 'app-window-profile')
  fs.mkdirSync(profileDir, { recursive: true })

  if (process.platform === 'darwin') {
    const browsers = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
    ]
    const bin = browsers.find((p) => fs.existsSync(p))
    if (bin) {
      spawn(
        bin,
        [`--app=${APP_URL}`, `--user-data-dir=${profileDir}`, '--window-size=1440,920'],
        { detached: true, stdio: 'ignore', shell: false }
      ).unref()
    } else {
      spawn('open', [APP_URL], { detached: true, stdio: 'ignore', shell: false }).unref()
    }
    return
  }

  if (process.platform === 'win32') {
    const candidates = [
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe')
    ]
    const browser = candidates.find((p) => fs.existsSync(p))
    if (browser) {
      spawn(
        browser,
        [
          `--app=${APP_URL}`,
          `--user-data-dir=${profileDir}`,
          '--window-size=1440,920',
          '--no-first-run',
          '--no-default-browser-check'
        ],
        { detached: true, stdio: 'ignore', shell: false, windowsHide: false }
      ).unref()
    } else {
      spawn('explorer.exe', [APP_URL], { detached: true, stdio: 'ignore', shell: false }).unref()
    }
    return
  }

  spawn('xdg-open', [APP_URL], { detached: true, stdio: 'ignore', shell: false }).unref()
}

async function main() {
  const logDir = getLogDir()
  fs.mkdirSync(logDir, { recursive: true })

  // 1. If already running, just open/focus the app window immediately!
  if (await isServerAlive()) {
    openStandaloneWindow()
    process.exit(0)
  }

  // 2. Ensure dist/web/index.html exists (build silently if first run after git clone)
  if (!fs.existsSync(path.join(rootDir, 'dist', 'web', 'index.html'))) {
    try {
      execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'build-web.mjs')], {
        cwd: rootDir,
        windowsHide: true,
        stdio: 'ignore'
      })
    } catch {
      // continue; server will report cleanly if build failed
    }
  }

  // 3. Start backend silently in background (detached, logs to launcher.log)
  const logFile = path.join(logDir, 'launcher.log')
  const outFd = fs.openSync(logFile, 'a')
  const server = spawn(process.execPath, [path.join(rootDir, 'src', 'server', 'index.ts')], {
    cwd: rootDir,
    detached: true,
    windowsHide: true,
    shell: false,
    stdio: ['ignore', outFd, outFd],
    env: {
      ...process.env,
      LERNAPP_OPEN_APP: '0'
    }
  })
  server.unref()

  // 4. Wait up to 12s for HTTP server to come up, then open standalone app window
  const deadline = Date.now() + 12000
  while (Date.now() < deadline) {
    if (await isServerAlive()) {
      openStandaloneWindow()
      process.exit(0)
    }
    await new Promise((r) => setTimeout(r, 200))
  }

  // Fallback open even if slow boot
  openStandaloneWindow()
  process.exit(0)
}

main().catch(() => process.exit(1))
