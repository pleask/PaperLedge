import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(new URL('../src/elvet.css', import.meta.url), 'utf8')
const reader = resolve(process.env.PAPERPANE || '../PaperPane', 'src/elvet.css')

test(
  'PaperPane and PaperLedge use the same Elvet palette when built together',
  {
    skip: !existsSync(reader),
  },
  () => {
    assert.equal(css, readFileSync(reader, 'utf8'))
  },
)

function luminance(hex) {
  const linear = hex.match(/../g).map((pair) => {
    const c = parseInt(pair, 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

for (const mode of ['light', 'dark']) {
  test('Elvet ' + mode + ' has readable body, button and focus colours', () => {
    const block = css.split('@media')[mode === 'light' ? 0 : 1]
    const colors = Object.fromEntries(
      [...block.matchAll(/--elvet-([a-z-]+): #([0-9a-f]{6});/gi)].map(([, role, hex]) => [
        role,
        luminance(hex),
      ]),
    )
    const check = (fg, bg, min = 4.5) => {
      const a = colors[fg],
        b = colors[bg]
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      assert.ok(ratio >= min, fg + ' on ' + bg + ' has contrast ' + ratio.toFixed(2))
    }
    for (const surface of [
      'content',
      'panel',
      'raised',
      'writing',
      'workspace',
      'subtle',
      'selected',
      'tint',
    ]) {
      for (const text of ['text', 'muted', 'accent', 'warning']) check(text, surface)
      check('focus', surface, 3)
    }
    check('on-accent', 'accent')
    check('on-accent', 'accent-hover')
  })
}
