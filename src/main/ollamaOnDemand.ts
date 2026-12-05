import fs from 'fs'
import path from 'path'
import os from 'os'
import http from 'http'
import { spawn, type ChildProcess } from 'child_process'
import { EventEmitter } from 'events'
import type { OllamaStatus } from '../shared/types.ts'

function resolveOllamaExecutable(): string {
  if (process.platform === 'win32') {
    const winExe = path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'Programs',
      'Ollama',
      'ollama.exe'
    )
    return fs.existsSync(winExe) ? winExe : 'ollama'
  }
  const unixCandidates = [
    '/opt/homebrew/bin/ollama',
    '/usr/local/bin/ollama',
    '/Applications/Ollama.app/Contents/Resources/ollama',
    '/usr/bin/ollama'
  ]
  return unixCandidates.find((p) => fs.existsSync(p)) || 'ollama'
}

export interface OllamaOnDemandOptions {
  proxyPort: number
  targetPort?: number
  idleStopMinutes: number
  contextLength?: number
}

export class OllamaOnDemandProxy extends EventEmitter {
  private server: http.Server | null = null
  private child: ChildProcess | null = null
  private startingPromise: Promise<boolean> | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private activeRequests = 0
  private lastUsedAt: string | null = null
  private targetPort: number
  private proxyPort: number
  private idleStopMinutes: number
  private contextLength: number
  private lastKnownRunning = false

  constructor(options: OllamaOnDemandOptions) {
    super()
    this.proxyPort = options.proxyPort
    this.targetPort = options.targetPort ?? 11434
    this.idleStopMinutes = Math.max(0, options.idleStopMinutes)
    this.contextLength = options.contextLength ?? 32768
  }

  public updateIdleMinutes(minutes: number): void {
    this.idleStopMinutes = Math.max(0, minutes)
    if (this.activeRequests === 0 && this.child) {
      this.scheduleIdleStop()
    }
    this.emitStatus()
  }

  public getStatus(): OllamaStatus {
    return {
      running: Boolean(this.child) || this.lastKnownRunning,
      managedByApp: Boolean(this.child),
      activeRequests: this.activeRequests,
      idleStopMinutes: this.idleStopMinutes,
      proxyPort: this.proxyPort,
      lastUsedAt: this.lastUsedAt
    }
  }

  private emitStatus(): void {
    this.emit('status', this.getStatus())
  }

  private checkOllamaUp(timeoutMs = 1200): Promise<boolean> {
    return new Promise((resolve) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: this.targetPort,
          path: '/api/tags',
          method: 'GET',
          timeout: timeoutMs
        },
        (res) => {
          res.resume()
          const up = (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 500
          this.lastKnownRunning = up
          resolve(up)
        }
      )
      req.on('error', () => {
        this.lastKnownRunning = false
        resolve(false)
      })
      req.on('timeout', () => {
        req.destroy()
        this.lastKnownRunning = false
        resolve(false)
      })
      req.end()
    })
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleStop(): void {
    this.clearIdleTimer()
    if (!this.child || this.idleStopMinutes <= 0) return
    const ms = Math.round(this.idleStopMinutes * 60 * 1000)
    this.idleTimer = setTimeout(() => {
      if (this.activeRequests === 0 && this.child) {
        console.log(
          `[ollama-on-demand] Keine Aktivität seit ${this.idleStopMinutes} Min. – beende Ollama (VRAM frei).`
        )
        void this.stopOllama(false)
      }
    }, ms)
  }

  public async ensureOllamaStarted(): Promise<boolean> {
    if (await this.checkOllamaUp(800)) {
      this.emitStatus()
      return true
    }

    if (this.startingPromise) {
      return this.startingPromise
    }

    this.startingPromise = (async () => {
      const exe = resolveOllamaExecutable()
      console.log('[ollama-on-demand] Lokale Anfrage erkannt – starte Ollama on-demand...')
      const child = spawn(exe, ['serve'], {
        windowsHide: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          OLLAMA_CONTEXT_LENGTH: String(this.contextLength),
          OLLAMA_FLASH_ATTENTION: '1',
          OLLAMA_KV_CACHE_TYPE: 'q8_0',
          OLLAMA_KEEP_ALIVE: `${Math.max(1, this.idleStopMinutes || 5)}m`
        }
      })

      this.child = child
      this.emitStatus()

      child.on('exit', () => {
        if (this.child === child) {
          this.child = null
          this.lastKnownRunning = false
          this.clearIdleTimer()
          this.emitStatus()
        }
      })
      child.on('error', (err) => {
        console.error('[ollama-on-demand] Startfehler:', err.message)
        if (this.child === child) {
          this.child = null
          this.lastKnownRunning = false
          this.emitStatus()
        }
      })

      const deadline = Date.now() + 20000
      while (Date.now() < deadline) {
        if (await this.checkOllamaUp(1000)) {
          console.log('[ollama-on-demand] Ollama bereit auf Port', this.targetPort)
          this.emitStatus()
          return true
        }
        if (!this.child) return false
        await new Promise((r) => setTimeout(r, 350))
      }
      return false
    })().finally(() => {
      this.startingPromise = null
    })

    return this.startingPromise
  }

  public async stopOllama(forceAllOnWindows = false): Promise<void> {
    this.clearIdleTimer()
    if (this.child) {
      try {
        this.child.kill()
      } catch {
        // ignore
      }
      this.child = null
    }

    if (forceAllOnWindows) {
      if (process.platform === 'win32') {
        await new Promise<void>((resolve) => {
          const killer = spawn(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              'Get-Process ollama* -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue'
            ],
            { windowsHide: true, stdio: 'ignore' }
          )
          killer.on('close', () => resolve())
          killer.on('error', () => resolve())
        })
      } else {
        await new Promise<void>((resolve) => {
          const killer = spawn('pkill', ['-x', 'ollama'], { stdio: 'ignore' })
          killer.on('close', () => resolve())
          killer.on('error', () => resolve())
        })
      }
    }

    this.lastKnownRunning = false
    this.emitStatus()
  }

  public start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = http.createServer(async (req, res) => {
        req.on('error', () => {})
        res.on('error', () => {})

        // Buffer request body while Ollama boots on-demand so nothing is lost during cold start
        const bodyChunks: Buffer[] = []
        await new Promise<void>((done) => {
          req.on('data', (chunk: Buffer) => bodyChunks.push(chunk))
          req.on('end', () => done())
          req.on('error', () => done())
        })
        const bodyBuf = Buffer.concat(bodyChunks)

        this.activeRequests++
        this.lastUsedAt = new Date().toISOString()
        this.clearIdleTimer()
        this.emitStatus()

        const finishRequest = () => {
          this.activeRequests = Math.max(0, this.activeRequests - 1)
          this.lastUsedAt = new Date().toISOString()
          if (this.activeRequests === 0) {
            this.scheduleIdleStop()
          }
          this.emitStatus()
        }

        const ready = await this.ensureOllamaStarted()
        if (!ready) {
          finishRequest()
          if (!res.headersSent) {
            res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' })
          }
          res.end(
            JSON.stringify({
              error: {
                type: 'api_error',
                message: 'Lokaler Ollama-Server konnte nicht on-demand gestartet werden.'
              }
            })
          )
          return
        }

        const headers: http.OutgoingHttpHeaders = { ...req.headers }
        headers.host = `127.0.0.1:${this.targetPort}`
        if (bodyBuf.length > 0) {
          headers['content-length'] = String(bodyBuf.length)
        }

        const upstream = http.request(
          {
            hostname: '127.0.0.1',
            port: this.targetPort,
            path: req.url || '/',
            method: req.method || 'GET',
            headers
          },
          (upRes) => {
            res.writeHead(upRes.statusCode || 502, upRes.headers)
            upRes.pipe(res)
            let finished = false
            const done = () => {
              if (finished) return
              finished = true
              finishRequest()
            }
            upRes.on('end', done)
            upRes.on('close', done)
            res.on('close', done)
          }
        )

        upstream.on('error', (err) => {
          finishRequest()
          if (!res.headersSent) {
            res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
          }
          res.end(JSON.stringify({ error: { type: 'api_error', message: err.message } }))
        })

        if (bodyBuf.length > 0) {
          upstream.write(bodyBuf)
        }
        upstream.end()
      })

      server.on('clientError', (_err, sock) => {
        try {
          sock.destroy()
        } catch {}
      })
      server.on('error', reject)
      server.listen(this.proxyPort, '127.0.0.1', () => {
        this.server = server
        resolve()
      })
    })
  }

  public async stop(): Promise<void> {
    await this.stopOllama(false)
    await new Promise<void>((resolve) => {
      if (!this.server) return resolve()
      this.server.close(() => {
        this.server = null
        resolve()
      })
    })
  }
}
