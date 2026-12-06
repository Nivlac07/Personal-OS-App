import fs from 'fs'
import path from 'path'
import http from 'http'
import crypto from 'crypto'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import {
  LernappStore,
  listModuleFiles,
  pickFolderNative
} from '../main/store.ts'
import { InternetGuardProxy } from '../main/internetGuard.ts'
import { OllamaOnDemandProxy } from '../main/ollamaOnDemand.ts'
import { T3Manager } from '../main/t3Manager.ts'
import { T3ReverseProxy } from '../main/t3Proxy.ts'
import {
  checkSandboxAccess,
  getEffectiveAllowedRoots,
  syncSandboxPolicyAndHooks
} from '../main/sandbox.ts'
import {
  clearAppLaunchLogs,
  getAppLaunchLogs,
  isDangerousExecutable,
  launchFileInWhitelistedApp,
  launchWhitelistedApp,
  pickExecutableNative
} from '../main/appLauncher.ts'
import { fetchCalendarEvents, invalidateCalendarCache } from '../main/calendar.ts'
import {
  buildDailyBriefing,
  searchContentInSandbox,
  triggerWhitelistedWebhook
} from '../main/localSearch.ts'
import {
  clearAssistantHistory,
  executePersonalRoutine,
  extractAnkiCardsFromText,
  getAssistantHistory,
  processSmartVoiceCommand
} from '../main/voiceBrain.ts'
import {
  applyCardReview,
  checkAnkiConnectStatus,
  computeStudyStats,
  createCard,
  exportCardsToAnkiText,
  mergeImportedCards,
  parseAnkiTextImport,
  pullCardsFromAnkiConnect,
  pushCardsToAnkiConnect,
  scanModuleAnkiFiles,
  twoWaySyncWithAnkiConnect
} from '../main/ankiEngine.ts'
import type { StoragePathsConfig, T3ThreadSummary, WorkspaceSnapshot } from '../shared/types.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..', '..')
const webDir = path.join(rootDir, 'dist', 'web')

const APP_PORT = Number(process.env.LERNAPP_PORT || 4330)
const APP_HOST = (process.env.LERNAPP_HOST || '127.0.0.1').trim() || '127.0.0.1'
const APP_ORIGIN = `http://${APP_HOST === '0.0.0.0' ? '127.0.0.1' : APP_HOST}:${APP_PORT}`
const SESSION_TOKEN =
  (process.env.LERNAPP_STATIC_TOKEN || '').trim() || crypto.randomBytes(24).toString('hex')
const BRIDGE_ONLY = process.env.LERNAPP_BRIDGE_ONLY === '1'

const store = new LernappStore()
const initialSettings = store.getSettings()

const internetGuard = new InternetGuardProxy(
  initialSettings.internetProxyPort,
  initialSettings.internetPolicy,
  (allowedHost) => {
    store.addUserAllowedDomain(allowedHost)
    internetGuard.updatePolicy(store.getSettings().internetPolicy)
    broadcastSse('workspace_changed', { reason: 'domain_allowed', host: allowedHost })
  }
)

const t3Manager = new T3Manager(initialSettings)
const ollamaProxy = new OllamaOnDemandProxy({
  proxyPort: initialSettings.ollamaProxyPort || 4334,
  idleStopMinutes: initialSettings.ollamaIdleStopMinutes ?? 3
})
const t3Proxy = new T3ReverseProxy({
  proxyPort: initialSettings.t3ProxyPort,
  getTargetUrl: () => t3Manager.getEffectiveTargetUrl(),
  appOrigin: APP_ORIGIN,
  t3Manager,
  getHideSidebar: () => store.getSettings().hideT3SidebarInEmbed
})

let cachedThreads: T3ThreadSummary[] = []
let lastThreadSyncAt = 0
const sseClients = new Set<http.ServerResponse>()

function broadcastSse(event: string, payload: unknown): void {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
  for (const res of sseClients) {
    try {
      res.write(frame)
    } catch {
      sseClients.delete(res)
    }
  }
}

t3Manager.on('status', (status) => {
  broadcastSse('t3_status', status)
})

ollamaProxy.on('status', (status) => {
  broadcastSse('ollama_status', status)
})

internetGuard.on('approval_request', (req) => {
  broadcastSse('internet_approval', req)
})

internetGuard.on('approval_resolved', (info) => {
  broadcastSse('internet_approval_resolved', info)
})

internetGuard.on('log', (entry) => {
  broadcastSse('internet_log', entry)
})

async function refreshThreads(force = false): Promise<T3ThreadSummary[]> {
  const now = Date.now()
  if (!force && now - lastThreadSyncAt < 3000) {
    return cachedThreads
  }
  lastThreadSyncAt = now
  cachedThreads = await t3Manager.listThreadsForModules(store.getModules())
  return cachedThreads
}

function getAllowedRootsNow(): string[] {
  return getEffectiveAllowedRoots(
    store.getSettings().sandbox,
    store.getSpaces(),
    store.getModules()
  )
}

function syncSandbox(syncGlobalClaudeDir = false): { policyPath: string; hookedConfigs: string[] } {
  const settings = store.getSettings()
  const storage = store.getStoragePaths()
  return syncSandboxPolicyAndHooks({
    dataDir: storage.dataDir,
    projectRootDir: rootDir,
    ollamaConfigDir: storage.ollamaConfigDir,
    sandbox: settings.sandbox,
    effectiveRoots: getAllowedRootsNow(),
    syncGlobalClaudeDir
  })
}

function buildSnapshot(): WorkspaceSnapshot {
  const settings = store.getSettings()
  const spaces = store.getSpaces()
  const modules = store.getModules()
  const tasks = store.getTasks()
  const lists = store.getLists()
  const reminders = store.getReminders()
  const dueReminders = store.getDueReminders()
  const routines = store.getRoutines()
  const inbox = store.getInbox()
  const assistantHistory = getAssistantHistory()
  const effectiveAllowedRoots = getEffectiveAllowedRoots(settings.sandbox, spaces, modules)
  const cards = store.getCards()
  const reviewLogs = store.getReviewLogs()
  const platform: 'win32' | 'darwin' | 'linux' =
    process.platform === 'darwin' ? 'darwin' : process.platform === 'linux' ? 'linux' : 'win32'
  return {
    platform,
    storagePaths: store.getStoragePaths(),
    settings,
    t3Status: t3Manager.getStatus(),
    ollamaStatus: ollamaProxy.getStatus(),
    spaces,
    modules,
    tasks,
    lists,
    reminders,
    dueReminders,
    routines,
    inbox,
    assistantHistory,
    effectiveAllowedRoots,
    threads: cachedThreads,
    cards,
    stats: computeStudyStats(modules, tasks, cards, reviewLogs, settings.dailyCardGoal),
    internetLogs: internetGuard.getLogs(),
    appLaunchLogs: getAppLaunchLogs(),
    pendingInternetApprovals: internetGuard.getPendingApprovals(),
    sessionAllowedDomains: internetGuard.getSessionAllowedDomains()
  }
}

function openPathInOsFileManager(targetPath: string): void {
  if (process.platform === 'win32') {
    spawn('explorer.exe', [targetPath], { detached: true, stdio: 'ignore' }).unref()
  } else if (process.platform === 'darwin') {
    spawn('open', [targetPath], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [targetPath], { detached: true, stdio: 'ignore' }).unref()
  }
}

function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 20 * 1024 * 1024) {
        reject(new Error('Payload too large'))
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) return resolve({} as T)
      try {
        resolve(JSON.parse(raw) as T)
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const buf = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(buf.byteLength),
    'cache-control': 'no-store'
  })
  res.end(buf)
}

function checkAuth(req: http.IncomingMessage, url: URL): boolean {
  const headerToken = req.headers['x-lernapp-token']
  if (typeof headerToken === 'string' && headerToken === SESSION_TOKEN) return true
  const queryToken = url.searchParams.get('token')
  if (queryToken && queryToken === SESSION_TOKEN) return true
  return false
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
}

function serveStatic(res: http.ServerResponse, urlPath: string): void {
  if (BRIDGE_ONLY) {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('KI-Hub Proxmox T3 Bridge läuft. API-Zugriff erfordert x-lernapp-token.')
    return
  }
  if (urlPath === '/' || urlPath === '/index.html') {
    const htmlPath = path.join(webDir, 'index.html')
    if (!fs.existsSync(htmlPath)) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Frontend noch nicht gebaut. Bitte "npm run build" ausführen.')
      return
    }
    const html = fs.readFileSync(htmlPath, 'utf8').replace('__LERNAPP_TOKEN__', SESSION_TOKEN)
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' })
    res.end(html)
    return
  }

  const safeRel = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '')
  const fullPath = path.join(webDir, safeRel)
  if (!fullPath.startsWith(webDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }

  const ext = path.extname(fullPath).toLowerCase()
  res.writeHead(200, { 'content-type': MIME_TYPES[ext] || 'application/octet-stream' })
  fs.createReadStream(fullPath).pipe(res)
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
  if (!checkAuth(req, url)) {
    sendJson(res, 401, { error: 'Unauthorized' })
    return
  }

  const method = req.method || 'GET'
  const pathname = url.pathname

  // SSE stream
  if (method === 'GET' && pathname === '/api/events') {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive'
    })
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`)
    sseClients.add(res)
    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n')
      } catch {
        clearInterval(heartbeat)
        sseClients.delete(res)
      }
    }, 20000)
    req.on('close', () => {
      clearInterval(heartbeat)
      sseClients.delete(res)
    })
    return
  }

  // Snapshot
  if (method === 'GET' && pathname === '/api/snapshot') {
    if (url.searchParams.get('refreshThreads') === '1') {
      await refreshThreads(true).catch(() => {})
    }
    sendJson(res, 200, buildSnapshot())
    return
  }

  // Settings
  if (method === 'POST' && pathname === '/api/settings') {
    const body = await readJsonBody<Record<string, unknown>>(req)
    // Hard security check: never allow shells / dangerous system binaries into appLauncher whitelist
    if (body.appLauncher && typeof body.appLauncher === 'object') {
      const al = body.appLauncher as { apps?: Array<{ executablePath?: string; name?: string }> }
      if (Array.isArray(al.apps)) {
        const forbidden = al.apps.find(
          (a) => a.executablePath && isDangerousExecutable(a.executablePath)
        )
        if (forbidden) {
          sendJson(res, 403, {
            error: `Sicherheitsblock: „${forbidden.name || forbidden.executablePath}“ ist ein System-/Shell-Programm und darf nicht freigegeben werden.`
          })
          return
        }
      }
    }
    const prevSettings = store.getSettings()
    const updated = store.updateSettings(body)
    internetGuard.updatePolicy(updated.internetPolicy)
    t3Manager.updateSettings(updated)
    ollamaProxy.updateIdleMinutes(updated.ollamaIdleStopMinutes ?? 3)
    invalidateCalendarCache()
    if (updated.voice.gamingMode) {
      await ollamaProxy.stopOllama(true).catch(() => {})
    }
    const t3ConnectionChanged =
      prevSettings.t3Mode !== updated.t3Mode ||
      prevSettings.t3RemoteUrl !== updated.t3RemoteUrl ||
      prevSettings.t3RemoteHubUrl !== updated.t3RemoteHubUrl ||
      prevSettings.t3RemoteHubToken !== updated.t3RemoteHubToken
    if (t3ConnectionChanged) {
      await t3Manager.restart().catch(() => {})
      if (t3Manager.getStatus().ready) {
        for (const mod of store.getModules()) {
          if (mod.folderPath) {
            const pid = await t3Manager.addProject(mod.folderPath, mod.name).catch(() => null)
            if (pid && pid !== mod.t3ProjectId) store.updateModule(mod.id, { t3ProjectId: pid })
          }
        }
        await refreshThreads(true).catch(() => {})
      }
    }
    syncSandbox(false)
    broadcastSse('workspace_changed', { reason: 'settings_updated' })
    sendJson(res, 200, { settings: updated, t3Status: t3Manager.getStatus() })
    return
  }

  // 1-Click Gaming / Cloud-Voice Mode toggle (frees GPU/VRAM & routes voice to Cloud)
  if (method === 'POST' && pathname === '/api/voice/gaming-mode') {
    const body = await readJsonBody<{ enabled?: boolean }>(req)
    const enabled = Boolean(body.enabled)
    const updated = store.updateSettings({
      voice: {
        ...store.getSettings().voice,
        gamingMode: enabled
      }
    })
    if (enabled) {
      await ollamaProxy.stopOllama(true).catch(() => {})
    }
    broadcastSse('workspace_changed', { reason: 'gaming_mode_changed', enabled })
    sendJson(res, 200, { settings: updated, ollamaStatus: ollamaProxy.getStatus() })
    return
  }

  // OS-wide Voice Trigger endpoint (for Windows shortcut / macOS Shortcut / StreamDeck)
  if ((method === 'POST' || method === 'GET') && pathname === '/api/voice/trigger') {
    broadcastSse('voice_trigger', { triggeredAt: new Date().toISOString() })
    sendJson(res, 200, { ok: true })
    return
  }

  // Direct sandbox file open in whitelisted app (used by Assistant History & Content Search)
  if (method === 'POST' && pathname === '/api/apps/open-file') {
    const body = await readJsonBody<{ filePath?: string; appName?: string }>(req)
    if (!body.filePath?.trim()) {
      sendJson(res, 400, { error: 'Dateipfad fehlt.' })
      return
    }
    const resLaunch = launchFileInWhitelistedApp(
      store.getSettings().appLauncher,
      store.getSettings().sandbox,
      getAllowedRootsNow(),
      {
        fileQuery: body.filePath.trim(),
        appQuery: body.appName || null
      }
    )
    broadcastSse('workspace_changed', { reason: 'file_opened_in_app' })
    sendJson(res, resLaunch.ok ? 200 : 403, resLaunch)
    return
  }

  // Whitelisted App Launcher endpoints
  if (method === 'POST' && pathname === '/api/apps/rescan') {
    const updated = store.rescanInstalledApps()
    broadcastSse('workspace_changed', { reason: 'apps_rescanned' })
    sendJson(res, 200, { appLauncher: updated.appLauncher })
    return
  }

  if (method === 'POST' && pathname === '/api/apps/pick-executable') {
    const chosen = await pickExecutableNative()
    if (chosen && isDangerousExecutable(chosen)) {
      sendJson(res, 403, {
        error: 'Shells und Systemprogramme (cmd, PowerShell, Terminal usw.) sind aus Sicherheitsgründen gesperrt.'
      })
      return
    }
    sendJson(res, 200, { path: chosen })
    return
  }

  if (method === 'POST' && pathname === '/api/apps/test-launch') {
    const body = await readJsonBody<{ appName?: string }>(req)
    if (!body.appName?.trim()) {
      sendJson(res, 400, { error: 'App-Name fehlt.' })
      return
    }
    const result = launchWhitelistedApp(store.getSettings().appLauncher, body.appName.trim())
    broadcastSse('workspace_changed', { reason: 'app_launched' })
    sendJson(res, result.ok ? 200 : 403, result)
    return
  }

  if (method === 'POST' && pathname === '/api/apps/clear-logs') {
    clearAppLaunchLogs()
    broadcastSse('workspace_changed', { reason: 'app_logs_cleared' })
    sendJson(res, 200, { ok: true })
    return
  }

  // Sandbox verification & optional global Claude CLI hook sync
  if (method === 'POST' && pathname === '/api/sandbox/check-path') {
    const body = await readJsonBody<{ targetPath?: string }>(req)
    const result = checkSandboxAccess(
      body.targetPath || '',
      store.getSettings().sandbox,
      getAllowedRootsNow()
    )
    sendJson(res, 200, result)
    return
  }

  if (method === 'POST' && pathname === '/api/sandbox/sync-global-claude') {
    const synced = syncSandbox(true)
    sendJson(res, 200, { ok: true, ...synced })
    return
  }

  // Stop local Ollama immediately to free VRAM/RAM
  if (method === 'POST' && pathname === '/api/ollama/stop') {
    await ollamaProxy.stopOllama(true)
    sendJson(res, 200, { ollamaStatus: ollamaProxy.getStatus() })
    return
  }

  // Internet temporary allow / revoke
  if (method === 'POST' && pathname === '/api/internet/temporary-allow') {
    const body = await readJsonBody<{ minutes?: number }>(req)
    const minutes = Number(body.minutes || 0)
    const current = store.getSettings()
    const temporaryAllowUntil =
      minutes > 0 ? new Date(Date.now() + minutes * 60 * 1000).toISOString() : null
    const updated = store.updateSettings({
      internetPolicy: {
        ...current.internetPolicy,
        temporaryAllowUntil
      }
    })
    internetGuard.updatePolicy(updated.internetPolicy)
    broadcastSse('workspace_changed', { reason: 'temp_internet_changed' })
    sendJson(res, 200, { settings: updated })
    return
  }

  // Internet approval resolution
  const approvalMatch = pathname.match(/^\/api\/internet\/approvals\/([^/]+)$/)
  if (method === 'POST' && approvalMatch) {
    const id = decodeURIComponent(approvalMatch[1])
    const body = await readJsonBody<{ action?: 'once' | 'session' | 'always' | 'block' }>(req)
    const action = body.action || 'block'
    const ok = internetGuard.resolveApproval(id, action)
    sendJson(res, ok ? 200 : 404, { ok })
    return
  }

  if (method === 'POST' && pathname === '/api/internet/clear-logs') {
    internetGuard.clearLogs()
    sendJson(res, 200, { ok: true })
    return
  }

  if (method === 'POST' && pathname === '/api/internet/clear-session') {
    internetGuard.clearSessionAllowed()
    broadcastSse('workspace_changed', { reason: 'session_cleared' })
    sendJson(res, 200, { ok: true })
    return
  }

  // T3 Code control
  if (method === 'POST' && pathname === '/api/t3/restart') {
    await t3Manager.restart()
    sendJson(res, 200, { t3Status: t3Manager.getStatus() })
    return
  }

  if (method === 'POST' && pathname === '/api/t3/mint-pair') {
    const token = await t3Manager.mintPairingToken()
    sendJson(res, 200, { token, t3Status: t3Manager.getStatus() })
    return
  }

  // Remote / Central Proxmox T3 Code bridge & diagnostics
  if (method === 'GET' && pathname === '/api/t3/bridge-ping') {
    sendJson(res, 200, {
      ok: true,
      mode: t3Manager.isRemoteMode() ? 'remote' : 'local',
      t3Ready: t3Manager.getStatus().ready,
      serverUrl: t3Manager.getEffectiveTargetUrl()
    })
    return
  }

  if (method === 'POST' && pathname === '/api/t3/test-remote') {
    const body = await readJsonBody<{ url?: string; hubUrl?: string; hubToken?: string }>(req)
    const result = await t3Manager.testRemoteConnection(body.url, body.hubUrl, body.hubToken)
    sendJson(res, 200, result)
    return
  }

  if (method === 'POST' && pathname === '/api/t3/remote-project-add') {
    const body = await readJsonBody<{ folderPath?: string; title?: string }>(req)
    const folderPath = (body.folderPath || '').trim()
    const title = (body.title || '').trim() || path.basename(folderPath || 'Projekt')
    if (!folderPath) {
      sendJson(res, 400, { error: 'folderPath fehlt.' })
      return
    }
    const projectId = await t3Manager.addProject(folderPath, title)
    sendJson(res, 200, { projectId })
    return
  }

  if (method === 'POST' && pathname === '/api/t3/remote-project-remove') {
    const body = await readJsonBody<{ projectIdOrPath?: string }>(req)
    if (body.projectIdOrPath?.trim()) {
      await t3Manager.removeProject(body.projectIdOrPath.trim())
    }
    sendJson(res, 200, { ok: true })
    return
  }

  if (method === 'POST' && pathname === '/api/t3/remote-threads') {
    const body = await readJsonBody<{ modules?: import('../shared/types.ts').LearningModule[] }>(req)
    const mods = Array.isArray(body.modules) ? body.modules : []
    const threads = await t3Manager.listThreadsForModules(mods)
    sendJson(res, 200, { threads })
    return
  }

  if (method === 'POST' && pathname === '/api/t3/remote-thread-start') {
    const body = await readJsonBody<{
      module?: import('../shared/types.ts').LearningModule
      message?: string
      title?: string
    }>(req)
    if (!body.module || !body.message?.trim()) {
      sendJson(res, 400, { error: 'module und message erforderlich.' })
      return
    }
    const result = await t3Manager.startThread(body.module, body.message.trim(), body.title)
    sendJson(res, 200, result)
    return
  }

  // Update customizable storage locations (App state, Anki folder, T3 home, Ollama config)
  if (method === 'POST' && pathname === '/api/storage-paths') {
    const body = await readJsonBody<{
      paths?: Partial<StoragePathsConfig>
      mode?: 'copy_existing' | 'use_target'
    }>(req)
    const result = store.updateStoragePaths(body.paths || {}, body.mode || 'copy_existing')
    const updatedSettings = store.getSettings()
    internetGuard.updatePolicy(updatedSettings.internetPolicy)
    t3Manager.updateSettings(updatedSettings)
    if (result.t3BaseDirChanged) {
      await t3Manager.restart().catch(() => {})
    }
    syncSandbox(false)
    await refreshThreads(true).catch(() => {})
    broadcastSse('workspace_changed', { reason: 'storage_paths_updated' })
    sendJson(res, 200, {
      storagePaths: result.storagePaths,
      t3Restarted: result.t3BaseDirChanged
    })
    return
  }

  // Graceful app shutdown (for windowless native app mode)
  if (method === 'POST' && pathname === '/api/system/shutdown') {
    sendJson(res, 200, { ok: true })
    setTimeout(() => {
      process.emit('SIGTERM', 'SIGTERM')
    }, 150)
    return
  }

  // Open any local path in Windows Explorer / macOS Finder
  if (method === 'POST' && pathname === '/api/system/open-path') {
    const body = await readJsonBody<{ targetPath?: string }>(req)
    const target = (body.targetPath || '').trim()
    if (!target || !fs.existsSync(target)) {
      sendJson(res, 400, { error: 'Pfad existiert nicht.' })
      return
    }
    openPathInOsFileManager(target)
    sendJson(res, 200, { ok: true })
    return
  }

  // Native folder picker & subfolder scanner
  if (method === 'POST' && pathname === '/api/system/pick-folder') {
    const body = await readJsonBody<{ initialDir?: string }>(req)
    const chosen = await pickFolderNative(body.initialDir || store.getSettings().defaultStudyRoot)
    sendJson(res, 200, { path: chosen })
    return
  }

  if (method === 'POST' && pathname === '/api/system/scan-subfolders') {
    const body = await readJsonBody<{ rootPath?: string }>(req)
    const rootPath = (body.rootPath || '').trim()
    if (!rootPath || !fs.existsSync(rootPath)) {
      sendJson(res, 400, { error: 'Ordner existiert nicht.' })
      return
    }
    const sandboxCheck = checkSandboxAccess(rootPath, store.getSettings().sandbox, getAllowedRootsNow())
    if (!sandboxCheck.allowed) {
      sendJson(res, 403, { error: sandboxCheck.reason })
      return
    }
    const entries = fs
      .readdirSync(rootPath, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== 'node_modules')
      .map((d) => ({
        name: d.name,
        folderPath: path.join(rootPath, d.name)
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'))
    sendJson(res, 200, { subfolders: entries })
    return
  }

  // Spaces CRUD (Lernapp, Projekte, Custom Spaces)
  if (method === 'POST' && pathname === '/api/spaces') {
    const body = await readJsonBody<{
      name?: string
      description?: string
      kind?: 'learning' | 'projects' | 'custom'
      icon?: 'book' | 'code' | 'folder' | 'sparkles' | 'home' | 'rocket' | 'cpu' | 'briefcase'
      color?: string
      defaultRootPath?: string
      features?: Partial<{
        anki: boolean
        exams: boolean
        tasks: boolean
        files: boolean
        stats: boolean
      }>
    }>(req)
    if (!body.name?.trim()) {
      sendJson(res, 400, { error: 'Bereichsname fehlt.' })
      return
    }
    const space = store.createSpace({
      name: body.name,
      description: body.description,
      kind: body.kind,
      icon: body.icon,
      color: body.color,
      defaultRootPath: body.defaultRootPath,
      features: body.features
    })
    syncSandbox(false)
    broadcastSse('workspace_changed', { reason: 'space_created', spaceId: space.id })
    sendJson(res, 201, { space })
    return
  }

  const spaceMatch = pathname.match(/^\/api\/spaces\/([^/]+)$/)
  if (spaceMatch) {
    const spaceId = decodeURIComponent(spaceMatch[1])
    if (method === 'PATCH') {
      const body = await readJsonBody<Record<string, unknown>>(req)
      const updated = store.updateSpace(spaceId, body)
      if (!updated) {
        sendJson(res, 404, { error: 'Bereich nicht gefunden.' })
        return
      }
      syncSandbox(false)
      broadcastSse('workspace_changed', { reason: 'space_updated', spaceId })
      sendJson(res, 200, { space: updated })
      return
    }
    if (method === 'DELETE') {
      const removed = store.deleteSpace(spaceId)
      if (!removed) {
        sendJson(res, 400, { error: 'Letzter Bereich kann nicht gelöscht werden.' })
        return
      }
      broadcastSse('workspace_changed', { reason: 'space_deleted', spaceId })
      sendJson(res, 200, { ok: true })
      return
    }
  }

  // Optional local Piper TTS synthesis proxy
  if (method === 'POST' && pathname === '/api/voice/piper') {
    const body = await readJsonBody<{ text?: string }>(req)
    const piperUrl = store.getSettings().voice.piperUrl.trim()
    if (!piperUrl || !body.text?.trim()) {
      sendJson(res, 400, { error: 'Piper-URL oder Text fehlt.' })
      return
    }
    try {
      const up = await fetch(piperUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: body.text.trim() })
      })
      if (!up.ok) {
        sendJson(res, 502, { error: `Piper HTTP ${up.status}` })
        return
      }
      const arr = Buffer.from(await up.arrayBuffer())
      res.writeHead(200, { 'content-type': 'audio/wav', 'content-length': String(arr.byteLength) })
      res.end(arr)
    } catch (err) {
      sendJson(res, 502, { error: err instanceof Error ? err.message : 'Piper Fehler' })
    }
    return
  }

  // Modules / Projects CRUD
  if (method === 'POST' && pathname === '/api/modules') {
    const body = await readJsonBody<{
      spaceId?: string
      name?: string
      color?: string
      folderPath?: string
      examDate?: string | null
      notes?: string
      scanAnki?: boolean
    }>(req)
    const name = (body.name || '').trim()
    const folderPath = (body.folderPath || '').trim()
    if (!name) {
      sendJson(res, 400, { error: 'Name fehlt.' })
      return
    }
    if (folderPath) {
      const sandboxCheck = checkSandboxAccess(
        folderPath,
        store.getSettings().sandbox,
        getAllowedRootsNow()
      )
      if (!sandboxCheck.allowed) {
        sendJson(res, 403, {
          error: `${sandboxCheck.reason} Füge den Ordner zuerst unter Einstellungen → KI-Sandbox hinzu.`
        })
        return
      }
    }
    if (folderPath && !fs.existsSync(folderPath)) {
      fs.mkdirSync(folderPath, { recursive: true })
    }
    let t3ProjectId: string | null = null
    if (folderPath) {
      t3ProjectId = await t3Manager.addProject(folderPath, name)
    }
    const mod = store.createModule({
      spaceId: body.spaceId,
      name,
      color: body.color,
      folderPath,
      examDate: body.examDate || null,
      notes: body.notes || '',
      t3ProjectId
    })

    let ankiImported = 0
    if (body.scanAnki !== false && folderPath) {
      const scan = scanModuleAnkiFiles(mod, store.getCards())
      if (scan.added.length > 0) {
        store.setCards([...store.getCards(), ...scan.added])
        ankiImported = scan.added.length
      }
    }

    await refreshThreads(true).catch(() => {})
    broadcastSse('workspace_changed', { reason: 'module_created', moduleId: mod.id })
    sendJson(res, 201, { module: mod, ankiImported })
    return
  }

  const modMatch = pathname.match(/^\/api\/modules\/([^/]+)(?:\/(.+))?$/)
  if (modMatch) {
    const modId = decodeURIComponent(modMatch[1])
    const subAction = modMatch[2] || ''
    const mod = store.getModuleById(modId)
    if (!mod) {
      sendJson(res, 404, { error: 'Modul nicht gefunden.' })
      return
    }

    if (method === 'PATCH' && !subAction) {
      const body = await readJsonBody<Record<string, unknown>>(req)
      const updated = store.updateModule(modId, body)
      broadcastSse('workspace_changed', { reason: 'module_updated', moduleId: modId })
      sendJson(res, 200, { module: updated })
      return
    }

    if (method === 'DELETE' && !subAction) {
      const removed = store.deleteModule(modId)
      if (removed?.t3ProjectId || removed?.folderPath) {
        await t3Manager.removeProject(removed.t3ProjectId || removed.folderPath).catch(() => {})
      }
      await refreshThreads(true).catch(() => {})
      broadcastSse('workspace_changed', { reason: 'module_deleted', moduleId: modId })
      sendJson(res, 200, { ok: true })
      return
    }

    if (method === 'GET' && subAction === 'files') {
      const sandboxCheck = checkSandboxAccess(
        mod.folderPath,
        store.getSettings().sandbox,
        getAllowedRootsNow()
      )
      if (!sandboxCheck.allowed) {
        sendJson(res, 403, { error: sandboxCheck.reason })
        return
      }
      const files = listModuleFiles(mod.folderPath)
      sendJson(res, 200, { files, rootPath: mod.folderPath })
      return
    }

    if (method === 'POST' && subAction === 'scan-anki') {
      const scan = scanModuleAnkiFiles(mod, store.getCards())
      if (scan.added.length > 0) {
        store.setCards([...store.getCards(), ...scan.added])
      }
      broadcastSse('workspace_changed', { reason: 'anki_scanned', moduleId: modId })
      sendJson(res, 200, {
        added: scan.added.length,
        skipped: scan.skipped,
        filesScanned: scan.filesScanned
      })
      return
    }

    if (method === 'POST' && subAction === 'open-path') {
      const body = await readJsonBody<{ targetPath?: string }>(req)
      const target = (body.targetPath || mod.folderPath || '').trim()
      if (!target || !fs.existsSync(target)) {
        sendJson(res, 400, { error: 'Pfad existiert nicht.' })
        return
      }
      openPathInOsFileManager(target)
      sendJson(res, 200, { ok: true })
      return
    }
  }

  // Threads
  if (method === 'GET' && pathname === '/api/threads') {
    const threads = await refreshThreads(true)
    sendJson(res, 200, { threads })
    return
  }

  if (method === 'POST' && pathname === '/api/threads/start') {
    const body = await readJsonBody<{ moduleId?: string; message?: string; title?: string }>(req)
    const mod = body.moduleId ? store.getModuleById(body.moduleId) : undefined
    if (!mod) {
      sendJson(res, 400, { error: 'Modul nicht gefunden.' })
      return
    }
    const message = (body.message || '').trim()
    if (!message) {
      sendJson(res, 400, { error: 'Nachricht fehlt.' })
      return
    }
    const result = await t3Manager.startThread(mod, message, body.title)
    await refreshThreads(true).catch(() => {})
    broadcastSse('workspace_changed', { reason: 'thread_started' })
    sendJson(res, 201, result)
    return
  }

  // Tasks CRUD (supports global, space-scoped, and module-scoped ToDos!)
  if (method === 'POST' && pathname === '/api/tasks') {
    const body = await readJsonBody<{
      spaceId?: string | null
      moduleId?: string | null
      title?: string
      dueAt?: string | null
      estimatedMinutes?: number | null
      priority?: 'low' | 'medium' | 'high'
      notes?: string
    }>(req)
    if (!body.title?.trim()) {
      sendJson(res, 400, { error: 'Titel erforderlich.' })
      return
    }
    const task = store.createTask({
      spaceId: body.spaceId,
      moduleId: body.moduleId ?? null,
      title: body.title,
      dueAt: body.dueAt || null,
      estimatedMinutes: body.estimatedMinutes ?? null,
      priority: body.priority || 'medium',
      notes: body.notes || ''
    })
    broadcastSse('workspace_changed', { reason: 'task_created' })
    sendJson(res, 201, { task })
    return
  }

  const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/)
  if (taskMatch) {
    const taskId = decodeURIComponent(taskMatch[1])
    if (method === 'PATCH') {
      const body = await readJsonBody<Record<string, unknown>>(req)
      const updated = store.updateTask(taskId, body)
      if (!updated) {
        sendJson(res, 404, { error: 'Aufgabe nicht gefunden.' })
        return
      }
      broadcastSse('workspace_changed', { reason: 'task_updated' })
      sendJson(res, 200, { task: updated })
      return
    }
    if (method === 'DELETE') {
      const deleted = store.deleteTask(taskId)
      broadcastSse('workspace_changed', { reason: 'task_deleted' })
      sendJson(res, deleted ? 200 : 404, { ok: deleted })
      return
    }
  }

  // Custom Lists CRUD
  if (method === 'POST' && pathname === '/api/lists') {
    const body = await readJsonBody<{
      name?: string
      description?: string
      color?: string
      spaceId?: string | null
      items?: string[]
    }>(req)
    if (!body.name?.trim()) {
      sendJson(res, 400, { error: 'Listenname fehlt.' })
      return
    }
    const list = store.createList({
      name: body.name,
      description: body.description,
      color: body.color,
      spaceId: body.spaceId ?? null,
      items: body.items || []
    })
    broadcastSse('workspace_changed', { reason: 'list_created', listId: list.id })
    sendJson(res, 201, { list })
    return
  }

  const listItemMatch = pathname.match(/^\/api\/lists\/([^/]+)\/items(?:\/([^/]+))?$/)
  if (listItemMatch) {
    const listId = decodeURIComponent(listItemMatch[1])
    const itemId = listItemMatch[2] ? decodeURIComponent(listItemMatch[2]) : null
    if (method === 'POST' && !itemId) {
      const body = await readJsonBody<{ text?: string; items?: string[] }>(req)
      const items = Array.isArray(body.items)
        ? body.items
        : body.text
          ? [body.text]
          : []
      const updated = store.addListItems(listId, items)
      if (!updated) {
        sendJson(res, 404, { error: 'Liste nicht gefunden.' })
        return
      }
      broadcastSse('workspace_changed', { reason: 'list_item_added', listId })
      sendJson(res, 201, { list: updated })
      return
    }
    if (method === 'PATCH' && itemId) {
      const body = await readJsonBody<{ text?: string; checked?: boolean }>(req)
      const updated = store.updateListItem(listId, itemId, body)
      if (!updated) {
        sendJson(res, 404, { error: 'Eintrag nicht gefunden.' })
        return
      }
      broadcastSse('workspace_changed', { reason: 'list_item_updated', listId })
      sendJson(res, 200, { list: updated })
      return
    }
    if (method === 'DELETE' && itemId) {
      const updated = store.deleteListItem(listId, itemId)
      if (!updated) {
        sendJson(res, 404, { error: 'Liste nicht gefunden.' })
        return
      }
      broadcastSse('workspace_changed', { reason: 'list_item_deleted', listId })
      sendJson(res, 200, { list: updated })
      return
    }
  }

  const listMatch = pathname.match(/^\/api\/lists\/([^/]+)$/)
  if (listMatch) {
    const listId = decodeURIComponent(listMatch[1])
    if (method === 'PATCH') {
      const body = await readJsonBody<Record<string, unknown>>(req)
      const updated = store.updateList(listId, body)
      if (!updated) {
        sendJson(res, 404, { error: 'Liste nicht gefunden.' })
        return
      }
      broadcastSse('workspace_changed', { reason: 'list_updated', listId })
      sendJson(res, 200, { list: updated })
      return
    }
    if (method === 'DELETE') {
      const ok = store.deleteList(listId)
      broadcastSse('workspace_changed', { reason: 'list_deleted', listId })
      sendJson(res, ok ? 200 : 404, { ok })
      return
    }
  }

  // Reminders & Active Timers CRUD
  if (method === 'POST' && pathname === '/api/reminders') {
    const body = await readJsonBody<{
      title?: string
      notes?: string
      spaceId?: string | null
      moduleId?: string | null
      recurrence?: 'none' | 'daily' | 'weekly' | 'monthly_end' | 'monthly_day' | 'interval_minutes'
      recurrenceValue?: number | null
      timeOfDay?: string | null
      dueAt?: string | null
    }>(req)
    if (!body.title?.trim()) {
      sendJson(res, 400, { error: 'Erinnerungstitel fehlt.' })
      return
    }
    const reminder = store.createReminder({
      title: body.title,
      notes: body.notes,
      spaceId: body.spaceId ?? null,
      moduleId: body.moduleId ?? null,
      recurrence: body.recurrence || 'none',
      recurrenceValue: body.recurrenceValue ?? null,
      timeOfDay: body.timeOfDay ?? null,
      dueAt: body.dueAt ?? null
    })
    broadcastSse('workspace_changed', { reason: 'reminder_created', reminderId: reminder.id })
    sendJson(res, 201, { reminder })
    return
  }

  if (method === 'POST' && pathname === '/api/reminders/consume-due') {
    const body = await readJsonBody<{ ids?: string[] }>(req)
    const delivered = store.consumeDueReminders(body.ids)
    broadcastSse('workspace_changed', { reason: 'reminders_consumed' })
    sendJson(res, 200, { delivered })
    return
  }

  const reminderSnoozeMatch = pathname.match(/^\/api\/reminders\/([^/]+)\/snooze$/)
  if (method === 'POST' && reminderSnoozeMatch) {
    const id = decodeURIComponent(reminderSnoozeMatch[1])
    const body = await readJsonBody<{ minutes?: number }>(req)
    const reminder = store.snoozeReminder(id, Number(body.minutes || 60))
    if (!reminder) {
      sendJson(res, 404, { error: 'Erinnerung nicht gefunden.' })
      return
    }
    broadcastSse('workspace_changed', { reason: 'reminder_snoozed', reminderId: id })
    sendJson(res, 200, { reminder })
    return
  }

  const reminderMatch = pathname.match(/^\/api\/reminders\/([^/]+)$/)
  if (reminderMatch) {
    const id = decodeURIComponent(reminderMatch[1])
    if (method === 'PATCH') {
      const body = await readJsonBody<Record<string, unknown>>(req)
      const updated = store.updateReminder(id, body)
      if (!updated) {
        sendJson(res, 404, { error: 'Erinnerung nicht gefunden.' })
        return
      }
      broadcastSse('workspace_changed', { reason: 'reminder_updated', reminderId: id })
      sendJson(res, 200, { reminder: updated })
      return
    }
    if (method === 'DELETE') {
      const ok = store.deleteReminder(id)
      broadcastSse('workspace_changed', { reason: 'reminder_deleted', reminderId: id })
      sendJson(res, ok ? 200 : 404, { ok })
      return
    }
  }

  // Smart AI Voice Brain Router
  if (method === 'POST' && pathname === '/api/assistant/command') {
    const body = await readJsonBody<{
      transcript?: string
      activeSpaceId?: string | null
      activeModuleId?: string | null
      activeView?: string
      inAnkiStudy?: boolean
    }>(req)
    const transcript = (body.transcript || '').trim()
    if (!transcript) {
      sendJson(res, 400, { error: 'Leerer Befehl.' })
      return
    }
    const result = await processSmartVoiceCommand({
      transcript,
      store,
      ctx: {
        activeSpaceId: body.activeSpaceId ?? null,
        activeModuleId: body.activeModuleId ?? null,
        activeView: body.activeView || 'hub',
        inAnkiStudy: Boolean(body.inAnkiStudy)
      },
      onInternetPolicyChange: () => {
        internetGuard.updatePolicy(store.getSettings().internetPolicy)
      },
      onStopOllama: async () => {
        await ollamaProxy.stopOllama(true)
      }
    })
    broadcastSse('workspace_changed', { reason: 'assistant_action' })
    sendJson(res, 200, result)
    return
  }

  if (method === 'POST' && pathname === '/api/assistant/clear-history') {
    clearAssistantHistory()
    broadcastSse('workspace_changed', { reason: 'assistant_history_cleared' })
    sendJson(res, 200, { ok: true })
    return
  }

  // Daily Briefing & Calendar (Nextcloud / Google iCal feeds)
  if (method === 'GET' && pathname === '/api/calendar/events') {
    const force = url.searchParams.get('refresh') === '1'
    const days = Math.min(30, Math.max(1, Number(url.searchParams.get('days') || 7)))
    const events = await fetchCalendarEvents(store.getSettings().personalOs.calendarFeeds, days, force)
    sendJson(res, 200, { events })
    return
  }

  if (method === 'GET' && pathname === '/api/briefing') {
    const force = url.searchParams.get('refresh') === '1'
    const events = await fetchCalendarEvents(store.getSettings().personalOs.calendarFeeds, 2, force)
    const briefing = buildDailyBriefing(store, events)
    sendJson(res, 200, briefing)
    return
  }

  // Local Sandbox Full-Text Content Search
  if (method === 'POST' && pathname === '/api/search/content') {
    const body = await readJsonBody<{ query?: string; maxHits?: number }>(req)
    const query = (body.query || '').trim()
    if (!query) {
      sendJson(res, 200, { hits: [] })
      return
    }
    const hits = searchContentInSandbox(
      query,
      getAllowedRootsNow(),
      store.getSettings().sandbox,
      getAllowedRootsNow(),
      Math.min(30, Math.max(1, Number(body.maxHits || 15)))
    )
    sendJson(res, 200, { hits })
    return
  }

  // Personal Routines CRUD & Run
  if (method === 'POST' && pathname === '/api/routines') {
    const body = await readJsonBody<{
      name?: string
      description?: string
      icon?: 'sparkles' | 'book' | 'gamepad' | 'moon' | 'rocket' | 'coffee'
      color?: string
      voiceTriggers?: string[]
      steps?: Array<Record<string, unknown>>
    }>(req)
    if (!body.name?.trim()) {
      sendJson(res, 400, { error: 'Routinen-Name fehlt.' })
      return
    }
    const routine = store.createRoutine({
      name: body.name,
      description: body.description,
      icon: body.icon,
      color: body.color,
      voiceTriggers: body.voiceTriggers,
      steps: (body.steps || []) as unknown as import('../shared/types.ts').RoutineStep[]
    })
    broadcastSse('workspace_changed', { reason: 'routine_created' })
    sendJson(res, 201, { routine })
    return
  }

  const routineRunMatch = pathname.match(/^\/api\/routines\/([^/]+)\/run$/)
  if (method === 'POST' && routineRunMatch) {
    const id = decodeURIComponent(routineRunMatch[1])
    const routine = store.getRoutineById(id)
    if (!routine) {
      sendJson(res, 404, { error: 'Routine nicht gefunden.' })
      return
    }
    const execRes = await executePersonalRoutine({
      routine,
      store,
      onInternetPolicyChange: () => {
        internetGuard.updatePolicy(store.getSettings().internetPolicy)
      },
      onStopOllama: async () => {
        await ollamaProxy.stopOllama(true)
      }
    })
    broadcastSse('workspace_changed', { reason: 'routine_executed', routineId: id })
    sendJson(res, 200, { ok: true, ...execRes })
    return
  }

  const routineMatch = pathname.match(/^\/api\/routines\/([^/]+)$/)
  if (routineMatch) {
    const id = decodeURIComponent(routineMatch[1])
    if (method === 'PATCH') {
      const body = await readJsonBody<Record<string, unknown>>(req)
      const updated = store.updateRoutine(id, body)
      if (!updated) {
        sendJson(res, 404, { error: 'Routine nicht gefunden.' })
        return
      }
      broadcastSse('workspace_changed', { reason: 'routine_updated' })
      sendJson(res, 200, { routine: updated })
      return
    }
    if (method === 'DELETE') {
      const ok = store.deleteRoutine(id)
      broadcastSse('workspace_changed', { reason: 'routine_deleted' })
      sendJson(res, ok ? 200 : 404, { ok })
      return
    }
  }

  // Quick-Capture Inbox CRUD
  if (method === 'POST' && pathname === '/api/inbox') {
    const body = await readJsonBody<{
      text?: string
      category?: 'idea' | 'note' | 'todo' | 'reference'
      spaceId?: string | null
      moduleId?: string | null
    }>(req)
    if (!body.text?.trim()) {
      sendJson(res, 400, { error: 'Text fehlt.' })
      return
    }
    const note = store.createInboxNote({
      text: body.text,
      category: body.category || 'note',
      spaceId: body.spaceId ?? null,
      moduleId: body.moduleId ?? null
    })
    broadcastSse('workspace_changed', { reason: 'inbox_created' })
    sendJson(res, 201, { note })
    return
  }

  const inboxMatch = pathname.match(/^\/api\/inbox\/([^/]+)$/)
  if (inboxMatch) {
    const id = decodeURIComponent(inboxMatch[1])
    if (method === 'PATCH') {
      const body = await readJsonBody<Record<string, unknown>>(req)
      const updated = store.updateInboxNote(id, body)
      if (!updated) {
        sendJson(res, 404, { error: 'Inbox-Eintrag nicht gefunden.' })
        return
      }
      broadcastSse('workspace_changed', { reason: 'inbox_updated' })
      sendJson(res, 200, { note: updated })
      return
    }
    if (method === 'DELETE') {
      const ok = store.deleteInboxNote(id)
      broadcastSse('workspace_changed', { reason: 'inbox_deleted' })
      sendJson(res, ok ? 200 : 404, { ok })
      return
    }
  }

  // 1-Click Anki Card Extraction from Chat Text
  if (method === 'POST' && pathname === '/api/anki/extract-from-text') {
    const body = await readJsonBody<{ text?: string }>(req)
    if (!body.text?.trim()) {
      sendJson(res, 400, { error: 'Kein Text zum Extrahieren vorhanden.' })
      return
    }
    const cards = await extractAnkiCardsFromText(body.text, store)
    sendJson(res, 200, { cards })
    return
  }

  // Homeserver / Home Assistant Whitelisted Webhook Trigger
  if (method === 'POST' && pathname === '/api/webhooks/trigger') {
    const body = await readJsonBody<{ idOrName?: string }>(req)
    const resHook = await triggerWhitelistedWebhook(
      store.getSettings().personalOs.webhooks,
      body.idOrName || ''
    )
    sendJson(res, resHook.ok ? 200 : 400, resHook)
    return
  }

  // Anki Cards CRUD & Review
  if (method === 'POST' && pathname === '/api/anki/cards') {
    const body = await readJsonBody<{
      deck?: string
      moduleId?: string | null
      front?: string
      back?: string
      tags?: string[]
    }>(req)
    if (!body.front?.trim() || !body.back?.trim()) {
      sendJson(res, 400, { error: 'Frage und Antwort sind erforderlich.' })
      return
    }
    const card = createCard({
      deck: body.deck || 'Allgemein',
      moduleId: body.moduleId ?? null,
      front: body.front,
      back: body.back,
      tags: body.tags || []
    })
    store.setCards([...store.getCards(), card])
    broadcastSse('workspace_changed', { reason: 'card_created' })
    sendJson(res, 201, { card })
    return
  }

  const cardReviewMatch = pathname.match(/^\/api\/anki\/cards\/([^/]+)\/review$/)
  if (method === 'POST' && cardReviewMatch) {
    const cardId = decodeURIComponent(cardReviewMatch[1])
    const body = await readJsonBody<{ rating?: 1 | 2 | 3 | 4; durationMs?: number }>(req)
    const rating = body.rating
    if (!rating || ![1, 2, 3, 4].includes(rating)) {
      sendJson(res, 400, { error: 'Ungültige Bewertung (1-4).' })
      return
    }
    const cards = store.getCards()
    const idx = cards.findIndex((c) => c.id === cardId)
    if (idx === -1) {
      sendJson(res, 404, { error: 'Karte nicht gefunden.' })
      return
    }
    const updatedCard = applyCardReview(cards[idx], rating)
    cards[idx] = updatedCard
    store.setCards(cards)
    store.appendReviewLog({
      id: crypto.randomUUID(),
      cardId: updatedCard.id,
      moduleId: updatedCard.moduleId,
      deck: updatedCard.deck,
      rating,
      reviewedAt: new Date().toISOString(),
      durationMs: Number(body.durationMs || 0)
    })
    broadcastSse('workspace_changed', { reason: 'card_reviewed' })
    sendJson(res, 200, { card: updatedCard })
    return
  }

  const cardMatch = pathname.match(/^\/api\/anki\/cards\/([^/]+)$/)
  if (cardMatch) {
    const cardId = decodeURIComponent(cardMatch[1])
    if (method === 'PATCH') {
      const body = await readJsonBody<Record<string, unknown>>(req)
      const cards = store.getCards()
      const card = cards.find((c) => c.id === cardId)
      if (!card) {
        sendJson(res, 404, { error: 'Karte nicht gefunden.' })
        return
      }
      Object.assign(card, body, { updatedAt: new Date().toISOString() })
      store.setCards(cards)
      broadcastSse('workspace_changed', { reason: 'card_updated' })
      sendJson(res, 200, { card })
      return
    }
    if (method === 'DELETE') {
      const cards = store.getCards()
      const next = cards.filter((c) => c.id !== cardId)
      store.setCards(next)
      broadcastSse('workspace_changed', { reason: 'card_deleted' })
      sendJson(res, 200, { ok: next.length !== cards.length })
      return
    }
  }

  if (method === 'POST' && pathname === '/api/anki/import') {
    const body = await readJsonBody<{
      content?: string
      fallbackDeck?: string
      moduleId?: string | null
    }>(req)
    const content = body.content || ''
    const parsed = parseAnkiTextImport(content, body.fallbackDeck || 'Import')
    const { added, skipped } = mergeImportedCards(
      store.getCards(),
      parsed.cards,
      body.moduleId ?? null,
      null
    )
    if (added.length > 0) {
      store.setCards([...store.getCards(), ...added])
    }
    broadcastSse('workspace_changed', { reason: 'anki_imported' })
    sendJson(res, 200, { added: added.length, skipped, deck: parsed.deck })
    return
  }

  if (method === 'GET' && pathname === '/api/anki/export') {
    const deckFilter = url.searchParams.get('deck')
    const moduleFilter = url.searchParams.get('moduleId')
    let cards = store.getCards()
    if (deckFilter) cards = cards.filter((c) => c.deck === deckFilter || c.deck.startsWith(`${deckFilter}::`))
    if (moduleFilter) cards = cards.filter((c) => c.moduleId === moduleFilter)
    const txt = exportCardsToAnkiText(cards, deckFilter || undefined)
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'content-disposition': `attachment; filename="Anki_Lernapp_Export.txt"`
    })
    res.end(txt)
    return
  }

  if (method === 'GET' && pathname === '/api/anki/ankiconnect-status') {
    const status = await checkAnkiConnectStatus(store.getSettings().ankiConnectUrl)
    sendJson(res, 200, status)
    return
  }

  if (method === 'POST' && pathname === '/api/anki/ankiconnect-pull') {
    const body = await readJsonBody<{ deck?: string }>(req)
    try {
      const pulled = await pullCardsFromAnkiConnect(
        store.getSettings().ankiConnectUrl,
        store.getCards(),
        store.getModules(),
        body.deck
      )
      store.setCards(pulled.cards)
      broadcastSse('workspace_changed', { reason: 'anki_pulled' })
      sendJson(res, 200, { added: pulled.added, updated: pulled.updated })
    } catch (err) {
      sendJson(res, 502, {
        error: err instanceof Error ? err.message : 'AnkiConnect Pull fehlgeschlagen'
      })
    }
    return
  }

  if (method === 'POST' && pathname === '/api/anki/ankiconnect-twoway') {
    const body = await readJsonBody<{ deck?: string; cloudSync?: boolean }>(req)
    const cloudSync =
      typeof body.cloudSync === 'boolean' ? body.cloudSync : store.getSettings().ankiAutoCloudSync
    const { cards: nextCards, result } = await twoWaySyncWithAnkiConnect(
      store.getSettings().ankiConnectUrl,
      store.getCards(),
      store.getModules(),
      { cloudSync, deckFilter: body.deck }
    )
    if (result.ok) {
      store.setCards(nextCards)
      broadcastSse('workspace_changed', { reason: 'anki_twoway_synced' })
    }
    sendJson(res, result.ok ? 200 : 502, result)
    return
  }

  if (method === 'POST' && pathname === '/api/anki/ankiconnect-sync') {
    const body = await readJsonBody<{ moduleId?: string; deck?: string }>(req)
    const allCards = store.getCards()
    let subset = allCards
    if (body.moduleId) subset = subset.filter((c) => c.moduleId === body.moduleId)
    if (body.deck) subset = subset.filter((c) => c.deck === body.deck)
    const result = await pushCardsToAnkiConnect(store.getSettings().ankiConnectUrl, subset)
    if (!result.error) {
      store.setCards(allCards)
      broadcastSse('workspace_changed', { reason: 'anki_pushed' })
    }
    sendJson(res, result.error ? 502 : 200, result)
    return
  }

  sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` })
}

function openAppWindow(url: string): void {
  if (process.platform === 'darwin') {
    const macBrowsers = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
    ]
    const browserBin = macBrowsers.find((p) => fs.existsSync(p))
    if (browserBin) {
      spawn(browserBin, [`--app=${url}`, '--window-size=1440,920'], {
        detached: true,
        stdio: 'ignore'
      }).unref()
    } else {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref()
    }
    return
  }

  if (process.platform === 'linux') {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
    return
  }

  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
  ]
  const edgeExe = candidates.find((p) => fs.existsSync(p))
  if (edgeExe) {
    spawn(edgeExe, [`--app=${url}`, '--window-size=1440,920'], {
      detached: true,
      stdio: 'ignore'
    }).unref()
  } else {
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
  }
}

async function main(): Promise<void> {
  syncSandbox(false)

  console.log('[lernapp] Starte lokalen Internet-Guard Proxy auf Port', initialSettings.internetProxyPort)
  await internetGuard.start()

  console.log('[lernapp] Starte On-Demand Ollama Proxy auf Port', initialSettings.ollamaProxyPort || 4334)
  await ollamaProxy.start()

  console.log('[lernapp] Starte T3-Embed Reverse Proxy auf Port', initialSettings.t3ProxyPort)
  await t3Proxy.start()

  const appServer = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', APP_ORIGIN)
      if (url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url)
      } else {
        serveStatic(res, url.pathname)
      }
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : 'Internal server error' })
    }
  })

  await new Promise<void>((resolve, reject) => {
    appServer.on('error', reject)
    appServer.listen(APP_PORT, APP_HOST, () => resolve())
  })
  console.log(`[lernapp] Lernapp läuft auf ${APP_ORIGIN}`)

  // Start official T3 Code server in background so UI loads immediately
  t3Manager
    .start()
    .then(async () => {
      // Ensure all saved modules are registered as T3 Code projects
      for (const mod of store.getModules()) {
        if (mod.folderPath && !mod.t3ProjectId) {
          const pid = await t3Manager.addProject(mod.folderPath, mod.name)
          if (pid) store.updateModule(mod.id, { t3ProjectId: pid })
        }
      }
      await refreshThreads(true).catch(() => {})
      broadcastSse('workspace_changed', { reason: 't3_ready' })
    })
    .catch((err) => {
      console.error('[lernapp] T3 Code Startfehler:', err)
    })

  // Periodically sync threads from T3 Code & notify UI when active timers/reminders become due
  let lastDueSignature = store.getDueReminders().map((r) => r.id).sort().join(',')
  const syncInterval = setInterval(() => {
    const dueSig = store.getDueReminders().map((r) => r.id).sort().join(',')
    if (dueSig !== lastDueSignature) {
      lastDueSignature = dueSig
      broadcastSse('workspace_changed', { reason: 'reminders_due_changed' })
    }
    if (t3Manager.getStatus().ready && store.getModules().length > 0) {
      refreshThreads(true)
        .then(() => broadcastSse('workspace_changed', { reason: 'threads_synced' }))
        .catch(() => {})
    }
  }, 15000)

  if (process.env.LERNAPP_OPEN_APP === '1') {
    openAppWindow(APP_ORIGIN)
  }

  const shutdown = async () => {
    clearInterval(syncInterval)
    console.log('\n[lernapp] Beende Server sauber...')
    appServer.close()
    await t3Manager.stop()
    await t3Proxy.stop()
    await ollamaProxy.stop()
    await internetGuard.stop()
    process.exit(0)
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err) => {
  console.error('[lernapp] Fatal startup error:', err)
  process.exit(1)
})
