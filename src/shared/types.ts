export type InternetPolicyMode = 'block_internet_allow_llm' | 'strict_offline' | 'allow_all'

export interface InternetPolicy {
  mode: InternetPolicyMode
  askForPermission: boolean
  permissionTimeoutSeconds: number
  temporaryAllowUntil: string | null
  llmProviderWhitelist: string[]
  userAllowedDomains: string[]
  userBlockedDomains: string[]
}

export interface InternetApprovalRequest {
  id: string
  host: string
  port: number
  method: string
  url: string
  requestedAt: string
  expiresAt: string
}

export type InternetDecision =
  | 'allowed_llm'
  | 'allowed_user'
  | 'allowed_temp'
  | 'allowed_all'
  | 'allowed_once'
  | 'allowed_session'
  | 'blocked'
  | 'timeout'

export interface InternetLogEntry {
  id: string
  host: string
  port: number
  method: string
  decision: InternetDecision
  reason: string
  timestamp: string
}

export type WorkspaceSpaceKind = 'learning' | 'projects' | 'custom'

export type WorkspaceSpaceIcon =
  | 'book'
  | 'code'
  | 'folder'
  | 'sparkles'
  | 'home'
  | 'rocket'
  | 'cpu'
  | 'briefcase'

export interface WorkspaceSpaceFeatures {
  anki: boolean
  exams: boolean
  tasks: boolean
  files: boolean
  stats: boolean
}

export interface WorkspaceSpace {
  id: string
  name: string
  description: string
  kind: WorkspaceSpaceKind
  icon: WorkspaceSpaceIcon
  color: string
  defaultRootPath: string
  features: WorkspaceSpaceFeatures
  createdAt: string
  updatedAt: string
}

export type VoiceSttEngine = 'webspeech' | 'whisper_local'
export type VoiceRouterProvider =
  | 'auto'
  | 'ollama'
  | 'gemini'
  | 'openai_compatible'
  | 'claude_cli'
  | 'heuristic'

export interface VoiceSettings {
  sttEngine: VoiceSttEngine
  whisperModel: string
  whisperDevice: 'webgpu' | 'wasm'
  language: string
  ttsEnabled: boolean
  ttsAutoReadAi: boolean
  ttsAutoReadAnki: boolean
  ttsVoiceName: string
  ttsRate: number
  piperUrl: string
  wakewordEnabled: boolean
  wakeword: string
  autoSubmitVoicePrompt: boolean
  autoSubmitCloudEscalation: boolean
  preferredCloudModel: string
  vadThreshold: number
  vadSilenceMs: number
  smartRouterEnabled: boolean
  gamingMode: boolean
  routerProvider: VoiceRouterProvider
  routerModel: string
  cloudRouterProvider: 'gemini' | 'openai_compatible' | 'claude_cli'
  cloudRouterModel: string
  routerEndpoint: string
  routerApiKey: string
}

export interface CalendarFeedConfig {
  id: string
  name: string
  url: string
  color: string
  enabled: boolean
}

export interface CalendarEventItem {
  id: string
  feedId: string
  feedName: string
  color: string
  title: string
  startAt: string
  endAt: string
  allDay: boolean
  location: string
}

export interface AllowedWebhook {
  id: string
  name: string
  url: string
  method: 'POST' | 'GET'
  aliases: string[]
  enabled: boolean
}

export interface RoutineStep {
  type:
    | 'switch_space'
    | 'open_module'
    | 'set_internet'
    | 'set_gaming_mode'
    | 'stop_ollama'
    | 'create_timer'
    | 'open_app'
    | 'trigger_webhook'
  spaceId?: string | null
  moduleId?: string | null
  internetAction?: 'block' | 'allow' | 'temp_15m'
  gamingMode?: boolean
  timerMinutes?: number
  timerTitle?: string
  appName?: string
  webhookId?: string
}

export interface PersonalRoutine {
  id: string
  name: string
  description: string
  icon: 'sparkles' | 'book' | 'gamepad' | 'moon' | 'rocket' | 'coffee'
  color: string
  voiceTriggers: string[]
  steps: RoutineStep[]
  createdAt: string
  updatedAt: string
}

export interface InboxNote {
  id: string
  text: string
  category: 'idea' | 'note' | 'todo' | 'reference'
  spaceId: string | null
  moduleId: string | null
  processed: boolean
  createdAt: string
}

export interface LocalSearchHit {
  fullPath: string
  name: string
  extension: string
  lineNumber: number
  snippet: string
  score: number
}

export interface AssistantHistoryEntry {
  id: string
  timestamp: string
  userText: string
  spokenReply: string
  engineUsed: VoiceRouterProvider
  actions: string[]
  fileCandidates?: Array<{ name: string; fullPath: string; extension: string }>
  lastAppName?: string | null
}

export interface DailyBriefingData {
  generatedAt: string
  greeting: string
  spokenSummary: string
  openTasksCount: number
  dueRemindersCount: number
  dueAnkiCount: number
  todayEvents: CalendarEventItem[]
  upcomingExams: Array<{ moduleId: string; name: string; examDate: string; daysLeft: number }>
  topTasks: Array<{ id: string; title: string; scopeLabel: string }>
}

export interface PersonalOsConfig {
  deviceName: string
  deviceRole: 'desktop_gpu' | 'laptop' | 'homeserver'
  calendarFeeds: CalendarFeedConfig[]
  webhooks: AllowedWebhook[]
}

export type AllowedAppCategory = 'browser' | 'editor' | 'office' | 'media' | 'utility' | 'other'
export type SearchEngineId = 'duckduckgo' | 'google' | 'ecosia' | 'startpage'

export interface AllowedApp {
  id: string
  name: string
  executablePath: string
  aliases: string[]
  category: AllowedAppCategory
  enabled: boolean
  isBrowser: boolean
  detected: boolean
}

export interface AppLauncherConfig {
  enabled: boolean
  searchEngine: SearchEngineId
  allowOpenFilesInSandbox: boolean
  apps: AllowedApp[]
}

export interface AppLaunchLogEntry {
  id: string
  action: 'open_app' | 'open_file_in_app' | 'browser_search'
  appName: string
  detail: string
  allowed: boolean
  reason: string
  timestamp: string
}

export interface SandboxConfig {
  enabled: boolean
  allowedRoots: string[]
  blockOutsideAccess: boolean
  autoIncludeSpaceRoots: boolean
  installClaudeHook: boolean
}

export interface OllamaStatus {
  running: boolean
  managedByApp: boolean
  activeRequests: number
  idleStopMinutes: number
  proxyPort: number
  lastUsedAt: string | null
}

export interface StoragePathsConfig {
  dataDir: string
  ankiStorageDir: string
  t3BaseDir: string
  ollamaConfigDir: string
}

export interface PathMappingRule {
  localPrefix: string
  remotePrefix: string
}

export interface AppSettings {
  appTitle: string
  t3Mode: 'local' | 'remote'
  t3RemoteUrl: string
  t3RemoteHubUrl: string
  t3RemoteHubToken: string
  pathMappings: PathMappingRule[]
  t3CliPath: string
  t3BaseDir: string
  t3ServerPort: number
  t3ProxyPort: number
  internetProxyPort: number
  ollamaProxyPort: number
  ollamaIdleStopMinutes: number
  hideT3SidebarInEmbed: boolean
  defaultStudyRoot: string
  ankiConnectUrl: string
  ankiAutoCloudSync: boolean
  dailyCardGoal: number
  internetPolicy: InternetPolicy
  sandbox: SandboxConfig
  appLauncher: AppLauncherConfig
  personalOs: PersonalOsConfig
  voice: VoiceSettings
}

export interface LearningModule {
  id: string
  spaceId: string
  name: string
  color: string
  folderPath: string
  t3ProjectId: string | null
  examDate: string | null
  notes: string
  pinned: boolean
  createdAt: string
  updatedAt: string
}

export type TaskPriority = 'low' | 'medium' | 'high'

export interface StudyTask {
  id: string
  spaceId: string | null
  moduleId: string | null
  title: string
  dueAt: string | null
  estimatedMinutes: number | null
  priority: TaskPriority
  completed: boolean
  completedAt: string | null
  notes: string
  createdAt: string
  updatedAt: string
}

export interface CustomListItem {
  id: string
  text: string
  checked: boolean
  createdAt: string
}

export interface CustomList {
  id: string
  name: string
  description: string
  color: string
  spaceId: string | null
  items: CustomListItem[]
  createdAt: string
  updatedAt: string
}

export type ReminderRecurrence =
  | 'none'
  | 'daily'
  | 'weekly'
  | 'monthly_end'
  | 'monthly_day'
  | 'interval_minutes'

export interface Reminder {
  id: string
  title: string
  notes: string
  spaceId: string | null
  moduleId: string | null
  recurrence: ReminderRecurrence
  recurrenceValue: number | null
  timeOfDay: string | null
  nextTriggerAt: string
  lastTriggeredAt: string | null
  pendingDelivery: boolean
  active: boolean
  createdAt: string
  updatedAt: string
}

export type AssistantUiAction =
  | { type: 'open_hub' }
  | { type: 'switch_space'; spaceId: string; spaceName: string }
  | { type: 'open_module'; moduleId: string; spaceId: string; moduleName: string }
  | { type: 'leave_module' }
  | { type: 'open_view'; view: 'today' | 'lists' | 'anki' | 'stats' | 'settings'; tab?: string }
  | { type: 'open_list'; listId: string; listName: string }
  | { type: 'start_anki_study'; moduleId?: string | null }
  | { type: 'unload_whisper' }
  | { type: 'show_search_results'; query: string; hits: LocalSearchHit[] }
  | { type: 'read_last_answer' }
  | { type: 'stop_speaking' }
  | {
      type: 'send_to_t3'
      prompt: string
      autoSubmit?: boolean
      preferCloud?: boolean
      preferredCloudModel?: string | null
      moduleId?: string | null
      spaceId?: string | null
    }

export interface AssistantCommandResponse {
  ok: boolean
  spokenReply: string
  uiActions: AssistantUiAction[]
  deliveredReminders: Array<{ id: string; title: string }>
  engineUsed: VoiceRouterProvider
  mutatedState: boolean
}

export type AnkiCardState = 'new' | 'learning' | 'review' | 'relearning'

export interface AnkiCard {
  id: string
  deck: string
  moduleId: string | null
  front: string
  back: string
  tags: string[]
  sourceFile: string | null
  ankiNoteId?: number | null
  ankiCardId?: number | null
  dueAt: string
  intervalDays: number
  easeFactor: number
  reps: number
  lapses: number
  state: AnkiCardState
  flagged: boolean
  createdAt: string
  updatedAt: string
}

export interface AnkiConnectStatus {
  connected: boolean
  version?: number
  profile?: string | null
  decks?: string[]
  error?: string
}

export interface AnkiTwoWaySyncResult {
  ok: boolean
  pulledAdded: number
  pulledUpdated: number
  pushedAdded: number
  pushedUpdated: number
  cloudSynced: boolean
  profile?: string | null
  error?: string
}

export interface ReviewLogEntry {
  id: string
  cardId: string
  moduleId: string | null
  deck: string
  rating: 1 | 2 | 3 | 4
  reviewedAt: string
  durationMs: number
}

export interface T3ThreadSummary {
  threadId: string
  environmentId: string | null
  projectId: string | null
  moduleId: string | null
  title: string
  status: string
  settled: boolean
  pinned: boolean
  model: string | null
  providerInstanceId: string | null
  createdAt: string
  updatedAt: string
}

export interface T3Status {
  running: boolean
  ready: boolean
  serverUrl: string
  proxyUrl: string
  pairingToken: string | null
  pairingUrl: string | null
  baseDir: string
  cliPath: string
  error: string | null
  logs: string[]
}

export interface ModuleFileNode {
  name: string
  relativePath: string
  fullPath: string
  isDirectory: boolean
  sizeBytes?: number
  extension?: string
  modifiedAt?: string
  children?: ModuleFileNode[]
}

export interface StudyStats {
  streakDays: number
  reviewsToday: number
  dailyCardGoal: number
  dueCardsTotal: number
  newCardsTotal: number
  totalCards: number
  retentionRate30d: number
  tasksCompleted7d: number
  openTasksTotal: number
  dailyHistory: Array<{
    date: string
    reviews: number
    passed: number
  }>
  moduleBreakdown: Array<{
    moduleId: string
    moduleName: string
    color: string
    dueCards: number
    totalCards: number
    openTasks: number
    completedTasks: number
  }>
}

export interface WorkspaceSnapshot {
  platform: 'win32' | 'darwin' | 'linux'
  storagePaths: StoragePathsConfig
  settings: AppSettings
  t3Status: T3Status
  ollamaStatus: OllamaStatus
  spaces: WorkspaceSpace[]
  modules: LearningModule[]
  tasks: StudyTask[]
  lists: CustomList[]
  reminders: Reminder[]
  dueReminders: Reminder[]
  routines: PersonalRoutine[]
  inbox: InboxNote[]
  assistantHistory: AssistantHistoryEntry[]
  effectiveAllowedRoots: string[]
  threads: T3ThreadSummary[]
  cards: AnkiCard[]
  stats: StudyStats
  internetLogs: InternetLogEntry[]
  appLaunchLogs: AppLaunchLogEntry[]
  pendingInternetApprovals: InternetApprovalRequest[]
  sessionAllowedDomains: string[]
}
