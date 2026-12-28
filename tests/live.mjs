import { lookup, fetchPDF } from '../desktop/import.cjs'
import { writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
await mkdir('work', { recursive: true })
const d = await lookup('2010.11929')
console.log(d.title, d.year, d.pdf, d.author.slice(0, 50))
assert.match(d.title, /Image is Worth/i)
const file = await fetchPDF(d.pdf)
await writeFile('work/sample.pdf', file)
console.log('arXiv PDF', file.length)
const nature = await lookup('10.1038/nature14539')
assert.equal(nature.year, '2015')
console.log(nature.title, nature.year, nature.pdf)
