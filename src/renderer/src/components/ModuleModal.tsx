import React, { useState } from 'react'
import { FolderOpen, FolderSearch, Plus, X, Check } from 'lucide-react'
import type { LearningModule, WorkspaceSpace } from '@shared/types'
import { api } from '../api'

const COLORS = [
  '#38bdf8',
  '#34d399',
  '#fbbf24',
  '#a78bfa',
  '#f472b6',
  '#fb923c',
  '#60a5fa',
  '#2dd4bf',
  '#f87171',
  '#a3e635'
]

interface Props {
  space: WorkspaceSpace
  editingModule?: LearningModule | null
  existingPaths: string[]
  onClose: () => void
  onSaved: () => void
}

export const ModuleModal: React.FC<Props> = ({
  space,
  editingModule,
  existingPaths,
  onClose,
  onSaved
}) => {
  const isLearning = space.kind === 'learning'
  const itemLabel = isLearning ? 'Modul' : 'Projekt'
  const defaultRoot = space.defaultRootPath

  const [tab, setTab] = useState<'single' | 'batch'>('single')
  const [name, setName] = useState(editingModule?.name || '')
  const [folderPath, setFolderPath] = useState(editingModule?.folderPath || '')
  const [color, setColor] = useState(
    editingModule?.color || COLORS[Math.floor(Math.random() * COLORS.length)]
  )
  const [examDate, setExamDate] = useState(editingModule?.examDate || '')
  const [scanAnki, setScanAnki] = useState(space.features.anki)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Batch scan state
  const [batchRoot, setBatchRoot] = useState(defaultRoot)
  const [foundSubs, setFoundSubs] = useState<Array<{ name: string; folderPath: string }>>([])
  const [selectedSubs, setSelectedSubs] = useState<Set<string>>(new Set())
  const [scanning, setScanning] = useState(false)

  const handlePickFolder = async (forBatch = false) => {
    try {
      const res = await api.pickFolder(forBatch ? batchRoot : folderPath || defaultRoot)
      if (!res.path) return
      if (forBatch) {
        setBatchRoot(res.path)
      } else {
        setFolderPath(res.path)
        if (!name.trim()) {
          const base = res.path.split(/[\\/]/).filter(Boolean).pop() || ''
          setName(base)
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleScanSubfolders = async () => {
    if (!batchRoot.trim()) return
    setScanning(true)
    setError(null)
    try {
      const res = await api.scanSubfolders(batchRoot.trim())
      const normExisting = new Set(existingPaths.map((p) => p.toLowerCase()))
      const filtered = res.subfolders.filter((s) => !normExisting.has(s.folderPath.toLowerCase()))
      setFoundSubs(filtered)
      setSelectedSubs(new Set(filtered.map((f) => f.folderPath)))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setScanning(false)
    }
  }

  const handleSubmitSingle = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setError('Bitte einen Modulnamen eingeben.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      if (editingModule) {
        await api.updateModule(editingModule.id, {
          name: name.trim(),
          color,
          folderPath: folderPath.trim(),
          examDate: examDate.trim() || null
        })
      } else {
        await api.createModule({
          spaceId: space.id,
          name: name.trim(),
          color,
          folderPath: folderPath.trim(),
          examDate: space.features.exams ? examDate.trim() || null : null,
          scanAnki: space.features.anki ? scanAnki : false
        })
      }
      onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleSubmitBatch = async () => {
    const toAdd = foundSubs.filter((f) => selectedSubs.has(f.folderPath))
    if (toAdd.length === 0) return
    setSaving(true)
    setError(null)
    try {
      for (let i = 0; i < toAdd.length; i++) {
        await api.createModule({
          spaceId: space.id,
          name: toAdd[i].name,
          folderPath: toAdd[i].folderPath,
          color: COLORS[i % COLORS.length],
          scanAnki: space.features.anki
        })
      }
      onSaved()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[#2d3746] bg-[#1d242e] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#2a3441]">
          <h2 className="text-sm font-semibold text-white">
            {editingModule
              ? `${itemLabel} bearbeiten`
              : `Neues ${itemLabel} in „${space.name}“ hinzufügen`}
          </h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-[#2b3544] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!editingModule && (
          <div className="flex border-b border-[#2a3441] px-5 pt-2 gap-4 text-xs">
            <button
              type="button"
              onClick={() => setTab('single')}
              className={`pb-2.5 border-b-2 font-medium transition-colors ${
                tab === 'single'
                  ? 'border-sky-400 text-sky-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Einzelnes Modul
            </button>
            <button
              type="button"
              onClick={() => setTab('batch')}
              className={`pb-2.5 border-b-2 font-medium transition-colors ${
                tab === 'batch'
                  ? 'border-sky-400 text-sky-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              Ordner nach Modulen scannen
            </button>
          </div>
        )}

        {error && (
          <div className="mx-5 mt-4 rounded-xl bg-rose-500/15 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        )}

        {tab === 'single' ? (
          <form onSubmit={handleSubmitSingle} className="p-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {itemLabel}name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  isLearning
                    ? 'z. B. Betriebssysteme, Elektronik, Optimierung…'
                    : 'z. B. Klangraum, Website Kunde X, Homeserver…'
                }
                className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                autoFocus
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Lokaler Material-Ordner auf dem PC (wird 1:1 als T3-Code-Projekt angelegt)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={folderPath}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="C:\Users\...\Studium\Semester 3\..."
                  className="flex-1 rounded-xl bg-[#161b22] border border-[#2d3746] px-3.5 py-2.5 text-xs font-mono text-slate-200 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handlePickFolder(false)}
                  className="flex items-center gap-1.5 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-2 text-xs text-slate-200 transition-colors"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
                  Wählen
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Farbe in der Sidebar
                </label>
                <div className="flex flex-wrap gap-2">
                  {COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      className={`h-6 w-6 rounded-full transition-transform ${
                        color === c ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#1d242e]' : 'opacity-75 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              {space.features.exams && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Prüfungsdatum (optional)
                  </label>
                  <input
                    type="date"
                    value={examDate}
                    onChange={(e) => setExamDate(e.target.value)}
                    className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-slate-200 focus:border-sky-500 focus:outline-none"
                  />
                </div>
              )}
            </div>

            {!editingModule && space.features.anki && (
              <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={scanAnki}
                  onChange={(e) => setScanAnki(e.target.checked)}
                  className="rounded border-slate-600 bg-[#161b22] text-sky-500"
                />
                Vorhandene Anki-Dateien (<code className="text-sky-300">Lernmaterial/Anki/*.txt</code>) direkt importieren
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-xs text-slate-300 hover:bg-[#273140]"
              >
                Abbrechen
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" />
                {saving ? 'Speichere…' : editingModule ? 'Speichern' : 'Modul anlegen'}
              </button>
            </div>
          </form>
        ) : (
          <div className="p-5 space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Übergeordneter Ordner (z. B. Semester-Ordner)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={batchRoot}
                  onChange={(e) => setBatchRoot(e.target.value)}
                  className="flex-1 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs font-mono text-slate-200 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => handlePickFolder(true)}
                  className="rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-2 text-xs text-slate-200"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
                </button>
                <button
                  type="button"
                  onClick={handleScanSubfolders}
                  disabled={scanning}
                  className="flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 px-3 py-2 text-xs font-medium text-white"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  Scannen
                </button>
              </div>
            </div>

            {foundSubs.length > 0 ? (
              <div className="max-h-56 overflow-y-auto space-y-1.5 rounded-xl bg-[#161b22] border border-[#2d3746] p-2.5">
                {foundSubs.map((sub) => {
                  const checked = selectedSubs.has(sub.folderPath)
                  return (
                    <button
                      key={sub.folderPath}
                      type="button"
                      onClick={() => {
                        const next = new Set(selectedSubs)
                        if (checked) next.delete(sub.folderPath)
                        else next.add(sub.folderPath)
                        setSelectedSubs(next)
                      }}
                      className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                        checked ? 'bg-sky-500/15 text-white' : 'text-slate-400 hover:bg-[#232c38]'
                      }`}
                    >
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded border ${
                          checked ? 'bg-sky-500 border-sky-500 text-white' : 'border-slate-600'
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                      <span className="font-medium truncate">{sub.name}</span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                Wähle einen Ordner aus und klicke auf „Scannen“, um Unterordner als eigene Module auszuwählen.
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-4 py-2 text-xs text-slate-300 hover:bg-[#273140]"
              >
                Abbrechen
              </button>
              <button
                type="button"
                disabled={saving || selectedSubs.size === 0}
                onClick={handleSubmitBatch}
                className="rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 px-4 py-2 text-xs font-medium text-white"
              >
                {saving ? 'Importiere…' : `${selectedSubs.size} Module hinzufügen`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
