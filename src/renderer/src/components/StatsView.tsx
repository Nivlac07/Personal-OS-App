import React from 'react'
import { BarChart2, CheckCircle2, Database, Flame, Target } from 'lucide-react'
import type { StudyStats } from '@shared/types'

interface Props {
  stats: StudyStats
}

export const StatsView: React.FC<Props> = ({ stats }) => {
  const maxReviews = Math.max(1, ...stats.dailyHistory.map((d) => d.reviews))

  return (
    <div className="h-full overflow-y-auto p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <div>
        <div className="flex items-center gap-2 text-xs text-sky-400 font-medium mb-1">
          <BarChart2 className="h-3.5 w-3.5" />
          <span>Auswertung</span>
        </div>
        <h1 className="text-2xl font-bold text-white tracking-tight">Lernstatistik</h1>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Flame className="h-4 w-4 text-amber-400" />
            Lernstreak
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{stats.streakDays} Tage</div>
        </div>
        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Target className="h-4 w-4 text-emerald-400" />
            Retention (30 Tage)
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{stats.retentionRate30d} %</div>
        </div>
        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Database className="h-4 w-4 text-sky-400" />
            Anki-Karten gesamt
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {stats.totalCards}{' '}
            <span className="text-xs font-normal text-sky-300">({stats.dueCardsTotal} fällig)</span>
          </div>
        </div>
        <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-4">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <CheckCircle2 className="h-4 w-4 text-violet-400" />
            Aufgaben erledigt (7 T)
          </div>
          <div className="mt-2 text-2xl font-bold text-white">{stats.tasksCompleted7d}</div>
        </div>
      </div>

      {/* 14-day bar chart */}
      <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Wiederholungen der letzten 14 Tage</h2>
          <span className="text-xs text-slate-400">Tagesziel: {stats.dailyCardGoal} Karten</span>
        </div>

        <div className="h-44 flex items-end gap-2 pt-4">
          {stats.dailyHistory.map((day) => {
            const pct = Math.round((day.reviews / maxReviews) * 100)
            const hitGoal = day.reviews >= stats.dailyCardGoal
            return (
              <div key={day.date} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                <span className="text-[10px] text-slate-400">{day.reviews || ''}</span>
                <div className="w-full flex-1 flex items-end">
                  <div
                    className={`w-full rounded-t-lg transition-all ${
                      day.reviews === 0
                        ? 'bg-[#26303d] h-1'
                        : hitGoal
                          ? 'bg-emerald-400'
                          : 'bg-sky-500'
                    }`}
                    style={{ height: day.reviews === 0 ? '4px' : `${Math.max(8, pct)}%` }}
                    title={`${day.date}: ${day.reviews} Karten (${day.passed} gewusst)`}
                  />
                </div>
                <span className="text-[10px] text-slate-500">{day.date.slice(8, 10)}.</span>
              </div>
            )
          })}
        </div>
      </div>

      {/* Module breakdown */}
      <div className="rounded-2xl bg-[#1d242e] border border-[#2a3441] p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">Fortschritt pro Modul</h2>
        {stats.moduleBreakdown.length === 0 ? (
          <p className="text-xs text-slate-500">Noch keine Module angelegt.</p>
        ) : (
          <div className="space-y-2.5">
            {stats.moduleBreakdown.map((m) => (
              <div
                key={m.moduleId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#161b22] border border-[#2a3441] px-4 py-3"
              >
                <div className="flex items-center gap-2.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: m.color }} />
                  <span className="text-sm font-medium text-white">{m.moduleName}</span>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-400">
                  <span>
                    Anki: <strong className="text-sky-300">{m.dueCards}</strong> fällig / {m.totalCards}
                  </span>
                  <span>
                    Aufgaben: <strong className="text-white">{m.openTasks}</strong> offen •{' '}
                    <span className="text-emerald-400">{m.completedTasks} erledigt</span>
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
