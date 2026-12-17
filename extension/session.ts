import type { Answer, Item, Command } from './types'
import { validAnswer } from '../shared/validate.mjs'

export const base = 'http://127.0.0.1:17863'
const suffix = navigator.platform.startsWith('Win') ? '.bat' : navigator.platform.startsWith('Mac') ? '.command' : ''
export const startService = suffix ? `双击「启动知练${suffix}」` : '运行「node gateway/server.mjs」'
export const configureModel = suffix ? `双击「配置模型${suffix}」` : '将 .env.example 复制为 .env 并编辑'
export type Model = { id: string; name: string; model: string; enabled: boolean }
export type Result = { answer?: Answer; error?: string; ms?: number; tokens?: number; cached?: boolean }
export type Row = Item & Result & { documentId: string; outcome?: string }
export type Session = {
  rows: Row[]
  diagnostics: string[]
  demo: boolean
  job?: { id: string; indexes: number[]; auto: boolean; model: string }
}
export const empty: Session = { rows: [], diagnostics: [], demo: false }
export async function api<T>(token: string, path: string, body: object = {}): Promise<T> {
  let response
  try {
    response = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    })
  } catch {
    throw Error(`无法连接，请先${startService}`)
  }
  const data = await response.json()
  if (!response.ok) throw Error(data.error || '服务异常')
  return data
}

export async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  return tab
}

export async function scan(tabId: number): Promise<Session> {
  const tab = await activeTab()
  const demo = tab?.url?.startsWith(base + '/practice') || false
  if (tab?.id !== tabId || (!demo && !/^https:\/\/([\w-]+\.)*chaoxing\.com\//i.test(tab?.url || '')))
    throw Error('请打开超星章节练习、作业作答或本地演示页')
  // Install on demand so an extension update can scan open tabs without reloading a draft.
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] })
  const frames = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: async () => (window.scanPractice ? await window.scanPractice() : null),
  })
  const rows: Row[] = []
  const diagnostics: string[] = []
  const origins = new Set<string>()
  const children = new Set<string>()
  for (const frame of frames.sort((a, b) => a.frameId - b.frameId)) {
    const data = frame.result
    if (!data || !frame.documentId) continue
    const url = new URL(data.path)
    if (demo !== (url.origin === base)) continue
    origins.add(url.origin)
    data.frames.forEach((child) => children.add(child))
    diagnostics.push(data.path + ' · ' + data.items.length + ' 题')
    rows.push(...data.items.map((item) => ({ ...item, documentId: frame.documentId! })))
  }
  for (const child of children) {
    if (!origins.has(child) && child !== 'null')
      diagnostics.push('未读取嵌入页，请检查加载状态或权限 · ' + child)
  }
  if (!diagnostics.length) throw Error('当前页面未能加载题目识别脚本，请检查页面类型及扩展的网站权限')
  return { rows, diagnostics, demo }
}

export async function send(tabId: number, row: Row, type: Command['type']) {
  if ((await activeTab())?.id !== tabId) return '已切换页面，请核对'
  try {
    const result = await chrome.tabs.sendMessage(
      tabId,
      { type, item: row, answer: row.answer },
      { documentId: row.documentId },
    )
    return typeof result === 'string' ? result : '请重新扫描'
  } catch {
    return '原题所在页面已关闭，请重新扫描'
  }
}

export async function poll(tabId: number, session: Session, token: string, alive: () => boolean) {
  const job = session.job!
  const results = await api<(Result | null)[]>(token, '/status', { id: job.id })
  const rows = [...session.rows]
  for (const [pos, index] of job.indexes.entries()) {
    const result = results[pos]
    if (!alive()) return session
    if (!result || rows[index].outcome || rows[index].error) continue
    const row = { ...rows[index], ...result }
    rows[index] = row
    if (row.error) continue
    if (!row.answer || !validAnswer(row.question, row.answer)) {
      row.error = '答案无效'
    } else if (row.answer.status === 'uncertain') {
      row.outcome = '待复核'
    } else if (job.auto) {
      const status = await send(tabId, row, 'apply')
      if (status === 'ok') row.outcome = '已勾选'
      else row.error = status
    } else row.outcome = '已建议'
  }
  return { ...session, rows, job: results.every(Boolean) ? undefined : job }
}
