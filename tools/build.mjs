import { build } from 'esbuild'
import { art, copyFonts } from './art.mjs'
import { buildChrome } from './chrome.mjs'
import { mkdirSync, cpSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
const cmd = (exe, args) => execFileSync(exe, args, { stdio: 'inherit' })
const safari = 'dist/Safari'
rmSync('dist', { recursive: true, force: true })
mkdirSync('work', { recursive: true })
cpSync('safari', safari, { recursive: true })
copyFonts('dist')
buildChrome()
cpSync('src/index.html', 'dist/index.html')
// Keep the base cascade fixed. Each component may add its own scoped stylesheet.
const baseStyles = ['elvet.css', 'app.css', 'notes.css', 'note-markdown.css']
const componentStyles = readdirSync('src')
  .filter((name) => name.endsWith('.css') && !baseStyles.includes(name))
  .sort()
writeFileSync(
  'dist/app.css',
  [...baseStyles, ...componentStyles]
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
for (const size of [48, 96, 128]) writeFileSync(join(safari, 'icon' + size + '.png'), art(size))
for (const size of [16, 32, 64]) writeFileSync(join(safari, 'button' + size + '.png'), art(size, true))
if (process.platform === 'linux') {
  writeFileSync('dist/paperledge.png', art(512))
  for (const tool of ['pdfinfo', 'pdftotext']) {
    try {
      execFileSync('/usr/bin/' + tool, ['-v'], { stdio: 'ignore' })
    } catch {
      throw Error('Install poppler-utils to extract PDF text and metadata on Linux.')
    }
  }
} else if (process.platform === 'darwin') {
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
} else {
  throw Error('Build PaperLedge on Linux or macOS.')
}
const manifest = JSON.parse(readFileSync('dist/Safari/manifest.json', 'utf8'))
console.log('Built PaperLedge and', manifest.name, manifest.version)
