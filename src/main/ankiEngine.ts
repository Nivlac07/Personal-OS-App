import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import type {
  AnkiCard,
  AnkiConnectStatus,
  AnkiTwoWaySyncResult,
  LearningModule,
  ReviewLogEntry,
  StudyStats,
  StudyTask
} from '../shared/types.ts'

export function createCard(input: {
  deck: string
  moduleId?: string | null
  front: string
  back: string
  tags?: string[]
  sourceFile?: string | null
}): AnkiCard {
  const now = new Date().toISOString()
  return {
    id: crypto.randomUUID(),
    deck: input.deck.trim() || 'Allgemein',
    moduleId: input.moduleId ?? null,
    front: input.front.trim(),
    back: input.back.trim(),
    tags: Array.isArray(input.tags) ? input.tags.filter(Boolean) : [],
    sourceFile: input.sourceFile ?? null,
    dueAt: now,
    intervalDays: 0,
    easeFactor: 2.5,
    reps: 0,
    lapses: 0,
    state: 'new',
    flagged: false,
    createdAt: now,
    updatedAt: now
  }
}

/**
 * SM-2 / FSRS-inspired spaced repetition scheduler.
 * rating: 1 = Nochmal (Again), 2 = Schwer (Hard), 3 = Gut (Good), 4 = Einfach (Easy)
 */
export function applyCardReview(
  card: AnkiCard,
  rating: 1 | 2 | 3 | 4,
  nowMs = Date.now()
): AnkiCard {
  const next = { ...card }
  let ease = next.easeFactor || 2.5
  let interval = next.intervalDays || 0

  if (rating === 1) {
    // Again -> relearn in 10 minutes
    next.lapses = (next.lapses || 0) + (next.reps > 0 ? 1 : 0)
    next.reps = 0
    ease = Math.max(1.3, ease - 0.2)
    next.intervalDays = 0
    next.state = next.state === 'new' ? 'learning' : 'relearning'
    next.dueAt = new Date(nowMs + 10 * 60 * 1000).toISOString()
  } else if (rating === 2) {
    // Hard
    ease = Math.max(1.3, ease - 0.15)
    if (next.reps === 0) {
      interval = 0.5 // 12 hours
      next.state = 'learning'
    } else if (next.reps === 1) {
      interval = 1
      next.state = 'review'
    } else {
      interval = Math.max(1, Math.round(interval * 1.2 * 10) / 10)
      next.state = 'review'
    }
    next.reps += 1
    next.intervalDays = interval
    next.dueAt = new Date(nowMs + interval * 24 * 60 * 60 * 1000).toISOString()
  } else if (rating === 3) {
    // Good
    if (next.reps === 0) {
      interval = 1
    } else if (next.reps === 1) {
      interval = 4
    } else {
      interval = Math.max(1, Math.round(interval * ease))
    }
    next.reps += 1
    next.intervalDays = interval
    next.state = 'review'
    next.dueAt = new Date(nowMs + interval * 24 * 60 * 60 * 1000).toISOString()
  } else {
    // Easy (4)
    ease = Math.min(3.5, ease + 0.15)
    if (next.reps === 0) {
      interval = 4
    } else if (next.reps === 1) {
      interval = 7
    } else {
      interval = Math.max(2, Math.round(interval * ease * 1.3))
    }
    next.reps += 1
    next.intervalDays = interval
    next.state = 'review'
    next.dueAt = new Date(nowMs + interval * 24 * 60 * 60 * 1000).toISOString()
  }

  next.easeFactor = Math.round(ease * 100) / 100
  next.updatedAt = new Date(nowMs).toISOString()
  return next
}

export function previewNextIntervals(card: AnkiCard): Record<1 | 2 | 3 | 4, string> {
  const now = Date.now()
  const fmt = (iso: string): string => {
    const diffMin = Math.max(1, Math.round((Date.parse(iso) - now) / 60000))
    if (diffMin < 60) return `${diffMin} Min`
    const diffHours = Math.round(diffMin / 60)
    if (diffHours < 24) return `${diffHours} Std`
    const diffDays = Math.round(diffHours / 24)
    if (diffDays < 30) return `${diffDays} T`
    const diffMonths = Math.round((diffDays / 30) * 10) / 10
    return `${diffMonths} Mon`
  }
  return {
    1: fmt(applyCardReview(card, 1, now).dueAt),
    2: fmt(applyCardReview(card, 2, now).dueAt),
    3: fmt(applyCardReview(card, 3, now).dueAt),
    4: fmt(applyCardReview(card, 4, now).dueAt)
  }
}

export interface ParsedAnkiImport {
  deck: string
  tags: string[]
  cards: Array<{ front: string; back: string; deck: string; tags: string[] }>
}

/**
 * Parses standard Anki Desktop text import files, including headers:
 * #separator:tab | semicolon | comma
 * #html:true
 * #deck:Modul::Thema
 * #tags:tag1 tag2
 */
export function parseAnkiTextImport(content: string, fallbackDeck = 'Allgemein'): ParsedAnkiImport {
  let separator = '\t'
  let deck = fallbackDeck
  let globalTags: string[] = []
  const cards: Array<{ front: string; back: string; deck: string; tags: string[] }> = []

  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    if (line.startsWith('#')) {
      const lower = line.toLowerCase()
      if (lower.startsWith('#separator:')) {
        const val = lower.slice('#separator:'.length).trim()
        if (val === 'tab') separator = '\t'
        else if (val === 'semicolon') separator = ';'
        else if (val === 'comma') separator = ','
        else if (val === 'pipe') separator = '|'
      } else if (lower.startsWith('#deck:')) {
        const val = line.slice('#deck:'.length).trim()
        if (val) deck = val
      } else if (lower.startsWith('#tags:')) {
        const val = line.slice('#tags:'.length).trim()
        globalTags = val ? val.split(/\s+/).filter(Boolean) : []
      }
      continue
    }

    // Use rawLine (without trimming internal tabs) to split columns accurately
    const parts = rawLine.split(separator)
    if (parts.length < 2) continue
    const front = parts[0].trim()
    const back = parts[1].trim()
    if (!front || !back) continue

    const rowTags =
      parts.length >= 3 && parts[2].trim()
        ? [...new Set([...globalTags, ...parts[2].trim().split(/\s+/).filter(Boolean)])]
        : [...globalTags]

    cards.push({ front, back, deck, tags: rowTags })
  }

  return { deck, tags: globalTags, cards }
}

export function mergeImportedCards(
  existing: AnkiCard[],
  incoming: Array<{ front: string; back: string; deck: string; tags: string[] }>,
  moduleId: string | null,
  sourceFile: string | null
): { added: AnkiCard[]; skipped: number } {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
  const existingKeys = new Set(existing.map((c) => `${norm(c.deck)}||${norm(c.front)}`))
  const added: AnkiCard[] = []
  let skipped = 0

  for (const item of incoming) {
    const key = `${norm(item.deck)}||${norm(item.front)}`
    if (existingKeys.has(key)) {
      skipped++
      continue
    }
    existingKeys.add(key)
    const card = createCard({
      deck: item.deck,
      moduleId,
      front: item.front,
      back: item.back,
      tags: item.tags,
      sourceFile
    })
    added.push(card)
  }

  return { added, skipped }
}

export function exportCardsToAnkiText(cards: AnkiCard[], deckOverride?: string): string {
  const deck = deckOverride || cards[0]?.deck || 'Lernapp'
  const allTags = [...new Set(cards.flatMap((c) => c.tags))].join(' ')
  const cleanField = (value: string) =>
    value
      .replace(/\r?\n/g, '<br>')
      .replace(/\t/g, '    ')
      .trim()

  const header = [
    '#separator:tab',
    '#html:true',
    '#notetype:Basic',
    `#deck:${deck}`,
    allTags ? `#tags:${allTags}` : null
  ].filter(Boolean)

  const rows = cards.map((c) => `${cleanField(c.front)}\t${cleanField(c.back)}`)
  return `${header.join('\n')}\n\n${rows.join('\n')}\n`
}

export function scanModuleAnkiFiles(
  mod: LearningModule,
  existingCards: AnkiCard[]
): { added: AnkiCard[]; skipped: number; filesScanned: string[] } {
  if (!mod.folderPath || !fs.existsSync(mod.folderPath)) {
    return { added: [], skipped: 0, filesScanned: [] }
  }

  const candidateFiles: string[] = []
  const ankiSubDir = path.join(mod.folderPath, 'Lernmaterial', 'Anki')

  const collectTxt = (dir: string, depth: number) => {
    if (depth > 3 || !fs.existsSync(dir)) return
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
        if (entry.name.toLowerCase().includes('anki') || entry.name === 'Lernmaterial') {
          collectTxt(full, depth + 1)
        }
      } else if (
        entry.name.toLowerCase().endsWith('.txt') &&
        (dir.toLowerCase().includes('anki') || entry.name.toLowerCase().includes('anki'))
      ) {
        candidateFiles.push(full)
      }
    }
  }

  if (fs.existsSync(ankiSubDir)) {
    collectTxt(ankiSubDir, 0)
  }
  collectTxt(mod.folderPath, 0)

  const uniqueFiles = [...new Set(candidateFiles)]
  const allAdded: AnkiCard[] = []
  let totalSkipped = 0
  const workingExisting = [...existingCards]

  for (const file of uniqueFiles) {
    try {
      const text = fs.readFileSync(file, 'utf8')
      const baseName = path.basename(file, path.extname(file))
      const parsed = parseAnkiTextImport(text, `${mod.name}::${baseName}`)
      const { added, skipped } = mergeImportedCards(workingExisting, parsed.cards, mod.id, file)
      workingExisting.push(...added)
      allAdded.push(...added)
      totalSkipped += skipped
    } catch {
      // Skip unreadable or virtual placeholder files
    }
  }

  return { added: allAdded, skipped: totalSkipped, filesScanned: uniqueFiles }
}

async function invokeAnkiConnect<T = unknown>(
  ankiConnectUrl: string,
  action: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  const res = await fetch(ankiConnectUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, version: 6, params })
  })
  if (!res.ok) {
    throw new Error(`AnkiConnect HTTP ${res.status}`)
  }
  const json = (await res.json()) as { result: T; error: string | null }
  if (json.error) throw new Error(json.error)
  return json.result
}

export async function checkAnkiConnectStatus(ankiConnectUrl: string): Promise<AnkiConnectStatus> {
  try {
    const version = await invokeAnkiConnect<number>(ankiConnectUrl, 'version')
    const profile = await invokeAnkiConnect<string | null>(ankiConnectUrl, 'getActiveProfile').catch(
      () => null
    )
    const decks = await invokeAnkiConnect<string[]>(ankiConnectUrl, 'deckNames').catch(() => [])
    return {
      connected: true,
      version,
      profile,
      decks
    }
  } catch (err) {
    return {
      connected: false,
      error: `Anki Desktop mit AnkiConnect nicht erreichbar (${ankiConnectUrl}). ${err instanceof Error ? err.message : String(err)}`
    }
  }
}

interface AnkiConnectCardInfo {
  cardId: number
  note: number
  deckName: string
  modelName?: string
  fields?: Record<string, { value: string; order: number }>
  interval?: number
  reps?: number
  lapses?: number
  factor?: number
  type?: number
  queue?: number
}

interface AnkiConnectNoteInfo {
  noteId: number
  tags?: string[]
  fields?: Record<string, { value: string; order: number }>
}

function extractFrontBack(fields?: Record<string, { value: string; order: number }>): {
  front: string
  back: string
} | null {
  if (!fields) return null
  const entries = Object.entries(fields).sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0))
  const byLower = new Map(entries.map(([k, v]) => [k.toLowerCase(), v.value || '']))

  const front =
    byLower.get('front') ??
    byLower.get('vorderseite') ??
    byLower.get('frage') ??
    byLower.get('text') ??
    entries[0]?.[1]?.value ??
    ''
  const back =
    byLower.get('back') ??
    byLower.get('rückseite') ??
    byLower.get('rueckseite') ??
    byLower.get('antwort') ??
    byLower.get('extra') ??
    entries[1]?.[1]?.value ??
    ''

  if (!front.trim()) return null
  return { front: front.trim(), back: (back || '—').trim() }
}

function matchModuleForDeck(deckName: string, modules: LearningModule[]): string | null {
  const lower = deckName.toLowerCase()
  const topSegment = lower.split('::')[0].trim()
  const exact = modules.find(
    (m) => m.name.toLowerCase() === topSegment || m.name.toLowerCase() === lower
  )
  if (exact) return exact.id
  const partial = modules.find((m) => lower.includes(m.name.toLowerCase()))
  return partial ? partial.id : null
}

export async function pullCardsFromAnkiConnect(
  ankiConnectUrl: string,
  existingCards: AnkiCard[],
  modules: LearningModule[],
  deckFilter?: string
): Promise<{ cards: AnkiCard[]; added: number; updated: number }> {
  const query = deckFilter ? `deck:"${deckFilter.replace(/"/g, '\\"')}"` : 'deck:*'
  const cardIds = await invokeAnkiConnect<number[]>(ankiConnectUrl, 'findCards', { query })
  if (!Array.isArray(cardIds) || cardIds.length === 0) {
    return { cards: [...existingCards], added: 0, updated: 0 }
  }

  const cardInfos: AnkiConnectCardInfo[] = []
  for (let i = 0; i < cardIds.length; i += 200) {
    const chunk = cardIds.slice(i, i + 200)
    const batch = await invokeAnkiConnect<AnkiConnectCardInfo[]>(ankiConnectUrl, 'cardsInfo', {
      cards: chunk
    })
    if (Array.isArray(batch)) cardInfos.push(...batch)
  }

  const uniqueNoteIds = [...new Set(cardInfos.map((c) => c.note).filter(Boolean))]
  const noteMap = new Map<number, AnkiConnectNoteInfo>()
  for (let i = 0; i < uniqueNoteIds.length; i += 200) {
    const chunk = uniqueNoteIds.slice(i, i + 200)
    const notes = await invokeAnkiConnect<AnkiConnectNoteInfo[]>(ankiConnectUrl, 'notesInfo', {
      notes: chunk
    })
    for (const n of notes || []) {
      noteMap.set(n.noteId, n)
    }
  }

  const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
  const working = existingCards.map((c) => ({ ...c }))
  const byNoteId = new Map<number, AnkiCard>()
  const byDeckFront = new Map<string, AnkiCard>()
  for (const c of working) {
    if (c.ankiNoteId) byNoteId.set(c.ankiNoteId, c)
    byDeckFront.set(`${norm(c.deck)}||${norm(c.front)}`, c)
  }

  const seenNotes = new Set<number>()
  let added = 0
  let updated = 0
  const nowIso = new Date().toISOString()

  for (const ci of cardInfos) {
    if (!ci.note || seenNotes.has(ci.note)) continue
    seenNotes.add(ci.note)

    const noteInfo = noteMap.get(ci.note)
    const fb = extractFrontBack(noteInfo?.fields || ci.fields)
    if (!fb) continue

    const deck = ci.deckName || 'Default'
    const tags = Array.isArray(noteInfo?.tags) ? noteInfo.tags : []
    const ease = ci.factor && ci.factor > 0 ? Math.round((ci.factor / 1000) * 100) / 100 : 2.5
    const intervalDays = typeof ci.interval === 'number' && ci.interval > 0 ? ci.interval : 0
    const reps = typeof ci.reps === 'number' ? ci.reps : 0
    const lapses = typeof ci.lapses === 'number' ? ci.lapses : 0
    const state =
      ci.type === 0
        ? 'new'
        : ci.type === 1
          ? 'learning'
          : ci.type === 3
            ? 'relearning'
            : 'review'

    const existing = byNoteId.get(ci.note) || byDeckFront.get(`${norm(deck)}||${norm(fb.front)}`)
    if (existing) {
      const changed =
        existing.front !== fb.front ||
        existing.back !== fb.back ||
        existing.deck !== deck ||
        existing.ankiNoteId !== ci.note
      existing.front = fb.front
      existing.back = fb.back
      existing.deck = deck
      existing.tags = tags
      existing.ankiNoteId = ci.note
      existing.ankiCardId = ci.cardId
      if (!existing.moduleId) {
        existing.moduleId = matchModuleForDeck(deck, modules)
      }
      if (reps > existing.reps) {
        existing.reps = reps
        existing.lapses = lapses
        existing.intervalDays = intervalDays
        existing.easeFactor = ease
        existing.state = state
      }
      if (changed) {
        existing.updatedAt = nowIso
        updated++
      }
      byNoteId.set(ci.note, existing)
    } else {
      const created = createCard({
        deck,
        moduleId: matchModuleForDeck(deck, modules),
        front: fb.front,
        back: fb.back,
        tags
      })
      created.ankiNoteId = ci.note
      created.ankiCardId = ci.cardId
      created.intervalDays = intervalDays
      created.reps = reps
      created.lapses = lapses
      created.easeFactor = ease
      created.state = state
      working.push(created)
      byNoteId.set(ci.note, created)
      byDeckFront.set(`${norm(deck)}||${norm(fb.front)}`, created)
      added++
    }
  }

  return { cards: working, added, updated }
}

export async function pushCardsToAnkiConnect(
  ankiConnectUrl: string,
  cards: AnkiCard[]
): Promise<{ synced: number; updated: number; failed: number; error?: string }> {
  try {
    await invokeAnkiConnect(ankiConnectUrl, 'version')
  } catch (err) {
    return {
      synced: 0,
      updated: 0,
      failed: cards.length,
      error: `AnkiConnect nicht erreichbar (${ankiConnectUrl}): ${err instanceof Error ? err.message : String(err)}`
    }
  }

  const decks = [...new Set(cards.map((c) => c.deck))]
  for (const deck of decks) {
    await invokeAnkiConnect(ankiConnectUrl, 'createDeck', { deck }).catch(() => {})
  }

  let synced = 0
  let updated = 0
  let failed = 0
  for (const card of cards) {
    if (card.ankiNoteId) {
      try {
        await invokeAnkiConnect(ankiConnectUrl, 'updateNoteFields', {
          note: {
            id: card.ankiNoteId,
            fields: { Front: card.front, Back: card.back }
          }
        })
        updated++
        continue
      } catch {
        // Note may have been deleted in Anki -> try adding fresh below
      }
    }

    try {
      const noteId = await invokeAnkiConnect<number>(ankiConnectUrl, 'addNote', {
        note: {
          deckName: card.deck,
          modelName: 'Basic',
          fields: { Front: card.front, Back: card.back },
          options: { allowDuplicate: false },
          tags: card.tags
        }
      })
      if (typeof noteId === 'number') {
        card.ankiNoteId = noteId
      }
      synced++
    } catch {
      failed++
    }
  }

  return { synced, updated, failed }
}

export async function twoWaySyncWithAnkiConnect(
  ankiConnectUrl: string,
  existingCards: AnkiCard[],
  modules: LearningModule[],
  options: { cloudSync: boolean; deckFilter?: string } = { cloudSync: true }
): Promise<{ cards: AnkiCard[]; result: AnkiTwoWaySyncResult }> {
  const status = await checkAnkiConnectStatus(ankiConnectUrl)
  if (!status.connected) {
    return {
      cards: existingCards,
      result: {
        ok: false,
        pulledAdded: 0,
        pulledUpdated: 0,
        pushedAdded: 0,
        pushedUpdated: 0,
        cloudSynced: false,
        error: status.error
      }
    }
  }

  let cloudSynced = false
  if (options.cloudSync) {
    await invokeAnkiConnect(ankiConnectUrl, 'sync')
      .then(() => {
        cloudSynced = true
      })
      .catch(() => {})
  }

  // 1. Pull cards from Anki -> Lernapp
  const pulled = await pullCardsFromAnkiConnect(
    ankiConnectUrl,
    existingCards,
    modules,
    options.deckFilter
  )

  // 2. Push unsynced/local cards from Lernapp -> Anki
  const toPush = options.deckFilter
    ? pulled.cards.filter(
        (c) => c.deck === options.deckFilter || c.deck.startsWith(`${options.deckFilter}::`)
      )
    : pulled.cards
  const pushed = await pushCardsToAnkiConnect(ankiConnectUrl, toPush)

  // 3. Push final changes up to AnkiWeb account (Handy/iPad/Mac)
  if (options.cloudSync && (pushed.synced > 0 || pushed.updated > 0 || cloudSynced)) {
    await invokeAnkiConnect(ankiConnectUrl, 'sync')
      .then(() => {
        cloudSynced = true
      })
      .catch(() => {})
  }

  return {
    cards: pulled.cards,
    result: {
      ok: true,
      pulledAdded: pulled.added,
      pulledUpdated: pulled.updated,
      pushedAdded: pushed.synced,
      pushedUpdated: pushed.updated,
      cloudSynced,
      profile: status.profile
    }
  }
}

export function computeStudyStats(
  modules: LearningModule[],
  tasks: StudyTask[],
  cards: AnkiCard[],
  reviewLogs: ReviewLogEntry[],
  dailyCardGoal: number
): StudyStats {
  const now = new Date()
  const nowMs = now.getTime()
  const todayKey = now.toISOString().slice(0, 10)

  const byDate = new Map<string, { reviews: number; passed: number }>()
  for (const log of reviewLogs) {
    const day = log.reviewedAt.slice(0, 10)
    const entry = byDate.get(day) || { reviews: 0, passed: 0 }
    entry.reviews += 1
    if (log.rating >= 2) entry.passed += 1
    byDate.set(day, entry)
  }

  const dailyHistory: Array<{ date: string; reviews: number; passed: number }> = []
  for (let i = 13; i >= 0; i--) {
    const d = new Date(nowMs - i * 86400000).toISOString().slice(0, 10)
    const entry = byDate.get(d) || { reviews: 0, passed: 0 }
    dailyHistory.push({ date: d, reviews: entry.reviews, passed: entry.passed })
  }

  // Compute current streak
  let streakDays = 0
  let cursorMs = nowMs
  if (!byDate.has(todayKey)) {
    cursorMs -= 86400000
  }
  while (true) {
    const key = new Date(cursorMs).toISOString().slice(0, 10)
    if ((byDate.get(key)?.reviews || 0) > 0) {
      streakDays++
      cursorMs -= 86400000
    } else {
      break
    }
  }

  const cutoff30d = nowMs - 30 * 86400000
  const recent30 = reviewLogs.filter((l) => Date.parse(l.reviewedAt) >= cutoff30d)
  const retentionRate30d =
    recent30.length === 0
      ? 100
      : Math.round((recent30.filter((l) => l.rating >= 2).length / recent30.length) * 100)

  const cutoff7d = nowMs - 7 * 86400000
  const tasksCompleted7d = tasks.filter(
    (t) => t.completed && t.completedAt && Date.parse(t.completedAt) >= cutoff7d
  ).length

  const dueCardsTotal = cards.filter((c) => Date.parse(c.dueAt) <= nowMs).length
  const newCardsTotal = cards.filter((c) => c.state === 'new').length

  const moduleBreakdown = modules.map((mod) => {
    const modCards = cards.filter((c) => c.moduleId === mod.id)
    const modTasks = tasks.filter((t) => t.moduleId === mod.id)
    return {
      moduleId: mod.id,
      moduleName: mod.name,
      color: mod.color,
      dueCards: modCards.filter((c) => Date.parse(c.dueAt) <= nowMs).length,
      totalCards: modCards.length,
      openTasks: modTasks.filter((t) => !t.completed).length,
      completedTasks: modTasks.filter((t) => t.completed).length
    }
  })

  return {
    streakDays,
    reviewsToday: byDate.get(todayKey)?.reviews || 0,
    dailyCardGoal,
    dueCardsTotal,
    newCardsTotal,
    totalCards: cards.length,
    retentionRate30d,
    tasksCompleted7d,
    openTasksTotal: tasks.filter((t) => !t.completed).length,
    dailyHistory,
    moduleBreakdown
  }
}
