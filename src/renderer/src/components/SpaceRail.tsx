import React from 'react'
import {
  BookOpen,
  Briefcase,
  Code2,
  Cpu,
  FolderKanban,
  Home,
  LayoutGrid,
  ListTodo,
  Mic,
  MicOff,
  Plus,
  Power,
  Rocket,
  Sparkles,
  Volume2,
  VolumeX
} from 'lucide-react'
import type { WorkspaceSpace, WorkspaceSpaceIcon } from '@shared/types'

export function renderSpaceIcon(icon: WorkspaceSpaceIcon, className = 'h-5 w-5') {
  switch (icon) {
    case 'book':
      return <BookOpen className={className} />
    case 'code':
      return <Code2 className={className} />
    case 'folder':
      return <FolderKanban className={className} />
    case 'sparkles':
      return <Sparkles className={className} />
    case 'home':
      return <Home className={className} />
    case 'rocket':
      return <Rocket className={className} />
    case 'cpu':
      return <Cpu className={className} />
    case 'briefcase':
      return <Briefcase className={className} />
    default:
      return <FolderKanban className={className} />
  }
}

interface Props {
  spaces: WorkspaceSpace[]
  activeSpaceId: string | null
  inHub: boolean
  inLists?: boolean
  dueRemindersCount?: number
  isVoiceListening: boolean
  isWakewordActive: boolean
  ttsEnabled: boolean
  onOpenHub: () => void
  onOpenLists: () => void
  onSelectSpace: (spaceId: string) => void
  onAddSpace: () => void
  onTriggerVoiceCommand: () => void
  onToggleWakeword: () => void
  onReadOrStopSpeech: () => void
  onShutdownApp?: () => void
}

export const SpaceRail: React.FC<Props> = ({
  spaces,
  activeSpaceId,
  inHub,
  inLists = false,
  dueRemindersCount = 0,
  isVoiceListening,
  isWakewordActive,
  ttsEnabled,
  onOpenHub,
  onOpenLists,
  onSelectSpace,
  onAddSpace,
  onTriggerVoiceCommand,
  onToggleWakeword,
  onReadOrStopSpeech,
  onShutdownApp
}) => {
  return (
    <nav
      aria-label="Arbeitsbereiche"
      className="w-[58px] shrink-0 flex flex-col items-center py-3 bg-[#141920] border-r border-[#242e3b] select-none h-full gap-2"
    >
      {/* Hub / Auswahl */}
      <div className="relative flex items-center justify-center w-full">
        {inHub && (
          <span className="absolute left-0 h-6 w-1 rounded-r-full bg-sky-400" />
        )}
        <button
          type="button"
          onClick={onOpenHub}
          title="Startseite / Bereich wählen"
          className={`flex h-10 w-10 items-center justify-center rounded-xl transition-all ${
            inHub
              ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40 shadow-sm'
              : 'text-slate-400 hover:bg-[#212936] hover:text-white'
          }`}
        >
          <LayoutGrid className="h-5 w-5" />
        </button>
      </div>

      {/* Global ToDos, Lists & Reminders shortcut */}
      <div className="relative flex items-center justify-center w-full">
        {inLists && (
          <span className="absolute left-0 h-6 w-1 rounded-r-full bg-amber-400" />
        )}
        <button
          type="button"
          onClick={onOpenLists}
          title="Alle ToDos, Listen & Erinnerungen"
          className={`relative flex h-10 w-10 items-center justify-center rounded-xl transition-all ${
            inLists
              ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40 shadow-sm'
              : 'text-slate-400 hover:bg-[#212936] hover:text-white'
          }`}
        >
          <ListTodo className="h-5 w-5" />
          {dueRemindersCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-400 px-1 text-[9px] font-bold text-slate-950 ring-2 ring-[#141920]">
              {dueRemindersCount}
            </span>
          )}
        </button>
      </div>

      <div className="w-7 border-t border-[#25303f] my-0.5" />

      {/* Spaces */}
      <div className="flex-1 flex flex-col items-center gap-2 overflow-y-auto w-full px-1">
        {spaces.map((space) => {
          const active = !inHub && activeSpaceId === space.id
          return (
            <div key={space.id} className="relative flex items-center justify-center w-full">
              {active && (
                <span
                  className="absolute left-0 h-6 w-1 rounded-r-full"
                  style={{ backgroundColor: space.color }}
                />
              )}
              <button
                type="button"
                onClick={() => onSelectSpace(space.id)}
                title={`${space.name}${space.description ? ' – ' + space.description : ''}`}
                className={`flex h-10 w-10 items-center justify-center rounded-xl transition-all border ${
                  active
                    ? 'bg-[#222c3a] text-white shadow-sm'
                    : 'border-transparent text-slate-400 hover:bg-[#1e2632] hover:text-slate-100'
                }`}
                style={
                  active
                    ? { borderColor: `${space.color}66`, color: space.color }
                    : undefined
                }
              >
                {renderSpaceIcon(space.icon, 'h-5 w-5')}
              </button>
            </div>
          )
        })}

        <button
          type="button"
          onClick={onAddSpace}
          title="Neuen Bereich hinzufügen (z. B. Alltag, Homeserver, Business…)"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-dashed border-[#334155] text-slate-400 hover:border-sky-400/60 hover:text-sky-300 hover:bg-[#1d2531] transition-colors mt-1"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* Bottom Voice Command & TTS Controls */}
      <div className="flex flex-col items-center gap-2 pt-2 border-t border-[#25303f] w-full">
        <button
          type="button"
          onClick={onTriggerVoiceCommand}
          title="Sprachbefehl / Diktieren (Alt+Space)"
          className={`relative flex h-10 w-10 items-center justify-center rounded-xl transition-all ${
            isVoiceListening
              ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/30 animate-pulse'
              : 'bg-sky-500/15 text-sky-300 border border-sky-400/30 hover:bg-sky-500/25 hover:text-white'
          }`}
        >
          {isVoiceListening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          {isWakewordActive && !isVoiceListening && (
            <span
              title="Wakeword aktiv"
              className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-[#141920]"
            />
          )}
        </button>

        <button
          type="button"
          onClick={onToggleWakeword}
          title={
            isWakewordActive
              ? 'Dauer-Lauscher (Wakeword) AUS schalten'
              : 'Dauer-Lauscher (Wakeword) AN schalten'
          }
          className={`rounded-lg px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider border transition-colors ${
            isWakewordActive
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-[#1c232d] border-[#2c3747] text-slate-500 hover:text-slate-300'
          }`}
        >
          {isWakewordActive ? 'Wake' : 'Mic'}
        </button>

        <button
          type="button"
          onClick={onReadOrStopSpeech}
          title="Letzte KI-Antwort vorlesen / Vorlesen stoppen"
          className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
            ttsEnabled
              ? 'text-slate-300 hover:bg-[#212936] hover:text-sky-300'
              : 'text-slate-600 hover:bg-[#212936] hover:text-slate-400'
          }`}
        >
          {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>

        {onShutdownApp && (
          <button
            type="button"
            onClick={onShutdownApp}
            title="KI-Hub komplett beenden (stoppt Hintergrund-Server, T3 Code & Ollama)"
            className="flex h-8 w-8 items-center justify-center rounded-xl text-slate-600 hover:bg-rose-500/15 hover:text-rose-300 transition-colors"
          >
            <Power className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </nav>
  )
}
