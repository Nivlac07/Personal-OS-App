import type {
  AnkiCard,
  AnkiConnectStatus,
  AnkiTwoWaySyncResult,
  AppLauncherConfig,
  AppSettings,
  AssistantCommandResponse,
  AssistantUiAction,
  CalendarEventItem,
  CustomList,
  DailyBriefingData,
  InboxNote,
  LearningModule,
  LocalSearchHit,
  ModuleFileNode,
  PersonalRoutine,
  Reminder,
  ReminderRecurrence,
  RoutineStep,
  StoragePathsConfig,
  StudyTask,
  T3Status,
  T3ThreadSummary,
  WorkspaceSnapshot,
  WorkspaceSpace,
  WorkspaceSpaceFeatures,
  WorkspaceSpaceIcon,
  WorkspaceSpaceKind
} from '@shared/types'

function getToken(): string {
  const meta = document.querySelector('meta[name="lernapp-token"]')
  return meta?.getAttribute('content') || ''
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers || {})
  headers.set('X-Lernapp-Token', getToken())
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetch(url, { ...init, headers })
  const text = await res.text()
  let parsed: unknown = null
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    parsed = text
  }
  if (!res.ok) {
    const errMsg =
      typeof parsed === 'object' && parsed && 'error' in parsed
        ? String((parsed as { error: unknown }).error)
        : `HTTP ${res.status}`
    throw new Error(errMsg)
  }
  return parsed as T
}

export const api = {
  getToken,

  getSnapshot(refreshThreads = false): Promise<WorkspaceSnapshot> {
    return request<WorkspaceSnapshot>(
      `/api/snapshot${refreshThreads ? '?refreshThreads=1' : ''}`
    )
  },

  subscribeEvents(handlers: {
    onT3Status?: (status: T3Status) => void
    onOllamaStatus?: (status: WorkspaceSnapshot['ollamaStatus']) => void
    onWorkspaceChanged?: () => void
    onVoiceTrigger?: () => void
    onInternetApproval?: (req: WorkspaceSnapshot['pendingInternetApprovals'][number]) => void
    onInternetApprovalResolved?: (info: { id: string; host: string; action: string }) => void
    onInternetLog?: (entry: WorkspaceSnapshot['internetLogs'][number]) => void
  }): () => void {
    const es = new EventSource(`/api/events?token=${encodeURIComponent(getToken())}`)
    es.addEventListener('t3_status', (e) => {
      try {
        handlers.onT3Status?.(JSON.parse((e as MessageEvent).data))
      } catch {}
    })
    es.addEventListener('ollama_status', (e) => {
      try {
        handlers.onOllamaStatus?.(JSON.parse((e as MessageEvent).data))
      } catch {}
    })
    es.addEventListener('workspace_changed', () => {
      handlers.onWorkspaceChanged?.()
    })
    es.addEventListener('voice_trigger', () => {
      handlers.onVoiceTrigger?.()
    })
    es.addEventListener('internet_approval', (e) => {
      try {
        handlers.onInternetApproval?.(JSON.parse((e as MessageEvent).data))
      } catch {}
    })
    es.addEventListener('internet_approval_resolved', (e) => {
      try {
        handlers.onInternetApprovalResolved?.(JSON.parse((e as MessageEvent).data))
      } catch {}
    })
    es.addEventListener('internet_log', (e) => {
      try {
        handlers.onInternetLog?.(JSON.parse((e as MessageEvent).data))
      } catch {}
    })
    return () => es.close()
  },

  updateSettings(patch: Partial<AppSettings>): Promise<{ settings: AppSettings }> {
    return request('/api/settings', { method: 'POST', body: JSON.stringify(patch) })
  },

  updateStoragePaths(
    paths: Partial<StoragePathsConfig>,
    mode: 'copy_existing' | 'use_target' = 'copy_existing'
  ): Promise<{ storagePaths: StoragePathsConfig; t3Restarted: boolean }> {
    return request('/api/storage-paths', {
      method: 'POST',
      body: JSON.stringify({ paths, mode })
    })
  },

  openPath(targetPath: string): Promise<{ ok: boolean }> {
    return request('/api/system/open-path', {
      method: 'POST',
      body: JSON.stringify({ targetPath })
    })
  },

  shutdownApp(): Promise<{ ok: boolean }> {
    return request('/api/system/shutdown', { method: 'POST' })
  },

  setTemporaryInternet(minutes: number): Promise<{ settings: AppSettings }> {
    return request('/api/internet/temporary-allow', {
      method: 'POST',
      body: JSON.stringify({ minutes })
    })
  },

  resolveInternetApproval(
    id: string,
    action: 'once' | 'session' | 'always' | 'block'
  ): Promise<{ ok: boolean }> {
    return request(`/api/internet/approvals/${encodeURIComponent(id)}`, {
      method: 'POST',
      body: JSON.stringify({ action })
    })
  },

  clearInternetLogs(): Promise<{ ok: boolean }> {
    return request('/api/internet/clear-logs', { method: 'POST' })
  },

  clearSessionDomains(): Promise<{ ok: boolean }> {
    return request('/api/internet/clear-session', { method: 'POST' })
  },

  stopOllama(): Promise<{ ollamaStatus: WorkspaceSnapshot['ollamaStatus'] }> {
    return request('/api/ollama/stop', { method: 'POST' })
  },

  restartT3(): Promise<{ t3Status: T3Status }> {
    return request('/api/t3/restart', { method: 'POST' })
  },

  mintT3Pair(): Promise<{ token: string | null; t3Status: T3Status }> {
    return request('/api/t3/mint-pair', { method: 'POST' })
  },

  testRemoteT3(
    url: string,
    hubUrl?: string,
    hubToken?: string
  ): Promise<{
    ok: boolean
    status?: number
    latencyMs: number
    error?: string
    hubOk?: boolean
    hubError?: string
  }> {
    return request('/api/t3/test-remote', {
      method: 'POST',
      body: JSON.stringify({ url, hubUrl, hubToken })
    })
  },

  pickFolder(initialDir?: string): Promise<{ path: string | null }> {
    return request('/api/system/pick-folder', {
      method: 'POST',
      body: JSON.stringify({ initialDir })
    })
  },

  scanSubfolders(rootPath: string): Promise<{ subfolders: Array<{ name: string; folderPath: string }> }> {
    return request('/api/system/scan-subfolders', {
      method: 'POST',
      body: JSON.stringify({ rootPath })
    })
  },

  createSpace(input: {
    name: string
    description?: string
    kind?: WorkspaceSpaceKind
    icon?: WorkspaceSpaceIcon
    color?: string
    defaultRootPath?: string
    features?: Partial<WorkspaceSpaceFeatures>
  }): Promise<{ space: WorkspaceSpace }> {
    return request('/api/spaces', { method: 'POST', body: JSON.stringify(input) })
  },

  updateSpace(
    id: string,
    patch: Partial<WorkspaceSpace>
  ): Promise<{ space: WorkspaceSpace }> {
    return request(`/api/spaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
  },

  deleteSpace(id: string): Promise<{ ok: boolean }> {
    return request(`/api/spaces/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  createModule(input: {
    spaceId?: string
    name: string
    color?: string
    folderPath: string
    examDate?: string | null
    notes?: string
    scanAnki?: boolean
  }): Promise<{ module: LearningModule; ankiImported: number }> {
    return request('/api/modules', { method: 'POST', body: JSON.stringify(input) })
  },

  updateModule(
    id: string,
    patch: Partial<LearningModule>
  ): Promise<{ module: LearningModule }> {
    return request(`/api/modules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
  },

  deleteModule(id: string): Promise<{ ok: boolean }> {
    return request(`/api/modules/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  getModuleFiles(id: string): Promise<{ files: ModuleFileNode[]; rootPath: string }> {
    return request(`/api/modules/${encodeURIComponent(id)}/files`)
  },

  scanModuleAnki(id: string): Promise<{ added: number; skipped: number; filesScanned: string[] }> {
    return request(`/api/modules/${encodeURIComponent(id)}/scan-anki`, { method: 'POST' })
  },

  openModulePath(id: string, targetPath?: string): Promise<{ ok: boolean }> {
    return request(`/api/modules/${encodeURIComponent(id)}/open-path`, {
      method: 'POST',
      body: JSON.stringify({ targetPath })
    })
  },

  refreshThreads(): Promise<{ threads: T3ThreadSummary[] }> {
    return request('/api/threads')
  },

  startThread(moduleId: string, message: string, title?: string): Promise<{ threadId: string | null }> {
    return request('/api/threads/start', {
      method: 'POST',
      body: JSON.stringify({ moduleId, message, title })
    })
  },

  createTask(input: {
    spaceId?: string | null
    moduleId?: string | null
    title: string
    dueAt?: string | null
    estimatedMinutes?: number | null
    priority?: 'low' | 'medium' | 'high'
    notes?: string
  }): Promise<{ task: StudyTask }> {
    return request('/api/tasks', { method: 'POST', body: JSON.stringify(input) })
  },

  updateTask(id: string, patch: Partial<StudyTask>): Promise<{ task: StudyTask }> {
    return request(`/api/tasks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
  },

  deleteTask(id: string): Promise<{ ok: boolean }> {
    return request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  // Custom Lists
  createList(input: {
    name: string
    description?: string
    color?: string
    spaceId?: string | null
    items?: string[]
  }): Promise<{ list: CustomList }> {
    return request('/api/lists', { method: 'POST', body: JSON.stringify(input) })
  },

  updateList(
    id: string,
    patch: Partial<Pick<CustomList, 'name' | 'description' | 'color' | 'spaceId'>>
  ): Promise<{ list: CustomList }> {
    return request(`/api/lists/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
  },

  deleteList(id: string): Promise<{ ok: boolean }> {
    return request(`/api/lists/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  addListItems(listId: string, items: string[]): Promise<{ list: CustomList }> {
    return request(`/api/lists/${encodeURIComponent(listId)}/items`, {
      method: 'POST',
      body: JSON.stringify({ items })
    })
  },

  updateListItem(
    listId: string,
    itemId: string,
    patch: { text?: string; checked?: boolean }
  ): Promise<{ list: CustomList }> {
    return request(`/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
  },

  deleteListItem(listId: string, itemId: string): Promise<{ list: CustomList }> {
    return request(`/api/lists/${encodeURIComponent(listId)}/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE'
    })
  },

  // Reminders & Active Timers
  createReminder(input: {
    title: string
    notes?: string
    spaceId?: string | null
    moduleId?: string | null
    recurrence?: ReminderRecurrence
    recurrenceValue?: number | null
    timeOfDay?: string | null
    dueAt?: string | null
  }): Promise<{ reminder: Reminder }> {
    return request('/api/reminders', { method: 'POST', body: JSON.stringify(input) })
  },

  updateReminder(id: string, patch: Partial<Reminder>): Promise<{ reminder: Reminder }> {
    return request(`/api/reminders/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
  },

  deleteReminder(id: string): Promise<{ ok: boolean }> {
    return request(`/api/reminders/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  snoozeReminder(id: string, minutes: number): Promise<{ reminder: Reminder }> {
    return request(`/api/reminders/${encodeURIComponent(id)}/snooze`, {
      method: 'POST',
      body: JSON.stringify({ minutes })
    })
  },

  consumeDueReminders(ids?: string[]): Promise<{ delivered: Reminder[] }> {
    return request('/api/reminders/consume-due', {
      method: 'POST',
      body: JSON.stringify({ ids })
    })
  },

  // Smart AI Voice Brain
  runAssistantCommand(input: {
    transcript: string
    activeSpaceId?: string | null
    activeModuleId?: string | null
    activeView?: string
    inAnkiStudy?: boolean
  }): Promise<AssistantCommandResponse> {
    return request('/api/assistant/command', {
      method: 'POST',
      body: JSON.stringify(input)
    })
  },

  // Sandbox
  checkSandboxPath(targetPath: string): Promise<{
    allowed: boolean
    reason: string
    normalizedPath: string
  }> {
    return request('/api/sandbox/check-path', {
      method: 'POST',
      body: JSON.stringify({ targetPath })
    })
  },

  syncGlobalClaudeSandbox(): Promise<{ ok: boolean; policyPath: string; hookedConfigs: string[] }> {
    return request('/api/sandbox/sync-global-claude', { method: 'POST' })
  },

  // Whitelisted App Launcher
  rescanInstalledApps(): Promise<{ appLauncher: AppLauncherConfig }> {
    return request('/api/apps/rescan', { method: 'POST' })
  },

  pickExecutable(): Promise<{ path: string | null }> {
    return request('/api/apps/pick-executable', { method: 'POST' })
  },

  testLaunchApp(appName: string): Promise<{ ok: boolean; message: string }> {
    return request('/api/apps/test-launch', {
      method: 'POST',
      body: JSON.stringify({ appName })
    })
  },

  clearAppLaunchLogs(): Promise<{ ok: boolean }> {
    return request('/api/apps/clear-logs', { method: 'POST' })
  },

  openSandboxFile(filePath: string, appName?: string): Promise<{ ok: boolean; message: string }> {
    return request('/api/apps/open-file', {
      method: 'POST',
      body: JSON.stringify({ filePath, appName })
    })
  },

  // Gaming / Cloud-Voice Mode & Personal OS
  setGamingMode(enabled: boolean): Promise<{ settings: AppSettings }> {
    return request('/api/voice/gaming-mode', {
      method: 'POST',
      body: JSON.stringify({ enabled })
    })
  },

  clearAssistantHistory(): Promise<{ ok: boolean }> {
    return request('/api/assistant/clear-history', { method: 'POST' })
  },

  getDailyBriefing(refresh = false): Promise<DailyBriefingData> {
    return request(`/api/briefing${refresh ? '?refresh=1' : ''}`)
  },

  getCalendarEvents(days = 7, refresh = false): Promise<{ events: CalendarEventItem[] }> {
    return request(`/api/calendar/events?days=${days}${refresh ? '&refresh=1' : ''}`)
  },

  searchLocalContent(query: string, maxHits = 15): Promise<{ hits: LocalSearchHit[] }> {
    return request('/api/search/content', {
      method: 'POST',
      body: JSON.stringify({ query, maxHits })
    })
  },

  createRoutine(input: {
    name: string
    description?: string
    icon?: PersonalRoutine['icon']
    color?: string
    voiceTriggers?: string[]
    steps?: RoutineStep[]
  }): Promise<{ routine: PersonalRoutine }> {
    return request('/api/routines', { method: 'POST', body: JSON.stringify(input) })
  },

  deleteRoutine(id: string): Promise<{ ok: boolean }> {
    return request(`/api/routines/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  runRoutine(id: string): Promise<{
    ok: boolean
    spokenSummary: string
    uiActions: AssistantUiAction[]
    mutatedState: boolean
  }> {
    return request(`/api/routines/${encodeURIComponent(id)}/run`, { method: 'POST' })
  },

  createInboxNote(input: {
    text: string
    category?: InboxNote['category']
    spaceId?: string | null
    moduleId?: string | null
  }): Promise<{ note: InboxNote }> {
    return request('/api/inbox', { method: 'POST', body: JSON.stringify(input) })
  },

  updateInboxNote(id: string, patch: Partial<InboxNote>): Promise<{ note: InboxNote }> {
    return request(`/api/inbox/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
  },

  deleteInboxNote(id: string): Promise<{ ok: boolean }> {
    return request(`/api/inbox/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  extractAnkiFromText(text: string): Promise<{
    cards: Array<{ front: string; back: string; tags: string[] }>
  }> {
    return request('/api/anki/extract-from-text', {
      method: 'POST',
      body: JSON.stringify({ text })
    })
  },

  triggerWebhook(idOrName: string): Promise<{ ok: boolean; message: string }> {
    return request('/api/webhooks/trigger', {
      method: 'POST',
      body: JSON.stringify({ idOrName })
    })
  },

  createCard(input: {
    deck: string
    moduleId?: string | null
    front: string
    back: string
    tags?: string[]
  }): Promise<{ card: AnkiCard }> {
    return request('/api/anki/cards', { method: 'POST', body: JSON.stringify(input) })
  },

  updateCard(id: string, patch: Partial<AnkiCard>): Promise<{ card: AnkiCard }> {
    return request(`/api/anki/cards/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
  },

  deleteCard(id: string): Promise<{ ok: boolean }> {
    return request(`/api/anki/cards/${encodeURIComponent(id)}`, { method: 'DELETE' })
  },

  reviewCard(id: string, rating: 1 | 2 | 3 | 4, durationMs = 0): Promise<{ card: AnkiCard }> {
    return request(`/api/anki/cards/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      body: JSON.stringify({ rating, durationMs })
    })
  },

  importAnkiText(input: {
    content: string
    fallbackDeck?: string
    moduleId?: string | null
  }): Promise<{ added: number; skipped: number; deck: string }> {
    return request('/api/anki/import', { method: 'POST', body: JSON.stringify(input) })
  },

  getAnkiExportUrl(params: { deck?: string; moduleId?: string } = {}): string {
    const q = new URLSearchParams({ token: getToken() })
    if (params.deck) q.set('deck', params.deck)
    if (params.moduleId) q.set('moduleId', params.moduleId)
    return `/api/anki/export?${q.toString()}`
  },

  getAnkiConnectStatus(): Promise<AnkiConnectStatus> {
    return request('/api/anki/ankiconnect-status')
  },

  pullAnkiConnect(deck?: string): Promise<{ added: number; updated: number }> {
    return request('/api/anki/ankiconnect-pull', {
      method: 'POST',
      body: JSON.stringify({ deck })
    })
  },

  twoWaySyncAnkiConnect(params: {
    deck?: string
    cloudSync?: boolean
  } = {}): Promise<AnkiTwoWaySyncResult> {
    return request('/api/anki/ankiconnect-twoway', {
      method: 'POST',
      body: JSON.stringify(params)
    })
  },

  syncAnkiConnect(params: { moduleId?: string; deck?: string } = {}): Promise<{
    synced: number
    updated?: number
    failed: number
    error?: string
  }> {
    return request('/api/anki/ankiconnect-sync', {
      method: 'POST',
      body: JSON.stringify(params)
    })
  }
}
