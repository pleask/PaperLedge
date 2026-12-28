import React, { useMemo } from 'react'
import { marked } from 'marked'
import { decodeHTMLStrict } from 'entities/decode'

// Notes are shared files. Never give Chromium a link to follow or an image to load.
// The main process verifies the document belongs to this record before opening it.
function linkTitle(href, documentLinks) {
  if (href.length > 4096 || /[\x00-\x1f\\\x7f]/.test(href)) return
  if (/^https?:\/\//i.test(href)) {
    const url = URL.parse(href)
    if (url?.hostname && !url.username && !url.password) return url.href
    return
  }
  if (!documentLinks) return
  if (/^zotero:\/\/open-pdf\/(?:library|groups\/\d+)\/items\/[A-Z0-9]{8}\?[^#]+$/.test(href))
    return 'Open the Zotero annotation in PaperPane'
  const page = /^(.*?)#page=([1-9]\d{0,5})$/i.exec(href)
  if (!page || Number(page[2]) > 100001) return
  try {
    const file = decodeURIComponent(page[1]).replace(/^\.\//, '')
    if (
      file &&
      (!/\.pdf$/i.test(file) ||
        /[\x00-\x1f\x7f\\:#?]/.test(file) ||
        file.split('/').some((part) => !part || part === '.' || part === '..'))
    )
      return
    return 'Open ' + (file ? file + ', ' : '') + 'page ' + page[2] + ' in PaperPane'
  } catch {
    // A broken escape in a handwritten note should leave the label readable.
  }
}

// Render a small set of token types as React elements. Raw HTML stays plain text.
function render(tokens, onLink, documentLinks, depth = 0) {
  if (depth > 32) return tokens.map((t) => t.raw).join('')
  const children = (items) => render(items, onLink, documentLinks, depth + 1)
  return tokens.map((t, key) => {
    switch (t.type) {
      case 'space':
      case 'def':
        return null
      case 'br':
        return <br key={key} />
      case 'hr':
        return <hr key={key} />
      case 'text':
        return t.tokens ? children(t.tokens) : decodeHTMLStrict(t.text)
      case 'paragraph':
        return <p key={key}>{children(t.tokens)}</p>
      case 'heading': {
        const Heading = 'h' + Math.min(6, t.depth + 2)
        return <Heading key={key}>{children(t.tokens)}</Heading>
      }
      case 'blockquote':
      case 'strong':
      case 'em':
      case 'del':
        return React.createElement(t.type, { key }, children(t.tokens))
      case 'codespan':
        return <code key={key}>{t.text}</code>
      case 'code':
        return (
          <pre key={key}>
            <code>{t.text}</code>
          </pre>
        )
      case 'list':
        return t.ordered ? (
          <ol key={key} start={t.start}>
            {children(t.items)}
          </ol>
        ) : (
          <ul key={key}>{children(t.items)}</ul>
        )
      case 'list_item':
        return (
          <li key={key} className={t.task ? 'md-task' : undefined}>
            {children(t.tokens)}
          </li>
        )
      case 'checkbox':
        return <input key={key} type="checkbox" checked={t.checked} disabled />
      case 'image':
        return (
          <span key={key} className="md-alt">
            {t.text || 'Image'}
          </span>
        )
      case 'link': {
        const href = decodeHTMLStrict(t.href)
        const title = onLink && linkTitle(href, documentLinks)
        const label = render(t.tokens, undefined, false, depth + 1)
        return title ? (
          <button key={key} type="button" role="link" title={title} onClick={() => onLink(href)}>
            {t.text.trim() ? label : title}
          </button>
        ) : (
          <React.Fragment key={key}>{label}</React.Fragment>
        )
      }
      case 'table': {
        const row = (cells, index) => (
          <tr key={index}>
            {cells.map((cell, i) => {
              const Cell = cell.header ? 'th' : 'td'
              return (
                <Cell key={i} align={cell.align || undefined}>
                  {children(cell.tokens)}
                </Cell>
              )
            })}
          </tr>
        )
        return (
          <div key={key} className="md-table">
            <table>
              <thead>{row(t.header, 0)}</thead>
              <tbody>{t.rows.map(row)}</tbody>
            </table>
          </div>
        )
      }
      default:
        return t.text ?? t.raw
    }
  })
}

export function NoteMarkdown({ text, onLink, compact = false, documentLinks = true }) {
  const tokens = useMemo(() => {
    try {
      return marked.lexer(text, { gfm: true, breaks: true })
    } catch {
      return null
    }
  }, [text])
  return (
    <div className={compact ? 'note-markdown compact' : 'note-markdown'}>
      {tokens ? render(tokens, onLink, documentLinks) : <p className="md-plain">{text}</p>}
    </div>
  )
}
