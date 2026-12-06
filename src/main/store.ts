import fs from 'fs'
import path from 'path'
import os from 'os'
import crypto from 'crypto'
import { execFile } from 'child_process'
import type {
  AnkiCard,
  AppSettings,
  CustomList,
  CustomListItem,
  InboxNote,
  LearningModule,
  ModuleFileNode,
  PathMappingRule,
  PersonalOsConfig,
  PersonalRoutine,
  Reminder,
  ReminderRecurrence,
  ReviewLogEntry,
  RoutineStep,
  SandboxConfig,
  StoragePathsConfig,
  StudyTask,
  VoiceSettings,
  WorkspaceSpace,
  WorkspaceSpaceFeatures,
  WorkspaceSpaceIcon,
  WorkspaceSpaceKind
} from '../shared/types.ts'
import {
  DEFAULT_LLM_PROVIDER_WHITELIST,
  DEFAULT_SILENT_TELEMETRY_BLOCKLIST
} from './internetGuard.ts'
import {
  advanceDeliveredReminders,
  computeNextTriggerAt,
  getDueReminders as filterDueReminders
} from './reminders.ts'
import { createDefaultAppLauncherConfig, discoverInstalledApps } from './appLauncher.ts'

export const DEFAULT_LEARNING_SPACE_ID = 'space-learning'
export const DEFAULT_PROJECTS_SPACE_ID = 'space-projects'

export interface PersistedData {
  settings: AppSettings
  spaces: WorkspaceSpace[]
  modules: LearningModule[]
  tasks: StudyTask[]
  lists: CustomList[]
  reminders: Reminder[]
  routines: PersonalRoutine[]
  inbox: InboxNote[]
  cards: AnkiCard[]
  reviewLogs: ReviewLogEntry[]
}

/**
 * Machine-local profile stored in bootstrapDir/device-profile.json so syncing state.json
 * via Nextcloud between Windows PC (GPU) and MacBook (Laptop) never overwrites local paths,
 * app whitelists, or local-vs-cloud voice engine preferences!
 */
interface DeviceProfileOverlay {
  t3Mode?: 'local' | 'remote'
  t3RemoteUrl?: string
  t3RemoteHubUrl?: string
  t3RemoteHubToken?: string
  pathMappings?: PathMappingRule[]
  t3CliPath?: string
  defaultStudyRoot?: string
  sandbox?: SandboxConfig
  appLauncher?: AppSettings['appLauncher']
  deviceName?: string
  deviceRole?: PersonalOsConfig['deviceRole']
  voiceLocal?: Partial<
    Pick<
      VoiceSettings,
      | 'sttEngine'
      | 'whisperModel'
      | 'whisperDevice'
      | 'gamingMode'
      | 'routerProvider'
      | 'routerModel'
      | 'cloudRouterProvider'
      | 'cloudRouterModel'
      | 'routerEndpoint'
      | 'routerApiKey'
      | 'piperUrl'
      | 'ttsVoiceName'
    >
  >
}

export const MODULE_COLORS = [
  '#38bdf8', // sky
  '#34d399', // emerald
  '#fbbf24', // amber
  '#a78bfa', // violet
  '#f472b6', // pink
  '#fb923c', // orange
  '#60a5fa', // blue
  '#2dd4bf', // teal
  '#f87171', // red
  '#a3e635'  // lime
]

export function getOsDefaultDataDir(): string {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Lernapp')
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    return path.join(appData, 'Lernapp')
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(xdg, 'lernapp')
}

export function getDefaultDataDir(): string {
  return getOsDefaultDataDir()
}

export function getDefaultT3CliPath(): string {
  if (process.platform === 'win32') {
    return path.join(os.homedir(), '.t3', 'bin', 't3.cmd')
  }
  const candidates = [
    path.join(os.homedir(), '.t3', 'bin', 't3'),
    '/opt/homebrew/bin/t3',
    '/usr/local/bin/t3'
  ]
  return candidates.find((p) => fs.existsSync(p)) || candidates[0]
}

export function createDefaultStoragePaths(baseDir = getOsDefaultDataDir()): StoragePathsConfig {
  return {
    dataDir: baseDir,
    ankiStorageDir: path.join(baseDir, 'anki'),
    t3BaseDir: path.join(baseDir, 't3-home'),
    ollamaConfigDir: path.join(os.homedir(), '.claude-ollama')
  }
}

export function createDefaultVoiceSettings(): VoiceSettings {
  return {
    sttEngine: 'webspeech',
    whisperModel: 'onnx-community/whisper-small',
    whisperDevice: 'webgpu',
    language: 'de-DE',
    ttsEnabled: true,
    ttsAutoReadAi: false,
    ttsAutoReadAnki: false,
    ttsVoiceName: '',
    ttsRate: 1.05,
    piperUrl: '',
    wakewordEnabled: false,
    wakeword: 'Jarvis',
    autoSubmitVoicePrompt: false,
    autoSubmitCloudEscalation: true,
    preferredCloudModel: '',
    vadThreshold: 0.025,
    vadSilenceMs: 1100,
    smartRouterEnabled: true,
    gamingMode: false,
    routerProvider: process.platform === 'darwin' ? 'auto' : 'auto',
    routerModel: 'qwen3.5:9b',
    cloudRouterProvider: 'gemini',
    cloudRouterModel: 'gemini-2.5-flash-lite',
    routerEndpoint: '',
    routerApiKey: ''
  }
}

export function createDefaultPersonalOsConfig(): PersonalOsConfig {
  return {
    deviceName: os.hostname() || (process.platform === 'darwin' ? 'MacBook' : 'Desktop-PC'),
    deviceRole: process.platform === 'darwin' ? 'laptop' : 'desktop_gpu',
    calendarFeeds: [],
    webhooks: []
  }
}

export function createDefaultRoutines(): PersonalRoutine[] {
  const now = new Date().toISOString()
  return [
    {
      id: 'routine-study',
      name: 'Lernsession starten',
      description: 'Wechselt in Lernapp, aktiviert Internetsperre und stellt einen 45-Minuten-Fokus-Timer.',
      icon: 'book',
      color: '#38bdf8',
      voiceTriggers: ['lernsession starten', 'lernmodus starten', 'fokus modus', 'ich will lernen'],
      steps: [
        { type: 'switch_space', spaceId: DEFAULT_LEARNING_SPACE_ID },
        { type: 'set_internet', internetAction: 'block' },
        { type: 'set_gaming_mode', gamingMode: false },
        { type: 'create_timer', timerMinutes: 45, timerTitle: 'Lernsession-Pause (45 Min. vorbei)' }
      ],
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'routine-gaming',
      name: 'Gaming-Modus',
      description: 'Gibt 100 % GPU/VRAM frei (stoppt Ollama & Whisper) und schaltet Sprachbefehle auf Cloud um.',
      icon: 'gamepad',
      color: '#a78bfa',
      voiceTriggers: ['gaming modus', 'gaming modus an', 'ich gehe zocken', 'zock modus'],
      steps: [
        { type: 'set_gaming_mode', gamingMode: true },
        { type: 'stop_ollama' }
      ],
      createdAt: now,
      updatedAt: now
    },
    {
      id: 'routine-done',
      name: 'Feierabend',
      description: 'Stoppt lokales Ollama, gibt Speicher frei und öffnet deine Tagesübersicht.',
      icon: 'moon',
      color: '#34d399',
      voiceTriggers: ['feierabend', 'tag beenden', 'schluss für heute'],
      steps: [
        { type: 'set_gaming_mode', gamingMode: false },
        { type: 'stop_ollama' }
      ],
      createdAt: now,
      updatedAt: now
    }
  ]
}

export function createDefaultSandboxConfig(initialRoots: string[] = []): SandboxConfig {
  const unique = Array.from(new Set(initialRoots.map((r) => r.trim()).filter(Boolean)))
  return {
    enabled: true,
    allowedRoots: unique,
    blockOutsideAccess: true,
    autoIncludeSpaceRoots: true,
    installClaudeHook: true
  }
}

export function createDefaultSpaces(defaultStudyRoot: string): WorkspaceSpace[] {
  const now = new Date().toISOString()
  const githubProjects = path.join(os.homedir(), 'Documents', 'Github Projects')
  const nextcloudProjects = path.join(os.homedir(), 'Nextcloud', 'Projekte')
  const defaultProjectsRoot = fs.existsSync(githubProjects)
    ? githubProjects
    : fs.existsSync(nextcloudProjects)
      ? nextcloudProjects
      : os.homedir()

  return [
    {
      id: DEFAULT_LEARNING_SPACE_ID,
      name: 'Lernapp',
      description: 'Studium, Module, Skripte, Anki-Karten, Prüfungen und Lern-KI',
      kind: 'learning',
      icon: 'book',
      color: '#38bdf8',
      defaultRootPath: defaultStudyRoot,
      features: {
        anki: true,
        exams: true,
        tasks: true,
        files: true,
        stats: true
      },
      createdAt: now,
      updatedAt: now
    },
    {
      id: DEFAULT_PROJECTS_SPACE_ID,
      name: 'Projekte',
      description: 'Code, Websites, Homeserver, 3D-Objekte und eigene Ordnerpfade',
      kind: 'projects',
      icon: 'code',
      color: '#a78bfa',
      defaultRootPath: defaultProjectsRoot,
      features: {
        anki: false,
        exams: false,
        tasks: true,
        files: true,
        stats: false
      },
      createdAt: now,
      updatedAt: now
    }
  ]
}

export function createDefaultSettings(storage: StoragePathsConfig): AppSettings {
  const defaultStudyRoot = path.join(
    os.homedir(),
    'Nextcloud',
    'Obsidian Vaults',
    'Knowledge',
    'Studium'
  )

  return {
    appTitle: 'KI-Hub',
    t3Mode: 'local',
    t3RemoteUrl: '',
    t3RemoteHubUrl: '',
    t3RemoteHubToken: '',
    pathMappings: [],
    t3CliPath: getDefaultT3CliPath(),
    t3BaseDir: storage.t3BaseDir,
    t3ServerPort: 4331,
    t3ProxyPort: 4332,
    internetProxyPort: 4333,
    ollamaProxyPort: 4334,
    ollamaIdleStopMinutes: 3,
    hideT3SidebarInEmbed: true,
    defaultStudyRoot: fs.existsSync(defaultStudyRoot) ? defaultStudyRoot : os.homedir(),
    ankiConnectUrl: 'http://127.0.0.1:8765',
    ankiAutoCloudSync: true,
    dailyCardGoal: 30,
    internetPolicy: {
      mode: 'block_internet_allow_llm',
      askForPermission: true,
      permissionTimeoutSeconds: 45,
      temporaryAllowUntil: null,
      llmProviderWhitelist: [...DEFAULT_LLM_PROVIDER_WHITELIST],
      userAllowedDomains: [],
      userBlockedDomains: [...DEFAULT_SILENT_TELEMETRY_BLOCKLIST]
    },
    sandbox: createDefaultSandboxConfig(
      fs.existsSync(defaultStudyRoot) ? [defaultStudyRoot] : []
    ),
    appLauncher: createDefaultAppLauncherConfig(),
    personalOs: createDefaultPersonalOsConfig(),
    voice: createDefaultVoiceSettings()
  }
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8')
  fs.renameSync(tmp, filePath)
}

export class LernappStore {
  private bootstrapDir: string
  private bootstrapFile: string
  private deviceProfileFile: string
  private storagePaths: StoragePathsConfig
  private stateFile: string
  private ankiCardsFile: string
  private ankiReviewsFile: string
  private data: PersistedData

  constructor(customBootstrapDir?: string) {
    this.bootstrapDir = customBootstrapDir || getOsDefaultDataDir()
    fs.mkdirSync(this.bootstrapDir, { recursive: true })
    this.bootstrapFile = path.join(this.bootstrapDir, 'bootstrap.json')
    this.deviceProfileFile = path.join(this.bootstrapDir, 'device-profile.json')
    this.storagePaths = this.loadBootstrapPaths()
    this.stateFile = ''
    this.ankiCardsFile = ''
    this.ankiReviewsFile = ''
    this.applyPathsToFilenames()
    this.data = this.load()
  }

  private readDeviceProfile(): DeviceProfileOverlay | null {
    if (!fs.existsSync(this.deviceProfileFile)) return null
    try {
      return JSON.parse(fs.readFileSync(this.deviceProfileFile, 'utf8')) as DeviceProfileOverlay
    } catch {
      return null
    }
  }

  private writeDeviceProfile(settings: AppSettings): void {
    const overlay: DeviceProfileOverlay = {
      t3Mode: settings.t3Mode,
      t3RemoteUrl: settings.t3RemoteUrl,
      t3RemoteHubUrl: settings.t3RemoteHubUrl,
      t3RemoteHubToken: settings.t3RemoteHubToken,
      pathMappings: settings.pathMappings,
      t3CliPath: settings.t3CliPath,
      defaultStudyRoot: settings.defaultStudyRoot,
      sandbox: settings.sandbox,
      appLauncher: settings.appLauncher,
      deviceName: settings.personalOs.deviceName,
      deviceRole: settings.personalOs.deviceRole,
      voiceLocal: {
        sttEngine: settings.voice.sttEngine,
        whisperModel: settings.voice.whisperModel,
        whisperDevice: settings.voice.whisperDevice,
        gamingMode: settings.voice.gamingMode,
        routerProvider: settings.voice.routerProvider,
        routerModel: settings.voice.routerModel,
        cloudRouterProvider: settings.voice.cloudRouterProvider,
        cloudRouterModel: settings.voice.cloudRouterModel,
        routerEndpoint: settings.voice.routerEndpoint,
        routerApiKey: settings.voice.routerApiKey,
        piperUrl: settings.voice.piperUrl,
        ttsVoiceName: settings.voice.ttsVoiceName
      }
    }
    writeJsonAtomic(this.deviceProfileFile, overlay)
  }

  private loadBootstrapPaths(): StoragePathsConfig {
    const defaults = createDefaultStoragePaths(this.bootstrapDir)
    if (!fs.existsSync(this.bootstrapFile)) {
      writeJsonAtomic(this.bootstrapFile, defaults)
      return defaults
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.bootstrapFile, 'utf8')) as Partial<StoragePathsConfig>
      return {
        dataDir: (parsed.dataDir || defaults.dataDir).trim(),
        ankiStorageDir: (parsed.ankiStorageDir || defaults.ankiStorageDir).trim(),
        t3BaseDir: (parsed.t3BaseDir || defaults.t3BaseDir).trim(),
        ollamaConfigDir: (parsed.ollamaConfigDir || defaults.ollamaConfigDir).trim()
      }
    } catch {
      return defaults
    }
  }

  private applyPathsToFilenames(): void {
    fs.mkdirSync(this.storagePaths.dataDir, { recursive: true })
    fs.mkdirSync(this.storagePaths.ankiStorageDir, { recursive: true })
    this.stateFile = path.join(this.storagePaths.dataDir, 'state.json')
    this.ankiCardsFile = path.join(this.storagePaths.ankiStorageDir, 'anki-cards.json')
    this.ankiReviewsFile = path.join(this.storagePaths.ankiStorageDir, 'anki-reviews.json')
  }

  private load(): PersistedData {
    const defaultSettings = createDefaultSettings(this.storagePaths)
    const defaults: PersistedData = {
      settings: defaultSettings,
      spaces: createDefaultSpaces(defaultSettings.defaultStudyRoot),
      modules: [], // Always starts empty - user adds their own modules/projects!
      tasks: [],
      lists: [],
      reminders: [],
      routines: createDefaultRoutines(),
      inbox: [],
      cards: [],
      reviewLogs: []
    }

    if (!fs.existsSync(this.stateFile)) {
      const cardsFromSeparate = this.readSeparateCards()
      const reviewsFromSeparate = this.readSeparateReviews()
      const initial: PersistedData = {
        ...defaults,
        cards: cardsFromSeparate || [],
        reviewLogs: reviewsFromSeparate || []
      }
      this.writeToDisk(initial)
      return initial
    }

    try {
      const raw = fs.readFileSync(this.stateFile, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedData>
      const deviceOverlay = this.readDeviceProfile()

      const mergedSettings: AppSettings = {
        ...defaults.settings,
        ...(parsed.settings || {}),
        t3Mode: deviceOverlay?.t3Mode || parsed.settings?.t3Mode || 'local',
        t3RemoteUrl:
          deviceOverlay?.t3RemoteUrl !== undefined
            ? deviceOverlay.t3RemoteUrl
            : parsed.settings?.t3RemoteUrl || '',
        t3RemoteHubUrl:
          deviceOverlay?.t3RemoteHubUrl !== undefined
            ? deviceOverlay.t3RemoteHubUrl
            : parsed.settings?.t3RemoteHubUrl || '',
        t3RemoteHubToken:
          deviceOverlay?.t3RemoteHubToken !== undefined
            ? deviceOverlay.t3RemoteHubToken
            : parsed.settings?.t3RemoteHubToken || '',
        pathMappings: Array.isArray(deviceOverlay?.pathMappings)
          ? deviceOverlay.pathMappings
          : Array.isArray(parsed.settings?.pathMappings)
            ? parsed.settings.pathMappings
            : [],
        t3BaseDir: this.storagePaths.t3BaseDir,
        t3CliPath: deviceOverlay?.t3CliPath || parsed.settings?.t3CliPath || defaults.settings.t3CliPath,
        defaultStudyRoot:
          deviceOverlay?.defaultStudyRoot ||
          parsed.settings?.defaultStudyRoot ||
          defaults.settings.defaultStudyRoot,
        internetPolicy: {
          ...defaults.settings.internetPolicy,
          ...(parsed.settings?.internetPolicy || {})
        },
        sandbox: deviceOverlay?.sandbox
          ? { ...defaults.settings.sandbox, ...deviceOverlay.sandbox }
          : {
              ...defaults.settings.sandbox,
              ...(parsed.settings?.sandbox || {})
            },
        appLauncher: deviceOverlay?.appLauncher
          ? {
              ...defaults.settings.appLauncher,
              ...deviceOverlay.appLauncher,
              apps: Array.isArray(deviceOverlay.appLauncher.apps)
                ? deviceOverlay.appLauncher.apps
                : defaults.settings.appLauncher.apps
            }
          : parsed.settings?.appLauncher
            ? {
                ...defaults.settings.appLauncher,
                ...parsed.settings.appLauncher,
                apps: Array.isArray(parsed.settings.appLauncher.apps)
                  ? parsed.settings.appLauncher.apps
                  : defaults.settings.appLauncher.apps
              }
            : defaults.settings.appLauncher,
        personalOs: {
          ...defaults.settings.personalOs,
          ...(parsed.settings?.personalOs || {}),
          deviceName:
            deviceOverlay?.deviceName ||
            parsed.settings?.personalOs?.deviceName ||
            defaults.settings.personalOs.deviceName,
          deviceRole:
            deviceOverlay?.deviceRole ||
            parsed.settings?.personalOs?.deviceRole ||
            defaults.settings.personalOs.deviceRole,
          calendarFeeds: Array.isArray(parsed.settings?.personalOs?.calendarFeeds)
            ? parsed.settings.personalOs.calendarFeeds
            : [],
          webhooks: Array.isArray(parsed.settings?.personalOs?.webhooks)
            ? parsed.settings.personalOs.webhooks
            : []
        },
        voice: {
          ...defaults.settings.voice,
          ...(parsed.settings?.voice || {}),
          ...(deviceOverlay?.voiceLocal || {})
        }
      }
      const spaces =
        Array.isArray(parsed.spaces) && parsed.spaces.length > 0
          ? parsed.spaces
          : createDefaultSpaces(mergedSettings.defaultStudyRoot)

      const defaultSpaceId = spaces[0]?.id || DEFAULT_LEARNING_SPACE_ID
      const migratedModules: LearningModule[] = Array.isArray(parsed.modules)
        ? parsed.modules.map((m) => ({
            ...m,
            spaceId: m.spaceId || defaultSpaceId
          }))
        : []

      const moduleSpaceMap = new Map(migratedModules.map((m) => [m.id, m.spaceId]))
      const migratedTasks: StudyTask[] = Array.isArray(parsed.tasks)
        ? parsed.tasks.map((t) => ({
            ...t,
            moduleId: t.moduleId ?? null,
            spaceId:
              t.spaceId !== undefined
                ? t.spaceId
                : t.moduleId
                  ? moduleSpaceMap.get(t.moduleId) ?? null
                  : null
          }))
        : []

      // Prefer dedicated ankiStorageDir files if present; else migrate cleanly from state.json
      const separateCards = this.readSeparateCards()
      const separateReviews = this.readSeparateReviews()
      const cards = separateCards ?? (Array.isArray(parsed.cards) ? parsed.cards : [])
      const reviewLogs =
        separateReviews ?? (Array.isArray(parsed.reviewLogs) ? parsed.reviewLogs : [])

      const loaded: PersistedData = {
        settings: mergedSettings,
        spaces,
        modules: migratedModules,
        tasks: migratedTasks,
        lists: Array.isArray(parsed.lists) ? parsed.lists : [],
        reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
        routines:
          Array.isArray(parsed.routines) && parsed.routines.length > 0
            ? parsed.routines
            : createDefaultRoutines(),
        inbox: Array.isArray(parsed.inbox) ? parsed.inbox : [],
        cards,
        reviewLogs
      }

      if (
        !Array.isArray(parsed.spaces) ||
        parsed.spaces.length === 0 ||
        !separateCards ||
        !parsed.settings?.sandbox ||
        !parsed.settings?.personalOs ||
        !deviceOverlay
      ) {
        this.writeToDisk(loaded)
      }
      return loaded
    } catch {
      return defaults
    }
  }

  private readSeparateCards(): AnkiCard[] | null {
    if (!fs.existsSync(this.ankiCardsFile)) return null
    try {
      const parsed = JSON.parse(fs.readFileSync(this.ankiCardsFile, 'utf8'))
      return Array.isArray(parsed) ? (parsed as AnkiCard[]) : null
    } catch {
      return null
    }
  }

  private readSeparateReviews(): ReviewLogEntry[] | null {
    if (!fs.existsSync(this.ankiReviewsFile)) return null
    try {
      const parsed = JSON.parse(fs.readFileSync(this.ankiReviewsFile, 'utf8'))
      return Array.isArray(parsed) ? (parsed as ReviewLogEntry[]) : null
    } catch {
      return null
    }
  }

  private writeToDisk(data: PersistedData): void {
    // Store core state in dataDir, Anki in ankiStorageDir, and machine-local device-profile in bootstrapDir!
    const stateWithoutDuplicatedAnki = {
      settings: data.settings,
      spaces: data.spaces,
      modules: data.modules,
      tasks: data.tasks,
      lists: data.lists,
      reminders: data.reminders,
      routines: data.routines,
      inbox: data.inbox
    }
    writeJsonAtomic(this.stateFile, stateWithoutDuplicatedAnki)
    writeJsonAtomic(this.ankiCardsFile, data.cards)
    writeJsonAtomic(this.ankiReviewsFile, data.reviewLogs)
    this.writeDeviceProfile(data.settings)
  }

  public save(): void {
    this.writeToDisk(this.data)
  }

  public getDataDir(): string {
    return this.storagePaths.dataDir
  }

  public getStoragePaths(): StoragePathsConfig {
    return { ...this.storagePaths }
  }

  public updateStoragePaths(
    patch: Partial<StoragePathsConfig>,
    mode: 'copy_existing' | 'use_target' = 'copy_existing'
  ): { storagePaths: StoragePathsConfig; t3BaseDirChanged: boolean } {
    const prev = { ...this.storagePaths }
    const next: StoragePathsConfig = {
      dataDir: (patch.dataDir || prev.dataDir).trim(),
      ankiStorageDir: (patch.ankiStorageDir || prev.ankiStorageDir).trim(),
      t3BaseDir: (patch.t3BaseDir || prev.t3BaseDir).trim(),
      ollamaConfigDir: (patch.ollamaConfigDir || prev.ollamaConfigDir).trim()
    }

    const t3BaseDirChanged = next.t3BaseDir !== prev.t3BaseDir
    this.storagePaths = next
    writeJsonAtomic(this.bootstrapFile, next)
    this.applyPathsToFilenames()
    this.data.settings.t3BaseDir = next.t3BaseDir

    if (mode === 'copy_existing') {
      // Save current in-memory data directly into the newly chosen folders
      this.save()
    } else {
      // Load whatever state/anki files already exist in the newly chosen folders (e.g. synced via Nextcloud)
      this.data = this.load()
      this.data.settings.t3BaseDir = next.t3BaseDir
    }

    // Keep Ollama Claude-config synced if user chose a custom ollamaConfigDir
    if (next.ollamaConfigDir) {
      try {
        fs.mkdirSync(next.ollamaConfigDir, { recursive: true })
        const ollamaSettingsPath = path.join(next.ollamaConfigDir, 'settings.json')
        if (!fs.existsSync(ollamaSettingsPath)) {
          writeJsonAtomic(ollamaSettingsPath, {
            env: {
              ANTHROPIC_BASE_URL: `http://127.0.0.1:${this.data.settings.ollamaProxyPort || 4334}`,
              ANTHROPIC_AUTH_TOKEN: 'ollama',
              ANTHROPIC_API_KEY: '',
              ANTHROPIC_DEFAULT_OPUS_MODEL: 'qwen3:14b',
              ANTHROPIC_DEFAULT_SONNET_MODEL: 'gemma4:12b',
              ANTHROPIC_DEFAULT_HAIKU_MODEL: 'qwen3.5:9b',
              CLAUDE_CODE_SUBAGENT_MODEL: 'qwen3.5:9b',
              CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1'
            }
          })
        }
        const claudeJsonPath = path.join(next.ollamaConfigDir, '.claude.json')
        if (!fs.existsSync(claudeJsonPath)) {
          writeJsonAtomic(claudeJsonPath, { hasCompletedOnboarding: true })
        }
      } catch {
        // ignore non-fatal ollama config write errors
      }
    }

    return { storagePaths: this.getStoragePaths(), t3BaseDirChanged }
  }

  public getSettings(): AppSettings {
    return this.data.settings
  }

  public rescanInstalledApps(): AppSettings {
    const merged = discoverInstalledApps(this.data.settings.appLauncher.apps)
    this.data.settings.appLauncher = {
      ...this.data.settings.appLauncher,
      apps: merged
    }
    this.save()
    return this.data.settings
  }

  public updateSettings(patch: Partial<AppSettings>): AppSettings {
    this.data.settings = {
      ...this.data.settings,
      ...patch,
      internetPolicy: patch.internetPolicy
        ? {
            ...this.data.settings.internetPolicy,
            ...patch.internetPolicy
          }
        : this.data.settings.internetPolicy,
      sandbox: patch.sandbox
        ? {
            ...this.data.settings.sandbox,
            ...patch.sandbox
          }
        : this.data.settings.sandbox,
      appLauncher: patch.appLauncher
        ? {
            ...this.data.settings.appLauncher,
            ...patch.appLauncher,
            apps: Array.isArray(patch.appLauncher.apps)
              ? patch.appLauncher.apps
              : this.data.settings.appLauncher.apps
          }
        : this.data.settings.appLauncher,
      personalOs: patch.personalOs
        ? {
            ...this.data.settings.personalOs,
            ...patch.personalOs,
            calendarFeeds: Array.isArray(patch.personalOs.calendarFeeds)
              ? patch.personalOs.calendarFeeds
              : this.data.settings.personalOs.calendarFeeds,
            webhooks: Array.isArray(patch.personalOs.webhooks)
              ? patch.personalOs.webhooks
              : this.data.settings.personalOs.webhooks
          }
        : this.data.settings.personalOs,
      voice: patch.voice
        ? {
            ...this.data.settings.voice,
            ...patch.voice
          }
        : this.data.settings.voice
    }
    if (patch.t3BaseDir && patch.t3BaseDir.trim() !== this.storagePaths.t3BaseDir) {
      this.storagePaths.t3BaseDir = patch.t3BaseDir.trim()
      writeJsonAtomic(this.bootstrapFile, this.storagePaths)
    }
    this.save()
    return this.data.settings
  }

  public getSpaces(): WorkspaceSpace[] {
    return this.data.spaces
  }

  public getSpaceById(id: string): WorkspaceSpace | undefined {
    return this.data.spaces.find((s) => s.id === id)
  }

  public createSpace(input: {
    name: string
    description?: string
    kind?: WorkspaceSpaceKind
    icon?: WorkspaceSpaceIcon
    color?: string
    defaultRootPath?: string
    features?: Partial<WorkspaceSpaceFeatures>
  }): WorkspaceSpace {
    const now = new Date().toISOString()
    const kind: WorkspaceSpaceKind = input.kind || 'custom'
    const isLearning = kind === 'learning'
    const space: WorkspaceSpace = {
      id: `space-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim(),
      description: (input.description || '').trim(),
      kind,
      icon: input.icon || (isLearning ? 'book' : kind === 'projects' ? 'code' : 'folder'),
      color: input.color || MODULE_COLORS[this.data.spaces.length % MODULE_COLORS.length],
      defaultRootPath: (input.defaultRootPath || os.homedir()).trim(),
      features: {
        anki: input.features?.anki ?? isLearning,
        exams: input.features?.exams ?? isLearning,
        tasks: input.features?.tasks ?? true,
        files: input.features?.files ?? true,
        stats: input.features?.stats ?? isLearning
      },
      createdAt: now,
      updatedAt: now
    }
    this.data.spaces.push(space)
    this.save()
    return space
  }

  public updateSpace(
    id: string,
    patch: Partial<Omit<WorkspaceSpace, 'id' | 'createdAt'>>
  ): WorkspaceSpace | null {
    const space = this.data.spaces.find((s) => s.id === id)
    if (!space) return null
    Object.assign(space, patch, {
      features: patch.features ? { ...space.features, ...patch.features } : space.features,
      updatedAt: new Date().toISOString()
    })
    this.save()
    return space
  }

  public deleteSpace(id: string): WorkspaceSpace | null {
    if (this.data.spaces.length <= 1) return null
    const idx = this.data.spaces.findIndex((s) => s.id === id)
    if (idx === -1) return null
    const [removed] = this.data.spaces.splice(idx, 1)
    const fallbackSpaceId = this.data.spaces[0].id
    for (const mod of this.data.modules) {
      if (mod.spaceId === id) mod.spaceId = fallbackSpaceId
    }
    this.save()
    return removed
  }

  public addUserAllowedDomain(host: string): void {
    const clean = host.trim().toLowerCase()
    if (!clean) return
    const list = this.data.settings.internetPolicy.userAllowedDomains
    if (!list.includes(clean)) {
      list.push(clean)
      this.save()
    }
  }

  public getModules(): LearningModule[] {
    return this.data.modules
  }

  public getModuleById(id: string): LearningModule | undefined {
    return this.data.modules.find((m) => m.id === id)
  }

  public createModule(input: {
    spaceId?: string
    name: string
    color?: string
    folderPath: string
    examDate?: string | null
    notes?: string
    t3ProjectId?: string | null
  }): LearningModule {
    const now = new Date().toISOString()
    const spaceId =
      input.spaceId && this.data.spaces.some((s) => s.id === input.spaceId)
        ? input.spaceId
        : this.data.spaces[0]?.id || DEFAULT_LEARNING_SPACE_ID
    const mod: LearningModule = {
      id: crypto.randomUUID(),
      spaceId,
      name: input.name.trim(),
      color: input.color || MODULE_COLORS[this.data.modules.length % MODULE_COLORS.length],
      folderPath: input.folderPath.trim(),
      t3ProjectId: input.t3ProjectId ?? null,
      examDate: input.examDate || null,
      notes: input.notes || '',
      pinned: false,
      createdAt: now,
      updatedAt: now
    }
    this.data.modules.push(mod)
    this.save()
    return mod
  }

  public updateModule(
    id: string,
    patch: Partial<Omit<LearningModule, 'id' | 'createdAt'>>
  ): LearningModule | null {
    const mod = this.data.modules.find((m) => m.id === id)
    if (!mod) return null
    Object.assign(mod, patch, { updatedAt: new Date().toISOString() })
    this.save()
    return mod
  }

  public deleteModule(id: string): LearningModule | null {
    const idx = this.data.modules.findIndex((m) => m.id === id)
    if (idx === -1) return null
    const [removed] = this.data.modules.splice(idx, 1)
    this.data.tasks = this.data.tasks.filter((t) => t.moduleId !== id)
    for (const card of this.data.cards) {
      if (card.moduleId === id) card.moduleId = null
    }
    this.save()
    return removed
  }

  public getTasks(): StudyTask[] {
    return this.data.tasks
  }

  public createTask(input: {
    spaceId?: string | null
    moduleId?: string | null
    title: string
    dueAt?: string | null
    estimatedMinutes?: number | null
    priority?: 'low' | 'medium' | 'high'
    notes?: string
  }): StudyTask {
    const now = new Date().toISOString()
    const mod = input.moduleId ? this.getModuleById(input.moduleId) : undefined
    const resolvedSpaceId =
      input.spaceId !== undefined ? input.spaceId : mod ? mod.spaceId : null
    const task: StudyTask = {
      id: crypto.randomUUID(),
      spaceId: resolvedSpaceId,
      moduleId: input.moduleId ?? null,
      title: input.title.trim(),
      dueAt: input.dueAt || null,
      estimatedMinutes:
        typeof input.estimatedMinutes === 'number' && !Number.isNaN(input.estimatedMinutes)
          ? input.estimatedMinutes
          : null,
      priority: input.priority || 'medium',
      completed: false,
      completedAt: null,
      notes: input.notes || '',
      createdAt: now,
      updatedAt: now
    }
    this.data.tasks.push(task)
    this.save()
    return task
  }

  public updateTask(
    id: string,
    patch: Partial<Omit<StudyTask, 'id' | 'createdAt'>>
  ): StudyTask | null {
    const task = this.data.tasks.find((t) => t.id === id)
    if (!task) return null
    const now = new Date().toISOString()
    if (typeof patch.completed === 'boolean') {
      task.completed = patch.completed
      task.completedAt = patch.completed ? now : null
    }
    Object.assign(task, patch, { updatedAt: now })
    this.save()
    return task
  }

  public deleteTask(id: string): boolean {
    const before = this.data.tasks.length
    this.data.tasks = this.data.tasks.filter((t) => t.id !== id)
    if (this.data.tasks.length !== before) {
      this.save()
      return true
    }
    return false
  }

  // ---------- Custom Lists ----------

  public getLists(): CustomList[] {
    return this.data.lists
  }

  public getListById(id: string): CustomList | undefined {
    return this.data.lists.find((l) => l.id === id)
  }

  public findListByName(name: string): CustomList | undefined {
    const q = name.trim().toLowerCase()
    if (!q) return undefined
    return (
      this.data.lists.find((l) => l.name.trim().toLowerCase() === q) ||
      this.data.lists.find((l) => l.name.trim().toLowerCase().includes(q)) ||
      this.data.lists.find((l) => q.includes(l.name.trim().toLowerCase()))
    )
  }

  public createList(input: {
    name: string
    description?: string
    color?: string
    spaceId?: string | null
    items?: string[]
  }): CustomList {
    const now = new Date().toISOString()
    const initialItems: CustomListItem[] = (input.items || [])
      .map((s) => s.trim())
      .filter(Boolean)
      .map((text) => ({
        id: crypto.randomUUID(),
        text,
        checked: false,
        createdAt: now
      }))
    const list: CustomList = {
      id: `list-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim(),
      description: (input.description || '').trim(),
      color: input.color || MODULE_COLORS[this.data.lists.length % MODULE_COLORS.length],
      spaceId: input.spaceId ?? null,
      items: initialItems,
      createdAt: now,
      updatedAt: now
    }
    this.data.lists.push(list)
    this.save()
    return list
  }

  public updateList(
    id: string,
    patch: Partial<Pick<CustomList, 'name' | 'description' | 'color' | 'spaceId'>>
  ): CustomList | null {
    const list = this.data.lists.find((l) => l.id === id)
    if (!list) return null
    Object.assign(list, patch, { updatedAt: new Date().toISOString() })
    this.save()
    return list
  }

  public deleteList(id: string): boolean {
    const before = this.data.lists.length
    this.data.lists = this.data.lists.filter((l) => l.id !== id)
    if (this.data.lists.length !== before) {
      this.save()
      return true
    }
    return false
  }

  public addListItems(listId: string, texts: string[]): CustomList | null {
    const list = this.data.lists.find((l) => l.id === listId)
    if (!list) return null
    const now = new Date().toISOString()
    for (const raw of texts) {
      const text = raw.trim()
      if (!text) continue
      list.items.push({
        id: crypto.randomUUID(),
        text,
        checked: false,
        createdAt: now
      })
    }
    list.updatedAt = now
    this.save()
    return list
  }

  public updateListItem(
    listId: string,
    itemId: string,
    patch: Partial<Pick<CustomListItem, 'text' | 'checked'>>
  ): CustomList | null {
    const list = this.data.lists.find((l) => l.id === listId)
    if (!list) return null
    const item = list.items.find((i) => i.id === itemId)
    if (!item) return null
    Object.assign(item, patch)
    list.updatedAt = new Date().toISOString()
    this.save()
    return list
  }

  public deleteListItem(listId: string, itemId: string): CustomList | null {
    const list = this.data.lists.find((l) => l.id === listId)
    if (!list) return null
    const before = list.items.length
    list.items = list.items.filter((i) => i.id !== itemId)
    if (list.items.length !== before) {
      list.updatedAt = new Date().toISOString()
      this.save()
    }
    return list
  }

  // ---------- Reminders & Timers ----------

  public getReminders(): Reminder[] {
    return this.data.reminders
  }

  public getDueReminders(now: Date = new Date()): Reminder[] {
    return filterDueReminders(this.data.reminders, now)
  }

  public createReminder(input: {
    title: string
    notes?: string
    spaceId?: string | null
    moduleId?: string | null
    recurrence?: ReminderRecurrence
    recurrenceValue?: number | null
    timeOfDay?: string | null
    dueAt?: string | null
  }): Reminder {
    const now = new Date()
    const nowIso = now.toISOString()
    const recurrence: ReminderRecurrence = input.recurrence || 'none'
    const nextTriggerAt = computeNextTriggerAt(recurrence, now, {
      dueAt: input.dueAt,
      recurrenceValue: input.recurrenceValue,
      timeOfDay: input.timeOfDay
    })
    const reminder: Reminder = {
      id: `rem-${crypto.randomUUID().slice(0, 8)}`,
      title: input.title.trim(),
      notes: (input.notes || '').trim(),
      spaceId: input.spaceId ?? null,
      moduleId: input.moduleId ?? null,
      recurrence,
      recurrenceValue: input.recurrenceValue ?? null,
      timeOfDay: input.timeOfDay ?? (recurrence === 'none' || recurrence === 'interval_minutes' ? null : '09:00'),
      nextTriggerAt,
      lastTriggeredAt: null,
      pendingDelivery: false,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso
    }
    this.data.reminders.push(reminder)
    this.save()
    return reminder
  }

  public updateReminder(
    id: string,
    patch: Partial<Omit<Reminder, 'id' | 'createdAt'>>
  ): Reminder | null {
    const rem = this.data.reminders.find((r) => r.id === id)
    if (!rem) return null
    Object.assign(rem, patch, { updatedAt: new Date().toISOString() })
    this.save()
    return rem
  }

  public deleteReminder(id: string): boolean {
    const before = this.data.reminders.length
    this.data.reminders = this.data.reminders.filter((r) => r.id !== id)
    if (this.data.reminders.length !== before) {
      this.save()
      return true
    }
    return false
  }

  public consumeDueReminders(ids?: string[], now: Date = new Date()): Reminder[] {
    const due = this.getDueReminders(now)
    const targetIds = ids && ids.length > 0 ? ids : due.map((r) => r.id)
    if (targetIds.length === 0) return []
    const { updatedCount, delivered } = advanceDeliveredReminders(this.data.reminders, targetIds, now)
    if (updatedCount > 0) {
      this.save()
    }
    return delivered
  }

  public snoozeReminder(id: string, minutes: number): Reminder | null {
    const rem = this.data.reminders.find((r) => r.id === id)
    if (!rem) return null
    const now = new Date()
    rem.nextTriggerAt = new Date(now.getTime() + Math.max(1, minutes) * 60 * 1000).toISOString()
    rem.pendingDelivery = false
    rem.active = true
    rem.updatedAt = now.toISOString()
    this.save()
    return rem
  }

  // ---------- Personal Routines ----------

  public getRoutines(): PersonalRoutine[] {
    return this.data.routines
  }

  public getRoutineById(id: string): PersonalRoutine | undefined {
    return this.data.routines.find((r) => r.id === id)
  }

  public findRoutineByQuery(query: string): PersonalRoutine | undefined {
    const q = query.trim().toLowerCase()
    if (!q) return undefined
    return (
      this.data.routines.find((r) => r.name.trim().toLowerCase() === q) ||
      this.data.routines.find((r) =>
        r.voiceTriggers.some((vt) => q.includes(vt.trim().toLowerCase()) || vt.trim().toLowerCase() === q)
      ) ||
      this.data.routines.find((r) => r.name.trim().toLowerCase().includes(q) || q.includes(r.name.trim().toLowerCase()))
    )
  }

  public createRoutine(input: {
    name: string
    description?: string
    icon?: PersonalRoutine['icon']
    color?: string
    voiceTriggers?: string[]
    steps?: RoutineStep[]
  }): PersonalRoutine {
    const now = new Date().toISOString()
    const routine: PersonalRoutine = {
      id: `routine-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name.trim(),
      description: (input.description || '').trim(),
      icon: input.icon || 'sparkles',
      color: input.color || MODULE_COLORS[this.data.routines.length % MODULE_COLORS.length],
      voiceTriggers: (input.voiceTriggers || []).map((s) => s.trim().toLowerCase()).filter(Boolean),
      steps: Array.isArray(input.steps) ? input.steps : [],
      createdAt: now,
      updatedAt: now
    }
    this.data.routines.push(routine)
    this.save()
    return routine
  }

  public updateRoutine(
    id: string,
    patch: Partial<Omit<PersonalRoutine, 'id' | 'createdAt'>>
  ): PersonalRoutine | null {
    const r = this.data.routines.find((x) => x.id === id)
    if (!r) return null
    Object.assign(r, patch, { updatedAt: new Date().toISOString() })
    this.save()
    return r
  }

  public deleteRoutine(id: string): boolean {
    const before = this.data.routines.length
    this.data.routines = this.data.routines.filter((r) => r.id !== id)
    if (this.data.routines.length !== before) {
      this.save()
      return true
    }
    return false
  }

  // ---------- Quick-Capture Inbox ----------

  public getInbox(): InboxNote[] {
    return this.data.inbox
  }

  public createInboxNote(input: {
    text: string
    category?: InboxNote['category']
    spaceId?: string | null
    moduleId?: string | null
  }): InboxNote {
    const note: InboxNote = {
      id: `inbox-${crypto.randomUUID().slice(0, 8)}`,
      text: input.text.trim(),
      category: input.category || 'note',
      spaceId: input.spaceId ?? null,
      moduleId: input.moduleId ?? null,
      processed: false,
      createdAt: new Date().toISOString()
    }
    this.data.inbox.unshift(note)
    this.save()
    return note
  }

  public updateInboxNote(
    id: string,
    patch: Partial<Omit<InboxNote, 'id' | 'createdAt'>>
  ): InboxNote | null {
    const note = this.data.inbox.find((n) => n.id === id)
    if (!note) return null
    Object.assign(note, patch)
    this.save()
    return note
  }

  public deleteInboxNote(id: string): boolean {
    const before = this.data.inbox.length
    this.data.inbox = this.data.inbox.filter((n) => n.id !== id)
    if (this.data.inbox.length !== before) {
      this.save()
      return true
    }
    return false
  }

  public getCards(): AnkiCard[] {
    return this.data.cards
  }

  public setCards(cards: AnkiCard[]): void {
    this.data.cards = cards
    this.save()
  }

  public getReviewLogs(): ReviewLogEntry[] {
    return this.data.reviewLogs
  }

  public appendReviewLog(entry: ReviewLogEntry): void {
    this.data.reviewLogs.push(entry)
    if (this.data.reviewLogs.length > 10000) {
      this.data.reviewLogs.splice(0, this.data.reviewLogs.length - 10000)
    }
    this.save()
  }
}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  '.obsidian',
  'dist',
  'build'
])

export function listModuleFiles(rootPath: string, maxDepth = 4, maxEntries = 300): ModuleFileNode[] {
  if (!rootPath || !fs.existsSync(rootPath)) return []
  let count = 0

  function walk(dirPath: string, depth: number): ModuleFileNode[] {
    if (depth > maxDepth || count >= maxEntries) return []
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true })
    } catch {
      return []
    }

    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
      return a.name.localeCompare(b.name, 'de')
    })

    const nodes: ModuleFileNode[] = []
    for (const entry of entries) {
      if (count >= maxEntries) break
      if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue
      const fullPath = path.join(dirPath, entry.name)
      const relativePath = path.relative(rootPath, fullPath).replace(/\\/g, '/')
      count++

      if (entry.isDirectory()) {
        nodes.push({
          name: entry.name,
          relativePath,
          fullPath,
          isDirectory: true,
          children: walk(fullPath, depth + 1)
        })
      } else {
        let sizeBytes = 0
        let modifiedAt: string | undefined
        try {
          const stat = fs.statSync(fullPath)
          sizeBytes = stat.size
          modifiedAt = stat.mtime.toISOString()
        } catch {
          // ignore virtual placeholder stat errors
        }
        nodes.push({
          name: entry.name,
          relativePath,
          fullPath,
          isDirectory: false,
          sizeBytes,
          extension: path.extname(entry.name).toLowerCase(),
          modifiedAt
        })
      }
    }
    return nodes
  }

  return walk(rootPath, 0)
}

/**
 * Cross-platform native folder picker (Windows WinForms, macOS Finder osascript, Linux zenity).
 */
export function pickFolderNative(initialDir?: string): Promise<string | null> {
  const startDir = initialDir && fs.existsSync(initialDir) ? initialDir : os.homedir()

  if (process.platform === 'darwin') {
    const escaped = startDir.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    const script = `try
  set defaultLoc to POSIX file "${escaped}" as alias
  POSIX path of (choose folder with prompt "Ordner auswaehlen" default location defaultLoc)
on error
  POSIX path of (choose folder with prompt "Ordner auswaehlen")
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
        ['--file-selection', '--directory', `--filename=${startDir}/`],
        { timeout: 180000 },
        (err, stdout) => {
          if (err) return resolve(null)
          const selected = (stdout || '').trim()
          resolve(selected || null)
        }
      )
    })
  }

  // Windows native FolderBrowserDialog via UTF-16LE EncodedCommand
  return new Promise((resolve) => {
    const safeInitial = startDir.replace(/'/g, "''")
    const psScript = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$f = New-Object System.Windows.Forms.Form
$f.TopMost = $true
$f.ShowInTaskbar = $false
$f.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$f.Width = 1
$f.Height = 1
$f.Opacity = 0
$f.Show()
$f.Activate()
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = 'Ordner fuer KI-Hub / Lernapp auswaehlen'
$dlg.SelectedPath = '${safeInitial}'
$dlg.ShowNewFolderButton = $true
$result = $dlg.ShowDialog($f)
$f.Close()
$f.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  Write-Output $dlg.SelectedPath
}
`
    const encoded = Buffer.from(psScript, 'utf16le').toString('base64')
    execFile(
      'powershell.exe',
      ['-NoProfile', '-STA', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 180000 },
      (err, stdout, stderr) => {
        if (err) {
          if (stderr) console.error('[lernapp] Folder dialog error:', stderr.trim())
          return resolve(null)
        }
        const selected = (stdout || '').trim()
        resolve(selected || null)
      }
    )
  })
}

export const pickFolderNativeWindows = pickFolderNative
