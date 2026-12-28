;(() => {
  const attr = (selector, a) => document.querySelector(selector)?.getAttribute(a) || ''
  const selection = window.getSelection()?.toString() || ''
  const article = document.querySelector('article,main,[role="main"]') || document.body
  const text = Array.from(article?.querySelectorAll('h1,h2,h3,p,blockquote,li') || [])
    .filter(
      (e) =>
        !e.closest('aside,nav,footer,form,[aria-hidden=true],header nav') &&
        !e.parentElement?.closest('li,blockquote') &&
        e.getClientRects().length,
    )
    .map((e) => e.innerText.trim())
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 40000)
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
      (!!article?.innerText.trim() || !!article?.querySelector('img,svg')),
  }
})()
