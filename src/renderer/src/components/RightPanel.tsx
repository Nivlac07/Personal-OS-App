import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  Circle,
  Copy,
  Database,
  ExternalLink,
  FileText,
  Folder,
  FolderOpen,
  Plus,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react'
import type { AnkiCard, LearningModule, ModuleFileNode, StudyTask, VoiceSettings } from '@shared/types'
import { api } from '../api'
import { MathText } from './MathText'
import { DictateButton } from './DictateButton'

export type RightPanelTab = 'tasks' | 'files' | 'anki' | null

interface Props {
  tab: RightPanelTab
  module: LearningModule | null
  tasks: StudyTask[]
  cards: AnkiCard[]
  voiceSettings: VoiceSettings
  onLocalWhisperTranscribe?: (onDone: (text: string) => void) => Promise<void>
  onClose: () => void
  onRefresh: () => void
  onOpenAnkiStudy: (moduleId: string) => void
}

export const RightPanel: React.FC<Props> = ({
  tab,
  module,
  tasks,
  cards,
  voiceSettings,
  onLocalWhisperTranscribe,
  onClose,
  onRefresh,
  onOpenAnkiStudy
}) => {
  const [files, setFiles] = useState<ModuleFileNode[]>([])
  const [loadingFiles, setLoadingFiles] = useState(false)
  const [copiedPath, setCopiedPath] = useState<string | null>(null)

  const [newTaskTitle, setNewTaskTitle] = useState('')
  const [newTaskDue, setNewTaskDue] = useState('')
  const [newTaskMins, setNewTaskMins] = useState('')

  const [newFront, setNewFront] = useState('')
  const [newBack, setNewBack] = useState('')
  const [scanMsg, setScanMsg] = useState<string | null>(null)

  const loadFiles = async () => {
    if (!module?.folderPath) {
      setFiles([])
      return
    }
    setLoadingFiles(true)
    try {
      const res = await api.getModuleFiles(module.id)
      setFiles(res.files)
    } catch {
      setFiles([])
    } finally {
      setLoadingFiles(false)
    }
  }

  useEffect(() => {
    if (tab === 'files' && module) {
      loadFiles()
    }
  }, [tab, module?.id])

  if (!tab) return null

  const modTasks = module ? tasks.filter((t) => t.moduleId === module.id) : []
  const modCards = module ? cards.filter((c) => c.moduleId === module.id) : []
  const dueModCards = modCards.filter((c) => Date.parse(c.dueAt) <= Date.now())

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!module || !newTaskTitle.trim()) return
    await api.createTask({
      moduleId: module.id,
      title: newTaskTitle.trim(),
      dueAt: newTaskDue ? new Date(newTaskDue).toISOString() : null,
      estimatedMinutes: newTaskMins ? Number(newTaskMins) : null
    })
    setNewTaskTitle('')
    setNewTaskDue('')
    setNewTaskMins('')
    onRefresh()
  }

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!module || !newFront.trim() || !newBack.trim()) return
    await api.createCard({
      deck: module.name,
      moduleId: module.id,
      front: newFront.trim(),
      back: newBack.trim()
    })
    setNewFront('')
    setNewBack('')
    onRefresh()
  }

  const handleScanAnki = async () => {
    if (!module) return
    const res = await api.scanModuleAnki(module.id)
    setScanMsg(`${res.added} neue Karten importiert (${res.skipped} bereits vorhanden)`)
    onRefresh()
    setTimeout(() => setScanMsg(null), 4000)
  }

  const copyMention = (fullPath: string) => {
    navigator.clipboard.writeText(`"${fullPath}"`).catch(() => {})
    setCopiedPath(fullPath)
    setTimeout(() => setCopiedPath(null), 1500)
  }

  const renderFileTree = (nodes: ModuleFileNode[], depth = 0) =>
    nodes.map((node) => (
      <div key={node.fullPath}>
        <div
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
          className="group flex items-center gap-1.5 rounded-md py-1 pr-2 text-xs text-slate-300 hover:bg-[#252f3d]"
        >
          {node.isDirectory ? (
            <Folder className="h-3.5 w-3.5 shrink-0 text-amber-400/80" />
          ) : (
            <FileText className="h-3.5 w-3.5 shrink-0 text-sky-400/80" />
          )}
          <span className="flex-1 truncate" title={node.relativePath}>
            {node.name}
          </span>
          {!node.isDirectory && (
            <div className="hidden group-hover:flex items-center gap-1">
              <button
                type="button"
                onClick={() => copyMention(node.fullPath)}
                title="Dateipfad kopieren"
                className="rounded p-0.5 text-slate-400 hover:bg-[#344154] hover:text-white"
              >
                <Copy className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => module && api.openModulePath(module.id, node.fullPath)}
                title="Datei öffnen"
                className="rounded p-0.5 text-slate-400 hover:bg-[#344154] hover:text-white"
              >
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          )}
          {copiedPath === node.fullPath && (
            <span className="text-[10px] text-emerald-400">Kopiert</span>
          )}
        </div>
        {node.children && node.children.length > 0 && renderFileTree(node.children, depth + 1)}
      </div>
    ))

  return (
    <aside className="w-[320px] shrink-0 flex flex-col bg-[#1b222c] border-l border-[#2a3441] h-full">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[#2a3441]">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white truncate">
            {tab === 'tasks' && 'Anstehende Aufgaben'}
            {tab === 'files' && 'Lokales Lernmaterial'}
            {tab === 'anki' && 'Modul-Anki'}
          </div>
          <div className="text-[11px] text-slate-400 truncate">
            {module ? module.name : 'Kein Modul gewählt'}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-[#2a3545] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {!module ? (
        <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-slate-400">
          Wähle links ein Modul aus, um Aufgaben, Dateien oder Anki-Karten dafür anzuzeigen.
        </div>
      ) : tab === 'tasks' ? (
        <div className="flex-1 flex flex-col overflow-hidden">
          <form onSubmit={handleAddTask} className="p-3 border-b border-[#2a3441] space-y-2">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="Neue Aufgabe für dieses Modul…"
                className="flex-1 rounded-lg bg-[#161b22] border border-[#2d3746] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <DictateButton
                voiceSettings={voiceSettings}
                onLocalWhisperTranscribe={onLocalWhisperTranscribe}
                onTranscript={(txt) => setNewTaskTitle((prev) => (prev ? `${prev} ${txt}` : txt))}
                title="Aufgabe diktieren"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={newTaskDue}
                onChange={(e) => setNewTaskDue(e.target.value)}
                className="flex-1 rounded-lg bg-[#161b22] border border-[#2d3746] px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
              />
              <input
                type="number"
                value={newTaskMins}
                onChange={(e) => setNewTaskMins(e.target.value)}
                placeholder="Min"
                className="w-16 rounded-lg bg-[#161b22] border border-[#2d3746] px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg bg-sky-600 hover:bg-sky-500 px-2.5 py-1 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>

          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {modTasks.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-8">Keine Aufgaben in diesem Modul.</p>
            ) : (
              modTasks.map((task) => (
                <div
                  key={task.id}
                  className="group flex items-start gap-2 rounded-xl bg-[#222b37] border border-[#2e3a4b] p-2.5"
                >
                  <button
                    type="button"
                    onClick={async () => {
                      await api.updateTask(task.id, { completed: !task.completed })
                      onRefresh()
                    }}
                    className="mt-0.5 text-slate-400 hover:text-emerald-400"
                  >
                    {task.completed ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Circle className="h-4 w-4" />
                    )}
                  </button>
                  <div className="flex-1 min-w-0">
                    <div
                      className={`text-xs ${
                        task.completed ? 'line-through text-slate-500' : 'text-slate-100'
                      }`}
                    >
                      {task.title}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
                      {task.dueAt && (
                        <span>{new Date(task.dueAt).toLocaleDateString('de-DE')}</span>
                      )}
                      {task.estimatedMinutes && <span>{task.estimatedMinutes} Min</span>}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteTask(task.id)
                      onRefresh()
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      ) : tab === 'files' ? (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-[#2a3441]">
            <button
              type="button"
              onClick={loadFiles}
              className="flex items-center gap-1 rounded-lg bg-[#252f3d] hover:bg-[#2f3c4e] px-2.5 py-1 text-[11px] text-slate-200"
            >
              <RefreshCw className={`h-3 w-3 ${loadingFiles ? 'animate-spin' : ''}`} />
              Neu laden
            </button>
            <button
              type="button"
              onClick={() => api.openModulePath(module.id)}
              className="flex items-center gap-1 rounded-lg bg-[#252f3d] hover:bg-[#2f3c4e] px-2.5 py-1 text-[11px] text-slate-200"
            >
              <FolderOpen className="h-3 w-3 text-sky-400" />
              Im Explorer
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-2">
            {!module.folderPath ? (
              <p className="text-xs text-slate-500 p-4 text-center">
                Kein lokaler Ordner mit diesem Modul verknüpft.
              </p>
            ) : files.length === 0 ? (
              <p className="text-xs text-slate-500 p-4 text-center">
                {loadingFiles ? 'Lade Dateien…' : 'Ordner ist leer oder nicht erreichbar.'}
              </p>
            ) : (
              renderFileTree(files)
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="p-3 border-b border-[#2a3441] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-300">
                <strong className="text-sky-300">{dueModCards.length}</strong> fällig /{' '}
                {modCards.length} gesamt
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={handleScanAnki}
                  title="Lernmaterial/Anki/*.txt scannen"
                  className="rounded-lg bg-[#252f3d] hover:bg-[#2f3c4e] px-2 py-1 text-[11px] text-slate-200"
                >
                  Sync .txt
                </button>
                <button
                  type="button"
                  disabled={dueModCards.length === 0}
                  onClick={() => onOpenAnkiStudy(module.id)}
                  className="rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 px-2.5 py-1 text-[11px] font-medium text-white"
                >
                  Lernen
                </button>
              </div>
            </div>
            {scanMsg && <div className="text-[11px] text-emerald-300">{scanMsg}</div>}
          </div>

          <form onSubmit={handleAddCard} className="p-3 border-b border-[#2a3441] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-400">Schnell neue Karte anlegen</span>
              <div className="flex items-center gap-1">
                <DictateButton
                  voiceSettings={voiceSettings}
                  onLocalWhisperTranscribe={onLocalWhisperTranscribe}
                  onTranscript={(txt) => setNewFront((prev) => (prev ? `${prev} ${txt}` : txt))}
                  title="Frage diktieren"
                />
              </div>
            </div>
            <textarea
              rows={2}
              value={newFront}
              onChange={(e) => setNewFront(e.target.value)}
              placeholder="Frage (unterstützt LaTeX \(...\))"
              className="w-full rounded-lg bg-[#161b22] border border-[#2d3746] p-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <textarea
              rows={2}
              value={newBack}
              onChange={(e) => setNewBack(e.target.value)}
              placeholder="Antwort"
              className="w-full rounded-lg bg-[#161b22] border border-[#2d3746] p-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              className="w-full rounded-lg bg-[#273140] hover:bg-[#313e50] py-1.5 text-xs font-medium text-slate-100"
            >
              + Karte speichern
            </button>
          </form>

          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {modCards.slice(0, 30).map((c) => (
              <div
                key={c.id}
                className="rounded-xl bg-[#222b37] border border-[#2e3a4b] p-2.5 space-y-1"
              >
                <MathText text={c.front} className="text-xs font-medium text-slate-100" />
                <MathText
                  text={c.back}
                  className="text-[11px] text-slate-400 border-t border-[#2e3a4b] pt-1"
                />
              </div>
            ))}
            {modCards.length === 0 && (
              <div className="flex flex-col items-center justify-center py-8 text-center text-xs text-slate-500">
                <Database className="h-5 w-5 mb-2 opacity-50" />
                Noch keine Karten für dieses Modul.
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  )
}
