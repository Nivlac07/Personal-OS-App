import type { Reminder, ReminderRecurrence } from '../shared/types.ts'

function parseTimeOfDay(timeOfDay?: string | null): { hours: number; minutes: number } {
  if (!timeOfDay) return { hours: 9, minutes: 0 }
  const m = timeOfDay.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return { hours: 9, minutes: 0 }
  const hours = Math.min(23, Math.max(0, Number(m[1])))
  const minutes = Math.min(59, Math.max(0, Number(m[2])))
  return { hours, minutes }
}

/**
 * Returns the last calendar day of a given year/month (0-indexed month) at HH:MM local time.
 */
function lastDayOfMonth(year: number, month0: number, hours: number, minutes: number): Date {
  // Day 0 of month0 + 1 is the last day of month0
  return new Date(year, month0 + 1, 0, hours, minutes, 0, 0)
}

/**
 * Computes the next trigger ISO timestamp for a reminder recurrence starting strictly after `fromDate`.
 */
export function computeNextTriggerAt(
  recurrence: ReminderRecurrence,
  fromDate: Date = new Date(),
  options: {
    dueAt?: string | null
    recurrenceValue?: number | null
    timeOfDay?: string | null
  } = {}
): string {
  const nowMs = fromDate.getTime()
  const { hours, minutes } = parseTimeOfDay(options.timeOfDay)

  if (recurrence === 'none') {
    if (options.dueAt && !Number.isNaN(Date.parse(options.dueAt))) {
      return new Date(options.dueAt).toISOString()
    }
    if (typeof options.recurrenceValue === 'number' && options.recurrenceValue > 0) {
      return new Date(nowMs + options.recurrenceValue * 60 * 1000).toISOString()
    }
    // Default: in 60 minutes
    return new Date(nowMs + 60 * 60 * 1000).toISOString()
  }

  if (recurrence === 'interval_minutes') {
    const mins = Math.max(1, Number(options.recurrenceValue) || 60)
    return new Date(nowMs + mins * 60 * 1000).toISOString()
  }

  if (recurrence === 'daily') {
    const candidate = new Date(
      fromDate.getFullYear(),
      fromDate.getMonth(),
      fromDate.getDate(),
      hours,
      minutes,
      0,
      0
    )
    if (candidate.getTime() <= nowMs + 1000) {
      candidate.setDate(candidate.getDate() + 1)
    }
    return candidate.toISOString()
  }

  if (recurrence === 'weekly') {
    // 0 = Sunday .. 6 = Saturday (default: Monday = 1)
    const targetDay =
      typeof options.recurrenceValue === 'number' &&
      options.recurrenceValue >= 0 &&
      options.recurrenceValue <= 6
        ? Math.floor(options.recurrenceValue)
        : 1
    const candidate = new Date(
      fromDate.getFullYear(),
      fromDate.getMonth(),
      fromDate.getDate(),
      hours,
      minutes,
      0,
      0
    )
    let diff = (targetDay - candidate.getDay() + 7) % 7
    if (diff === 0 && candidate.getTime() <= nowMs + 1000) {
      diff = 7
    }
    candidate.setDate(candidate.getDate() + diff)
    return candidate.toISOString()
  }

  if (recurrence === 'monthly_end') {
    const y = fromDate.getFullYear()
    const m = fromDate.getMonth()
    let candidate = lastDayOfMonth(y, m, hours, minutes)
    if (candidate.getTime() <= nowMs + 1000) {
      candidate = lastDayOfMonth(y, m + 1, hours, minutes)
    }
    return candidate.toISOString()
  }

  if (recurrence === 'monthly_day') {
    const targetDay = Math.min(31, Math.max(1, Math.floor(Number(options.recurrenceValue) || 1)))
    const clampForMonth = (y: number, m0: number) => {
      const maxDay = new Date(y, m0 + 1, 0).getDate()
      return new Date(y, m0, Math.min(targetDay, maxDay), hours, minutes, 0, 0)
    }
    let candidate = clampForMonth(fromDate.getFullYear(), fromDate.getMonth())
    if (candidate.getTime() <= nowMs + 1000) {
      candidate = clampForMonth(fromDate.getFullYear(), fromDate.getMonth() + 1)
    }
    return candidate.toISOString()
  }

  return new Date(nowMs + 60 * 60 * 1000).toISOString()
}

export function getDueReminders(reminders: Reminder[], now: Date = new Date()): Reminder[] {
  const nowMs = now.getTime()
  return reminders.filter((r) => {
    if (!r.active) return false
    if (r.pendingDelivery) return true
    const triggerMs = Date.parse(r.nextTriggerAt)
    return !Number.isNaN(triggerMs) && triggerMs <= nowMs
  })
}

export function advanceDeliveredReminders(
  reminders: Reminder[],
  deliveredIds: string[],
  now: Date = new Date()
): { updatedCount: number; delivered: Reminder[] } {
  const idSet = new Set(deliveredIds)
  const nowIso = now.toISOString()
  const delivered: Reminder[] = []
  let updatedCount = 0

  for (const r of reminders) {
    if (!idSet.has(r.id)) continue
    delivered.push({ ...r })
    r.lastTriggeredAt = nowIso
    r.pendingDelivery = false
    r.updatedAt = nowIso
    if (r.recurrence === 'none') {
      r.active = false
    } else {
      r.nextTriggerAt = computeNextTriggerAt(r.recurrence, now, {
        recurrenceValue: r.recurrenceValue,
        timeOfDay: r.timeOfDay
      })
    }
    updatedCount++
  }

  return { updatedCount, delivered }
}

export function formatRecurrenceLabel(r: Pick<Reminder, 'recurrence' | 'recurrenceValue' | 'timeOfDay'>): string {
  const time = r.timeOfDay || '09:00'
  switch (r.recurrence) {
    case 'monthly_end':
      return `Jeden Monatsende (${time})`
    case 'monthly_day':
      return `Jeden ${r.recurrenceValue || 1}. des Monats (${time})`
    case 'weekly': {
      const days = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa']
      const label = days[r.recurrenceValue ?? 1] || 'Mo'
      return `Jeden ${label} (${time})`
    }
    case 'daily':
      return `Täglich (${time})`
    case 'interval_minutes':
      return `Alle ${r.recurrenceValue || 60} Min.`
    default:
      return 'Einmalig / Timer'
  }
}

export function formatDueRemindersSpoken(due: Array<{ title: string }>): string {
  if (due.length === 0) return ''
  if (due.length === 1) {
    return `Übrigens, deine Erinnerung ist fällig: ${due[0].title}.`
  }
  const joined = due.map((d) => d.title).join('; ')
  return `Übrigens, du hast ${due.length} fällige Erinnerungen: ${joined}.`
}
