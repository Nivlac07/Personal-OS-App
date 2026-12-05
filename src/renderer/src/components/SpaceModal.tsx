import React, { useState } from 'react'
import { FolderOpen, Trash2, X } from 'lucide-react'
import type {
  WorkspaceSpace,
  WorkspaceSpaceIcon,
  WorkspaceSpaceKind
} from '@shared/types'
import { api } from '../api'
import { renderSpaceIcon } from './SpaceRail'

const SPACE_COLORS = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#fb923c', '#60a5fa', '#2dd4bf']
const SPACE_ICONS: WorkspaceSpaceIcon[] = [
  'book',
  'code',
  'folder',
  'sparkles',
  'home',
  'rocket',
  'cpu',
  'briefcase'
]

interface Props {
  editingSpace?: WorkspaceSpace | null
  canDelete?: boolean
  onClose: () => void
  onSaved: (createdId?: string) => void
}

export const SpaceModal: React.FC<Props> = ({
  editingSpace,
  canDelete = false,
  onClose,
  onSaved
}) => {
  const [name, setName] = useState(editingSpace?.name || '')
  const [description, setDescription] = useState(editingSpace?.description || '')
  const [kind, setKind] = useState<WorkspaceSpaceKind>(editingSpace?.kind || 'projects')
  const [icon, setIcon] = useState<WorkspaceSpaceIcon>(editingSpace?.icon || 'folder')
  const [color, setColor] = useState(editingSpace?.color || '#a78bfa')
  const [defaultRootPath, setDefaultRootPath] = useState(editingSpace?.defaultRootPath || '')
  const [anki, setAnki] = useState(editingSpace?.features.anki ?? false)
  const [exams, setExams] = useState(editingSpace?.features.exams ?? false)
  const [stats, setStats] = useState(editingSpace?.features.stats ?? false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleKindChange = (nextKind: WorkspaceSpaceKind) => {
    setKind(nextKind)
    if (!editingSpace) {
      if (nextKind === 'learning') {
        setIcon('book')
        setAnki(true)
        setExams(true)
        setStats(true)
      } else if (nextKind === 'projects') {
        setIcon('code')
        setAnki(false)
        setExams(false)
        setStats(false)
      }
    }
  }

  const handlePickRoot = async () => {
    const res = await api.pickFolder(defaultRootPath || undefined)
    if (res.path) setDefaultRootPath(res.path)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setError('Bitte einen Namen eingeben.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      if (editingSpace) {
        await api.updateSpace(editingSpace.id, {
          name: name.trim(),
          description: description.trim(),
          kind,
          icon,
          color,
          defaultRootPath: defaultRootPath.trim(),
          features: { anki, exams, tasks: true, files: true, stats }
        })
        onSaved(editingSpace.id)
      } else {
        const res = await api.createSpace({
          name: name.trim(),
          description: description.trim(),
          kind,
          icon,
          color,
          defaultRootPath: defaultRootPath.trim(),
          features: { anki, exams, tasks: true, files: true, stats }
        })
        onSaved(res.space.id)
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!editingSpace) return
    if (!window.confirm(`Bereich "${editingSpace.name}" wirklich löschen? (Deine lokalen Dateien bleiben unberührt.)`)) {
      return
    }
    await api.deleteSpace(editingSpace.id)
    onSaved()
    onClose()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-2xl border border-[#2d3746] bg-[#1d242e] shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#2a3441]">
          <h2 className="text-sm font-semibold text-white">
            {editingSpace ? 'Bereich bearbeiten' : 'Neuen Bereich anlegen'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-[#2b3544] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="grid grid-cols-3 gap-2 text-xs">
            {(
              [
                ['learning', 'Lernen'],
                ['projects', 'Projekte'],
                ['custom', 'Eigener Bereich']
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => handleKindChange(k)}
                className={`rounded-xl border py-2 font-medium transition-colors ${
                  kind === k
                    ? 'bg-sky-500/15 border-sky-400/50 text-sky-200'
                    : 'bg-[#161b22] border-[#2d3746] text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="z. B. Projekte, Homeserver, Fußball-Taktik…"
              className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              autoFocus
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">Kurzbeschreibung</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Worum geht es in diesem Bereich?"
              className="w-full rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs text-slate-300 mb-1">
              Standard-Ordnerpfad für diesen Bereich
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={defaultRootPath}
                onChange={(e) => setDefaultRootPath(e.target.value)}
                placeholder="C:\Users\login\Documents\Github Projects"
                className="flex-1 rounded-xl bg-[#161b22] border border-[#2d3746] px-3 py-2 font-mono text-xs text-slate-200 focus:outline-none"
              />
              <button
                type="button"
                onClick={handlePickRoot}
                className="flex items-center gap-1 rounded-xl bg-[#273140] hover:bg-[#313e50] border border-[#38465a] px-3 py-2 text-xs text-slate-200"
              >
                <FolderOpen className="h-3.5 w-3.5 text-sky-400" />
                Wählen
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-300 mb-1.5">Icon</label>
              <div className="flex flex-wrap gap-1.5">
                {SPACE_ICONS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setIcon(ic)}
                    className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                      icon === ic
                        ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                        : 'bg-[#161b22] border-[#2d3746] text-slate-400 hover:text-white'
                    }`}
                  >
                    {renderSpaceIcon(ic, 'h-4 w-4')}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-300 mb-1.5">Akzentfarbe</label>
              <div className="flex flex-wrap gap-2">
                {SPACE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    className={`h-6 w-6 rounded-full ${
                      color === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#1d242e]' : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#161b22] border border-[#2a3441] p-3 space-y-2 text-xs text-slate-300">
            <div className="text-[11px] font-medium text-slate-400">Aktive Funktionen in diesem Bereich</div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={anki} onChange={(e) => setAnki(e.target.checked)} />
              Anki-Browser & Karteikarten anzeigen
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={exams} onChange={(e) => setExams(e.target.checked)} />
              Prüfungsdaten & Countdown aktivieren
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={stats} onChange={(e) => setStats(e.target.checked)} />
              Lernstatistik-Ansicht anzeigen
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-t border-[#2a3441]">
          {editingSpace && canDelete ? (
            <button
              type="button"
              onClick={handleDelete}
              className="flex items-center gap-1 rounded-xl px-3 py-2 text-xs text-rose-300 hover:bg-rose-500/15"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Löschen
            </button>
          ) : (
            <div />
          )}
          <div className="flex gap-2">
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
              className="rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white"
            >
              {saving ? 'Speichere…' : 'Speichern'}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
