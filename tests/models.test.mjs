import { test } from 'node:test'
import assert from 'node:assert/strict'
import { providers, solve } from '../gateway/providers.mjs'
import { validAnswer } from '../shared/validate.mjs'

const models = providers({
  DEEPSEEK_API_KEY: 'test',
  OPENAI_API_KEY: 'test',
  COMPAT_BASE_URL: 'https://example.test/v1',
  COMPAT_MODEL: 'other',
  COMPAT_API_KEY: 'test',
  COMPAT_JSON: 'off',
})
const q = {
  kind: 'single',
  stem: '1+1=?',
  options: [
    { id: 'A', text: '1' },
    { id: 'B', text: '2' },
  ],
}
const answer = { status: 'answered', selectedIds: ['B'], explanation: '相加得 2' }
const signal = new AbortController().signal
const chat = (text, reason = 'stop') =>
  Response.json({
    choices: [{ finish_reason: reason, message: { content: text } }],
    usage: { total_tokens: 43 },
  })
test('DeepSeek uses JSON mode, retries rate limit and reports usage', async () => {
  let count = 0
  const result = await solve(models.deepseek, q, signal, async (url, init) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions')
    const body = JSON.parse(init.body)
    assert.equal(body.response_format.type, 'json_object')
    assert.deepEqual(JSON.parse(body.messages[1].content), q)
    if (++count === 1) return new Response(null, { status: 429 })
    return chat(JSON.stringify(answer))
  })
  assert.deepEqual(result, { answer, tokens: 43 })
  assert.equal(count, 2)
})
test('OpenAI Responses uses strict structured output and ignores reasoning items', async () => {
  const result = await solve(models.openai, q, signal, async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/responses')
    const body = JSON.parse(init.body)
    assert.equal(body.text.format.strict, true)
    assert.equal(body.store, false)
    assert.deepEqual(JSON.parse(body.input), q)
    return Response.json({
      status: 'completed',
      output: [
        { type: 'reasoning' },
        { content: [{ type: 'output_text', text: JSON.stringify(answer) }] },
      ],
    })
  })
  assert.deepEqual(result.answer, answer)
})
test('compatible endpoint can omit response_format', async () => {
  await solve(models.compat, q, signal, async (url, init) => {
    assert.equal(url, 'https://example.test/v1/chat/completions')
    assert.equal(JSON.parse(init.body).response_format, undefined)
    return chat(JSON.stringify(answer))
  })
})
test('invalid selections, empty, truncated, refusal and authentication errors', async () => {
  for (const selectedIds of [[], ['A', 'A'], ['A', 'B'], ['C'], [1]])
    assert.equal(validAnswer(q, { ...answer, selectedIds }), false)
  assert.ok(validAnswer({ ...q, kind: 'multiple' }, { ...answer, selectedIds: ['A', 'B'] }))
  await assert.rejects(
    solve(models.deepseek, q, signal, async () => chat('   ')),
    /空白/,
  )
  await assert.rejects(
    solve(models.deepseek, q, signal, async () => chat('', 'length')),
    /截断/,
  )
  await assert.rejects(
    solve(models.openai, q, signal, async () =>
      Response.json({ status: 'completed', output: [{ content: [{ type: 'refusal' }] }] }),
    ),
    /无效/,
  )
  await assert.rejects(
    solve(models.openai, q, signal, async () => new Response(null, { status: 401 })),
    { auth: true },
  )
})
