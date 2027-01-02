import React, { useState } from 'react'
import { ArrowUpRight, Check, Copy, Globe2, LibraryBig, Plus } from 'lucide-react'
import { api } from './forms.jsx'

export function AgentSource({ source, known, review, view, notify }) {
  const [copied, setCopied] = useState(false)
  const { number, title, previewTicket, url, passage, origin } = source
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      notify('Couldn’t copy the link. Select the URL to copy it manually.')
    }
  }
  async function open() {
    try {
      await api('openCandidate', previewTicket)
    } catch (error) {
      notify(error.message)
    }
  }
  return (
    <div className="agent-source">
      <div className="agent-source-heading">
        {origin === 'Library' ? <LibraryBig /> : <Globe2 />}
        <span className="source-origin">{origin}</span>
        <strong className="truncate" title={title}>
          [{number}] {title}
        </strong>
      </div>
      <div className="agent-source-actions">
        <button
          type="button"
          className="text-button source-url"
          title={url}
          onClick={open}
          disabled={!previewTicket}
        >
          <span className="truncate">{url}</span>
          <ArrowUpRight />
        </button>
        <button className="text-button" onClick={copy} aria-label="Copy link" title="Copy link">
          {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
        </button>
        {known ? (
          <button className="text-button" onClick={() => view(known.id)}>
            View reference
          </button>
        ) : (
          origin !== 'Library' && (
            <button className="text-button" onClick={() => review(source)}>
              <Plus /> Review &amp; add
            </button>
          )
        )}
      </div>
      {passage && passage !== 'Title only' && (
        <details className="agent-passage">
          <summary>Source excerpt</summary>
          <p>{passage}</p>
        </details>
      )}
    </div>
  )
}
