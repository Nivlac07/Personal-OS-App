import fs from 'fs'
import path from 'path'
import os from 'os'
import { spawn, execFile, type ChildProcess } from 'child_process'
import { EventEmitter } from 'events'
import type {
  AppSettings,
  LearningModule,
  PathMappingRule,
  T3Status,
  T3ThreadSummary
} from '../shared/types.ts'

export function mapLocalPathToRemote(localPath: string, mappings: PathMappingRule[] = []): string {
  const clean = (localPath || '').trim()
  if (!clean || !mappings || mappings.length === 0) return clean
  const normSlash = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const inputNorm = normSlash(clean)
  const inputCmp = process.platform === 'win32' ? inputNorm.toLowerCase() : inputNorm

  for (const rule of mappings) {
    const lp = normSlash((rule.localPrefix || '').trim())
    const rp = normSlash((rule.remotePrefix || '').trim())
    if (!lp || !rp) continue
    const lpCmp = process.platform === 'win32' ? lp.toLowerCase() : lp
    if (inputCmp === lpCmp) return rp
    if (inputCmp.startsWith(`${lpCmp}/`)) {
      const rest = inputNorm.slice(lp.length)
      return `${rp}${rest}`
    }
  }
  return clean
}

const DEFAULT_T3_EXE = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'Programs',
  't3code',
  'T3 Code (Beta).exe'
)
const DEFAULT_T3_SERVER_ENTRY = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'Programs',
  't3code',
  'resources',
  'server.asar',
  'apps',
  'server',
  'dist',
  'bin.mjs'
)

interface ResolvedT3Launcher {
  command: string
  baseArgs: string[]
  envOverrides: Record<string, string>
  useCmdShell: boolean
}

function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*[a-zA-Z]/g, '')
}

export class T3Manager extends EventEmitter {
  private child: ChildProcess | null = null
  private settings: AppSettings
  private status: T3Status
  private stopping = false

  constructor(settings: AppSettings) {
    super()
    this.settings = settings
    this.status = {
      running: false,
      ready: false,
      serverUrl: this.getEffectiveTargetUrl(),
      proxyUrl: `http://127.0.0.1:${settings.t3ProxyPort}`,
      pairingToken: null,
      pairingUrl: null,
      baseDir: settings.t3BaseDir,
      cliPath: settings.t3CliPath,
      error: null,
      logs: []
    }
  }

  public isRemoteMode(): boolean {
    return this.settings.t3Mode === 'remote' && Boolean((this.settings.t3RemoteUrl || '').trim())
  }

  public getEffectiveTargetUrl(): string {
    if (this.isRemoteMode()) {
      return (this.settings.t3RemoteUrl || '').trim().replace(/\/+$/, '')
    }
    return `http://127.0.0.1:${this.settings.t3ServerPort}`
  }

  public updateSettings(next: AppSettings): void {
    this.settings = next
    this.status.serverUrl = this.getEffectiveTargetUrl()
    this.status.proxyUrl = `http://127.0.0.1:${next.t3ProxyPort}`
    this.status.baseDir = next.t3BaseDir
    this.status.cliPath = next.t3CliPath
  }

  private async callRemoteHub<T>(
    endpoint: string,
    method: 'GET' | 'POST' = 'GET',
    body?: unknown
  ): Promise<T | null> {
    const hubUrl = (this.settings.t3RemoteHubUrl || '').trim().replace(/\/+$/, '')
    if (!hubUrl) return null
    const token = (this.settings.t3RemoteHubToken || '').trim()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12000)
    try {
      const headers: Record<string, string> = {
        accept: 'application/json'
      }
      if (token) headers['x-lernapp-token'] = token
      if (body !== undefined) headers['content-type'] = 'application/json'
      const res = await fetch(`${hubUrl}${endpoint}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal
      })
      if (!res.ok) {
        this.pushLog(`[remote-hub ${endpoint}] HTTP ${res.status}`)
        return null
      }
      return (await res.json()) as T
    } catch (err) {
      this.pushLog(
        `[remote-hub ${endpoint}] ${err instanceof Error ? err.message : String(err)}`
      )
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  public async testRemoteConnection(
    customUrl?: string,
    customHubUrl?: string,
    customHubToken?: string
  ): Promise<{
    ok: boolean
    status?: number
    latencyMs: number
    error?: string
    hubOk?: boolean
    hubError?: string
  }> {
    const rawUrl = (customUrl ?? this.settings.t3RemoteUrl ?? '').trim().replace(/\/+$/, '')
    if (!rawUrl) {
      return { ok: false, latencyMs: 0, error: 'Keine Remote-URL angegeben.' }
    }
    const started = Date.now()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 7000)
    let ok = false
    let status: number | undefined
    let error: string | undefined
    try {
      const res = await fetch(rawUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal
      })
      status = res.status
      // Any HTTP response (<500) from T3 web server means the server is alive
      ok = res.status > 0 && res.status < 500
      if (!ok) error = `HTTP ${res.status}`
    } catch (err) {
      error = err instanceof Error ? err.message : String(err)
    } finally {
      clearTimeout(timer)
    }

    const latencyMs = Date.now() - started

    // Optionally also test the KI-Hub bridge on Proxmox if configured
    const hubUrl = (customHubUrl ?? this.settings.t3RemoteHubUrl ?? '').trim().replace(/\/+$/, '')
    const hubToken = (customHubToken ?? this.settings.t3RemoteHubToken ?? '').trim()
    let hubOk: boolean | undefined
    let hubError: string | undefined
    if (hubUrl) {
      const hubCtrl = new AbortController()
      const hubTimer = setTimeout(() => hubCtrl.abort(), 5000)
      try {
        const headers: Record<string, string> = {}
        if (hubToken) headers['x-lernapp-token'] = hubToken
        const hubRes = await fetch(`${hubUrl}/api/t3/bridge-ping`, {
          method: 'GET',
          headers,
          signal: hubCtrl.signal
        })
        hubOk = hubRes.ok
        if (!hubRes.ok) {
          hubError =
            hubRes.status === 401
              ? 'Bridge-Token ungültig (HTTP 401)'
              : `Bridge HTTP ${hubRes.status}`
        }
      } catch (err) {
        hubOk = false
        hubError = err instanceof Error ? err.message : String(err)
      } finally {
        clearTimeout(hubTimer)
      }
    }

    return { ok, status, latencyMs, error, hubOk, hubError }
  }

  public getStatus(): T3Status {
    return { ...this.status, logs: [...this.status.logs] }
  }

  private pushLog(line: string): void {
    const clean = stripAnsi(line).trim()
    if (!clean) return
    this.status.logs.push(clean)
    if (this.status.logs.length > 80) {
      this.status.logs.splice(0, this.status.logs.length - 80)
    }
  }

  private resolveLauncher(): ResolvedT3Launcher {
    const configuredCli = (this.settings.t3CliPath || '').trim()

    if (process.platform === 'win32') {
      // Prefer running the signed T3 Code desktop binary directly with ELECTRON_RUN_AS_NODE=1
      // (identical to C:\Users\login\.t3\bin\t3.cmd) so child lifecycle cleanup on Windows is exact.
      const defaultCli = path.join(os.homedir(), '.t3', 'bin', 't3.cmd').toLowerCase()
      const isDefaultCli = !configuredCli || configuredCli.toLowerCase() === defaultCli

      if (isDefaultCli && fs.existsSync(DEFAULT_T3_EXE) && fs.existsSync(DEFAULT_T3_SERVER_ENTRY)) {
        return {
          command: DEFAULT_T3_EXE,
          baseArgs: [DEFAULT_T3_SERVER_ENTRY],
          envOverrides: {
            ELECTRON_RUN_AS_NODE: '1',
            T3CODE_DESKTOP_CLI_LAUNCHER: '1',
            T3CODE_CLI_PATH: configuredCli || path.join(os.homedir(), '.t3', 'bin', 't3.cmd')
          },
          useCmdShell: false
        }
      }

      if (configuredCli && configuredCli.toLowerCase().endsWith('.cmd')) {
        return {
          command: 'cmd.exe',
          baseArgs: ['/c', configuredCli],
          envOverrides: {},
          useCmdShell: true
        }
      }

      return {
        command: configuredCli || 't3',
        baseArgs: [],
        envOverrides: {},
        useCmdShell: false
      }
    }

    // macOS / Linux launcher
    const unixCandidates = [
      configuredCli,
      path.join(os.homedir(), '.local', 'bin', 't3'),
      path.join(os.homedir(), '.t3', 'bin', 't3'),
      '/opt/homebrew/bin/t3',
      '/usr/local/bin/t3',
      '/usr/bin/t3'
    ].filter(Boolean)

    const resolvedBin = unixCandidates.find((p) => fs.existsSync(p)) || configuredCli || 't3'
    return {
      command: resolvedBin,
      baseArgs: [],
      envOverrides: {},
      useCmdShell: false
    }
  }

  private buildProxyEnv(): Record<string, string> {
    const proxyUrl = `http://127.0.0.1:${this.settings.internetProxyPort}`
    const sandboxRoots = this.settings.sandbox?.enabled
      ? (this.settings.sandbox.allowedRoots || []).join(path.delimiter)
      : ''
    return {
      T3CODE_HOME: this.settings.t3BaseDir,
      LERNAPP_SANDBOX_ENABLED: this.settings.sandbox?.enabled ? '1' : '0',
      LERNAPP_SANDBOX_ROOTS: sandboxRoots,
      HTTP_PROXY: proxyUrl,
      HTTPS_PROXY: proxyUrl,
      http_proxy: proxyUrl,
      https_proxy: proxyUrl,
      NO_PROXY: 'localhost,127.0.0.1,::1',
      no_proxy: 'localhost,127.0.0.1,::1'
    }
  }

  private async cleanupStaleLernappT3(): Promise<void> {
    // Only clean up a leftover T3 server bound to THIS Lernapp's dedicated baseDir + port.
    // Never touches the user's main T3 Code desktop app!
    const safePort = String(this.settings.t3ServerPort).replace(/[^0-9]/g, '')
    if (process.platform === 'win32') {
      const safeBase = this.settings.t3BaseDir.replace(/'/g, "''")
      const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*--port ${safePort}*' -and $_.CommandLine -like '*${safeBase}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
      await new Promise<void>((resolve) => {
        execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 6000 }, () =>
          resolve()
        )
      })
      return
    }

    await new Promise<void>((resolve) => {
      execFile('pkill', ['-f', `--port ${safePort}.*${this.settings.t3BaseDir}`], { timeout: 4000 }, () =>
        resolve()
      )
    })
  }

  public async start(): Promise<void> {
    if (this.isRemoteMode()) {
      await this.stop()
      const remoteUrl = this.getEffectiveTargetUrl()
      this.status.serverUrl = remoteUrl
      this.status.running = true
      this.status.error = null
      this.pushLog(`[lernapp] Verbinde mit zentralem T3 Code Server: ${remoteUrl}`)
      const check = await this.testRemoteConnection(remoteUrl)
      this.status.ready = check.ok
      if (!check.ok) {
        this.status.error = `Zentraler T3 Code Server (${remoteUrl}) nicht erreichbar: ${check.error || 'Timeout'}`
        this.pushLog(this.status.error)
      } else {
        this.pushLog(`[lernapp] Zentraler T3 Code Server erreichbar (${remoteUrl}).`)
      }
      this.emit('status', this.getStatus())
      return
    }

    if (this.child && this.status.running) return
    this.stopping = false
    fs.mkdirSync(this.settings.t3BaseDir, { recursive: true })
    await this.cleanupStaleLernappT3()

    const launcher = this.resolveLauncher()
    const bindHost = (process.env.T3_HOST || '127.0.0.1').trim() || '127.0.0.1'
    const args = [
      ...launcher.baseArgs,
      'serve',
      '--mode',
      'web',
      '--host',
      bindHost,
      '--port',
      String(this.settings.t3ServerPort),
      '--base-dir',
      this.settings.t3BaseDir,
      '--no-browser'
    ]

    this.status.running = true
    this.status.ready = false
    this.status.error = null
    this.status.pairingToken = null
    this.status.pairingUrl = null
    this.pushLog(`[lernapp] Starte T3 Code Server auf Port ${this.settings.t3ServerPort}...`)
    this.emit('status', this.getStatus())

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...launcher.envOverrides,
      ...this.buildProxyEnv()
    }

    const child = spawn(launcher.command, args, {
      cwd: this.settings.t3BaseDir,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.child = child

    const handleOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      for (const rawLine of text.split(/\r?\n/)) {
        const line = stripAnsi(rawLine).trim()
        if (!line) continue
        // Ignore pure QR-code block art lines to keep logs clean
        if (/^[█▀▄\s]+$/.test(line)) continue
        this.pushLog(line)

        const tokenMatch = line.match(/^Token:\s*(\S+)/i)
        if (tokenMatch) {
          this.status.pairingToken = tokenMatch[1]
        }

        const pairMatch = line.match(/^Pairing URL:\s*(https?:\/\/\S+)/i)
        if (pairMatch) {
          this.status.pairingUrl = pairMatch[1]
          const hashMatch = pairMatch[1].match(/token=([A-Za-z0-9_-]+)/)
          if (hashMatch && !this.status.pairingToken) {
            this.status.pairingToken = hashMatch[1]
          }
          this.status.ready = true
          this.emit('status', this.getStatus())
        }

        if (line.includes('T3 Code server is ready.') && this.status.pairingToken) {
          this.status.ready = true
          this.emit('status', this.getStatus())
        }
      }
    }

    child.stdout?.on('data', handleOutput)
    child.stderr?.on('data', handleOutput)

    child.on('error', (err) => {
      this.status.running = false
      this.status.ready = false
      this.status.error = `T3 Code konnte nicht gestartet werden: ${err.message}`
      this.pushLog(this.status.error)
      this.emit('status', this.getStatus())
    })

    child.on('exit', (code, signal) => {
      this.child = null
      this.status.running = false
      this.status.ready = false
      if (!this.stopping) {
        this.status.error = `T3 Code Server beendet (code=${code ?? 'null'}, signal=${signal ?? 'null'})`
        this.pushLog(this.status.error)
      }
      this.emit('status', this.getStatus())
    })

    // Wait up to 15s for readiness
    const startedAt = Date.now()
    while (!this.status.ready && this.status.running && Date.now() - startedAt < 15000) {
      await new Promise((r) => setTimeout(r, 250))
    }

    // If ready without pairing token (e.g. reused state), mint one on demand via t3 auth pairing
    if (this.status.ready && !this.status.pairingToken) {
      await this.mintPairingToken().catch(() => {})
    }
  }

  public async stop(): Promise<void> {
    this.stopping = true
    if (this.child) {
      try {
        this.child.kill()
      } catch {
        // ignore
      }
      this.child = null
    }
    this.status.running = false
    this.status.ready = false
    this.emit('status', this.getStatus())
  }

  public async restart(): Promise<void> {
    await this.stop()
    await new Promise((r) => setTimeout(r, 400))
    await this.start()
  }

  private runCli(subArgs: string[], timeoutMs = 15000): Promise<{ stdout: string; stderr: string }> {
    const launcher = this.resolveLauncher()
    const args = [...launcher.baseArgs, ...subArgs]
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...launcher.envOverrides,
      T3CODE_HOME: this.settings.t3BaseDir
    }
    return new Promise((resolve, reject) => {
      execFile(
        launcher.command,
        args,
        {
          cwd: this.settings.t3BaseDir,
          env,
          windowsHide: true,
          timeout: timeoutMs,
          maxBuffer: 8 * 1024 * 1024
        },
        (err, stdout, stderr) => {
          if (err) {
            reject(new Error((stderr || stdout || err.message).trim()))
            return
          }
          resolve({ stdout: stripAnsi(stdout), stderr: stripAnsi(stderr) })
        }
      )
    })
  }

  public async mintPairingToken(): Promise<string | null> {
    if (this.isRemoteMode()) {
      const remote = await this.callRemoteHub<{ token?: string | null }>('/api/t3/mint-pair', 'POST')
      if (remote?.token) {
        this.status.pairingToken = remote.token
        this.status.pairingUrl = `${this.status.serverUrl}/pair#token=${remote.token}`
        this.emit('status', this.getStatus())
        return remote.token
      }
      return null
    }
    try {
      const { stdout } = await this.runCli(
        [
          'auth',
          'pairing',
          'create',
          '--base-dir',
          this.settings.t3BaseDir,
          '--label',
          'Lernapp',
          '--json'
        ],
        10000
      )
      const trimmed = stdout.trim()
      try {
        const parsed = JSON.parse(trimmed)
        const token =
          parsed?.token ||
          parsed?.secret ||
          parsed?.credential ||
          parsed?.pairingToken ||
          (typeof parsed?.pairingUrl === 'string'
            ? parsed.pairingUrl.match(/token=([A-Za-z0-9_-]+)/)?.[1]
            : null)
        if (token) {
          this.status.pairingToken = String(token)
          this.status.pairingUrl = `${this.status.serverUrl}/pair#token=${token}`
          this.emit('status', this.getStatus())
          return String(token)
        }
      } catch {
        // fall through to regex
      }
      const tokenMatch =
        trimmed.match(/Token:\s*(\S+)/i) || trimmed.match(/token=([A-Za-z0-9_-]+)/i)
      if (tokenMatch) {
        this.status.pairingToken = tokenMatch[1]
        this.status.pairingUrl = `${this.status.serverUrl}/pair#token=${tokenMatch[1]}`
        this.emit('status', this.getStatus())
        return tokenMatch[1]
      }
    } catch (err) {
      this.pushLog(
        `[t3 auth pairing create] ${err instanceof Error ? err.message : String(err)}`
      )
    }
    return this.status.pairingToken
  }

  public async addProject(folderPath: string, title: string): Promise<string | null> {
    if (!this.status.ready) return null
    if (this.isRemoteMode()) {
      const mapped = mapLocalPathToRemote(folderPath, this.settings.pathMappings)
      const remote = await this.callRemoteHub<{ projectId?: string | null }>(
        '/api/t3/remote-project-add',
        'POST',
        { folderPath: mapped, title }
      )
      return remote?.projectId ?? null
    }
    try {
      const { stdout } = await this.runCli([
        'project',
        'add',
        '--base-dir',
        this.settings.t3BaseDir,
        '--title',
        title,
        folderPath
      ])
      const uuidMatch = stdout.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
      return uuidMatch ? uuidMatch[0] : null
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      // Already registered is fine
      if (/already|exists|registered/i.test(msg)) {
        const uuidMatch = msg.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
        return uuidMatch ? uuidMatch[0] : null
      }
      this.pushLog(`[t3 project add] ${msg}`)
      return null
    }
  }

  public async removeProject(projectIdOrPath: string): Promise<void> {
    if (!this.status.ready) return
    if (this.isRemoteMode()) {
      const mapped = mapLocalPathToRemote(projectIdOrPath, this.settings.pathMappings)
      await this.callRemoteHub('/api/t3/remote-project-remove', 'POST', { projectIdOrPath: mapped })
      return
    }
    try {
      await this.runCli([
        'project',
        'remove',
        '--base-dir',
        this.settings.t3BaseDir,
        '--force',
        projectIdOrPath
      ])
    } catch (err) {
      this.pushLog(`[t3 project remove] ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  public async listThreadsForModules(modules: LearningModule[]): Promise<T3ThreadSummary[]> {
    if (!this.status.ready || modules.length === 0) return []
    if (this.isRemoteMode()) {
      const mappedModules = modules.map((m) => ({
        ...m,
        folderPath: mapLocalPathToRemote(m.folderPath, this.settings.pathMappings)
      }))
      const remote = await this.callRemoteHub<{ threads?: T3ThreadSummary[] }>(
        '/api/t3/remote-threads',
        'POST',
        { modules: mappedModules }
      )
      return Array.isArray(remote?.threads) ? remote.threads : []
    }
    const all: T3ThreadSummary[] = []
    const seen = new Set<string>()

    for (const mod of modules) {
      const target = mod.t3ProjectId || mod.folderPath
      if (!target) continue
      try {
        const { stdout } = await this.runCli(
          ['thread', 'list', '--base-dir', this.settings.t3BaseDir, '--project', target, '--json'],
          8000
        )
        const trimmed = stdout.trim()
        if (!trimmed) continue
        const parsed = JSON.parse(trimmed)
        const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.threads) ? parsed.threads : []
        for (const item of list) {
          const threadId = String(item.threadId || item.id || '')
          if (!threadId || seen.has(threadId)) continue
          seen.add(threadId)
          let environmentId: string | null = item.environmentId ? String(item.environmentId) : null
          if (!environmentId && typeof item.link === 'string') {
            const m =
              item.link.match(/\/threads\/([^/]+)\//) ||
              item.link.match(/t3-thread:\/\/v2\/([^/]+)\//)
            if (m) environmentId = m[1]
          }
          all.push({
            threadId,
            environmentId,
            projectId: item.projectId ? String(item.projectId) : mod.t3ProjectId,
            moduleId: mod.id,
            title: String(item.title || 'Neuer Thread'),
            status: String(item.status || 'idle'),
            settled: Boolean(item.settled),
            pinned: Boolean(item.pinned),
            model: item.model ? String(item.model) : null,
            providerInstanceId: item.providerInstanceId ? String(item.providerInstanceId) : null,
            createdAt: String(item.createdAt || new Date().toISOString()),
            updatedAt: String(item.updatedAt || item.createdAt || new Date().toISOString())
          })
        }
      } catch {
        // Project may not have threads yet or not yet registered
      }
    }

    all.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    return all
  }

  public async startThread(
    module: LearningModule,
    message: string,
    title?: string
  ): Promise<{ threadId: string | null; raw: string }> {
    if (this.isRemoteMode()) {
      const mappedMod: LearningModule = {
        ...module,
        folderPath: mapLocalPathToRemote(module.folderPath, this.settings.pathMappings)
      }
      const remote = await this.callRemoteHub<{ threadId?: string | null; raw?: string }>(
        '/api/t3/remote-thread-start',
        'POST',
        { module: mappedMod, message, title }
      )
      return {
        threadId: remote?.threadId ?? null,
        raw: remote?.raw ?? ''
      }
    }
    const target = module.t3ProjectId || module.folderPath
    const args = ['thread', 'start', '--base-dir', this.settings.t3BaseDir, '--json']
    if (title) {
      args.push('--title', title)
    } else {
      args.push('--generate-title')
    }
    args.push(target, message)
    const { stdout } = await this.runCli(args, 20000)
    try {
      const parsed = JSON.parse(stdout.trim())
      return {
        threadId: parsed?.threadId || parsed?.id || null,
        raw: stdout.trim()
      }
    } catch {
      const uuidMatch = stdout.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
      return { threadId: uuidMatch ? uuidMatch[0] : null, raw: stdout.trim() }
    }
  }
}
