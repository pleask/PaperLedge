import { useEffect, useMemo, useRef, useState } from 'react'

// Keep one copy of the searchable metadata off the UI thread. A new catalogue
// invalidates both the worker's index and any pending replies from the old one.
export function useLibrarySearch(records, value) {
  const term = value.trim()
  const worker = useRef()
  const [reply, setReply] = useState(null)
  useEffect(() => {
    if (!records.length) return
    const engine = new Worker('./library-search.js')
    worker.current = engine
    engine.onmessage = ({ data }) => setReply({ records, ...data })
    engine.postMessage({
      records: records.map(
        (
          {
            title,
            author,
            year,
            journal,
            ref,
            doi,
            url,
            tags,
            folders,
            abstract,
            organization,
            repaired,
            aliases,
          },
          i,
        ) => ({
          title,
          author,
          year,
          journal,
          ref,
          doi,
          url,
          tags,
          folders,
          abstract,
          organization,
          repaired: repaired?.original ? { original: repaired.original } : undefined,
          aliases,
          i,
        }),
      ),
    })
    return () => {
      engine.terminate()
      worker.current = null
    }
  }, [records])
  useEffect(() => {
    if (!term || !worker.current) return
    const request = () => worker.current.postMessage({ term })
    if (records.length < 1000) return request()
    // Coalesce fast typing so slow fuzzy matches cannot queue up on large imports.
    const timer = setTimeout(request, 45)
    return () => clearTimeout(timer)
  }, [records, term])
  // Keep the existing list visible during typing. Never treat a previous
  // catalogue's indices as results from the new folder.
  const current = reply?.records === records && term ? reply : null
  const items = useMemo(
    () => (current ? current.indices.map((i) => records[i]) : records),
    [current, records],
  )
  return { items, pending: !!term && records.length > 0 && current?.term !== term }
}
