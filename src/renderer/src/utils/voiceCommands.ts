import type { LearningModule, WorkspaceSpace } from '@shared/types'

export type VoiceCommandAction =
  | { type: 'open_hub' }
  | { type: 'switch_space'; spaceId: string; spaceName: string }
  | { type: 'open_module'; moduleId: string; spaceId: string; moduleName: string }
  | { type: 'open_view'; view: 'today' | 'anki' | 'stats' | 'settings' }
  | { type: 'start_anki_study' }
  | { type: 'create_task'; title: string; moduleId: string | null }
  | { type: 'set_internet'; action: 'block' | 'allow' | 'temp_15m' }
  | { type: 'stop_speaking' }
  | { type: 'read_last_answer' }
  | { type: 'anki_voice_action'; action: 'reveal' | 1 | 2 | 3 | 4 }
  | { type: 'prompt_ai'; text: string }

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[.,!?;:]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseVoiceCommand(
  rawTranscript: string,
  ctx: {
    spaces: WorkspaceSpace[]
    modules: LearningModule[]
    inAnkiStudy?: boolean
  }
): VoiceCommandAction {
  const clean = rawTranscript.trim()
  const lower = norm(clean)

  if (!lower) {
    return { type: 'prompt_ai', text: '' }
  }

  // Stop speaking immediately
  if (/^(stopp|stop|ruhe|leise|vorlesen stoppen|hör auf|halt an)$/.test(lower)) {
    return { type: 'stop_speaking' }
  }

  // Read last AI answer
  if (/^(lies vor|vorlesen|antwort vorlesen|letzte antwort vorlesen)$/.test(lower)) {
    return { type: 'read_last_answer' }
  }

  // Hands-free Anki study commands
  if (ctx.inAnkiStudy) {
    if (/^(antwort|antwort zeigen|umdrehen|auflösen|weiter)$/.test(lower)) {
      return { type: 'anki_voice_action', action: 'reveal' }
    }
    if (/^(nochmal|falsch|eins|1)$/.test(lower)) {
      return { type: 'anki_voice_action', action: 1 }
    }
    if (/^(schwer|zwei|2)$/.test(lower)) {
      return { type: 'anki_voice_action', action: 2 }
    }
    if (/^(gut|richtig|drei|3)$/.test(lower)) {
      return { type: 'anki_voice_action', action: 3 }
    }
    if (/^(einfach|leicht|vier|4)$/.test(lower)) {
      return { type: 'anki_voice_action', action: 4 }
    }
  }

  // Hub / Home
  if (/^(öffne |zeig |geh zu |wechsle zu )?(startseite|hub|übersicht|auswahl|hauptmenü)$/.test(lower)) {
    return { type: 'open_hub' }
  }

  // Built-in views
  if (/^(öffne |zeig |geh zu )?heute$/.test(lower)) {
    return { type: 'open_view', view: 'today' }
  }
  if (/^(öffne |zeig |geh zu )?(anki|anki browser|karteikarten)$/.test(lower)) {
    return { type: 'open_view', view: 'anki' }
  }
  if (/^(starte |lerne )?(anki|karteikarten)( lernen| jetzt)?$/.test(lower)) {
    return { type: 'start_anki_study' }
  }
  if (/^(öffne |zeig |geh zu )?(statistik|statistiken|fortschritt)$/.test(lower)) {
    return { type: 'open_view', view: 'stats' }
  }
  if (/^(öffne |zeig |geh zu )?(einstellungen|settings|konfiguration)$/.test(lower)) {
    return { type: 'open_view', view: 'settings' }
  }

  // Internet Guard voice toggles
  if (/internet(sperre)?\s+(an|aktivieren|blockieren|sperren|ausmachen)/.test(lower)) {
    return { type: 'set_internet', action: 'block' }
  }
  if (/internet\s+(für\s+)?15\s+min/.test(lower) || /internet\s+temporär/.test(lower)) {
    return { type: 'set_internet', action: 'temp_15m' }
  }
  if (/internet(sperre)?\s+(aus|erlauben|freigeben|deaktivieren)/.test(lower)) {
    return { type: 'set_internet', action: 'allow' }
  }

  // Create task: "Neue Aufgabe [in <Modul>][:] <Titel>"
  const taskPrefix = clean.match(/^(?:neue aufgabe|aufgabe hinzufügen|erstelle aufgabe)\s*(.*)$/i)
  if (taskPrefix && taskPrefix[1].trim()) {
    let rest = taskPrefix[1].trim()
    let matchedModId: string | null = null

    if (/^in\s+/i.test(rest)) {
      const afterIn = rest.replace(/^in\s+/i, '')
      // 1. Prefer matching any known module name (longest first) even without a colon
      const sortedMods = [...ctx.modules].sort((a, b) => b.name.length - a.name.length)
      const hit = sortedMods.find((m) =>
        afterIn.toLowerCase().startsWith(m.name.toLowerCase())
      )
      if (hit) {
        matchedModId = hit.id
        rest = afterIn.slice(hit.name.length).replace(/^[\s:,-]+/, '').trim()
      } else {
        const colonIdx = afterIn.indexOf(':')
        if (colonIdx > 0) {
          const modGuess = afterIn.slice(0, colonIdx).trim().toLowerCase()
          const mod = ctx.modules.find((m) => m.name.toLowerCase().includes(modGuess))
          if (mod) matchedModId = mod.id
          rest = afterIn.slice(colonIdx + 1).trim()
        }
      }
    } else {
      rest = rest.replace(/^:\s*/, '').trim()
    }

    if (rest) {
      return { type: 'create_task', title: rest, moduleId: matchedModId }
    }
  }

  // Switch space ("Wechsle zu Projekte", "Öffne Lernapp", etc.)
  const switchPrefix = lower.match(/^(?:wechsle zu|wechsle zur|wechsle zum|öffne|geh zu|geh in|zeig)\s+(.+)$/)
  if (switchPrefix) {
    const target = switchPrefix[1].trim()

    // Check spaces first
    for (const sp of ctx.spaces) {
      const spName = norm(sp.name)
      if (
        target === spName ||
        (sp.kind === 'learning' && /^(lernen|lernapp|studium|lernraum)$/.test(target)) ||
        (sp.kind === 'projects' && /^(projekte|projekt|coding|code)$/.test(target))
      ) {
        return { type: 'switch_space', spaceId: sp.id, spaceName: sp.name }
      }
    }

    // Check modules / projects by name
    const mod = ctx.modules.find(
      (m) => norm(m.name) === target || norm(m.name).includes(target) || target.includes(norm(m.name))
    )
    if (mod) {
      return { type: 'open_module', moduleId: mod.id, spaceId: mod.spaceId, moduleName: mod.name }
    }
  }

  // Default: forward spoken text directly as AI prompt
  return { type: 'prompt_ai', text: clean }
}
