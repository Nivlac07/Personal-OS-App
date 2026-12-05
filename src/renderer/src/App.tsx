import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BellRing,
  CheckSquare,
  Clock,
  Cpu,
  Database,
  FolderOpen,
  Gamepad2,
  History,
  Mic,
  MicOff,
  PanelLeft,
  RefreshCw,
  Shield,
  ShieldOff,
  SlidersHorizontal,
  Volume2
} from 'lucide-react'
import type {
  AssistantUiAction,
  DailyBriefingData,
  LearningModule,
  LocalSearchHit,
  StudyTask,
  T3ThreadSummary,
  WorkspaceSnapshot,
  WorkspaceSpace
} from '@shared/types'
import { api } from './api'
import { SpaceRail } from './components/SpaceRail'
import { HubView } from './components/HubView'
import { SpaceModal } from './components/SpaceModal'
import { Sidebar, type MainViewMode } from './components/Sidebar'
import { RightPanel, type RightPanelTab } from './components/RightPanel'
import { TodayView } from './components/TodayView'
import { ListsAndRemindersView, type ListsViewTab } from './components/ListsAndRemindersView'
import { AnkiBrowserView } from './components/AnkiBrowserView'
import { StatsView } from './components/StatsView'
import { SettingsView, type SettingsTabId } from './components/SettingsView'
import { ModuleModal } from './components/ModuleModal'
import { InternetApprovalModal } from './components/InternetApprovalModal'
import { AssistantHistoryDrawer, type DrawerTab } from './components/AssistantHistoryDrawer'
import { parseVoiceCommand } from './utils/voiceCommands'
import {
  extractWakewordCommand,
  isWebSpeechSupported,
  LocalVadRecorder,
  playVoiceChime,
  speakText,
  startWebSpeechRecognition,
  stopSpeaking
} from './utils/voiceEngine'

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Start in Hub ("Womit möchtest du dich heute beschäftigen?") while T3 Code boots in background
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null)
  const [activeView, setActiveView] = useState<MainViewMode>('hub')
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId>('internet')
  const [listsInitialTab, setListsInitialTab] = useState<ListsViewTab>('todos')
  const [listsInitialId, setListsInitialId] = useState<string | null>(null)
  const [activeModuleId, setActiveModuleId] = useState<string | null>(null)
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [rightPanel, setRightPanel] = useState<RightPanelTab>(null)
  const [ankiStudyModuleId, setAnkiStudyModuleId] = useState<string | null>(null)
  const [inAnkiStudy, setInAnkiStudy] = useState(false)
  const [ankiVoiceSignal, setAnkiVoiceSignal] = useState<{
    seq: number
    action: 'reveal' | 1 | 2 | 3 | 4
  } | null>(null)

  const [showModuleModal, setShowModuleModal] = useState(false)
  const [editingModule, setEditingModule] = useState<LearningModule | null>(null)
  const [showSpaceModal, setShowSpaceModal] = useState(false)
  const [editingSpace, setEditingSpace] = useState<WorkspaceSpace | null>(null)

  // Personal OS Drawer (Voice History, Local Content Search, Chat->Anki) & Briefing
  const [briefing, setBriefing] = useState<DailyBriefingData | null>(null)
  const [assistantDrawerOpen, setAssistantDrawerOpen] = useState(false)
  const [assistantDrawerTab, setAssistantDrawerTab] = useState<DrawerTab>('history')
  const [searchDrawerQuery, setSearchDrawerQuery] = useState('')
  const [searchDrawerHits, setSearchDrawerHits] = useState<LocalSearchHit[]>([])
  const lastAssistantTextCallbackRef = useRef<((text: string) => void) | null>(null)
  const triggerVoiceRef = useRef<() => void>(() => {})

  // Voice state (STT + Local Whisper Worker + Wakeword + TTS + Smart AI Brain)
  const [isVoiceListening, setIsVoiceListening] = useState(false)
  const [isVoiceThinking, setIsVoiceThinking] = useState(false)
  const [liveTranscript, setLiveTranscript] = useState('')
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null)
  const [whisperState, setWhisperState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'error'
    message: string
    progress?: number
    device?: string
  }>({ status: 'idle', message: 'Nicht geladen (erst bei Bedarf in VRAM laden)' })

  const activeSpeechStopRef = useRef<(() => void) | null>(null)
  const wakeRecorderRef = useRef<LocalVadRecorder | null>(null)
  const whisperWorkerRef = useRef<Worker | null>(null)
  const whisperPendingRef = useRef<Map<string, (text: string) => void>>(new Map())

  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const [iframeReadyUrl, setIframeReadyUrl] = useState<string | null>(null)
  const pairingInFlightRef = useRef(false)
  const snapshotRef = useRef<WorkspaceSnapshot | null>(null)
  snapshotRef.current = snapshot

  const showToast = useCallback((msg: string, durationMs = 4500) => {
    setVoiceFeedback(msg)
    setTimeout(() => {
      setVoiceFeedback((cur) => (cur === msg ? null : cur))
    }, durationMs)
  }, [])

  const fetchSnapshot = useCallback(async (refreshThreads = false) => {
    try {
      const data = await api.getSnapshot(refreshThreads)
      setSnapshot(data)
      setError(null)
      setActiveSpaceId((prev) =>
        prev && data.spaces.some((s) => s.id === prev) ? prev : data.spaces[0]?.id || null
      )
      if (data.t3Status.ready) {
        setIframeReadyUrl((prev) => prev || data.t3Status.proxyUrl)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])

  useEffect(() => {
    fetchSnapshot(true)
    api.getDailyBriefing().then(setBriefing).catch(() => {})
    const unsubscribe = api.subscribeEvents({
      onT3Status: (t3Status) => {
        setSnapshot((prev) => (prev ? { ...prev, t3Status } : prev))
        if (t3Status.ready) {
          setIframeReadyUrl((prev) => prev || t3Status.proxyUrl)
        }
      },
      onOllamaStatus: (ollamaStatus) => {
        setSnapshot((prev) => (prev ? { ...prev, ollamaStatus } : prev))
      },
      onWorkspaceChanged: () => {
        fetchSnapshot(false)
        api.getDailyBriefing().then(setBriefing).catch(() => {})
      },
      onVoiceTrigger: () => {
        triggerVoiceRef.current()
      },
      onInternetApproval: (req) => {
        setSnapshot((prev) => {
          if (!prev) return prev
          const exists = prev.pendingInternetApprovals.some((a) => a.id === req.id)
          if (exists) return prev
          return {
            ...prev,
            pendingInternetApprovals: [...prev.pendingInternetApprovals, req]
          }
        })
      },
      onInternetApprovalResolved: ({ id }) => {
        setSnapshot((prev) => {
          if (!prev) return prev
          return {
            ...prev,
            pendingInternetApprovals: prev.pendingInternetApprovals.filter((a) => a.id !== id)
          }
        })
      },
      onInternetLog: (entry) => {
        setSnapshot((prev) => {
          if (!prev) return prev
          return {
            ...prev,
            internetLogs: [entry, ...prev.internetLogs].slice(0, 200)
          }
        })
      }
    })
    return unsubscribe
  }, [fetchSnapshot])

  const sendToT3Iframe = useCallback((message: Record<string, unknown>) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(message, '*')
    } catch {
      // ignore cross-frame race
    }
  }, [])

  // Keep T3 sidebar hide preference synced with iframe
  useEffect(() => {
    if (!snapshot) return
    sendToT3Iframe({
      type: 'lernapp:set-embed-chrome',
      hideSidebar: snapshot.settings.hideT3SidebarInEmbed
    })
  }, [snapshot?.settings.hideT3SidebarInEmbed, sendToT3Iframe])

  // Sync due reminders to T3 Code bridge so the next prompt automatically gets "Übrigens ..."
  useEffect(() => {
    if (!snapshot) return
    sendToT3Iframe({
      type: 'lernapp:set-due-reminders',
      reminders: (snapshot.dueReminders || []).map((r) => ({ id: r.id, title: r.title }))
    })
  }, [snapshot?.dueReminders, sendToT3Iframe])

  // Listen to T3 iframe bridge messages (auto-pair & read last assistant reply)
  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      const data = event.data
      if (!data || typeof data !== 'object') return
      if (data.type === 't3:needs-pair' && !pairingInFlightRef.current) {
        pairingInFlightRef.current = true
        try {
          const res = await api.mintT3Pair()
          if (res.token) {
            sendToT3Iframe({ type: 'lernapp:pair', token: res.token })
          }
        } catch {
          // ignore
        } finally {
          setTimeout(() => {
            pairingInFlightRef.current = false
          }, 4000)
        }
      } else if (data.type === 't3:last-assistant-text') {
        const txt = String(data.text || '').trim()
        if (lastAssistantTextCallbackRef.current) {
          const cb = lastAssistantTextCallbackRef.current
          lastAssistantTextCallbackRef.current = null
          cb(txt)
          return
        }
        const voice = snapshotRef.current?.settings.voice
        if (txt && voice) {
          speakText(txt, voice, api.getToken(), true)
          showToast('Lese letzte KI-Antwort vor…')
        } else {
          showToast('Keine KI-Antwort zum Vorlesen gefunden.')
        }
      } else if (data.type === 't3:reminders-consumed' && Array.isArray(data.ids)) {
        try {
          await api.consumeDueReminders(data.ids.map(String))
          await fetchSnapshot(false)
          showToast('Fällige Erinnerung automatisch an deinen KI-Prompt angehängt („Übrigens …“).')
        } catch {
          // ignore
        }
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [fetchSnapshot, sendToT3Iframe, showToast])

  // Local Whisper WebGPU/WASM Worker lifecycle
  const ensureWhisperWorker = useCallback((): Worker => {
    if (whisperWorkerRef.current) return whisperWorkerRef.current
    const worker = new Worker('/whisper-worker.js', { type: 'module' })
    worker.onmessage = (ev: MessageEvent) => {
      const msg = ev.data
      if (!msg) return
      if (msg.type === 'status') {
        setWhisperState({ status: 'loading', message: msg.message || 'Lade Whisper…' })
      } else if (msg.type === 'progress') {
        setWhisperState((prev) => ({
          ...prev,
          status: 'loading',
          message: `Lade ${msg.file || 'Modell'}…`,
          progress: msg.progress
        }))
      } else if (msg.type === 'ready') {
        setWhisperState({
          status: 'ready',
          message: `Bereit (${msg.model} auf ${String(msg.device).toUpperCase()})`,
          device: msg.device
        })
      } else if (msg.type === 'unloaded') {
        setWhisperState({ status: 'idle', message: 'Entladen (VRAM frei)' })
      } else if (msg.type === 'error') {
        setWhisperState({ status: 'error', message: msg.error || 'Whisper-Fehler' })
      } else if (msg.type === 'result') {
        const cb = whisperPendingRef.current.get(msg.id)
        if (cb) {
          whisperPendingRef.current.delete(msg.id)
          cb(msg.text || '')
        }
      }
    }
    whisperWorkerRef.current = worker
    return worker
  }, [])

  const handleLoadWhisper = useCallback(() => {
    const voice = snapshotRef.current?.settings.voice
    if (!voice) return
    const worker = ensureWhisperWorker()
    setWhisperState({ status: 'loading', message: `Starte ${voice.whisperModel}…` })
    worker.postMessage({
      type: 'load',
      model: voice.whisperModel,
      device: voice.whisperDevice
    })
  }, [ensureWhisperWorker])

  const handleUnloadWhisper = useCallback(() => {
    whisperWorkerRef.current?.postMessage({ type: 'unload' })
  }, [])

  const transcribeWithLocalWhisper = useCallback(
    async (onDone: (text: string) => void): Promise<void> => {
      const voice = snapshotRef.current?.settings.voice
      if (!voice) return
      if (whisperState.status !== 'ready') {
        handleLoadWhisper()
        showToast('Lade lokales Whisper-Modell in die GPU – bitte kurz warten und nochmal klicken.')
        return
      }
      const worker = ensureWhisperWorker()
      const recorder = new LocalVadRecorder()
      setIsVoiceListening(true)
      setLiveTranscript('Aufnahme (lokales Whisper)…')
      await new Promise<void>((resolve) => {
        activeSpeechStopRef.current = () => {
          recorder.flushNow()
          recorder.stop()
          setIsVoiceListening(false)
          setLiveTranscript('')
          resolve()
        }
        recorder.start({
          threshold: voice.vadThreshold || 0.025,
          silenceMs: voice.vadSilenceMs || 1100,
          singleUtterance: true,
          onUtterance: (audio16k) => {
            setIsVoiceListening(false)
            setLiveTranscript('Transkribiere lokal…')
            const id = crypto.randomUUID()
            whisperPendingRef.current.set(id, (text) => {
              setLiveTranscript('')
              onDone(text)
              resolve()
            })
            worker.postMessage({ type: 'transcribe', id, audio: audio16k, language: voice.language }, [
              audio16k.buffer
            ])
          },
          onError: (err) => {
            setIsVoiceListening(false)
            setLiveTranscript('')
            showToast(`Mikrofonfehler: ${err}`)
            resolve()
          }
        })
      })
    },
    [whisperState.status, handleLoadWhisper, ensureWhisperWorker, showToast]
  )

  const activeSpace = useMemo(
    () => snapshot?.spaces.find((s) => s.id === activeSpaceId) || snapshot?.spaces[0] || null,
    [snapshot?.spaces, activeSpaceId]
  )

  const spaceModules = useMemo(
    () => (activeSpace ? (snapshot?.modules || []).filter((m) => m.spaceId === activeSpace.id) : []),
    [snapshot?.modules, activeSpace]
  )

  const spaceModuleIds = useMemo(() => new Set(spaceModules.map((m) => m.id)), [spaceModules])

  const spaceTasks = useMemo(
    () =>
      (snapshot?.tasks || []).filter(
        (t) =>
          (t.moduleId && spaceModuleIds.has(t.moduleId)) ||
          (activeSpace && t.spaceId === activeSpace.id) ||
          (!t.moduleId && !t.spaceId)
      ),
    [snapshot?.tasks, spaceModuleIds, activeSpace]
  )

  const spaceThreads = useMemo(
    () => (snapshot?.threads || []).filter((t) => t.moduleId && spaceModuleIds.has(t.moduleId)),
    [snapshot?.threads, spaceModuleIds]
  )

  const activeModule = useMemo(
    () => snapshot?.modules.find((m) => m.id === activeModuleId) || null,
    [snapshot?.modules, activeModuleId]
  )

  const activeThread = useMemo(
    () => snapshot?.threads.find((t) => t.threadId === activeThreadId) || null,
    [snapshot?.threads, activeThreadId]
  )

  const navigateT3 = useCallback(
    (path: string, reload = false) => {
      setActiveView('chat')
      sendToT3Iframe({ type: 'lernapp:navigate', path, reload })
    },
    [sendToT3Iframe]
  )

  const selectT3Project = useCallback(
    (mod: LearningModule | null) => {
      setActiveView('chat')
      sendToT3Iframe({
        type: 'lernapp:select-project',
        projectId: mod?.t3ProjectId || null,
        projectName: mod?.name || null
      })
    },
    [sendToT3Iframe]
  )

  const handleSelectSpace = useCallback(
    (spaceId: string) => {
      const snap = snapshotRef.current
      setActiveSpaceId(spaceId)
      setActiveView('chat')
      setActiveThreadId(null)
      const firstMod = snap?.modules.find((m) => m.spaceId === spaceId) || null
      setActiveModuleId(firstMod?.id || null)
      if (firstMod) {
        selectT3Project(firstMod)
      }
    },
    [selectT3Project]
  )

  const handleSelectThread = useCallback(
    (thread: T3ThreadSummary) => {
      const mod = snapshotRef.current?.modules.find((m) => m.id === thread.moduleId)
      if (mod) {
        setActiveSpaceId(mod.spaceId)
        setActiveModuleId(mod.id)
      }
      setActiveThreadId(thread.threadId)
      setActiveView('chat')
      sendToT3Iframe({
        type: 'lernapp:open-thread',
        environmentId: thread.environmentId,
        threadId: thread.threadId
      })
    },
    [sendToT3Iframe]
  )

  const handleNewThreadForModule = useCallback(
    (mod: LearningModule | null) => {
      if (mod) setActiveSpaceId(mod.spaceId)
      setActiveModuleId(mod?.id || null)
      setActiveThreadId(null)
      selectT3Project(mod)
    },
    [selectT3Project]
  )

  const handleOpenT3Settings = useCallback(() => {
    setActiveThreadId(null)
    navigateT3('/settings/providers')
  }, [navigateT3])

  const applyAssistantUiActions = useCallback(
    (uiActions: AssistantUiAction[], snap: WorkspaceSnapshot, fallbackPrompt = '', hasSpokenReply = false) => {
      for (const act of uiActions) {
        switch (act.type) {
          case 'stop_speaking':
            stopSpeaking()
            break
          case 'read_last_answer':
            sendToT3Iframe({ type: 'lernapp:read-last-assistant' })
            break
          case 'unload_whisper':
            handleUnloadWhisper()
            break
          case 'show_search_results':
            setSearchDrawerQuery(act.query)
            setSearchDrawerHits(act.hits)
            setAssistantDrawerTab('search')
            setAssistantDrawerOpen(true)
            break
          case 'open_hub':
            setActiveView('hub')
            break
          case 'switch_space':
            handleSelectSpace(act.spaceId)
            break
          case 'leave_module':
            setActiveModuleId(null)
            setActiveThreadId(null)
            selectT3Project(null)
            break
          case 'open_module': {
            const mod = snap.modules.find((m) => m.id === act.moduleId) || null
            setActiveSpaceId(act.spaceId)
            setActiveModuleId(act.moduleId)
            setActiveThreadId(null)
            selectT3Project(mod)
            break
          }
          case 'open_view':
            if (act.view === 'settings') {
              const validTabs: SettingsTabId[] = [
                'internet',
                'sandbox',
                'apps',
                'voice',
                'personal_os',
                'storage',
                't3',
                'general'
              ]
              setSettingsInitialTab(
                act.tab && validTabs.includes(act.tab as SettingsTabId)
                  ? (act.tab as SettingsTabId)
                  : 'internet'
              )
            } else if (act.view === 'lists') {
              const validListTabs: ListsViewTab[] = ['todos', 'lists', 'reminders', 'inbox', 'routines']
              setListsInitialTab(
                act.tab && validListTabs.includes(act.tab as ListsViewTab)
                  ? (act.tab as ListsViewTab)
                  : 'todos'
              )
            }
            setActiveView(act.view)
            break
          case 'open_list':
            setListsInitialId(act.listId)
            setListsInitialTab('lists')
            setActiveView('lists')
            break
          case 'start_anki_study': {
            const learnSpace = snap.spaces.find((s) => s.features.anki)
            if (learnSpace) setActiveSpaceId(learnSpace.id)
            setAnkiStudyModuleId(act.moduleId || '__ALL__')
            setActiveView('anki')
            break
          }
          case 'send_to_t3': {
            if (act.moduleId) {
              const mod = snap.modules.find((m) => m.id === act.moduleId) || null
              if (mod) {
                setActiveSpaceId(mod.spaceId)
                setActiveModuleId(mod.id)
                setActiveThreadId(null)
                selectT3Project(mod)
              }
            } else if (act.spaceId) {
              handleSelectSpace(act.spaceId)
            } else {
              setActiveView('chat')
            }
            setTimeout(() => {
              sendToT3Iframe({
                type: 'lernapp:insert-prompt',
                text: act.prompt,
                submit: Boolean(act.autoSubmit),
                preferredCloudModel: act.preferredCloudModel || ''
              })
            }, act.moduleId || act.spaceId ? 380 : 80)
            if (!hasSpokenReply) {
              showToast(
                act.autoSubmit
                  ? `An KI gesendet: „${fallbackPrompt}“`
                  : `In KI-Chat eingefügt: „${fallbackPrompt}“`
              )
            }
            break
          }
        }
      }
    },
    [handleSelectSpace, handleUnloadWhisper, selectT3Project, sendToT3Iframe, showToast]
  )

  const handleRunRoutine = useCallback(
    async (routineId: string) => {
      const snap = snapshotRef.current
      if (!snap) return
      const res = await api.runRoutine(routineId)
      await fetchSnapshot(false)
      applyAssistantUiActions(res.uiActions, snap, '', Boolean(res.spokenSummary))
      if (res.spokenSummary) {
        showToast(res.spokenSummary, 5500)
        if (snap.settings.voice.ttsEnabled) {
          speakText(res.spokenSummary, snap.settings.voice, api.getToken())
        }
      }
    },
    [applyAssistantUiActions, fetchSnapshot, showToast]
  )

  const handleToggleGamingMode = useCallback(async () => {
    const snap = snapshotRef.current
    if (!snap) return
    const next = !snap.settings.voice.gamingMode
    await api.setGamingMode(next)
    if (next) handleUnloadWhisper()
    await fetchSnapshot(false)
    showToast(
      next
        ? 'Gaming-Modus AN: Ollama & GPU-Whisper gestoppt – Sprache läuft über Cloud.'
        : 'Gaming-Modus AUS: Normales Sprachprofil aktiv.'
    )
  }, [fetchSnapshot, handleUnloadWhisper, showToast])

  // Central Smart AI Voice Command Executor
  const executeVoiceOrTextCommand = useCallback(
    async (rawText: string) => {
      const snap = snapshotRef.current
      if (!snap || !rawText.trim()) return

      // 0ms local fast-path for active hands-free Anki rating & immediate speech stop
      const fastCmd = parseVoiceCommand(rawText, {
        spaces: snap.spaces,
        modules: snap.modules,
        inAnkiStudy
      })
      if (fastCmd.type === 'stop_speaking') {
        stopSpeaking()
        showToast('Sprachausgabe gestoppt.')
        return
      }
      if (fastCmd.type === 'anki_voice_action') {
        setAnkiVoiceSignal({ seq: Date.now(), action: fastCmd.action })
        return
      }

      const reply = (msg: string) => {
        if (!msg) return
        showToast(msg, 6500)
        if (snap.settings.voice.ttsEnabled) {
          speakText(msg, snap.settings.voice, api.getToken())
        }
      }

      setIsVoiceThinking(true)
      try {
        const res = await api.runAssistantCommand({
          transcript: rawText.trim(),
          activeSpaceId,
          activeModuleId,
          activeView,
          inAnkiStudy
        })

        if (res.mutatedState) {
          await fetchSnapshot(false)
        }

        applyAssistantUiActions(res.uiActions, snap, rawText.trim(), Boolean(res.spokenReply))

        if (res.spokenReply) {
          reply(res.spokenReply)
        }
      } catch (e) {
        showToast(`Sprachbefehl-Fehler: ${e instanceof Error ? e.message : String(e)}`)
      } finally {
        setIsVoiceThinking(false)
      }
    },
    [
      activeModuleId,
      activeSpaceId,
      activeView,
      applyAssistantUiActions,
      fetchSnapshot,
      inAnkiStudy,
      showToast
    ]
  )

  const handleTriggerVoiceCommand = useCallback(async () => {
    const snap = snapshotRef.current
    if (!snap) return

    if (isVoiceListening) {
      activeSpeechStopRef.current?.()
      activeSpeechStopRef.current = null
      setIsVoiceListening(false)
      setLiveTranscript('')
      playVoiceChime('done')
      return
    }

    stopSpeaking()

    // In Gaming Mode, ALWAYS skip local GPU Whisper so 100% of VRAM stays free for games!
    if (snap.settings.voice.sttEngine === 'whisper_local' && !snap.settings.voice.gamingMode) {
      playVoiceChime('start')
      await transcribeWithLocalWhisper((text) => {
        if (text.trim()) executeVoiceOrTextCommand(text.trim())
      })
      return
    }

    if (!isWebSpeechSupported()) {
      showToast('Browser-Spracherkennung nicht verfügbar – wechsle in Einstellungen auf lokales Whisper.')
      return
    }

    playVoiceChime('start')
    setIsVoiceListening(true)
    setLiveTranscript('Ich höre zu…')
    const rec = startWebSpeechRecognition({
      language: snap.settings.voice.language || 'de-DE',
      continuous: false,
      onInterim: (t) => setLiveTranscript(t),
      onFinal: (finalText) => {
        setLiveTranscript('')
        if (finalText.trim()) {
          executeVoiceOrTextCommand(finalText.trim())
        }
      },
      onEnd: () => {
        setIsVoiceListening(false)
        setLiveTranscript('')
        activeSpeechStopRef.current = null
        playVoiceChime('done')
      },
      onError: (err) => {
        setIsVoiceListening(false)
        setLiveTranscript('')
        showToast(`Spracherkennung: ${err}`)
      }
    })
    if (rec) activeSpeechStopRef.current = rec.stop
    else setIsVoiceListening(false)
  }, [executeVoiceOrTextCommand, isVoiceListening, showToast, transcribeWithLocalWhisper])

  // Keep remote SSE voice trigger pointed at latest handler
  triggerVoiceRef.current = handleTriggerVoiceCommand

  // Global keyboard shortcut: Alt+Space triggers Voice Command / Chat Dictation anywhere!
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.code === 'Space') {
        e.preventDefault()
        handleTriggerVoiceCommand()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleTriggerVoiceCommand])

  // Optional Wakeword continuous listener (OFF by default for Gaming-Schutz!)
  useEffect(() => {
    const voice = snapshot?.settings.voice
    if (!voice?.wakewordEnabled) {
      wakeRecorderRef.current?.stop()
      wakeRecorderRef.current = null
      return
    }

    let cancelled = false
    let webRecStop: (() => void) | null = null

    if (voice.sttEngine === 'webspeech' && isWebSpeechSupported()) {
      const startLoop = () => {
        if (cancelled) return
        const rec = startWebSpeechRecognition({
          language: voice.language || 'de-DE',
          continuous: true,
          onFinal: (chunk) => {
            const parsed = extractWakewordCommand(chunk, voice.wakeword || 'Jarvis')
            if (parsed.matched) {
              playVoiceChime('wake')
              if (parsed.command) {
                executeVoiceOrTextCommand(parsed.command)
              } else {
                showToast(`Wakeword „${voice.wakeword}“ erkannt – sag deinen Befehl!`)
              }
            }
          },
          onEnd: () => {
            if (!cancelled) setTimeout(startLoop, 600)
          }
        })
        webRecStop = rec?.stop || null
      }
      startLoop()
    } else if (voice.sttEngine === 'whisper_local' && whisperState.status === 'ready') {
      const recorder = new LocalVadRecorder()
      wakeRecorderRef.current = recorder
      recorder.start({
        threshold: voice.vadThreshold || 0.025,
        silenceMs: voice.vadSilenceMs || 1100,
        singleUtterance: false,
        onUtterance: (audio16k) => {
          const worker = ensureWhisperWorker()
          const id = crypto.randomUUID()
          whisperPendingRef.current.set(id, (text) => {
            const parsed = extractWakewordCommand(text, voice.wakeword || 'Jarvis')
            if (parsed.matched && parsed.command) {
              playVoiceChime('wake')
              executeVoiceOrTextCommand(parsed.command)
            }
          })
          worker.postMessage({ type: 'transcribe', id, audio: audio16k, language: voice.language }, [
            audio16k.buffer
          ])
        }
      })
    }

    return () => {
      cancelled = true
      webRecStop?.()
      wakeRecorderRef.current?.stop()
      wakeRecorderRef.current = null
    }
  }, [
    snapshot?.settings.voice.wakewordEnabled,
    snapshot?.settings.voice.wakeword,
    snapshot?.settings.voice.sttEngine,
    whisperState.status,
    ensureWhisperWorker,
    executeVoiceOrTextCommand,
    showToast
  ])

  const handleToggleWakeword = async () => {
    if (!snapshot) return
    const next = !snapshot.settings.voice.wakewordEnabled
    await api.updateSettings({
      voice: { ...snapshot.settings.voice, wakewordEnabled: next }
    })
    await fetchSnapshot(false)
    showToast(
      next
        ? `Wakeword „${snapshot.settings.voice.wakeword}“ aktiviert.`
        : 'Wakeword deaktiviert (Mikrofon getrennt).'
    )
  }

  const handleReadOrStopSpeech = () => {
    if (typeof window !== 'undefined' && window.speechSynthesis?.speaking) {
      stopSpeaking()
      showToast('Vorlesen gestoppt.')
      return
    }
    sendToT3Iframe({ type: 'lernapp:read-last-assistant' })
  }

  const handleQuickCreateTask = async (
    moduleId: string,
    title: string,
    estimatedMinutes?: number
  ) => {
    await api.createTask({ moduleId, title, estimatedMinutes: estimatedMinutes ?? null })
    await fetchSnapshot(false)
  }

  const handleToggleTask = async (task: StudyTask) => {
    await api.updateTask(task.id, { completed: !task.completed })
    await fetchSnapshot(false)
  }

  const handleTogglePinModule = async (mod: LearningModule) => {
    if (!snapshot) return
    for (const m of spaceModules) {
      if (m.pinned && m.id !== mod.id) {
        await api.updateModule(m.id, { pinned: false })
      }
    }
    await api.updateModule(mod.id, { pinned: !mod.pinned })
    await fetchSnapshot(false)
  }

  const handleDeleteModule = async (mod: LearningModule) => {
    if (
      !window.confirm(
        `"${mod.name}" wirklich entfernen? (Deine lokalen Dateien auf dem PC bleiben erhalten.)`
      )
    ) {
      return
    }
    await api.deleteModule(mod.id)
    if (activeModuleId === mod.id) setActiveModuleId(null)
    await fetchSnapshot(true)
  }

  const handleToggleT3Sidebar = async () => {
    if (!snapshot) return
    const next = !snapshot.settings.hideT3SidebarInEmbed
    await api.updateSettings({ hideT3SidebarInEmbed: next })
    sendToT3Iframe({ type: 'lernapp:set-embed-chrome', hideSidebar: next })
    await fetchSnapshot(false)
  }

  const handleQuickInternetToggle = async () => {
    if (!snapshot) return
    const pol = snapshot.settings.internetPolicy
    const isTemp =
      Boolean(pol.temporaryAllowUntil) && Date.parse(pol.temporaryAllowUntil || '') > Date.now()
    if (isTemp) {
      await api.setTemporaryInternet(0)
    } else if (pol.mode !== 'allow_all') {
      await api.setTemporaryInternet(15)
    } else {
      await api.updateSettings({
        internetPolicy: { ...pol, mode: 'block_internet_allow_llm' }
      })
    }
    await fetchSnapshot(false)
  }

  if (error && !snapshot) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#161b22] text-slate-200 p-6">
        <div className="max-w-md rounded-2xl bg-[#1d242e] border border-rose-500/30 p-6 text-center space-y-3">
          <p className="text-sm font-semibold text-rose-300">Verbindungsfehler</p>
          <p className="text-xs text-slate-400">{error}</p>
          <button
            onClick={() => fetchSnapshot(true)}
            className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-medium text-white"
          >
            Erneut versuchen
          </button>
        </div>
      </div>
    )
  }

  if (!snapshot || !activeSpace) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#161b22] text-slate-400 text-xs">
        Lade KI-Hub…
      </div>
    )
  }

  const pol = snapshot.settings.internetPolicy
  const isTempAllowed =
    Boolean(pol.temporaryAllowUntil) && Date.parse(pol.temporaryAllowUntil || '') > Date.now()
  const isBlocked = pol.mode !== 'allow_all' && !isTempAllowed
  const inHub = activeView === 'hub'

  return (
    <div className="h-screen w-screen flex bg-[#161b22] text-slate-100 overflow-hidden">
      {/* Far-Left Workspace Rail (Hub, Lernapp, Projekte, Custom Spaces + Voice) */}
      <SpaceRail
        spaces={snapshot.spaces}
        activeSpaceId={activeSpace.id}
        inHub={inHub}
        inLists={activeView === 'lists'}
        dueRemindersCount={snapshot.dueReminders?.length || 0}
        isVoiceListening={isVoiceListening}
        isWakewordActive={snapshot.settings.voice.wakewordEnabled}
        ttsEnabled={snapshot.settings.voice.ttsEnabled}
        onOpenHub={() => setActiveView('hub')}
        onOpenLists={() => {
          setListsInitialTab(snapshot.dueReminders?.length ? 'reminders' : 'todos')
          setActiveView('lists')
        }}
        onSelectSpace={handleSelectSpace}
        onAddSpace={() => {
          setEditingSpace(null)
          setShowSpaceModal(true)
        }}
        onTriggerVoiceCommand={handleTriggerVoiceCommand}
        onToggleWakeword={handleToggleWakeword}
        onReadOrStopSpeech={handleReadOrStopSpeech}
        onShutdownApp={async () => {
          if (!window.confirm('KI-Hub komplett beenden? (Stoppt Hintergrund-Server, T3 Code & Ollama)')) {
            return
          }
          try {
            await api.shutdownApp()
          } catch {
            // ignore disconnect
          }
          window.close()
        }}
      />

      {/* Space Sidebar (hidden on Hub overview so Hub has full clean canvas) */}
      {!inHub && (
        <Sidebar
          space={activeSpace}
          settings={snapshot.settings}
          modules={spaceModules}
          tasks={spaceTasks}
          threads={spaceThreads}
          cards={snapshot.cards}
          dueRemindersCount={snapshot.dueReminders?.length || 0}
          activeView={activeView}
          activeModuleId={activeModuleId}
          activeThreadId={activeThreadId}
          onSelectView={(v) => {
            if (v === 'settings') setSettingsInitialTab('internet')
            setActiveView(v)
          }}
          onSelectModule={(id) => {
            setActiveModuleId(id)
            setActiveThreadId(null)
            const mod = snapshot.modules.find((m) => m.id === id) || null
            selectT3Project(mod)
          }}
          onSelectThread={handleSelectThread}
          onNewThreadForModule={handleNewThreadForModule}
          onOpenAddModule={() => {
            setEditingModule(null)
            setShowModuleModal(true)
          }}
          onEditSpace={(sp) => {
            setEditingSpace(sp)
            setShowSpaceModal(true)
          }}
          onEditModule={(mod) => {
            setEditingModule(mod)
            setShowModuleModal(true)
          }}
          onDeleteModule={handleDeleteModule}
          onTogglePinModule={handleTogglePinModule}
          onQuickCreateTask={handleQuickCreateTask}
          onToggleTask={handleToggleTask}
          onLocalWhisperTranscribe={transcribeWithLocalWhisper}
        />
      )}

      {/* Center + Optional Right Panel */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Top Bar */}
        <header className="h-11 shrink-0 flex items-center justify-between px-4 bg-[#181e27] border-b border-[#252f3d] select-none">
          <div className="flex items-center gap-2 min-w-0 text-xs">
            {inHub ? (
              <span className="font-semibold text-slate-200">
                {snapshot.settings.appTitle || 'KI-Hub'} / Übersicht
              </span>
            ) : activeView === 'chat' ? (
              <>
                <span className="text-slate-400 font-medium">{activeSpace.name}</span>
                <span className="text-slate-600">/</span>
                {activeModule ? (
                  <>
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: activeModule.color }}
                    />
                    <span className="font-medium text-slate-200 truncate">{activeModule.name}</span>
                  </>
                ) : (
                  <span className="font-medium text-slate-300">T3 Code</span>
                )}
                <span className="text-slate-600">/</span>
                <span className="text-slate-400 truncate">
                  {activeThread ? activeThread.title : 'New thread'}
                </span>
              </>
            ) : (
              <>
                <span className="text-slate-400">{activeSpace.name}</span>
                <span className="text-slate-600">/</span>
                <span className="font-medium text-slate-200">
                  {activeView === 'today' && 'Heute'}
                  {activeView === 'lists' && 'ToDos, Listen & Timer'}
                  {activeView === 'anki' && 'Anki-Browser'}
                  {activeView === 'stats' && 'Lernstatistik'}
                  {activeView === 'settings' && 'Einstellungen'}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {/* Voice Dictation / Command Pill */}
            <button
              type="button"
              onClick={handleTriggerVoiceCommand}
              title="Sprechen / in Chat diktieren (Alt+Space)"
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium border transition-colors ${
                isVoiceListening
                  ? 'bg-rose-500/20 border-rose-400/50 text-rose-200 animate-pulse'
                  : 'bg-[#212936] border-[#303c4e] text-slate-200 hover:bg-[#2a3546]'
              }`}
            >
              {isVoiceListening ? (
                <>
                  <MicOff className="h-3.5 w-3.5 text-rose-300" />
                  <span className="hidden sm:inline">Stopp</span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5 text-sky-400" />
                  <span className="hidden sm:inline">Sprechen</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleReadOrStopSpeech}
              title="Letzte KI-Antwort vorlesen / stoppen"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-[#252f3d] hover:text-sky-300 transition-colors"
            >
              <Volume2 className="h-3.5 w-3.5" />
            </button>

            {/* 1-Click Gaming / Cloud-Voice Mode Toggle (frees GPU/VRAM immediately!) */}
            <button
              type="button"
              onClick={handleToggleGamingMode}
              title={
                snapshot.settings.voice.gamingMode
                  ? 'Gaming-Modus AKTIV (GPU frei, Sprache nutzt Cloud) – Klicken zum Beenden'
                  : 'Gaming- / Cloud-Sprachmodus aktivieren (stoppt Ollama & GPU-Whisper, nutzt Cloud für Sprache)'
              }
              className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium border transition-colors ${
                snapshot.settings.voice.gamingMode
                  ? 'bg-violet-500/20 border-violet-400/50 text-violet-200 hover:bg-violet-500/30'
                  : 'bg-[#212936] border-[#303c4e] text-slate-400 hover:bg-[#2a3546] hover:text-slate-200'
              }`}
            >
              <Gamepad2 className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">
                {snapshot.settings.voice.gamingMode ? 'Gaming · Cloud' : 'Gaming'}
              </span>
            </button>

            {/* Assistant History, Local Content Search & Chat->Anki Drawer */}
            <button
              type="button"
              onClick={() => {
                setAssistantDrawerTab('history')
                setAssistantDrawerOpen((v) => !v)
              }}
              title="Assistenten-Verlauf, Dateisuche & Chat → Anki"
              className={`rounded-lg p-1.5 transition-colors ${
                assistantDrawerOpen
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:bg-[#252f3d] hover:text-white'
              }`}
            >
              <History className="h-3.5 w-3.5" />
            </button>

            {/* Due Reminders Alert Pill */}
            {(snapshot.dueReminders?.length || 0) > 0 && (
              <button
                type="button"
                onClick={() => {
                  setListsInitialTab('reminders')
                  setActiveView('lists')
                }}
                title="Fällige Erinnerungen – werden auch automatisch bei deinem nächsten KI-Prompt als 'Übrigens …' angehängt"
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium border bg-amber-500/15 border-amber-400/40 text-amber-200 hover:bg-amber-500/25 transition-colors"
              >
                <BellRing className="h-3.5 w-3.5 text-amber-300 animate-pulse" />
                <span className="hidden md:inline">
                  {snapshot.dueReminders.length} Erinnerung{snapshot.dueReminders.length > 1 ? 'en' : ''}
                </span>
              </button>
            )}

            {/* On-Demand Ollama Active Indicator + 1-Click Stop (free VRAM) */}
            {snapshot.ollamaStatus?.running && (
              <button
                type="button"
                onClick={async () => {
                  await api.stopOllama()
                  showToast('Ollama gestoppt – VRAM komplett freigegeben.')
                }}
                title="Lokaler Ollama-Server läuft (auto-stoppt bei Leerlauf). Klicken zum sofortigen Beenden."
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium border bg-violet-500/15 border-violet-400/35 text-violet-200 hover:bg-rose-500/20 hover:border-rose-400/40 hover:text-rose-200 transition-colors"
              >
                <Cpu className="h-3.5 w-3.5" />
                <span className="hidden md:inline">
                  Ollama {snapshot.ollamaStatus.activeRequests > 0 ? 'rechnet…' : 'aktiv (Stopp)'}
                </span>
              </button>
            )}

            {/* Quick Internet Guard Pill */}
            <button
              type="button"
              onClick={handleQuickInternetToggle}
              title={
                isBlocked
                  ? 'Internet für KI blockiert – Klicken für 15 Min. temporäre Freigabe'
                  : isTempAllowed
                    ? 'Temporäre Internet-Freigabe aktiv – Klicken zum Beenden'
                    : 'Internet für KI frei – Klicken zum Blockieren'
              }
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium border transition-colors ${
                isBlocked
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                  : isTempAllowed
                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/25'
                    : 'bg-sky-500/15 border-sky-500/35 text-sky-200 hover:bg-sky-500/25'
              }`}
            >
              {isBlocked ? (
                <>
                  <Shield className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Internet blockiert</span>
                </>
              ) : isTempAllowed ? (
                <>
                  <Clock className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">15m erlaubt</span>
                </>
              ) : (
                <>
                  <ShieldOff className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Internet frei</span>
                </>
              )}
            </button>

            {/* Quick jump to 1:1 T3 Code Providers */}
            <button
              type="button"
              onClick={handleOpenT3Settings}
              title="1:1 T3 Code Provider & CLI-Einstellungen öffnen"
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-slate-300 hover:bg-[#252f3d] hover:text-white transition-colors"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />
              <span className="hidden lg:inline">Provider</span>
            </button>

            <button
              type="button"
              onClick={() => fetchSnapshot(true)}
              title="T3 Code Threads aktualisieren"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-[#252f3d] hover:text-white transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>

            {!inHub && (
              <>
                <button
                  type="button"
                  onClick={handleToggleT3Sidebar}
                  title={
                    snapshot.settings.hideT3SidebarInEmbed
                      ? 'Native T3-Code-Sidebar einblenden'
                      : 'Native T3-Code-Sidebar ausblenden'
                  }
                  className={`rounded-lg p-1.5 transition-colors ${
                    !snapshot.settings.hideT3SidebarInEmbed
                      ? 'bg-[#2a3544] text-sky-300'
                      : 'text-slate-400 hover:bg-[#252f3d] hover:text-white'
                  }`}
                >
                  <PanelLeft className="h-3.5 w-3.5" />
                </button>

                <div className="h-4 w-px bg-[#2a3441] mx-0.5" />

                <button
                  type="button"
                  onClick={() => setRightPanel((p) => (p === 'tasks' ? null : 'tasks'))}
                  title="Aufgaben"
                  className={`rounded-lg p-1.5 transition-colors ${
                    rightPanel === 'tasks'
                      ? 'bg-[#2a3544] text-white'
                      : 'text-slate-400 hover:bg-[#252f3d] hover:text-white'
                  }`}
                >
                  <CheckSquare className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRightPanel((p) => (p === 'files' ? null : 'files'))}
                  title="Lokale Dateien"
                  className={`rounded-lg p-1.5 transition-colors ${
                    rightPanel === 'files'
                      ? 'bg-[#2a3544] text-white'
                      : 'text-slate-400 hover:bg-[#252f3d] hover:text-white'
                  }`}
                >
                  <FolderOpen className="h-4 w-4" />
                </button>
                {activeSpace.features.anki && (
                  <button
                    type="button"
                    onClick={() => setRightPanel((p) => (p === 'anki' ? null : 'anki'))}
                    title="Modul-Anki-Karten"
                    className={`rounded-lg p-1.5 transition-colors ${
                      rightPanel === 'anki'
                        ? 'bg-[#2a3544] text-white'
                        : 'text-slate-400 hover:bg-[#252f3d] hover:text-white'
                    }`}
                  >
                    <Database className="h-4 w-4" />
                  </button>
                )}
              </>
            )}
          </div>
        </header>

        {/* Live Voice Status Banner */}
        {(isVoiceListening || isVoiceThinking || liveTranscript || (voiceFeedback && !inHub)) && (
          <div className="px-4 py-1.5 bg-[#1b2432] border-b border-sky-500/25 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  isVoiceListening
                    ? 'bg-rose-400 animate-ping'
                    : isVoiceThinking
                      ? 'bg-violet-400 animate-pulse'
                      : 'bg-sky-400'
                }`}
              />
              <span className="text-sky-200 truncate">
                {liveTranscript || (isVoiceThinking ? 'KI-Sprachgehirn denkt nach…' : voiceFeedback)}
              </span>
            </div>
            {isVoiceListening && (
              <button
                type="button"
                onClick={handleTriggerVoiceCommand}
                className="text-[11px] text-rose-300 hover:text-white shrink-0"
              >
                Beenden
              </button>
            )}
          </div>
        )}

        {/* Main Body */}
        <div className="flex-1 flex min-h-0 overflow-hidden relative">
          <main className="flex-1 relative min-w-0 h-full overflow-hidden bg-[#161b22]">
            {/* Persistent 1:1 T3 Code Workspace Iframe (always mounted!) */}
            <div
              className={`absolute inset-0 flex flex-col ${
                activeView === 'chat'
                  ? 'visible opacity-100 z-10'
                  : 'invisible opacity-0 pointer-events-none z-0'
              }`}
            >
              {iframeReadyUrl ? (
                <iframe
                  ref={iframeRef}
                  src={iframeReadyUrl}
                  title="T3 Code KI-Workspace"
                  className="w-full h-full border-0 bg-[#161b22]"
                  allow="clipboard-read; clipboard-write; microphone"
                  onLoad={() => {
                    sendToT3Iframe({
                      type: 'lernapp:set-embed-chrome',
                      hideSidebar: snapshot.settings.hideT3SidebarInEmbed
                    })
                    sendToT3Iframe({
                      type: 'lernapp:set-due-reminders',
                      reminders: (snapshot.dueReminders || []).map((r) => ({ id: r.id, title: r.title }))
                    })
                  }}
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-3">
                  <div className="h-8 w-8 rounded-full border-2 border-sky-400 border-t-transparent animate-spin" />
                  <h2 className="text-base font-semibold text-white">Starte 1:1 T3 Code Engine…</h2>
                  <p className="text-xs text-slate-400 max-w-sm">
                    Verbinde lokalen T3 Code Server mit aktivem Internet-Guard Proxy.
                  </p>
                  {snapshot.t3Status.error && (
                    <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-2 text-xs text-rose-200 max-w-md">
                      {snapshot.t3Status.error}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Hub Overview */}
            {inHub && (
              <div className="absolute inset-0 z-20 bg-[#161b22]">
                <HubView
                  appTitle={snapshot.settings.appTitle}
                  spaces={snapshot.spaces}
                  modules={snapshot.modules}
                  tasks={snapshot.tasks}
                  lists={snapshot.lists || []}
                  dueReminders={snapshot.dueReminders || []}
                  routines={snapshot.routines || []}
                  briefing={briefing}
                  threads={snapshot.threads}
                  cards={snapshot.cards}
                  voiceSettings={snapshot.settings.voice}
                  isVoiceListening={isVoiceListening}
                  isVoiceThinking={isVoiceThinking}
                  liveTranscript={liveTranscript}
                  voiceFeedback={voiceFeedback}
                  onSelectSpace={handleSelectSpace}
                  onOpenLists={(tabName) => {
                    setListsInitialTab(tabName || 'todos')
                    setActiveView('lists')
                  }}
                  onRunRoutine={handleRunRoutine}
                  onSpeakBriefing={async () => {
                    const fresh = await api.getDailyBriefing(true).catch(() => briefing)
                    if (fresh) {
                      setBriefing(fresh)
                      showToast(fresh.spokenSummary, 7000)
                      speakText(fresh.spokenSummary, snapshot.settings.voice, api.getToken(), true)
                    }
                  }}
                  onAddSpace={() => {
                    setEditingSpace(null)
                    setShowSpaceModal(true)
                  }}
                  onEditSpace={(sp) => {
                    setEditingSpace(sp)
                    setShowSpaceModal(true)
                  }}
                  onSelectThread={handleSelectThread}
                  onRunCommandText={executeVoiceOrTextCommand}
                  onTriggerVoiceCommand={handleTriggerVoiceCommand}
                  onOpenVoiceSettings={() => {
                    setSettingsInitialTab('voice')
                    setActiveView('settings')
                  }}
                />
              </div>
            )}

            {activeView === 'today' && (
              <div className="absolute inset-0 z-20 bg-[#161b22]">
                <TodayView
                  modules={spaceModules}
                  tasks={spaceTasks}
                  cards={snapshot.cards}
                  threads={spaceThreads}
                  stats={snapshot.stats}
                  voiceSettings={snapshot.settings.voice}
                  showAnkiAndExams={activeSpace.features.anki || activeSpace.features.exams}
                  onLocalWhisperTranscribe={transcribeWithLocalWhisper}
                  onRefresh={() => fetchSnapshot(false)}
                  onStartAnkiReview={(modId) => {
                    setAnkiStudyModuleId(modId || '__ALL__')
                    setActiveView('anki')
                  }}
                  onSelectThread={handleSelectThread}
                  onSelectModuleChat={(modId) => {
                    setActiveModuleId(modId)
                    setActiveThreadId(null)
                    const mod = snapshot.modules.find((m) => m.id === modId) || null
                    selectT3Project(mod)
                  }}
                />
              </div>
            )}

            {activeView === 'lists' && (
              <div className="absolute inset-0 z-20 bg-[#161b22]">
                <ListsAndRemindersView
                  spaces={snapshot.spaces}
                  modules={snapshot.modules}
                  tasks={snapshot.tasks}
                  lists={snapshot.lists || []}
                  reminders={snapshot.reminders || []}
                  dueReminders={snapshot.dueReminders || []}
                  inbox={snapshot.inbox || []}
                  routines={snapshot.routines || []}
                  activeSpaceId={activeSpace.id}
                  voiceSettings={snapshot.settings.voice}
                  initialTab={listsInitialTab}
                  initialListId={listsInitialId}
                  onLocalWhisperTranscribe={transcribeWithLocalWhisper}
                  onRunRoutine={handleRunRoutine}
                  onRefresh={() => fetchSnapshot(false)}
                  onSelectModuleChat={(modId) => {
                    const mod = snapshot.modules.find((m) => m.id === modId) || null
                    if (mod) setActiveSpaceId(mod.spaceId)
                    setActiveModuleId(modId)
                    setActiveThreadId(null)
                    selectT3Project(mod)
                  }}
                />
              </div>
            )}

            {activeView === 'anki' && (
              <div className="absolute inset-0 z-20 bg-[#161b22]">
                <AnkiBrowserView
                  modules={spaceModules}
                  cards={snapshot.cards}
                  voiceSettings={snapshot.settings.voice}
                  initialStudyModuleId={ankiStudyModuleId}
                  onClearInitialStudy={() => setAnkiStudyModuleId(null)}
                  onStudyModeChange={setInAnkiStudy}
                  onTriggerVoiceCommand={handleTriggerVoiceCommand}
                  onLocalWhisperTranscribe={transcribeWithLocalWhisper}
                  voiceActionSignal={ankiVoiceSignal}
                  onRefresh={() => fetchSnapshot(false)}
                />
              </div>
            )}

            {activeView === 'stats' && (
              <div className="absolute inset-0 z-20 bg-[#161b22]">
                <StatsView stats={snapshot.stats} />
              </div>
            )}

            {activeView === 'settings' && (
              <div className="absolute inset-0 z-20 bg-[#161b22]">
                <SettingsView
                  platform={snapshot.platform}
                  storagePaths={snapshot.storagePaths}
                  effectiveAllowedRoots={snapshot.effectiveAllowedRoots || []}
                  spaces={snapshot.spaces}
                  settings={snapshot.settings}
                  t3Status={snapshot.t3Status}
                  internetLogs={snapshot.internetLogs}
                  appLaunchLogs={snapshot.appLaunchLogs || []}
                  sessionAllowedDomains={snapshot.sessionAllowedDomains}
                  initialTab={settingsInitialTab}
                  whisperState={whisperState}
                  onLoadWhisper={handleLoadWhisper}
                  onUnloadWhisper={handleUnloadWhisper}
                  onRefresh={() => fetchSnapshot(false)}
                  onOpenT3Settings={handleOpenT3Settings}
                />
              </div>
            )}
          </main>

          {!inHub && (
            <RightPanel
              tab={rightPanel}
              module={activeModule}
              tasks={snapshot.tasks}
              cards={snapshot.cards}
              voiceSettings={snapshot.settings.voice}
              onLocalWhisperTranscribe={transcribeWithLocalWhisper}
              onClose={() => setRightPanel(null)}
              onRefresh={() => fetchSnapshot(false)}
              onOpenAnkiStudy={(modId) => {
                setAnkiStudyModuleId(modId)
                setActiveView('anki')
              }}
            />
          )}
        </div>
      </div>

      {/* Add / Edit Module or Project Modal */}
      {showModuleModal && (
        <ModuleModal
          space={activeSpace}
          editingModule={editingModule}
          existingPaths={snapshot.modules.map((m) => m.folderPath).filter(Boolean)}
          onClose={() => {
            setShowModuleModal(false)
            setEditingModule(null)
          }}
          onSaved={() => fetchSnapshot(true)}
        />
      )}

      {/* Add / Edit Workspace Space Modal */}
      {showSpaceModal && (
        <SpaceModal
          editingSpace={editingSpace}
          canDelete={snapshot.spaces.length > 1}
          onClose={() => {
            setShowSpaceModal(false)
            setEditingSpace(null)
          }}
          onSaved={async (createdId) => {
            await fetchSnapshot(false)
            if (createdId) {
              setActiveSpaceId(createdId)
              setActiveView('chat')
            }
          }}
        />
      )}

      {/* Live Human-in-the-Loop Internet Permission Modal */}
      <InternetApprovalModal
        approvals={snapshot.pendingInternetApprovals}
        onDecide={async (id, action) => {
          await api.resolveInternetApproval(id, action)
        }}
      />

      {/* Personal OS Assistant Drawer (History, Sandbox Content Search, Chat->Anki) */}
      <AssistantHistoryDrawer
        open={assistantDrawerOpen}
        initialTab={assistantDrawerTab}
        history={snapshot.assistantHistory || []}
        initialSearchQuery={searchDrawerQuery}
        initialSearchHits={searchDrawerHits}
        activeModule={activeModule}
        modules={snapshot.modules}
        voiceSettings={snapshot.settings.voice}
        onClose={() => setAssistantDrawerOpen(false)}
        onRefresh={() => fetchSnapshot(false)}
        onRequestLastAssistantText={(cb) => {
          lastAssistantTextCallbackRef.current = cb
          sendToT3Iframe({ type: 'lernapp:read-last-assistant' })
          setTimeout(() => {
            if (lastAssistantTextCallbackRef.current === cb) {
              lastAssistantTextCallbackRef.current = null
              cb('')
            }
          }, 1500)
        }}
        onShowToast={(msg) => showToast(msg)}
      />
    </div>
  )
}
