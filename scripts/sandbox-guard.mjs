#!/usr/bin/env node
/**
 * KI-Hub / Lernapp PreToolUse Sandbox Guard
 * Enforces allowed root directories for Claude Code / local Ollama agents.
 * Exit code 0 = allow, Exit code 2 = block with message on stderr.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'

const policyPath = process.argv[2]

function normalizeForCompare(p, cwd) {
  const expanded = p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p
  let resolved = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(cwd || process.cwd(), expanded)
  try {
    if (fs.existsSync(resolved)) {
      resolved = fs.realpathSync(resolved)
    }
  } catch {
    // ignore
  }
  const parsed = path.parse(resolved)
  if (resolved !== parsed.root) {
    resolved = resolved.replace(/[\\/]+$/, '')
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isInsideRoots(targetPath, allowedRoots, cwd) {
  const targetNorm = normalizeForCompare(targetPath, cwd)
  const sep = path.sep
  for (const root of allowedRoots) {
    const rootNorm = normalizeForCompare(root, cwd)
    if (targetNorm === rootNorm) return true
    const prefix = rootNorm.endsWith(sep) ? rootNorm : `${rootNorm}${sep}`
    if (targetNorm.startsWith(prefix)) return true
  }
  return false
}

function extractBashPaths(command) {
  const found = []
  // Windows absolute paths like C:\Users\... or "D:/foo/bar"
  const winRe = /[A-Za-z]:[\\/][^\s"'`;&|<>()]+/g
  let m
  while ((m = winRe.exec(command)) !== null) {
    found.push(m[0])
  }
  // macOS/Linux user/home/system absolute paths
  const unixRe = /(?:^|[\s"'=])((?:~|\/Users|\/home|\/Volumes|\/etc|\/var|\/opt|\/tmp|\/Desktop|\/Documents)\/[^\s"'`;&|<>()]*)/g
  while ((m = unixRe.exec(command)) !== null) {
    found.push(m[1])
  }
  return found
}

function isSafeSystemBinaryPath(p) {
  const norm = p.replace(/\\/g, '/').toLowerCase()
  return (
    norm.startsWith('c:/program files/') ||
    norm.startsWith('c:/program files (x86)/') ||
    norm.startsWith('c:/windows/system32/') ||
    norm.startsWith('/usr/bin/') ||
    norm.startsWith('/usr/local/bin/') ||
    norm.startsWith('/opt/homebrew/bin/') ||
    norm.startsWith('/bin/')
  )
}

async function main() {
  if (!policyPath || !fs.existsSync(policyPath)) {
    process.exit(0)
  }

  let policy
  try {
    policy = JSON.parse(fs.readFileSync(policyPath, 'utf8'))
  } catch {
    process.exit(0)
  }

  if (!policy || !policy.enabled || !policy.blockOutsideAccess) {
    process.exit(0)
  }

  const allowedRoots = Array.isArray(policy.allowedRoots) ? policy.allowedRoots.filter(Boolean) : []
  if (allowedRoots.length === 0) {
    process.exit(0)
  }

  const chunks = []
  for await (const chunk of process.stdin) {
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) process.exit(0)

  let payload
  try {
    payload = JSON.parse(raw)
  } catch {
    process.exit(0)
  }

  const toolName = String(payload.tool_name || payload.toolName || '')
  const toolInput = payload.tool_input || payload.toolInput || {}
  const cwd = String(payload.cwd || process.cwd())

  const pathsToCheck = []
  for (const key of ['file_path', 'path', 'notebook_path', 'directory', 'target_file']) {
    if (typeof toolInput[key] === 'string' && toolInput[key].trim()) {
      pathsToCheck.push(toolInput[key].trim())
    }
  }

  if (toolName === 'Bash' && typeof toolInput.command === 'string') {
    const cmd = toolInput.command
    for (const candidate of extractBashPaths(cmd)) {
      if (!isSafeSystemBinaryPath(candidate)) {
        pathsToCheck.push(candidate)
      }
    }
    // Check explicit parent directory escape via `cd ..`
    if (/(?:^|[;&|]\s*)cd\s+\.\./i.test(cmd) && !isInsideRoots(path.resolve(cwd, '..'), allowedRoots, cwd)) {
      process.stderr.write(
        `[KI-Hub Sandbox] Blockiert: Wechsel über den erlaubten Projektordner hinaus ("cd ..") ist nicht gestattet.\n`
      )
      process.exit(2)
    }
  }

  for (const candidate of pathsToCheck) {
    if (!isInsideRoots(candidate, allowedRoots, cwd)) {
      process.stderr.write(
        `[KI-Hub Sandbox] Zugriff blockiert: "${candidate}" liegt außerhalb deiner erlaubten KI-Ordner (${allowedRoots.join(', ')}).\n`
      )
      process.exit(2)
    }
  }

  process.exit(0)
}

main().catch(() => process.exit(0))
