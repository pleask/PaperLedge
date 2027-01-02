'use strict'
const { execFile } = require('node:child_process')
const { resolve } = require('node:path')
const { promisify } = require('node:util')
const { parse } = require('parse5')
const run = promisify(execFile)

// Parse the first page’s geometry for title and author recovery. Text
// extraction for the rest of the document uses the much smaller plain output.
function openingLines(xml) {
  const result = []
  const attr = (node, name) => Number(node.attrs.find((a) => a.name === name)?.value)
  let pageHeight, label, byline
  function visit(node) {
    if (result.length >= 48) return
    if (node.tagName === 'page') pageHeight = attr(node, 'height')
    if (node.tagName === 'line') {
      const y = attr(node, 'ymin')
      const height = attr(node, 'ymax') - y
      if (!(height > 0 && height <= pageHeight / 10 && y >= 0 && y < pageHeight)) return
      const text = node.childNodes
        .filter((child) => child.tagName === 'word')
        .map((word) => word.childNodes[0]?.value)
        .join(' ')
        .trim()
        .slice(0, 300)
      if (text) {
        // Poppler can split a bold "Authors:" label from the names. Only
        // join neighbouring blocks on the same row with a printed separator.
        if (!byline && label && text.length < 300 && /\S\s*[,;]\s+\S/.test(text)) {
          const gap = attr(node, 'xmin') - label.right
          const size = Math.min(height, label.height)
          if (gap >= 0 && gap <= size * 2.5 && Math.abs(y - label.y) <= size / 4)
            byline = text.replace(/\s+([,;])/g, '$1')
        }
        label =
          result.length < 20 && /^authors?\s*:$/i.test(text)
            ? { right: attr(node, 'xmax'), height, y }
            : undefined
        result.push({ text, height, top: y / pageHeight })
      }
      return
    }
    for (const child of node.childNodes || []) visit(child)
  }
  visit(parse(xml))
  return { opening: result, byline }
}

// Match the PDFKit helper's page numbers, size limits and read-only interface.
// Always use absolute paths and separate arguments. Never write a sidecar PDF
// conversion to the (potentially shared) library.
async function extract(file, limit, signal, first = 0) {
  const path = resolve(file)
  const timeout = AbortSignal.timeout(16000)
  const options = {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    maxBuffer: 10000000,
    env: { ...process.env, LC_ALL: 'C' },
  }
  const { stdout: info } = await run('/usr/bin/pdfinfo', ['-enc', 'UTF-8', path], options)
  // The standard page count follows the embedded, potentially multiline metadata.
  const count = Number([...info.matchAll(/^Pages:[ \t]*(\d+)$/gm)].at(-1)?.[1])
  if (!Number.isSafeInteger(count) || count < 1) throw Error('Could not read the PDF page count.')
  const read = async (last, ...flags) => {
    const args = [
      '-enc',
      'UTF-8',
      '-eol',
      'unix',
      '-cropbox',
      '-f',
      String(first + 1),
      '-l',
      String(last),
      ...flags,
      path,
      '-',
    ]
    return (await run('/usr/bin/pdftotext', args, options)).stdout
  }
  const last = Math.min(first + limit, count)
  const text = await read(last)
  const pages = []
  let budget = 1500000
  // Poppler emits a form feed even for a blank page. Keep those pages so
  // citations in an answer continue to point to the correct page.
  for (const raw of text.split('\f', last - first)) {
    const page = raw.slice(0, Math.min(budget, 30000)).trim()
    pages.push(page)
    budget -= page.length
    if (!budget) break
  }
  return {
    title: info.match(/^Title:[ \t]*(.*)$/m)?.[1] || '',
    author: info.match(/^Author:[ \t]*(.*)$/m)?.[1] || '',
    count,
    pages,
    ...(limit <= 2 && !first ? openingLines(await read(1, '-bbox-layout')) : { opening: [] }),
  }
}

module.exports = { extract }
