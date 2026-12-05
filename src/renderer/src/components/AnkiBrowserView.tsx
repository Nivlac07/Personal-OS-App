import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Database,
  Download,
  Flag,
  FolderSync,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
  ArrowLeft,
  Pencil,
  Volume2,
  Mic,
  ArrowDownToLine,
  ArrowUpFromLine,
  Cloud
} from 'lucide-react'
import type { AnkiCard, AnkiConnectStatus, LearningModule, VoiceSettings } from '@shared/types'
import { api } from '../api'
import { MathText } from './MathText'
import { DictateButton } from './DictateButton'
import { speakText, stopSpeaking } from '../utils/voiceEngine'

interface Props {
  modules: LearningModule[]
  cards: AnkiCard[]
  voiceSettings: VoiceSettings
  initialStudyModuleId?: string | null
  onClearInitialStudy?: () => void
  onStudyModeChange?: (inStudy: boolean) => void
  onTriggerVoiceCommand?: () => void
  onLocalWhisperTranscribe?: (onDone: (text: string) => void) => Promise<void>
  voiceActionSignal?: { seq: number; action: 'reveal' | 1 | 2 | 3 | 4 } | null
  onRefresh: () => void
}

function previewLabel(card: AnkiCard, rating: 1 | 2 | 3 | 4): string {
  const ease = card.easeFactor || 2.5
  const interval = card.intervalDays || 0
  if (rating === 1) return '10 Min'
  if (rating === 2) {
    if (card.reps === 0) return '12 Std'
    if (card.reps === 1) return '1 T'
    return `${Math.max(1, Math.round(interval * 1.2))} T`
  }
  if (rating === 3) {
    if (card.reps === 0) return '1 T'
    if (card.reps === 1) return '4 T'
    return `${Math.max(1, Math.round(interval * ease))} T`
  }
  if (card.reps === 0) return '4 T'
  if (card.reps === 1) return '7 T'
  return `${Math.max(2, Math.round(interval * ease * 1.3))} T`
}

export const AnkiBrowserView: React.FC<Props> = ({
  modules,
  cards,
  voiceSettings,
  initialStudyModuleId,
  onClearInitialStudy,
  onStudyModeChange,
  onTriggerVoiceCommand,
  onLocalWhisperTranscribe,
  voiceActionSignal,
  onRefresh
}) => {
  const [selectedDeck, setSelectedDeck] = useState<string>('__ALL__')
  const [filterState, setFilterState] = useState<'all' | 'due' | 'new' | 'flagged'>('all')
  const [search, setSearch] = useState('')
  const [mode, setMode] = useState<'browser' | 'study'>('browser')
  const [studyQueue, setStudyQueue] = useState<AnkiCard[]>([])
  const [studyIndex, setStudyIndex] = useState(0)
  const [showAnswer, setShowAnswer] = useState(false)
  const cardShownAtRef = useRef<number>(Date.now())

  // Modal states
  const [editingCard, setEditingCard] = useState<AnkiCard | null>(null)
  const [showCardModal, setShowCardModal] = useState(false)
  const [cardDeck, setCardDeck] = useState('')
  const [cardModuleId, setCardModuleId] = useState<string>('')
  const [cardFront, setCardFront] = useState('')
  const [cardBack, setCardBack] = useState('')
  const [cardTags, setCardTags] = useState('')

  const [showImportModal, setShowImportModal] = useState(false)
  const [importText, setImportText] = useState('')
  const [importDeck, setImportDeck] = useState('Import')
  const [importModuleId, setImportModuleId] = useState('')
  const [showAnkiSyncModal, setShowAnkiSyncModal] = useState(false)
  const [ankiStatus, setAnkiStatus] = useState<AnkiConnectStatus | null>(null)
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncCloud, setSyncCloud] = useState(true)
  const [statusBanner, setStatusBanner] = useState<string | null>(null)

  const nowMs = Date.now()

  const decks = useMemo(() => {
    const map = new Map<string, { total: number; due: number }>()
    for (const c of cards) {
      const cur = map.get(c.deck) || { total: 0, due: 0 }
      cur.total += 1
      if (Date.parse(c.dueAt) <= nowMs) cur.due += 1
      map.set(c.deck, cur)
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'de'))
  }, [cards, nowMs])

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase()
    return cards.filter((c) => {
      if (selectedDeck !== '__ALL__' && c.deck !== selectedDeck) return false
      if (filterState === 'due' && Date.parse(c.dueAt) > nowMs) return false
      if (filterState === 'new' && c.state !== 'new') return false
      if (filterState === 'flagged' && !c.flagged) return false
      if (
        q &&
        !c.front.toLowerCase().includes(q) &&
        !c.back.toLowerCase().includes(q) &&
        !c.deck.toLowerCase().includes(q) &&
        !c.tags.some((t) => t.toLowerCase().includes(q))
      ) {
        return false
      }
      return true
    })
  }, [cards, selectedDeck, filterState, search, nowMs])

  const startStudySession = (subset: AnkiCard[]) => {
    const due = subset.filter((c) => Date.parse(c.dueAt) <= Date.now())
    const queue = due.length > 0 ? due : subset
    if (queue.length === 0) return
    setStudyQueue(queue)
    setStudyIndex(0)
    setShowAnswer(false)
    cardShownAtRef.current = Date.now()
    setMode('study')
  }

  useEffect(() => {
    if (initialStudyModuleId !== undefined && initialStudyModuleId !== null) {
      const subset =
        initialStudyModuleId === '__ALL__'
          ? cards
          : cards.filter((c) => c.moduleId === initialStudyModuleId)
      if (subset.length > 0) {
        startStudySession(subset)
      }
      onClearInitialStudy?.()
    }
  }, [initialStudyModuleId])

  const currentStudyCard = studyQueue[studyIndex] || null

  useEffect(() => {
    onStudyModeChange?.(mode === 'study')
    return () => onStudyModeChange?.(false)
  }, [mode, onStudyModeChange])

  useEffect(() => {
    if (mode !== 'study' || !currentStudyCard || !voiceSettings.ttsAutoReadAnki) return
    const text = showAnswer ? currentStudyCard.back : currentStudyCard.front
    speakText(text, voiceSettings, api.getToken(), true)
    return () => stopSpeaking()
  }, [mode, currentStudyCard?.id, showAnswer, voiceSettings.ttsAutoReadAnki])

  useEffect(() => {
    if (!voiceActionSignal || mode !== 'study' || !currentStudyCard) return
    if (voiceActionSignal.action === 'reveal') {
      setShowAnswer(true)
    } else if (showAnswer) {
      handleRate(voiceActionSignal.action)
    }
  }, [voiceActionSignal?.seq])

  const handleRate = async (rating: 1 | 2 | 3 | 4) => {
    if (!currentStudyCard) return
    const durationMs = Date.now() - cardShownAtRef.current
    await api.reviewCard(currentStudyCard.id, rating, durationMs)
    onRefresh()

    if (rating === 1) {
      // Re-queue at end of session
      setStudyQueue((q) => [...q, currentStudyCard])
    }
    if (studyIndex + 1 < studyQueue.length + (rating === 1 ? 1 : 0)) {
      setStudyIndex((i) => i + 1)
      setShowAnswer(false)
      cardShownAtRef.current = Date.now()
    } else {
      setMode('browser')
      setStatusBanner('Lernsession abgeschlossen! Stark gemacht.')
      setTimeout(() => setStatusBanner(null), 4000)
    }
  }

  useEffect(() => {
    if (mode !== 'study' || !currentStudyCard) return
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.code === 'Space') {
        e.preventDefault()
        if (!showAnswer) setShowAnswer(true)
      } else if (showAnswer && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault()
        handleRate(Number(e.key) as 1 | 2 | 3 | 4)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mode, currentStudyCard, showAnswer, studyIndex, studyQueue.length])

  const openNewCard = () => {
    setEditingCard(null)
    setCardDeck(selectedDeck !== '__ALL__' ? selectedDeck : modules[0]?.name || 'Allgemein')
    setCardModuleId(modules[0]?.id || '')
    setCardFront('')
    setCardBack('')
    setCardTags('')
    setShowCardModal(true)
  }

  const openEditCard = (c: AnkiCard) => {
    setEditingCard(c)
    setCardDeck(c.deck)
    setCardModuleId(c.moduleId || '')
    setCardFront(c.front)
    setCardBack(c.back)
    setCardTags(c.tags.join(' '))
    setShowCardModal(true)
  }

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!cardFront.trim() || !cardBack.trim()) return
    const tags = cardTags.split(/\s+/).filter(Boolean)
    if (editingCard) {
      await api.updateCard(editingCard.id, {
        deck: cardDeck.trim() || 'Allgemein',
        moduleId: cardModuleId || null,
        front: cardFront.trim(),
        back: cardBack.trim(),
        tags
      })
    } else {
      await api.createCard({
        deck: cardDeck.trim() || 'Allgemein',
        moduleId: cardModuleId || null,
        front: cardFront.trim(),
        back: cardBack.trim(),
        tags
      })
    }
    setShowCardModal(false)
    onRefresh()
  }

  const handleScanAllModules = async () => {
    let totalAdded = 0
    let totalSkipped = 0
    for (const m of modules) {
      if (!m.folderPath) continue
      const res = await api.scanModuleAnki(m.id)
      totalAdded += res.added
      totalSkipped += res.skipped
    }
    onRefresh()
    setStatusBanner(
      `Ordner-Scan fertig: ${totalAdded} neue Karten importiert (${totalSkipped} Duplikate übersprungen).`
    )
    setTimeout(() => setStatusBanner(null), 5000)
  }

  const openAnkiSyncModal = async () => {
    setShowAnkiSyncModal(true)
    setAnkiStatus(null)
    try {
      const st = await api.getAnkiConnectStatus()
      setAnkiStatus(st)
    } catch (e) {
      setAnkiStatus({
        connected: false,
        error: e instanceof Error ? e.message : 'Verbindung fehlgeschlagen'
      })
    }
  }

  const handleTwoWaySync = async () => {
    setSyncBusy(true)
    try {
      const res = await api.twoWaySyncAnkiConnect({
        deck: selectedDeck !== '__ALL__' ? selectedDeck : undefined,
        cloudSync: syncCloud
      })
      onRefresh()
      setStatusBanner(
        `Anki 2-Wege-Sync fertig: ↓ ${res.pulledAdded} neu / ${res.pulledUpdated} aktualisiert • ↑ ${res.pushedAdded} hochgeladen / ${res.pushedUpdated} aktualisiert${res.cloudSynced ? ' • ☁️ AnkiWeb synchronisiert' : ''}`
      )
      setShowAnkiSyncModal(false)
    } catch (e) {
      setStatusBanner(e instanceof Error ? e.message : 'AnkiConnect Sync-Fehler')
    } finally {
      setSyncBusy(false)
    }
  }

  const handlePullAnki = async () => {
    setSyncBusy(true)
    try {
      const res = await api.pullAnkiConnect(selectedDeck !== '__ALL__' ? selectedDeck : undefined)
      onRefresh()
      setStatusBanner(`Von Anki geladen: ${res.added} neue Karten, ${res.updated} aktualisiert.`)
      setShowAnkiSyncModal(false)
    } catch (e) {
      setStatusBanner(e instanceof Error ? e.message : 'AnkiConnect Pull-Fehler')
    } finally {
      setSyncBusy(false)
    }
  }

  const handlePushAnki = async () => {
    setSyncBusy(true)
    try {
      const res = await api.syncAnkiConnect({
        deck: selectedDeck !== '__ALL__' ? selectedDeck : undefined
      })
      onRefresh()
      setStatusBanner(
        `Zu Anki hochgeladen: ${res.synced} neu, ${res.updated || 0} aktualisiert (${res.failed} übersprungen).`
      )
      setShowAnkiSyncModal(false)
    } catch (e) {
      setStatusBanner(e instanceof Error ? e.message : 'AnkiConnect Push-Fehler')
    } finally {
      setSyncBusy(false)
    }
  }

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!importText.trim()) return
    const res = await api.importAnkiText({
      content: importText,
      fallbackDeck: importDeck.trim() || 'Import',
      moduleId: importModuleId || null
    })
    setShowImportModal(false)
    setImportText('')
    onRefresh()
    setStatusBanner(`Importiert: ${res.added} Karten in "${res.deck}" (${res.skipped} Duplikate).`)
    setTimeout(() => setStatusBanner(null), 5000)
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setImportText(String(reader.result || ''))
      const base = file.name.replace(/\.[^.]+$/, '')
      setImportDeck(base)
    }
    reader.readAsText(file, 'utf-8')
  }

  if (mode === 'study' && currentStudyCard) {
    return (
      <div className="h-full flex flex-col items-center justify-between p-6 lg:p-10 max-w-3xl mx-auto">
        <div className="w-full flex items-center justify-between">
          <button
            type="button"
            onClick={() => setMode('browser')}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-slate-300 hover:bg-[#232c38]"
          >
            <ArrowLeft className="h-4 w-4" />
            Zurück zum Browser
          </button>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <button
              type="button"
              onClick={() =>
                speakText(
                  showAnswer ? currentStudyCard.back : currentStudyCard.front,
                  voiceSettings,
                  api.getToken(),
                  true
                )
              }
              title="Aktuelle Seite vorlesen"
              className="flex items-center gap-1 rounded-lg bg-[#232c38] hover:bg-[#2d3848] px-2.5 py-1 text-slate-200"
            >
              <Volume2 className="h-3.5 w-3.5 text-sky-400" />
              Vorlesen
            </button>
            {onTriggerVoiceCommand && (
              <button
                type="button"
                onClick={onTriggerVoiceCommand}
                title="Per Stimme steuern: ‚Antwort zeigen‘, ‚Nochmal‘, ‚Schwer‘, ‚Gut‘, ‚Einfach‘"
                className="flex items-center gap-1 rounded-lg bg-[#232c38] hover:bg-[#2d3848] px-2.5 py-1 text-slate-200"
              >
                <Mic className="h-3.5 w-3.5 text-rose-400" />
                Stimme
              </button>
            )}
            <span className="font-semibold text-sky-300">{currentStudyCard.deck}</span> • Karte{' '}
            {studyIndex + 1} / {studyQueue.length}
          </div>
        </div>

        <div className="w-full flex-1 flex flex-col justify-center my-6">
          <div className="rounded-3xl bg-[#1d242e] border border-[#2d3746] p-8 lg:p-10 shadow-2xl space-y-6">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Frage</div>
            <MathText
              text={currentStudyCard.front}
              className="text-lg lg:text-xl font-medium text-white leading-relaxed"
            />

            {showAnswer && (
              <div className="pt-6 border-t border-[#2d3746] space-y-2">
                <div className="text-[11px] uppercase tracking-wider text-sky-400">Antwort</div>
                <MathText
                  text={currentStudyCard.back}
                  className="text-base text-slate-200 leading-relaxed"
                />
              </div>
            )}
          </div>
        </div>

        <div className="w-full">
          {!showAnswer ? (
            <button
              type="button"
              onClick={() => setShowAnswer(true)}
              className="w-full rounded-2xl bg-sky-600 hover:bg-sky-500 py-3.5 text-sm font-semibold text-white transition-colors"
            >
              Antwort anzeigen <span className="text-sky-200 font-normal ml-2">(Leertaste)</span>
            </button>
          ) : (
            <div className="grid grid-cols-4 gap-3">
              {[
                { r: 1 as const, label: 'Nochmal', cls: 'bg-rose-600/20 hover:bg-rose-600/35 border-rose-500/40 text-rose-200' },
                { r: 2 as const, label: 'Schwer', cls: 'bg-amber-600/20 hover:bg-amber-600/35 border-amber-500/40 text-amber-200' },
                { r: 3 as const, label: 'Gut', cls: 'bg-emerald-600/20 hover:bg-emerald-600/35 border-emerald-500/40 text-emerald-200' },
                { r: 4 as const, label: 'Einfach', cls: 'bg-sky-600/20 hover:bg-sky-600/35 border-sky-500/40 text-sky-200' }
              ].map((btn) => (
                <button
                  key={btn.r}
                  type="button"
                  onClick={() => handleRate(btn.r)}
                  className={`flex flex-col items-center rounded-2xl border py-3 px-2 transition-colors ${btn.cls}`}
                >
                  <span className="text-sm font-semibold">
                    {btn.r} · {btn.label}
                  </span>
                  <span className="text-[11px] opacity-80 mt-0.5">
                    {previewLabel(currentStudyCard, btn.r)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  const dueInFiltered = filteredCards.filter((c) => Date.parse(c.dueAt) <= nowMs).length

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left Deck Tree */}
      <div className="w-60 shrink-0 border-r border-[#2a3441] bg-[#19202a] flex flex-col">
        <div className="p-3.5 border-b border-[#2a3441] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Database className="h-4 w-4 text-sky-400" />
            <span>Decks</span>
          </div>
          <span className="text-[11px] text-slate-400">{cards.length}</span>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          <button
            type="button"
            onClick={() => setSelectedDeck('__ALL__')}
            className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
              selectedDeck === '__ALL__'
                ? 'bg-[#2a3544] text-white font-medium'
                : 'text-slate-300 hover:bg-[#232c38]'
            }`}
          >
            <span>Alle Decks</span>
            <span className="text-[11px] text-sky-300">
              {cards.filter((c) => Date.parse(c.dueAt) <= nowMs).length}
            </span>
          </button>

          {decks.map(([deckName, counts]) => (
            <button
              key={deckName}
              type="button"
              onClick={() => setSelectedDeck(deckName)}
              className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                selectedDeck === deckName
                  ? 'bg-[#2a3544] text-white font-medium'
                  : 'text-slate-300 hover:bg-[#232c38]'
              }`}
            >
              <span className="truncate pr-2" title={deckName}>
                {deckName}
              </span>
              <span className="shrink-0 text-[11px]">
                <span className="text-sky-300">{counts.due}</span>
                <span className="text-slate-500">/{counts.total}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Main Browser Table */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-5 py-3.5 border-b border-[#2a3441] bg-[#1a212b]">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Karten, Formeln oder Tags suchen…"
              className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center rounded-xl bg-[#161b22] border border-[#2d3746] p-0.5 text-[11px]">
            {(
              [
                ['all', 'Alle'],
                ['due', 'Fällig'],
                ['new', 'Neu'],
                ['flagged', 'Markiert']
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilterState(k)}
                className={`rounded-lg px-2.5 py-1 transition-colors ${
                  filterState === k ? 'bg-[#2a3544] text-white font-medium' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={filteredCards.length === 0}
            onClick={() => startStudySession(filteredCards)}
            className="flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 px-3.5 py-1.5 text-xs font-semibold text-white"
          >
            <Play className="h-3.5 w-3.5" />
            Lernen ({dueInFiltered > 0 ? `${dueInFiltered} fällig` : filteredCards.length})
          </button>

          <button
            type="button"
            onClick={openNewCard}
            className="flex items-center gap-1 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-1.5 text-xs text-slate-100"
          >
            <Plus className="h-3.5 w-3.5" />
            Neue Karte
          </button>

          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            title="Anki .txt/.tsv importieren"
            className="flex items-center gap-1 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-2.5 py-1.5 text-xs text-slate-200"
          >
            <Upload className="h-3.5 w-3.5" />
            Import
          </button>

          <button
            type="button"
            onClick={handleScanAllModules}
            title="Alle Modul-Ordner nach Lernmaterial/Anki/*.txt scannen"
            className="flex items-center gap-1 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-2.5 py-1.5 text-xs text-slate-200"
          >
            <FolderSync className="h-3.5 w-3.5 text-emerald-400" />
            Ordner-Sync
          </button>

          <a
            href={api.getAnkiExportUrl({
              deck: selectedDeck !== '__ALL__' ? selectedDeck : undefined
            })}
            download
            title="Als Anki Desktop .txt exportieren"
            className="flex items-center gap-1 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-2.5 py-1.5 text-xs text-slate-200"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </a>

          <button
            type="button"
            onClick={openAnkiSyncModal}
            title="2-Wege-Sync mit deinem Anki-Account (Anki Desktop + AnkiWeb)"
            className="flex items-center gap-1 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 px-2.5 py-1.5 text-xs font-medium text-sky-200"
          >
            <RefreshCw className="h-3.5 w-3.5 text-sky-300" />
            Anki-Account
          </button>
        </div>

        {statusBanner && (
          <div className="mx-5 mt-3 rounded-xl bg-sky-500/15 border border-sky-500/30 px-4 py-2 text-xs text-sky-200 flex items-center justify-between">
            <span>{statusBanner}</span>
            <button onClick={() => setStatusBanner(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {filteredCards.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-center space-y-3">
              <Database className="h-8 w-8 text-slate-600" />
              <div className="text-sm text-slate-300 font-medium">Noch keine Anki-Karten</div>
              <p className="text-xs text-slate-500 max-w-md">
                Erstelle Karten direkt hier, importiere bestehende <code>Anki_*.txt</code>-Dateien
                oder lass dir von der KI im Modul-Thread Anki-Karten erzeugen und klicke auf „Ordner-Sync“.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredCards.map((c) => {
                const isDue = Date.parse(c.dueAt) <= nowMs
                return (
                  <div
                    key={c.id}
                    className="group rounded-xl bg-[#1d242e] border border-[#2a3441] hover:border-[#3a485c] p-3.5 transition-colors"
                  >
                    <div className="flex items-start gap-3">
                      <div className="flex-1 min-w-0 grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">
                            Frage
                          </div>
                          <MathText text={c.front} className="text-xs text-slate-100 leading-relaxed" />
                        </div>
                        <div className="md:border-l md:border-[#2a3441] md:pl-3">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500 mb-1">
                            Antwort
                          </div>
                          <MathText text={c.back} className="text-xs text-slate-300 leading-relaxed" />
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              await api.updateCard(c.id, { flagged: !c.flagged })
                              onRefresh()
                            }}
                            className={`p-1 rounded hover:bg-[#2a3545] ${
                              c.flagged ? 'text-amber-400' : 'text-slate-500'
                            }`}
                          >
                            <Flag className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditCard(c)}
                            className="p-1 rounded text-slate-400 hover:bg-[#2a3545] hover:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteCard(c.id)
                              onRefresh()
                            }}
                            className="p-1 rounded text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            isDue
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-slate-700/60 text-slate-400'
                          }`}
                        >
                          {isDue
                            ? 'Fällig'
                            : `in ${Math.max(1, Math.round((Date.parse(c.dueAt) - nowMs) / 86400000))} T`}
                        </span>
                      </div>
                    </div>

                    <div className="mt-2 pt-2 border-t border-[#26303d] flex items-center gap-2 text-[10px] text-slate-500">
                      <span className="text-slate-400 font-medium">{c.deck}</span>
                      {c.tags.map((tag) => (
                        <span key={tag} className="rounded bg-[#26303d] px-1.5 py-0.5 text-slate-300">
                          #{tag}
                        </span>
                      ))}
                      <span className="ml-auto">
                        Wdh.: {c.reps} • Faktor: {c.easeFactor.toFixed(2)}
                      </span>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Add/Edit Card Modal */}
      {showCardModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveCard}
            className="w-full max-w-2xl rounded-2xl border border-[#2d3746] bg-[#1d242e] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#2a3441]">
              <h3 className="text-sm font-semibold text-white">
                {editingCard ? 'Karte bearbeiten' : 'Neue Anki-Karte'}
              </h3>
              <button type="button" onClick={() => setShowCardModal(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Deck</label>
                  <input
                    type="text"
                    value={cardDeck}
                    onChange={(e) => setCardDeck(e.target.value)}
                    placeholder="z. B. Betriebssysteme::Scheduling"
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">Modul (optional)</label>
                  <select
                    value={cardModuleId}
                    onChange={(e) => setCardModuleId(e.target.value)}
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
                  >
                    <option value="">Kein Modul</option>
                    {modules.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-300">
                    Frage (unterstützt LaTeX <code>\(...\)</code> und <code>\[...\]</code>)
                  </label>
                  <DictateButton
                    voiceSettings={voiceSettings}
                    onLocalWhisperTranscribe={onLocalWhisperTranscribe}
                    onTranscript={(txt) => setCardFront((prev) => (prev ? `${prev} ${txt}` : txt))}
                    title="Frage diktieren"
                  />
                </div>
                <textarea
                  rows={3}
                  value={cardFront}
                  onChange={(e) => setCardFront(e.target.value)}
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] p-3 text-xs text-white focus:border-sky-500 focus:outline-none"
                />
                {cardFront.trim() && (
                  <div className="mt-1.5 rounded-lg bg-[#161b22]/60 border border-[#2a3441] p-2.5 text-xs text-slate-200">
                    <MathText text={cardFront} />
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-300">Antwort</label>
                  <DictateButton
                    voiceSettings={voiceSettings}
                    onLocalWhisperTranscribe={onLocalWhisperTranscribe}
                    onTranscript={(txt) => setCardBack((prev) => (prev ? `${prev} ${txt}` : txt))}
                    title="Antwort diktieren"
                  />
                </div>
                <textarea
                  rows={4}
                  value={cardBack}
                  onChange={(e) => setCardBack(e.target.value)}
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] p-3 text-xs text-white focus:border-sky-500 focus:outline-none"
                />
                {cardBack.trim() && (
                  <div className="mt-1.5 rounded-lg bg-[#161b22]/60 border border-[#2a3441] p-2.5 text-xs text-slate-200">
                    <MathText text={cardBack} />
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1">Tags (Leerzeichen-getrennt)</label>
                <input
                  type="text"
                  value={cardTags}
                  onChange={(e) => setCardTags(e.target.value)}
                  placeholder="klausur kapitel3"
                  className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-[#2a3441]">
              <button
                type="button"
                onClick={() => setShowCardModal(false)}
                className="rounded-xl px-4 py-2 text-xs text-slate-300 hover:bg-[#273140]"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                className="rounded-xl bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-medium text-white"
              >
                Speichern
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 2-Way Anki Account Sync Modal */}
      {showAnkiSyncModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#2d3746] bg-[#1d242e] shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#2a3441]">
              <div className="flex items-center gap-2">
                <Cloud className="h-4 w-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-white">
                  Anki-Account verknüpfen (2-Wege-Sync)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAnkiSyncModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* Connection Status */}
              <div className="rounded-xl bg-[#161b22] border border-[#2a3441] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-300">Verbindungsstatus (AnkiConnect)</span>
                  <button
                    type="button"
                    onClick={openAnkiSyncModal}
                    className="text-sky-400 hover:text-sky-300 text-[11px]"
                  >
                    Neu prüfen
                  </button>
                </div>
                {ankiStatus === null ? (
                  <p className="text-slate-400">Prüfe Verbindung zu Anki Desktop…</p>
                ) : ankiStatus.connected ? (
                  <div className="space-y-1 text-emerald-300">
                    <div>
                      ✓ Verbunden mit AnkiConnect v{ankiStatus.version}
                      {ankiStatus.profile ? ` • Profil: ${ankiStatus.profile}` : ''}
                    </div>
                    <div className="text-slate-400">
                      {ankiStatus.decks?.length || 0} Decks in deinem Anki gefunden.
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-amber-300">{ankiStatus.error}</p>
                    <div className="rounded-lg bg-[#1d242e] border border-[#2d3746] p-3 text-[11px] text-slate-300 space-y-1">
                      <div className="font-semibold text-white">Einmalige 1-Minuten-Einrichtung:</div>
                      <div>1. <strong>Anki Desktop</strong> installieren & mit deinem AnkiWeb-Account anmelden.</div>
                      <div>2. In Anki: <code>Extras → Erweiterungen → Erweiterungen herunterladen</code>.</div>
                      <div>
                        3. Code <code className="text-sky-300 font-bold">2055492159</code> (AnkiConnect) eingeben & Anki neu starten.
                      </div>
                      <div>4. Anki offen lassen und hier auf <strong>2-Wege-Sync</strong> klicken!</div>
                    </div>
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncCloud}
                  onChange={(e) => setSyncCloud(e.target.checked)}
                />
                Automatisch auch mit <strong>AnkiWeb Cloud</strong> (Handy / iPad / Mac) synchronisieren
              </label>

              <div className="text-[11px] text-slate-400">
                Bereich: <strong className="text-slate-200">{selectedDeck === '__ALL__' ? 'Alle Decks' : selectedDeck}</strong>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={syncBusy || !ankiStatus?.connected}
                  onClick={handleTwoWaySync}
                  className="w-full flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 py-2.5 text-xs font-semibold text-white"
                >
                  <RefreshCw className={`h-4 w-4 ${syncBusy ? 'animate-spin' : ''}`} />
                  {syncBusy ? 'Synchronisiere…' : 'Vollständiger 2-Wege-Sync (Anki ↔ Lernapp ↔ AnkiWeb)'}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={syncBusy || !ankiStatus?.connected}
                    onClick={handlePullAnki}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-[#273140] hover:bg-[#313e50] disabled:opacity-40 border border-[#38465a] py-2 text-xs text-slate-200"
                  >
                    <ArrowDownToLine className="h-3.5 w-3.5 text-emerald-400" />
                    Nur von Anki laden
                  </button>
                  <button
                    type="button"
                    disabled={syncBusy || !ankiStatus?.connected}
                    onClick={handlePushAnki}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-[#273140] hover:bg-[#313e50] disabled:opacity-40 border border-[#38465a] py-2 text-xs text-slate-200"
                  >
                    <ArrowUpFromLine className="h-3.5 w-3.5 text-sky-400" />
                    Nur zu Anki hochladen
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
          <form
            onSubmit={handleImportSubmit}
            className="w-full max-w-xl rounded-2xl border border-[#2d3746] bg-[#1d242e] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#2a3441]">
              <h3 className="text-sm font-semibold text-white">Anki-Textdatei importieren (.txt / .tsv)</h3>
              <button type="button" onClick={() => setShowImportModal(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <input
                type="file"
                accept=".txt,.tsv,.csv"
                onChange={handleFileUpload}
                className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-[#273140] file:px-3 file:py-1.5 file:text-xs file:text-white hover:file:bg-[#313e50]"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={importDeck}
                  onChange={(e) => setImportDeck(e.target.value)}
                  placeholder="Fallback-Deck (falls kein #deck: Header)"
                  className="rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
                />
                <select
                  value={importModuleId}
                  onChange={(e) => setImportModuleId(e.target.value)}
                  className="rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white focus:outline-none"
                >
                  <option value="">Keinem Modul zuordnen</option>
                  {modules.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={8}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={'#separator:tab\n#html:true\n#deck:Modul::Thema\nFrage\tAntwort'}
                className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] p-3 font-mono text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-[#2a3441]">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="rounded-xl px-4 py-2 text-xs text-slate-300 hover:bg-[#273140]"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                className="rounded-xl bg-sky-600 hover:bg-sky-500 px-4 py-2 text-xs font-medium text-white"
              >
                Importieren
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
