// Runs in the active tab only when the reader chooses an offline copy.
// Copy the rendered article, retaining structure and legible images without
// sending form values, scripts, stylesheets or browser storage to the app.
;(async () => {
  const before = location.href
  const doc = document.implementation.createHTMLDocument('')
  const articles = [...document.querySelectorAll('article')].filter(
    (e) => !e.closest('aside,nav,[hidden]'),
  )
  const main = document.querySelector('main,[role=main]')
  const story = articles.sort((a, b) => b.textContent.length - a.textContent.length)[0]
  const root =
    story && story.textContent.length >= (main ? main.textContent.length * 0.55 : 200)
      ? story
      : main || document.body
  if (!root || !/(html|xml)/i.test(document.contentType)) return null
  const skip = new Set(
    'script style link meta base template iframe embed object video audio source track form select option textarea input button noscript nav aside footer canvas applet frame frameset annotation annotation-xml'.split(
      ' ',
    ),
  )
  const tags = new Set(
    'article section main header div span h1 h2 h3 h4 h5 h6 p hr br wbr a strong b abbr em i s del ins u sup sub small mark var kbd time cite q dl dt dd ul ol li pre code samp blockquote table caption thead tbody tfoot th tr td colgroup col figure figcaption img ruby rt rp bdi bdo math mrow mi mo mn mtext mspace mfrac mroot msqrt msub msup msubsup munder mover munderover mtable mtr mtd'.split(
      ' ',
    ),
  )
  // Preserve only the links that actually point into the clipped article.
  // Generated targets keep site-provided names out of the capture document.
  const ids = new Map()
  const names = new Map()
  const links = []
  const local = before.split('#', 1)[0] + '#'
  const images = []
  let missed = 0,
    count = 0,
    budget = 19 * 1024 * 1024
  function copy(node, parent, depth) {
    if (depth > 160 || ++count > 140000) throw Error('The page is too large to clip.')
    if (node.nodeType === 3) {
      parent.append(doc.createTextNode(node.data))
      return
    }
    if (node.nodeType !== 1) return
    const tag = node.localName
    if (
      skip.has(tag) ||
      node.hidden ||
      node.isContentEditable ||
      node.hasAttribute('inert') ||
      node.matches(
        '[aria-hidden=true],[role=navigation],[role=button],[role=dialog],.cookie-banner,.share-buttons,.sidebar',
      )
    )
      return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return
    if (tag === 'img' || tag === 'svg') {
      const size = node.getBoundingClientRect()
      if (
        size.width < 12 ||
        size.height < 8 ||
        (tag === 'svg' && size.width < 48 && !node.closest('figure'))
      )
        return
      const place = doc.createElement('img')
      place.alt = node.getAttribute('alt') || node.getAttribute('aria-label') || ''
      place.setAttribute('width', String(Math.round(size.width)))
      if (node.id && !ids.has(node.id)) ids.set(node.id, place)
      parent.append(place)
      if (images.length < 120) images.push({ node, place })
      else {
        missed++
        place.replaceWith(place.alt)
      }
      return
    }
    let next = parent
    if (tags.has(tag)) {
      next = doc.createElement(tag)
      if (node.id && !ids.has(node.id)) ids.set(node.id, next)
      if (tag === 'a' && node.name && !names.has(node.name)) names.set(node.name, next)
      if (tag === 'a' && /^https?:\/\//i.test(node.href || '')) {
        next.setAttribute('href', node.href)
        if (node.href.startsWith(local)) links.push(next)
      }
      const attributes = ['lang', 'dir']
      if (tag === 'td' || tag === 'th') attributes.push('rowspan', 'colspan')
      if (tag === 'ol') attributes.push('start', 'type', 'reversed')
      if (tag === 'li') attributes.push('value')
      if (tag === 'math') attributes.push('display')
      for (const attr of attributes)
        if (node.hasAttribute(attr)) next.setAttribute(attr, node.getAttribute(attr))
      if (node.matches('span,div,p,td,th,figcaption,font')) {
        if (['right', 'center', 'justify'].includes(style.textAlign))
          next.style.textAlign = style.textAlign
        if (Number(style.fontWeight) >= 600) next.style.fontWeight = 'bold'
        if (style.fontStyle === 'italic') next.style.fontStyle = 'italic'
        if (['underline', 'line-through'].includes(style.textDecorationLine))
          next.style.textDecorationLine = style.textDecorationLine
        if (['pre-wrap', 'pre-line'].includes(style.whiteSpace)) next.style.whiteSpace = style.whiteSpace
      }
      parent.append(next)
    }
    for (const child of node.childNodes) copy(child, next, depth + 1)
  }
  copy(root, doc.body, 0)
  let pointer = 0
  for (const link of links) {
    let key = link.getAttribute('href').slice(local.length)
    try {
      key = decodeURIComponent(key)
    } catch {
      // Keep literal percent signs.
    }
    const saved = ids.get(key) || names.get(key)
    if (saved) {
      saved.id ||= 'paperledge-' + ++pointer
      link.setAttribute('href', '#' + saved.id)
    } else if (!key || key.toLowerCase() === 'top') link.setAttribute('href', '#')
  }
  const deadline = Date.now() + 5500
  async function decode(source) {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.referrerPolicy = 'no-referrer'
    image.src = source
    let timer
    try {
      await Promise.race([
        image.decode(),
        new Promise((_, fail) => {
          timer = setTimeout(() => fail(Error()), Math.min(1800, Math.max(1, deadline - Date.now())))
        }),
      ])
      return image
    } finally {
      clearTimeout(timer)
    }
  }
  function draw(img) {
    if (!img.naturalWidth || !img.naturalHeight) throw Error()
    const scale = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(img.naturalWidth * scale))
    c.height = Math.max(1, Math.round(img.naturalHeight * scale))
    try {
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0, c.width, c.height)
      let result = c.toDataURL('image/png')
      if (result.length > Math.min(520000, budget)) {
        ctx.globalCompositeOperation = 'destination-over'
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, c.width, c.height)
        result = c.toDataURL('image/jpeg', 0.88)
      }
      return result
    } finally {
      c.width = 0
      c.height = 0
    }
  }
  async function worker() {
    while (images.length) {
      const { node, place } = images.shift()
      try {
        if (budget < 5000) throw Error()
        let src
        if (node.localName === 'svg') {
          if (node.querySelector('script,foreignObject') || node.outerHTML.length > 2000000)
            throw Error()
          src = draw(
            await decode(
              'data:image/svg+xml;charset=utf-8,' +
                encodeURIComponent(new XMLSerializer().serializeToString(node)),
            ),
          )
        } else {
          const url = node.currentSrc || node.src
          try {
            src = draw(node)
          } catch {
            // A cross-origin canvas may be tainted. Retry the already shown
            // picture only with anonymous CORS, subject to the site's policy.
            if (Date.now() >= deadline || !/^https:\/\//.test(url) || !node.complete) throw Error()
            src = draw(await decode(url))
          }
        }
        if (!src.startsWith('data:image/') || src.length > budget) throw Error()
        place.setAttribute('src', src)
        budget -= src.length
      } catch {
        missed++
        place.replaceWith(place.alt)
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  if (location.href !== before) throw Error('The tab changed.')
  const html = doc.body.innerHTML
  if (!doc.body.textContent.trim() && !doc.body.querySelector('img')) return null
  if (new TextEncoder().encode(html).length > 24 * 1024 * 1024)
    throw Error('The page is too large to clip.')
  return { html, missed, captured: new Date().toISOString(), url: before }
})()
