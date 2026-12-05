import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { fileURLToPath } from 'url'
import * as esbuild from 'esbuild-wasm'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const outDir = path.join(rootDir, 'dist', 'web')

fs.mkdirSync(outDir, { recursive: true })

console.log('[build] Bundling Lernapp React frontend with esbuild-wasm...')
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'renderer', 'src', 'main.tsx')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome124'],
  outfile: path.join(outDir, 'app.js'),
  minify: false,
  sourcemap: true,
  define: {
    'process.env.NODE_ENV': '"production"'
  },
  alias: {
    '@shared': path.join(rootDir, 'src', 'shared'),
    '@renderer': path.join(rootDir, 'src', 'renderer', 'src')
  },
  jsx: 'automatic'
})

const whisperWorkerEntry = path.join(rootDir, 'src', 'renderer', 'src', 'workers', 'whisperWorker.ts')
if (fs.existsSync(whisperWorkerEntry)) {
  console.log('[build] Bundling local Whisper WebGPU/WASM worker...')
  await esbuild.build({
    entryPoints: [whisperWorkerEntry],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: ['chrome124'],
    outfile: path.join(outDir, 'whisper-worker.js'),
    minify: true,
    sourcemap: false,
    define: {
      'process.env.NODE_ENV': '"production"'
    }
  })

  // Copy local ONNX Runtime WASM/MJS binaries so built-in Whisper works 100% offline
  const ortSrcDir = path.join(rootDir, 'node_modules', 'onnxruntime-web', 'dist')
  const ortOutDir = path.join(outDir, 'ort')
  fs.mkdirSync(ortOutDir, { recursive: true })
  if (fs.existsSync(ortSrcDir)) {
    for (const file of fs.readdirSync(ortSrcDir)) {
      if (file.startsWith('ort-wasm-') && (file.endsWith('.wasm') || file.endsWith('.mjs'))) {
        fs.copyFileSync(path.join(ortSrcDir, file), path.join(ortOutDir, file))
      }
    }
  }
}

// Copy KaTeX CSS & fonts locally for 100% offline math rendering
const katexDist = path.join(rootDir, 'node_modules', 'katex', 'dist')
const katexOut = path.join(outDir, 'katex')
if (fs.existsSync(katexDist)) {
  fs.mkdirSync(path.join(katexOut, 'fonts'), { recursive: true })
  const cssFile = path.join(katexDist, 'katex.min.css')
  if (fs.existsSync(cssFile)) {
    fs.copyFileSync(cssFile, path.join(katexOut, 'katex.min.css'))
  }
  const fontsDir = path.join(katexDist, 'fonts')
  if (fs.existsSync(fontsDir)) {
    for (const f of fs.readdirSync(fontsDir)) {
      fs.copyFileSync(path.join(fontsDir, f), path.join(katexOut, 'fonts', f))
    }
  }
}

console.log('[build] Compiling Tailwind CSS v3...')
const tailwindCli = path.join(rootDir, 'node_modules', 'tailwindcss', 'lib', 'cli.js')
execFileSync(
  process.execPath,
  [
    tailwindCli,
    '-c',
    path.join(rootDir, 'tailwind.config.cjs'),
    '-i',
    path.join(rootDir, 'src', 'renderer', 'src', 'index.css'),
    '-o',
    path.join(outDir, 'app.css'),
    '--minify'
  ],
  { cwd: rootDir, stdio: 'inherit' }
)

// Copy KI-Hub app icons & write PWA manifest so native app windows show our custom icon
const assetsDir = path.join(rootDir, 'assets')
for (const iconFile of ['icon.svg', 'icon.png', 'icon-256.png', 'icon.ico']) {
  const src = path.join(assetsDir, iconFile)
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(outDir, iconFile))
  }
}

const manifest = {
  name: 'KI-Hub',
  short_name: 'KI-Hub',
  description: 'Persönliches KI-OS mit 1:1 T3 Code, Anki, ToDos & Sprachsteuerung',
  start_url: '/',
  display: 'standalone',
  background_color: '#161b22',
  theme_color: '#161b22',
  icons: [
    { src: '/icon-256.png', sizes: '256x256', type: 'image/png' },
    { src: '/icon.png', sizes: '512x512', type: 'image/png' }
  ]
}
fs.writeFileSync(path.join(outDir, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2), 'utf-8')

const html = `<!doctype html>
<html lang="de" class="dark">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#161b22" />
    <meta name="lernapp-token" content="__LERNAPP_TOKEN__" />
    <title>KI-Hub</title>
    <link rel="icon" type="image/svg+xml" href="/icon.svg" />
    <link rel="icon" type="image/png" href="/icon-256.png" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="stylesheet" href="/katex/katex.min.css" />
    <link rel="stylesheet" href="/app.css" />
  </head>
  <body class="bg-[#161b22] text-slate-100 antialiased selection:bg-sky-500/30 overflow-hidden">
    <div id="root"></div>
    <script type="module" src="/app.js"></script>
  </body>
</html>
`
fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf-8')
console.log('[build] Done -> dist/web/')
