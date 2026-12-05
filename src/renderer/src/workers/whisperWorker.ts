import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'

env.allowLocalModels = false
env.useBrowserCache = true
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.wasmPaths = '/ort/'
  env.backends.onnx.wasm.numThreads = 1
}

let transcriber: AutomaticSpeechRecognitionPipeline | null = null
let loadedModel = ''
let loadedDevice: 'webgpu' | 'wasm' = 'wasm'

type IncomingMsg =
  | { type: 'load'; model: string; device: 'webgpu' | 'wasm' }
  | { type: 'transcribe'; id: string; audio: Float32Array; language?: string }
  | { type: 'unload' }

async function loadModel(model: string, preferredDevice: 'webgpu' | 'wasm'): Promise<void> {
  if (transcriber && loadedModel === model && loadedDevice === preferredDevice) {
    self.postMessage({ type: 'ready', model: loadedModel, device: loadedDevice })
    return
  }

  if (transcriber) {
    try {
      await transcriber.dispose()
    } catch {
      // ignore dispose errors
    }
    transcriber = null
  }

  const hasWebGpu =
    preferredDevice === 'webgpu' &&
    typeof navigator !== 'undefined' &&
    'gpu' in navigator &&
    Boolean((navigator as Navigator & { gpu?: unknown }).gpu)

  const progressCallback = (info: {
    status?: string
    file?: string
    progress?: number
  }): void => {
    self.postMessage({
      type: 'progress',
      status: info.status || 'loading',
      file: info.file || '',
      progress: typeof info.progress === 'number' ? info.progress : undefined
    })
  }

  const tryCreate = async (device: 'webgpu' | 'wasm'): Promise<AutomaticSpeechRecognitionPipeline> => {
    self.postMessage({
      type: 'status',
      message:
        device === 'webgpu'
          ? `Lade ${model} auf GPU (WebGPU)…`
          : `Lade ${model} auf CPU (WASM)…`
    })

    const dtype =
      device === 'webgpu'
        ? {
            encoder_model: 'fp32' as const,
            decoder_model_merged: 'q4' as const
          }
        : 'q8'

    const pipe = await pipeline('automatic-speech-recognition', model, {
      device,
      dtype,
      progress_callback: progressCallback
    })
    return pipe as unknown as AutomaticSpeechRecognitionPipeline
  }

  try {
    if (hasWebGpu) {
      try {
        transcriber = await tryCreate('webgpu')
        loadedDevice = 'webgpu'
      } catch {
        transcriber = await tryCreate('wasm')
        loadedDevice = 'wasm'
      }
    } else {
      transcriber = await tryCreate('wasm')
      loadedDevice = 'wasm'
    }

    loadedModel = model
    self.postMessage({ type: 'ready', model: loadedModel, device: loadedDevice })
  } catch (err) {
    transcriber = null
    loadedModel = ''
    self.postMessage({
      type: 'error',
      error: err instanceof Error ? err.message : String(err)
    })
  }
}

self.onmessage = async (event: MessageEvent<IncomingMsg>) => {
  const msg = event.data
  if (!msg) return

  if (msg.type === 'load') {
    await loadModel(msg.model, msg.device)
    return
  }

  if (msg.type === 'unload') {
    if (transcriber) {
      try {
        await transcriber.dispose()
      } catch {
        // ignore
      }
      transcriber = null
      loadedModel = ''
    }
    self.postMessage({ type: 'unloaded' })
    return
  }

  if (msg.type === 'transcribe') {
    if (!transcriber) {
      self.postMessage({
        type: 'result',
        id: msg.id,
        text: '',
        error: 'Whisper-Modell ist noch nicht geladen.'
      })
      return
    }
    try {
      const lang = (msg.language || 'german').toLowerCase().startsWith('en') ? 'english' : 'german'
      const out = (await transcriber(msg.audio, {
        language: lang,
        task: 'transcribe',
        chunk_length_s: 30,
        stride_length_s: 5
      })) as { text?: string }
      self.postMessage({
        type: 'result',
        id: msg.id,
        text: (out?.text || '').trim()
      })
    } catch (err) {
      self.postMessage({
        type: 'result',
        id: msg.id,
        text: '',
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }
}
