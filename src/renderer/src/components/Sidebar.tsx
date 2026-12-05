import React, { useMemo, useState } from 'react'
import {
  Search,
  FolderPlus,
  SquarePen,
  ChevronRight,
  ChevronDown,
  Plus,
  Calendar,
  Database,
  Settings,
  BarChart2,
  MessageSquare,
  CheckCircle2,
  Circle,
  BookOpen,
  Shield,
  ShieldOff,
  Clock,
  ListTodo,
  Pencil,
  Trash2,
  Pin
} from 'lucide-react'
import type {
  AnkiCard,
  AppSettings,
  LearningModule,
  StudyTask,
  T3ThreadSummary,
  WorkspaceSpace
} from '@shared/types'
import { renderSpaceIcon } from './SpaceRail'
import { DictateButton } from './DictateButton'

export type MainViewMode = 'hub' | 'chat' | 'today' | 'lists' | 'anki' | 'settings' | 'stats'

interface Props {
  space: WorkspaceSpace
  settings: AppSettings
  modules: LearningModule[]
  tasks: StudyTask[]
  threads: T3ThreadSummary[]
  cards: AnkiCard[]
  dueRemindersCount?: number
  activeView: MainViewMode
  activeModuleId: string | null
  activeThreadId: string | null
  onSelectView: (view: MainViewMode) => void
  onSelectModule: (moduleId: string | null) => void
  onSelectThread: (thread: T3ThreadSummary) => void
  onNewThreadForModule: (module: LearningModule | null) => void
  onOpenAddModule: () => void
  onEditSpace: (space: WorkspaceSpace) => void
  onEditModule: (module: LearningModule) => void
  onDeleteModule: (module: LearningModule) => void
  onTogglePinModule: (module: LearningModule) => void
  onQuickCreateTask: (moduleId: string, title: string, estimatedMinutes?: number) => Promise<void>
  onToggleTask: (task: StudyTask) => Promise<void>
  onLocalWhisperTranscribe?: (onDone: (text: string) => void) => Promise<void>
}

function formatDueCompact(task: StudyTask): string {
  if (task.estimatedMinutes) return `${task.estimatedMinutes}m`
  if (!task.dueAt) return ''
  const diffMs = Date.parse(task.dueAt) - Date.now()
  const diffDays = Math.round(diffMs / 86400000)
  if (diffDays < 0) return `${Math.abs(diffDays)}T überf.`
  if (diffDays === 0) return 'Heute'
  if (diffDays === 1) return 'Morgen'
  return new Date(task.dueAt).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })
}

function formatRelTime(iso: string): string {
  const diffMin = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60000))
  if (diffMin < 60) return `${diffMin}m`
  const diffH = Math.round(diffMin / 60)
  if (diffH < 24) return `${diffH}h`
  return `${Math.round(diffH / 24)}d`
}

export const Sidebar: React.FC<Props> = ({
  space,
  settings,
  modules,
  tasks,
  threads,
  cards,
  dueRemindersCount = 0,
  activeView,
  activeModuleId,
  activeThreadId,
  onSelectView,
  onSelectModule,
  onSelectThread,
  onNewThreadForModule,
  onOpenAddModule,
  onEditSpace,
  onEditModule,
  onDeleteModule,
  onTogglePinModule,
  onQuickCreateTask,
  onToggleTask,
  onLocalWhisperTranscribe
}) => {
  const [search, setSearch] = useState('')
  const [expandedModules, setExpandedModules] = useState<Set<string>>(new Set())
  const [settledOpen, setSettledOpen] = useState(false)
  const [addingTaskFor, setAddingTaskFor] = useState<string | null>(null)
  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [newTaskMins, setNewTaskMins] = useState('')

  const nowMs = Date.now()
  const q = search.trim().toLowerCase()

  const dueCardsTotal = useMemo(
    () => cards.filter((c) => Date.parse(c.dueAt) <= nowMs).length,
    [cards, nowMs]
  )

  const settledThreads = useMemo(() => threads.filter((t) => t.settled), [threads])
  const completedTasks = useMemo(() => tasks.filter((t) => t.completed), [tasks])
  const settledCount = settledThreads.length + completedTasks.length

  const pinnedModule = useMemo(() => modules.find((m) => m.pinned) || null, [modules])
  const nextUrgentTask = useMemo(() => {
    const open = tasks.filter((t) => !t.completed)
    open.sort((a, b) => {
      const da = a.dueAt ? Date.parse(a.dueAt) : Number.MAX_SAFE_INTEGER
      const db = b.dueAt ? Date.parse(b.dueAt) : Number.MAX_SAFE_INTEGER
      return da - db
    })
    return open[0] || null
  }, [tasks])

  const filteredModules = useMemo(() => {
    if (!q) return modules
    return modules.filter((mod) => {
      if (mod.name.toLowerCase().includes(q)) return true
      if (tasks.some((t) => t.moduleId === mod.id && t.title.toLowerCase().includes(q))) return true
      if (threads.some((t) => t.moduleId === mod.id && t.title.toLowerCase().includes(q))) return true
      return false
    })
  }, [modules, tasks, threads, q])

  const toggleExpand = (id: string) => {
    setExpandedModules((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleTaskSubmit = async (e: React.FormEvent, moduleId: string) => {
    e.preventDefault()
    if (!newTaskTitle.trim()) return
    const mins = newTaskMins ? Number(newTaskMins) : undefined
    await onQuickCreateTask(moduleId, newTaskTitle.trim(), mins)
    setNewTaskTitle('')
    setNewTaskMins('')
    setAddingTaskFor(null)
  }

  const isTempAllowed =
    Boolean(settings.internetPolicy.temporaryAllowUntil) &&
    Date.parse(settings.internetPolicy.temporaryAllowUntil || '') > nowMs
  const isBlocked = settings.internetPolicy.mode !== 'allow_all' && !isTempAllowed

  return (
    <aside className="w-[262px] shrink-0 flex flex-col bg-[#1c232d] border-r border-[#2a3441] select-none h-full">
      {/* Space Header matching reference photo */}
      <div className="flex items-center justify-between gap-2 px-4 pt-3.5 pb-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border"
            style={{
              backgroundColor: `${space.color}1e`,
              borderColor: `${space.color}44`,
              color: space.color
            }}
          >
            {renderSpaceIcon(space.icon, 'h-3.5 w-3.5')}
          </div>
          <span className="text-[14px] font-semibold tracking-tight text-slate-100 truncate">
            {space.name}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onEditSpace(space)}
          title="Bereichs-Einstellungen & Standardpfad bearbeiten"
          className="rounded-md p-1 text-slate-500 hover:bg-[#2a3545] hover:text-slate-200 transition-colors"
        >
          <Pencil className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Search + Add Module + New Thread row */}
      <div className="flex items-center gap-1.5 px-3 pb-2.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search"
            className="w-full rounded-lg bg-[#232c38]/80 border border-transparent focus:border-[#3a485c] pl-8 pr-2.5 py-1.5 text-xs text-slate-200 placeholder-slate-400 focus:outline-none"
          />
        </div>
        <button
          onClick={onOpenAddModule}
          title="Neues Modul hinzufügen"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-[#2a3545] hover:text-slate-100 transition-colors"
        >
          <FolderPlus className="h-4 w-4" />
        </button>
        <button
          onClick={() => onNewThreadForModule(null)}
          title="Neuer KI-Thread (ohne Modul)"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-[#2a3545] hover:text-slate-100 transition-colors"
        >
          <SquarePen className="h-4 w-4" />
        </button>
      </div>

      {/* Pinned / Next Focus Quick Card (matching top card in reference photo) */}
      {(pinnedModule || nextUrgentTask) && (
        <div className="px-3 pb-2.5">
          <button
            type="button"
            onClick={() => {
              if (pinnedModule) {
                onSelectModule(pinnedModule.id)
                onSelectView('chat')
              } else if (nextUrgentTask) {
                if (nextUrgentTask.moduleId) {
                  onSelectModule(nextUrgentTask.moduleId)
                  onSelectView('chat')
                } else {
                  onSelectView('lists')
                }
              }
            }}
            className="w-full text-left rounded-xl bg-[#27313f]/80 hover:bg-[#2e3a4a] border border-[#344154]/80 px-3 py-2.5 transition-colors"
          >
            {pinnedModule ? (
              <>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Pin className="h-3 w-3 text-sky-400" />
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: pinnedModule.color }}
                  />
                  <span className="font-medium text-slate-300 truncate">{pinnedModule.name}</span>
                </div>
                <div className="mt-1 text-xs font-medium text-slate-100 truncate">
                  {tasks.find((t) => t.moduleId === pinnedModule.id && !t.completed)?.title ||
                    'Weiterlernen im Modul'}
                </div>
              </>
            ) : (
              nextUrgentTask && (
                <>
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{
                        backgroundColor:
                          modules.find((m) => m.id === nextUrgentTask.moduleId)?.color || '#38bdf8'
                      }}
                    />
                    <span className="truncate">
                      {modules.find((m) => m.id === nextUrgentTask.moduleId)?.name || 'Aufgabe'}
                    </span>
                    <span className="ml-auto text-[10px] text-amber-300">
                      {formatDueCompact(nextUrgentTask)}
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-100 truncate">
                    {nextUrgentTask.title}
                  </div>
                </>
              )
            )}
          </button>
        </div>
      )}

      <div className="mx-3 border-t border-[#2a3441]" />

      {/* Scrollable Modules + Threads + Tasks List */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
        {filteredModules.length === 0 ? (
          <div className="px-3 py-6 text-center space-y-2.5">
            <p className="text-xs text-slate-400 leading-relaxed">
              {modules.length === 0
                ? space.kind === 'learning'
                  ? 'Noch keine Module angelegt. Füge deine eigenen Fächer und Materialordner hinzu.'
                  : 'Noch keine Projekte in diesem Bereich. Füge beliebige Ordnerpfade von deinem PC hinzu.'
                : 'Keine Treffer für deine Suche.'}
            </p>
            {modules.length === 0 && (
              <button
                onClick={onOpenAddModule}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600/90 hover:bg-sky-500 px-3 py-1.5 text-xs font-medium text-white transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                {space.kind === 'learning' ? 'Modul hinzufügen' : 'Projekt hinzufügen'}
              </button>
            )}
          </div>
        ) : (
          filteredModules.map((mod) => {
            const modTasks = tasks.filter(
              (t) =>
                t.moduleId === mod.id &&
                !t.completed &&
                (!q || t.title.toLowerCase().includes(q) || mod.name.toLowerCase().includes(q))
            )
            const modThreads = threads.filter(
              (t) =>
                t.moduleId === mod.id &&
                !t.settled &&
                (!q || t.title.toLowerCase().includes(q) || mod.name.toLowerCase().includes(q))
            )
            const badgeCount = modTasks.length + modThreads.length
            const isExpanded = expandedModules.has(mod.id) || Boolean(q)
            const isSelected = activeView === 'chat' && activeModuleId === mod.id

            return (
              <div key={mod.id} className="space-y-0.5">
                <div
                  className={`group flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#2a3544] text-white'
                      : 'text-slate-300 hover:bg-[#232c38] hover:text-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleExpand(mod.id)
                    }}
                    className="p-0.5 text-slate-500 hover:text-slate-200"
                  >
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </button>

                  <div
                    onClick={() => {
                      onSelectModule(mod.id)
                      onSelectView('chat')
                      if (!expandedModules.has(mod.id)) {
                        toggleExpand(mod.id)
                      }
                    }}
                    className="flex flex-1 items-center gap-2 min-w-0"
                  >
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: mod.color }}
                    />
                    <span className="truncate font-medium">{mod.name}</span>
                  </div>

                  {/* Hover actions (pin/edit/delete) */}
                  <div className="hidden group-hover:flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onTogglePinModule(mod)
                      }}
                      title={mod.pinned ? 'Loslösen' : 'Oben anpinnen'}
                      className={`p-1 rounded hover:bg-[#344154] ${
                        mod.pinned ? 'text-sky-400' : 'text-slate-400'
                      }`}
                    >
                      <Pin className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onEditModule(mod)
                      }}
                      title="Modul bearbeiten"
                      className="p-1 rounded text-slate-400 hover:bg-[#344154] hover:text-white"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        onDeleteModule(mod)
                      }}
                      title="Modul entfernen"
                      className="p-1 rounded text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>

                  {/* Count pill like reference image */}
                  <span className="flex h-4 min-w-[18px] items-center justify-center rounded-full bg-[#2a3545] px-1.5 text-[10px] font-semibold text-slate-300">
                    {badgeCount}
                  </span>

                  {/* + button for new AI thread in this module */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onNewThreadForModule(mod)
                    }}
                    title={`Neuer KI-Thread in ${mod.name}`}
                    className="rounded p-0.5 text-slate-400 hover:bg-[#344154] hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Expanded contents: AI Threads + Upcoming Tasks */}
                {isExpanded && (
                  <div className="ml-4 pl-2.5 border-l border-[#2a3441] space-y-0.5 py-0.5">
                    {/* Upcoming tasks */}
                    {modTasks.map((task) => (
                      <div
                        key={task.id}
                        className="group/task flex items-center gap-2 rounded-md px-2 py-1 text-xs text-slate-300 hover:bg-[#232c38]"
                      >
                        <button
                          type="button"
                          onClick={() => onToggleTask(task)}
                          className="text-slate-500 hover:text-emerald-400 shrink-0"
                          title="Als erledigt markieren"
                        >
                          <Circle className="h-3.5 w-3.5" />
                        </button>
                        <span className="flex-1 truncate">{task.title}</span>
                        {formatDueCompact(task) && (
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {formatDueCompact(task)}
                          </span>
                        )}
                      </div>
                    ))}

                    {/* AI Threads from T3 Code */}
                    {modThreads.map((th) => {
                      const isActiveTh = activeView === 'chat' && activeThreadId === th.threadId
                      return (
                        <button
                          key={th.threadId}
                          type="button"
                          onClick={() => onSelectThread(th)}
                          className={`w-full flex items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                            isActiveTh
                              ? 'bg-sky-500/15 text-sky-200'
                              : 'text-slate-300 hover:bg-[#232c38] hover:text-white'
                          }`}
                        >
                          <MessageSquare
                            className={`h-3 w-3 shrink-0 ${
                              th.status === 'running' ? 'text-amber-400 animate-pulse' : 'text-slate-500'
                            }`}
                          />
                          <span className="flex-1 truncate">{th.title}</span>
                          <span className="text-[10px] text-slate-500 shrink-0">
                            {formatRelTime(th.updatedAt)}
                          </span>
                        </button>
                      )
                    })}

                    {/* Quick add task inline */}
                    {addingTaskFor === mod.id ? (
                      <form
                        onSubmit={(e) => handleTaskSubmit(e, mod.id)}
                        className="p-1.5 rounded-lg bg-[#161b22] border border-[#2d3746] space-y-1.5"
                      >
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={newTaskTitle}
                            onChange={(e) => setNewTaskTitle(e.target.value)}
                            placeholder="Anstehende Aufgabe…"
                            className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
                            autoFocus
                          />
                          <DictateButton
                            voiceSettings={settings.voice}
                            onLocalWhisperTranscribe={onLocalWhisperTranscribe}
                            onTranscript={(txt) =>
                              setNewTaskTitle((prev) => (prev ? `${prev} ${txt}` : txt))
                            }
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            value={newTaskMins}
                            onChange={(e) => setNewTaskMins(e.target.value)}
                            placeholder="Min"
                            className="w-14 rounded bg-[#1c232d] px-1.5 py-0.5 text-[11px] text-slate-200 focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="ml-auto rounded bg-sky-600 px-2 py-0.5 text-[11px] font-medium text-white"
                          >
                            OK
                          </button>
                          <button
                            type="button"
                            onClick={() => setAddingTaskFor(null)}
                            className="rounded px-1.5 py-0.5 text-[11px] text-slate-400 hover:text-white"
                          >
                            ×
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setAddingTaskFor(mod.id)
                          setNewTaskTitle('')
                          setNewTaskMins('')
                        }}
                        className="w-full flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-slate-500 hover:text-slate-300 hover:bg-[#232c38]/60 transition-colors"
                      >
                        <Plus className="h-3 w-3" />
                        Aufgabe hinzufügen
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Bottom section matching reference photo */}
      <div className="border-t border-[#2a3441] px-2 py-2 space-y-0.5">
        {/* Settled accordion */}
        <button
          type="button"
          onClick={() => setSettledOpen((v) => !v)}
          className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs text-slate-400 hover:bg-[#232c38] hover:text-slate-200"
        >
          <span>Settled</span>
          <span className="flex items-center gap-1">
            <span>{settledCount}</span>
            {settledOpen ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </span>
        </button>

        {settledOpen && settledCount > 0 && (
          <div className="max-h-32 overflow-y-auto px-2 py-1 space-y-1">
            {settledThreads.map((th) => (
              <button
                key={th.threadId}
                type="button"
                onClick={() => onSelectThread(th)}
                className="w-full flex items-center gap-1.5 text-left text-[11px] text-slate-400 hover:text-slate-200 truncate"
              >
                <MessageSquare className="h-3 w-3 shrink-0" />
                <span className="truncate">{th.title}</span>
              </button>
            ))}
            {completedTasks.slice(0, 12).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onToggleTask(t)}
                className="w-full flex items-center gap-1.5 text-left text-[11px] text-slate-500 hover:text-slate-300 line-through truncate"
                title="Wieder öffnen"
              >
                <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500/70" />
                <span className="truncate">{t.title}</span>
              </button>
            ))}
          </div>
        )}

        {/* Heute */}
        <button
          type="button"
          onClick={() => onSelectView('today')}
          className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
            activeView === 'today'
              ? 'bg-[#2a3544] text-white font-medium'
              : 'text-slate-300 hover:bg-[#232c38] hover:text-white'
          }`}
        >
          <Calendar className="h-4 w-4 text-slate-400" />
          <span className="flex-1 text-left">Heute</span>
          {tasks.filter((t) => !t.completed).length > 0 && (
            <span className="text-[11px] text-slate-400">
              {tasks.filter((t) => !t.completed).length}
            </span>
          )}
        </button>

        {/* Listen, Globale ToDos & Timer */}
        <button
          type="button"
          onClick={() => onSelectView('lists')}
          className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
            activeView === 'lists'
              ? 'bg-[#2a3544] text-white font-medium'
              : 'text-slate-300 hover:bg-[#232c38] hover:text-white'
          }`}
        >
          <ListTodo className="h-4 w-4 text-slate-400" />
          <span className="flex-1 text-left">Listen & Timer</span>
          {dueRemindersCount > 0 && (
            <span className="rounded-full bg-amber-500/20 text-amber-300 px-1.5 py-0.5 text-[10px] font-semibold">
              {dueRemindersCount}
            </span>
          )}
        </button>

        {/* Anki-Browser (only when enabled in this Space) */}
        {space.features.anki && (
          <button
            type="button"
            onClick={() => onSelectView('anki')}
            className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
              activeView === 'anki'
                ? 'bg-[#2a3544] text-white font-medium'
                : 'text-slate-300 hover:bg-[#232c38] hover:text-white'
            }`}
          >
            <Database className="h-4 w-4 text-slate-400" />
            <span className="flex-1 text-left">Anki-Browser</span>
            {dueCardsTotal > 0 && (
              <span className="rounded-full bg-sky-500/20 text-sky-300 px-1.5 py-0.5 text-[10px] font-semibold">
                {dueCardsTotal}
              </span>
            )}
          </button>
        )}

        {/* Footer icon bar: Settings + Stats + Internet Guard Indicator */}
        <div className="flex items-center justify-between pt-1.5 px-1 border-t border-[#2a3441]/70">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onSelectView('settings')}
              title="Einstellungen (Internetsperre, Sprache & T3 Code Provider)"
              className={`rounded-lg p-1.5 transition-colors ${
                activeView === 'settings'
                  ? 'bg-[#2a3544] text-white'
                  : 'text-slate-400 hover:bg-[#232c38] hover:text-slate-100'
              }`}
            >
              <Settings className="h-4 w-4" />
            </button>
            {space.features.stats && (
              <button
                type="button"
                onClick={() => onSelectView('stats')}
                title="Lernstatistik"
                className={`rounded-lg p-1.5 transition-colors ${
                  activeView === 'stats'
                    ? 'bg-[#2a3544] text-white'
                    : 'text-slate-400 hover:bg-[#232c38] hover:text-slate-100'
                }`}
              >
                <BarChart2 className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => onSelectView('settings')}
            title="Internet-Kontrolle öffnen"
            className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium border transition-colors ${
              isBlocked
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : isTempAllowed
                  ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                  : 'bg-sky-500/15 border-sky-500/30 text-sky-300'
            }`}
          >
            {isBlocked ? (
              <>
                <Shield className="h-3 w-3" />
                <span>Lokal</span>
              </>
            ) : isTempAllowed ? (
              <>
                <Clock className="h-3 w-3" />
                <span>Temp</span>
              </>
            ) : (
              <>
                <ShieldOff className="h-3 w-3" />
                <span>Frei</span>
              </>
            )}
          </button>
        </div>
      </div>
    </aside>
  )
}
