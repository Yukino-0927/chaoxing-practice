import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'

test('字形路径匹配优先于字体内名称，普通字保持原样', async () => {
  const { outputFiles } = await build({
    entryPoints: ['extension/font.ts'],
    bundle: true,
    format: 'iife',
    globalName: 'reader',
    write: false,
  })
  const context = { atob, TextDecoder }
  context.window = context
  runInNewContext(outputFiles[0].text, context)
  const font = await readFile(new URL('./number-glyphs.ttf', import.meta.url), 'base64')
  // Synthetic glyph signatures, independent of the production mapping.
  const decode = context.reader.parseFont(font, { '52623a9a': 0x7532, a2d89275: 0x4e59 })
  assert.equal([...'幌帧幔颈'].map(decode).join(''), '甲乙三颈')
  assert.equal(decode('噢'), undefined)
  assert.throws(() => context.reader.parseFont('AAAA'))
})
