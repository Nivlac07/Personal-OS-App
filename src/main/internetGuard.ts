import http from 'http'
import net from 'net'
import crypto from 'crypto'
import { EventEmitter } from 'events'
import type {
  InternetApprovalRequest,
  InternetDecision,
  InternetLogEntry,
  InternetPolicy
} from '../shared/types.ts'

export const DEFAULT_SILENT_TELEMETRY_BLOCKLIST: string[] = [
  '*.datadoghq.com',
  'statsig.anthropic.com',
  '*.sentry.io',
  '*.posthog.com'
]

export const DEFAULT_LLM_PROVIDER_WHITELIST: string[] = [
  'api.anthropic.com',
  'claude.ai',
  'console.anthropic.com',
  'api.openai.com',
  'chatgpt.com',
  'auth.openai.com',
  'generativelanguage.googleapis.com',
  'cloudcode-pa.googleapis.com',
  'daily-cloudcode-pa.sandbox.googleapis.com',
  'oauth2.googleapis.com',
  'accounts.google.com',
  'www.googleapis.com',
  'openrouter.ai',
  'api.groq.com',
  'api.mistral.ai',
  'api.deepseek.com',
  'api.cursor.sh',
  'api2.cursor.sh'
]

export function normalizeHost(rawHost: string): string {
  const trimmed = rawHost.trim().toLowerCase()
  if (!trimmed) return ''
  // Handle IPv6 like [::1]:8080
  if (trimmed.startsWith('[')) {
    const endIdx = trimmed.indexOf(']')
    return endIdx > 0 ? trimmed.slice(1, endIdx) : trimmed
  }
  const colonIdx = trimmed.indexOf(':')
  return colonIdx > 0 ? trimmed.slice(0, colonIdx) : trimmed
}

export function isLoopbackHost(host: string): boolean {
  const h = normalizeHost(host)
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost')
}

export function matchesDomainPattern(host: string, pattern: string): boolean {
  const h = normalizeHost(host)
  const p = normalizeHost(pattern)
  if (!h || !p) return false
  if (p.startsWith('*.')) {
    const suffix = p.slice(2)
    return h === suffix || h.endsWith(`.${suffix}`)
  }
  return h === p || h.endsWith(`.${p}`)
}

export function matchesAnyPattern(host: string, patterns: string[]): boolean {
  return patterns.some((pattern) => matchesDomainPattern(host, pattern))
}

interface PendingWaiter {
  request: InternetApprovalRequest
  resolvers: Array<(action: 'once' | 'session' | 'always' | 'block' | 'timeout') => void>
  timer: ReturnType<typeof setTimeout>
}

export class InternetGuardProxy extends EventEmitter {
  private server: http.Server | null = null
  private port: number
  private policy: InternetPolicy
  private sessionAllowed = new Set<string>()
  private pendingByHost = new Map<string, PendingWaiter>()
  private pendingById = new Map<string, PendingWaiter>()
  private logs: InternetLogEntry[] = []
  private onPersistUserAllowed?: (host: string) => void

  constructor(
    port: number,
    policy: InternetPolicy,
    onPersistUserAllowed?: (host: string) => void
  ) {
    super()
    this.port = port
    this.policy = policy
    this.onPersistUserAllowed = onPersistUserAllowed
  }

  public updatePolicy(policy: InternetPolicy): void {
    this.policy = policy
  }

  public getLogs(): InternetLogEntry[] {
    return [...this.logs]
  }

  public clearLogs(): void {
    this.logs = []
    this.emit('logs_cleared')
  }

  public getSessionAllowedDomains(): string[] {
    return Array.from(this.sessionAllowed).sort()
  }

  public clearSessionAllowed(): void {
    this.sessionAllowed.clear()
  }

  public getPendingApprovals(): InternetApprovalRequest[] {
    return Array.from(this.pendingById.values()).map((w) => w.request)
  }

  public resolveApproval(
    id: string,
    action: 'once' | 'session' | 'always' | 'block'
  ): boolean {
    const waiter = this.pendingById.get(id)
    if (!waiter) return false
    clearTimeout(waiter.timer)
    this.pendingById.delete(id)
    this.pendingByHost.delete(waiter.request.host)

    if (action === 'session') {
      this.sessionAllowed.add(waiter.request.host)
    } else if (action === 'always') {
      this.sessionAllowed.add(waiter.request.host)
      this.onPersistUserAllowed?.(waiter.request.host)
    }

    for (const resolve of waiter.resolvers) {
      resolve(action)
    }
    this.emit('approval_resolved', { id, host: waiter.request.host, action })
    return true
  }

  private recordLog(
    host: string,
    port: number,
    method: string,
    decision: InternetDecision,
    reason: string
  ): void {
    const entry: InternetLogEntry = {
      id: crypto.randomUUID(),
      host,
      port,
      method,
      decision,
      reason,
      timestamp: new Date().toISOString()
    }
    this.logs.unshift(entry)
    if (this.logs.length > 200) {
      this.logs.length = 200
    }
    this.emit('log', entry)
  }

  public evaluateStaticDecision(
    rawHost: string
  ): { allowed: boolean; decision: InternetDecision; reason: string } | null {
    const host = normalizeHost(rawHost)
    if (!host) {
      return { allowed: false, decision: 'blocked', reason: 'Ungültiger Hostname' }
    }
    if (isLoopbackHost(host)) {
      return { allowed: true, decision: 'allowed_llm', reason: 'Lokaler Dienst (Loopback)' }
    }
    if (matchesAnyPattern(host, this.policy.userBlockedDomains)) {
      return { allowed: false, decision: 'blocked', reason: 'Auf persönlicher Sperrliste' }
    }
    if (this.policy.mode === 'allow_all') {
      return { allowed: true, decision: 'allowed_all', reason: 'Internet-Modus: Frei' }
    }
    if (this.policy.temporaryAllowUntil) {
      const until = Date.parse(this.policy.temporaryAllowUntil)
      if (!Number.isNaN(until) && until > Date.now()) {
        return { allowed: true, decision: 'allowed_temp', reason: 'Temporäre Freigabe aktiv' }
      }
    }
    if (this.sessionAllowed.has(host)) {
      return { allowed: true, decision: 'allowed_session', reason: 'Für diese Sitzung erlaubt' }
    }
    if (matchesAnyPattern(host, this.policy.userAllowedDomains)) {
      return { allowed: true, decision: 'allowed_user', reason: 'Persönliche Domain-Whitelist' }
    }
    if (
      this.policy.mode === 'block_internet_allow_llm' &&
      matchesAnyPattern(host, this.policy.llmProviderWhitelist)
    ) {
      return { allowed: true, decision: 'allowed_llm', reason: 'KI-Provider API (Whitelist)' }
    }
    return null
  }

  private async decide(
    rawHost: string,
    port: number,
    method: string,
    url: string
  ): Promise<{ allowed: boolean; decision: InternetDecision; reason: string }> {
    const host = normalizeHost(rawHost)
    const staticRes = this.evaluateStaticDecision(host)
    if (staticRes) {
      this.recordLog(host, port, method, staticRes.decision, staticRes.reason)
      return staticRes
    }

    if (!this.policy.askForPermission) {
      const reason =
        this.policy.mode === 'strict_offline'
          ? 'Strikt-Offline aktiv'
          : 'Internetsperre aktiv (nur KI-Provider erlaubt)'
      this.recordLog(host, port, method, 'blocked', reason)
      return { allowed: false, decision: 'blocked', reason }
    }

    const action = await this.waitForUserApproval(host, port, method, url)
    if (action === 'once') {
      this.recordLog(host, port, method, 'allowed_once', 'Einmalig durch Nutzer erlaubt')
      return { allowed: true, decision: 'allowed_once', reason: 'Einmalig erlaubt' }
    }
    if (action === 'session') {
      this.recordLog(host, port, method, 'allowed_session', 'Für Sitzung durch Nutzer erlaubt')
      return { allowed: true, decision: 'allowed_session', reason: 'Für Sitzung erlaubt' }
    }
    if (action === 'always') {
      this.recordLog(host, port, method, 'allowed_user', 'Dauerhaft durch Nutzer erlaubt')
      return { allowed: true, decision: 'allowed_user', reason: 'Dauerhaft erlaubt' }
    }
    if (action === 'timeout') {
      this.recordLog(host, port, method, 'timeout', 'Keine Freigabe erhalten (Timeout)')
      return { allowed: false, decision: 'timeout', reason: 'Freigabe-Timeout' }
    }
    this.recordLog(host, port, method, 'blocked', 'Durch Nutzer blockiert')
    return { allowed: false, decision: 'blocked', reason: 'Durch Nutzer blockiert' }
  }

  private waitForUserApproval(
    host: string,
    port: number,
    method: string,
    url: string
  ): Promise<'once' | 'session' | 'always' | 'block' | 'timeout'> {
    const existing = this.pendingByHost.get(host)
    if (existing) {
      return new Promise((resolve) => {
        existing.resolvers.push(resolve)
      })
    }

    const timeoutSec = Math.max(10, Math.min(180, this.policy.permissionTimeoutSeconds || 45))
    const id = crypto.randomUUID()
    const now = Date.now()
    const request: InternetApprovalRequest = {
      id,
      host,
      port,
      method,
      url,
      requestedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + timeoutSec * 1000).toISOString()
    }

    return new Promise((resolve) => {
      const waiter: PendingWaiter = {
        request,
        resolvers: [resolve],
        timer: setTimeout(() => {
          this.pendingById.delete(id)
          this.pendingByHost.delete(host)
          for (const r of waiter.resolvers) {
            r('timeout')
          }
          this.emit('approval_resolved', { id, host, action: 'timeout' })
        }, timeoutSec * 1000)
      }
      this.pendingByHost.set(host, waiter)
      this.pendingById.set(id, waiter)
      this.emit('approval_request', request)
    })
  }

  public start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = http.createServer(async (req, res) => {
        try {
          const rawUrl = req.url || ''
          let targetUrl: URL
          try {
            targetUrl = new URL(rawUrl.startsWith('http') ? rawUrl : `http://${req.headers.host || ''}${rawUrl}`)
          } catch {
            res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
            res.end('Bad proxy request URL')
            return
          }

          const host = targetUrl.hostname
          const port = Number(targetUrl.port) || (targetUrl.protocol === 'https:' ? 443 : 80)
          const result = await this.decide(host, port, req.method || 'GET', targetUrl.toString())

          if (!result.allowed) {
            res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
            res.end(`Lernapp Internetsperre: Zugriff auf ${host} blockiert (${result.reason}).`)
            return
          }

          const headers: http.OutgoingHttpHeaders = { ...req.headers }
          delete headers['proxy-connection']
          headers.host = targetUrl.host

          const upstream = http.request(
            {
              hostname: host,
              port,
              path: `${targetUrl.pathname}${targetUrl.search}`,
              method: req.method || 'GET',
              headers
            },
            (upRes) => {
              res.writeHead(upRes.statusCode || 502, upRes.headers)
              upRes.pipe(res)
            }
          )
          upstream.on('error', (err) => {
            if (!res.headersSent) {
              res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
            }
            res.end(`Proxy upstream error: ${err.message}`)
          })
          req.pipe(upstream)
        } catch (err) {
          if (!res.headersSent) {
            res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
          }
          res.end(err instanceof Error ? err.message : 'Proxy error')
        }
      })

      server.on('clientError', (_err, sock) => {
        try {
          sock.destroy()
        } catch {
          // ignore
        }
      })

      server.on('connect', async (req, clientSocket, head) => {
        let clientClosed = false
        clientSocket.on('error', () => {
          clientClosed = true
        })
        clientSocket.on('close', () => {
          clientClosed = true
        })

        const target = req.url || ''
        const lastColon = target.lastIndexOf(':')
        const rawHost = lastColon > 0 ? target.slice(0, lastColon) : target
        const port = lastColon > 0 ? Number(target.slice(lastColon + 1)) || 443 : 443
        const host = normalizeHost(rawHost)

        const result = await this.decide(host, port, 'CONNECT', `https://${host}:${port}`)
        if (clientClosed || clientSocket.destroyed) {
          return
        }
        if (!result.allowed) {
          try {
            clientSocket.write(
              `HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\nLernapp Internetsperre: ${host} blockiert (${result.reason}).\r\n`
            )
            clientSocket.end()
          } catch {
            // ignore
          }
          return
        }

        const upstream = net.connect(port, host, () => {
          if (clientClosed || clientSocket.destroyed) {
            upstream.destroy()
            return
          }
          try {
            clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
            if (head && head.length > 0) {
              upstream.write(head)
            }
            upstream.pipe(clientSocket)
            clientSocket.pipe(upstream)
          } catch {
            upstream.destroy()
            clientSocket.destroy()
          }
        })

        upstream.on('error', () => {
          try {
            if (!clientSocket.destroyed) {
              clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n')
              clientSocket.destroy()
            }
          } catch {
            // ignore
          }
        })
        clientSocket.on('error', () => {
          try {
            upstream.destroy()
          } catch {
            // ignore
          }
        })
      })

      server.on('error', reject)
      server.listen(this.port, '127.0.0.1', () => {
        this.server = server
        resolve()
      })
    })
  }

  public stop(): Promise<void> {
    return new Promise((resolve) => {
      for (const waiter of this.pendingById.values()) {
        clearTimeout(waiter.timer)
        for (const r of waiter.resolvers) r('block')
      }
      this.pendingById.clear()
      this.pendingByHost.clear()
      if (!this.server) return resolve()
      this.server.close(() => {
        this.server = null
        resolve()
      })
    })
  }
}
