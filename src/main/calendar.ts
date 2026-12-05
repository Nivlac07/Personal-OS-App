import type { CalendarEventItem, CalendarFeedConfig } from '../shared/types.ts'

function unfoldIcsLines(icsText: string): string[] {
  const normalized = icsText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const rawLines = normalized.split('\n')
  const out: string[] = []
  for (const line of rawLines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && out.length > 0) {
      out[out.length - 1] += line.slice(1)
    } else {
      out.push(line)
    }
  }
  return out
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim()
}

function parseIcsDate(rawVal: string): { date: Date; allDay: boolean } | null {
  const val = rawVal.trim()
  // YYYYMMDD (all day)
  const mDay = val.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (mDay) {
    return {
      date: new Date(Number(mDay[1]), Number(mDay[2]) - 1, Number(mDay[3]), 0, 0, 0, 0),
      allDay: true
    }
  }
  // YYYYMMDDTHHMMSS[Z]
  const mTime = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/)
  if (mTime) {
    const y = Number(mTime[1])
    const mo = Number(mTime[2]) - 1
    const d = Number(mTime[3])
    const h = Number(mTime[4])
    const mi = Number(mTime[5])
    const s = Number(mTime[6])
    const date = mTime[7]
      ? new Date(Date.UTC(y, mo, d, h, mi, s))
      : new Date(y, mo, d, h, mi, s)
    return { date, allDay: false }
  }
  return null
}

export function parseIcsEvents(
  icsText: string,
  feed: Pick<CalendarFeedConfig, 'id' | 'name' | 'color'>,
  rangeStart: Date,
  rangeEnd: Date
): CalendarEventItem[] {
  const lines = unfoldIcsLines(icsText)
  const results: CalendarEventItem[] = []

  let inEvent = false
  let uid = ''
  let summary = ''
  let location = ''
  let dtStartRaw = ''
  let dtEndRaw = ''
  let rruleRaw = ''

  const flushEvent = () => {
    if (!summary || !dtStartRaw) return
    const startParsed = parseIcsDate(dtStartRaw)
    if (!startParsed) return
    const endParsed = dtEndRaw ? parseIcsDate(dtEndRaw) : null
    const durationMs = endParsed
      ? Math.max(0, endParsed.date.getTime() - startParsed.date.getTime())
      : startParsed.allDay
        ? 86400000
        : 3600000

    const pushIfInRange = (occStart: Date, suffix = '') => {
      const occEnd = new Date(occStart.getTime() + durationMs)
      if (occEnd.getTime() < rangeStart.getTime() || occStart.getTime() > rangeEnd.getTime()) {
        return
      }
      results.push({
        id: `${feed.id}:${uid || summary}:${occStart.toISOString()}${suffix}`,
        feedId: feed.id,
        feedName: feed.name,
        color: feed.color || '#38bdf8',
        title: summary,
        startAt: occStart.toISOString(),
        endAt: occEnd.toISOString(),
        allDay: startParsed.allDay,
        location
      })
    }

    if (!rruleRaw) {
      pushIfInRange(startParsed.date)
      return
    }

    // Lightweight RRULE expansion for DAILY and WEEKLY recurring events
    const freqMatch = rruleRaw.match(/FREQ=(DAILY|WEEKLY)/i)
    const intervalMatch = rruleRaw.match(/INTERVAL=(\d+)/i)
    const untilMatch = rruleRaw.match(/UNTIL=([0-9TZ]+)/i)
    if (!freqMatch) {
      pushIfInRange(startParsed.date)
      return
    }

    const freq = freqMatch[1].toUpperCase()
    const interval = Math.max(1, Number(intervalMatch?.[1] || 1))
    const untilParsed = untilMatch ? parseIcsDate(untilMatch[1]) : null
    const stepDays = freq === 'WEEKLY' ? 7 * interval : interval
    const limitMs = Math.min(
      rangeEnd.getTime(),
      untilParsed ? untilParsed.date.getTime() : rangeEnd.getTime()
    )

    const cursor = new Date(startParsed.date.getTime())
    // Fast-forward old recurring events close to rangeStart
    if (cursor.getTime() + durationMs < rangeStart.getTime()) {
      const diffDays = Math.floor((rangeStart.getTime() - cursor.getTime()) / 86400000)
      const jumps = Math.max(0, Math.floor(diffDays / stepDays) - 1)
      cursor.setDate(cursor.getDate() + jumps * stepDays)
    }

    let guard = 0
    while (cursor.getTime() <= limitMs && guard < 120) {
      pushIfInRange(new Date(cursor.getTime()), `:r${guard}`)
      cursor.setDate(cursor.getDate() + stepDays)
      guard++
    }
  }

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true
      uid = ''
      summary = ''
      location = ''
      dtStartRaw = ''
      dtEndRaw = ''
      rruleRaw = ''
      continue
    }
    if (line === 'END:VEVENT') {
      if (inEvent) flushEvent()
      inEvent = false
      continue
    }
    if (!inEvent) continue

    const colonIdx = line.indexOf(':')
    if (colonIdx === -1) continue
    const keyPart = line.slice(0, colonIdx).toUpperCase()
    const valuePart = line.slice(colonIdx + 1)
    const propName = keyPart.split(';')[0]

    if (propName === 'UID') uid = valuePart.trim()
    else if (propName === 'SUMMARY') summary = unescapeIcsText(valuePart)
    else if (propName === 'LOCATION') location = unescapeIcsText(valuePart)
    else if (propName === 'DTSTART') dtStartRaw = valuePart.trim()
    else if (propName === 'DTEND') dtEndRaw = valuePart.trim()
    else if (propName === 'RRULE') rruleRaw = valuePart.trim()
  }

  results.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))
  return results
}

let cachedEvents: { fetchedAt: number; key: string; events: CalendarEventItem[] } | null = null

export function invalidateCalendarCache(): void {
  cachedEvents = null
}

export async function fetchCalendarEvents(
  feeds: CalendarFeedConfig[],
  daysAhead = 7,
  forceRefresh = false
): Promise<CalendarEventItem[]> {
  const activeFeeds = feeds.filter((f) => f.enabled && f.url.trim())
  if (activeFeeds.length === 0) return []

  const key = `${daysAhead}:${activeFeeds.map((f) => `${f.id}=${f.url}`).join('|')}`
  if (
    !forceRefresh &&
    cachedEvents &&
    cachedEvents.key === key &&
    Date.now() - cachedEvents.fetchedAt < 5 * 60 * 1000
  ) {
    return cachedEvents.events
  }

  const now = new Date()
  const rangeStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
  const rangeEnd = new Date(rangeStart.getTime() + (daysAhead + 1) * 86400000 - 1)

  const all: CalendarEventItem[] = []
  await Promise.all(
    activeFeeds.map(async (feed) => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 8000)
      try {
        const res = await fetch(feed.url.trim(), { signal: controller.signal })
        if (!res.ok) return
        const text = await res.text()
        all.push(...parseIcsEvents(text, feed, rangeStart, rangeEnd))
      } catch {
        // Ignore single feed offline/network errors cleanly
      } finally {
        clearTimeout(timer)
      }
    })
  )

  all.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))
  cachedEvents = { fetchedAt: Date.now(), key, events: all }
  return all
}
