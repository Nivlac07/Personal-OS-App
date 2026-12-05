import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import type {
  AssistantCommandResponse,
  AssistantHistoryEntry,
  AssistantUiAction,
  CustomList,
  InboxNote,
  LearningModule,
  PersonalRoutine,
  Reminder,
  ReminderRecurrence,
  StudyTask,
  VoiceRouterProvider,
  WorkspaceSpace
} from '../shared/types.ts'
import type { LernappStore } from './store.ts'
import { formatDueRemindersSpoken, formatRecurrenceLabel } from './reminders.ts'
import { getEffectiveAllowedRoots } from './sandbox.ts'
import {
  findAllowedAppByQuery,
  findFilesInSandbox,
  launchBrowserSearch,
  launchFileInWhitelistedApp,
  launchWhitelistedApp,
  normalizeExtensionHint,
  type SandboxFileCandidate
} from './appLauncher.ts'
import { fetchCalendarEvents } from './calendar.ts'
import {
  buildDailyBriefing,
  searchContentInSandbox,
  triggerWhitelistedWebhook
} from './localSearch.ts'

export interface VoiceMemoryTurn {
  timestamp: number
  userText: string
  spokenReply: string
  actions: string[]
}

export interface LastFileLookupMemory {
  timestamp: number
  fileQuery: string
  appName: string | null
  openedPath: string | null
  openedName: string | null
  candidates: SandboxFileCandidate[]
}

const VOICE_MEMORY_TTL_MS = 30 * 60 * 1000
const MAX_VOICE_MEMORY_TURNS = 8
const MAX_HISTORY_ENTRIES = 25

let recentVoiceTurns: VoiceMemoryTurn[] = []
let lastFileLookup: LastFileLookupMemory | null = null
let assistantHistory: AssistantHistoryEntry[] = []

export function resetVoiceMemory(): void {
  recentVoiceTurns = []
  lastFileLookup = null
  assistantHistory = []
}

export function getAssistantHistory(): AssistantHistoryEntry[] {
  return [...assistantHistory]
}

export function clearAssistantHistory(): void {
  assistantHistory = []
}

function getFreshVoiceTurns(nowMs = Date.now()): VoiceMemoryTurn[] {
  recentVoiceTurns = recentVoiceTurns.filter((t) => nowMs - t.timestamp <= VOICE_MEMORY_TTL_MS)
  return recentVoiceTurns
}

function getFreshLastFileLookup(nowMs = Date.now()): LastFileLookupMemory | null {
  if (lastFileLookup && nowMs - lastFileLookup.timestamp > VOICE_MEMORY_TTL_MS) {
    lastFileLookup = null
  }
  return lastFileLookup
}

function pushVoiceTurn(turn: VoiceMemoryTurn): void {
  recentVoiceTurns.push(turn)
  if (recentVoiceTurns.length > MAX_VOICE_MEMORY_TURNS) {
    recentVoiceTurns = recentVoiceTurns.slice(-MAX_VOICE_MEMORY_TURNS)
  }
}

export interface AssistantClientContext {
  activeSpaceId: string | null
  activeModuleId: string | null
  activeView: string
  inAnkiStudy?: boolean
}

interface RawBrainAction {
  type: string
  spaceName?: string
  spaceId?: string
  moduleName?: string
  moduleId?: string
  view?: string
  tab?: string
  title?: string
  name?: string
  scope?: 'global' | 'space' | 'module'
  dueAt?: string | null
  priority?: 'low' | 'medium' | 'high'
  listName?: string
  listId?: string
  items?: string[]
  itemText?: string
  checked?: boolean
  recurrence?: ReminderRecurrence
  minutesFromNow?: number
  dayOfMonth?: number
  weekday?: number
  timeOfDay?: string
  internetAction?: 'block' | 'allow' | 'temp_15m'
  appName?: string
  browserName?: string
  fileQuery?: string
  preferredExtension?: string
  query?: string
  url?: string
  routineName?: string
  webhookName?: string
  gamingMode?: boolean
  inboxText?: string
  inboxCategory?: InboxNote['category']
  prompt?: string
  autoSubmit?: boolean
  preferCloud?: boolean
}

interface RawBrainPlan {
  spokenReply?: string
  actions?: RawBrainAction[]
}

function norm(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[.,!?;:"„“‚‘]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function findSpaceByQuery(spaces: WorkspaceSpace[], query?: string): WorkspaceSpace | undefined {
  const q = norm(query || '')
  if (!q) return undefined
  return (
    spaces.find((s) => norm(s.name) === q) ||
    spaces.find((s) => s.kind === 'learning' && /^(lernapp|lernen|studium|lernraum)$/.test(q)) ||
    spaces.find((s) => s.kind === 'projects' && /^(projekte|projekt|coding|code|dev)$/.test(q)) ||
    spaces.find((s) => norm(s.name).includes(q) || q.includes(norm(s.name)))
  )
}

function findModuleByQuery(modules: LearningModule[], query?: string): LearningModule | undefined {
  const q = norm(query || '')
  if (!q) return undefined
  return (
    modules.find((m) => norm(m.name) === q) ||
    modules.find((m) => norm(m.name).includes(q) || q.includes(norm(m.name)))
  )
}

function buildSystemPrompt(): string {
  return `Du bist das smarte, aber bewusst schlanke lokale Sprach-Gehirn der Desktop-App "KI-Hub / Lernapp".
Deine Rolle: Du führst NUR oberflächliche lokale Befehle aus (Navigation, ToDos, Listen, Timer, freigegebene Apps öffnen, Dateien in freigegebenen Apps öffnen, Browser-Suche).
Du bearbeitest NIEMALS selbst Dateien und beantwortest KEINE tiefen Wissensfragen selbst – alles Inhaltliche gibst du 1:1 an das Cloud-Modell in T3 Code weiter!

Gib AUSSCHLIESSLICH gültiges JSON zurück: {"spokenReply":"...","actions":[...]}.

Verfügbare Aktionen im Array "actions" (mehrere Aktionen in Reihenfolge erlaubt!):
1. {"type":"open_hub"} — Startseite / Übersicht öffnen
2. {"type":"switch_space","spaceName":"..."} — Bereich wechseln (z.B. Lernapp, Projekte, oder benutzerdefinierter Bereich)
3. {"type":"open_module","moduleName":"..."} — Modul oder Projekt öffnen
4. {"type":"leave_module"} — Aktuelles Modul verlassen (zurück auf Bereichs-Ebene / ohne Modul)
5. {"type":"open_view","view":"today"|"lists"|"anki"|"stats"|"settings","tab":"todos"|"lists"|"reminders"|"internet"|"voice"|"storage"|"sandbox"|"apps"} — Ansicht öffnen
6. {"type":"start_anki_study","moduleName":"optional"} — Anki-Lernmodus starten
7. {"type":"create_task","title":"...","scope":"global"|"space"|"module","spaceName":"optional","moduleName":"optional","dueAt":"ISO optional","priority":"low"|"medium"|"high"} — ToDo anlegen
8. {"type":"complete_task","title":"Suchbegriff"} — Offenes ToDo als erledigt markieren
9. {"type":"create_list","name":"...","items":["optional"]} — Neue Liste erstellen
10. {"type":"open_list","listName":"..."} — Bestehende Liste öffnen
11. {"type":"add_list_items","listName":"...","items":["Eintrag 1","Eintrag 2"]} — Einträge zu einer Liste hinzufügen
12. {"type":"toggle_list_item","listName":"...","itemText":"...","checked":true} — Listeneintrag abhaken
13. {"type":"create_reminder","title":"...","recurrence":"none"|"daily"|"weekly"|"monthly_end"|"monthly_day"|"interval_minutes","minutesFromNow":30,"dayOfMonth":1,"weekday":1,"timeOfDay":"09:00","dueAt":"ISO optional"} — Timer oder wiederkehrende Erinnerung erstellen
14. {"type":"delete_reminder","title":"Suchbegriff"} — Erinnerung löschen
15. {"type":"set_internet","internetAction":"block"|"allow"|"temp_15m"} — KI-Internetsperre steuern
16. {"type":"read_last_answer"} — Letzte KI-Antwort aus T3 Code vorlesen
17. {"type":"open_app","appName":"Firefox"} — Eine vom Nutzer freigegebene Anwendung öffnen (z.B. Firefox, Spotify, Obsidian, VS Code)
18. {"type":"browser_search","browserName":"Firefox","query":"Suchbegriff","url":"optional https://..."} — Freigegebenen Browser öffnen und nach einem Begriff suchen oder eine Website öffnen
19. {"type":"open_file_in_app","fileQuery":"Blatt 5","appName":"Firefox","preferredExtension":".pdf"} — Eine lokale Datei ODER einen lokalen Unterordner aus den erlaubten Sandbox-Ordnern mit einer freigegebenen App öffnen (z.B. "Öffne meinen Elektronik Lab 1 Bericht Ordner in VS Code" -> {"type":"open_file_in_app","fileQuery":"Elektronik Lab 1 Bericht Ordner","appName":"VS Code"}; fileQuery darf auch ein exakter fullPath aus lastFileLookup.alternativeCandidates sein)
20. {"type":"run_routine","routineName":"Lernsession starten"} — Eine persönliche Routine starten (z.B. Lernsession, Gaming-Modus, Feierabend)
21. {"type":"set_gaming_mode","gamingMode":true} — Gaming-/Cloud-Voice-Modus ein- oder ausschalten (gibt GPU/VRAM frei und nutzt Cloud für Sprache)
22. {"type":"daily_briefing"} — Tagesbriefing inkl. Kalender, offenen ToDos, Anki und Erinnerungen vorlesen
23. {"type":"capture_inbox","inboxText":"...","inboxCategory":"idea"|"note"|"todo"|"reference"} — Gedanken / Idee blitzschnell in der Inbox merken
24. {"type":"search_files","query":"Semaphor"} — Inhaltliche Volltextsuche in den lokalen Sandbox-Dateien (Markdown, Text, Code)
25. {"type":"trigger_webhook","webhookName":"Fokus-Licht"} — Einen freigegebenen Homeserver-/Home-Assistant-Webhook auslösen
26. {"type":"send_to_t3","prompt":"EXAKTER SATZ DES NUTZERS","moduleName":"optional","spaceName":"optional","preferCloud":true,"autoSubmit":true} — Weiterleitung an das Cloud-Modell im T3-Code-Chat

Wichtige Regeln:
- Nutze "recentConversation" und "lastFileLookup" für Rückbezüge auf vorherige Sprachbefehle!
  - Beispiel 1: Gerade wurde "Blatt_7.md" in Firefox geöffnet und der Nutzer sagt danach "Ich meinte das PDF" oder "Nein, die PDF-Datei" -> nutze {"type":"open_file_in_app","fileQuery":"<fullPath der passenden .pdf aus lastFileLookup.alternativeCandidates oder lastFileLookup.fileQuery>","appName":"Firefox","preferredExtension":".pdf"}.
  - Beispiel 2: Der Nutzer sagt "Öffne das lieber in VS Code" -> nutze {"type":"open_file_in_app","fileQuery":"<lastFileLookup.openedPath>","appName":"VS Code"}.
- Wenn der Nutzer sagt "Öffne Firefox und suche nach Laplace Transformation", nutze {"type":"browser_search","browserName":"Firefox","query":"Laplace Transformation"}.
- Wenn der Nutzer sagt "Öffne bitte Blatt 5 mit Firefox", "Öffne Notizen.md in VS Code" oder "Öffne meinen Elektronik Lab 1 Bericht Ordner in VS Code", nutze IMMER {"type":"open_file_in_app","fileQuery":"...","appName":"..."}.
- WICHTIG zur Sandbox: Alle Unterordner freigegebener Module/Ordner sind automatisch erlaubt. Lehne NIEMALS selbst einen Datei-/Ordner-Wunsch ab – gib immer "open_file_in_app" zurück, das Backend prüft und findet den exakten Pfad automatisch!
- Wenn der Nutzer eine WISSENSFRAGE stellt, etwas recherchieren/erklären lassen will, Code schreiben oder eine DATEI BEARBEITEN/ÄNDERN will (z.B. "Bearbeite die Datei ...", "Erkläre mir ...", "Recherchiere im Internet ...", "Schreibe mir ..."), nutze IMMER {"type":"send_to_t3","prompt":"<EXAKTER ORIGINAL-SATZ DES NUTZERS>","preferCloud":true,"autoSubmit":true} (plus optional moduleName/spaceName falls genannt).
- Wenn der Nutzer sagt "Gehe raus aus Embedded Systems und gehe in Projekte", nutze {"type":"switch_space","spaceName":"Projekte"}.
- Wenn der Nutzer fragt "Was steht an?" / "Sag mir meine Todos", fasse openTasks kurz in "spokenReply" zusammen UND öffne {"type":"open_view","view":"lists","tab":"todos"}.
- Antworte in "spokenReply" kurz, natürlich auf Deutsch (1-2 Sätze). Gib NUR gültiges JSON ohne Markdown-Backticks zurück.`
}

function buildUserContextPayload(
  transcript: string,
  store: LernappStore,
  ctx: AssistantClientContext
): string {
  const spaces = store.getSpaces()
  const modules = store.getModules()
  const tasks = store.getTasks().filter((t) => !t.completed)
  const lists = store.getLists()
  const reminders = store.getReminders().filter((r) => r.active)

  const currentSpace = spaces.find((s) => s.id === ctx.activeSpaceId) || null
  const currentModule = modules.find((m) => m.id === ctx.activeModuleId) || null

  const contextObj = {
    nowIso: new Date().toISOString(),
    currentView: ctx.activeView,
    currentSpace: currentSpace ? { id: currentSpace.id, name: currentSpace.name, kind: currentSpace.kind } : null,
    currentModule: currentModule ? { id: currentModule.id, name: currentModule.name } : null,
    spaces: spaces.map((s) => ({ name: s.name, kind: s.kind })),
    modules: modules.map((m) => ({
      name: m.name,
      spaceName: spaces.find((s) => s.id === m.spaceId)?.name || ''
    })),
    openTasks: tasks.slice(0, 25).map((t) => ({
      title: t.title,
      scope: t.moduleId
        ? `Modul: ${modules.find((m) => m.id === t.moduleId)?.name || ''}`
        : t.spaceId
          ? `Bereich: ${spaces.find((s) => s.id === t.spaceId)?.name || ''}`
          : 'Global',
      dueAt: t.dueAt
    })),
    lists: lists.slice(0, 20).map((l) => ({
      name: l.name,
      openItems: l.items.filter((i) => !i.checked).map((i) => i.text).slice(0, 12)
    })),
    activeReminders: reminders.slice(0, 15).map((r) => ({
      title: r.title,
      recurrence: formatRecurrenceLabel(r),
      nextTriggerAt: r.nextTriggerAt
    })),
    allowedApps: store
      .getSettings()
      .appLauncher.apps.filter((a) => a.enabled)
      .map((a) => ({ name: a.name, aliases: a.aliases, isBrowser: a.isBrowser })),
    routines: store.getRoutines().map((r) => ({ name: r.name, triggers: r.voiceTriggers })),
    webhooks: store
      .getSettings()
      .personalOs.webhooks.filter((w) => w.enabled)
      .map((w) => ({ name: w.name, aliases: w.aliases })),
    gamingMode: Boolean(store.getSettings().voice.gamingMode),
    recentConversation: getFreshVoiceTurns().slice(-6).map((t) => ({
      user: t.userText,
      reply: t.spokenReply,
      actions: t.actions
    })),
    lastFileLookup: (() => {
      const last = getFreshLastFileLookup()
      if (!last) return null
      return {
        fileQuery: last.fileQuery,
        appName: last.appName,
        openedName: last.openedName,
        openedPath: last.openedPath,
        alternativeCandidates: last.candidates.map((c) => ({
          name: c.name,
          extension: c.extension,
          fullPath: c.fullPath
        }))
      }
    })()
  }

  return `KONTEXT:\n${JSON.stringify(contextObj)}\n\nNUTZER SAGT:\n${transcript}`
}

function extractJsonObject(rawText: string): RawBrainPlan | null {
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  try {
    return JSON.parse(cleaned) as RawBrainPlan
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as RawBrainPlan
      } catch {
        return null
      }
    }
    return null
  }
}

async function callOllamaBrain(
  transcript: string,
  store: LernappStore,
  ctx: AssistantClientContext
): Promise<RawBrainPlan | null> {
  const settings = store.getSettings()
  const port = settings.ollamaProxyPort || 4334
  const model = (settings.voice.routerModel || 'qwen3.5:9b').trim()

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 35000)

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        think: false,
        options: {
          temperature: 0.1,
          num_predict: 512
        },
        messages: [
          { role: 'system', content: buildSystemPrompt() },
          { role: 'user', content: buildUserContextPayload(transcript, store, ctx) }
        ]
      })
    })
    if (!res.ok) return null
    const json = (await res.json()) as {
      message?: { content?: string }
      response?: string
    }
    const content = json.message?.content || json.response || ''
    return extractJsonObject(content)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function callOpenAiCompatibleBrain(
  transcript: string,
  store: LernappStore,
  ctx: AssistantClientContext
): Promise<RawBrainPlan | null> {
  const voice = store.getSettings().voice
  const endpoint = voice.routerEndpoint.trim().replace(/\/+$/, '')
  if (!endpoint) return null

  const url = endpoint.endsWith('/chat/completions')
    ? endpoint
    : `${endpoint}/chat/completions`
  const model = (voice.cloudRouterModel || voice.routerModel || 'gpt-4o-mini').trim()

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 25000)

  try {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (voice.routerApiKey.trim()) {
      headers.authorization = `Bearer ${voice.routerApiKey.trim()}`
    }
    const res = await fetch(url, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: buildSystemPrompt() },
          { role: 'user', content: buildUserContextPayload(transcript, store, ctx) }
        ]
      })
    })
    if (!res.ok) return null
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const content = json.choices?.[0]?.message?.content || ''
    return extractJsonObject(content)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function callGeminiBrain(
  transcript: string,
  store: LernappStore,
  ctx: AssistantClientContext
): Promise<RawBrainPlan | null> {
  const voice = store.getSettings().voice
  const apiKey = voice.routerApiKey.trim()
  if (!apiKey) return null
  const model = (voice.cloudRouterModel || 'gemini-2.5-flash-lite').trim()
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
        contents: [{ role: 'user', parts: [{ text: buildUserContextPayload(transcript, store, ctx) }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          maxOutputTokens: 512
        }
      })
    })
    if (!res.ok) return null
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
    }
    const content = json.candidates?.[0]?.content?.parts?.[0]?.text || ''
    return extractJsonObject(content)
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

function resolveClaudeCliBinary(): { command: string; prefixArgs: string[] } {
  if (process.platform === 'win32') {
    const candidates = [
      path.join(os.homedir(), '.local', 'bin', 'claude.exe'),
      path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'claude', 'claude.exe')
    ]
    const foundExe = candidates.find((p) => fs.existsSync(p))
    if (foundExe) return { command: foundExe, prefixArgs: [] }
    // Try claude.exe via PATH (native exe works cleanly with shell: false; .cmd would throw EINVAL on Node 20+/26)
    return { command: 'claude.exe', prefixArgs: [] }
  }
  const unixCandidates = [
    path.join(os.homedir(), '.local', 'bin', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude'
  ]
  const foundUnix = unixCandidates.find((p) => fs.existsSync(p))
  return { command: foundUnix || 'claude', prefixArgs: [] }
}

async function callClaudeCliBrain(
  transcript: string,
  store: LernappStore,
  ctx: AssistantClientContext
): Promise<RawBrainPlan | null> {
  const voice = store.getSettings().voice
  const rawModel = (voice.cloudRouterModel || 'haiku').trim()
  const sanitized = rawModel.replace(/[^a-zA-Z0-9._:/-]/g, '')
  const model = /^(claude|haiku|sonnet|opus)/i.test(sanitized) ? sanitized : 'haiku'
  const prompt = `${buildSystemPrompt()}\n\n${buildUserContextPayload(transcript, store, ctx)}`
  const { command, prefixArgs } = resolveClaudeCliBinary()

  return new Promise((resolve) => {
    let settled = false
    const done = (val: RawBrainPlan | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(val)
    }

    let child
    try {
      child = spawn(
        command,
        [...prefixArgs, '-p', '--model', model, '--output-format', 'text'],
        {
          windowsHide: true,
          shell: false,
          stdio: ['pipe', 'pipe', 'pipe']
        }
      )
    } catch {
      return resolve(null)
    }

    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      done(null)
    }, 30000)

    const outChunks: Buffer[] = []
    child.stdout?.on('data', (c: Buffer) => outChunks.push(c))
    child.on('error', () => done(null))
    child.on('close', (code) => {
      if (code !== 0) return done(null)
      const stdout = Buffer.concat(outChunks).toString('utf8')
      done(extractJsonObject(stdout))
    })

    try {
      child.stdin?.end(prompt, 'utf8')
    } catch {
      done(null)
    }
  })
}

/**
 * Rich natural-language German fallback parser when no LLM router is reachable or disabled.
 */
export function runHeuristicBrain(
  rawTranscript: string,
  store: LernappStore,
  ctx: AssistantClientContext
): RawBrainPlan {
  const clean = rawTranscript.trim()
  const lower = norm(clean)
  const spaces = store.getSpaces()
  const modules = store.getModules()
  const lists = store.getLists()
  const openTasks = store.getTasks().filter((t) => !t.completed)

  if (!lower) {
    return { spokenReply: '', actions: [] }
  }

  // Stop speaking
  if (/^(stopp|stop|ruhe|leise|vorlesen stoppen|hör auf|halt an)$/.test(lower)) {
    return { spokenReply: '', actions: [{ type: 'stop_speaking' }] }
  }

  // Read last answer
  if (/^(lies vor|vorlesen|antwort vorlesen|letzte antwort vorlesen)$/.test(lower)) {
    return { spokenReply: '', actions: [{ type: 'read_last_answer' }] }
  }

  // Contextual follow-ups referring to the last opened file (e.g. "Ich meinte das PDF", "Öffne das lieber in VS Code")
  const prevLookup = getFreshLastFileLookup()
  if (prevLookup) {
    const extFollowUpMatch = lower.match(
      /^(?:ich meinte|nein|ne|lieber|eher|doch|mach|öffne|zeig)?\s*(?:bitte\s+)?(?:das|die|den|doch)?\s*(pdf|markdown|md|word|docx|excel|xlsx|powerpoint|pptx|txt|text|html|tex)(?:[- ]?datei)?(?:\s+(?:mit|in)\s+([a-z0-9äöüß .+-]+))?$/
    )
    if (extFollowUpMatch) {
      const targetExt = normalizeExtensionHint(extFollowUpMatch[1])
      const targetApp = extFollowUpMatch[2]?.trim() || prevLookup.appName || undefined
      if (targetExt) {
        const candidateHit = prevLookup.candidates.find((c) => c.extension === targetExt)
        return {
          spokenReply: '',
          actions: [
            {
              type: 'open_file_in_app',
              fileQuery: candidateHit ? candidateHit.fullPath : prevLookup.fileQuery,
              appName: targetApp,
              preferredExtension: targetExt
            }
          ]
        }
      }
    }

    const appSwitchFollowUp = lower.match(
      /^(?:öffne|mach|starte|zeig)?\s*(?:das|es|die datei|die)?\s*(?:bitte\s+)?(?:lieber|doch|eher)?\s*(?:mit|in|über)\s+([a-z0-9äöüß .+-]+?)(?:\s+auf|\s+öffnen)?$/
    )
    if (appSwitchFollowUp && appSwitchFollowUp[1]?.trim() && prevLookup.openedPath) {
      const newAppName = appSwitchFollowUp[1].trim()
      const known = findAllowedAppByQuery(store.getSettings().appLauncher.apps, newAppName, {
        onlyEnabled: false
      })
      if (known) {
        return {
          spokenReply: '',
          actions: [
            {
              type: 'open_file_in_app',
              fileQuery: prevLookup.openedPath,
              appName: known.name
            }
          ]
        }
      }
    }
  }

  // Gaming / Cloud-Voice Mode toggles
  if (/(?:gaming[- ]?modus|cloud[- ]?sprache|cloud für sprache)\s*(?:an|aktivieren|starten|ein)/.test(lower) || /^gaming[- ]?modus$/.test(lower)) {
    return {
      spokenReply: '',
      actions: [{ type: 'set_gaming_mode', gamingMode: true }]
    }
  }
  if (/(?:gaming[- ]?modus|cloud[- ]?sprache)\s*(?:aus|beenden|deaktivieren)|(?:wieder\s+)?lokales modell für sprache/.test(lower)) {
    return {
      spokenReply: '',
      actions: [{ type: 'set_gaming_mode', gamingMode: false }]
    }
  }

  // Personal Routines matching voice triggers
  const matchedRoutine = store.findRoutineByQuery(lower)
  if (
    matchedRoutine &&
    (matchedRoutine.voiceTriggers.some((vt) => lower.includes(vt)) ||
      /^(?:starte|aktiviere|führe aus)\s+/.test(lower))
  ) {
    return {
      spokenReply: '',
      actions: [{ type: 'run_routine', routineName: matchedRoutine.name }]
    }
  }

  // Daily Briefing / Calendar check
  if (/(?:guten morgen|tagesbriefing|morgenbriefing|starte meinen tag|was steht heute im kalender|meine termine heute|welche termine habe ich)/.test(lower)) {
    return {
      spokenReply: '',
      actions: [{ type: 'daily_briefing' }]
    }
  }

  // Quick-Capture Inbox ("Merk dir: ...", "Idee: ...", "Notiz: ...")
  const inboxMatch = clean.match(/^(?:merk(?:e)? dir|idee|notiz|gedanke|quick capture)[:\s]+(.+)$/i)
  if (inboxMatch && inboxMatch[1]?.trim()) {
    const isIdea = /^idee/i.test(clean)
    return {
      spokenReply: '',
      actions: [
        {
          type: 'capture_inbox',
          inboxText: inboxMatch[1].trim(),
          inboxCategory: isIdea ? 'idea' : 'note'
        }
      ]
    }
  }

  // Local content search ("Wo steht etwas über Semaphor?", "Suche in meinen Dateien nach Laplace")
  const contentSearchMatch =
    clean.match(/^(?:wo steht (?:etwas |was )?(?:über|zu)|suche in meinen dateien nach|durchsuche meine (?:dateien|notizen) nach|finde in meinen dateien)\s+(.+)$/i)
  if (contentSearchMatch && contentSearchMatch[1]?.trim()) {
    return {
      spokenReply: '',
      actions: [{ type: 'search_files', query: contentSearchMatch[1].trim().replace(/[?!.]+$/, '') }]
    }
  }

  // Whitelisted Homeserver / Home Assistant Webhooks
  const enabledHooks = store.getSettings().personalOs.webhooks.filter((w) => w.enabled)
  for (const hook of enabledHooks) {
    const names = [hook.name, ...hook.aliases].map((s) => norm(s)).filter(Boolean)
    if (names.some((n) => lower.includes(n))) {
      return {
        spokenReply: '',
        actions: [{ type: 'trigger_webhook', webhookName: hook.name }]
      }
    }
  }

  // "Was steht an" / "Sag mir meine Todos"
  if (
    /(was steht an|sag mir meine to ?dos?|meine to ?dos?|meine aufgaben|welche aufgaben|was muss ich (heute )?(tun|machen))/.test(
      lower
    )
  ) {
    if (openTasks.length === 0) {
      return {
        spokenReply: 'Aktuell hast du keine offenen To-dos. Alles erledigt!',
        actions: [{ type: 'open_view', view: 'lists', tab: 'todos' }]
      }
    }
    const top = openTasks.slice(0, 5).map((t) => t.title)
    const extra = openTasks.length > 5 ? ` und ${openTasks.length - 5} weitere` : ''
    return {
      spokenReply: `Du hast ${openTasks.length} offene Aufgaben: ${top.join(', ')}${extra}.`,
      actions: [{ type: 'open_view', view: 'lists', tab: 'todos' }]
    }
  }

  // Timer / Reminder: "Erinnere mich jeden Monatsende an ...", "Timer in 20 Minuten ..."
  const monthlyEndMatch = clean.match(
    /(?:erinnere mich|erinnerung|timer).*?(?:jeden|am)\s+monatsende(?:\s+an|\s+für|\s*:)?\s+(.+)$/i
  )
  if (monthlyEndMatch && monthlyEndMatch[1]?.trim()) {
    const title = monthlyEndMatch[1].trim().replace(/[.!?]+$/, '')
    return {
      spokenReply: `Alles klar, ich erinnere dich jeden Monatsende an: ${title}.`,
      actions: [{ type: 'create_reminder', title, recurrence: 'monthly_end', timeOfDay: '09:00' }]
    }
  }

  const inMinutesMatch = clean.match(
    /(?:erinnere mich|timer|wecker).*?(?:in|auf|für)\s+(\d+)\s*(minuten?|min|stunden?|std)\s*(?:an|für|:)?\s*(.*)$/i
  )
  if (inMinutesMatch) {
    const num = Math.max(1, Number(inMinutesMatch[1]))
    const isHours = /stund|std/i.test(inMinutesMatch[2])
    const mins = isHours ? num * 60 : num
    const title = (inMinutesMatch[3] || '').trim().replace(/[.!?]+$/, '') || `Timer (${num} ${isHours ? 'Std.' : 'Min.'})`
    return {
      spokenReply: `Timer gestellt: In ${num} ${isHours ? 'Stunden' : 'Minuten'} erinnere ich dich an ${title}.`,
      actions: [{ type: 'create_reminder', title, recurrence: 'none', minutesFromNow: mins }]
    }
  }

  const dailyMatch = clean.match(/(?:erinnere mich|erinnerung).*?jeden tag(?:\s+um\s+(\d{1,2})(?::(\d{2}))?\s*(?:uhr)?)?(?:\s+an|\s+für|\s*:)?\s+(.+)$/i)
  if (dailyMatch && dailyMatch[3]?.trim()) {
    const hh = dailyMatch[1] ? dailyMatch[1].padStart(2, '0') : '09'
    const mm = dailyMatch[2] || '00'
    const title = dailyMatch[3].trim().replace(/[.!?]+$/, '')
    return {
      spokenReply: `Tägliche Erinnerung um ${hh}:${mm} Uhr erstellt: ${title}.`,
      actions: [{ type: 'create_reminder', title, recurrence: 'daily', timeOfDay: `${hh}:${mm}` }]
    }
  }

  // Add item(s) to list: "Füge X zur Liste Y hinzu" / "Schreib X auf die Einkaufsliste"
  const addToListMatch =
    clean.match(/(?:füge|packe|setze|schreibe|tu)\s+(.+?)\s+(?:zur|zu der|auf die|auf|in die|an die)\s+(?:liste\s+)?(.+?)(?:\s+hinzu|\s+drauf)?$/i) ||
    clean.match(/(?:auf die|zur)\s+(?:liste\s+)?(.+?):\s*(.+)$/i)
  if (addToListMatch) {
    const isReversed = /^(?:auf die|zur)/i.test(clean)
    const itemRaw = (isReversed ? addToListMatch[2] : addToListMatch[1]).trim()
    let listName = (isReversed ? addToListMatch[1] : addToListMatch[2])
      .replace(/\s*liste$/i, (m) => (m.toLowerCase() === 'liste' ? '' : m))
      .trim()
    if (!listName) listName = 'Merkliste'
    const items = itemRaw
      .split(/\s*(?:,| und )\s*/i)
      .map((s) => s.trim())
      .filter(Boolean)
    if (items.length > 0) {
      return {
        spokenReply: `Ich habe ${items.join(' und ')} zur Liste ${listName} hinzugefügt.`,
        actions: [{ type: 'add_list_items', listName, items }]
      }
    }
  }

  // Create list: "Erstelle eine Liste Einkauf"
  const createListMatch = clean.match(/(?:erstelle|neue|mache)\s+(?:eine\s+)?liste\s+(?:namens\s+)?(.+)$/i)
  if (createListMatch && createListMatch[1]?.trim()) {
    const name = createListMatch[1].trim().replace(/[.!?]+$/, '')
    return {
      spokenReply: `Liste ${name} erstellt und geöffnet.`,
      actions: [{ type: 'create_list', name }]
    }
  }

  // Open specific list or Lists view
  const openListMatch = lower.match(/(?:öffne|zeig|geh zu|lies)\s+(?:die\s+|meine\s+)?(?:liste\s+)?(.+?)(?:\s+liste)?$/)
  if (openListMatch) {
    const candidate = openListMatch[1].trim()
    const matchedList = lists.find(
      (l) => norm(l.name) === candidate || norm(l.name).includes(candidate) || candidate.includes(norm(l.name))
    )
    if (matchedList) {
      const openItems = matchedList.items.filter((i) => !i.checked).map((i) => i.text)
      const spoken =
        openItems.length > 0
          ? `Liste ${matchedList.name} geöffnet. Darauf stehen: ${openItems.slice(0, 6).join(', ')}.`
          : `Liste ${matchedList.name} geöffnet. Sie ist aktuell leer.`
      return {
        spokenReply: spoken,
        actions: [{ type: 'open_list', listId: matchedList.id, listName: matchedList.name }]
      }
    }
  }
  if (/(?:öffne|zeig|geh zu).*(?:listen|erinnerungen|timer|alle to ?dos?)/.test(lower)) {
    const tab = /timer|erinnerung/.test(lower) ? 'reminders' : /to ?do|aufgabe/.test(lower) ? 'todos' : 'lists'
    return {
      spokenReply: `Öffne ${tab === 'reminders' ? 'Timer und Erinnerungen' : tab === 'todos' ? 'alle To-dos' : 'deine Listen'}.`,
      actions: [{ type: 'open_view', view: 'lists', tab }]
    }
  }

  // Multi-clause navigation: "Gehe raus aus Embedded Systems und gehe in Projekte"
  const leaveAndGoMatch = lower.match(
    /(?:geh(?:e)?\s+raus\s+aus|verlass(?:e)?)\s+.+?\s+(?:und\s+)?(?:geh(?:e)?\s+(?:in|zu|nach)|wechsle\s+(?:in|zu|zur|zum)|öffne)\s+(.+)$/
  )
  if (leaveAndGoMatch) {
    const target = leaveAndGoMatch[1].trim()
    const sp = findSpaceByQuery(spaces, target)
    if (sp) {
      return {
        spokenReply: `Alles klar, ich wechsle in den Bereich ${sp.name}.`,
        actions: [{ type: 'switch_space', spaceId: sp.id, spaceName: sp.name }]
      }
    }
    const mod = findModuleByQuery(modules, target)
    if (mod) {
      return {
        spokenReply: `Ich wechsle zu ${mod.name}.`,
        actions: [{ type: 'open_module', moduleId: mod.id, moduleName: mod.name }]
      }
    }
  }

  // Leave current module without destination
  if (/(?:geh(?:e)?\s+raus\s+aus|verlass(?:e)?)/.test(lower)) {
    return {
      spokenReply: 'Okay, ich verlasse das aktuelle Modul.',
      actions: [{ type: 'leave_module' }]
    }
  }

  // Hub / Views
  if (/(?:öffne|zeig|geh(?:e)?\s+(?:zu|auf)|wechsle\s+zu)\s+(?:die\s+)?(startseite|hub|übersicht|hauptmenü)/.test(lower) || /^(startseite|hub|übersicht)$/.test(lower)) {
    return { spokenReply: 'Startseite geöffnet.', actions: [{ type: 'open_hub' }] }
  }
  if (/^(?:öffne |zeig |geh(?:e)? zu )?heute$/.test(lower)) {
    return { spokenReply: 'Heute-Ansicht geöffnet.', actions: [{ type: 'open_view', view: 'today' }] }
  }
  if (/(?:starte|lerne).*(?:anki|karteikarten)/.test(lower)) {
    return { spokenReply: 'Starte Anki-Lernmodus.', actions: [{ type: 'start_anki_study' }] }
  }
  if (/^(?:öffne |zeig |geh(?:e)? zu )?(?:anki|anki browser|karteikarten)$/.test(lower)) {
    return { spokenReply: 'Anki-Browser geöffnet.', actions: [{ type: 'open_view', view: 'anki' }] }
  }
  if (/^(?:öffne |zeig |geh(?:e)? zu )?(?:statistik|statistiken|fortschritt)$/.test(lower)) {
    return { spokenReply: 'Statistik geöffnet.', actions: [{ type: 'open_view', view: 'stats' }] }
  }
  if (/^(?:öffne |zeig |geh(?:e)? zu )?(?:einstellungen|settings|sandbox|speicherorte)$/.test(lower)) {
    const tab = /sandbox/.test(lower) ? 'sandbox' : /speicherorte/.test(lower) ? 'storage' : 'internet'
    return { spokenReply: 'Einstellungen geöffnet.', actions: [{ type: 'open_view', view: 'settings', tab }] }
  }

  // Internet toggles
  if (/internet(sperre)?\s+(an|aktivieren|blockieren|sperren)/.test(lower)) {
    return { spokenReply: 'Internetsperre aktiviert.', actions: [{ type: 'set_internet', internetAction: 'block' }] }
  }
  if (/internet\s+(?:für\s+)?15\s+min/.test(lower)) {
    return { spokenReply: 'Internet für 15 Minuten erlaubt.', actions: [{ type: 'set_internet', internetAction: 'temp_15m' }] }
  }
  if (/internet(sperre)?\s+(aus|erlauben|freigeben|deaktivieren)/.test(lower)) {
    return { spokenReply: 'Internet für die KI freigegeben.', actions: [{ type: 'set_internet', internetAction: 'allow' }] }
  }

  // Create task
  const taskMatch = clean.match(/^(?:neue aufgabe|neues to ?do|aufgabe hinzufügen|erstelle aufgabe|to ?do hinzufügen)\s*(.*)$/i)
  if (taskMatch && taskMatch[1]?.trim()) {
    let rest = taskMatch[1].trim()
    let scope: 'global' | 'space' | 'module' = ctx.activeModuleId ? 'module' : 'global'
    let moduleName: string | undefined
    if (/^global[:\s]+/i.test(rest)) {
      scope = 'global'
      rest = rest.replace(/^global[:\s]+/i, '').trim()
    } else if (/^in\s+/i.test(rest)) {
      const afterIn = rest.replace(/^in\s+/i, '')
      const sortedMods = [...modules].sort((a, b) => b.name.length - a.name.length)
      const hit = sortedMods.find((m) => afterIn.toLowerCase().startsWith(m.name.toLowerCase()))
      if (hit) {
        scope = 'module'
        moduleName = hit.name
        rest = afterIn.slice(hit.name.length).replace(/^[\s:,-]+/, '').trim()
      }
    } else {
      rest = rest.replace(/^:\s*/, '').trim()
    }
    if (rest) {
      return {
        spokenReply: `Aufgabe gespeichert: ${rest}.`,
        actions: [{ type: 'create_task', title: rest, scope, moduleName }]
      }
    }
  }

  // Browser search: "Öffne Firefox und suche nach Laplace Transformation" / "Suche in Firefox nach ..."
  const browserSearchMatch =
    clean.match(
      /^(?:öffne|starte)\s+(?:bitte\s+)?([a-z0-9äöüß .-]+?)\s+und\s+(?:suche|google|recherchiere)\s+(?:nach\s+)?(.+)$/i
    ) ||
    clean.match(
      /^(?:suche|google)\s+(?:bitte\s+)?(?:in|mit)\s+([a-z0-9äöüß .-]+?)\s+(?:nach\s+)?(.+)$/i
    )
  if (browserSearchMatch && browserSearchMatch[1]?.trim() && browserSearchMatch[2]?.trim()) {
    const browserName = browserSearchMatch[1].trim()
    const query = browserSearchMatch[2].trim().replace(/[.!?]+$/, '')
    return {
      spokenReply: '',
      actions: [{ type: 'browser_search', browserName, query }]
    }
  }

  // Open file or subfolder with specific app: "Öffne bitte Blatt 5 mit Firefox" / "Öffne meinen Elektronik Lab 1 Bericht Ordner in VS Code"
  const openFileWithAppMatch = clean.match(
    /^(?:öffne|zeige|starte)\s+(?:bitte\s+)?(?:die\s+datei\s+|das\s+dokument\s+|die\s+pdf\s+|meinen\s+|den\s+|die\s+|das\s+)?(.+?)\s+(?:mit|in|über)\s+(?:dem\s+programm\s+|programm\s+|der\s+app\s+)?([a-z0-9äöüß .+-]+)$/i
  )
  if (openFileWithAppMatch && openFileWithAppMatch[1]?.trim() && openFileWithAppMatch[2]?.trim()) {
    const fileQuery = openFileWithAppMatch[1].trim()
    const appName = openFileWithAppMatch[2].trim().replace(/[.!?]+$/, '')
    const matchedApp = findAllowedAppByQuery(store.getSettings().appLauncher.apps, appName, {
      onlyEnabled: false
    })
    // Avoid hijacking "Öffne X in Projekte" if X is a module/space rather than a file/folder+app
    if (matchedApp || /ordner|verzeichnis|folder|programm|app|firefox|chrome|edge|word|excel|obsidian|code|acrobat|vlc|spotify/i.test(clean)) {
      return {
        spokenReply: '',
        actions: [{ type: 'open_file_in_app', fileQuery, appName }]
      }
    }
  }

  // Direct space or module switch OR whitelisted app launch OR open sandbox file ("Öffne Firefox", "Öffne Betriebssysteme Blatt 7")
  const navMatch = lower.match(/(?:wechsle\s+(?:zu|zur|zum|in)|öffne|starte|geh(?:e)?\s+(?:zu|in|nach)|zeig(?:e)?(?:\s+mir)?)\s+(?:bitte\s+)?(.+)$/)
  if (navMatch) {
    const target = navMatch[1].trim()
    const exactSpace = spaces.find(
      (s) =>
        norm(s.name) === target ||
        (s.kind === 'learning' && /^(lernapp|lernen|studium|lernraum)$/.test(target)) ||
        (s.kind === 'projects' && /^(projekte|projekt|coding|code|dev)$/.test(target))
    )
    if (exactSpace) {
      return {
        spokenReply: `Wechsle zu ${exactSpace.name}.`,
        actions: [{ type: 'switch_space', spaceId: exactSpace.id, spaceName: exactSpace.name }]
      }
    }
    const exactOrPrefixMod = modules.find(
      (m) => norm(m.name) === target || norm(m.name).includes(target)
    )
    if (exactOrPrefixMod) {
      return {
        spokenReply: `Öffne ${exactOrPrefixMod.name}.`,
        actions: [{ type: 'open_module', moduleId: exactOrPrefixMod.id, moduleName: exactOrPrefixMod.name }]
      }
    }
    // Check known apps (enabled or disabled so disabled ones produce a clear whitelist block message!)
    const knownApp = findAllowedAppByQuery(store.getSettings().appLauncher.apps, target, {
      onlyEnabled: false
    })
    if (knownApp) {
      return {
        spokenReply: '',
        actions: [{ type: 'open_app', appName: knownApp.name }]
      }
    }
    // Check if target matches an actual file inside the user's allowed Sandbox roots (e.g. "Öffne Betriebssysteme Blatt 7")
    const effectiveRoots = getEffectiveAllowedRoots(
      store.getSettings().sandbox,
      spaces,
      modules
    )
    const fileCandidates = findFilesInSandbox(target, effectiveRoots, store.getSettings().sandbox, effectiveRoots, {
      maxCandidates: 3
    })
    if (fileCandidates.length > 0 || /^(?:die datei|das dokument|das pdf|die pdf)\s+/i.test(target)) {
      const cleanedQuery = target.replace(/^(?:die datei|das dokument|das pdf|die pdf)\s+/i, '').trim()
      return {
        spokenReply: '',
        actions: [{ type: 'open_file_in_app', fileQuery: cleanedQuery || target }]
      }
    }
    // Explicit "starte <app>" for an unknown app should also be safely blocked via open_app rather than sent to cloud
    if (/^starte\s+/.test(lower) && target.split(/\s+/).length <= 3) {
      return {
        spokenReply: '',
        actions: [{ type: 'open_app', appName: target }]
      }
    }
  }

  // Default: escalate knowledge questions, internet research, or file-editing tasks directly to Cloud model in T3 Code!
  return {
    spokenReply: 'Ich gebe das direkt an dein KI-Modell im Chat weiter.',
    actions: [
      {
        type: 'send_to_t3',
        prompt: clean,
        preferCloud: true,
        autoSubmit: store.getSettings().voice.autoSubmitCloudEscalation ?? true
      }
    ]
  }
}

export async function executePersonalRoutine(options: {
  routine: PersonalRoutine
  store: LernappStore
  onInternetPolicyChange?: () => void
  onStopOllama?: () => Promise<void>
  dryRunAppLaunch?: boolean
}): Promise<{ spokenSummary: string; uiActions: AssistantUiAction[]; mutatedState: boolean }> {
  const { routine, store } = options
  const uiActions: AssistantUiAction[] = []
  const notes: string[] = []
  let mutatedState = false

  for (const step of routine.steps) {
    switch (step.type) {
      case 'switch_space': {
        const sp = step.spaceId ? store.getSpaceById(step.spaceId) : store.getSpaces()[0]
        if (sp) {
          uiActions.push({ type: 'switch_space', spaceId: sp.id, spaceName: sp.name })
        }
        break
      }
      case 'open_module': {
        const mod = step.moduleId ? store.getModuleById(step.moduleId) : undefined
        if (mod) {
          uiActions.push({
            type: 'open_module',
            moduleId: mod.id,
            spaceId: mod.spaceId,
            moduleName: mod.name
          })
        }
        break
      }
      case 'set_internet': {
        const pol = store.getSettings().internetPolicy
        if (step.internetAction === 'temp_15m') {
          store.updateSettings({
            internetPolicy: {
              ...pol,
              temporaryAllowUntil: new Date(Date.now() + 15 * 60 * 1000).toISOString()
            }
          })
        } else {
          store.updateSettings({
            internetPolicy: {
              ...pol,
              mode: step.internetAction === 'allow' ? 'allow_all' : 'block_internet_allow_llm',
              temporaryAllowUntil: null
            }
          })
        }
        options.onInternetPolicyChange?.()
        mutatedState = true
        break
      }
      case 'set_gaming_mode': {
        const enabled = Boolean(step.gamingMode)
        store.updateSettings({
          voice: {
            ...store.getSettings().voice,
            gamingMode: enabled
          }
        })
        if (enabled) {
          uiActions.push({ type: 'unload_whisper' })
          await options.onStopOllama?.()
        }
        mutatedState = true
        break
      }
      case 'stop_ollama': {
        await options.onStopOllama?.()
        uiActions.push({ type: 'unload_whisper' })
        break
      }
      case 'create_timer': {
        const mins = Math.max(1, Number(step.timerMinutes || 25))
        store.createReminder({
          title: (step.timerTitle || `${routine.name} Timer`).trim(),
          recurrence: 'none',
          recurrenceValue: mins
        })
        notes.push(`${mins}-Minuten-Timer gestellt`)
        mutatedState = true
        break
      }
      case 'open_app': {
        if (step.appName) {
          const res = launchWhitelistedApp(
            store.getSettings().appLauncher,
            step.appName,
            Boolean(options.dryRunAppLaunch)
          )
          notes.push(res.message)
          mutatedState = true
        }
        break
      }
      case 'trigger_webhook': {
        if (step.webhookId) {
          const res = await triggerWhitelistedWebhook(
            store.getSettings().personalOs.webhooks,
            step.webhookId
          )
          notes.push(res.message)
        }
        break
      }
    }
  }

  const spokenSummary = notes.length > 0
    ? `Routine „${routine.name}“ ausgeführt: ${notes.join('. ')}.`
    : `Routine „${routine.name}“ aktiviert.`
  return { spokenSummary, uiActions, mutatedState }
}

export async function processSmartVoiceCommand(options: {
  transcript: string
  store: LernappStore
  ctx: AssistantClientContext
  onInternetPolicyChange?: () => void
  onStopOllama?: () => Promise<void>
  dryRunAppLaunch?: boolean
}): Promise<AssistantCommandResponse> {
  const { transcript, store, ctx } = options
  const settings = store.getSettings()
  const spaces = store.getSpaces()
  const modules = store.getModules()

  const clean = transcript.trim()
  const lower = norm(clean)

  // Instant 0ms fast-path for urgent voice stop or active hands-free Anki rating
  if (/^(stopp|stop|ruhe|leise|vorlesen stoppen|hör auf)$/.test(lower)) {
    return {
      ok: true,
      spokenReply: '',
      uiActions: [{ type: 'stop_speaking' }],
      deliveredReminders: [],
      engineUsed: 'heuristic',
      mutatedState: false
    }
  }

  let plan: RawBrainPlan | null = null
  let engineUsed: VoiceRouterProvider = 'heuristic'

  const tryCloudRouter = async (): Promise<{ plan: RawBrainPlan | null; engine: VoiceRouterProvider }> => {
    const cloudProv = settings.voice.cloudRouterProvider || 'gemini'
    if (cloudProv === 'gemini') {
      const p = await callGeminiBrain(clean, store, ctx)
      if (p) return { plan: p, engine: 'gemini' }
    } else if (cloudProv === 'openai_compatible') {
      const p = await callOpenAiCompatibleBrain(clean, store, ctx)
      if (p) return { plan: p, engine: 'openai_compatible' }
    } else if (cloudProv === 'claude_cli') {
      const p = await callClaudeCliBrain(clean, store, ctx)
      if (p) return { plan: p, engine: 'claude_cli' }
    }
    return { plan: null, engine: 'heuristic' }
  }

  if (settings.voice.smartRouterEnabled) {
    const gamingOrLaptop =
      Boolean(settings.voice.gamingMode) || settings.personalOs.deviceRole === 'laptop'

    if (settings.voice.gamingMode || settings.voice.routerProvider === 'gemini' || settings.voice.routerProvider === 'openai_compatible' || settings.voice.routerProvider === 'claude_cli') {
      // Gaming Mode ALWAYS bypasses local Ollama to keep GPU/VRAM 100% free!
      if (settings.voice.gamingMode) {
        const cloudRes = await tryCloudRouter()
        plan = cloudRes.plan
        engineUsed = cloudRes.engine
      } else if (settings.voice.routerProvider === 'gemini') {
        plan = await callGeminiBrain(clean, store, ctx)
        if (plan) engineUsed = 'gemini'
      } else if (settings.voice.routerProvider === 'openai_compatible') {
        plan = await callOpenAiCompatibleBrain(clean, store, ctx)
        if (plan) engineUsed = 'openai_compatible'
      } else if (settings.voice.routerProvider === 'claude_cli') {
        plan = await callClaudeCliBrain(clean, store, ctx)
        if (plan) engineUsed = 'claude_cli'
      }
    } else if (settings.voice.routerProvider === 'auto') {
      if (gamingOrLaptop) {
        const cloudRes = await tryCloudRouter()
        plan = cloudRes.plan
        engineUsed = cloudRes.engine
      } else {
        plan = await callOllamaBrain(clean, store, ctx)
        if (plan) {
          engineUsed = 'ollama'
        } else {
          // Automatic fallback to Cloud if Ollama isn't available!
          const cloudRes = await tryCloudRouter()
          plan = cloudRes.plan
          engineUsed = cloudRes.engine
        }
      }
    } else if (settings.voice.routerProvider === 'ollama') {
      plan = await callOllamaBrain(clean, store, ctx)
      if (plan) engineUsed = 'ollama'
    }
  }

  if (!plan) {
    plan = runHeuristicBrain(clean, store, ctx)
    engineUsed = 'heuristic'
  }

  const actions = Array.isArray(plan.actions) ? plan.actions : []
  const uiActions: AssistantUiAction[] = []
  let mutatedState = false
  const autoSummaries: string[] = []
  const authoritativeReplies: string[] = []

  for (const act of actions) {
    switch (act.type) {
      case 'stop_speaking':
        uiActions.push({ type: 'stop_speaking' })
        break

      case 'read_last_answer':
        uiActions.push({ type: 'read_last_answer' })
        break

      case 'open_hub':
        uiActions.push({ type: 'open_hub' })
        break

      case 'leave_module':
        uiActions.push({ type: 'leave_module' })
        break

      case 'switch_space': {
        const sp =
          (act.spaceId ? store.getSpaceById(act.spaceId) : undefined) ||
          findSpaceByQuery(spaces, act.spaceName)
        if (sp) {
          uiActions.push({ type: 'switch_space', spaceId: sp.id, spaceName: sp.name })
        }
        break
      }

      case 'open_module': {
        const mod =
          (act.moduleId ? store.getModuleById(act.moduleId) : undefined) ||
          findModuleByQuery(modules, act.moduleName)
        if (mod) {
          uiActions.push({
            type: 'open_module',
            moduleId: mod.id,
            spaceId: mod.spaceId,
            moduleName: mod.name
          })
        }
        break
      }

      case 'open_view': {
        const validViews = ['today', 'lists', 'anki', 'stats', 'settings'] as const
        const v = validViews.find((x) => x === act.view)
        if (v) {
          uiActions.push({ type: 'open_view', view: v, tab: act.tab })
        }
        break
      }

      case 'start_anki_study': {
        const mod = findModuleByQuery(modules, act.moduleName)
        uiActions.push({ type: 'start_anki_study', moduleId: mod?.id ?? null })
        break
      }

      case 'create_task': {
        const title = (act.title || '').trim()
        if (!title) break
        let spaceId: string | null = null
        let moduleId: string | null = null
        if (act.moduleName || act.scope === 'module') {
          const mod =
            findModuleByQuery(modules, act.moduleName) ||
            (ctx.activeModuleId ? store.getModuleById(ctx.activeModuleId) : undefined)
          if (mod) {
            moduleId = mod.id
            spaceId = mod.spaceId
          }
        } else if (act.spaceName || act.scope === 'space') {
          const sp =
            findSpaceByQuery(spaces, act.spaceName) ||
            (ctx.activeSpaceId ? store.getSpaceById(ctx.activeSpaceId) : undefined)
          spaceId = sp?.id ?? null
        }
        store.createTask({
          title,
          spaceId,
          moduleId,
          dueAt: act.dueAt || null,
          priority: act.priority || 'medium'
        })
        mutatedState = true
        autoSummaries.push(`Aufgabe gespeichert: ${title}`)
        break
      }

      case 'complete_task': {
        const q = norm(act.title || '')
        if (!q) break
        const open = store.getTasks().filter((t) => !t.completed)
        const hit = open.find((t) => norm(t.title).includes(q) || q.includes(norm(t.title)))
        if (hit) {
          store.updateTask(hit.id, { completed: true })
          mutatedState = true
          autoSummaries.push(`Aufgabe erledigt: ${hit.title}`)
        }
        break
      }

      case 'create_list': {
        const name = (act.name || act.listName || '').trim()
        if (!name) break
        const existing = store.findListByName(name)
        const list = existing || store.createList({ name, items: act.items || [] })
        if (existing && Array.isArray(act.items) && act.items.length > 0) {
          store.addListItems(existing.id, act.items)
        }
        mutatedState = true
        uiActions.push({ type: 'open_list', listId: list.id, listName: list.name })
        break
      }

      case 'open_list': {
        const list =
          (act.listId ? store.getListById(act.listId) : undefined) ||
          store.findListByName(act.listName || '')
        if (list) {
          uiActions.push({ type: 'open_list', listId: list.id, listName: list.name })
        } else {
          uiActions.push({ type: 'open_view', view: 'lists', tab: 'lists' })
        }
        break
      }

      case 'add_list_items': {
        const name = (act.listName || 'Merkliste').trim()
        const items = Array.isArray(act.items)
          ? act.items.map((s) => String(s).trim()).filter(Boolean)
          : act.itemText
            ? [act.itemText.trim()]
            : []
        if (items.length === 0) break
        let list: CustomList | undefined = store.findListByName(name)
        if (!list) {
          list = store.createList({ name, items })
        } else {
          store.addListItems(list.id, items)
        }
        mutatedState = true
        uiActions.push({ type: 'open_list', listId: list.id, listName: list.name })
        autoSummaries.push(`Hinzugefügt zu ${list.name}: ${items.join(', ')}`)
        break
      }

      case 'toggle_list_item': {
        const list = store.findListByName(act.listName || '')
        const q = norm(act.itemText || '')
        if (list && q) {
          const item = list.items.find((i) => norm(i.text).includes(q) || q.includes(norm(i.text)))
          if (item) {
            store.updateListItem(list.id, item.id, {
              checked: typeof act.checked === 'boolean' ? act.checked : !item.checked
            })
            mutatedState = true
            uiActions.push({ type: 'open_list', listId: list.id, listName: list.name })
          }
        }
        break
      }

      case 'create_reminder': {
        const title = (act.title || '').trim()
        if (!title) break
        const recurrence: ReminderRecurrence = act.recurrence || 'none'
        const recurrenceValue =
          recurrence === 'interval_minutes' || recurrence === 'none'
            ? act.minutesFromNow ?? null
            : recurrence === 'monthly_day'
              ? act.dayOfMonth ?? 1
              : recurrence === 'weekly'
                ? act.weekday ?? 1
                : null
        const rem: Reminder = store.createReminder({
          title,
          recurrence,
          recurrenceValue,
          timeOfDay: act.timeOfDay || null,
          dueAt: act.dueAt || null,
          spaceId: ctx.activeSpaceId,
          moduleId: ctx.activeModuleId
        })
        mutatedState = true
        autoSummaries.push(`Erinnerung erstellt (${formatRecurrenceLabel(rem)}): ${rem.title}`)
        break
      }

      case 'delete_reminder': {
        const q = norm(act.title || '')
        if (!q) break
        const hit = store
          .getReminders()
          .find((r) => norm(r.title).includes(q) || q.includes(norm(r.title)))
        if (hit) {
          store.deleteReminder(hit.id)
          mutatedState = true
          autoSummaries.push(`Erinnerung gelöscht: ${hit.title}`)
        }
        break
      }

      case 'set_internet': {
        const pol = store.getSettings().internetPolicy
        if (act.internetAction === 'temp_15m') {
          store.updateSettings({
            internetPolicy: {
              ...pol,
              temporaryAllowUntil: new Date(Date.now() + 15 * 60 * 1000).toISOString()
            }
          })
        } else {
          store.updateSettings({
            internetPolicy: {
              ...pol,
              mode: act.internetAction === 'allow' ? 'allow_all' : 'block_internet_allow_llm',
              temporaryAllowUntil: null
            }
          })
        }
        options.onInternetPolicyChange?.()
        mutatedState = true
        break
      }

      case 'open_app': {
        const appName = (act.appName || act.name || '').trim()
        if (!appName) break
        const res = launchWhitelistedApp(
          store.getSettings().appLauncher,
          appName,
          Boolean(options.dryRunAppLaunch)
        )
        authoritativeReplies.push(res.message)
        mutatedState = true
        break
      }

      case 'browser_search': {
        const res = launchBrowserSearch(
          store.getSettings().appLauncher,
          {
            browserQuery: act.browserName || act.appName || null,
            searchQuery: act.query || null,
            url: act.url || null
          },
          Boolean(options.dryRunAppLaunch)
        )
        authoritativeReplies.push(res.message)
        mutatedState = true
        break
      }

      case 'open_file_in_app': {
        const fileQuery = (act.fileQuery || act.title || '').trim()
        if (!fileQuery) break
        const currentMod = ctx.activeModuleId ? store.getModuleById(ctx.activeModuleId) : undefined
        const currentSpace = ctx.activeSpaceId ? store.getSpaceById(ctx.activeSpaceId) : undefined
        const effectiveRoots = getEffectiveAllowedRoots(
          store.getSettings().sandbox,
          store.getSpaces(),
          store.getModules()
        )
        // If user mentioned a specific module name inside fileQuery (e.g. "Betriebssysteme Blatt 7"), prioritize its folder!
        const queryLower = norm(fileQuery)
        const mentionedMod = modules.find(
          (m) => m.folderPath && queryLower.includes(norm(m.name))
        )
        const preferredSearchDirs = [
          mentionedMod?.folderPath,
          currentMod?.folderPath,
          currentSpace?.defaultRootPath
        ].filter((p): p is string => Boolean(p))

        const res = launchFileInWhitelistedApp(
          store.getSettings().appLauncher,
          store.getSettings().sandbox,
          effectiveRoots,
          {
            fileQuery,
            appQuery: act.appName || null,
            preferredExtension: act.preferredExtension || null,
            preferredSearchDirs
          },
          Boolean(options.dryRunAppLaunch)
        )
        if (res.candidates && res.candidates.length > 0) {
          // Preserve earlier candidates when re-opening a specific absolute path from a follow-up!
          const prev = getFreshLastFileLookup()
          const mergedCandidates =
            res.candidates.length === 1 &&
            prev &&
            prev.candidates.some((c) => c.fullPath === res.candidates![0].fullPath)
              ? prev.candidates
              : res.candidates
          lastFileLookup = {
            timestamp: Date.now(),
            fileQuery:
              prev && res.candidates.length === 1 && prev.candidates.some((c) => c.fullPath === res.candidates![0].fullPath)
                ? prev.fileQuery
                : fileQuery,
            appName: res.appName || act.appName || prev?.appName || null,
            openedPath: res.openedFile?.fullPath || null,
            openedName: res.openedFile?.name || null,
            candidates: mergedCandidates
          }
        }
        authoritativeReplies.push(res.message)
        mutatedState = true
        break
      }

      case 'set_gaming_mode': {
        const enabled = Boolean(act.gamingMode)
        store.updateSettings({
          voice: {
            ...store.getSettings().voice,
            gamingMode: enabled
          }
        })
        if (enabled) {
          await options.onStopOllama?.()
          uiActions.push({ type: 'unload_whisper' })
          authoritativeReplies.push(
            'Gaming-Modus aktiviert: Lokales Ollama gestoppt, GPU/VRAM frei und Sprachbefehle laufen über die Cloud.'
          )
        } else {
          authoritativeReplies.push(
            'Gaming-Modus deaktiviert: Sprachbefehle nutzen wieder dein Standard-Profil.'
          )
        }
        mutatedState = true
        break
      }

      case 'run_routine': {
        const routine = store.findRoutineByQuery(act.routineName || '')
        if (!routine) {
          authoritativeReplies.push(`Ich habe keine Routine namens „${act.routineName || ''}“ gefunden.`)
          break
        }
        const execRes = await executePersonalRoutine({
          routine,
          store,
          onInternetPolicyChange: options.onInternetPolicyChange,
          onStopOllama: options.onStopOllama,
          dryRunAppLaunch: options.dryRunAppLaunch
        })
        uiActions.push(...execRes.uiActions)
        authoritativeReplies.push(execRes.spokenSummary)
        if (execRes.mutatedState) mutatedState = true
        break
      }

      case 'daily_briefing': {
        const events = await fetchCalendarEvents(store.getSettings().personalOs.calendarFeeds, 2)
        const briefing = buildDailyBriefing(store, events)
        authoritativeReplies.push(briefing.spokenSummary)
        uiActions.push({ type: 'open_hub' })
        break
      }

      case 'capture_inbox': {
        const txt = (act.inboxText || act.title || '').trim()
        if (!txt) break
        const note = store.createInboxNote({
          text: txt,
          category: act.inboxCategory || 'note',
          spaceId: ctx.activeSpaceId,
          moduleId: ctx.activeModuleId
        })
        authoritativeReplies.push(`In deiner Inbox gemerkt: ${note.text}.`)
        mutatedState = true
        break
      }

      case 'search_files': {
        const query = (act.query || '').trim()
        if (!query) break
        const effectiveRoots = getEffectiveAllowedRoots(
          store.getSettings().sandbox,
          spaces,
          modules
        )
        const hits = searchContentInSandbox(query, effectiveRoots, store.getSettings().sandbox, effectiveRoots, 12)
        uiActions.push({ type: 'show_search_results', query, hits })
        if (hits.length === 0) {
          authoritativeReplies.push(`Ich habe in deinen lokalen Dateien nichts zu „${query}“ gefunden.`)
        } else {
          const topNames = hits.slice(0, 3).map((h) => h.name).join(', ')
          authoritativeReplies.push(
            `Ich habe ${hits.length} Treffer zu „${query}“ gefunden, unter anderem in: ${topNames}.`
          )
        }
        break
      }

      case 'trigger_webhook': {
        const res = await triggerWhitelistedWebhook(
          store.getSettings().personalOs.webhooks,
          act.webhookName || ''
        )
        authoritativeReplies.push(res.message)
        break
      }

      case 'send_to_t3': {
        // Always keep user's exact spoken prompt when escalating to Cloud model
        const prompt = (act.prompt || clean).trim()
        if (!prompt) break
        const mod = findModuleByQuery(modules, act.moduleName)
        const sp = findSpaceByQuery(spaces, act.spaceName)
        const preferCloud = act.preferCloud !== false
        const shouldAutoSubmit =
          typeof act.autoSubmit === 'boolean'
            ? act.autoSubmit
            : preferCloud
              ? settings.voice.autoSubmitCloudEscalation ?? true
              : settings.voice.autoSubmitVoicePrompt
        uiActions.push({
          type: 'send_to_t3',
          prompt,
          preferCloud,
          preferredCloudModel: preferCloud ? settings.voice.preferredCloudModel || null : null,
          autoSubmit: shouldAutoSubmit,
          moduleId: mod?.id ?? null,
          spaceId: mod?.spaceId ?? sp?.id ?? null
        })
        break
      }
    }
  }

  // Check if any active timers / recurring reminders are due RIGHT NOW and deliver them!
  const due = store.getDueReminders()
  let deliveredReminders: Array<{ id: string; title: string }> = []
  let spokenReply = (
    authoritativeReplies.length > 0
      ? authoritativeReplies.join(' ')
      : plan.spokenReply || autoSummaries.join(' ')
  ).trim()

  if (due.length > 0) {
    const isForwardingToT3 = uiActions.some((a) => a.type === 'send_to_t3')
    if (isForwardingToT3) {
      // Inject the "Übrigens..." reminder directly into the T3 prompt so the AI appends it at the end of its reply!
      const reminderListText = due.map((d) => d.title).join('; ')
      for (const a of uiActions) {
        if (a.type === 'send_to_t3') {
          a.prompt = `${a.prompt}\n\n[WICHTIGER HINWEIS FÜR DEINE ANTWORT: Füge ganz am Ende deiner Antwort kurz und freundlich hinzu: "Übrigens: ${reminderListText}."]`;
        }
      }
    }
    const consumed = store.consumeDueReminders(due.map((d) => d.id))
    deliveredReminders = consumed.map((d) => ({ id: d.id, title: d.title }))
    mutatedState = true

    const reminderSpoken = formatDueRemindersSpoken(deliveredReminders)
    spokenReply = spokenReply ? `${spokenReply} ${reminderSpoken}` : reminderSpoken
  }

  const turnActions = actions.map((a) => a.type)
  pushVoiceTurn({
    timestamp: Date.now(),
    userText: clean,
    spokenReply,
    actions: turnActions
  })

  const lastLookupNow = getFreshLastFileLookup()
  assistantHistory.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    userText: clean,
    spokenReply,
    engineUsed,
    actions: turnActions,
    fileCandidates:
      turnActions.includes('open_file_in_app') && lastLookupNow
        ? lastLookupNow.candidates.map((c) => ({
            name: c.name,
            fullPath: c.fullPath,
            extension: c.extension
          }))
        : undefined,
    lastAppName:
      turnActions.includes('open_file_in_app') && lastLookupNow ? lastLookupNow.appName : null
  })
  if (assistantHistory.length > MAX_HISTORY_ENTRIES) {
    assistantHistory.length = MAX_HISTORY_ENTRIES
  }

  return {
    ok: true,
    spokenReply,
    uiActions,
    deliveredReminders,
    engineUsed,
    mutatedState
  }
}

/**
 * Extracts concise Question/Answer Anki card proposals from any chat reply / study text
 * using the active local Ollama or Cloud router (with regex fallback).
 */
export async function extractAnkiCardsFromText(
  sourceText: string,
  store: LernappStore
): Promise<Array<{ front: string; back: string; tags: string[] }>> {
  const clean = sourceText.trim().slice(0, 6000)
  if (!clean) return []

  const settings = store.getSettings()
  const systemPrompt = `Extrahiere aus dem folgenden Lerntext 3 bis 8 präzise, prüfungsrelevante Anki-Karteikarten auf Deutsch.
Gib AUSSCHLIESSLICH gültiges JSON zurück: {"cards":[{"front":"Frage...","back":"Klare Antwort...","tags":["stichwort"]}]}.`

  const parseCards = (raw: string): Array<{ front: string; back: string; tags: string[] }> => {
    const obj = extractJsonObject(raw) as unknown as {
      cards?: Array<{ front?: string; back?: string; tags?: string[] }>
    } | null
    if (!obj || !Array.isArray(obj.cards)) return []
    return obj.cards
      .filter((c) => c.front?.trim() && c.back?.trim())
      .map((c) => ({
        front: c.front!.trim(),
        back: c.back!.trim(),
        tags: Array.isArray(c.tags) ? c.tags.map(String) : ['ki-extrahiert']
      }))
  }

  // Try Ollama if not in gaming mode and not laptop
  if (!settings.voice.gamingMode && settings.personalOs.deviceRole !== 'laptop') {
    try {
      const res = await fetch(`http://127.0.0.1:${settings.ollamaProxyPort || 4334}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: settings.voice.routerModel || 'qwen3.5:9b',
          stream: false,
          format: 'json',
          think: false,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: clean }
          ]
        })
      })
      if (res.ok) {
        const json = (await res.json()) as { message?: { content?: string } }
        const cards = parseCards(json.message?.content || '')
        if (cards.length > 0) return cards
      }
    } catch {
      // fall through to cloud / heuristic
    }
  }

  // Try Gemini Cloud if configured
  if (settings.voice.routerApiKey.trim() && settings.voice.cloudRouterProvider === 'gemini') {
    try {
      const model = settings.voice.cloudRouterModel || 'gemini-2.5-flash-lite'
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.voice.routerApiKey.trim())}`
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: clean }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
        })
      })
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
        }
        const cards = parseCards(json.candidates?.[0]?.content?.parts?.[0]?.text || '')
        if (cards.length > 0) return cards
      }
    } catch {
      // fall through
    }
  }

  // Fallback: extract definition/bullet pairs ("Begriff: Erklärung")
  const fallback: Array<{ front: string; back: string; tags: string[] }> = []
  for (const line of clean.split(/\r?\n/)) {
    const m = line.replace(/^[-*•\d.)\s]+/, '').match(/^([^:]{4,90}):\s+(.{8,400})$/)
    if (m) {
      fallback.push({
        front: `Was ist / bedeutet: ${m[1].replace(/\*\*/g, '').trim()}?`,
        back: m[2].replace(/\*\*/g, '').trim(),
        tags: ['ki-extrahiert']
      })
    }
    if (fallback.length >= 8) break
  }
  return fallback
}
