import React, { useEffect, useState } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { CitingPapers } from './CitingPapers.jsx'
import { api } from './forms.jsx'

function pageLabel(item) {
  return /\.pdf$/i.test(item.document) ? 'p. ' + (item.page + 1) : 'Saved page'
}

export function Reading({ state, it, perform, notify, navigate, revision }) {
  const [origin, set] = useState()
  useEffect(() => {
    let current = true
    void api('origin', state.libraryId, it.id)
      .then((result) => {
        if (current) set(result)
      })
      .catch((e) => {
        if (current) notify(e.message)
      })
    return () => {
      current = false
    }
  }, [state.libraryId, it, revision])
  return (
    <div className="reading section">
      <div className="eyebrow">On this computer</div>
      <h2>{it.title}</h2>
      {origin && (origin.sources.length > 0 || origin.via) && (
        <section>
          <h3>How I found this</h3>
          {origin.via && <p className="muted">Found via {origin.via}</p>}
          {origin.sources.map((source, index) => (
            <div className="reading-source" key={index}>
              <small>From PaperPane{source.link && ' · ' + pageLabel(source.link)}</small>
              <strong>{source.title}</strong>
              {source.quote && <blockquote>{source.quote}</blockquote>}
              {source.link &&
                (state.hasPaperPane ? (
                  <button
                    className="text-button"
                    onClick={() =>
                      perform(() => api('openPassage', state.libraryId, source.link.id, source.link))
                    }
                  >
                    <ArrowUpRight /> Open citing passage
                  </button>
                ) : (
                  <button className="text-button" onClick={() => navigate(source.link.id)}>
                    Show citing paper
                  </button>
                ))}
            </div>
          ))}
          <p className="muted">These details stay on this computer.</p>
        </section>
      )}
      <CitingPapers {...{ state, it, perform, navigate }} />
    </div>
  )
}
