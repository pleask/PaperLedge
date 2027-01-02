'use strict'
// Keep automatic fixes narrow. A title printed in small capitals is often
// extracted without spaces. Recover boundaries from the paper before
// changing case. A replacement title needs evidence in the PDF itself.
const inline = (s) => (typeof s === 'string' ? s.replace(/\s+/gu, ' ').trim() : '')
const key = (s) => inline(s).normalize('NFKC').toLowerCase().replace(/\s+/gu, '')
const sameTitle = (a, b) => !!key(a) && key(a) === key(b)
const upper = (s) => /\p{Lu}/u.test(s) && !/\p{Ll}/u.test(s)
const minor = new Set(
  'a an and as at but by for from in into nor of on or over per the to via vs with without'.split(' '),
)
const special = new Map(
  'AI AIs AGI ASI LLM LLMs LM LMs ML NLP BERT GPT GPTs LSTMs TTS UAV AGIs ILO IAEA ITU UN OECD NHS CDC GDP IMF WTO IP IPCC CAT RLHF UK EU CLIP RAG NBER US ACM IEEE NeurIPS ICLR ICML AAAI ACL PDF RL RLAIF DPO PPO SFT API APIs GPU GPUs CPU CPUs DNA RNA USENIX CIFAR CVPR MIT NIST ISO GDPR FTC NIH HIV STEM SWOT EMNLP WWW AISTATS OOD GNN CNN GAN GANs CNNs RNN MLP DL BPE CoT RLVR JSON XML SQL HTML HTTPS COVID NASA HCI LaTeX arXiv ChatGPT OpenAI DeepMind GitHub PyTorch DeepSeek LLaMA'
    .split(' ')
    .map((s) => [s.toUpperCase(), s]),
)
const banners =
  /^(?:NBER WORKING PAPER SERIES|WORKING PAPER SERIES|PREPRINT|UNTITLED|TITLE|PAPER|DOCUMENT|DOWNLOAD|FULLTEXT|ABSTRACT|MICROSOFT WORD)$/i
// PaperPane caches downloads as <site>-<24 hex digits>. A direct NeurIPS
// download uses the proceedings ID instead. Import can strip the extension.
const downloadName = (s) =>
  /^(?:(?:NeurIPS|ACL-Anthology|OpenReview|PMLR|JMLR|CVF|UIC|CMU|Oxford|arXiv)-[a-f\d]{24}|[a-f\d]{32}-Paper(?:-[\w-]{1,64})?)(?:\.pdf)?$/i.test(
    s,
  )
function placeholder(s, url) {
  if (
    banners.test(s) ||
    downloadName(s) ||
    /^(?:https?:\/\/\S+|(?:\S+\.)?pdf|\d{4}\.\d{4,5}(?:v\d+)?)$/i.test(s)
  )
    return true
  // Earlier direct PDF lookups dropped the extension. Only recognise a
  // filename-like slug when it matches the linked PDF's basename exactly.
  if (!url || /\s/.test(s) || !/[-_.%].*[-_.%]/.test(s)) return false
  const link = URL.parse(url)
  const file = link?.pathname.split('/').at(-1)
  return !!file && /^https?:$/.test(link.protocol) && /\.pdf$/i.test(file) && file.slice(0, -4) === s
}
function suspect(title, url) {
  const s = inline(title)
  return (
    s.length <= 700 &&
    (placeholder(s, url) ||
      (upper(s) && s.length >= 12 && /[A-Z]{4,}/.test(s) && /[ ,:-]/.test(s)) ||
      /[A-Za-z],[A-Za-z]/.test(s) ||
      /[A-Z]{16,}/.test(s))
  )
}
function titleCase(s) {
  if (!upper(s)) return s
  const tokens = [...s.matchAll(/[A-Z]+/g)]
  let n = 0
  return s.replace(/[A-Z]+/g, (word, index) => {
    const i = n++,
      lower = word.toLowerCase()
    const start = !i || /[:?!—]\s*$/.test(s.slice(0, index))
    if (word === 'S' && /['’]$/.test(s.slice(0, index))) return 's'
    if (word.length === 1 && s[index + 1] === '.') return word
    if (!start && i < tokens.length - 1 && minor.has(lower)) return lower
    if (special.has(word)) return special.get(word)
    if ((word.length === 1 && word !== 'A') || /^(?:I{1,3}|IV|VI{0,3}|IX|X)$/.test(word)) return word
    return word[0] + lower.slice(1)
  })
}
function paperLine(title, lines) {
  for (let a = 0; a < lines.length; a++) {
    for (let end = a + 1; end <= Math.min(lines.length, a + 5); end++) {
      const full = lines.slice(a, end).join(' ')
      if (sameTitle(full, title)) return full
      if (key(full).length > key(title).length) break
    }
  }
  return ''
}
// Only replace a missing title with a visually distinct opening heading.
// Body text, page furniture and a large "Abstract" are poor substitutes.
function prominentHeading(document) {
  const opening = (document?.opening || []).filter((l) => l.top >= 0 && l.height > 0 && l.text)
  if (opening.length < 5) return
  const heights = opening.map((l) => l.height).sort((x, y) => x - y)
  const body = heights[Math.floor(heights.length / 2)]
  const candidates = opening
    .slice(0, 7)
    .filter((l) => l.top < 0.34 && !placeholder(l.text) && l.text.length >= 5)
  const tallest = Math.max(...candidates.map((l) => l.height))
  if (tallest < 1.24 * body) return
  const start = opening.findIndex((l) => candidates.includes(l) && l.height >= tallest * 0.91)
  if (start < 0 || start > 4) return
  const first = opening[start]
  let end = start + 1
  while (
    end < opening.length &&
    end - start < 5 &&
    opening[end].height >= tallest * 0.91 &&
    opening[end].height <= tallest * 1.1 &&
    opening[end].top - opening[end - 1].top < 0.055 &&
    opening[end].top >= first.top &&
    opening[end].top < 0.4
  )
    end++
  const text = inline(
    opening
      .slice(start, end)
      .map((l) => l.text)
      .join(' '),
  )
  if (
    !opening[end] ||
    opening[end].height > tallest * 0.88 ||
    text.length < 15 ||
    text.length > 350 ||
    text.split(' ').length < 3 ||
    /(?:https?:|www\.|@|arxiv:|^abstract\b|working paper series|[.;,]$)/i.test(text)
  )
    return
  if (!key((document.pages?.[0] || '').slice(0, 2000)).includes(key(text))) return
  return titleCase(text)
}
function paperTitle(item, document = {}) {
  const original = inline(item.title)
  const lines = (document.pages?.[0] || '')
    .slice(0, 2400)
    .split(/[\r\n]+/)
    .map(inline)
    .filter(Boolean)
    .slice(0, 16)
  const pdf = inline(document.title)
  if (/^(?:NBER )?WORKING PAPER SERIES$/i.test(original) && sameTitle(lines[0], original)) {
    // A series header is not a title. Require a recognised working-paper
    // front page, a matching byline and the same number in its printed URL.
    const by = lines.findIndex(
      (l, i) => i > 1 && i <= 6 && key(l).replace(/\./g, '') === key(item.author).replace(/\./g, ''),
    )
    const issue = lines[by + 1]?.match(/^Working Paper (\d{3,7})$/i)?.[1]
    const candidate = lines.slice(1, by).join(' ')
    if (
      by > 1 &&
      issue &&
      lines[by + 2]?.match(/^https?:\/\/(?:www\.)?nber\.org\/papers\/w(\d+)\/?$/i)?.[1] === issue &&
      candidate.length >= 12 &&
      candidate.length <= 450
    )
      return { title: titleCase(candidate), source: 'PDF title and byline' }
    return
  }
  if (placeholder(original, item.url)) {
    const heading = prominentHeading(document)
    // An embedded title can be a byline or a section name printed further
    // down the page. Prefer the opening heading when the two conflict.
    if (
      pdf.length >= 12 &&
      pdf.length <= 360 &&
      !placeholder(pdf, item.url) &&
      (!heading || key(pdf).includes(key(heading))) &&
      paperLine(pdf, lines)
    )
      return { title: titleCase(pdf), source: 'PDF title and first page' }
    if (heading && heading !== original) return { title: heading, source: 'PDF heading' }
    return
  }
  const printed = paperLine(original, lines)
  const embedded = sameTitle(original, pdf) ? pdf : ''
  const better = [embedded, printed].filter(Boolean).sort((a, b) => {
    const score = (t) => (upper(t) ? 0 : 100) + t.split(' ').length
    return score(b) - score(a)
  })[0]
  const source =
    better === printed && printed ? 'PDF first page' : better ? 'PDF title' : 'Title formatting'
  // Leave unsplit long strings alone without evidence for the word breaks.
  let text = (better || original).replace(/([A-Za-z]),(?=[A-Za-z])/g, '$1, ')
  if (/\b[A-Z]{16,}\b/.test(text) || /(?:^| )(?:THE|OF|AND)[A-Z]{4,}(?:[, ]|$)/.test(text)) return
  if (upper(text)) text = titleCase(text)
  if (text && text !== original && sameTitle(text, original)) return { title: text, source }
}
async function localTitle(item, file, readPage, signal) {
  if (!suspect(item.title, item.url)) return
  let doc
  if (file && readPage) {
    try {
      doc = await readPage(file, signal)
    } catch {
      signal?.throwIfAborted()
    }
  }
  return paperTitle(item, doc)
}
module.exports = {
  prominentHeading,
  sameTitle,
  suspect,
  paperTitle,
  titleCase,
  placeholder,
  downloadName,
  localTitle,
}
