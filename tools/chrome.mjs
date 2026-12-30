import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { art, copyFonts } from './art.mjs'

const out = 'dist/Chrome'
const { version } = JSON.parse(readFileSync('package.json'))

export function buildChrome() {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const manifest = JSON.parse(readFileSync('chrome/manifest.json'))
  writeFileSync(join(out, 'manifest.json'), JSON.stringify({ ...manifest, version }, null, 2) + '\n')
  for (const file of ['popup.html', 'popup.css', 'popup.js'])
    cpSync(join('chrome', file), join(out, file))
  for (const file of ['metadata.js', 'capture.js', 'snapshot.js'])
    cpSync(join('safari', file), join(out, file))
  for (const size of [16, 32, 48, 128]) writeFileSync(join(out, 'icon' + size + '.png'), art(size))
  copyFonts(out, true)
}

// Standalone build for sharing. No Electron, Apple tooling or account needed.
if (process.argv[1] === import.meta.filename) {
  buildChrome()
  mkdirSync('release', { recursive: true })
  const zip = 'release/PaperLedge-Chrome-' + version + '.zip'
  writeFileSync(zip, execFileSync('zip', ['-Xqr', '-', '.'], { cwd: out }))
  console.log('Load unpacked from', out, 'or extract', zip)
}
