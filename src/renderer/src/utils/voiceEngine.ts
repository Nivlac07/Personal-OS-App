import type { VoiceSettings } from '@shared/types'

export function resampleTo16kFloat32(samples: Float32Array, sourceSampleRate: number): Float32Array {
  const targetRate = 16000
  if (sourceSampleRate === targetRate) return samples
  const ratio = sourceSampleRate / targetRate
  const newLength = Math.max(1, Math.round(samples.length / ratio))
  const resampled = new Float32Array(newLength)
  for (let i = 0; i < newLength; i++) {
    const idx = i * ratio
    const low = Math.floor(idx)
    const high = Math.min(samples.length - 1, low + 1)
    const frac = idx - low
    resampled[i] = samples[low] * (1 - frac) + samples[high] * frac
  }
  return resampled
}

export function playVoiceChime(type: 'start' | 'done' | 'wake' = 'start'): void {
  try {
    const ctx = new AudioContext()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(ctx.destination)

    const now = ctx.currentTime
    if (type === 'start' || type === 'wake') {
      osc.type = 'sine'
      osc.frequency.setValueAtTime(520, now)
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.13)
      gain.gain.setValueAtTime(0.07, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2)
      osc.start(now)
      osc.stop(now + 0.22)
    } else {
      osc.type = 'sine'
      osc.frequency.setValueAtTime(640, now)
      osc.frequency.exponentialRampToValueAtTime(480, now + 0.12)
      gain.gain.setValueAtTime(0.05, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16)
      osc.start(now)
      osc.stop(now + 0.18)
    }
    setTimeout(() => ctx.close().catch(() => {}), 450)
  } catch {
    // ignore audio errors
  }
}

let activeAudioEl: HTMLAudioElement | null = null

export function stopSpeaking(): void {
  if (activeAudioEl) {
    try {
      activeAudioEl.pause()
      activeAudioEl.currentTime = 0
    } catch {}
    activeAudioEl = null
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel()
    } catch {}
  }
}

export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' Code-Block. ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' Formel. ')
    .replace(/\\\((.*?)\\\)/g, '$1')
    .replace(/<br\s*\/?>/gi, '. ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#*_`>[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1400)
}

export function pickBestGermanVoice(
  voices: SpeechSynthesisVoice[],
  language = 'de-DE'
): SpeechSynthesisVoice | undefined {
  const langPrefix = (language || 'de').slice(0, 2).toLowerCase()
  const langVoices = voices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix))
  if (langVoices.length === 0) return voices[0]

  // Prefer Microsoft Edge Natural/Multilingual neural voices over robotic legacy SAPI voices (Hedda/Stefan)
  const preferredPatterns = [
    /florian.*multilingual.*natural/i,
    /seraphina.*multilingual.*natural/i,
    /katja.*natural/i,
    /conrad.*natural/i,
    /amala.*natural/i,
    /killian.*natural/i,
    /natural/i,
    /neural/i,
    /google deutsch/i
  ]
  for (const re of preferredPatterns) {
    const hit = langVoices.find((v) => re.test(v.name))
    if (hit) return hit
  }
  return langVoices[0]
}

export async function speakText(
  text: string,
  voice: VoiceSettings,
  authToken?: string,
  force = false
): Promise<void> {
  if (!force && !voice.ttsEnabled) return
  const clean = cleanTextForSpeech(text)
  if (!clean) return

  stopSpeaking()

  // Optional local Piper TTS server via backend proxy
  if (voice.piperUrl.trim() && authToken) {
    try {
      const res = await fetch('/api/voice/piper', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Lernapp-Token': authToken
        },
        body: JSON.stringify({ text: clean })
      })
      if (res.ok) {
        const blob = await res.blob()
        const url = URL.createObjectURL(blob)
        const audio = new Audio(url)
        activeAudioEl = audio
        audio.onended = () => {
          URL.revokeObjectURL(url)
          if (activeAudioEl === audio) activeAudioEl = null
        }
        await audio.play()
        return
      }
    } catch {
      // fall back to built-in browser/Natural speech synthesis
    }
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    const utter = new SpeechSynthesisUtterance(clean)
    utter.lang = voice.language || 'de-DE'
    utter.rate = Math.max(0.6, Math.min(1.8, voice.ttsRate || 1.05))
    const voices = window.speechSynthesis.getVoices()
    if (voice.ttsVoiceName) {
      const chosen = voices.find((v) => v.name === voice.ttsVoiceName)
      if (chosen) utter.voice = chosen
    } else {
      const best = pickBestGermanVoice(voices, voice.language)
      if (best) utter.voice = best
    }
    window.speechSynthesis.speak(utter)
  }
}

export function extractWakewordCommand(
  transcript: string,
  wakeword: string
): { matched: boolean; command: string } {
  const cleanText = transcript.trim()
  const cleanWake = wakeword.trim().toLowerCase()
  if (!cleanText || !cleanWake) return { matched: false, command: '' }
  const escaped = cleanWake.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(
    `(?:^|\\b)(?:(?:hey|ok|okay|hallo|hi)\\s+)?${escaped}[,.:!?\\s]*([\\s\\S]*)$`,
    'i'
  )
  const match = cleanText.match(regex)
  if (!match) return { matched: false, command: '' }
  return { matched: true, command: (match[1] || '').trim() }
}

interface SpeechRecognitionAlternativeLike {
  transcript: string
}
interface SpeechRecognitionResultLike {
  isFinal: boolean
  0: SpeechRecognitionAlternativeLike
}
interface SpeechRecognitionEventLike {
  resultIndex: number
  results: ArrayLike<SpeechRecognitionResultLike>
}
interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null
  onerror: ((ev: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

export function isWebSpeechSupported(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as unknown as Record<string, unknown>
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition)
}

export function startWebSpeechRecognition(options: {
  language?: string
  continuous?: boolean
  onInterim?: (text: string) => void
  onFinal: (text: string) => void
  onEnd?: () => void
  onError?: (err: string) => void
}): { stop: () => void } | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike
    webkitSpeechRecognition?: new () => SpeechRecognitionLike
  }
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition
  if (!Ctor) return null

  const rec = new Ctor()
  rec.lang = options.language || 'de-DE'
  rec.continuous = Boolean(options.continuous)
  rec.interimResults = true

  let finalAccum = ''
  let stopped = false

  rec.onresult = (ev) => {
    let interim = ''
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const res = ev.results[i]
      const text = res[0]?.transcript || ''
      if (res.isFinal) {
        finalAccum = `${finalAccum} ${text}`.trim()
        if (options.continuous) {
          options.onFinal(text.trim())
        }
      } else {
        interim += text
      }
    }
    if (options.onInterim) {
      options.onInterim(`${finalAccum} ${interim}`.trim())
    }
  }

  rec.onerror = (ev) => {
    if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
      options.onError?.(ev.error || 'Spracherkennungsfehler')
    }
  }

  rec.onend = () => {
    if (!options.continuous && finalAccum.trim()) {
      options.onFinal(finalAccum.trim())
    }
    if (!stopped) {
      options.onEnd?.()
    }
  }

  try {
    rec.start()
  } catch (err) {
    options.onError?.(err instanceof Error ? err.message : 'Mikrofon konnte nicht gestartet werden')
    return null
  }

  return {
    stop: () => {
      stopped = true
      try {
        rec.stop()
      } catch {}
    }
  }
}

export class LocalVadRecorder {
  private stream: MediaStream | null = null
  private audioCtx: AudioContext | null = null
  private processor: ScriptProcessorNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private active = false
  private speaking = false
  private chunks: Float32Array[] = []
  private lastVoiceMs = 0
  private speechStartMs = 0
  private sampleRate = 48000
  private singleUtterance = false
  private onUtteranceCb: ((audio16k: Float32Array) => void) | null = null

  public flushNow(): void {
    if (!this.active || !this.speaking || this.chunks.length === 0) return
    const totalLen = this.chunks.reduce((acc, c) => acc + c.length, 0)
    const merged = new Float32Array(totalLen)
    let offset = 0
    for (const c of this.chunks) {
      merged.set(c, offset)
      offset += c.length
    }
    this.chunks = []
    this.speaking = false

    if (totalLen > this.sampleRate * 0.2 && this.onUtteranceCb) {
      this.onUtteranceCb(resampleTo16kFloat32(merged, this.sampleRate))
    }

    if (this.singleUtterance) {
      this.stop()
    }
  }

  public async start(options: {
    threshold: number
    silenceMs: number
    singleUtterance?: boolean
    onLevel?: (rms: number, isSpeaking: boolean) => void
    onUtterance: (audio16k: Float32Array) => void
    onError?: (err: string) => void
  }): Promise<void> {
    this.stop()
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      })
      this.audioCtx = new AudioContext()
      this.source = this.audioCtx.createMediaStreamSource(this.stream)
      this.processor = this.audioCtx.createScriptProcessor(4096, 1, 1)
      this.active = true
      this.speaking = Boolean(options.singleUtterance)
      this.singleUtterance = Boolean(options.singleUtterance)
      this.onUtteranceCb = options.onUtterance
      this.chunks = []
      this.speechStartMs = Date.now()
      this.lastVoiceMs = Date.now()
      this.sampleRate = this.audioCtx.sampleRate

      this.processor.onaudioprocess = (ev) => {
        if (!this.active) return
        const input = ev.inputBuffer.getChannelData(0)
        let sum = 0
        for (let i = 0; i < input.length; i++) sum += input[i] * input[i]
        const rms = Math.sqrt(sum / input.length)
        const now = Date.now()

        if (rms >= options.threshold) {
          if (!this.speaking) {
            this.speaking = true
            this.chunks = []
            this.speechStartMs = now
          }
          this.lastVoiceMs = now
        }

        if (this.speaking) {
          this.chunks.push(new Float32Array(input))
          const silentFor = now - this.lastVoiceMs
          const totalSpeech = now - this.speechStartMs
          if (silentFor >= options.silenceMs && totalSpeech >= 550) {
            this.flushNow()
          } else if (totalSpeech >= 20000) {
            this.flushNow()
          }
        }

        options.onLevel?.(rms, this.speaking)
      }

      this.source.connect(this.processor)
      this.processor.connect(this.audioCtx.destination)
    } catch (err) {
      this.stop()
      options.onError?.(err instanceof Error ? err.message : 'Mikrofonzugriff fehlgeschlagen')
    }
  }

  public stop(): void {
    this.active = false
    this.speaking = false
    this.chunks = []
    try {
      this.processor?.disconnect()
      this.source?.disconnect()
      this.audioCtx?.close()
      this.stream?.getTracks().forEach((t) => t.stop())
    } catch {
      // ignore
    }
    this.processor = null
    this.source = null
    this.audioCtx = null
    this.stream = null
  }
}
