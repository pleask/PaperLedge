import { build } from 'esbuild'
import { createCanvas } from '@napi-rs/canvas'
import { mkdirSync, cpSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
const cmd = (exe, args) => execFileSync(exe, args, { stdio: 'inherit' })
const safari = 'dist/Safari'
rmSync('dist', { recursive: true, force: true })
mkdirSync('work', { recursive: true })
cpSync('safari', safari, { recursive: true })
for (const name of ['inter', 'newsreader']) {
  cpSync(
    'node_modules/@fontsource-variable/' + name + '/files/' + name + '-latin-wght-normal.woff2',
    'dist/' + name[0].toUpperCase() + name.slice(1) + '.woff2',
  )
}
cpSync('src/index.html', 'dist/index.html')
writeFileSync(
  'dist/app.css',
  ['elvet.css', 'app.css', 'notes.css', 'note-markdown.css']
    .map((name) => readFileSync('src/' + name, 'utf8'))
    .join('\n'),
)
await build({
  entryPoints: { app: 'src/App.jsx', suggestions: 'src/suggestions.js' },
  bundle: true,
  minify: true,
  outdir: 'dist',
  platform: 'browser',
  format: 'iife',
  target: 'chrome135',
  define: { 'process.env.NODE_ENV': '"production"' },
})
function art(size, button = false) {
  const canvas = createCanvas(size, size),
    c = canvas.getContext('2d')
  c.scale(size / 1024, size / 1024)
  const colors = ['#fffaf1', '#dcc3eb', '#ffb37d']
  if (!button) {
    const g = c.createLinearGradient(140, 80, 800, 940)
    g.addColorStop(0, '#836b8f')
    g.addColorStop(0.55, '#56435f')
    g.addColorStop(1, '#403247')
    c.shadowColor = '#1e112a55'
    c.shadowBlur = 20
    c.shadowOffsetY = 14
    c.fillStyle = g
    c.beginPath()
    c.roundRect(93, 93, 838, 838, 190)
    c.fill()
    c.shadowColor = 'transparent'
    c.strokeStyle = '#ffffff38'
    c.lineWidth = 8
    c.stroke()
  } else {
    c.translate(-188, -169)
    c.scale(1.37, 1.37)
  }
  for (const [i, x, y, w, h] of [
    [0, 215, 295, 141, 455],
    [1, 392, 224, 143, 526],
    [2, 550, 305, 140, 461],
  ]) {
    c.save()
    c.translate(x, y)
    if (i === 2) c.rotate(-0.3)
    c.fillStyle = button ? 'black' : colors[i]
    c.beginPath()
    c.roundRect(0, 0, w, h, 23)
    c.fill()
    if (!button) {
      c.fillStyle = '#50375455'
      c.fillRect(23, 58, w - 46, 12)
      c.fillRect(23, h - 62, w - 46, 12)
    }
    c.restore()
  }
  return canvas.toBuffer('image/png')
}
for (const size of [48, 96, 128]) writeFileSync(join(safari, 'icon' + size + '.png'), art(size))
for (const size of [16, 32, 64]) writeFileSync(join(safari, 'button' + size + '.png'), art(size, true))
const iconset = 'work/Shelf.iconset'
mkdirSync(iconset, { recursive: true })
for (const pt of [16, 32, 128, 256, 512])
  for (const density of [1, 2])
    writeFileSync(
      join(iconset, 'icon_' + pt + 'x' + pt + (density === 2 ? '@2x' : '') + '.png'),
      art(pt * density),
    )
cmd('iconutil', ['-c', 'icns', '-o', 'work/Shelf.icns', iconset])
cmd('swiftc', [
  '-target',
  'arm64-apple-macosx13.0',
  '-module-cache-path',
  'work/cache',
  'tools/Text.swift',
  '-o',
  'work/ShelfText',
])
cmd('clang', [
  '-mmacosx-version-min=13.0',
  '-fobjc-arc',
  '-fapplication-extension',
  '-framework',
  'Foundation',
  '-framework',
  'AppKit',
  '-framework',
  'SafariServices',
  '-e',
  '_NSExtensionMain',
  'tools/Handler.m',
  '-o',
  'work/ShelfClipper',
])
cmd('plutil', ['-lint', 'tools/Extension.plist', 'tools/Sandbox.plist'])
const manifest = JSON.parse(readFileSync('dist/Safari/manifest.json', 'utf8'))
console.log('Built PaperLedge and', manifest.name, manifest.version)
