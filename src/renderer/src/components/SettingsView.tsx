import React, { useEffect, useState } from 'react'
import {
  AppWindow,
  Brain,
  Calendar,
  CheckCircle2,
  Clock,
  Cloud,
  Cpu,
  ExternalLink,
  FolderLock,
  FolderOpen,
  Gamepad2,
  Globe,
  HardDrive,
  Laptop,
  Mic,
  Play,
  Plus,
  RefreshCw,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  ShieldOff,
  Sliders,
  Terminal,
  Trash2,
  Volume2,
  Webhook,
  WifiOff,
  XCircle
} from 'lucide-react'
import type {
  AllowedApp,
  AllowedAppCategory,
  AllowedWebhook,
  AppLauncherConfig,
  AppLaunchLogEntry,
  AppSettings,
  CalendarFeedConfig,
  InternetLogEntry,
  InternetPolicyMode,
  PathMappingRule,
  PersonalOsConfig,
  SandboxConfig,
  SearchEngineId,
  StoragePathsConfig,
  T3Status,
  VoiceRouterProvider,
  VoiceSettings,
  WorkspaceSpace
} from '@shared/types'
import { api } from '../api'
import { speakText } from '../utils/voiceEngine'

export type SettingsTabId = 'internet' | 'sandbox' | 'apps' | 'voice' | 'personal_os' | 'storage' | 't3' | 'general'

interface Props {
  platform: 'win32' | 'darwin' | 'linux'
  storagePaths: StoragePathsConfig
  effectiveAllowedRoots: string[]
  spaces: WorkspaceSpace[]
  settings: AppSettings
  t3Status: T3Status
  internetLogs: InternetLogEntry[]
  appLaunchLogs: AppLaunchLogEntry[]
  sessionAllowedDomains: string[]
  initialTab?: SettingsTabId
  whisperState: {
    status: 'idle' | 'loading' | 'ready' | 'error'
    message: string
    progress?: number
    device?: string
  }
  onLoadWhisper: () => void
  onUnloadWhisper: () => void
  onRefresh: () => void
  onOpenT3Settings: () => void
}

export const SettingsView: React.FC<Props> = ({
  platform,
  storagePaths,
  effectiveAllowedRoots,
  spaces,
  settings,
  t3Status,
  internetLogs,
  appLaunchLogs,
  sessionAllowedDomains,
  initialTab = 'internet',
  whisperState,
  onLoadWhisper,
  onUnloadWhisper,
  onRefresh,
  onOpenT3Settings
}) => {
  const [tab, setTab] = useState<SettingsTabId>(initialTab)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([])
  const [newSandboxRoot, setNewSandboxRoot] = useState('')
  const [testSandboxPath, setTestSandboxPath] = useState('')
  const [testSandboxResult, setTestSandboxResult] = useState<{
    allowed: boolean
    reason: string
  } | null>(null)

  const [customAppName, setCustomAppName] = useState('')
  const [customAppPath, setCustomAppPath] = useState('')
  const [customAppAliases, setCustomAppAliases] = useState('')
  const [customAppCategory, setCustomAppCategory] = useState<AllowedAppCategory>('utility')
  const [customAppIsBrowser, setCustomAppIsBrowser] = useState(false)
  const [appError, setAppError] = useState<string | null>(null)

  const [newCalName, setNewCalName] = useState('')
  const [newCalUrl, setNewCalUrl] = useState('')
  const [newHookName, setNewHookName] = useState('')
  const [newHookUrl, setNewHookUrl] = useState('')
  const [newHookAliases, setNewHookAliases] = useState('')

  const [dataDir, setDataDir] = useState(storagePaths.dataDir)
  const [ankiStorageDir, setAnkiStorageDir] = useState(storagePaths.ankiStorageDir)
  const [storageT3BaseDir, setStorageT3BaseDir] = useState(storagePaths.t3BaseDir)
  const [ollamaConfigDir, setOllamaConfigDir] = useState(storagePaths.ollamaConfigDir)

  useEffect(() => {
    setDataDir(storagePaths.dataDir)
    setAnkiStorageDir(storagePaths.ankiStorageDir)
    setStorageT3BaseDir(storagePaths.t3BaseDir)
    setOllamaConfigDir(storagePaths.ollamaConfigDir)
  }, [storagePaths.dataDir, storagePaths.ankiStorageDir, storagePaths.t3BaseDir, storagePaths.ollamaConfigDir])

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    const load = () => setAvailableVoices(window.speechSynthesis.getVoices())
    load()
    window.speechSynthesis.onvoiceschanged = load
  }, [])

  const [llmDomainsText, setLlmDomainsText] = useState(
    settings.internetPolicy.llmProviderWhitelist.join('\n')
  )
  const [userAllowedText, setUserAllowedText] = useState(
    settings.internetPolicy.userAllowedDomains.join('\n')
  )
  const [userBlockedText, setUserBlockedText] = useState(
    settings.internetPolicy.userBlockedDomains.join('\n')
  )

  const [appTitle, setAppTitle] = useState(settings.appTitle)
  const [defaultStudyRoot, setDefaultStudyRoot] = useState(settings.defaultStudyRoot)
  const [dailyCardGoal, setDailyCardGoal] = useState(String(settings.dailyCardGoal))
  const [ankiConnectUrl, setAnkiConnectUrl] = useState(settings.ankiConnectUrl)
  const [ankiAutoCloudSync, setAnkiAutoCloudSync] = useState(settings.ankiAutoCloudSync ?? true)
  const [ollamaIdleStopMinutes, setOllamaIdleStopMinutes] = useState(
    String(settings.ollamaIdleStopMinutes ?? 3)
  )
  const [t3CliPath, setT3CliPath] = useState(settings.t3CliPath)
  const [t3BaseDir, setT3BaseDir] = useState(settings.t3BaseDir)

  const [t3Mode, setT3Mode] = useState<'local' | 'remote'>(settings.t3Mode || 'local')
  const [t3RemoteUrl, setT3RemoteUrl] = useState(settings.t3RemoteUrl || '')
  const [t3RemoteHubUrl, setT3RemoteHubUrl] = useState(settings.t3RemoteHubUrl || '')
  const [t3RemoteHubToken, setT3RemoteHubToken] = useState(settings.t3RemoteHubToken || '')
  const [pathMappings, setPathMappings] = useState<PathMappingRule[]>(settings.pathMappings || [])
  const [newLocalPrefix, setNewLocalPrefix] = useState('')
  const [newRemotePrefix, setNewRemotePrefix] = useState('/srv/nextcloud')
  const [testingRemote, setTestingRemote] = useState(false)
  const [remoteTestResult, setRemoteTestResult] = useState<{
    ok: boolean
    status?: number
    latencyMs: number
    error?: string
    hubOk?: boolean
    hubError?: string
  } | null>(null)

  useEffect(() => {
    setT3Mode(settings.t3Mode || 'local')
    setT3RemoteUrl(settings.t3RemoteUrl || '')
    setT3RemoteHubUrl(settings.t3RemoteHubUrl || '')
    setT3RemoteHubToken(settings.t3RemoteHubToken || '')
    setPathMappings(settings.pathMappings || [])
  }, [
    settings.t3Mode,
    settings.t3RemoteUrl,
    settings.t3RemoteHubUrl,
    settings.t3RemoteHubToken,
    settings.pathMappings
  ])

  const showNotice = (msg: string) => {
    setNotice(msg)
    setTimeout(() => setNotice(null), 3500)
  }

  const updateInternetPolicy = async (patch: Partial<AppSettings['internetPolicy']>) => {
    setSaving(true)
    try {
      await api.updateSettings({
        internetPolicy: {
          ...settings.internetPolicy,
          ...patch
        }
      })
      onRefresh()
    } finally {
      setSaving(false)
    }
  }

  const updateVoice = async (patch: Partial<VoiceSettings>) => {
    setSaving(true)
    try {
      await api.updateSettings({
        voice: {
          ...settings.voice,
          ...patch
        }
      })
      onRefresh()
    } finally {
      setSaving(false)
    }
  }

  const updateSandbox = async (patch: Partial<SandboxConfig>) => {
    setSaving(true)
    try {
      await api.updateSettings({
        sandbox: {
          ...settings.sandbox,
          ...patch
        }
      })
      onRefresh()
    } finally {
      setSaving(false)
    }
  }

  const updateAppLauncher = async (patch: Partial<AppLauncherConfig>) => {
    setSaving(true)
    setAppError(null)
    try {
      await api.updateSettings({
        appLauncher: {
          ...settings.appLauncher,
          ...patch
        }
      })
      onRefresh()
    } catch (e) {
      setAppError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const updatePersonalOs = async (patch: Partial<PersonalOsConfig>) => {
    setSaving(true)
    try {
      await api.updateSettings({
        personalOs: {
          ...settings.personalOs,
          ...patch
        }
      })
      onRefresh()
    } finally {
      setSaving(false)
    }
  }

  const handleSaveDomainLists = async () => {
    const splitLines = (txt: string) =>
      txt
        .split(/[\r\n,]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)

    await updateInternetPolicy({
      llmProviderWhitelist: splitLines(llmDomainsText),
      userAllowedDomains: splitLines(userAllowedText),
      userBlockedDomains: splitLines(userBlockedText)
    })
    showNotice('Domain-Regeln gespeichert und sofort aktiv.')
  }

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.updateSettings({
        appTitle: appTitle.trim() || 'Lernapp',
        defaultStudyRoot: defaultStudyRoot.trim(),
        dailyCardGoal: Math.max(1, Number(dailyCardGoal) || 30),
        ankiConnectUrl: ankiConnectUrl.trim() || 'http://127.0.0.1:8765',
        ankiAutoCloudSync,
        ollamaIdleStopMinutes: Math.max(0, Number(ollamaIdleStopMinutes) || 0),
        t3CliPath: t3CliPath.trim(),
        t3BaseDir: t3BaseDir.trim()
      })
      onRefresh()
      showNotice('Einstellungen gespeichert.')
    } finally {
      setSaving(false)
    }
  }

  const isTempActive =
    Boolean(settings.internetPolicy.temporaryAllowUntil) &&
    Date.parse(settings.internetPolicy.temporaryAllowUntil || '') > Date.now()

  const internetBlockedMaster = settings.internetPolicy.mode !== 'allow_all'

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-sky-400 font-medium mb-1">
            <Settings className="h-3.5 w-3.5" />
            <span>Konfiguration</span>
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Einstellungen</h1>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#1d242e] border border-[#2a3441] p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab('internet')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'internet' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Shield className="h-3.5 w-3.5" />
            Internetsperre
          </button>
          <button
            type="button"
            onClick={() => setTab('sandbox')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'sandbox' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <FolderLock className="h-3.5 w-3.5" />
            KI-Sandbox
          </button>
          <button
            type="button"
            onClick={() => setTab('apps')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'apps' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <AppWindow className="h-3.5 w-3.5" />
            Erlaubte Apps
          </button>
          <button
            type="button"
            onClick={() => setTab('voice')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'voice' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Mic className="h-3.5 w-3.5" />
            Sprache &amp; KI-Gehirn
          </button>
          <button
            type="button"
            onClick={() => setTab('personal_os')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'personal_os' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Laptop className="h-3.5 w-3.5" />
            Personal OS
          </button>
          <button
            type="button"
            onClick={() => setTab('storage')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'storage' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" />
            Speicherorte
          </button>
          <button
            type="button"
            onClick={() => setTab('t3')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 't3' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            T3 Code & Provider (1:1)
          </button>
          <button
            type="button"
            onClick={() => setTab('general')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'general' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            Allgemein & Anki
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      {tab === 'internet' && (
        <div className="space-y-5">
          {/* Master Switch Card */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                    internetBlockedMaster
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {internetBlockedMaster ? (
                    <ShieldCheck className="h-6 w-6" />
                  ) : (
                    <ShieldOff className="h-6 w-6" />
                  )}
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    KI-Internetzugang blockieren
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5 max-w-xl">
                    Die KI darf frei auf deine lokalen Lernmaterialien am PC zugreifen, kann aber
                    nicht eigenständig ins Internet gehen – außer du erteilst ihr eine Erlaubnis.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  updateInternetPolicy({
                    mode: internetBlockedMaster ? 'allow_all' : 'block_internet_allow_llm'
                  })
                }
                className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors ${
                  internetBlockedMaster ? 'bg-emerald-500' : 'bg-slate-600'
                }`}
                style={{ width: '52px' }}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    internetBlockedMaster ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Mode selector */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {(
                [
                  {
                    id: 'block_internet_allow_llm' as InternetPolicyMode,
                    title: 'Lokal-Fokus (Empfohlen)',
                    desc: 'Blockiert Webseiten, Websuche & Downloads. Erlaubt nur die API deiner KI-Provider (Claude, Codex, Antigravity).',
                    icon: Shield
                  },
                  {
                    id: 'strict_offline' as InternetPolicyMode,
                    title: 'Strikt Offline',
                    desc: 'Blockiert 100 % aller ausgehenden Verbindungen (ideal für lokales Ollama).',
                    icon: WifiOff
                  },
                  {
                    id: 'allow_all' as InternetPolicyMode,
                    title: 'Internet erlaubt',
                    desc: 'KI und Tools dürfen frei ins Internet (Verbindungen werden weiterhin geloggt).',
                    icon: Globe
                  }
                ] as const
              ).map((opt) => {
                const Icon = opt.icon
                const active = settings.internetPolicy.mode === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateInternetPolicy({ mode: opt.id })}
                    className={`rounded-xl border p-3.5 text-left transition-all ${
                      active
                        ? 'bg-sky-500/10 border-sky-400/60 ring-1 ring-sky-400/30'
                        : 'bg-[#161b22] border-[#2a3441] hover:border-[#3b495e]'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Icon className={`h-4 w-4 ${active ? 'text-sky-400' : 'text-slate-400'}`} />
                      {opt.title}
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-400 leading-relaxed">{opt.desc}</p>
                  </button>
                )
              })}
            </div>

            {/* Human-in-the-loop toggle + temporary grant */}
            <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#2a3441]">
              <label className="flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.internetPolicy.askForPermission}
                  onChange={(e) =>
                    updateInternetPolicy({ askForPermission: e.target.checked })
                  }
                  className="rounded border-slate-600 bg-[#161b22] text-sky-500"
                />
                <span>
                  <strong>Bei geblockter Anfrage nachfragen (Popup):</strong> Wenn die KI eine Website
                  aufrufen will, erst meine Erlaubnis abfragen.
                </span>
              </label>

              <div className="flex items-center gap-2">
                {isTempActive ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.setTemporaryInternet(0)
                      onRefresh()
                    }}
                    className="flex items-center gap-1.5 rounded-xl bg-amber-500/20 border border-amber-500/40 px-3 py-1.5 text-xs font-medium text-amber-200"
                  >
                    <Clock className="h-3.5 w-3.5" />
                    Temporäre Freigabe beenden
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.setTemporaryInternet(15)
                      onRefresh()
                    }}
                    className="flex items-center gap-1.5 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-1.5 text-xs text-slate-200"
                  >
                    <Clock className="h-3.5 w-3.5 text-sky-400" />
                    Internet 15 Min. erlauben
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Domain Whitelists / Blocklists */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Domain-Regeln (Guard-Proxy Port {settings.internetProxyPort})</h3>
              <button
                type="button"
                onClick={handleSaveDomainLists}
                className="rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-white"
              >
                Listen speichern
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  KI-Provider APIs (für Lokal-Fokus)
                </label>
                <textarea
                  rows={6}
                  value={llmDomainsText}
                  onChange={(e) => setLlmDomainsText(e.target.value)}
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] p-2.5 font-mono text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-emerald-300 mb-1">
                  Immer erlaubte Domains (z. B. ilias.uni-freiburg.de)
                </label>
                <textarea
                  rows={6}
                  value={userAllowedText}
                  onChange={(e) => setUserAllowedText(e.target.value)}
                  placeholder="syscop.de"
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] p-2.5 font-mono text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-rose-300 mb-1">
                  Immer blockierte Domains
                </label>
                <textarea
                  rows={6}
                  value={userBlockedText}
                  onChange={(e) => setUserBlockedText(e.target.value)}
                  placeholder="*.tracker.example"
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] p-2.5 font-mono text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>

            {sessionAllowedDomains.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#2a3441] text-xs">
                <span className="text-slate-400">Für diese Sitzung erlaubt:</span>
                {sessionAllowedDomains.map((d) => (
                  <span
                    key={d}
                    className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300"
                  >
                    {d}
                  </span>
                ))}
                <button
                  type="button"
                  onClick={async () => {
                    await api.clearSessionDomains()
                    onRefresh()
                  }}
                  className="ml-auto text-[11px] text-slate-400 hover:text-white"
                >
                  Sitzungs-Freigaben zurücksetzen
                </button>
              </div>
            )}
          </div>

          {/* Live Network Log */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Live-Netzwerk-Log (KI-Proxy)</h3>
              <button
                type="button"
                onClick={async () => {
                  await api.clearInternetLogs()
                  onRefresh()
                }}
                className="flex items-center gap-1 text-xs text-slate-400 hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Leeren
              </button>
            </div>
            <div className="max-h-56 overflow-y-auto rounded-xl bg-[#161b22] border border-[#2a3441] divide-y divide-[#232c38]">
              {internetLogs.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  Noch keine ausgehenden Anfragen über den Guard-Proxy registriert.
                </div>
              ) : (
                internetLogs.slice(0, 50).map((log) => {
                  const blocked = log.decision === 'blocked' || log.decision === 'timeout'
                  return (
                    <div
                      key={log.id}
                      className="flex items-center gap-3 px-3 py-2 text-[11px] font-mono"
                    >
                      <span className="text-slate-500 shrink-0">
                        {new Date(log.timestamp).toLocaleTimeString('de-DE')}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                          blocked
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {blocked ? 'BLOCK' : 'OK'}
                      </span>
                      <span className="text-slate-200 truncate">{log.host}:{log.port}</span>
                      <span className="ml-auto text-slate-500 font-sans truncate">{log.reason}</span>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'sandbox' && (
        <div className="space-y-5">
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                    settings.sandbox.enabled
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  <FolderLock className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    KI-Spielraum auf erlaubte Ordner begrenzen (Sandbox)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5 max-w-xl">
                    Die KI darf ausschließlich innerhalb deiner freigegebenen Ordner arbeiten – sie
                    kann keine fremden PC-Dateien außerhalb dieses Spielraums verändern oder öffnen.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => updateSandbox({ enabled: !settings.sandbox.enabled })}
                className={`relative inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors ${
                  settings.sandbox.enabled ? 'bg-emerald-500' : 'bg-slate-600'
                }`}
                style={{ width: '52px' }}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    settings.sandbox.enabled ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="space-y-2.5 pt-3 border-t border-[#2a3441] text-xs">
              <label className="flex items-center gap-2.5 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.sandbox.blockOutsideAccess}
                  onChange={(e) => updateSandbox({ blockOutsideAccess: e.target.checked })}
                />
                <span>
                  <strong>Strikte Pfad-Grenze erzwingen:</strong> Ordner außerhalb der Liste im
                  Backend und in der App blockieren.
                </span>
              </label>

              <label className="flex items-center gap-2.5 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.sandbox.autoIncludeSpaceRoots}
                  onChange={(e) => updateSandbox({ autoIncludeSpaceRoots: e.target.checked })}
                />
                <span>
                  Standard-Ordner meiner Bereiche (Spaces) & angelegten Module automatisch als
                  erlaubten Spielraum mit aufnehmen.
                </span>
              </label>

              <label className="flex items-center gap-2.5 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.sandbox.installClaudeHook}
                  onChange={(e) => updateSandbox({ installClaudeHook: e.target.checked })}
                />
                <span>
                  <strong>Echten Claude-CLI PreToolUse Sandbox-Hook aktivieren:</strong> Blockiert{' '}
                  <code>Read/Edit/Write/Bash</code> außerhalb der erlaubten Ordner automatisch in
                  deinem Ollama/Claude-Profil (<code>scripts/sandbox-guard.mjs</code>).
                </span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <button
                type="button"
                onClick={async () => {
                  const res = await api.syncGlobalClaudeSandbox()
                  showNotice(
                    `Sandbox-Guard-Hook synchronisiert (${res.hookedConfigs.length} Claude-Konfiguration(en) geschützt).`
                  )
                }}
                className="rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3.5 py-2 text-xs text-slate-100"
              >
                Sandbox-Hook auch für globales ~/.claude aktivieren
              </button>
            </div>
          </div>

          {/* Explicit Allowed Roots Manager */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white">
              Explizit freigegebene KI-Ordner ({settings.sandbox.allowedRoots.length})
            </h3>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={newSandboxRoot}
                onChange={(e) => setNewSandboxRoot(e.target.value)}
                placeholder={
                  platform === 'darwin'
                    ? '/Users/name/Documents/MeinKIOrdner'
                    : 'C:\\Users\\login\\Nextcloud\\Projekte'
                }
                className="flex-1 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await api.pickFolder(newSandboxRoot || settings.defaultStudyRoot)
                  if (res.path) setNewSandboxRoot(res.path)
                }}
                className="flex items-center gap-1 rounded-xl bg-[#252f3d] hover:bg-[#313e50] px-3 py-2 text-xs text-slate-200"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Wählen
              </button>
              <button
                type="button"
                onClick={async () => {
                  const clean = newSandboxRoot.trim()
                  if (!clean) return
                  const next = Array.from(new Set([...settings.sandbox.allowedRoots, clean]))
                  await updateSandbox({ allowedRoots: next })
                  setNewSandboxRoot('')
                  showNotice('Ordner zur KI-Sandbox hinzugefügt.')
                }}
                className="flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Freigeben
              </button>
            </div>

            <div className="space-y-1.5">
              {settings.sandbox.allowedRoots.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Noch keine manuellen Ordner hinzugefügt (es gelten die unten angezeigten aktiven
                  Bereichs-Ordner).
                </p>
              ) : (
                settings.sandbox.allowedRoots.map((root) => (
                  <div
                    key={root}
                    className="flex items-center justify-between gap-2 rounded-xl bg-[#161b22] border border-[#2a3441] px-3 py-2 text-xs"
                  >
                    <span className="font-mono text-slate-200 truncate">{root}</span>
                    <button
                      type="button"
                      onClick={() =>
                        updateSandbox({
                          allowedRoots: settings.sandbox.allowedRoots.filter((r) => r !== root)
                        })
                      }
                      className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Effective allowed roots summary */}
            <div className="pt-3 border-t border-[#2a3441] space-y-1.5">
              <div className="text-[11px] font-medium text-slate-400">
                Aktuell effektiv erlaubter KI-Spielraum ({effectiveAllowedRoots.length} Ordner):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {effectiveAllowedRoots.map((r) => (
                  <span
                    key={r}
                    className="rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-2 py-1 font-mono text-[11px] text-emerald-200"
                  >
                    {r}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Interactive Path Tester */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Sandbox-Pfad testen</h3>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={testSandboxPath}
                onChange={(e) => setTestSandboxPath(e.target.value)}
                placeholder={
                  platform === 'darwin' ? '/etc/hosts oder /Users/...' : 'C:\\Windows\\System32 oder Projektpfad'
                }
                className="flex-1 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!testSandboxPath.trim()) return
                  const res = await api.checkSandboxPath(testSandboxPath.trim())
                  setTestSandboxResult({ allowed: res.allowed, reason: res.reason })
                }}
                className="rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3.5 py-2 text-xs font-medium text-white"
              >
                Prüfen
              </button>
            </div>
            {testSandboxResult && (
              <div
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                  testSandboxResult.allowed
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                }`}
              >
                {testSandboxResult.allowed ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <XCircle className="h-4 w-4 shrink-0" />
                )}
                <span>{testSandboxResult.reason}</span>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'apps' && (
        <div className="space-y-5">
          {/* Master Card */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                    settings.appLauncher.enabled
                      ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                      : 'bg-slate-600/20 text-slate-400 border border-slate-600/30'
                  }`}
                >
                  <AppWindow className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    App-Whitelist für lokale Sprachbefehle
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5 max-w-xl">
                    Wähle genau aus, welche Programme deine lokale KI per Stimme öffnen darf (z. B.
                    <em> „Öffne Firefox und suche nach …“</em> oder <em>„Öffne Blatt 5 mit Firefox“</em>).
                    Alles andere – und alle System-Shells wie CMD/PowerShell/Terminal – bleibt strikt
                    gesperrt.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => updateAppLauncher({ enabled: !settings.appLauncher.enabled })}
                className={`relative inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors ${
                  settings.appLauncher.enabled ? 'bg-sky-500' : 'bg-slate-600'
                }`}
                style={{ width: '52px' }}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    settings.appLauncher.enabled ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-[#2a3441] text-xs">
              <label className="flex items-center gap-2.5 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.appLauncher.allowOpenFilesInSandbox}
                  onChange={(e) =>
                    updateAppLauncher({ allowOpenFilesInSandbox: e.target.checked })
                  }
                />
                <span>
                  Dateien aus erlaubten Sandbox-Ordnern in freigegebenen Apps öffnen (nur Lesen/Anzeigen, kein Bearbeiten durch lokales Modell)
                </span>
              </label>

              <div className="flex items-center gap-2">
                <span className="text-slate-400">Suchmaschine:</span>
                <select
                  value={settings.appLauncher.searchEngine}
                  onChange={(e) =>
                    updateAppLauncher({ searchEngine: e.target.value as SearchEngineId })
                  }
                  className="rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-1.5 text-xs text-white focus:outline-none"
                >
                  <option value="google">Google</option>
                  <option value="duckduckgo">DuckDuckGo</option>
                  <option value="ecosia">Ecosia</option>
                  <option value="startpage">Startpage</option>
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    await api.rescanInstalledApps()
                    onRefresh()
                    showNotice('Installierte Programme neu gescannt.')
                  }}
                  className="flex items-center gap-1.5 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-1.5 text-xs text-slate-200"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Apps scannen
                </button>
              </div>
            </div>
          </div>

          {appError && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/35 px-4 py-2.5 text-xs text-rose-200">
              {appError}
            </div>
          )}

          {/* Whitelist Table */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                Freigegebene Anwendungen (
                {settings.appLauncher.apps.filter((a) => a.enabled).length} von{' '}
                {settings.appLauncher.apps.length} aktiv)
              </h3>
              <span className="text-[11px] text-slate-400">
                Nur angehakte Apps können gestartet werden
              </span>
            </div>

            {settings.appLauncher.apps.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                Noch keine Apps gefunden. Klicke oben auf „Apps scannen“ oder füge unten eine eigene
                Anwendung hinzu.
              </p>
            ) : (
              <div className="space-y-2">
                {settings.appLauncher.apps.map((app) => (
                  <div
                    key={app.id}
                    className={`flex flex-wrap items-center gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${
                      app.enabled
                        ? 'bg-emerald-500/8 border-emerald-500/30'
                        : 'bg-[#161b22] border-[#2a3441]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={app.enabled}
                      onChange={(e) => {
                        const nextApps = settings.appLauncher.apps.map((a) =>
                          a.id === app.id ? { ...a, enabled: e.target.checked } : a
                        )
                        updateAppLauncher({ apps: nextApps })
                      }}
                      className="h-4 w-4 rounded border-slate-600 bg-[#161b22] text-emerald-500 cursor-pointer"
                    />
                    <div className="flex-1 min-w-[200px]">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-white">{app.name}</span>
                        <span className="rounded-full bg-[#232c38] px-2 py-0.5 text-[10px] text-slate-300">
                          {app.isBrowser ? 'Browser' : app.category}
                        </span>
                        {app.enabled && (
                          <span className="text-[10px] font-medium text-emerald-300">
                            • Freigegeben
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                        {app.executablePath}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {app.enabled && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const res = await api.testLaunchApp(app.name)
                              showNotice(res.message)
                              onRefresh()
                            } catch (e) {
                              setAppError(e instanceof Error ? e.message : String(e))
                            }
                          }}
                          title="Starten testen"
                          className="flex items-center gap-1 rounded-lg bg-[#252f3d] hover:bg-[#313e50] px-2.5 py-1 text-[11px] text-slate-200"
                        >
                          <Play className="h-3 w-3" />
                          Test
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const nextApps = settings.appLauncher.apps.filter((a) => a.id !== app.id)
                          updateAppLauncher({ apps: nextApps })
                        }}
                        title="Aus Liste entfernen"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Add Custom App */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Eigene Anwendung hinzufügen</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <input
                type="text"
                value={customAppName}
                onChange={(e) => setCustomAppName(e.target.value)}
                placeholder="Name (z. B. Blender, Notion, GIMP)"
                className="rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
              />
              <input
                type="text"
                value={customAppAliases}
                onChange={(e) => setCustomAppAliases(e.target.value)}
                placeholder="Sprach-Aliasse (kommagetrennt, optional)"
                className="rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={customAppPath}
                onChange={(e) => setCustomAppPath(e.target.value)}
                placeholder={
                  platform === 'darwin'
                    ? '/Applications/MeineApp.app'
                    : 'C:\\Program Files\\...\\app.exe'
                }
                className="flex-1 min-w-[220px] rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  setAppError(null)
                  try {
                    const res = await api.pickExecutable()
                    if (res.path) {
                      setCustomAppPath(res.path)
                      if (!customAppName.trim()) {
                        const base = res.path.split(/[\\/]/).pop() || ''
                        setCustomAppName(base.replace(/\.(exe|app)$/i, ''))
                      }
                    }
                  } catch (e) {
                    setAppError(e instanceof Error ? e.message : String(e))
                  }
                }}
                className="flex items-center gap-1 rounded-xl bg-[#252f3d] hover:bg-[#313e50] px-3 py-2 text-xs text-slate-200"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Wählen
              </button>
              <select
                value={customAppCategory}
                onChange={(e) => setCustomAppCategory(e.target.value as AllowedAppCategory)}
                className="rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
              >
                <option value="browser">Browser</option>
                <option value="editor">Editor</option>
                <option value="office">Office</option>
                <option value="media">Medien</option>
                <option value="utility">Tool</option>
              </select>
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer px-1">
                <input
                  type="checkbox"
                  checked={customAppIsBrowser}
                  onChange={(e) => setCustomAppIsBrowser(e.target.checked)}
                />
                Browser-Suche
              </label>
              <button
                type="button"
                onClick={async () => {
                  if (!customAppName.trim() || !customAppPath.trim()) return
                  const newApp: AllowedApp = {
                    id: `app-custom-${Date.now()}`,
                    name: customAppName.trim(),
                    executablePath: customAppPath.trim(),
                    aliases: customAppAliases
                      .split(',')
                      .map((s) => s.trim().toLowerCase())
                      .filter(Boolean),
                    category: customAppIsBrowser ? 'browser' : customAppCategory,
                    enabled: true,
                    isBrowser: customAppIsBrowser || customAppCategory === 'browser',
                    detected: false
                  }
                  await updateAppLauncher({
                    apps: [...settings.appLauncher.apps, newApp]
                  })
                  setCustomAppName('')
                  setCustomAppPath('')
                  setCustomAppAliases('')
                  setCustomAppIsBrowser(false)
                  showNotice(`${newApp.name} zur App-Whitelist hinzugefügt.`)
                }}
                className="flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Hinzufügen
              </button>
            </div>
          </div>

          {/* App Launcher Audit Log */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">App-Starter-Protokoll</h3>
              <button
                type="button"
                onClick={async () => {
                  await api.clearAppLaunchLogs()
                  onRefresh()
                }}
                className="flex items-center gap-1 text-xs text-slate-400 hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Leeren
              </button>
            </div>
            <div className="max-h-48 overflow-y-auto rounded-xl bg-[#161b22] border border-[#2a3441] divide-y divide-[#232c38]">
              {appLaunchLogs.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  Noch keine App-Starts protokolliert.
                </div>
              ) : (
                appLaunchLogs.slice(0, 40).map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center gap-3 px-3 py-2 text-[11px] font-mono"
                  >
                    <span className="text-slate-500 shrink-0">
                      {new Date(log.timestamp).toLocaleTimeString('de-DE')}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                        log.allowed
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {log.allowed ? 'OK' : 'BLOCK'}
                    </span>
                    <span className="text-slate-200 shrink-0">{log.appName}</span>
                    <span className="text-slate-400 truncate">{log.detail}</span>
                    <span className="ml-auto text-slate-500 font-sans truncate">{log.reason}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'voice' && (
        <div className="space-y-5">
          {/* Gaming / Cloud-Voice Mode Card */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                  settings.voice.gamingMode
                    ? 'bg-violet-500/20 border-violet-400/50 text-violet-300'
                    : 'bg-[#161b22] border-[#2d3746] text-slate-400'
                }`}
              >
                <Gamepad2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">
                  Gaming- / Cloud-Sprachmodus (0 % GPU-Last)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 max-w-2xl">
                  Aktiviert <strong>sofort Cloud-Sprache statt lokalem Modell</strong> – selbst wenn
                  dein Desktop-PC läuft! Stoppt Ollama sofort, entlädt lokales Whisper aus dem VRAM
                  und routet alle Sprachbefehle über dein Cloud-Sprachgehirn (auch per 1-Klick in
                  der Topbar oder Sprachbefehl <em>„Gaming-Modus an“</em> schaltbar).
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                const next = !settings.voice.gamingMode
                await api.setGamingMode(next)
                if (next) onUnloadWhisper()
                onRefresh()
                showNotice(
                  next
                    ? 'Gaming-Modus AN: GPU/VRAM frei, Sprache nutzt Cloud.'
                    : 'Gaming-Modus AUS: Standard-Sprachprofil aktiv.'
                )
              }}
              className={`relative inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors ${
                settings.voice.gamingMode ? 'bg-violet-500' : 'bg-slate-600'
              }`}
              style={{ width: '52px' }}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  settings.voice.gamingMode ? 'translate-x-6' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Smart AI Voice Brain Card */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 border border-violet-400/30 text-violet-300">
                  <Brain className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    Smartes KI-Sprachgehirn (Lokal ↔ Cloud Kaskade)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5 max-w-xl">
                    Auf deinem PC läuft standardmäßig lokales Ollama – auf dem Laptop, im
                    Gaming-Modus oder wenn Ollama aus ist, übernimmt nahtlos dein Cloud-Sprachgehirn.
                    <em> (Wird lokal pro Gerät in <code>device-profile.json</code> gespeichert!)</em>
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  updateVoice({ smartRouterEnabled: !settings.voice.smartRouterEnabled })
                }
                className={`relative inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors ${
                  settings.voice.smartRouterEnabled ? 'bg-violet-500' : 'bg-slate-600'
                }`}
                style={{ width: '52px' }}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    settings.voice.smartRouterEnabled ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {settings.voice.smartRouterEnabled && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-[#2a3441] text-xs">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Primäre Engine</label>
                  <select
                    value={settings.voice.routerProvider}
                    onChange={(e) =>
                      updateVoice({ routerProvider: e.target.value as VoiceRouterProvider })
                    }
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                  >
                    <option value="auto">Auto-Kaskade (PC: Ollama → Cloud; Laptop/Gaming: Cloud)</option>
                    <option value="ollama">Nur lokales Ollama (On-Demand, 0 €)</option>
                    <option value="gemini">Cloud: Google Gemini Flash (sehr schnell)</option>
                    <option value="openai_compatible">Cloud: OpenAI / Groq / Custom API</option>
                    <option value="claude_cli">Cloud: Claude CLI Abo (0 € extra API-Key)</option>
                    <option value="heuristic">Nur lokaler Smart-Parser (0 ms, ohne LLM)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Lokales Ollama-Modell</label>
                  <input
                    type="text"
                    value={settings.voice.routerModel}
                    onChange={(e) => updateVoice({ routerModel: e.target.value })}
                    placeholder="qwen3.5:9b"
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 font-mono text-xs text-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Cloud-Sprachgehirn (für Gaming / Laptop / Fallback)
                  </label>
                  <select
                    value={settings.voice.cloudRouterProvider || 'gemini'}
                    onChange={(e) => {
                      const nextProv = e.target.value as 'gemini' | 'openai_compatible' | 'claude_cli'
                      const defaultModel =
                        nextProv === 'claude_cli'
                          ? 'haiku'
                          : nextProv === 'openai_compatible'
                            ? 'gpt-4o-mini'
                            : 'gemini-2.5-flash-lite'
                      updateVoice({
                        cloudRouterProvider: nextProv,
                        cloudRouterModel: defaultModel
                      })
                    }}
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                  >
                    <option value="gemini">Google Gemini Flash (API-Key)</option>
                    <option value="claude_cli">Claude CLI Abo (headless, kein Extra-Key)</option>
                    <option value="openai_compatible">OpenAI / Groq / OpenRouter API</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Cloud-Modell</label>
                  <input
                    type="text"
                    value={settings.voice.cloudRouterModel || ''}
                    onChange={(e) => updateVoice({ cloudRouterModel: e.target.value })}
                    placeholder={
                      settings.voice.cloudRouterProvider === 'claude_cli'
                        ? 'haiku'
                        : settings.voice.cloudRouterProvider === 'openai_compatible'
                          ? 'gpt-4o-mini'
                          : 'gemini-2.5-flash-lite'
                    }
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 font-mono text-xs text-white focus:outline-none"
                  />
                </div>

                {(settings.voice.routerProvider === 'openai_compatible' ||
                  settings.voice.cloudRouterProvider === 'openai_compatible') && (
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">OpenAI-kompatible API-URL</label>
                    <input
                      type="text"
                      value={settings.voice.routerEndpoint}
                      onChange={(e) => updateVoice({ routerEndpoint: e.target.value })}
                      placeholder="https://api.openai.com/v1"
                      className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 font-mono text-xs text-white focus:outline-none"
                    />
                  </div>
                )}

                {settings.voice.cloudRouterProvider !== 'claude_cli' && (
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      Cloud API-Key (lokal in device-profile.json, nicht in Git)
                    </label>
                    <input
                      type="password"
                      value={settings.voice.routerApiKey}
                      onChange={(e) => updateVoice({ routerApiKey: e.target.value })}
                      placeholder="AIza… / sk-…"
                      className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 font-mono text-xs text-white focus:outline-none"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Cloud Escalation Settings */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-[#2a3441] text-xs">
              <label className="flex items-start gap-2.5 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={settings.voice.autoSubmitCloudEscalation ?? true}
                  onChange={(e) =>
                    updateVoice({ autoSubmitCloudEscalation: e.target.checked })
                  }
                />
                <span>
                  <strong>Automatische Cloud-Weiterleitung:</strong> Wissensfragen, Internet-Recherchen
                  und Datei-Bearbeitungen 1:1 ins T3-Code-Chatfenster eintragen, sofort dorthin
                  wechseln und absenden.
                </span>
              </label>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Bevorzugtes Cloud-Modell in T3 Code (optional)
                </label>
                <input
                  type="text"
                  value={settings.voice.preferredCloudModel || ''}
                  onChange={(e) => updateVoice({ preferredCloudModel: e.target.value })}
                  placeholder="z. B. Claude, Sonnet, Gemini, Codex (leer = aktuelles Modell)"
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>
          </div>
          {/* STT Engine Card */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Spracheingabe & Diktieren (STT)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Funktioniert überall: per Mikrofon-Icon in Aufgaben/Anki, in der Hub-Leiste, oben
                  im Chat und per Shortcut <code className="text-sky-300">Alt+Space</code>.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => updateVoice({ sttEngine: 'webspeech' })}
                className={`rounded-xl border p-4 text-left transition-all ${
                  settings.voice.sttEngine === 'webspeech'
                    ? 'bg-sky-500/10 border-sky-400/60 ring-1 ring-sky-400/30'
                    : 'bg-[#161b22] border-[#2a3441] hover:border-[#3b495e]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Mic className="h-4 w-4 text-sky-400" />
                  Sofort-Diktat (Live-Streaming)
                </div>
                <p className="mt-1.5 text-[11px] text-slate-400">
                  Sofort einsatzbereit ohne Modell-Download, zeigt gesprochenen Text live beim Reden.
                </p>
              </button>

              <button
                type="button"
                onClick={() => updateVoice({ sttEngine: 'whisper_local' })}
                className={`rounded-xl border p-4 text-left transition-all ${
                  settings.voice.sttEngine === 'whisper_local'
                    ? 'bg-sky-500/10 border-sky-400/60 ring-1 ring-sky-400/30'
                    : 'bg-[#161b22] border-[#2a3441] hover:border-[#3b495e]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Cpu className="h-4 w-4 text-emerald-400" />
                  100 % Lokales Whisper (RTX 5060 Ti WebGPU)
                </div>
                <p className="mt-1.5 text-[11px] text-slate-400">
                  Läuft komplett lokal auf deiner GPU (mit CPU-Fallback) – perfekt für Offline-Betrieb &
                  Wakeword.
                </p>
              </button>
            </div>

            {settings.voice.sttEngine === 'whisper_local' && (
              <div className="rounded-xl bg-[#161b22] border border-[#2a3441] p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <label className="block text-[11px] text-slate-400 mb-1">Whisper-Modell</label>
                    <select
                      value={settings.voice.whisperModel}
                      onChange={(e) => updateVoice({ whisperModel: e.target.value })}
                      className="w-full rounded-lg bg-[#1d242e] border border-[#2d3746] px-2.5 py-1.5 text-xs text-white focus:outline-none"
                    >
                      <option value="onnx-community/whisper-small">whisper-small (schnell, sehr gut für Deutsch)</option>
                      <option value="onnx-community/whisper-base">whisper-base (sehr leicht)</option>
                      <option value="onnx-community/whisper-large-v3-turbo">whisper-large-v3-turbo (höchste Qualität, RTX GPU)</option>
                    </select>
                  </div>
                  <div className="flex items-end gap-2 pt-4">
                    <button
                      type="button"
                      onClick={onLoadWhisper}
                      disabled={whisperState.status === 'loading'}
                      className="rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-3.5 py-1.5 text-xs font-medium text-white"
                    >
                      {whisperState.status === 'ready' ? 'Neu laden' : 'In GPU laden'}
                    </button>
                    {whisperState.status === 'ready' && (
                      <button
                        type="button"
                        onClick={onUnloadWhisper}
                        className="rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-1.5 text-xs text-slate-200"
                      >
                        VRAM freigeben (Gaming)
                      </button>
                    )}
                  </div>
                </div>
                <div className="text-[11px] text-slate-400 flex items-center justify-between">
                  <span>Status: {whisperState.message}</span>
                  {typeof whisperState.progress === 'number' && (
                    <span className="text-sky-300">{Math.round(whisperState.progress)} %</span>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#2a3441] text-xs">
              <label className="flex items-center gap-2.5 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.voice.autoSubmitVoicePrompt}
                  onChange={(e) => updateVoice({ autoSubmitVoicePrompt: e.target.checked })}
                />
                Gesprochene Prompts automatisch im T3-Code-Chat absenden
              </label>

              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.voice.wakewordEnabled}
                    onChange={(e) => updateVoice({ wakewordEnabled: e.target.checked })}
                  />
                  Wakeword aktiv:
                </label>
                <input
                  type="text"
                  value={settings.voice.wakeword}
                  onChange={(e) => updateVoice({ wakeword: e.target.value })}
                  className="w-28 rounded-lg bg-[#161b22] border border-[#2d3746] px-2 py-1 text-xs text-white focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* TTS Card */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Volume2 className="h-5 w-5 text-sky-400" />
                <h2 className="text-base font-semibold text-white">Sprachausgabe & Vorlesen (TTS)</h2>
              </div>
              <button
                type="button"
                onClick={() =>
                  speakText(
                    'Hallo Calvin! Deine KI-App ist sprachbereit. Du kannst jetzt zwischen Lernapp und Projekten wechseln oder Aufgaben diktieren.',
                    settings.voice,
                    api.getToken(),
                    true
                  )
                }
                className="rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-1.5 text-xs text-slate-100"
              >
                Stimme testen
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <label className="flex items-center gap-2.5 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.voice.ttsEnabled}
                  onChange={(e) => updateVoice({ ttsEnabled: e.target.checked })}
                />
                Sprachausgabe / Bestätigungen aktivieren
              </label>
              <label className="flex items-center gap-2.5 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.voice.ttsAutoReadAnki}
                  onChange={(e) => updateVoice({ ttsAutoReadAnki: e.target.checked })}
                />
                Anki-Karten im Lernmodus automatisch vorlesen
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Stimme (Natural / System)</label>
                <select
                  value={settings.voice.ttsVoiceName}
                  onChange={(e) => updateVoice({ ttsVoiceName: e.target.value })}
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
                >
                  <option value="">Automatisch (beste Natural-Stimme Deutsch)</option>
                  {[...availableVoices]
                    .sort((a, b) => {
                      const score = (v: SpeechSynthesisVoice) => {
                        const isDe = v.lang.toLowerCase().startsWith('de')
                        const isNat = /natural|neural/i.test(v.name)
                        if (isDe && isNat) return 0
                        if (isDe) return 1
                        if (isNat) return 2
                        return 3
                      }
                      return score(a) - score(b) || a.name.localeCompare(b.name, 'de')
                    })
                    .map((v) => (
                      <option key={`${v.name}-${v.lang}`} value={v.name}>
                        {/natural|neural/i.test(v.name) && v.lang.toLowerCase().startsWith('de')
                          ? `★ ${v.name} (${v.lang})`
                          : `${v.name} (${v.lang})`}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Sprechgeschwindigkeit ({settings.voice.ttsRate.toFixed(2)}×)
                </label>
                <input
                  type="range"
                  min={0.7}
                  max={1.6}
                  step={0.05}
                  value={settings.voice.ttsRate}
                  onChange={(e) => updateVoice({ ttsRate: Number(e.target.value) })}
                  className="w-full mt-2"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Optional: Lokaler Piper-TTS Server URL
                </label>
                <input
                  type="text"
                  value={settings.voice.piperUrl}
                  onChange={(e) => updateVoice({ piperUrl: e.target.value })}
                  placeholder="http://127.0.0.1:5000"
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Voice commands cheat sheet */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-2.5">
            <h3 className="text-sm font-semibold text-white">Beispiele für natürliche Sprachsteuerung</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs text-slate-300">
              <div>• <code>„Öffne Firefox und suche nach Laplace Transformation“</code></div>
              <div>• <code>„Öffne bitte Blatt 5 mit Firefox“</code> / <code>„Starte Obsidian“</code></div>
              <div>• <code>„Gehe raus aus Embedded Systems und gehe in Projekte“</code></div>
              <div>• <code>„Was steht an? Sag mir meine Todos“</code></div>
              <div>• <code>„Füge Hafermilch zur Einkaufsliste hinzu“</code></div>
              <div>• <code>„Erinnere mich jeden Monatsende an die Miete“</code></div>
              <div>• <code>„Starte Anki“</code> → <code>„Antwort zeigen“</code>, <code>„Gut“</code>, <code>„Nochmal“</code></div>
              <div>• <strong>Wissensfragen &amp; Datei-Edits</strong> → gehen 1:1 ins T3-Code-Cloud-Fenster &amp; werden direkt abgeschickt!</div>
            </div>
          </div>
        </div>
      )}

      {tab === 'personal_os' && (
        <div className="space-y-5">
          {/* Device Profile (stored locally per machine!) */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300">
                <Laptop className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-white">
                  Geräte-Profil (lokal in <code>device-profile.json</code>)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 max-w-2xl">
                  Gerätespezifische Einstellungen (GPU vs. Laptop, App-Whitelist, Sandbox-Pfade,
                  lokale/Cloud-Sprach-Engine) werden lokal auf diesem Gerät gespeichert – damit
                  synchronisieren sich PC und MacBook über Nextcloud konfliktfrei.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Gerätename</label>
                <input
                  type="text"
                  value={settings.personalOs.deviceName}
                  onChange={(e) => updatePersonalOs({ deviceName: e.target.value })}
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Geräte-Rolle (steuert Auto-Kaskade)</label>
                <select
                  value={settings.personalOs.deviceRole}
                  onChange={(e) =>
                    updatePersonalOs({
                      deviceRole: e.target.value as PersonalOsConfig['deviceRole']
                    })
                  }
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
                >
                  <option value="desktop_gpu">Desktop-PC mit GPU (nutzt lokal Ollama + Cloud bei Gaming)</option>
                  <option value="laptop">Laptop / MacBook (bevorzugt direkt Cloud für Sprache)</option>
                  <option value="homeserver">Homeserver (Headless / Handy-Zentrale)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Calendar Feeds (Nextcloud / Google .ics) */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-white">
                Kalender-Feeds (Nextcloud / Google iCal `.ics`)
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Füge die private <code>.ics</code>-Adresse aus deinem Nextcloud- oder Google-Kalender
              hinzu – dann kennt dein Morgen-Briefing und Sprachassistent automatisch deine Termine
              (<em>„Guten Morgen“</em>, <em>„Was steht heute im Kalender?“</em>).
            </p>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={newCalName}
                onChange={(e) => setNewCalName(e.target.value)}
                placeholder="Name (z. B. Studium, Privat)"
                className="w-44 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
              />
              <input
                type="url"
                value={newCalUrl}
                onChange={(e) => setNewCalUrl(e.target.value)}
                placeholder="https://nextcloud.../remote.php/dav/public-calendars/...?export"
                className="flex-1 min-w-[220px] rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newCalName.trim() || !newCalUrl.trim()) return
                  const feed: CalendarFeedConfig = {
                    id: `cal-${Date.now()}`,
                    name: newCalName.trim(),
                    url: newCalUrl.trim(),
                    color: '#38bdf8',
                    enabled: true
                  }
                  await updatePersonalOs({
                    calendarFeeds: [...settings.personalOs.calendarFeeds, feed]
                  })
                  setNewCalName('')
                  setNewCalUrl('')
                  showNotice('Kalender-Feed gespeichert.')
                }}
                className="flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Hinzufügen
              </button>
            </div>

            <div className="space-y-1.5">
              {settings.personalOs.calendarFeeds.length === 0 ? (
                <p className="text-xs text-slate-500">Noch kein Kalender-Feed eingebunden.</p>
              ) : (
                settings.personalOs.calendarFeeds.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center gap-2.5 rounded-xl bg-[#161b22] border border-[#2a3441] px-3 py-2 text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={f.enabled}
                      onChange={(e) =>
                        updatePersonalOs({
                          calendarFeeds: settings.personalOs.calendarFeeds.map((x) =>
                            x.id === f.id ? { ...x, enabled: e.target.checked } : x
                          )
                        })
                      }
                    />
                    <span className="font-medium text-white shrink-0">{f.name}</span>
                    <span className="flex-1 font-mono text-[11px] text-slate-500 truncate">
                      {f.url}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updatePersonalOs({
                          calendarFeeds: settings.personalOs.calendarFeeds.filter((x) => x.id !== f.id)
                        })
                      }
                      className="rounded p-1 text-slate-500 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Homeserver / Home Assistant Webhooks */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                Homeserver / Home Assistant Webhooks (Whitelist)
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Erlaubte lokale Webhooks, die du per Sprache (z. B. <em>„Fokus-Licht an“</em>) oder
              in Routinen auslösen kannst.
            </p>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                value={newHookName}
                onChange={(e) => setNewHookName(e.target.value)}
                placeholder="Name (z. B. Fokus-Licht)"
                className="w-40 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
              />
              <input
                type="text"
                value={newHookAliases}
                onChange={(e) => setNewHookAliases(e.target.value)}
                placeholder="Sprach-Aliasse (z. B. licht an)"
                className="w-44 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
              />
              <input
                type="url"
                value={newHookUrl}
                onChange={(e) => setNewHookUrl(e.target.value)}
                placeholder="http://homeassistant.local:8123/api/webhook/..."
                className="flex-1 min-w-[200px] rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newHookName.trim() || !newHookUrl.trim()) return
                  const hook: AllowedWebhook = {
                    id: `hook-${Date.now()}`,
                    name: newHookName.trim(),
                    url: newHookUrl.trim(),
                    method: 'POST',
                    aliases: newHookAliases
                      .split(',')
                      .map((s) => s.trim().toLowerCase())
                      .filter(Boolean),
                    enabled: true
                  }
                  await updatePersonalOs({
                    webhooks: [...settings.personalOs.webhooks, hook]
                  })
                  setNewHookName('')
                  setNewHookAliases('')
                  setNewHookUrl('')
                  showNotice('Webhook hinzugefügt.')
                }}
                className="flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                Hinzufügen
              </button>
            </div>

            <div className="space-y-1.5">
              {settings.personalOs.webhooks.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center gap-2.5 rounded-xl bg-[#161b22] border border-[#2a3441] px-3 py-2 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={w.enabled}
                    onChange={(e) =>
                      updatePersonalOs({
                        webhooks: settings.personalOs.webhooks.map((x) =>
                          x.id === w.id ? { ...x, enabled: e.target.checked } : x
                        )
                      })
                    }
                  />
                  <span className="font-medium text-white shrink-0">{w.name}</span>
                  <span className="flex-1 font-mono text-[11px] text-slate-500 truncate">{w.url}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api.triggerWebhook(w.id)
                      showNotice(res.message)
                    }}
                    className="rounded-lg bg-[#252f3d] hover:bg-[#313e50] px-2 py-1 text-[11px] text-slate-200"
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updatePersonalOs({
                        webhooks: settings.personalOs.webhooks.filter((x) => x.id !== w.id)
                      })
                    }
                    className="rounded p-1 text-slate-500 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* OS-Wide Voice Trigger Info */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-white">
              <Cloud className="h-4 w-4 text-violet-400" />
              <span>OS-weiter Sprach-Auslöser (StreamDeck / Makrotaste / Kurzbefehl)</span>
            </div>
            <p className="text-slate-400">
              Mit diesem lokalen Aufruf kannst du die Spracheingabe auch aus jedem Spiel oder anderen
              Fenster heraus auslösen:
            </p>
            <code className="block rounded-xl bg-[#161b22] border border-[#2a3441] px-3 py-2 font-mono text-[11px] text-sky-300 break-all">
              POST http://127.0.0.1:4330/api/voice/trigger?token={api.getToken()}
            </code>
          </div>
        </div>
      )}

      {tab === 'storage' && (
        <div className="space-y-5">
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Alle Speicherorte frei konfigurieren ({platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : 'Linux'})
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 max-w-2xl">
                  Du kannst jeden Speicherort frei wählen – z. B. App-Daten & Anki direkt in deinen
                  <strong> Nextcloud-Ordner</strong> legen, damit Windows-PC und Mac automatisch
                  denselben Stand haben.
                </p>
              </div>
            </div>

            <div className="space-y-3.5">
              {[
                {
                  label: 'App-Daten (Bereiche, Module/Projekte, Aufgaben, Einstellungen → state.json)',
                  hint: 'Tipp: Kann direkt in einen Nextcloud-Ordner gelegt werden (PC ↔ Mac Sync).',
                  value: dataDir,
                  setter: setDataDir
                },
                {
                  label: 'Anki-Speicherort (anki-cards.json & anki-reviews.json)',
                  hint: 'Tipp: Getrennt konfigurierbar – z. B. ebenfalls in Nextcloud oder eigenem Lernordner.',
                  value: ankiStorageDir,
                  setter: setAnkiStorageDir
                },
                {
                  label: 'T3 Code Datenordner (Threads, SQLite-Datenbank, Provider-Instanzen)',
                  hint: 'Empfehlung: Lokal auf diesem Gerät belassen (SQLite mag kein Cloud-Dateisync).',
                  value: storageT3BaseDir,
                  setter: setStorageT3BaseDir
                },
                {
                  label: 'Lokale Ollama-Claude-Config (settings.json für Ollama Lokal)',
                  hint: 'Wird als CLAUDE_CONFIG_DIR für deine lokale Ollama-Instanz in T3 Code verwendet.',
                  value: ollamaConfigDir,
                  setter: setOllamaConfigDir
                }
              ].map((row) => (
                <div key={row.label} className="rounded-xl bg-[#161b22] border border-[#2a3441] p-3.5 space-y-1.5">
                  <label className="block text-xs font-medium text-slate-200">{row.label}</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={row.value}
                      onChange={(e) => row.setter(e.target.value)}
                      className="flex-1 rounded-lg bg-[#1d242e] border border-[#2d3746] px-3 py-1.5 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await api.pickFolder(row.value)
                        if (res.path) row.setter(res.path)
                      }}
                      className="flex items-center gap-1 rounded-lg bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-1.5 text-xs text-slate-200"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
                      Wählen
                    </button>
                    <button
                      type="button"
                      onClick={() => api.openPath(row.value).catch(() => {})}
                      title="Ordner im Explorer/Finder öffnen"
                      className="rounded-lg bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-2.5 py-1.5 text-xs text-slate-300"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">{row.hint}</p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#2a3441]">
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true)
                  try {
                    const res = await api.updateStoragePaths(
                      {
                        dataDir,
                        ankiStorageDir,
                        t3BaseDir: storageT3BaseDir,
                        ollamaConfigDir
                      },
                      'use_target'
                    )
                    onRefresh()
                    showNotice(
                      res.t3Restarted
                        ? 'Speicherorte umgestellt, vorhandene Daten geladen & T3 Code neu gestartet.'
                        : 'Speicherorte umgestellt und vorhandene Daten aus dem Zielordner geladen.'
                    )
                  } finally {
                    setSaving(false)
                  }
                }}
                className="rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-4 py-2 text-xs font-medium text-slate-100"
              >
                Übernehmen & dortige Daten laden (z. B. Nextcloud)
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setSaving(true)
                  try {
                    const res = await api.updateStoragePaths(
                      {
                        dataDir,
                        ankiStorageDir,
                        t3BaseDir: storageT3BaseDir,
                        ollamaConfigDir
                      },
                      'copy_existing'
                    )
                    onRefresh()
                    showNotice(
                      res.t3Restarted
                        ? 'Speicherorte geändert, Daten kopiert & T3 Code neu gestartet.'
                        : 'Speicherorte geändert und aktuelle Daten in die neuen Ordner gespeichert.'
                    )
                  } finally {
                    setSaving(false)
                  }
                }}
                className="rounded-xl bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-semibold text-white"
              >
                Übernehmen & aktuelle Daten kopieren
              </button>
            </div>
          </div>

          {/* Per-Space default root paths */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Standard-Ordnerpfade pro Bereich</h3>
            <div className="space-y-2.5">
              {spaces.map((sp) => (
                <div
                  key={sp.id}
                  className="flex flex-wrap items-center gap-2 rounded-xl bg-[#161b22] border border-[#2a3441] p-3"
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: sp.color }}
                  />
                  <span className="text-xs font-semibold text-white w-32 truncate">{sp.name}</span>
                  <span className="flex-1 min-w-[200px] font-mono text-[11px] text-slate-300 truncate">
                    {sp.defaultRootPath || 'Nicht gesetzt'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api.pickFolder(sp.defaultRootPath || undefined)
                      if (res.path) {
                        await api.updateSpace(sp.id, { defaultRootPath: res.path })
                        onRefresh()
                        showNotice(`Standardpfad für „${sp.name}“ aktualisiert.`)
                      }
                    }}
                    className="flex items-center gap-1 rounded-lg bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-2.5 py-1 text-xs text-slate-200"
                  >
                    <FolderOpen className="h-3 w-3 text-sky-400" />
                    Wählen
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 't3' && (
        <div className="space-y-5">
          {/* Central Proxmox / Remote vs Local Mode Card */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <Server className="h-4 w-4 text-sky-400" />
                  T3 Code Server-Standort (Lokal vs. Proxmox LXC)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5 max-w-2xl">
                  Betreibe T3 Code lokal auf diesem Gerät oder verbinde dich mit einer zentralen
                  T3-Code-Instanz auf deinem Proxmox-Server. Im Zentral-Modus sind alle Chats &amp;
                  Threads live zwischen PC, Laptop und Smartphone gespiegelt (ohne SQLite-Konflikte).
                </p>
              </div>
              <span className="rounded-lg bg-slate-800/80 border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300">
                Gerätelokal gespeichert (device-profile.json)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setT3Mode('local')}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  t3Mode === 'local'
                    ? 'bg-sky-500/10 border-sky-400/60 ring-1 ring-sky-400/30'
                    : 'bg-[#161b22] border-[#2a3441] hover:border-[#3b495e]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Laptop className={`h-4 w-4 ${t3Mode === 'local' ? 'text-sky-400' : 'text-slate-400'}`} />
                  Lokal (dieser Rechner)
                </div>
                <p className="mt-1 text-[11px] text-slate-400 leading-relaxed">
                  Startet den lokal installierten T3 Code Server direkt auf diesem PC/Laptop.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setT3Mode('remote')}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  t3Mode === 'remote'
                    ? 'bg-sky-500/10 border-sky-400/60 ring-1 ring-sky-400/30'
                    : 'bg-[#161b22] border-[#2a3441] hover:border-[#3b495e]'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Server className={`h-4 w-4 ${t3Mode === 'remote' ? 'text-sky-400' : 'text-slate-400'}`} />
                  Zentraler Server (Proxmox LXC / Remote)
                </div>
                <p className="mt-1 text-[11px] text-slate-400 leading-relaxed">
                  Alle Chats laufen zentral im Proxmox-Container (über LAN oder Tailscale) und sind
                  auf jedem Gerät sofort live synchron.
                </p>
              </button>
            </div>

            {t3Mode === 'remote' && (
              <div className="space-y-4 pt-2 border-t border-[#2a3441]">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      Zentrale T3 Code Server URL *
                    </label>
                    <input
                      type="text"
                      value={t3RemoteUrl}
                      onChange={(e) => setT3RemoteUrl(e.target.value)}
                      placeholder="http://192.168.178.50:4331 oder https://t3.tailnet.ts.net"
                      className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Wird vom lokalen KI-Hub Reverse-Proxy 1:1 (inkl. WebSockets &amp; Sidebar-Steuerung) weitergeleitet.
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1">
                      KI-Hub Bridge URL auf Proxmox (empfohlen)
                    </label>
                    <input
                      type="text"
                      value={t3RemoteHubUrl}
                      onChange={(e) => setT3RemoteHubUrl(e.target.value)}
                      placeholder="http://192.168.178.50:4330"
                      className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Ermöglicht automatische Thread-Liste, Projekt-Anlage &amp; Auto-Pairing aus dem Container.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">
                    Bridge Token (aus <span className="font-mono">proxmox-install.sh</span>)
                  </label>
                  <input
                    type="password"
                    value={t3RemoteHubToken}
                    onChange={(e) => setT3RemoteHubToken(e.target.value)}
                    placeholder="LERNAPP_STATIC_TOKEN aus dem Proxmox-Container"
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>

                {/* Path Mapping Editor */}
                <div className="rounded-xl bg-[#161b22] border border-[#2a3441] p-3.5 space-y-3">
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Pfad-Mapping (Lokaler Rechner ↔ Proxmox LXC)
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Übersetzt deine lokalen Nextcloud-/Projekt-Ordner automatisch auf den passenden Pfad im Linux-Container
                      (z. B. <span className="font-mono text-slate-300">C:\Users\login\Nextcloud</span> →{' '}
                      <span className="font-mono text-slate-300">/srv/nextcloud</span>).
                    </p>
                  </div>

                  {pathMappings.length > 0 && (
                    <div className="space-y-1.5">
                      {pathMappings.map((rule, idx) => (
                        <div
                          key={`${rule.localPrefix}-${rule.remotePrefix}-${idx}`}
                          className="flex flex-wrap items-center gap-2 rounded-lg bg-[#1d242e] border border-[#2a3441] px-2.5 py-1.5 text-xs"
                        >
                          <span className="font-mono text-sky-300 truncate max-w-[42%]" title={rule.localPrefix}>
                            {rule.localPrefix}
                          </span>
                          <span className="text-slate-500">→</span>
                          <span className="font-mono text-emerald-300 truncate flex-1" title={rule.remotePrefix}>
                            {rule.remotePrefix}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setPathMappings((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-slate-400 hover:text-rose-400 p-1"
                            title="Mapping entfernen"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex-1 min-w-[180px] flex gap-1.5">
                      <input
                        type="text"
                        value={newLocalPrefix}
                        onChange={(e) => setNewLocalPrefix(e.target.value)}
                        placeholder={platform === 'win32' ? 'C:\\Users\\login\\Nextcloud' : '/Users/name/Nextcloud'}
                        className="flex-1 rounded-lg bg-[#1d242e] border border-[#2d3746] px-2.5 py-1.5 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await api.pickFolder(newLocalPrefix || undefined)
                          if (res.path) setNewLocalPrefix(res.path)
                        }}
                        className="rounded-lg bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-2 py-1.5 text-xs text-slate-200"
                        title="Lokalen Ordner wählen"
                      >
                        <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
                      </button>
                    </div>
                    <span className="text-slate-500 text-xs">→</span>
                    <input
                      type="text"
                      value={newRemotePrefix}
                      onChange={(e) => setNewRemotePrefix(e.target.value)}
                      placeholder="/srv/nextcloud"
                      className="flex-1 min-w-[160px] rounded-lg bg-[#1d242e] border border-[#2d3746] px-2.5 py-1.5 text-xs font-mono text-white focus:border-sky-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const lp = newLocalPrefix.trim()
                        const rp = newRemotePrefix.trim()
                        if (!lp || !rp) return
                        setPathMappings((prev) => [...prev, { localPrefix: lp, remotePrefix: rp }])
                        setNewLocalPrefix('')
                      }}
                      className="flex items-center gap-1 rounded-lg bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <Plus className="h-3.5 w-3.5 text-sky-400" />
                      Hinzufügen
                    </button>
                  </div>
                </div>

                {remoteTestResult && (
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-1 ${
                      remoteTestResult.ok
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
                        : 'bg-rose-500/15 border-rose-500/30 text-rose-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-medium">
                      {remoteTestResult.ok ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="h-4 w-4 text-rose-400 shrink-0" />
                      )}
                      {remoteTestResult.ok
                        ? `T3 Server erreichbar (HTTP ${remoteTestResult.status ?? 200}, ${remoteTestResult.latencyMs} ms)`
                        : `T3 Server nicht erreichbar: ${remoteTestResult.error || 'Verbindungsfehler'}`}
                    </div>
                    {typeof remoteTestResult.hubOk === 'boolean' && (
                      <div className="pl-6 text-[11px]">
                        KI-Hub Bridge:{' '}
                        {remoteTestResult.hubOk
                          ? 'Verbunden & authentifiziert ✓'
                          : `Fehler: ${remoteTestResult.hubError || 'nicht erreichbar'}`}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#2a3441]">
              {t3Mode === 'remote' && (
                <button
                  type="button"
                  disabled={testingRemote || !t3RemoteUrl.trim()}
                  onClick={async () => {
                    setTestingRemote(true)
                    setRemoteTestResult(null)
                    try {
                      const res = await api.testRemoteT3(
                        t3RemoteUrl.trim(),
                        t3RemoteHubUrl.trim() || undefined,
                        t3RemoteHubToken.trim() || undefined
                      )
                      setRemoteTestResult(res)
                    } catch (err) {
                      setRemoteTestResult({
                        ok: false,
                        latencyMs: 0,
                        error: err instanceof Error ? err.message : String(err)
                      })
                    } finally {
                      setTestingRemote(false)
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3.5 py-2 text-xs font-medium text-slate-200 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${testingRemote ? 'animate-spin' : ''}`} />
                  Verbindung testen
                </button>
              )}

              <button
                type="button"
                disabled={saving || (t3Mode === 'remote' && !t3RemoteUrl.trim())}
                onClick={async () => {
                  setSaving(true)
                  try {
                    await api.updateSettings({
                      t3Mode,
                      t3RemoteUrl: t3RemoteUrl.trim(),
                      t3RemoteHubUrl: t3RemoteHubUrl.trim(),
                      t3RemoteHubToken: t3RemoteHubToken.trim(),
                      pathMappings
                    })
                    onRefresh()
                    showNotice(
                      t3Mode === 'remote'
                        ? 'Zentraler Proxmox T3 Server gespeichert und verbunden.'
                        : 'Auf lokalen T3 Code Server umgestellt.'
                    )
                  } finally {
                    setSaving(false)
                  }
                }}
                className="rounded-xl bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {t3Mode === 'remote'
                  ? 'Remote-Konfiguration speichern & verbinden'
                  : 'Lokal-Modus speichern'}
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  1:1 T3 Code Engine (Provider, CLI-Login & Modelle)
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Die Lernapp nutzt deinen offiziell installierten T3-Code-Server 1:1. Alle Provider
                  (Claude Code CLI, Codex CLI, Antigravity, Custom ACP, Ollama usw.) werden exakt wie
                  in T3 Code verwaltet.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenT3Settings}
                className="flex items-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 px-4 py-2.5 text-xs font-semibold text-white"
              >
                <ExternalLink className="h-4 w-4" />
                T3 Code Provider-Einstellungen öffnen
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-[#161b22] border border-[#2a3441] p-3">
                <div className="text-slate-400">Server-Status</div>
                <div className="mt-1 font-semibold flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      t3Status.ready ? 'bg-emerald-400' : t3Status.running ? 'bg-amber-400 animate-pulse' : 'bg-rose-400'
                    }`}
                  />
                  <span className="text-white">
                    {t3Status.ready ? 'Bereit' : t3Status.running ? 'Startet…' : 'Gestoppt'}
                  </span>
                </div>
              </div>
              <div className="rounded-xl bg-[#161b22] border border-[#2a3441] p-3">
                <div className="text-slate-400">Lokaler T3-Proxy</div>
                <div className="mt-1 font-mono text-sky-300 truncate">{t3Status.proxyUrl}</div>
              </div>
              <div className="rounded-xl bg-[#161b22] border border-[#2a3441] p-3">
                <div className="text-slate-400">
                  {settings.t3Mode === 'remote' ? 'Zentraler Ziel-Server' : 'T3 Datenordner'}
                </div>
                <div
                  className="mt-1 font-mono text-slate-200 truncate"
                  title={settings.t3Mode === 'remote' ? t3Status.serverUrl : t3Status.baseDir}
                >
                  {settings.t3Mode === 'remote' ? t3Status.serverUrl : t3Status.baseDir}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#2a3441]">
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.hideT3SidebarInEmbed}
                  onChange={async (e) => {
                    await api.updateSettings({ hideT3SidebarInEmbed: e.target.checked })
                    onRefresh()
                  }}
                  className="rounded border-slate-600 bg-[#161b22] text-sky-500"
                />
                Doppelte T3-Code-Sidebar im Embed ausblenden (nur Lernapp-Sidebar zeigen)
              </label>

              <div className="ml-auto flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    await api.restartT3()
                    onRefresh()
                    showNotice('T3 Code Server neu gestartet.')
                  }}
                  className="flex items-center gap-1.5 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-1.5 text-xs text-slate-200"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  T3 Server neustarten
                </button>
                <a
                  href={t3Status.proxyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-1.5 text-xs text-slate-200"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  In Browser-Tab öffnen
                </a>
              </div>
            </div>

            {t3Status.error && (
              <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200">
                {t3Status.error}
              </div>
            )}

            <div>
              <div className="text-xs font-medium text-slate-400 mb-1.5">T3 Code Server-Logs</div>
              <pre className="max-h-48 overflow-y-auto rounded-xl bg-[#161b22] border border-[#2a3441] p-3 font-mono text-[11px] text-slate-300 whitespace-pre-wrap">
                {t3Status.logs.length > 0 ? t3Status.logs.join('\n') : 'Noch keine Logs.'}
              </pre>
            </div>
          </div>
        </div>
      )}

      {tab === 'general' && (
        <form
          onSubmit={handleSaveGeneral}
          className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">App-Titel</label>
              <input
                type="text"
                value={appTitle}
                onChange={(e) => setAppTitle(e.target.value)}
                className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Tagesziel Anki-Karten
              </label>
              <input
                type="number"
                value={dailyCardGoal}
                onChange={(e) => setDailyCardGoal(e.target.value)}
                className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Standard-Studiumsordner (für Ordner-Dialog)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={defaultStudyRoot}
                  onChange={(e) => setDefaultStudyRoot(e.target.value)}
                  className="flex-1 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await api.pickFolder(defaultStudyRoot)
                    if (res.path) setDefaultStudyRoot(res.path)
                  }}
                  className="rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-2 text-xs text-slate-200"
                >
                  Wählen
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                AnkiConnect URL (für 2-Wege-Sync mit Anki Desktop / AnkiWeb)
              </label>
              <input
                type="text"
                value={ankiConnectUrl}
                onChange={(e) => setAnkiConnectUrl(e.target.value)}
                className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none"
              />
              <label className="mt-2 flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ankiAutoCloudSync}
                  onChange={(e) => setAnkiAutoCloudSync(e.target.checked)}
                />
                Bei 2-Wege-Sync automatisch AnkiWeb-Account-Sync auslösen
              </label>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                Ollama On-Demand Auto-Stopp (Minuten Leerlauf, 0 = aus)
              </label>
              <input
                type="number"
                min={0}
                max={120}
                value={ollamaIdleStopMinutes}
                onChange={(e) => setOllamaIdleStopMinutes(e.target.value)}
                className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                T3 CLI Pfad (`t3.cmd`)
              </label>
              <input
                type="text"
                value={t3CliPath}
                onChange={(e) => setT3CliPath(e.target.value)}
                className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">
                T3 Datenordner (`--base-dir`, nach Neustart aktiv)
              </label>
              <input
                type="text"
                value={t3BaseDir}
                onChange={(e) => setT3BaseDir(e.target.value)}
                className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-sky-600 hover:bg-sky-500 px-5 py-2 text-xs font-semibold text-white"
            >
              {saving ? 'Speichere…' : 'Speichern'}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
