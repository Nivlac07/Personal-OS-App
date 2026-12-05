import React, { useState } from 'react'
import {
  Calendar,
  CheckCircle2,
  Circle,
  Database,
  Flame,
  MessageSquare,
  Plus,
  Clock
} from 'lucide-react'
import type {
  AnkiCard,
  LearningModule,
  StudyStats,
  StudyTask,
  T3ThreadSummary,
  VoiceSettings
} from '@shared/types'
import { api } from '../api'
import { DictateButton } from './DictateButton'

interface Props {
  modules: LearningModule[]
  tasks: StudyTask[]
  cards: AnkiCard[]
  threads: T3ThreadSummary[]
  stats: StudyStats
  voiceSettings: VoiceSettings
  showAnkiAndExams?: boolean
  onLocalWhisperTranscribe?: (onDone: (text: string) => void) => Promise<void>
  onRefresh: () => void
  onStartAnkiReview: (moduleId?: string) => void
  onSelectThread: (thread: T3ThreadSummary) => void
  onSelectModuleChat: (moduleId: string) => void
}

export const TodayView: React.FC<Props> = ({
  modules,
  tasks,
  cards,
  threads,
  stats,
  voiceSettings,
  showAnkiAndExams = true,
  onLocalWhisperTranscribe,
  onRefresh,
  onStartAnkiReview,
  onSelectThread,
  onSelectModuleChat
}) => {
  const [title, setTitle] = useState('')
  const [moduleId, setModuleId] = useState(modules[0]?.id || '__GLOBAL__')
  const [mins, setMins] = useState('30')

  const nowMs = Date.now()
  const openTasks = tasks
    .filter((t) => !t.completed)
    .sort((a, b) => {
      const da = a.dueAt ? Date.parse(a.dueAt) : Number.MAX_SAFE_INTEGER
      const db = b.dueAt ? Date.parse(b.dueAt) : Number.MAX_SAFE_INTEGER
      return da - db
    })

  const upcomingExams = modules
    .filter((m) => m.examDate)
    .map((m) => ({
      ...m,
      daysLeft: Math.ceil((Date.parse(m.examDate!) - nowMs) / 86400000)
    }))
    .filter((m) => m.daysLeft >= -1)
    .sort((a, b) => a.daysLeft - b.daysLeft)

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    const targetMod = moduleId === '__GLOBAL__' ? null : moduleId || null
    await api.createTask({
      moduleId: targetMod,
      spaceId: targetMod ? undefined : null,
      title: title.trim(),
      dueAt: new Date().toISOString(),
      estimatedMinutes: mins ? Number(mins) : null
    })
    setTitle('')
    onRefresh()
  }

  const todayFormatted = new Date().toLocaleDateString('de-DE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  })

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-sky-400 font-medium mb-1">
            <Calendar className="h-3.5 w-3.5" />
            <span>{todayFormatted}</span>
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Heute im Fokus</h1>
        </div>

        {showAnkiAndExams && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 rounded-xl bg-[#1d242e] border border-[#2a3441] px-3.5 py-2">
              <Flame className="h-4 w-4 text-amber-400" />
              <div className="text-xs">
                <span className="font-bold text-white">{stats.streakDays}</span>
                <span className="text-slate-400 ml-1">Tage Streak</span>
              </div>
            </div>
            <button
              type="button"
              disabled={stats.dueCardsTotal === 0}
              onClick={() => onStartAnkiReview()}
              className="flex items-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 px-4 py-2 text-xs font-semibold text-white transition-colors"
            >
              <Database className="h-4 w-4" />
              {stats.dueCardsTotal} fällige Karten lernen
            </button>
          </div>
        )}
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4">
          <div className="text-xs text-slate-400">Anki Tagesziel</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">{stats.reviewsToday}</span>
            <span className="text-xs text-slate-400">/ {stats.dailyCardGoal} Karten</span>
          </div>
          <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#2a3441] overflow-hidden">
            <div
              className="h-full rounded-full bg-sky-400 transition-all"
              style={{
                width: `${Math.min(100, Math.round((stats.reviewsToday / Math.max(1, stats.dailyCardGoal)) * 100))}%`
              }}
            />
          </div>
        </div>

        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4">
          <div className="text-xs text-slate-400">Offene Aufgaben</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">{openTasks.length}</span>
            <span className="text-xs text-emerald-400">
              +{stats.tasksCompleted7d} diese Woche erledigt
            </span>
          </div>
        </div>

        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4">
          <div className="text-xs text-slate-400">Aktive KI-Threads</div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-white">
              {threads.filter((t) => !t.settled).length}
            </span>
            <span className="text-xs text-slate-400">in {modules.length} Modulen</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Tasks Column */}
        <div className="lg:col-span-2 rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-white">Anstehende Aufgaben</h2>

          <form onSubmit={handleAddTask} className="flex flex-wrap gap-2">
            <select
              value={moduleId || '__GLOBAL__'}
              onChange={(e) => setModuleId(e.target.value)}
              className="rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-slate-200 focus:outline-none"
            >
              <option value="__GLOBAL__">Global / Gesamt</option>
              {modules.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Aufgabe für heute hinzufügen…"
              className="flex-1 min-w-[180px] rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <DictateButton
              voiceSettings={voiceSettings}
              onLocalWhisperTranscribe={onLocalWhisperTranscribe}
              onTranscript={(txt) => setTitle((prev) => (prev ? `${prev} ${txt}` : txt))}
              size="sm"
              title="Aufgabe diktieren"
            />
            <input
              type="number"
              value={mins}
              onChange={(e) => setMins(e.target.value)}
              placeholder="Min"
              className="w-16 rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-2 text-xs text-slate-200 focus:outline-none"
            />
            <button
              type="submit"
              className="flex items-center gap-1 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-medium text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Hinzufügen
            </button>
          </form>

          <div className="space-y-2">
            {openTasks.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Alles erledigt! Lege oben eine neue Aufgabe an oder starte direkt einen KI-Thread.
              </p>
            ) : (
              openTasks.map((task) => {
                const mod = modules.find((m) => m.id === task.moduleId)
                return (
                  <div
                    key={task.id}
                    className="flex items-center gap-3 rounded-xl bg-[#161b22] border border-[#2a3441] px-3.5 py-2.5 hover:border-[#39475a] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        await api.updateTask(task.id, { completed: true })
                        onRefresh()
                      }}
                      className="text-slate-500 hover:text-emerald-400"
                    >
                      <Circle className="h-4 w-4" />
                    </button>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-slate-100 truncate">{task.title}</div>
                      <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-400">
                        {mod ? (
                          <button
                            type="button"
                            onClick={() => onSelectModuleChat(mod.id)}
                            className="inline-flex items-center gap-1 hover:text-sky-300"
                          >
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: mod.color }}
                            />
                            {mod.name}
                          </button>
                        ) : (
                          <span className="text-sky-300/90">Global</span>
                        )}
                        {task.dueAt && (
                          <span>• {new Date(task.dueAt).toLocaleDateString('de-DE')}</span>
                        )}
                      </div>
                    </div>
                    {task.estimatedMinutes && (
                      <span className="flex items-center gap-1 rounded-lg bg-[#232c38] px-2 py-1 text-[11px] text-slate-300">
                        <Clock className="h-3 w-3 text-slate-400" />
                        {task.estimatedMinutes}m
                      </span>
                    )}
                  </div>
                )
              })
            )}
          </div>
        </div>

        {/* Right Column: Exams & Recent Threads */}
        <div className="space-y-4">
          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-white">Prüfungstermine</h2>
            {upcomingExams.length === 0 ? (
              <p className="text-xs text-slate-500">
                Keine Prüfungstermine eingetragen. Du kannst beim Modul ein Datum hinterlegen.
              </p>
            ) : (
              upcomingExams.map((m) => (
                <div
                  key={m.id}
                  onClick={() => onSelectModuleChat(m.id)}
                  className="flex items-center justify-between rounded-xl bg-[#161b22] border border-[#2a3441] px-3 py-2.5 cursor-pointer hover:border-sky-500/40"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: m.color }} />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{m.name}</div>
                      <div className="text-[11px] text-slate-400">
                        {new Date(m.examDate!).toLocaleDateString('de-DE')}
                      </div>
                    </div>
                  </div>
                  <span className="rounded-lg bg-amber-500/15 text-amber-300 px-2 py-1 text-xs font-semibold">
                    {m.daysLeft <= 0 ? 'Heute!' : `in ${m.daysLeft} T`}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-white">Letzte KI-Threads</h2>
            {threads.length === 0 ? (
              <p className="text-xs text-slate-500">Noch keine KI-Threads vorhanden.</p>
            ) : (
              threads.slice(0, 6).map((th) => (
                <button
                  key={th.threadId}
                  type="button"
                  onClick={() => onSelectThread(th)}
                  className="w-full flex items-center gap-2 rounded-xl bg-[#161b22] hover:bg-[#232c38] border border-[#2a3441] px-3 py-2 text-left text-xs text-slate-200 transition-colors"
                >
                  <MessageSquare className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  <span className="flex-1 truncate">{th.title}</span>
                  {th.settled && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
