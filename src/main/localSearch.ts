import fs from 'fs'
import path from 'path'
import type {
  AllowedWebhook,
  CalendarEventItem,
  DailyBriefingData,
  LocalSearchHit,
  SandboxConfig
} from '../shared/types.ts'
import { checkSandboxAccess } from './sandbox.ts'
import type { LernappStore } from './store.ts'

const TEXT_SEARCH_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.tex',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.java',
  '.rs',
  '.go',
  '.json',
  '.yaml',
  '.yml',
  '.csv',
  '.html',
  '.css',
  '.sql',
  '.xml'
])

const IGNORED_DIRS = new Set([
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

/**
 * Full-text content search strictly inside the user's allowed Sandbox roots.
 */
export function searchContentInSandbox(
  rawQuery: string,
  searchRoots: string[],
  sandbox: SandboxConfig,
  effectiveRoots: string[],
  maxHits = 15
): LocalSearchHit[] {
  const query = rawQuery.trim().toLowerCase()
  if (query.length < 2) return []
  const tokens = query.split(/\s+/).filter((t) => t.length >= 2)
  if (tokens.length === 0) return []

  const uniqueRoots = Array.from(new Set(searchRoots.filter((r) => r && fs.existsSync(r))))
  const seen = new Set<string>()
  const hits: LocalSearchHit[] = []
  let filesScanned = 0
  const MAX_FILES = 1200

  const walk = (dir: string, depth: number) => {
    if (depth > 5 || filesScanned >= MAX_FILES) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      if (filesScanned >= MAX_FILES) break
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        walk(full, depth + 1)
        continue
      }

      const ext = path.extname(entry.name).toLowerCase()
      if (!TEXT_SEARCH_EXTENSIONS.has(ext)) continue
      const key = process.platform === 'win32' ? full.toLowerCase() : full
      if (seen.has(key)) continue
      if (!checkSandboxAccess(full, sandbox, effectiveRoots).allowed) continue

      let stat: fs.Stats
      try {
        stat = fs.statSync(full)
      } catch {
        continue
      }
      if (stat.size > 1_500_000) continue

      seen.add(key)
      filesScanned++

      let text: string
      try {
        text = fs.readFileSync(full, 'utf8')
      } catch {
        continue
      }

      const lower = text.toLowerCase()
      const hasExact = lower.includes(query)
      const hasAllTokens = hasExact || tokens.every((t) => lower.includes(t))
      if (!hasAllTokens) continue

      const lines = text.split(/\r?\n/)
      let bestLineIdx = -1
      let bestLineScore = 0
      for (let i = 0; i < lines.length; i++) {
        const lnLower = lines[i].toLowerCase()
        if (lnLower.includes(query)) {
          bestLineIdx = i
          bestLineScore = 100
          break
        }
        const tokenHits = tokens.filter((t) => lnLower.includes(t)).length
        if (tokenHits > bestLineScore) {
          bestLineScore = tokenHits * 20
          bestLineIdx = i
        }
      }

      const lineNumber = bestLineIdx >= 0 ? bestLineIdx + 1 : 1
      const snippet = (bestLineIdx >= 0 ? lines[bestLineIdx] : lines[0] || '')
        .trim()
        .slice(0, 220)
      const nameBonus = entry.name.toLowerCase().includes(query) ? 40 : 0

      hits.push({
        fullPath: full,
        name: entry.name,
        extension: ext,
        lineNumber,
        snippet,
        score: (hasExact ? 100 : 60) + bestLineScore + nameBonus
      })
    }
  }

  for (const r of uniqueRoots) {
    walk(r, 0)
  }

  hits.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'de'))
  return hits.slice(0, maxHits)
}

export function buildDailyBriefing(
  store: LernappStore,
  calendarEvents: CalendarEventItem[] = []
): DailyBriefingData {
  const now = new Date()
  const hour = now.getHours()
  const greeting =
    hour < 11 ? 'Guten Morgen' : hour < 17 ? 'Hallo' : 'Guten Abend'

  const modules = store.getModules()
  const spaces = store.getSpaces()
  const openTasks = store.getTasks().filter((t) => !t.completed)
  const dueReminders = store.getDueReminders(now)
  const dueAnkiCount = store.getCards().filter((c) => Date.parse(c.dueAt) <= now.getTime()).length

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime()
  const todayEnd = todayStart + 86400000 - 1
  const todayEvents = calendarEvents.filter((ev) => {
    const s = Date.parse(ev.startAt)
    const e = Date.parse(ev.endAt)
    return e >= todayStart && s <= todayEnd
  })

  const upcomingExams = modules
    .filter((m) => m.examDate)
    .map((m) => ({
      moduleId: m.id,
      name: m.name,
      examDate: m.examDate!,
      daysLeft: Math.ceil((Date.parse(m.examDate!) - now.getTime()) / 86400000)
    }))
    .filter((x) => x.daysLeft >= 0 && x.daysLeft <= 30)
    .sort((a, b) => a.daysLeft - b.daysLeft)

  const topTasks = openTasks.slice(0, 5).map((t) => {
    const mod = t.moduleId ? modules.find((m) => m.id === t.moduleId) : null
    const sp = t.spaceId ? spaces.find((s) => s.id === t.spaceId) : null
    return {
      id: t.id,
      title: t.title,
      scopeLabel: mod ? mod.name : sp ? sp.name : 'Global'
    }
  })

  const parts: string[] = [`${greeting}!`]
  if (todayEvents.length > 0) {
    const eventText = todayEvents
      .slice(0, 3)
      .map((ev) => {
        if (ev.allDay) return `${ev.title} (ganztägig)`
        const time = new Date(ev.startAt).toLocaleTimeString('de-DE', {
          hour: '2-digit',
          minute: '2-digit'
        })
        return `${time} Uhr ${ev.title}`
      })
      .join(', ')
    parts.push(`Heute im Kalender: ${eventText}.`)
  }
  if (openTasks.length > 0) {
    parts.push(
      `Du hast ${openTasks.length} offene Aufgaben, zum Beispiel: ${topTasks
        .slice(0, 3)
        .map((t) => t.title)
        .join(', ')}.`
    )
  } else {
    parts.push('Deine To-do-Liste ist komplett leer.')
  }
  if (dueAnkiCount > 0) {
    parts.push(`Außerdem warten ${dueAnkiCount} fällige Anki-Karten.`)
  }
  if (upcomingExams.length > 0) {
    const nextExam = upcomingExams[0]
    parts.push(`Nächste Prüfung: ${nextExam.name} in ${nextExam.daysLeft} Tagen.`)
  }
  if (dueReminders.length > 0) {
    parts.push(`Fällige Erinnerungen: ${dueReminders.map((r) => r.title).join(', ')}.`)
  }

  return {
    generatedAt: now.toISOString(),
    greeting,
    spokenSummary: parts.join(' '),
    openTasksCount: openTasks.length,
    dueRemindersCount: dueReminders.length,
    dueAnkiCount,
    todayEvents,
    upcomingExams,
    topTasks
  }
}

export async function triggerWhitelistedWebhook(
  webhooks: AllowedWebhook[],
  queryOrId: string
): Promise<{ ok: boolean; message: string }> {
  const q = queryOrId.trim().toLowerCase()
  const hook =
    webhooks.find((w) => w.id === queryOrId) ||
    webhooks.find((w) => w.name.trim().toLowerCase() === q) ||
    webhooks.find((w) => w.aliases.some((a) => a.trim().toLowerCase() === q)) ||
    webhooks.find((w) => w.name.trim().toLowerCase().includes(q))

  if (!hook) {
    return { ok: false, message: `Webhook „${queryOrId}“ ist nicht konfiguriert.` }
  }
  if (!hook.enabled) {
    return { ok: false, message: `Webhook „${hook.name}“ ist deaktiviert.` }
  }
  let parsed: URL
  try {
    parsed = new URL(hook.url.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, message: 'Ungültige Webhook-URL.' }
    }
  } catch {
    return { ok: false, message: 'Ungültige Webhook-URL.' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const res = await fetch(parsed.toString(), {
      method: hook.method || 'POST',
      headers: { 'content-type': 'application/json' },
      body: hook.method === 'GET' ? undefined : JSON.stringify({ source: 'ki-hub', name: hook.name }),
      signal: controller.signal
    })
    if (!res.ok) {
      return { ok: false, message: `Webhook „${hook.name}“ antwortete mit HTTP ${res.status}.` }
    }
    return { ok: true, message: `Webhook „${hook.name}“ wurde ausgelöst.` }
  } catch (err) {
    return {
      ok: false,
      message: `Webhook „${hook.name}“ fehlgeschlagen: ${err instanceof Error ? err.message : 'Netzwerkfehler'}`
    }
  } finally {
    clearTimeout(timer)
  }
}
