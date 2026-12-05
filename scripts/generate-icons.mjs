/**
 * Generates crisp multi-size PNG and Windows ICO icons for KI-Hub using pure Node.js (zero native deps).
 */
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const assetsDir = path.resolve(__dirname, '..', 'assets')
fs.mkdirSync(assetsDir, { recursive: true })

// Write crisp SVG icon (used as browser favicon & scalable source)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#a78bfa"/>
    </linearGradient>
  </defs>
  <rect x="12" y="12" width="232" height="232" rx="54" fill="url(#bg)" stroke="#334155" stroke-width="6"/>
  <circle cx="128" cy="128" r="68" fill="none" stroke="url(#accent)" stroke-width="14"/>
  <circle cx="128" cy="128" r="24" fill="url(#accent)"/>
  <circle cx="128" cy="60" r="11" fill="#38bdf8"/>
  <circle cx="187" cy="162" r="11" fill="#a78bfa"/>
  <circle cx="69" cy="162" r="11" fill="#34d399"/>
</svg>
`
fs.writeFileSync(path.join(assetsDir, 'icon.svg'), svg, 'utf8')

// Pure-JS PNG encoder for RGBA buffer
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0 // filter none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const idat = zlib.deflateSync(raw, { level: 9 })
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ])
}

function blendPixel(rgba, w, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w || y >= w || a <= 0) return
  const idx = (y * w + x) * 4
  const srcA = Math.min(1, Math.max(0, a))
  const dstA = rgba[idx + 3] / 255
  const outA = srcA + dstA * (1 - srcA)
  if (outA <= 0) return
  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA)
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA)
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA)
  rgba[idx + 3] = Math.round(outA * 255)
}

function renderIconRgba(size) {
  const rgba = Buffer.alloc(size * size * 4)
  const cx = size / 2
  const cy = size / 2
  const pad = size * 0.05
  const rad = size * 0.22
  const innerHalf = size / 2 - pad - rad

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5
      const py = y + 0.5
      // Signed distance to rounded rect
      const dx = Math.max(Math.abs(px - cx) - innerHalf, 0)
      const dy = Math.max(Math.abs(py - cy) - innerHalf, 0)
      const distRect = Math.hypot(dx, dy) - rad

      const t = (px + py) / (2 * size)
      if (distRect <= 1.2) {
        const aa = Math.min(1, Math.max(0, 1 - distRect))
        // Dark slate gradient background
        const bgR = 30 * (1 - t) + 15 * t
        const bgG = 41 * (1 - t) + 23 * t
        const bgB = 59 * (1 - t) + 42 * t
        blendPixel(rgba, size, x, y, bgR, bgG, bgB, aa)

        // Subtle border
        const borderDist = Math.abs(distRect + size * 0.015)
        if (borderDist < size * 0.016) {
          blendPixel(rgba, size, x, y, 71, 85, 105, 0.75 * aa)
        }
      }

      // Outer neural ring (sky -> violet gradient)
      const dCenter = Math.hypot(px - cx, py - cy)
      const ringR = size * 0.27
      const ringHalf = size * 0.032
      const ringDist = Math.abs(dCenter - ringR) - ringHalf
      if (ringDist < 1.2) {
        const aa = Math.min(1, Math.max(0, 1 - ringDist))
        const r = 56 * (1 - t) + 167 * t
        const g = 189 * (1 - t) + 139 * t
        const b = 248 * (1 - t) + 250 * t
        blendPixel(rgba, size, x, y, r, g, b, aa)
      }

      // Inner glowing core
      const coreDist = dCenter - size * 0.105
      if (coreDist < 1.2) {
        const aa = Math.min(1, Math.max(0, 1 - coreDist))
        const r = 56 * (1 - t) + 167 * t
        const g = 189 * (1 - t) + 139 * t
        const b = 248 * (1 - t) + 250 * t
        blendPixel(rgba, size, x, y, r, g, b, aa)
      }

      // 3 orbital nodes (sky, violet, emerald)
      const nodes = [
        { nx: cx, ny: cy - ringR, rgb: [56, 189, 248] },
        { nx: cx + ringR * 0.866, ny: cy + ringR * 0.5, rgb: [167, 139, 250] },
        { nx: cx - ringR * 0.866, ny: cy + ringR * 0.5, rgb: [52, 211, 153] }
      ]
      for (const n of nodes) {
        const nd = Math.hypot(px - n.nx, py - n.ny) - size * 0.052
        if (nd < 1.2) {
          const aa = Math.min(1, Math.max(0, 1 - nd))
          blendPixel(rgba, size, x, y, n.rgb[0], n.rgb[1], n.rgb[2], aa)
        }
      }
    }
  }
  return rgba
}

// Build multi-resolution Windows .ico containing PNG-compressed frames (16, 32, 48, 64, 128, 256)
function buildIco(pngBuffers) {
  const count = pngBuffers.length
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type = ICO
  header.writeUInt16LE(count, 4)

  const dirEntries = []
  let offset = 6 + count * 16
  for (const item of pngBuffers) {
    const entry = Buffer.alloc(16)
    entry[0] = item.size >= 256 ? 0 : item.size
    entry[1] = item.size >= 256 ? 0 : item.size
    entry[2] = 0
    entry[3] = 0
    entry.writeUInt16LE(1, 4) // color planes
    entry.writeUInt16LE(32, 6) // bpp
    entry.writeUInt32LE(item.png.length, 8)
    entry.writeUInt32LE(offset, 12)
    dirEntries.push(entry)
    offset += item.png.length
  }

  return Buffer.concat([header, ...dirEntries, ...pngBuffers.map((p) => p.png)])
}

const sizes = [16, 32, 48, 64, 128, 256]
const frames = sizes.map((size) => ({
  size,
  png: encodePng(size, size, renderIconRgba(size))
}))

const png512 = encodePng(512, 512, renderIconRgba(512))
fs.writeFileSync(path.join(assetsDir, 'icon.png'), png512)
fs.writeFileSync(path.join(assetsDir, 'icon-256.png'), frames[frames.length - 1].png)
fs.writeFileSync(path.join(assetsDir, 'icon.ico'), buildIco(frames))

console.log('[icons] Generated assets/icon.svg, assets/icon.png (512px), assets/icon.ico')
