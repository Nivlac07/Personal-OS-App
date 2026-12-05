import fs from 'fs'
import os from 'os'
import path from 'path'
import type { LearningModule, SandboxConfig, WorkspaceSpace } from '../shared/types.ts'

export function normalizePathForCompare(p: string): string {
  const expanded = p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p
  let resolved = path.resolve(expanded)
  try {
    if (fs.existsSync(resolved)) {
      resolved = fs.realpathSync(resolved)
    }
  } catch {
    // ignore realpath errors for virtual/inaccessible paths
  }
  // Strip trailing separators except root (e.g. C:\ or /)
  const parsed = path.parse(resolved)
  if (resolved !== parsed.root) {
    resolved = resolved.replace(/[\\/]+$/, '')
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function getEffectiveAllowedRoots(
  sandbox: SandboxConfig,
  spaces: WorkspaceSpace[],
  modules: LearningModule[]
): string[] {
  const raw = new Set<string>()
  for (const r of sandbox.allowedRoots || []) {
    if (r && r.trim()) raw.add(r.trim())
  }
  if (sandbox.autoIncludeSpaceRoots) {
    for (const sp of spaces) {
      if (sp.defaultRootPath && sp.defaultRootPath.trim()) {
        raw.add(sp.defaultRootPath.trim())
      }
    }
    for (const mod of modules) {
      if (mod.folderPath && mod.folderPath.trim()) {
        raw.add(mod.folderPath.trim())
      }
    }
  }
  // Deduplicate by normalized path while preserving readable display path
  const seen = new Set<string>()
  const result: string[] = []
  for (const candidate of raw) {
    const norm = normalizePathForCompare(candidate)
    if (!seen.has(norm)) {
      seen.add(norm)
      result.push(path.resolve(candidate))
    }
  }
  return result
}

export function isPathInsideRoots(targetPath: string, allowedRoots: string[]): boolean {
  if (!targetPath || !targetPath.trim()) return false
  if (allowedRoots.length === 0) return true
  const targetNorm = normalizePathForCompare(targetPath)
  const sep = path.sep

  for (const root of allowedRoots) {
    const rootNorm = normalizePathForCompare(root)
    if (targetNorm === rootNorm) return true
    const prefix = rootNorm.endsWith(sep) ? rootNorm : `${rootNorm}${sep}`
    if (targetNorm.startsWith(prefix)) return true
  }
  return false
}

export function checkSandboxAccess(
  targetPath: string,
  sandbox: SandboxConfig,
  effectiveRoots: string[]
): { allowed: boolean; reason: string; normalizedPath: string } {
  const normalizedPath = targetPath ? path.resolve(targetPath) : ''
  if (!sandbox.enabled || !sandbox.blockOutsideAccess) {
    return { allowed: true, reason: 'Sandbox deaktiviert', normalizedPath }
  }
  if (effectiveRoots.length === 0) {
    return { allowed: true, reason: 'Noch keine Sandbox-Ordner festgelegt', normalizedPath }
  }
  const ok = isPathInsideRoots(normalizedPath, effectiveRoots)
  return {
    allowed: ok,
    reason: ok
      ? 'Pfad liegt innerhalb deiner erlaubten Arbeitsordner.'
      : `Pfad "${normalizedPath}" liegt außerhalb der erlaubten KI-Sandbox-Ordner.`,
    normalizedPath
  }
}

export function getSandboxPolicyPath(dataDir: string): string {
  return path.join(dataDir, 'sandbox-policy.json')
}

export function syncSandboxPolicyAndHooks(options: {
  dataDir: string
  projectRootDir: string
  ollamaConfigDir: string
  sandbox: SandboxConfig
  effectiveRoots: string[]
  syncGlobalClaudeDir?: boolean
}): { policyPath: string; hookedConfigs: string[] } {
  const policyPath = getSandboxPolicyPath(options.dataDir)
  fs.mkdirSync(path.dirname(policyPath), { recursive: true })
  const policyPayload = {
    enabled: options.sandbox.enabled,
    blockOutsideAccess: options.sandbox.blockOutsideAccess,
    allowedRoots: options.effectiveRoots,
    updatedAt: new Date().toISOString()
  }
  fs.writeFileSync(policyPath, JSON.stringify(policyPayload, null, 2), 'utf8')

  const guardScript = path.join(options.projectRootDir, 'scripts', 'sandbox-guard.mjs')
  const hookCommand = `node "${guardScript}" "${policyPath}"`
  const hookedConfigs: string[] = []

  const targets: string[] = []
  if (options.ollamaConfigDir) {
    targets.push(path.join(options.ollamaConfigDir, 'settings.json'))
  }
  if (options.syncGlobalClaudeDir) {
    targets.push(path.join(os.homedir(), '.claude', 'settings.json'))
  }

  for (const settingsPath of targets) {
    try {
      const dir = path.dirname(settingsPath)
      if (!fs.existsSync(dir)) {
        if (settingsPath.includes('.claude-ollama')) {
          fs.mkdirSync(dir, { recursive: true })
        } else {
          continue
        }
      }
      let current: Record<string, unknown> = {}
      if (fs.existsSync(settingsPath)) {
        current = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, unknown>
      }
      const hooksObj =
        current.hooks && typeof current.hooks === 'object'
          ? { ...(current.hooks as Record<string, unknown>) }
          : {}
      const existingPre = Array.isArray(hooksObj.PreToolUse)
        ? (hooksObj.PreToolUse as Array<Record<string, unknown>>)
        : []

      // Remove any previous Lernapp sandbox-guard entry
      const filteredPre = existingPre.filter((entry) => {
        const inner = Array.isArray(entry.hooks) ? (entry.hooks as Array<{ command?: string }>) : []
        return !inner.some((h) => typeof h.command === 'string' && h.command.includes('sandbox-guard.mjs'))
      })

      if (options.sandbox.enabled && options.sandbox.installClaudeHook) {
        filteredPre.push({
          matcher: 'Read|Edit|Write|MultiEdit|NotebookEdit|Glob|Grep|Bash',
          hooks: [
            {
              type: 'command',
              command: hookCommand
            }
          ]
        })
        hookedConfigs.push(settingsPath)
      }

      if (filteredPre.length > 0) {
        hooksObj.PreToolUse = filteredPre
      } else {
        delete hooksObj.PreToolUse
      }

      if (Object.keys(hooksObj).length > 0) {
        current.hooks = hooksObj
      } else {
        delete current.hooks
      }

      fs.writeFileSync(settingsPath, JSON.stringify(current, null, 2), 'utf8')
    } catch {
      // ignore non-fatal hook sync errors
    }
  }

  return { policyPath, hookedConfigs }
}
