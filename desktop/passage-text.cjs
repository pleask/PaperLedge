'use strict'

// Match PaperPane's passage normalisation. Expand common typographic
// ligatures while preserving scientific symbols, subscripts and exponents.
function plain(text) {
  return text
    .normalize('NFC')
    .replace(/[ﬀ-ﬆ]/g, (glyph) => glyph.normalize('NFKC'))
    .replace(/\u00ad[ \t]*\r?\n[ \t]*/g, '')
    .replace(/\u00ad/g, '')
    .replace(/(\p{L})[-‐][ \t]*\r?\n[ \t]*(?=\p{Ll})/gu, '$1')
    .replace(/[\s\u0000-\u001f]+/g, ' ')
    .trim()
}

module.exports = { plain }
