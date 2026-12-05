import React, { useState } from 'react'
import {
  ArrowRight,
  BellRing,
  Calendar,
  Clock,
  Database,
  FolderOpen,
  ListTodo,
  MessageSquare,
  Mic,
  MicOff,
  Pencil,
  Play,
  Plus,
  Send,
  Sparkles,
  Volume2,
  Zap
} from 'lucide-react'
import type {
  AnkiCard,
  CustomList,
  DailyBriefingData,
  LearningModule,
  PersonalRoutine,
  Reminder,
  StudyTask,
  T3ThreadSummary,
  VoiceSettings,
  WorkspaceSpace
} from '@shared/types'
import { renderSpaceIcon } from './SpaceRail'

interface Props {
  appTitle: string
  spaces: WorkspaceSpace[]
  modules: LearningModule[]
  tasks: StudyTask[]
  lists: CustomList[]
  dueReminders: Reminder[]
  routines: PersonalRoutine[]
  briefing: DailyBriefingData | null
  threads: T3ThreadSummary[]
  cards: AnkiCard[]
  voiceSettings: VoiceSettings
  isVoiceListening: boolean
  isVoiceThinking?: boolean
  liveTranscript: string
  voiceFeedback: string | null
  onSelectSpace: (spaceId: string) => void
  onOpenLists: (tab?: 'todos' | 'lists' | 'reminders' | 'inbox' | 'routines') => void
  onRunRoutine: (routineId: string) => void
  onSpeakBriefing: () => void
  onAddSpace: () => void
  onEditSpace: (space: WorkspaceSpace) => void
  onSelectThread: (thread: T3ThreadSummary) => void
  onRunCommandText: (text: string) => void
  onTriggerVoiceCommand: () => void
  onOpenVoiceSettings: () => void
}

export const HubView: React.FC<Props> = ({
  appTitle,
  spaces,
  modules,
  tasks,
  lists,
  dueReminders,
  routines,
  briefing,
  threads,
  cards,
  voiceSettings,
  isVoiceListening,
  isVoiceThinking = false,
  liveTranscript,
  voiceFeedback,
  onSelectSpace,
  onOpenLists,
  onRunRoutine,
  onSpeakBriefing,
  onAddSpace,
  onEditSpace,
  onSelectThread,
  onRunCommandText,
  onTriggerVoiceCommand,
  onOpenVoiceSettings
}) => {
  const [commandInput, setCommandInput] = useState('')
  const nowMs = Date.now()

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!commandInput.trim()) return
    onRunCommandText(commandInput.trim())
    setCommandInput('')
  }

  const openTasks = tasks.filter((t) => !t.completed).slice(0, 5)
  const recentThreads = threads.filter((t) => !t.settled).slice(0, 5)

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-10 max-w-6xl mx-auto space-y-8">
      {/* Hero + Voice Command Bar */}
      <div className="text-center space-y-4 pt-2">
        <div className="inline-flex items-center gap-2 rounded-full bg-sky-500/10 border border-sky-400/25 px-3.5 py-1 text-xs text-sky-300">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{appTitle || 'KI-Hub'} • 1:1 T3 Code + Sprachsteuerung</span>
        </div>

        <h1 className="text-2xl lg:text-3xl font-bold text-white tracking-tight">
          Womit möchtest du dich heute beschäftigen?
        </h1>

        <form
          onSubmit={handleSubmit}
          className="max-w-2xl mx-auto flex items-center gap-2 rounded-2xl bg-[#1d242e] border border-[#2f3b4d] focus-within:border-sky-400/60 p-2 shadow-xl"
        >
          <button
            type="button"
            onClick={onTriggerVoiceCommand}
            title="Sprachbefehl sprechen (Alt+Space)"
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-all ${
              isVoiceListening
                ? 'bg-rose-500 text-white animate-pulse'
                : 'bg-sky-500/15 text-sky-300 hover:bg-sky-500/25'
            }`}
          >
            {isVoiceListening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </button>

          <input
            type="text"
            value={isVoiceListening && liveTranscript ? liveTranscript : commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            placeholder={
              isVoiceListening
                ? 'Ich höre zu… sprich deinen Befehl oder Prompt'
                : 'Sprich oder tippe: „Öffne Projekte“, „Öffne Embedded Systems“, „Neue Aufgabe: …“'
            }
            className="flex-1 bg-transparent px-2 text-sm text-white placeholder-slate-500 focus:outline-none"
          />

          <button
            type="submit"
            disabled={!commandInput.trim()}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-35 px-4 text-xs font-semibold text-white transition-colors"
          >
            <Send className="h-3.5 w-3.5" />
            Los
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-slate-400">
          <span>Sprich natürlich:</span>
          {[
            'Was steht an?',
            'Öffne Projekte',
            'Füge Milch zur Einkaufsliste hinzu',
            'Erinnere mich jeden Monatsende an die Abrechnung'
          ].map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => onRunCommandText(example)}
              className="rounded-full bg-[#1c232d] hover:bg-[#26303f] border border-[#2b3647] px-2.5 py-0.5 text-slate-300 transition-colors"
            >
              „{example}“
            </button>
          ))}
          <button
            type="button"
            onClick={onOpenVoiceSettings}
            className="inline-flex items-center gap-1 rounded-full bg-[#1c232d] hover:bg-[#26303f] border border-[#2b3647] px-2.5 py-0.5 text-sky-300 transition-colors"
          >
            <Volume2 className="h-3 w-3" />
            {voiceSettings.smartRouterEnabled ? `KI-Gehirn (${voiceSettings.routerProvider === 'ollama' ? voiceSettings.routerModel : voiceSettings.routerProvider})` : 'Basis-Befehle'}
          </button>
        </div>

        {(isVoiceThinking || voiceFeedback) && (
          <div className="max-w-xl mx-auto rounded-xl bg-sky-500/15 border border-sky-500/30 px-4 py-2 text-xs text-sky-200">
            {isVoiceThinking ? 'KI-Sprachgehirn denkt nach…' : voiceFeedback}
          </div>
        )}

        {dueReminders.length > 0 && (
          <button
            type="button"
            onClick={() => onOpenLists('reminders')}
            className="max-w-2xl mx-auto w-full flex items-center justify-between gap-3 rounded-xl bg-amber-500/12 hover:bg-amber-500/18 border border-amber-400/35 px-4 py-2.5 text-left text-xs text-amber-100 transition-colors"
          >
            <span className="flex items-center gap-2">
              <BellRing className="h-4 w-4 text-amber-300 shrink-0" />
              <span>
                <strong>Übrigens ({dueReminders.length} fällig):</strong>{' '}
                {dueReminders.map((r) => r.title).join(' · ')}
              </span>
            </span>
            <span className="text-[11px] text-amber-300 shrink-0">Öffnen →</span>
          </button>
        )}
      </div>

      {/* Daily Briefing + Quick Routines */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                <Calendar className="h-3.5 w-3.5" />
                <span>{briefing?.greeting || 'Tagesbriefing'}</span>
              </div>
              <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                {briefing?.spokenSummary ||
                  'Klicke auf Vorlesen oder sag „Guten Morgen“ für dein kompaktes Tagesbriefing inkl. Kalender, ToDos & Anki.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onSpeakBriefing}
              className="flex items-center gap-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 px-3 py-1.5 text-xs font-medium text-sky-200 shrink-0"
            >
              <Volume2 className="h-3.5 w-3.5" />
              Vorlesen
            </button>
          </div>
          {briefing && briefing.todayEvents.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#283342]">
              {briefing.todayEvents.slice(0, 4).map((ev) => (
                <span
                  key={ev.id}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#161b22] border border-[#2a3441] px-2.5 py-1 text-[11px] text-slate-200"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ev.color }} />
                  {!ev.allDay && (
                    <span className="text-slate-400">
                      {new Date(ev.startAt).toLocaleTimeString('de-DE', {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </span>
                  )}
                  <span>{ev.title}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              Schnell-Routinen
            </span>
            <button
              type="button"
              onClick={() => onOpenLists('routines')}
              className="text-[11px] text-slate-400 hover:text-sky-300"
            >
              Verwalten
            </button>
          </div>
          <div className="space-y-1.5">
            {routines.slice(0, 3).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onRunRoutine(r.id)}
                className="w-full flex items-center justify-between rounded-xl bg-[#161b22] hover:bg-[#232c38] border border-[#2a3441] px-3 py-2 text-xs text-slate-200 transition-colors"
              >
                <span className="truncate font-medium">{r.name}</span>
                <Play className="h-3 w-3 text-sky-400 shrink-0" />
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Quick Organization Strip: Global ToDos, Custom Lists, Timers */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => onOpenLists('todos')}
          className="flex items-center justify-between rounded-2xl bg-[#1d242e] hover:bg-[#222b37] border border-[#2a3441] px-4 py-3 text-left transition-colors"
        >
          <div>
            <div className="text-xs font-semibold text-white flex items-center gap-1.5">
              <ListTodo className="h-3.5 w-3.5 text-sky-400" />
              Alle ToDos
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {tasks.filter((t) => !t.completed).length} offen (Global, Bereiche & Module)
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-slate-500" />
        </button>

        <button
          type="button"
          onClick={() => onOpenLists('lists')}
          className="flex items-center justify-between rounded-2xl bg-[#1d242e] hover:bg-[#222b37] border border-[#2a3441] px-4 py-3 text-left transition-colors"
        >
          <div>
            <div className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-violet-400" />
              Meine Listen
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {lists.length} Listen · per Sprache erweiterbar
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-slate-500" />
        </button>

        <button
          type="button"
          onClick={() => onOpenLists('reminders')}
          className="flex items-center justify-between rounded-2xl bg-[#1d242e] hover:bg-[#222b37] border border-[#2a3441] px-4 py-3 text-left transition-colors"
        >
          <div>
            <div className="text-xs font-semibold text-white flex items-center gap-1.5">
              <BellRing className="h-3.5 w-3.5 text-amber-400" />
              Timer & Erinnerungen
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              {dueReminders.length > 0
                ? `${dueReminders.length} fällig („Übrigens …“)`
                : 'Monatsende- & Timer-Erinnerungen'}
            </div>
          </div>
          <ArrowRight className="h-4 w-4 text-slate-500" />
        </button>
      </div>

      {/* Spaces Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-200">Deine Bereiche</h2>
          <button
            type="button"
            onClick={onAddSpace}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1d242e] hover:bg-[#273140] border border-[#2e3a4c] px-3 py-1.5 text-xs text-slate-200 transition-colors"
          >
            <Plus className="h-3.5 w-3.5 text-sky-400" />
            Neuer Bereich
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {spaces.map((space) => {
            const spaceModules = modules.filter((m) => m.spaceId === space.id)
            const modIds = new Set(spaceModules.map((m) => m.id))
            const spaceTasks = tasks.filter(
              (t) => !t.completed && (t.spaceId === space.id || (t.moduleId && modIds.has(t.moduleId)))
            )
            const spaceThreads = threads.filter((t) => t.moduleId && modIds.has(t.moduleId) && !t.settled)
            const dueCards = space.features.anki
              ? cards.filter((c) => Date.parse(c.dueAt) <= nowMs).length
              : 0

            return (
              <div
                key={space.id}
                onClick={() => onSelectSpace(space.id)}
                className="group relative rounded-2xl bg-[#1d242e] hover:bg-[#222b37] border border-[#2a3441] hover:border-[#3d4d63] p-5 cursor-pointer transition-all flex flex-col justify-between gap-4 shadow-lg"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className="flex h-11 w-11 items-center justify-center rounded-2xl border"
                      style={{
                        backgroundColor: `${space.color}1a`,
                        borderColor: `${space.color}44`,
                        color: space.color
                      }}
                    >
                      {renderSpaceIcon(space.icon, 'h-5 w-5')}
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onEditSpace(space)
                      }}
                      title="Bereich bearbeiten"
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-[#2d3848] hover:text-white opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div>
                    <h3 className="text-base font-semibold text-white flex items-center gap-2">
                      {space.name}
                      <ArrowRight className="h-4 w-4 text-slate-500 group-hover:text-sky-400 group-hover:translate-x-0.5 transition-all" />
                    </h3>
                    <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                      {space.description || 'Eigener KI-Arbeitsbereich mit eigenen Ordnerpfaden.'}
                    </p>
                  </div>

                  {space.defaultRootPath && (
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-500 truncate">
                      <FolderOpen className="h-3 w-3 shrink-0" />
                      <span className="truncate" title={space.defaultRootPath}>
                        {space.defaultRootPath}
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-[#283342] flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                  <span>
                    <strong className="text-white">{spaceModules.length}</strong>{' '}
                    {space.kind === 'learning' ? 'Module' : 'Projekte'}
                  </span>
                  <span>
                    <strong className="text-white">{spaceThreads.length}</strong> Threads
                  </span>
                  <span>
                    <strong className="text-white">{spaceTasks.length}</strong> Aufgaben
                  </span>
                  {space.features.anki && (
                    <span className="inline-flex items-center gap-1 text-sky-300 ml-auto">
                      <Database className="h-3 w-3" />
                      {dueCards} fällig
                    </span>
                  )}
                </div>
              </div>
            )
          })}

          {/* Add new space card */}
          <button
            type="button"
            onClick={onAddSpace}
            className="rounded-2xl border border-dashed border-[#334155] hover:border-sky-400/60 bg-[#181e27]/60 hover:bg-[#1d242e] p-5 flex flex-col items-center justify-center text-center gap-2 text-slate-400 hover:text-sky-300 transition-colors min-h-[190px]"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#212936]">
              <Plus className="h-5 w-5" />
            </div>
            <div className="text-sm font-medium">Eigenen Bereich hinzufügen</div>
            <p className="text-xs text-slate-500 max-w-[220px]">
              z. B. Homeserver, Alltag, Fußball-Taktik oder eigene Pfade
            </p>
          </button>
        </div>
      </div>

      {/* Bottom quick resume row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Zuletzt aktive KI-Threads</h3>
          {recentThreads.length === 0 ? (
            <p className="text-xs text-slate-500">
              Wähle oben einen Bereich aus und starte deinen nächsten KI-Thread.
            </p>
          ) : (
            <div className="space-y-1.5">
              {recentThreads.map((th) => {
                const mod = modules.find((m) => m.id === th.moduleId)
                const sp = mod ? spaces.find((s) => s.id === mod.spaceId) : null
                return (
                  <button
                    key={th.threadId}
                    type="button"
                    onClick={() => onSelectThread(th)}
                    className="w-full flex items-center gap-2.5 rounded-xl bg-[#161b22] hover:bg-[#232c38] border border-[#2a3441] px-3 py-2 text-left text-xs transition-colors"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                    <span className="flex-1 truncate text-slate-100">{th.title}</span>
                    {mod && (
                      <span className="text-[10px] text-slate-400 shrink-0">
                        {sp ? `${sp.name} · ` : ''}
                        {mod.name}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Nächste Aufgaben (alle Bereiche)</h3>
          {openTasks.length === 0 ? (
            <p className="text-xs text-slate-500">
              Keine offenen Aufgaben. Du kannst per Sprache sagen: „Neue Aufgabe: …“
            </p>
          ) : (
            <div className="space-y-1.5">
              {openTasks.map((t) => {
                const mod = modules.find((m) => m.id === t.moduleId)
                return (
                  <div
                    key={t.id}
                    className="flex items-center gap-2.5 rounded-xl bg-[#161b22] border border-[#2a3441] px-3 py-2 text-xs"
                  >
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: mod?.color || '#38bdf8' }}
                    />
                    <span className="flex-1 truncate text-slate-200">{t.title}</span>
                    {mod && <span className="text-[10px] text-slate-400">{mod.name}</span>}
                    {t.estimatedMinutes && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-500">
                        <Clock className="h-3 w-3" />
                        {t.estimatedMinutes}m
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
