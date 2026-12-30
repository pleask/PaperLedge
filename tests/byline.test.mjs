import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { textOf } from '../desktop/research.cjs'

const binary = 'work/ShelfText'

test(
  'recover only commas printed between names on a detached PDF author line',
  {
    skip: process.platform !== 'linux' && (process.platform !== 'darwin' || !existsSync(binary)),
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'paperledge-byline-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const file = join(dir, 'example.pdf')
    const draw = async (label, namesY) => {
      const pdf = await PDFDocument.create()
      const page = pdf.addPage()
      const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
      const normal = await pdf.embedFont(StandardFonts.Helvetica)
      // Simulate an author list with all links painted after the punctuation.
      const print = (text, x, y, font) => page.drawText(text, { x, y, font, size: 14 })
      print(label, 80, 590, bold)
      const second = 160 + normal.widthOfTextAtSize('Jill Editor', 14) + 14
      print(',', second - 10, 590, bold)
      print('Jill Editor', 160, namesY, normal)
      print('Alex B. Survey', second, namesY, normal)
      await writeFile(file, await pdf.save())
      return textOf(binary, file, 1)
    }
    assert.equal((await draw('Authors:', 590)).byline, 'Jill Editor, Alex B. Survey')
    assert.equal((await textOf(binary, file, 3)).byline, undefined)
    assert.equal((await draw('Authors:', 550)).byline, undefined)
    assert.equal((await draw('Findings:', 590)).byline, undefined)
  },
)
