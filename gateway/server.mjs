import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { providers, solve } from './providers.mjs'
import { validQuestion } from '../shared/validate.mjs'

const origin = 'chrome-extension://pgmcmbnojabhcohkgjdkmndhobbmadoj'
const host = '127.0.0.1:17863'
const fail = (status, message) => {
  throw Object.assign(Error(message), { status })
}

async function readBody(req) {
  let body = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    body += chunk
    if (body.length > 1000000) fail(413, '题目太多，请分批处理')
  }
  try {
    return JSON.parse(body)
  } catch {
    fail(400, '请求格式无效')
  }
}

export function createGateway(env, token, solver = solve) {
  const models = providers(env)
  const jobs = new Map()
  const answers = new Map()
  const queue = []
  let active = 0
  function pump() {
    while (active < 2 && queue.length) {
      const { job, index, q } = queue.shift()
      if (job.signal.aborted) continue
      const cacheKey = JSON.stringify([job.provider.name, job.provider.model, q])
      const cached = answers.get(cacheKey)
      if (cached && Date.now() - cached.time < 1800000) {
        job.results[index] = { answer: cached.answer, cached: true }
        continue
      }
      active++
      const start = Date.now()
      solver(job.provider, q, job.signal)
        .then((result) => {
          if (job.signal.aborted) return
          if (result.answer.status === 'answered' && !job.provider.demo) {
            answers.set(cacheKey, { time: Date.now(), answer: result.answer })
          }
          job.results[index] = { ...result, ms: Date.now() - start }
        })
        .catch((error) => {
          if (job.signal.aborted) return
          job.results[index] = { error: error.message }
          if (error.auth) cancel(job, '鉴权失败，任务已暂停')
        })
        .finally(() => {
          active--
          pump()
        })
    }
  }
  function cancel(job, message) {
    job.controller.abort()
    job.results.forEach((result, i) => {
      if (!result) job.results[i] = { error: message }
    })
  }
  function expire() {
    for (const [key, entry] of answers) {
      if (Date.now() - entry.time > 1800000) answers.delete(key)
    }
    for (const [id, job] of jobs) {
      if (Date.now() - job.last > 1800000) {
        cancel(job, '已过期')
        jobs.delete(id)
      }
    }
  }
  const timer = setInterval(expire, 60000).unref()
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const send = (value) => res.end(JSON.stringify(value))
    try {
      if (req.headers.host !== host) fail(403, '地址无效')
      if (req.method === 'GET' && ['/practice', '/practice/frame'].includes(req.url)) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'",
        )
        const file = req.url === '/practice' ? 'practice.html' : 'frame.html'
        return res.end(await readFile(new URL(file, import.meta.url)))
      }
      if (
        req.method !== 'POST' ||
        req.headers.origin !== origin ||
        req.headers.authorization !== 'Bearer ' + token
      )
        fail(403, '配对码无效，请查看本地服务终端')
      if (req.url === '/models')
        return send(
          Object.entries(models).map(([id, p]) => ({
            id,
            name: p.name,
            model: p.model,
            enabled: !!(p.key || p.demo),
          })),
        )
      const { id, model, questions } = await readBody(req)
      if (typeof id !== 'string' || !/^[a-f\d-]{36}$/.test(id)) fail(400, '任务编号无效')
      if (req.url === '/start' && !jobs.has(id)) {
        if (!Object.hasOwn(models, model)) fail(400, '模型不存在')
        const provider = models[model]
        if (!provider.key && !provider.demo) fail(400, '请先配置模型密钥')
        if (
          !Array.isArray(questions) ||
          !questions.length ||
          questions.length > 200 ||
          !questions.every(validQuestion)
        )
          fail(400, '请检查题目内容或数量（每批最多 200 题）')
        const controller = new AbortController()
        const job = {
          provider,
          controller,
          signal: controller.signal,
          results: questions.map(() => null),
          last: Date.now(),
        }
        jobs.set(id, job)
        questions.forEach((q, index) => queue.push({ job, index, q }))
        pump()
      }
      const job = jobs.get(id)
      if (!job) fail(404, '任务已过期或服务重启，请重试')
      job.last = Date.now()
      if (req.url === '/stop') cancel(job, '已停止')
      if (!['/status', '/start', '/stop'].includes(req.url)) fail(404, '未知请求')
      send(job.results)
    } catch (error) {
      res.statusCode = error.status || 500
      send({ error: error.status ? error.message : '服务异常' })
    }
  })
  server.on('close', () => {
    clearInterval(timer)
    for (const job of jobs.values()) cancel(job, '服务已关闭')
  })
  return server
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = fileURLToPath(new URL('../.env', import.meta.url))
  try {
    process.loadEnvFile(config)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const token = process.env.PAIR_TOKEN || randomBytes(12).toString('hex')
  const server = createGateway(process.env, token)
  server.on('error', (error) => {
    console.error(
      error.code === 'EADDRINUSE' ? '端口 17863 已被占用，请查看已启动的服务。' : error.message,
    )
    process.exitCode = 1
  })
  server.listen(17863, '127.0.0.1', () => {
    console.log('知练 v0.1  |  配对码  ' + token)
    console.log('本地练习  http://' + host + '/practice  |  关闭此窗口即停止服务')
  })
}
