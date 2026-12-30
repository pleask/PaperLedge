import { createCanvas } from '@napi-rs/canvas'
import { cpSync } from 'node:fs'
import { join } from 'node:path'

export function copyFonts(directory, withLicences = false) {
  for (const name of ['inter', 'newsreader']) {
    const source = 'node_modules/@fontsource-variable/' + name
    cpSync(
      join(source, 'files', name + '-latin-wght-normal.woff2'),
      join(directory, name[0].toUpperCase() + name.slice(1) + '.woff2'),
    )
    if (withLicences) cpSync(join(source, 'LICENSE'), join(directory, name + '-LICENSE.txt'))
  }
}

export function art(size, button = false) {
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
