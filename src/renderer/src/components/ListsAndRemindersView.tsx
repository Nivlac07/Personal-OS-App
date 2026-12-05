import React, { useEffect, useMemo, useState } from 'react'
import {
  Bell,
  BellRing,
  CheckCircle2,
  CheckSquare,
  Circle,
  Clock,
  Globe,
  Inbox,
  ListTodo,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Zap
} from 'lucide-react'
import type {
  CustomList,
  InboxNote,
  LearningModule,
  PersonalRoutine,
  Reminder,
  ReminderRecurrence,
  StudyTask,
  VoiceSettings,
  WorkspaceSpace
} from '@shared/types'
import { api } from '../api'
import { DictateButton } from './DictateButton'

export type ListsViewTab = 'todos' | 'lists' | 'reminders' | 'inbox' | 'routines'

interface Props {
  spaces: WorkspaceSpace[]
  modules: LearningModule[]
  tasks: StudyTask[]
  lists: CustomList[]
  reminders: Reminder[]
  dueReminders: Reminder[]
  inbox: InboxNote[]
  routines: PersonalRoutine[]
  activeSpaceId: string | null
  voiceSettings: VoiceSettings
  initialTab?: ListsViewTab
  initialListId?: string | null
  onLocalWhisperTranscribe?: (onDone: (text: string) => void) => Promise<void>
  onRunRoutine?: (routineId: string) => Promise<void>
  onRefresh: () => void
  onSelectModuleChat: (moduleId: string) => void
}

function formatRecurrenceBadge(r: Reminder): string {
  const time = r.timeOfDay || '09:00'
  switch (r.recurrence) {
    case 'monthly_end':
      return `Jeden Monatsende (${time})`
    case 'monthly_day':
      return `Jeden ${r.recurrenceValue || 1}. im Monat (${time})`
    case 'weekly': {
      const days = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
      return `Jeden ${days[r.recurrenceValue ?? 1] || 'Mo'} (${time})`
    }
    case 'daily':
      return `Täglich (${time})`
    case 'interval_minutes':
      return `Alle ${r.recurrenceValue || 60} Min.`
    default:
      return 'Einmalig / Timer'
  }
}

export const ListsAndRemindersView: React.FC<Props> = ({
  spaces,
  modules,
  tasks,
  lists,
  reminders,
  dueReminders,
  inbox,
  routines,
  activeSpaceId,
  voiceSettings,
  initialTab = 'todos',
  initialListId = null,
  onLocalWhisperTranscribe,
  onRunRoutine,
  onRefresh,
  onSelectModuleChat
}) => {
  const [tab, setTab] = useState<ListsViewTab>(initialTab)
  const [selectedListId, setSelectedListId] = useState<string | null>(initialListId || lists[0]?.id || null)

  // Inbox & Routine quick-add states
  const [inboxInput, setInboxInput] = useState('')
  const [inboxCat, setInboxCat] = useState<InboxNote['category']>('idea')
  const [newRoutineName, setNewRoutineName] = useState('')
  const [newRoutineTrigger, setNewRoutineTrigger] = useState('')
  const [newRoutineTimerMins, setNewRoutineTimerMins] = useState('30')
  const [newRoutineInternet, setNewRoutineInternet] = useState<'none' | 'block' | 'allow'>('none')
  const [newRoutineGaming, setNewRoutineGaming] = useState<'none' | 'on' | 'off'>('none')

  // ToDo state
  const [todoFilter, setTodoFilter] = useState<'all' | 'global' | 'space' | 'modules'>('all')
  const [showCompletedTodos, setShowCompletedTodos] = useState(false)
  const [todoScope, setTodoScope] = useState<string>('global')
  const [todoTitle, setTodoTitle] = useState('')
  const [todoPriority, setTodoPriority] = useState<'low' | 'medium' | 'high'>('medium')

  // List state
  const [newListName, setNewListName] = useState('')
  const [newItemText, setNewItemText] = useState('')

  // Reminder state
  const [remTitle, setRemTitle] = useState('')
  const [remRecurrence, setRemRecurrence] = useState<ReminderRecurrence>('monthly_end')
  const [remTimeOfDay, setRemTimeOfDay] = useState('09:00')
  const [remValue, setRemValue] = useState('30')
  const [remDueDateTime, setRemDueDateTime] = useState('')

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (initialListId && lists.some((l) => l.id === initialListId)) {
      setSelectedListId(initialListId)
      setTab('lists')
    } else if (!selectedListId && lists.length > 0) {
      setSelectedListId(lists[0].id)
    }
  }, [initialListId, lists, selectedListId])

  const selectedList = useMemo(
    () => lists.find((l) => l.id === selectedListId) || lists[0] || null,
    [lists, selectedListId]
  )

  const dueIds = useMemo(() => new Set(dueReminders.map((r) => r.id)), [dueReminders])

  const filteredTasks = useMemo(() => {
    return tasks
      .filter((t) => (showCompletedTodos ? true : !t.completed))
      .filter((t) => {
        if (todoFilter === 'global') return !t.moduleId && !t.spaceId
        if (todoFilter === 'space') return t.spaceId === activeSpaceId
        if (todoFilter === 'modules') return Boolean(t.moduleId)
        return true
      })
      .sort((a, b) => {
        if (a.completed !== b.completed) return a.completed ? 1 : -1
        const prioScore = { high: 0, medium: 1, low: 2 }
        if (prioScore[a.priority] !== prioScore[b.priority]) {
          return prioScore[a.priority] - prioScore[b.priority]
        }
        return Date.parse(b.createdAt) - Date.parse(a.createdAt)
      })
  }, [tasks, showCompletedTodos, todoFilter, activeSpaceId])

  const handleAddTodo = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!todoTitle.trim()) return
    let spaceId: string | null = null
    let moduleId: string | null = null
    if (todoScope.startsWith('space:')) {
      spaceId = todoScope.slice('space:'.length)
    } else if (todoScope.startsWith('module:')) {
      moduleId = todoScope.slice('module:'.length)
      const mod = modules.find((m) => m.id === moduleId)
      spaceId = mod?.spaceId ?? null
    }
    await api.createTask({
      title: todoTitle.trim(),
      spaceId,
      moduleId,
      priority: todoPriority
    })
    setTodoTitle('')
    onRefresh()
  }

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newListName.trim()) return
    const { list } = await api.createList({ name: newListName.trim() })
    setNewListName('')
    setSelectedListId(list.id)
    onRefresh()
  }

  const handleAddListItem = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedList || !newItemText.trim()) return
    const items = newItemText
      .split(/\s*(?:,|\n)\s*/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (items.length === 0) return
    await api.addListItems(selectedList.id, items)
    setNewItemText('')
    onRefresh()
  }

  const handleCreateReminder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!remTitle.trim()) return
    const isTimerOrInterval = remRecurrence === 'interval_minutes' || (remRecurrence === 'none' && !remDueDateTime)
    await api.createReminder({
      title: remTitle.trim(),
      recurrence: remRecurrence,
      recurrenceValue:
        isTimerOrInterval || remRecurrence === 'monthly_day' || remRecurrence === 'weekly'
          ? Number(remValue) || 1
          : null,
      timeOfDay:
        remRecurrence === 'daily' ||
        remRecurrence === 'weekly' ||
        remRecurrence === 'monthly_end' ||
        remRecurrence === 'monthly_day'
          ? remTimeOfDay || '09:00'
          : null,
      dueAt: remRecurrence === 'none' && remDueDateTime ? new Date(remDueDateTime).toISOString() : null
    })
    setRemTitle('')
    onRefresh()
  }

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      {/* Header + Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-sky-400 font-medium mb-1">
            <ListTodo className="h-3.5 w-3.5" />
            <span>Persönliche Organisation & KI-Erinnerungen</span>
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">ToDos, Listen & Timer</h1>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-[#1d242e] border border-[#2a3441] p-1 text-xs">
          <button
            type="button"
            onClick={() => setTab('todos')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'todos' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5" />
            Alle ToDos
            <span className="rounded-full bg-black/25 px-1.5 py-0.5 text-[10px]">
              {tasks.filter((t) => !t.completed).length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab('lists')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'lists' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <ListTodo className="h-3.5 w-3.5" />
            Meine Listen
            <span className="rounded-full bg-black/25 px-1.5 py-0.5 text-[10px]">
              {lists.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab('reminders')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'reminders' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Bell className="h-3.5 w-3.5" />
            Timer & Erinnerungen
            {dueReminders.length > 0 && (
              <span className="rounded-full bg-amber-500 text-slate-950 px-1.5 py-0.5 text-[10px] font-bold">
                {dueReminders.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('inbox')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'inbox' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Inbox className="h-3.5 w-3.5" />
            Inbox
            <span className="rounded-full bg-black/25 px-1.5 py-0.5 text-[10px]">
              {inbox.filter((n) => !n.processed).length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab('routines')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition-colors ${
              tab === 'routines' ? 'bg-sky-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Zap className="h-3.5 w-3.5" />
            Routinen
          </button>
        </div>
      </div>

      {/* Due Reminder Highlight Banner */}
      {dueReminders.length > 0 && (
        <div className="rounded-2xl bg-amber-500/12 border border-amber-400/35 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-200 text-sm font-semibold">
              <BellRing className="h-4 w-4 text-amber-300 animate-bounce" />
              <span>
                {dueReminders.length} fällige Erinnerung{dueReminders.length > 1 ? 'en' : ''} – warten auf deinen nächsten KI-Prompt („Übrigens …“)
              </span>
            </div>
            <button
              type="button"
              onClick={async () => {
                await api.consumeDueReminders(dueReminders.map((r) => r.id))
                onRefresh()
              }}
              className="rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 px-2.5 py-1 text-[11px] font-medium text-amber-100"
            >
              Alle abhaken
            </button>
          </div>
          <div className="space-y-1.5">
            {dueReminders.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#161b22]/80 border border-amber-400/20 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-medium text-white">Übrigens: {r.title}</span>
                  <span className="ml-2 text-[11px] text-amber-300/80">
                    ({formatRecurrenceBadge(r)})
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await api.snoozeReminder(r.id, 60)
                      onRefresh()
                    }}
                    className="rounded-lg bg-[#232c38] hover:bg-[#2d3848] px-2 py-1 text-[11px] text-slate-200"
                  >
                    +1 Std.
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.consumeDueReminders([r.id])
                      onRefresh()
                    }}
                    className="rounded-lg bg-emerald-600/80 hover:bg-emerald-500 px-2 py-1 text-[11px] text-white"
                  >
                    Erledigt
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 1: GLOBAL / SPACE / MODULE TODOS */}
      {tab === 'todos' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddTodo}
            className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4 flex flex-wrap items-center gap-2.5"
          >
            <select
              value={todoScope}
              onChange={(e) => setTodoScope(e.target.value)}
              className="rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-slate-200 focus:outline-none"
            >
              <option value="global">Global (Gesamt)</option>
              <optgroup label="Bereiche (Spaces)">
                {spaces.map((sp) => (
                  <option key={sp.id} value={`space:${sp.id}`}>
                    Bereich: {sp.name}
                  </option>
                ))}
              </optgroup>
              {modules.length > 0 && (
                <optgroup label="Module & Projekte">
                  {modules.map((m) => (
                    <option key={m.id} value={`module:${m.id}`}>
                      {m.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>

            <input
              type="text"
              value={todoTitle}
              onChange={(e) => setTodoTitle(e.target.value)}
              placeholder="Neues ToDo (global, für Bereich oder Modul)…"
              className="flex-1 min-w-[200px] rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />

            <DictateButton
              voiceSettings={voiceSettings}
              onLocalWhisperTranscribe={onLocalWhisperTranscribe}
              onTranscript={(txt) => setTodoTitle((p) => (p ? `${p} ${txt}` : txt))}
              size="sm"
              title="ToDo diktieren"
            />

            <select
              value={todoPriority}
              onChange={(e) => setTodoPriority(e.target.value as 'low' | 'medium' | 'high')}
              className="rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-slate-200 focus:outline-none"
            >
              <option value="high">Hoch</option>
              <option value="medium">Normal</option>
              <option value="low">Niedrig</option>
            </select>

            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-medium text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Hinzufügen
            </button>
          </form>

          {/* Filters */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'all', label: 'Alle' },
                  { id: 'global', label: 'Global' },
                  { id: 'space', label: 'Aktueller Bereich' },
                  { id: 'modules', label: 'Module / Projekte' }
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setTodoFilter(f.id)}
                  className={`rounded-lg px-2.5 py-1 border transition-colors ${
                    todoFilter === f.id
                      ? 'bg-sky-500/15 border-sky-400/50 text-sky-200'
                      : 'bg-[#1d242e] border-[#2a3441] text-slate-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={showCompletedTodos}
                onChange={(e) => setShowCompletedTodos(e.target.checked)}
              />
              Erledigte anzeigen
            </label>
          </div>

          <div className="space-y-2">
            {filteredTasks.length === 0 ? (
              <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-8 text-center text-xs text-slate-400">
                Keine Aufgaben in diesem Filter. Tipp: Sag per Sprache „Was steht an?“ oder „Neue Aufgabe global: …“.
              </div>
            ) : (
              filteredTasks.map((task) => {
                const mod = task.moduleId ? modules.find((m) => m.id === task.moduleId) : null
                const sp = task.spaceId ? spaces.find((s) => s.id === task.spaceId) : null
                return (
                  <div
                    key={task.id}
                    className="flex items-center gap-3 rounded-xl bg-[#1d242e] border border-[#2a3441] px-4 py-3 hover:border-[#39475a] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        await api.updateTask(task.id, { completed: !task.completed })
                        onRefresh()
                      }}
                      className={task.completed ? 'text-emerald-400' : 'text-slate-500 hover:text-emerald-400'}
                    >
                      {task.completed ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <Circle className="h-4 w-4" />
                      )}
                    </button>

                    <div className="flex-1 min-w-0">
                      <div
                        className={`text-sm ${
                          task.completed ? 'line-through text-slate-500' : 'text-slate-100'
                        }`}
                      >
                        {task.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-400">
                        {mod ? (
                          <button
                            type="button"
                            onClick={() => onSelectModuleChat(mod.id)}
                            className="inline-flex items-center gap-1 rounded-full bg-[#161b22] px-2 py-0.5 hover:text-sky-300"
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: mod.color }}
                            />
                            {mod.name}
                          </button>
                        ) : sp ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#161b22] px-2 py-0.5 text-slate-300">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: sp.color }}
                            />
                            Bereich: {sp.name}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 border border-sky-500/25 px-2 py-0.5 text-sky-300">
                            <Globe className="h-2.5 w-2.5" />
                            Global
                          </span>
                        )}
                        {task.priority === 'high' && (
                          <span className="text-rose-300 font-medium">• Priorität Hoch</span>
                        )}
                        {task.dueAt && (
                          <span>• {new Date(task.dueAt).toLocaleDateString('de-DE')}</span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteTask(task.id)
                        onRefresh()
                      }}
                      title="Aufgabe löschen"
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CUSTOM LISTS */}
      {tab === 'lists' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Left: Lists sidebar */}
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4 space-y-3">
            <h2 className="text-sm font-semibold text-white">Deine Listen</h2>
            <form onSubmit={handleCreateList} className="flex items-center gap-1.5">
              <input
                type="text"
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="Neue Liste (z. B. Einkauf, Ideen…)"
                className="flex-1 min-w-0 rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-xl bg-sky-600 hover:bg-sky-500 p-2 text-white shrink-0"
                title="Liste erstellen"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </form>

            <div className="space-y-1">
              {lists.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">
                  Noch keine Listen. Erstelle eine oben oder sag per Sprache: „Füge Hafermilch zur Einkaufsliste hinzu“.
                </p>
              ) : (
                lists.map((l) => {
                  const openCount = l.items.filter((i) => !i.checked).length
                  const active = selectedList?.id === l.id
                  return (
                    <div
                      key={l.id}
                      onClick={() => setSelectedListId(l.id)}
                      className={`group flex items-center gap-2 rounded-xl px-3 py-2 text-xs cursor-pointer transition-colors ${
                        active
                          ? 'bg-sky-500/15 border border-sky-400/40 text-white'
                          : 'bg-[#161b22] border border-transparent text-slate-300 hover:bg-[#232c38]'
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: l.color }}
                      />
                      <span className="flex-1 font-medium truncate">{l.name}</span>
                      <span className="text-[11px] text-slate-400">{openCount}</span>
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation()
                          await api.deleteList(l.id)
                          onRefresh()
                        }}
                        className="opacity-0 group-hover:opacity-100 rounded p-1 text-slate-500 hover:text-rose-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {/* Right: Selected list items */}
          <div className="lg:col-span-2 rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
            {selectedList ? (
              <>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-3 w-3 rounded-full"
                      style={{ backgroundColor: selectedList.color }}
                    />
                    <h2 className="text-base font-semibold text-white">{selectedList.name}</h2>
                  </div>
                  <span className="text-xs text-slate-400">
                    {selectedList.items.filter((i) => !i.checked).length} offen / {selectedList.items.length} gesamt
                  </span>
                </div>

                <form onSubmit={handleAddListItem} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newItemText}
                    onChange={(e) => setNewItemText(e.target.value)}
                    placeholder="Eintrag hinzufügen (Komma trennt mehrere Einträge)…"
                    className="flex-1 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                  />
                  <DictateButton
                    voiceSettings={voiceSettings}
                    onLocalWhisperTranscribe={onLocalWhisperTranscribe}
                    onTranscript={(txt) => setNewItemText((p) => (p ? `${p}, ${txt}` : txt))}
                    size="sm"
                    title="Listeneintrag diktieren"
                  />
                  <button
                    type="submit"
                    className="flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-medium text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Hinzufügen
                  </button>
                </form>

                <div className="space-y-1.5">
                  {selectedList.items.length === 0 ? (
                    <p className="text-xs text-slate-500 py-8 text-center">
                      Diese Liste ist leer. Füge oben einen Eintrag hinzu oder sag: „Füge … zu {selectedList.name} hinzu“.
                    </p>
                  ) : (
                    selectedList.items.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-3 rounded-xl bg-[#161b22] border border-[#2a3441] px-3.5 py-2.5 text-sm"
                      >
                        <button
                          type="button"
                          onClick={async () => {
                            await api.updateListItem(selectedList.id, item.id, {
                              checked: !item.checked
                            })
                            onRefresh()
                          }}
                          className={
                            item.checked
                              ? 'text-emerald-400'
                              : 'text-slate-500 hover:text-emerald-400'
                          }
                        >
                          {item.checked ? (
                            <CheckCircle2 className="h-4 w-4" />
                          ) : (
                            <Circle className="h-4 w-4" />
                          )}
                        </button>
                        <span
                          className={`flex-1 ${
                            item.checked ? 'line-through text-slate-500' : 'text-slate-100'
                          }`}
                        >
                          {item.text}
                        </span>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteListItem(selectedList.id, item.id)
                            onRefresh()
                          }}
                          className="rounded p-1 text-slate-500 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            ) : (
              <div className="py-12 text-center text-xs text-slate-400">
                Wähle links eine Liste aus oder erstelle deine erste Liste.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: TIMERS & RECURRING REMINDERS */}
      {tab === 'reminders' && (
        <div className="space-y-5">
          <div className="rounded-2xl bg-sky-500/10 border border-sky-500/25 p-4 flex items-start gap-3 text-xs text-sky-100">
            <Sparkles className="h-4 w-4 text-sky-300 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold text-white">
                Automatisches „Übrigens …“ beim nächsten KI-Prompt
              </div>
              <p className="text-sky-200/80 leading-relaxed">
                Sobald ein Timer oder eine wiederkehrende Erinnerung (z. B. <strong>Jeden Monatsende</strong>)
                abgelaufen ist, hängt die App beim nächsten Mal, wenn du etwas im KI-Chat fragst oder
                einen Sprachbefehl gibst, automatisch deine fällige Erinnerung an – die KI sagt dir dann
                am Ende freundlich: <em>„Übrigens: …“</em>. Wiederkehrende Erinnerungen planen sich danach
                automatisch für den nächsten Termin neu!
              </p>
            </div>
          </div>

          {/* Create Reminder Form */}
          <form
            onSubmit={handleCreateReminder}
            className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3.5"
          >
            <h2 className="text-sm font-semibold text-white">Neuen Timer oder Erinnerung anlegen</h2>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={remTitle}
                onChange={(e) => setRemTitle(e.target.value)}
                placeholder="Woran soll ich dich erinnern? (z. B. Miete prüfen, Backup machen, Pause…)"
                className="flex-1 min-w-[240px] rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <DictateButton
                voiceSettings={voiceSettings}
                onLocalWhisperTranscribe={onLocalWhisperTranscribe}
                onTranscript={(txt) => setRemTitle((p) => (p ? `${p} ${txt}` : txt))}
                size="sm"
                title="Erinnerung diktieren"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Rhythmus / Typ</label>
                <select
                  value={remRecurrence}
                  onChange={(e) => setRemRecurrence(e.target.value as ReminderRecurrence)}
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                >
                  <option value="monthly_end">Jeden Monatsende</option>
                  <option value="none">Einmalig / Countdown-Timer</option>
                  <option value="daily">Täglich</option>
                  <option value="weekly">Wöchentlich</option>
                  <option value="monthly_day">Jeden X. des Monats</option>
                  <option value="interval_minutes">Wiederkehrend alle X Min.</option>
                </select>
              </div>

              {(remRecurrence === 'none' || remRecurrence === 'interval_minutes') && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    {remRecurrence === 'none' ? 'Timer in Minuten (optional)' : 'Intervall in Minuten'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={remValue}
                    onChange={(e) => setRemValue(e.target.value)}
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                  />
                </div>
              )}

              {remRecurrence === 'none' && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    Oder genaues Datum/Uhrzeit
                  </label>
                  <input
                    type="datetime-local"
                    value={remDueDateTime}
                    onChange={(e) => setRemDueDateTime(e.target.value)}
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                  />
                </div>
              )}

              {remRecurrence === 'monthly_day' && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Tag im Monat (1–31)</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={remValue}
                    onChange={(e) => setRemValue(e.target.value)}
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                  />
                </div>
              )}

              {remRecurrence === 'weekly' && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Wochentag</label>
                  <select
                    value={remValue}
                    onChange={(e) => setRemValue(e.target.value)}
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                  >
                    <option value="1">Montag</option>
                    <option value="2">Dienstag</option>
                    <option value="3">Mittwoch</option>
                    <option value="4">Donnerstag</option>
                    <option value="5">Freitag</option>
                    <option value="6">Samstag</option>
                    <option value="0">Sonntag</option>
                  </select>
                </div>
              )}

              {(remRecurrence === 'daily' ||
                remRecurrence === 'weekly' ||
                remRecurrence === 'monthly_end' ||
                remRecurrence === 'monthly_day') && (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Uhrzeit</label>
                  <input
                    type="time"
                    value={remTimeOfDay}
                    onChange={(e) => setRemTimeOfDay(e.target.value)}
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                  />
                </div>
              )}

              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white"
                >
                  <Bell className="h-3.5 w-3.5" />
                  Erinnerung setzen
                </button>
              </div>
            </div>
          </form>

          {/* Existing Reminders List */}
          <div className="space-y-2">
            {reminders.length === 0 ? (
              <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-8 text-center text-xs text-slate-400">
                Noch keine Timer oder Erinnerungen angelegt. Sag per Sprache z. B.: „Erinnere mich jeden Monatsende an die Abrechnung“ oder „Stell einen Timer in 20 Minuten für Pause“.
              </div>
            ) : (
              reminders.map((r) => {
                const isDue = dueIds.has(r.id)
                return (
                  <div
                    key={r.id}
                    className={`flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 ${
                      isDue
                        ? 'bg-amber-500/10 border-amber-400/40'
                        : 'bg-[#1d242e] border-[#2a3441]'
                    }`}
                  >
                    <div
                      className={`flex h-8 w-8 items-center justify-center rounded-xl shrink-0 ${
                        isDue
                          ? 'bg-amber-500/20 text-amber-300'
                          : r.active
                            ? 'bg-sky-500/15 text-sky-300'
                            : 'bg-[#232c38] text-slate-500'
                      }`}
                    >
                      {isDue ? <BellRing className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                    </div>

                    <div className="flex-1 min-w-[200px]">
                      <div className={`text-sm font-medium ${r.active ? 'text-white' : 'text-slate-500 line-through'}`}>
                        {r.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-400">
                        <span className="rounded-full bg-[#161b22] px-2 py-0.5 text-sky-300">
                          {formatRecurrenceBadge(r)}
                        </span>
                        <span>
                          Nächster Auslöser:{' '}
                          <strong className={isDue ? 'text-amber-300' : 'text-slate-200'}>
                            {isDue
                              ? 'Jetzt fällig!'
                              : new Date(r.nextTriggerAt).toLocaleString('de-DE', {
                                  dateStyle: 'medium',
                                  timeStyle: 'short'
                                })}
                          </strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.updateReminder(r.id, { active: !r.active })
                          onRefresh()
                        }}
                        title={r.active ? 'Pausieren' : 'Aktivieren'}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-[#2a3545] hover:text-white"
                      >
                        {r.active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteReminder(r.id)
                          onRefresh()
                        }}
                        title="Erinnerung löschen"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 4: QUICK-CAPTURE INBOX */}
      {tab === 'inbox' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (!inboxInput.trim()) return
              await api.createInboxNote({ text: inboxInput.trim(), category: inboxCat })
              setInboxInput('')
              onRefresh()
            }}
            className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4 flex flex-wrap items-center gap-2"
          >
            <select
              value={inboxCat}
              onChange={(e) => setInboxCat(e.target.value as InboxNote['category'])}
              className="rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
            >
              <option value="idea">Idee</option>
              <option value="note">Notiz</option>
              <option value="todo">Aufgabe</option>
              <option value="reference">Referenz</option>
            </select>
            <input
              type="text"
              value={inboxInput}
              onChange={(e) => setInboxInput(e.target.value)}
              placeholder="Gedanke, Idee oder Merker festhalten (oder sag: „Merk dir: …“)…"
              className="flex-1 min-w-[220px] rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <DictateButton
              voiceSettings={voiceSettings}
              onLocalWhisperTranscribe={onLocalWhisperTranscribe}
              onTranscript={(txt) => setInboxInput((p) => (p ? `${p} ${txt}` : txt))}
              size="sm"
            />
            <button
              type="submit"
              className="flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-medium text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Merken
            </button>
          </form>

          <div className="space-y-2">
            {inbox.length === 0 ? (
              <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-8 text-center text-xs text-slate-400">
                Deine Gedanken-Inbox ist leer. Sag per Sprache z. B.: „Merk dir: Offline-Cache für Klangraum bauen“.
              </div>
            ) : (
              inbox.map((note) => (
                <div
                  key={note.id}
                  className="flex flex-wrap items-center gap-3 rounded-xl bg-[#1d242e] border border-[#2a3441] px-4 py-3 text-xs"
                >
                  <span className="rounded-full bg-violet-500/15 border border-violet-400/30 px-2 py-0.5 text-[10px] text-violet-200 uppercase">
                    {note.category}
                  </span>
                  <span className={`flex-1 min-w-[180px] text-sm ${note.processed ? 'line-through text-slate-500' : 'text-slate-100'}`}>
                    {note.text}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.createTask({ title: note.text, spaceId: note.spaceId, moduleId: note.moduleId })
                      await api.updateInboxNote(note.id, { processed: true })
                      onRefresh()
                    }}
                    className="rounded-lg bg-[#252f3d] hover:bg-[#313e50] px-2.5 py-1 text-[11px] text-sky-300"
                  >
                    → Als ToDo
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteInboxNote(note.id)
                      onRefresh()
                    }}
                    className="rounded p-1.5 text-slate-500 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 5: PERSONAL ROUTINES */}
      {tab === 'routines' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {routines.map((r) => (
              <div
                key={r.id}
                className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-white">{r.name}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteRoutine(r.id)
                        onRefresh()
                      }}
                      className="rounded p-1 text-slate-500 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{r.description}</p>
                  {r.voiceTriggers.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {r.voiceTriggers.slice(0, 3).map((vt) => (
                        <span
                          key={vt}
                          className="rounded-full bg-[#161b22] border border-[#2a3441] px-2 py-0.5 text-[10px] text-sky-300"
                        >
                          „{vt}“
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onRunRoutine?.(r.id)}
                  className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 py-2 text-xs font-semibold text-white"
                >
                  <Play className="h-3.5 w-3.5" />
                  Routine ausführen
                </button>
              </div>
            ))}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault()
              if (!newRoutineName.trim()) return
              const steps: import('@shared/types').RoutineStep[] = []
              if (newRoutineInternet !== 'none') {
                steps.push({ type: 'set_internet', internetAction: newRoutineInternet })
              }
              if (newRoutineGaming !== 'none') {
                steps.push({ type: 'set_gaming_mode', gamingMode: newRoutineGaming === 'on' })
              }
              const mins = Number(newRoutineTimerMins)
              if (mins > 0) {
                steps.push({ type: 'create_timer', timerMinutes: mins, timerTitle: `${newRoutineName.trim()} fertig` })
              }
              await api.createRoutine({
                name: newRoutineName.trim(),
                description: `Eigene Routine (${steps.length} Schritte)`,
                voiceTriggers: newRoutineTrigger
                  .split(',')
                  .map((s) => s.trim().toLowerCase())
                  .filter(Boolean),
                steps
              })
              setNewRoutineName('')
              setNewRoutineTrigger('')
              onRefresh()
            }}
            className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3 text-xs"
          >
            <h3 className="text-sm font-semibold text-white">Eigene Routine anlegen</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                type="text"
                value={newRoutineName}
                onChange={(e) => setNewRoutineName(e.target.value)}
                placeholder="Name (z. B. Deep Work, Klausur-Sprint)"
                className="rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
              />
              <input
                type="text"
                value={newRoutineTrigger}
                onChange={(e) => setNewRoutineTrigger(e.target.value)}
                placeholder="Sprach-Auslöser (z. B. deep work starten, sprint)"
                className="rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Internetsperre</label>
                <select
                  value={newRoutineInternet}
                  onChange={(e) => setNewRoutineInternet(e.target.value as 'none' | 'block' | 'allow')}
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                >
                  <option value="none">Unverändert</option>
                  <option value="block">Blockieren (Lokal)</option>
                  <option value="allow">Erlauben</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Gaming / Cloud-Voice</label>
                <select
                  value={newRoutineGaming}
                  onChange={(e) => setNewRoutineGaming(e.target.value as 'none' | 'on' | 'off')}
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                >
                  <option value="none">Unverändert</option>
                  <option value="on">Gaming-Modus AN (Cloud)</option>
                  <option value="off">Gaming-Modus AUS (Lokal)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Timer (Min., 0 = aus)</label>
                <input
                  type="number"
                  min={0}
                  value={newRoutineTimerMins}
                  onChange={(e) => setNewRoutineTimerMins(e.target.value)}
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-white focus:outline-none"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full rounded-xl bg-sky-600 hover:bg-sky-500 py-2 font-semibold text-white"
                >
                  Speichern
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
