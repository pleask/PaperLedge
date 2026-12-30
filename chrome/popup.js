'use strict'

const $ = (selector) => document.querySelector(selector)
const statusText = $('[role=status]'),
  review = $('#open'),
  download = $('button'),
  include = $('#include'),
  offline = $('#snapshot')

let page, tab, documentId

function address() {
  const draft = {
    ...page,
    browser: 'chrome',
    clip: include.checked ? page.clip : '',
    selection: include.checked && page.selection,
  }
  const bytes = new TextEncoder().encode(JSON.stringify(draft))
  let raw = ''
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
  const encoded = btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  const value = 'elvet-paperledge://capture#' + encoded
  if (value.length > 500000) throw Error('This reference is too large. Try saving just the web address.')
  return value
}

function choices() {
  // OS protocol handlers may log their arguments. Keep passages, snapshots,
  // query strings and long URLs out of them. Files work without an app handler.
  review.removeAttribute('href')
  if (!include.checked && !offline.checked && !/[?#]/.test(page.url + page.pdf)) {
    const link = address()
    if (link.length <= 4096) review.href = link
  }
  review.hidden = !review.hasAttribute('href')
  download.classList.toggle('primary', review.hidden)
  download.textContent = review.hidden ? 'Download clip' : 'Download clip instead'
  statusText.textContent = review.hidden
    ? 'Open the .shelfclip file in PaperLedge to review it and choose a library.'
    : 'Choose a library and confirm the details before saving.'
}

async function load() {
  try {
    ;[tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.url || !/^https?:\/\//i.test(tab.url))
      throw Error('Open an article or a PDF on the web, then click PaperLedge again.')
    const url = new URL(tab.url)
    if (url.username || url.password) throw Error('This address contains sign-in details.')
    try {
      const [capture] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['metadata.js', 'capture.js'],
      })
      page = capture.result
      documentId = capture.documentId
    } catch {
      // Chrome's built-in PDF viewer and some protected pages block injection.
    }
    if (!page?.url) page = describePage({ url: tab.url, title: tab.title || tab.url })
    if (page.url.length > 8192 || new URL(page.url).origin !== url.origin)
      throw Error('Couldn’t read this address. Reopen PaperLedge on the article page.')
    $('#kind').textContent = page.type === 'article' ? 'Paper' : 'Web page'
    $('#source').textContent = [url.hostname, page.pdf && 'PDF found'].filter(Boolean).join(' · ')
    $('h1').textContent = page.title
    $('#byline').textContent = [page.author, page.year].filter(Boolean).join(' · ')
    if (page.clip) {
      $('#passage').hidden = false
      include.checked = page.selection
      $('#passage b').textContent = page.selection
        ? page.clip.length >= 40000
          ? 'Include first 40,000 characters of selection'
          : 'Include selected passage'
        : 'Include page text'
      $('#passage small').textContent = page.selection
        ? page.clip.slice(0, 180)
        : page.clip.length >= 40000
          ? 'Save the first 40,000 characters as Markdown.'
          : 'Save as a Markdown note.'
    }
    if (page.canArchive && documentId && !/\.pdf(?:[?#]|$)/i.test(tab.url)) $('#offline').hidden = false
    choices()
    $('section').hidden = false
  } catch (error) {
    $('#kind').textContent = 'Unavailable'
    statusText.textContent = error.message
  }
}

async function captureSnapshot() {
  statusText.textContent = 'Preparing the article and images…'
  // Bind the second injection to the original document, even across a reload.
  const [capture] = await chrome.scripting
    .executeScript({
      target: { tabId: tab.id, documentIds: [documentId] },
      files: ['snapshot.js'],
    })
    .catch(() => [])
  const snapshot = capture?.result
  if (!snapshot?.html || snapshot.url !== tab.url)
    throw Error('Couldn’t capture this page. Reopen the popup or clear the snapshot option and retry.')
  const { html, captured, missed } = snapshot
  return { html, captured, missed }
}

download.onclick = async () => {
  download.disabled = offline.disabled = include.disabled = true
  try {
    const link = address()
    const content = offline.checked
      ? JSON.stringify({ format: 'paperledge/1', address: link, snapshot: await captureSnapshot() })
      : link
    const clip = new Blob([content], { type: 'application/octet-stream' })
    if (clip.size > 30 * 1024 * 1024)
      throw Error('This capture is too large. Clear the snapshot option and retry.')
    const file = document.createElement('a')
    file.href = URL.createObjectURL(clip)
    file.download = 'PaperLedge.shelfclip'
    file.click()
    setTimeout(() => URL.revokeObjectURL(file.href), 30000)
    statusText.textContent =
      'Open the clip in Downloads or drag it to PaperLedge. Review it before saving.'
  } catch (error) {
    statusText.textContent = error.message
  } finally {
    download.disabled = offline.disabled = include.disabled = false
  }
}

offline.onchange = include.onchange = choices
load()
