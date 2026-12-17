import Typr from 'typr.js'
import { md5 } from 'js-md5'
import table from './cx-glyphs.json'

const glyphs: Record<string, number | string> = table
const family = /font-cxsecret/i
const han = /[\u3400-\u9fff\ue000-\uf8ff\uf900-\ufaff]/g
type Decode = (char: string) => string | undefined
let lastFont = ''
let decode: Decode | undefined

// Some subsets retain original Unicode names in the TrueType post v2 table.
function glyphNames(bytes: Uint8Array, offset: number) {
  const names = new Map<number, string>()
  const view = new DataView(bytes.buffer)
  if (!offset || view.getUint32(offset) !== 0x20000) return names
  const count = view.getUint16(offset + 32)
  const start = offset + 34
  let cursor = start + count * 2
  const custom: string[] = []
  for (let i = 0; i < count; i++) {
    const index = view.getUint16(start + i * 2) - 258
    if (index < 0 || index >= count) continue
    while (custom.length <= index && cursor < bytes.length) {
      const size = bytes[cursor++]
      custom.push(String.fromCharCode(...bytes.subarray(cursor, cursor + size)))
      cursor += size
    }
    const match = /^(?:uni|u)([0-9a-f]{4})$/i.exec(custom[index])
    if (match) names.set(i, String.fromCharCode(parseInt(match[1], 16)))
  }
  return names
}

export function parseFont(encoded: string, lookup = glyphs): Decode {
  if (encoded.length > 8_000_000) throw Error('字体过大')
  const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
  const view = new DataView(bytes.buffer)
  if (view.getUint32(0) !== 0x10000) throw Error('无法识别字体')
  // Keep only tables needed for TrueType outlines and character codes.
  let post = 0
  const count = view.getUint16(4)
  for (let i = 0; i < count; i++) {
    const p = 12 + i * 16
    const tag = String.fromCharCode(...bytes.subarray(p, p + 4))
    const offset = view.getUint32(p + 8)
    if (offset + view.getUint32(p + 12) > bytes.length) throw Error('字体不完整')
    if (tag === 'post') post = offset
    if (!['cmap', 'head', 'maxp', 'loca', 'glyf'].includes(tag)) view.setUint32(p, 0)
  }
  const font = Typr.parse(bytes)
  if (!font.cmap || !font.glyf) throw Error('字体缺少字形')
  const names = glyphNames(bytes, post)
  const cache = new Map<string, string | undefined>()
  return (char) => {
    if (cache.has(char)) return cache.get(char)
    const id = Typr.U.codeToGlyph(font, char.charCodeAt(0))
    if (!id) return char // The browser falls back to the ordinary font.
    const path = Typr.U.glyphToPath(font, id)
    const key = md5(JSON.stringify(path)).slice(-8)
    const name = names.get(id)
    const code = lookup[key]
    const result =
      typeof code === 'number' ? String.fromCodePoint(code) : name !== char ? name : undefined
    cache.set(char, result)
    return result
  }
}

export function prepareFont() {
  let encoded = ''
  for (const style of document.querySelectorAll('style')) {
    const css = style.textContent || ''
    if (!family.test(css)) continue
    for (const [rule] of css.matchAll(/@font-face\s*\{[^}]*\}/gi)) {
      if (!family.test(rule)) continue
      const data = /base64,\s*([a-z0-9+/=\s]+)/i.exec(rule)?.[1]
      if (data) encoded = data.replace(/\s/g, '')
    }
  }
  if (encoded === lastFont) return
  lastFont = encoded
  decode = undefined
  if (encoded) {
    try {
      decode = parseFont(encoded)
    } catch {
      /* Mark only affected questions for review. */
    }
  }
}

export function questionText() {
  let incomplete = false
  function read(node: HTMLElement | null) {
    if (!node) return ''
    if (
      !node.closest('.font-cxsecret') &&
      !node.querySelector('.font-cxsecret') &&
      !lastFont &&
      !family.test(getComputedStyle(node).fontFamily)
    )
      return (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim()
    // Read runs separately so that ordinary text and type labels stay intact.
    function visit(current: Node): string {
      if (current.nodeType === Node.TEXT_NODE) {
        const value = current.textContent || ''
        const parent = current.parentElement!
        if (!family.test(getComputedStyle(parent).fontFamily) && !parent.closest('.font-cxsecret'))
          return value
        return value.replace(han, (char) => {
          try {
            const mapped = decode?.(char)
            if (mapped) return mapped
          } catch {
            /* An unreadable glyph must not reach the model. */
          }
          incomplete = true
          return '□'
        })
      }
      if (!(current instanceof HTMLElement) || current.matches('script,style,template')) return ''
      if (current.tagName === 'BR') return ' '
      const style = getComputedStyle(current)
      if (style.display === 'none' || style.visibility === 'hidden') return ''
      const text = [...current.childNodes].map(visit).join('')
      return style.display === 'block' ? ' ' + text + ' ' : text
    }
    return visit(node).replace(/\s+/g, ' ').trim()
  }
  return {
    read,
    get incomplete() {
      return incomplete
    },
  }
}
