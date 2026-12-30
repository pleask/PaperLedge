;(() => {
  const attr = (selector, a) => document.querySelector(selector)?.getAttribute(a) || ''
  // Chrome can include highlighted values from an input in getSelection().
  const active = document.activeElement
  const selection =
    active?.isContentEditable || active?.matches('input,textarea,select,[role=textbox]')
      ? ''
      : window.getSelection()?.toString() || ''
  const article = document.querySelector('article,main,[role="main"]') || document.body
  let text = ''
  if (article && !selection.trim()) {
    for (const e of article.querySelectorAll('h1,h2,h3,p,blockquote,li')) {
      if (
        e.isContentEditable ||
        e.closest('aside,nav,footer,form,[aria-hidden=true],[role=textbox]') ||
        e.parentElement?.closest('li,blockquote') ||
        e.querySelector('input,textarea,select,[contenteditable],[role=textbox]') ||
        !e.getClientRects().length
      )
        continue
      const part = e.innerText.trim()
      if (part) text += (text ? '\n\n' : '') + part
      if (text.length >= 40000) break
    }
  }
  const page = describePage({
    url: location.href,
    title: document.title,
    selection,
    article: text,
    canonical: attr('link[rel=canonical]', 'href'),
    meta: Array.from(document.querySelectorAll('meta[content]'))
      .slice(0, 600)
      .map((e) => [e.name || e.getAttribute('property') || '', e.content]),
    json: Array.from(document.querySelectorAll('script[type="application/ld+json"]'))
      .slice(0, 15)
      .map((e) => e.textContent.slice(0, 250000)),
  })
  return {
    ...page,
    canArchive:
      /html/i.test(document.contentType) &&
      !!(selection || text || article?.innerText.trim() || article?.querySelector('img,svg')),
  }
})()
