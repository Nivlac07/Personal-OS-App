import React, { useRef, useState } from 'react'
import { Mic, MicOff, Loader2 } from 'lucide-react'
import type { VoiceSettings } from '@shared/types'
import {
  isWebSpeechSupported,
  playVoiceChime,
  startWebSpeechRecognition
} from '../utils/voiceEngine'

interface Props {
  voiceSettings: VoiceSettings
  onTranscript: (text: string) => void
  onLocalWhisperTranscribe?: (onDone: (text: string) => void) => Promise<void>
  title?: string
  size?: 'xs' | 'sm'
  className?: string
}

/**
 * Drop-in dictation button usable in any input, textarea, search field, Anki editor, or task form.
 */
export const DictateButton: React.FC<Props> = ({
  voiceSettings,
  onTranscript,
  onLocalWhisperTranscribe,
  title = 'Diktieren (Sprache-zu-Text)',
  size = 'xs',
  className = ''
}) => {
  const [listening, setListening] = useState(false)
  const [busy, setBusy] = useState(false)
  const stopRef = useRef<(() => void) | null>(null)

  const handleClick = async () => {
    if (listening) {
      stopRef.current?.()
      stopRef.current = null
      setListening(false)
      playVoiceChime('done')
      return
    }

    if (voiceSettings.sttEngine === 'whisper_local' && onLocalWhisperTranscribe) {
      setBusy(true)
      playVoiceChime('start')
      try {
        await onLocalWhisperTranscribe((txt) => {
          if (txt.trim()) onTranscript(txt.trim())
        })
      } finally {
        setBusy(false)
        playVoiceChime('done')
      }
      return
    }

    if (!isWebSpeechSupported()) {
      alert('Spracherkennung im Browser nicht verfügbar. Wechsle in den Einstellungen auf lokales Whisper (RTX GPU).')
      return
    }

    playVoiceChime('start')
    setListening(true)
    const handle = startWebSpeechRecognition({
      language: voiceSettings.language || 'de-DE',
      continuous: false,
      onFinal: (txt) => {
        if (txt.trim()) onTranscript(txt.trim())
      },
      onEnd: () => {
        setListening(false)
        stopRef.current = null
        playVoiceChime('done')
      },
      onError: () => {
        setListening(false)
        stopRef.current = null
      }
    })
    if (handle) {
      stopRef.current = handle.stop
    } else {
      setListening(false)
    }
  }

  const iconSize = size === 'sm' ? 'h-4 w-4' : 'h-3.5 w-3.5'

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={busy}
      title={listening ? 'Diktat stoppen' : title}
      className={`inline-flex items-center justify-center rounded-lg transition-colors ${
        size === 'sm' ? 'p-1.5' : 'p-1'
      } ${
        listening
          ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-400/50 animate-pulse'
          : 'text-slate-400 hover:bg-[#2a3545] hover:text-sky-300'
      } ${className}`}
    >
      {busy ? (
        <Loader2 className={`${iconSize} animate-spin text-sky-400`} />
      ) : listening ? (
        <MicOff className={iconSize} />
      ) : (
        <Mic className={iconSize} />
      )}
    </button>
  )
}
