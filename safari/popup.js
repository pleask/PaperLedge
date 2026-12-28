'use strict'
const $ = (sel) => document.querySelector(sel)
const button = $('button'),
  statusText = $('p')
let page, tab, download
function build() {
  const clip = { ...page, clip: $('#include').checked ? page.clip : '' }
  const bytes = new TextEncoder().encode(JSON.stringify(clip))
  let raw = ''
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return (
    'elvet-paperledge://capture#' +
    btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  )
}
async function load() {
  try {
    ;[tab] = await browser.tabs.query({ active: true, currentWindow: true })
    if (!tab?.url || !/^https?:\/\//i.test(tab.url))
      throw Error('Open a paper or web page in Safari first.')
    try {
      const result = await browser.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['metadata.js', 'capture.js'],
      })
      page = result[0]?.result
    } catch {}
    if (!page?.url) page = describePage({ url: tab.url, title: tab.title || tab.url })
    $('h1').textContent = page.title
    $('#source').textContent = [new URL(page.url).hostname, page.year, page.pdf ? 'PDF found' : '']
      .filter(Boolean)
      .join(' · ')
    $('#kind').textContent = page.type === 'article' ? 'Paper' : 'Web page'
    if (page.clip) {
      $('label').hidden = false
      $('#include').checked = page.selection
      $('label span').textContent = page.selection
        ? 'Include selected passage'
        : page.clip.length >= 40000
          ? 'Include the first 40,000 characters'
          : 'Include page text'
    }
    if (page.canArchive && !/\.pdf(?:[?#]|$)/i.test(tab.url)) {
      $('#offline').hidden = false
      $('#snapshot').checked = page.type !== 'article' && !page.selection
    }
    button.disabled = false
  } catch (e) {
    $('#kind').textContent = 'Page unavailable'
    statusText.textContent = e.message
  }
}

const host = 'research.elvet.paperledge'
async function handoff(address, snapshot) {
  let bytes
  if (snapshot) {
    bytes = new TextEncoder().encode(JSON.stringify({ format: 'paperledge/1', address, snapshot }))
    if (bytes.length > 30 * 1024 * 1024)
      throw Error('This capture is too large. Untick the snapshot and try again.')
  }
  if (download) URL.revokeObjectURL(download)
  download = URL.createObjectURL(new Blob([bytes || address], { type: 'application/octet-stream' }))
  $('#download').href = download
  $('#open').href = address
  $('#open').textContent = bytes ? 'Open without snapshot' : 'Open directly'
  $('footer').hidden = false
  try {
    if (!bytes) {
      const result = await browser.runtime.sendNativeMessage(host, { address })
      if (!result?.opened) throw Error()
    } else {
      const transfer = crypto.randomUUID()
      const size = 192 * 1024
      const count = Math.ceil(bytes.length / size)
      for (let index = 0; index < count; index++) {
        let raw = ''
        const slice = bytes.subarray(index * size, (index + 1) * size)
        for (let i = 0; i < slice.length; i += 8192)
          raw += String.fromCharCode(...slice.subarray(i, i + 8192))
        statusText.textContent = 'Sending snapshot… ' + Math.round(((index + 1) / count) * 100) + '%'
        const result = await browser.runtime.sendNativeMessage(host, {
          transfer,
          index,
          count,
          chunk: btoa(raw),
        })
        if (index === count - 1 ? !result?.opened : !result?.received) throw Error()
      }
    }
    statusText.textContent = 'Choose a library and confirm the details in PaperLedge.'
  } catch {
    statusText.textContent = bytes
      ? 'Download the clip and open it with PaperLedge to keep the snapshot.'
      : 'Open directly, or download the clip and open it with PaperLedge.'
  }
}
button.onclick = async () => {
  button.disabled = true
  $('#snapshot').disabled = $('#include').disabled = true
  $('footer').hidden = true
  try {
    let snapshot
    if ($('#snapshot').checked) {
      statusText.textContent = 'Saving the article and its images…'
      try {
        const result = await browser.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['snapshot.js'],
        })
        snapshot = result[0]?.result
      } catch {}
      if (!snapshot?.html || snapshot.url !== tab.url)
        throw Error(
          'Couldn’t capture this page. Reopen the extension or untick the snapshot to save the reference.',
        )
    }
    await handoff(build(), snapshot)
  } catch (e) {
    statusText.textContent = e.message
  } finally {
    button.disabled = false
    $('#snapshot').disabled = $('#include').disabled = false
  }
}
$('#snapshot').onchange = $('#include').onchange = () => {
  $('footer').hidden = true
  statusText.textContent = ''
}
load()
