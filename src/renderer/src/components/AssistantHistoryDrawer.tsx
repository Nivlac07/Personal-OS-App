import React, { useEffect, useState } from 'react'
import {
  Check,
  Database,
  ExternalLink,
  FileText,
  History,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  X
} from 'lucide-react'
import type {
  AssistantHistoryEntry,
  LearningModule,
  LocalSearchHit,
  VoiceSettings
} from '@shared/types'
import { api } from '../api'
import { speakText } from '../utils/voiceEngine'

export type DrawerTab = 'history' | 'search' | 'anki_extract'

interface Props {
  open: boolean
  initialTab: DrawerTab
  history: AssistantHistoryEntry[]
  initialSearchQuery?: string
  initialSearchHits?: LocalSearchHit[]
  activeModule: LearningModule | null
  modules: LearningModule[]
  voiceSettings: VoiceSettings
  onClose: () => void
  onRefresh: () => void
  onRequestLastAssistantText: (cb: (text: string) => void) => void
  onShowToast: (msg: string) => void
}

function formatEngineLabel(engine: string): string {
  switch (engine) {
    case 'ollama':
      return 'Lokal · Ollama'
    case 'gemini':
      return 'Cloud · Gemini'
    case 'openai_compatible':
      return 'Cloud · API'
    case 'claude_cli':
      return 'Cloud · Claude Abo'
    default:
      return 'Smart-Parser'
  }
}

export const AssistantHistoryDrawer: React.FC<Props> = ({
  open,
  initialTab,
  history,
  initialSearchQuery = '',
  initialSearchHits = [],
  activeModule,
  modules,
  voiceSettings,
  onClose,
  onRefresh,
  onRequestLastAssistantText,
  onShowToast
}) => {
  const [tab, setTab] = useState<DrawerTab>(initialTab)
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery)
  const [searchHits, setSearchHits] = useState<LocalSearchHit[]>(initialSearchHits)
  const [searching, setSearching] = useState(false)

  // Chat -> Anki extractor state
  const [extractText, setExtractText] = useState('')
  const [extracting, setExtracting] = useState(false)
  const [extractedCards, setExtractedCards] = useState<
    Array<{ front: string; back: string; tags: string[]; saved?: boolean }>
  >([])
  const [targetModuleId, setTargetModuleId] = useState<string>(activeModule?.id || modules[0]?.id || '')

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (initialSearchQuery) setSearchQuery(initialSearchQuery)
    if (initialSearchHits.length > 0) setSearchHits(initialSearchHits)
  }, [initialSearchQuery, initialSearchHits])

  useEffect(() => {
    if (activeModule?.id) setTargetModuleId(activeModule.id)
  }, [activeModule?.id])

  if (!open) return null

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!searchQuery.trim()) return
    setSearching(true)
    try {
      const res = await api.searchLocalContent(searchQuery.trim(), 20)
      setSearchHits(res.hits)
    } finally {
      setSearching(false)
    }
  }

  const runExtract = async (source: string) => {
    if (!source.trim()) {
      onShowToast('Kein Text vorhanden zum Extrahieren.')
      return
    }
    setExtracting(true)
    try {
      const res = await api.extractAnkiFromText(source)
      setExtractedCards(res.cards)
      if (res.cards.length === 0) {
        onShowToast('Keine eindeutigen Frage-Antwort-Karten erkannt.')
      }
    } catch (e) {
      onShowToast(e instanceof Error ? e.message : 'Extraktion fehlgeschlagen')
    } finally {
      setExtracting(false)
    }
  }

  const saveCard = async (idx: number) => {
    const card = extractedCards[idx]
    if (!card || card.saved) return
    const mod = modules.find((m) => m.id === targetModuleId)
    await api.createCard({
      deck: mod ? mod.name : 'Allgemein',
      moduleId: mod?.id ?? null,
      front: card.front,
      back: card.back,
      tags: card.tags
    })
    setExtractedCards((prev) => prev.map((c, i) => (i === idx ? { ...c, saved: true } : c)))
    onRefresh()
  }

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-[#181f29] border-l border-[#2a3441] shadow-2xl flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a3441]">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Sparkles className="h-4 w-4 text-sky-400" />
          <span>Personal OS Assistent</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-[#26303f] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-2 border-b border-[#252f3d] bg-[#141920] text-xs">
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-colors ${
            tab === 'history' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          <History className="h-3.5 w-3.5" />
          Verlauf ({history.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('search')}
          className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-colors ${
            tab === 'search' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Search className="h-3.5 w-3.5" />
          Dateisuche
        </button>
        <button
          type="button"
          onClick={() => setTab('anki_extract')}
          className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1.5 font-medium transition-colors ${
            tab === 'anki_extract' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Database className="h-3.5 w-3.5" />
          Chat → Anki
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {tab === 'history' && (
          <>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Letzte Sprach- &amp; Hub-Befehle</span>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    await api.clearAssistantHistory()
                    onRefresh()
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white"
                >
                  <Trash2 className="h-3 w-3" />
                  Leeren
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Noch keine Sprachbefehle in dieser Sitzung. Drücke <code>Alt+Space</code> oder
                klicke auf „Sprechen“.
              </p>
            ) : (
              history.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl bg-[#1d242e] border border-[#2a3441] p-3 space-y-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="rounded-full bg-[#252f3d] px-2 py-0.5 text-sky-300 font-medium">
                      {formatEngineLabel(item.engineUsed)}
                    </span>
                    <span className="text-slate-500">
                      {new Date(item.timestamp).toLocaleTimeString('de-DE', {
                        hour: '2-digit',
                        minute: '2-digit'
                      })}
                    </span>
                  </div>
                  <div className="text-slate-100 font-medium">„{item.userText}“</div>
                  {item.spokenReply && (
                    <div className="flex items-start justify-between gap-2 text-slate-300 leading-relaxed">
                      <span>{item.spokenReply}</span>
                      <button
                        type="button"
                        onClick={() => speakText(item.spokenReply, voiceSettings, api.getToken(), true)}
                        title="Nochmal vorlesen"
                        className="rounded p-1 text-slate-400 hover:bg-[#2a3545] hover:text-sky-300 shrink-0"
                      >
                        <Volume2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Alternative file candidates for 1-click correction! */}
                  {item.fileCandidates && item.fileCandidates.length > 1 && (
                    <div className="pt-2 border-t border-[#2a3441] space-y-1">
                      <div className="text-[10px] text-slate-400">
                        Andere passende Dateien (1-Klick zum Öffnen):
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {item.fileCandidates.slice(0, 5).map((cand) => (
                          <button
                            key={cand.fullPath}
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await api.openSandboxFile(
                                  cand.fullPath,
                                  item.lastAppName || undefined
                                )
                                onShowToast(res.message)
                              } catch (e) {
                                onShowToast(e instanceof Error ? e.message : 'Fehler beim Öffnen')
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#161b22] hover:bg-[#26303f] border border-[#2f3b4d] px-2 py-1 text-[11px] text-slate-200"
                          >
                            <FileText className="h-3 w-3 text-sky-400" />
                            {cand.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </>
        )}

        {tab === 'search' && (
          <div className="space-y-3">
            <form onSubmit={runSearch} className="flex items-center gap-1.5">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Stichwort in deinen lokalen Dateien suchen…"
                className="flex-1 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={searching}
                className="rounded-xl bg-sky-600 hover:bg-sky-500 px-3 py-2 text-xs font-medium text-white"
              >
                {searching ? '…' : 'Suchen'}
              </button>
            </form>

            <div className="space-y-2">
              {searchHits.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  Durchsucht alle Markdown-, Text-, LaTeX- und Code-Dateien innerhalb deiner
                  erlaubten Sandbox-Ordner.
                </p>
              ) : (
                searchHits.map((hit) => (
                  <div
                    key={`${hit.fullPath}:${hit.lineNumber}`}
                    className="rounded-xl bg-[#1d242e] border border-[#2a3441] p-3 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white truncate">
                        {hit.name}{' '}
                        <span className="text-[10px] font-normal text-slate-400">
                          Zeile {hit.lineNumber}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await api.openSandboxFile(hit.fullPath)
                            onShowToast(res.message)
                          } catch (e) {
                            onShowToast(e instanceof Error ? e.message : 'Fehler')
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#252f3d] hover:bg-[#313e50] px-2 py-1 text-[11px] text-sky-300 shrink-0"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Öffnen
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-300 font-mono bg-[#161b22] rounded-lg px-2 py-1.5 break-words">
                      {hit.snippet}
                    </p>
                    <div className="text-[10px] text-slate-500 font-mono truncate">{hit.fullPath}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'anki_extract' && (
          <div className="space-y-3 text-xs">
            <p className="text-slate-400 leading-relaxed">
              Extrahiert automatisch prüfungsrelevante Anki-Karten aus der letzten KI-Antwort im
              T3-Code-Chat (oder beliebigem Lerntext).
            </p>

            <div className="flex items-center gap-2">
              <select
                value={targetModuleId}
                onChange={(e) => setTargetModuleId(e.target.value)}
                className="flex-1 rounded-xl bg-[#161b22] border border-[#2d3746] px-2.5 py-1.5 text-xs text-white focus:outline-none"
              >
                <option value="">Deck: Allgemein</option>
                {modules.map((m) => (
                  <option key={m.id} value={m.id}>
                    Deck: {m.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={extracting}
                onClick={() => {
                  onRequestLastAssistantText((txt) => {
                    if (!txt) {
                      onShowToast('Keine KI-Antwort im aktiven Chat gefunden – füge unten Text ein.')
                      return
                    }
                    setExtractText(txt)
                    runExtract(txt)
                  })
                }}
                className="rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-3 py-1.5 font-medium text-white shrink-0"
              >
                {extracting ? 'Analysiere…' : 'Letzte KI-Antwort'}
              </button>
            </div>

            <textarea
              rows={4}
              value={extractText}
              onChange={(e) => setExtractText(e.target.value)}
              placeholder="Oder füge hier eine Erklärung / Zusammenfassung ein…"
              className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] p-2.5 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={extracting || !extractText.trim()}
              onClick={() => runExtract(extractText)}
              className="w-full rounded-xl bg-[#273140] hover:bg-[#313e50] disabled:opacity-40 border border-[#38465a] py-2 font-medium text-white"
            >
              {extracting ? 'Extrahiere Karten…' : 'Anki-Karten vorschlagen'}
            </button>

            {extractedCards.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-[#2a3441]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">
                    {extractedCards.length} Vorschläge
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      for (let i = 0; i < extractedCards.length; i++) {
                        if (!extractedCards[i].saved) await saveCard(i)
                      }
                      onShowToast('Alle vorgeschlagenen Karten gespeichert!')
                    }}
                    className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1 text-[11px] font-medium text-white"
                  >
                    Alle übernehmen
                  </button>
                </div>

                {extractedCards.map((c, i) => (
                  <div
                    key={i}
                    className="rounded-xl bg-[#1d242e] border border-[#2a3441] p-3 space-y-1.5"
                  >
                    <div className="font-semibold text-white">F: {c.front}</div>
                    <div className="text-slate-300">A: {c.back}</div>
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        disabled={c.saved}
                        onClick={() => saveCard(i)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium ${
                          c.saved
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-sky-600 hover:bg-sky-500 text-white'
                        }`}
                      >
                        {c.saved ? (
                          <>
                            <Check className="h-3 w-3" />
                            Gespeichert
                          </>
                        ) : (
                          'Übernehmen'
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
