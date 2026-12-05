import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { execFile, spawn } from 'child_process'
import type {
  AllowedApp,
  AllowedAppCategory,
  AppLauncherConfig,
  AppLaunchLogEntry,
  SandboxConfig,
  SearchEngineId
} from '../shared/types.ts'
import { checkSandboxAccess } from './sandbox.ts'

const DANGEROUS_BINARIES = new Set([
  'cmd',
  'cmd.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
  'bash',
  'bash.exe',
  'sh',
  'zsh',
  'fish',
  'wsl',
  'wsl.exe',
  'wscript',
  'wscript.exe',
  'cscript',
  'cscript.exe',
  'mshta',
  'mshta.exe',
  'regedit',
  'regedit.exe',
  'reg',
  'reg.exe',
  'taskkill',
  'taskkill.exe',
  'runas',
  'runas.exe',
  'msiexec',
  'msiexec.exe',
  'certutil',
  'certutil.exe',
  'bitsadmin',
  'bitsadmin.exe',
  'sc',
  'sc.exe',
  'net',
  'net.exe',
  'osascript',
  'sudo',
  'su',
  'terminal.app',
  'iterm.app',
  'windowsterminal.exe',
  'wt.exe'
])

const DANGEROUS_FILE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.psm1',
  '.psd1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.wsf',
  '.wsh',
  '.msi',
  '.msp',
  '.scr',
  '.com',
  '.pif',
  '.reg',
  '.hta',
  '.cpl',
  '.jar',
  '.app',
  '.command',
  '.sh',
  '.zsh',
  '.bash',
  '.dmg',
  '.pkg',
  '.lnk'
])

const IGNORED_SCAN_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.obsidian',
  'dist',
  'build',
  '.next'
])

const appLaunchLogs: AppLaunchLogEntry[] = []

export function getAppLaunchLogs(): AppLaunchLogEntry[] {
  return [...appLaunchLogs]
}

export function clearAppLaunchLogs(): void {
  appLaunchLogs.length = 0
}

function recordLaunchLog(entry: Omit<AppLaunchLogEntry, 'id' | 'timestamp'>): AppLaunchLogEntry {
  const full: AppLaunchLogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...entry
  }
  appLaunchLogs.unshift(full)
  if (appLaunchLogs.length > 150) {
    appLaunchLogs.length = 150
  }
  return full
}

export function isDangerousExecutable(executablePath: string): boolean {
  const base = path.basename(executablePath.trim()).toLowerCase()
  return !base || DANGEROUS_BINARIES.has(base)
}

export function isDangerousFileExtension(filePath: string): boolean {
  const ext = path.extname(filePath.trim()).toLowerCase()
  return Boolean(ext && DANGEROUS_FILE_EXTENSIONS.has(ext))
}

interface AppDiscoveryTemplate {
  id: string
  name: string
  aliases: string[]
  category: AllowedAppCategory
  isBrowser: boolean
  winPaths: string[]
  macPaths: string[]
  linuxBins?: string[]
}

function getDiscoveryTemplates(): AppDiscoveryTemplate[] {
  const pf = process.env.ProgramFiles || 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  const roaming = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  const home = os.homedir()

  return [
    {
      id: 'app-firefox',
      name: 'Firefox',
      aliases: ['firefox', 'mozilla', 'browser'],
      category: 'browser',
      isBrowser: true,
      winPaths: [
        path.join(pf, 'Mozilla Firefox', 'firefox.exe'),
        path.join(pf86, 'Mozilla Firefox', 'firefox.exe')
      ],
      macPaths: ['/Applications/Firefox.app', path.join(home, 'Applications', 'Firefox.app')],
      linuxBins: ['/usr/bin/firefox']
    },
    {
      id: 'app-edge',
      name: 'Microsoft Edge',
      aliases: ['edge', 'microsoft edge', 'browser'],
      category: 'browser',
      isBrowser: true,
      winPaths: [
        path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
      ],
      macPaths: ['/Applications/Microsoft Edge.app']
    },
    {
      id: 'app-chrome',
      name: 'Google Chrome',
      aliases: ['chrome', 'google chrome', 'browser'],
      category: 'browser',
      isBrowser: true,
      winPaths: [
        path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe')
      ],
      macPaths: ['/Applications/Google Chrome.app'],
      linuxBins: ['/usr/bin/google-chrome', '/usr/bin/chromium']
    },
    {
      id: 'app-brave',
      name: 'Brave',
      aliases: ['brave', 'brave browser', 'browser'],
      category: 'browser',
      isBrowser: true,
      winPaths: [
        path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
        path.join(localApp, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
      ],
      macPaths: ['/Applications/Brave Browser.app']
    },
    {
      id: 'app-safari',
      name: 'Safari',
      aliases: ['safari', 'browser'],
      category: 'browser',
      isBrowser: true,
      winPaths: [],
      macPaths: ['/Applications/Safari.app']
    },
    {
      id: 'app-obsidian',
      name: 'Obsidian',
      aliases: ['obsidian', 'notizen', 'vault'],
      category: 'editor',
      isBrowser: false,
      winPaths: [
        path.join(localApp, 'Programs', 'obsidian', 'Obsidian.exe'),
        path.join(localApp, 'Obsidian', 'Obsidian.exe'),
        path.join(pf, 'Obsidian', 'Obsidian.exe')
      ],
      macPaths: ['/Applications/Obsidian.app']
    },
    {
      id: 'app-vscode',
      name: 'VS Code',
      aliases: ['vs code', 'vscode', 'visual studio code', 'code'],
      category: 'editor',
      isBrowser: false,
      winPaths: [
        path.join(localApp, 'Programs', 'Microsoft VS Code', 'Code.exe'),
        path.join(pf, 'Microsoft VS Code', 'Code.exe')
      ],
      macPaths: ['/Applications/Visual Studio Code.app'],
      linuxBins: ['/usr/bin/code']
    },
    {
      id: 'app-notepadpp',
      name: 'Notepad++',
      aliases: ['notepad++', 'notepad plus plus', 'editor'],
      category: 'editor',
      isBrowser: false,
      winPaths: [
        path.join(pf, 'Notepad++', 'notepad++.exe'),
        path.join(pf86, 'Notepad++', 'notepad++.exe')
      ],
      macPaths: []
    },
    {
      id: 'app-anki',
      name: 'Anki',
      aliases: ['anki', 'karteikarten'],
      category: 'utility',
      isBrowser: false,
      winPaths: [
        path.join(localApp, 'Programs', 'Anki', 'anki.exe'),
        path.join(pf, 'Anki', 'anki.exe')
      ],
      macPaths: ['/Applications/Anki.app']
    },
    {
      id: 'app-word',
      name: 'Microsoft Word',
      aliases: ['word', 'microsoft word', 'winword'],
      category: 'office',
      isBrowser: false,
      winPaths: [
        path.join(pf, 'Microsoft Office', 'root', 'Office16', 'WINWORD.EXE'),
        path.join(pf86, 'Microsoft Office', 'root', 'Office16', 'WINWORD.EXE')
      ],
      macPaths: ['/Applications/Microsoft Word.app']
    },
    {
      id: 'app-excel',
      name: 'Microsoft Excel',
      aliases: ['excel', 'microsoft excel', 'tabelle'],
      category: 'office',
      isBrowser: false,
      winPaths: [
        path.join(pf, 'Microsoft Office', 'root', 'Office16', 'EXCEL.EXE'),
        path.join(pf86, 'Microsoft Office', 'root', 'Office16', 'EXCEL.EXE')
      ],
      macPaths: ['/Applications/Microsoft Excel.app']
    },
    {
      id: 'app-powerpoint',
      name: 'Microsoft PowerPoint',
      aliases: ['powerpoint', 'microsoft powerpoint', 'präsentation'],
      category: 'office',
      isBrowser: false,
      winPaths: [
        path.join(pf, 'Microsoft Office', 'root', 'Office16', 'POWERPNT.EXE'),
        path.join(pf86, 'Microsoft Office', 'root', 'Office16', 'POWERPNT.EXE')
      ],
      macPaths: ['/Applications/Microsoft PowerPoint.app']
    },
    {
      id: 'app-libreoffice',
      name: 'LibreOffice',
      aliases: ['libreoffice', 'writer', 'calc'],
      category: 'office',
      isBrowser: false,
      winPaths: [path.join(pf, 'LibreOffice', 'program', 'soffice.exe')],
      macPaths: ['/Applications/LibreOffice.app'],
      linuxBins: ['/usr/bin/libreoffice']
    },
    {
      id: 'app-acrobat',
      name: 'Adobe Acrobat',
      aliases: ['acrobat', 'adobe', 'adobe reader', 'pdf', 'pdf reader'],
      category: 'office',
      isBrowser: false,
      winPaths: [
        path.join(pf, 'Adobe', 'Acrobat DC', 'Acrobat', 'Acrobat.exe'),
        path.join(pf86, 'Adobe', 'Acrobat Reader DC', 'Reader', 'AcroRd32.exe')
      ],
      macPaths: ['/Applications/Adobe Acrobat.app', '/Applications/Adobe Acrobat Reader.app']
    },
    {
      id: 'app-sumatra',
      name: 'SumatraPDF',
      aliases: ['sumatra', 'sumatrapdf', 'pdf'],
      category: 'office',
      isBrowser: false,
      winPaths: [
        path.join(localApp, 'SumatraPDF', 'SumatraPDF.exe'),
        path.join(pf, 'SumatraPDF', 'SumatraPDF.exe')
      ],
      macPaths: []
    },
    {
      id: 'app-preview',
      name: 'Vorschau',
      aliases: ['vorschau', 'preview', 'pdf'],
      category: 'office',
      isBrowser: false,
      winPaths: [],
      macPaths: ['/System/Applications/Preview.app']
    },
    {
      id: 'app-spotify',
      name: 'Spotify',
      aliases: ['spotify', 'musik'],
      category: 'media',
      isBrowser: false,
      winPaths: [
        path.join(roaming, 'Spotify', 'Spotify.exe'),
        path.join(localApp, 'Microsoft', 'WindowsApps', 'Spotify.exe')
      ],
      macPaths: ['/Applications/Spotify.app']
    },
    {
      id: 'app-vlc',
      name: 'VLC Media Player',
      aliases: ['vlc', 'vlc player', 'video'],
      category: 'media',
      isBrowser: false,
      winPaths: [
        path.join(pf, 'VideoLAN', 'VLC', 'vlc.exe'),
        path.join(pf86, 'VideoLAN', 'VLC', 'vlc.exe')
      ],
      macPaths: ['/Applications/VLC.app'],
      linuxBins: ['/usr/bin/vlc']
    },
    {
      id: 'app-discord',
      name: 'Discord',
      aliases: ['discord'],
      category: 'utility',
      isBrowser: false,
      winPaths: [path.join(localApp, 'Discord', 'Update.exe')],
      macPaths: ['/Applications/Discord.app']
    }
  ]
}

export function discoverInstalledApps(existing: AllowedApp[] = []): AllowedApp[] {
  const templates = getDiscoveryTemplates()
  const existingById = new Map(existing.map((a) => [a.id, a]))
  const existingByPath = new Map(
    existing.map((a) => [a.executablePath.trim().toLowerCase(), a])
  )

  const merged: AllowedApp[] = [...existing]

  for (const tpl of templates) {
    const candidates =
      process.platform === 'win32'
        ? tpl.winPaths
        : process.platform === 'darwin'
          ? tpl.macPaths
          : tpl.linuxBins || []
    const foundPath = candidates.find((p) => p && fs.existsSync(p))
    if (!foundPath) continue
    if (isDangerousExecutable(foundPath)) continue
    if (existingById.has(tpl.id) || existingByPath.has(foundPath.toLowerCase())) continue

    // Opt-in security: discovered apps default to disabled until user toggles them ON!
    merged.push({
      id: tpl.id,
      name: tpl.name,
      executablePath: foundPath,
      aliases: tpl.aliases,
      category: tpl.category,
      enabled: false,
      isBrowser: tpl.isBrowser,
      detected: true
    })
  }

  return merged
}

export function createDefaultAppLauncherConfig(): AppLauncherConfig {
  return {
    enabled: true,
    searchEngine: 'google',
    allowOpenFilesInSandbox: true,
    apps: discoverInstalledApps([])
  }
}

function norm(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[.,!?;:"„“‚‘]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function findAllowedAppByQuery(
  apps: AllowedApp[],
  query?: string | null,
  options: { onlyEnabled?: boolean; onlyBrowsers?: boolean } = {}
): AllowedApp | undefined {
  const pool = apps.filter((a) => {
    if (options.onlyEnabled && !a.enabled) return false
    if (options.onlyBrowsers && !a.isBrowser) return false
    return true
  })
  const q = norm(query || '')
  if (!q) {
    return options.onlyBrowsers ? pool[0] : undefined
  }
  return (
    pool.find((a) => norm(a.name) === q) ||
    pool.find((a) => a.aliases.some((al) => norm(al) === q)) ||
    pool.find((a) => norm(a.name).includes(q) || q.includes(norm(a.name))) ||
    pool.find((a) => a.aliases.some((al) => norm(al).includes(q) || q.includes(norm(al))))
  )
}

export function buildSafeSearchUrl(query: string, engine: SearchEngineId = 'google'): string {
  const encoded = encodeURIComponent(query.trim())
  switch (engine) {
    case 'duckduckgo':
      return `https://duckduckgo.com/?q=${encoded}`
    case 'ecosia':
      return `https://www.ecosia.org/search?q=${encoded}`
    case 'startpage':
      return `https://www.startpage.com/do/search?q=${encoded}`
    case 'google':
    default:
      return `https://www.google.com/search?q=${encoded}`
  }
}

export function normalizeSafeWebUrl(rawUrl: string): string | null {
  const clean = rawUrl.trim()
  if (!clean || /\s/.test(clean)) return null
  const withScheme = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`
  try {
    const parsed = new URL(withScheme)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    return null
  }
}

function getProcessNameForApp(app: AllowedApp): string {
  const base = path.basename(app.executablePath)
  if (
    process.platform === 'win32' &&
    base.toLowerCase() === 'update.exe' &&
    app.executablePath.toLowerCase().includes('discord')
  ) {
    return 'Discord'
  }
  return base.replace(/\.(exe|app)$/i, '')
}

/**
 * Brings the target application window reliably to the foreground (Windows Win32 + macOS AppleScript).
 */
export function bringAppWindowToForeground(app: AllowedApp): void {
  const procName = getProcessNameForApp(app).replace(/[^a-zA-Z0-9 ._+()-]/g, '')
  if (!procName) return

  if (process.platform === 'darwin') {
    const safeName = procName.replace(/"/g, '\\"')
    setTimeout(() => {
      execFile('osascript', ['-e', `tell application "${safeName}" to activate`], { timeout: 4000 }, () => {})
    }, 350)
    return
  }

  if (process.platform === 'win32') {
    const safeProc = procName.replace(/'/g, "''")
    const psScript = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WinFocusHelper {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
}
"@
for ($i = 0; $i -lt 10; $i++) {
  $procs = Get-Process -Name '${safeProc}' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
  if ($procs) {
    $target = ($procs | Sort-Object StartTime -Descending | Select-Object -First 1)
    $hwnd = $target.MainWindowHandle
    if ([WinFocusHelper]::IsIconic($hwnd)) { [WinFocusHelper]::ShowWindow($hwnd, 9) | Out-Null }
    $fg = [WinFocusHelper]::GetForegroundWindow()
    $dummy = 0
    $fgThread = [WinFocusHelper]::GetWindowThreadProcessId($fg, [ref]$dummy)
    $curThread = [WinFocusHelper]::GetCurrentThreadId()
    $tgtThread = [WinFocusHelper]::GetWindowThreadProcessId($hwnd, [ref]$dummy)
    if ($fgThread -ne 0 -and $fgThread -ne $curThread) { [WinFocusHelper]::AttachThreadInput($curThread, $fgThread, $true) | Out-Null }
    if ($tgtThread -ne 0 -and $tgtThread -ne $curThread) { [WinFocusHelper]::AttachThreadInput($curThread, $tgtThread, $true) | Out-Null }
    [WinFocusHelper]::BringWindowToTop($hwnd) | Out-Null
    [WinFocusHelper]::SetForegroundWindow($hwnd) | Out-Null
    if ($tgtThread -ne 0 -and $tgtThread -ne $curThread) { [WinFocusHelper]::AttachThreadInput($curThread, $tgtThread, $false) | Out-Null }
    if ($fgThread -ne 0 -and $fgThread -ne $curThread) { [WinFocusHelper]::AttachThreadInput($curThread, $fgThread, $false) | Out-Null }
    break
  }
  Start-Sleep -Milliseconds 180
}
`
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
    setTimeout(() => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
        { windowsHide: true, timeout: 5000 },
        () => {}
      )
    }, 350)
  }
}

function spawnSafeApp(app: AllowedApp, args: string[] = []): void {
  if (process.platform === 'darwin' && app.executablePath.endsWith('.app')) {
    const macArgs = ['-a', app.executablePath, ...args]
    spawn('open', macArgs, { detached: true, stdio: 'ignore', shell: false }).unref()
    bringAppWindowToForeground(app)
    return
  }

  // Special case: Windows Discord Update.exe uses --processStart Discord.exe
  if (
    process.platform === 'win32' &&
    path.basename(app.executablePath).toLowerCase() === 'update.exe' &&
    app.executablePath.toLowerCase().includes('discord')
  ) {
    spawn(app.executablePath, ['--processStart', 'Discord.exe'], {
      detached: true,
      stdio: 'ignore',
      shell: false
    }).unref()
    bringAppWindowToForeground(app)
    return
  }

  spawn(app.executablePath, args, {
    detached: true,
    stdio: 'ignore',
    shell: false
  }).unref()
  bringAppWindowToForeground(app)
}

export interface SandboxFileCandidate {
  fullPath: string
  name: string
  extension: string
  isDirectory?: boolean
  score: number
}

function normalizeMatchText(s: string): string {
  return norm(s)
    .replace(/[_-]+/g, ' ')
    .replace(/\b0+(\d+)\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeExtensionHint(hint?: string | null): string | null {
  if (!hint) return null
  const clean = hint.trim().toLowerCase().replace(/^\.+/, '')
  const map: Record<string, string> = {
    pdf: '.pdf',
    md: '.md',
    markdown: '.md',
    txt: '.txt',
    text: '.txt',
    docx: '.docx',
    doc: '.doc',
    word: '.docx',
    xlsx: '.xlsx',
    xls: '.xls',
    excel: '.xlsx',
    csv: '.csv',
    pptx: '.pptx',
    powerpoint: '.pptx',
    html: '.html',
    htm: '.html',
    tex: '.tex',
    latex: '.tex',
    py: '.py',
    python: '.py',
    ts: '.ts',
    json: '.json',
    png: '.png',
    jpg: '.jpg',
    jpeg: '.jpeg'
  }
  if (map[clean]) return map[clean]
  if (/^[a-z0-9]{1,8}$/.test(clean)) return `.${clean}`
  return null
}

function computeAppExtensionBonus(ext: string, app?: AllowedApp): number {
  if (!app) return 0
  const nameLower = norm(app.name)
  if (app.isBrowser || app.aliases.includes('pdf') || nameLower.includes('acrobat') || nameLower.includes('sumatra') || nameLower.includes('vorschau')) {
    if (ext === '.pdf') return 30
    if (ext === '.html' || ext === '.htm') return 15
    return 0
  }
  if (nameLower.includes('obsidian')) {
    return ext === '.md' ? 30 : 0
  }
  if (app.category === 'editor') {
    if (['.md', '.txt', '.ts', '.tsx', '.py', '.c', '.cpp', '.h', '.json', '.tex'].includes(ext)) {
      return 15
    }
  }
  if (nameLower.includes('word')) return ext === '.docx' || ext === '.doc' ? 30 : 0
  if (nameLower.includes('excel')) return ext === '.xlsx' || ext === '.xls' || ext === '.csv' ? 30 : 0
  if (nameLower.includes('powerpoint')) return ext === '.pptx' || ext === '.ppt' ? 30 : 0
  return 0
}

export function findFilesInSandbox(
  fileQuery: string,
  searchRoots: string[],
  sandbox: SandboxConfig,
  effectiveRoots: string[],
  options: {
    preferredExtension?: string | null
    preferDirectory?: boolean
    targetApp?: AllowedApp
    maxCandidates?: number
  } = {}
): SandboxFileCandidate[] {
  const rawTrimmed = fileQuery.trim()
  if (!rawTrimmed) return []

  // Direct absolute path (file OR directory) inside sandbox?
  if (path.isAbsolute(rawTrimmed) && fs.existsSync(rawTrimmed)) {
    const abs = path.resolve(rawTrimmed)
    const check = checkSandboxAccess(abs, sandbox, effectiveRoots)
    if (check.allowed) {
      const stat = fs.statSync(abs)
      if (stat.isDirectory()) {
        return [
          {
            fullPath: abs,
            name: path.basename(abs),
            extension: '',
            isDirectory: true,
            score: 200
          }
        ]
      }
      if (stat.isFile() && !isDangerousFileExtension(abs)) {
        return [
          {
            fullPath: abs,
            name: path.basename(abs),
            extension: path.extname(abs).toLowerCase(),
            isDirectory: false,
            score: 200
          }
        ]
      }
    }
    return []
  }

  const wantsDirectory =
    Boolean(options.preferDirectory) ||
    /\b(ordner|unterordner|verzeichnis|folder|projektordner)\b/i.test(rawTrimmed)

  let extHint = normalizeExtensionHint(options.preferredExtension)
  const queryForTokens = rawTrimmed
  // Detect inline extension hint inside query ("Blatt 7 pdf", "Blatt 7.pdf", "die PDF Blatt 7")
  const inlineExtMatch = queryForTokens.match(/\b(pdf|markdown|md|docx|word|xlsx|excel|pptx|txt|tex|html)\b/i)
  if (!extHint && inlineExtMatch) {
    extHint = normalizeExtensionHint(inlineExtMatch[1])
  }
  // Remove standalone type/filler words from token requirements so "meinen Elektronik Lab 1 Bericht Ordner" matches cleanly
  const strippedQuery = queryForTokens
    .replace(/\b(mein|meinen|meine|meinem|der|die|das|den|dem|ein|einen|eine|bitte|pdf|markdown|datei|dokument|file|ordner|unterordner|verzeichnis|folder|projektordner)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const qNorm = normalizeMatchText(strippedQuery || rawTrimmed)
  const rawNorm = normalizeMatchText(rawTrimmed)
  const tokens = qNorm.split(/\s+/).filter((t) => t.length >= 1)
  const lastToken = tokens[tokens.length - 1] || ''

  const uniqueRoots = Array.from(new Set(searchRoots.filter((r) => r && fs.existsSync(r))))
  const seenPaths = new Set<string>()
  const matches: SandboxFileCandidate[] = []
  let visited = 0
  const MAX_VISITED = 4000

  const scoreCandidate = (
    full: string,
    entryName: string,
    isDir: boolean,
    rootBonus: number
  ) => {
    const dedupKey = process.platform === 'win32' ? full.toLowerCase() : full
    if (seenPaths.has(dedupKey)) return

    const ext = isDir ? '' : path.extname(entryName).toLowerCase()
    const nameNorm = normalizeMatchText(entryName)
    const stemNorm = isDir ? nameNorm : normalizeMatchText(path.basename(entryName, ext))
    const pathNorm = normalizeMatchText(full)

    let score = 0
    if (nameNorm === rawNorm || stemNorm === qNorm || nameNorm === qNorm) score = 100
    else if (nameNorm.includes(qNorm) || stemNorm.includes(qNorm)) score = 78
    else if (tokens.length > 0 && tokens.every((t) => nameNorm.includes(t))) score = 68
    else if (tokens.length > 0 && tokens.every((t) => pathNorm.includes(t))) {
      score = 52
      // Strong bonus if the entry's own name matches the final/specific token (e.g. "Bericht" in ".../Lab 1/Bericht")
      if (lastToken && (nameNorm === lastToken || stemNorm === lastToken)) {
        score += 30
      } else if (lastToken && nameNorm.includes(lastToken)) {
        score += 18
      }
    } else {
      return
    }

    const check = checkSandboxAccess(full, sandbox, effectiveRoots)
    if (!check.allowed) return

    seenPaths.add(dedupKey)
    if (isDir) {
      if (wantsDirectory) score += 55
      else if (extHint) score -= 40
      else if (options.targetApp && (options.targetApp.category === 'editor' || norm(options.targetApp.name).includes('code'))) {
        // Editors like VS Code commonly open project folders too
        score += 10
      } else {
        score -= 10
      }
    } else {
      if (wantsDirectory) score -= 30
      if (extHint && ext === extHint) {
        score += 55
      } else if (!extHint) {
        score += computeAppExtensionBonus(ext, options.targetApp)
      }
    }

    score += rootBonus
    matches.push({
      fullPath: full,
      name: entryName,
      extension: ext,
      isDirectory: isDir,
      score
    })
  }

  const walk = (dir: string, depth: number, rootBonus: number) => {
    if (depth > 5 || visited >= MAX_VISITED) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      if (visited >= MAX_VISITED) break
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (IGNORED_SCAN_DIRS.has(entry.name)) continue
        visited++
        scoreCandidate(full, entry.name, true, rootBonus)
        walk(full, depth + 1, rootBonus)
      } else {
        visited++
        if (isDangerousFileExtension(full)) continue
        scoreCandidate(full, entry.name, false, rootBonus)
      }
    }
  }

  uniqueRoots.forEach((root, idx) => {
    scoreCandidate(root, path.basename(root), true, idx === 0 ? 15 : 0)
    walk(root, 0, idx === 0 ? 15 : 0)
  })

  matches.sort((a, b) => b.score - a.score || a.fullPath.length - b.fullPath.length)
  return matches.slice(0, options.maxCandidates || 8)
}

export function findFileInSandbox(
  fileQuery: string,
  searchRoots: string[],
  sandbox: SandboxConfig,
  effectiveRoots: string[],
  options: { preferredExtension?: string | null; targetApp?: AllowedApp } = {}
): { fullPath: string; name: string } | null {
  const ranked = findFilesInSandbox(fileQuery, searchRoots, sandbox, effectiveRoots, options)
  return ranked[0] ? { fullPath: ranked[0].fullPath, name: ranked[0].name } : null
}

export interface LaunchActionResult {
  ok: boolean
  message: string
  log: AppLaunchLogEntry
  appName?: string
  openedFile?: SandboxFileCandidate
  candidates?: SandboxFileCandidate[]
}

export function launchWhitelistedApp(
  config: AppLauncherConfig,
  appQuery: string,
  dryRun = false
): LaunchActionResult {
  if (!config.enabled) {
    const log = recordLaunchLog({
      action: 'open_app',
      appName: appQuery,
      detail: 'App-Starter deaktiviert',
      allowed: false,
      reason: 'App-Starter ist in den Einstellungen deaktiviert.'
    })
    return { ok: false, message: 'Der App-Starter ist in den Einstellungen deaktiviert.', log }
  }

  const matchedAny = findAllowedAppByQuery(config.apps, appQuery, { onlyEnabled: false })
  if (!matchedAny) {
    const log = recordLaunchLog({
      action: 'open_app',
      appName: appQuery,
      detail: 'Nicht in der Whitelist',
      allowed: false,
      reason: `"${appQuery}" ist nicht in deiner App-Whitelist.`
    })
    return {
      ok: false,
      message: `Ich darf „${appQuery}“ nicht öffnen – die App ist nicht in deiner Whitelist freigegeben.`,
      log
    }
  }

  if (!matchedAny.enabled) {
    const log = recordLaunchLog({
      action: 'open_app',
      appName: matchedAny.name,
      detail: 'Deaktiviert in Whitelist',
      allowed: false,
      reason: `${matchedAny.name} ist in den Einstellungen nicht freigegeben.`
    })
    return {
      ok: false,
      message: `${matchedAny.name} ist erkannt, aber noch nicht freigegeben. Aktiviere sie unter Einstellungen → Erlaubte Apps.`,
      log
    }
  }

  if (isDangerousExecutable(matchedAny.executablePath)) {
    const log = recordLaunchLog({
      action: 'open_app',
      appName: matchedAny.name,
      detail: matchedAny.executablePath,
      allowed: false,
      reason: 'System-/Shell-Programm ist aus Sicherheitsgründen gesperrt.'
    })
    return {
      ok: false,
      message: `${matchedAny.name} darf aus Sicherheitsgründen nicht gestartet werden.`,
      log
    }
  }

  if (!dryRun && !fs.existsSync(matchedAny.executablePath)) {
    const log = recordLaunchLog({
      action: 'open_app',
      appName: matchedAny.name,
      detail: matchedAny.executablePath,
      allowed: false,
      reason: 'Programmdatei nicht gefunden.'
    })
    return {
      ok: false,
      message: `Programmdatei für ${matchedAny.name} wurde nicht gefunden.`,
      log
    }
  }

  if (!dryRun) {
    spawnSafeApp(matchedAny, [])
  }

  const log = recordLaunchLog({
    action: 'open_app',
    appName: matchedAny.name,
    detail: matchedAny.executablePath,
    allowed: true,
    reason: 'Aus Whitelist gestartet'
  })
  return { ok: true, message: `Ich öffne ${matchedAny.name}.`, log, appName: matchedAny.name }
}

export function launchBrowserSearch(
  config: AppLauncherConfig,
  options: { browserQuery?: string | null; searchQuery?: string | null; url?: string | null },
  dryRun = false
): LaunchActionResult {
  if (!config.enabled) {
    const log = recordLaunchLog({
      action: 'browser_search',
      appName: options.browserQuery || 'Browser',
      detail: options.searchQuery || options.url || '',
      allowed: false,
      reason: 'App-Starter ist deaktiviert.'
    })
    return { ok: false, message: 'Der App-Starter ist in den Einstellungen deaktiviert.', log }
  }

  const browser = options.browserQuery
    ? findAllowedAppByQuery(config.apps, options.browserQuery, { onlyEnabled: true, onlyBrowsers: true })
    : findAllowedAppByQuery(config.apps, null, { onlyEnabled: true, onlyBrowsers: true })

  if (!browser) {
    const requested = options.browserQuery ? `„${options.browserQuery}“` : 'Kein Browser'
    const log = recordLaunchLog({
      action: 'browser_search',
      appName: options.browserQuery || 'Browser',
      detail: options.searchQuery || options.url || '',
      allowed: false,
      reason: `${requested} ist nicht als erlaubter Browser freigegeben.`
    })
    return {
      ok: false,
      message: `${requested} ist in deiner App-Whitelist noch nicht freigegeben. Aktiviere deinen Browser unter Einstellungen → Erlaubte Apps.`,
      log
    }
  }

  if (isDangerousExecutable(browser.executablePath)) {
    const log = recordLaunchLog({
      action: 'browser_search',
      appName: browser.name,
      detail: browser.executablePath,
      allowed: false,
      reason: 'Unsichere ausführbare Datei blockiert.'
    })
    return { ok: false, message: 'Browser-Pfad ist aus Sicherheitsgründen gesperrt.', log }
  }

  let targetUrl: string | null = null
  if (options.url) {
    targetUrl = normalizeSafeWebUrl(options.url)
  } else if (options.searchQuery?.trim()) {
    targetUrl = buildSafeSearchUrl(options.searchQuery.trim(), config.searchEngine)
  }

  if (!targetUrl) {
    const log = recordLaunchLog({
      action: 'browser_search',
      appName: browser.name,
      detail: options.searchQuery || options.url || '',
      allowed: false,
      reason: 'Ungültige URL oder leerer Suchbegriff.'
    })
    return { ok: false, message: 'Bitte gib einen Suchbegriff oder eine gültige Webadresse an.', log }
  }

  if (!dryRun) {
    spawnSafeApp(browser, [targetUrl])
  }

  const label = options.searchQuery?.trim()
    ? `Suche in ${browser.name} nach „${options.searchQuery.trim()}“.`
    : `Öffne ${targetUrl} in ${browser.name}.`

  const log = recordLaunchLog({
    action: 'browser_search',
    appName: browser.name,
    detail: targetUrl,
    allowed: true,
    reason: 'Erlaubte Browser-Suche gestartet'
  })
  return { ok: true, message: label, log, appName: browser.name }
}

export function launchFileInWhitelistedApp(
  config: AppLauncherConfig,
  sandbox: SandboxConfig,
  effectiveRoots: string[],
  options: {
    fileQuery: string
    appQuery?: string | null
    preferredExtension?: string | null
    preferredSearchDirs?: string[]
  },
  dryRun = false
): LaunchActionResult {
  if (!config.enabled || !config.allowOpenFilesInSandbox) {
    const log = recordLaunchLog({
      action: 'open_file_in_app',
      appName: options.appQuery || 'Standard',
      detail: options.fileQuery,
      allowed: false,
      reason: 'Dateien in Apps öffnen ist deaktiviert.'
    })
    return {
      ok: false,
      message: 'Das Öffnen von Dateien in Apps ist in den Einstellungen deaktiviert.',
      log
    }
  }

  // Must always use an explicitly enabled whitelisted app!
  let app: AllowedApp | undefined
  if (options.appQuery?.trim()) {
    const anyApp = findAllowedAppByQuery(config.apps, options.appQuery, { onlyEnabled: false })
    if (!anyApp || !anyApp.enabled) {
      const log = recordLaunchLog({
        action: 'open_file_in_app',
        appName: options.appQuery,
        detail: options.fileQuery,
        allowed: false,
        reason: `"${options.appQuery}" ist nicht in deiner App-Whitelist freigegeben.`
      })
      return {
        ok: false,
        message: `Ich darf „${options.appQuery}“ nicht verwenden – bitte erst unter Einstellungen → Erlaubte Apps freigeben.`,
        log
      }
    }
    app = anyApp
  }

  const searchDirs = [...(options.preferredSearchDirs || []), ...effectiveRoots]
  const candidates = findFilesInSandbox(options.fileQuery, searchDirs, sandbox, effectiveRoots, {
    preferredExtension: options.preferredExtension,
    targetApp: app,
    maxCandidates: 8
  })
  const found = candidates[0]
  if (!found) {
    const log = recordLaunchLog({
      action: 'open_file_in_app',
      appName: app?.name || options.appQuery || 'Whitelist',
      detail: options.fileQuery,
      allowed: false,
      reason: 'Datei nicht in deinen erlaubten Sandbox-Ordnern gefunden oder Dateityp gesperrt.'
    })
    return {
      ok: false,
      message: `Ich habe „${options.fileQuery}“ in deinen erlaubten Ordnern nicht gefunden (oder der Dateityp ist gesperrt).`,
      log
    }
  }

  // If no explicit app was named, pick a matching enabled app from the whitelist based on extension
  if (!app) {
    const ext = found.extension
    const enabledApps = config.apps.filter((a) => a.enabled && !isDangerousExecutable(a.executablePath))
    if (ext === '.pdf') {
      app =
        enabledApps.find((a) => a.aliases.includes('pdf')) ||
        enabledApps.find((a) => a.isBrowser) ||
        enabledApps[0]
    } else if (ext === '.md') {
      app =
        enabledApps.find((a) => norm(a.name).includes('obsidian')) ||
        enabledApps.find((a) => a.category === 'editor') ||
        enabledApps[0]
    } else if (['.docx', '.doc'].includes(ext)) {
      app = enabledApps.find((a) => norm(a.name).includes('word') || norm(a.name).includes('libreoffice'))
    } else if (['.xlsx', '.xls', '.csv'].includes(ext)) {
      app = enabledApps.find((a) => norm(a.name).includes('excel') || norm(a.name).includes('libreoffice'))
    } else {
      app = enabledApps.find((a) => a.category === 'editor') || enabledApps[0]
    }
  }

  if (!app) {
    const log = recordLaunchLog({
      action: 'open_file_in_app',
      appName: 'Keine App aktiv',
      detail: found.fullPath,
      allowed: false,
      reason: 'Keine passende freigegebene App in der Whitelist aktiviert.'
    })
    return {
      ok: false,
      message: `Datei „${found.name}“ gefunden, aber keine passende App ist unter Einstellungen → Erlaubte Apps aktiviert.`,
      log,
      candidates
    }
  }

  if (isDangerousExecutable(app.executablePath)) {
    const log = recordLaunchLog({
      action: 'open_file_in_app',
      appName: app.name,
      detail: found.fullPath,
      allowed: false,
      reason: 'Unsichere App blockiert.'
    })
    return { ok: false, message: 'Diese Anwendung ist aus Sicherheitsgründen gesperrt.', log }
  }

  if (!dryRun) {
    spawnSafeApp(app, [found.fullPath])
  }

  const log = recordLaunchLog({
    action: 'open_file_in_app',
    appName: app.name,
    detail: found.fullPath,
    allowed: true,
    reason: found.isDirectory
      ? 'Sandbox-Ordner in Whitelist-App geöffnet'
      : 'Sandbox-Datei in Whitelist-App geöffnet'
  })
  return {
    ok: true,
    message: found.isDirectory
      ? `Ich öffne den Ordner ${found.name} mit ${app.name}.`
      : `Ich öffne ${found.name} mit ${app.name}.`,
    log,
    appName: app.name,
    openedFile: found,
    candidates
  }
}

/**
 * Cross-platform native executable / application picker for adding custom apps to the whitelist.
 */
export function pickExecutableNative(): Promise<string | null> {
  if (process.platform === 'darwin') {
    const script = `try
  POSIX path of (choose file of type {"com.apple.application-bundle"} with prompt "Erlaubte App auswaehlen" default location (POSIX file "/Applications" as alias))
on error
  return ""
end try`
    return new Promise((resolve) => {
      execFile('osascript', ['-e', script], { timeout: 180000 }, (err, stdout) => {
        if (err) return resolve(null)
        const selected = (stdout || '').trim().replace(/\/+$/, '')
        resolve(selected || null)
      })
    })
  }

  if (process.platform === 'linux') {
    return new Promise((resolve) => {
      execFile(
        'zenity',
        ['--file-selection', '--title=Erlaubte App auswaehlen'],
        { timeout: 180000 },
        (err, stdout) => {
          if (err) return resolve(null)
          resolve((stdout || '').trim() || null)
        }
      )
    })
  }

  return new Promise((resolve) => {
    const psScript = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$f = New-Object System.Windows.Forms.Form
$f.TopMost = $true
$f.StartPosition = 'CenterScreen'
$f.Width = 1
$f.Height = 1
$f.ShowInTaskbar = $false
$f.Opacity = 0
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'Erlaubte Anwendung (.exe) auswaehlen'
$dlg.Filter = 'Programme (*.exe)|*.exe'
$dlg.InitialDirectory = $env:ProgramFiles
$f.Show()
$f.Activate()
$res = $dlg.ShowDialog($f)
$f.Close()
$f.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dlg.FileName }
`
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 180000 },
      (err, stdout) => {
        if (err) return resolve(null)
        const selected = (stdout || '').trim()
        resolve(selected || null)
      }
    )
  })
}
