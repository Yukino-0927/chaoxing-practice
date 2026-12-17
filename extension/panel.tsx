import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { activeTab, api, base, configureModel, empty, poll, scan, send, startService } from './session'
import type { Session, Model, Row } from './session'

const types = { single: '单选', multiple: '多选', boolean: '判断', unknown: '其他' }
const message = (error: unknown) => (error instanceof Error ? error.message : '操作失败')

function QuestionCard({ row, index, locate }: { row: Row; index: number; locate: () => void }) {
  const { question, answer, error, skip, outcome } = row
  const selected = answer?.selectedIds || row.selected
  return (
    <article>
      <div className="line">
        <small>
          {String(index + 1).padStart(2, '0')}　{types[question.kind]}
        </small>
        <span className={error ? 'warn' : outcome ? 'success' : 'muted'}>
          {error ? '需检查' : skip || outcome || '待处理'}
        </span>
        <button className="text" onClick={locate}>
          定位 ↗
        </button>
      </div>
      <h3>{question.stem || '未识别到题干'}</h3>
      <div>
        {question.options.map((o) => (
          <div key={o.id} className={'option ' + (selected.includes(o.id) ? 'chosen' : '')}>
            <b>{o.id}</b>
            <span>{o.text}</span>
            {selected.includes(o.id) && <strong>✓</strong>}
          </div>
        ))}
      </div>
      {answer && <div className="explain">{answer.explanation}</div>}
      {error && <p className="warn">{error}</p>}
      {row.cached && <footer>复用近期答案</footer>}
      {row.ms != null && (
        <footer>
          {(row.ms / 1000).toFixed(1)} 秒 {row.tokens != null && ' · ' + row.tokens + ' tokens'}
        </footer>
      )}
    </article>
  )
}

function Workspace({ tabId }: { tabId: number }) {
  const key = 'tab-' + tabId
  const [session, setSession] = useState<Session>(empty)
  const [token, setToken] = useState('')
  const [models, setModels] = useState<Model[]>([])
  const [model, setModel] = useState('')
  const [auto, setAuto] = useState(false)
  const [settings, setSettings] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [running, setRunning] = useState(false)
  const generation = useRef(0)
  const current = useRef(session)
  const { rows, job, diagnostics } = session
  const available = rows.filter((r) => !r.skip)
  const pending = available.filter((r) => !r.outcome && !r.error)
  const failures = rows.filter((r) => r.error)
  const done = available.length - pending.length
  const selected = models.find((p) => p.id === model)
  const demoBlocked = model === 'demo' && !session.demo
  const ready = !!selected?.enabled && !demoBlocked
  const locked = busy || !!job

  function save(next: Session) {
    current.current = next
    setSession(next)
    return chrome.storage.session.set({ [key]: next })
  }

  async function connect(code: string, preferred?: string) {
    setError('')
    try {
      const list = await api<Model[]>(code, '/models')
      setModels(list)
      setModel(list.find((m) => m.id === preferred && m.enabled)?.id || list.find((m) => m.enabled)!.id)
      setSettings(false)
      await chrome.storage.local.set({ token: code })
    } catch (e) {
      setModels([])
      setError(message(e))
      setSettings(true)
    }
  }
  useEffect(() => {
    const version = generation.current
    Promise.all([
      chrome.storage.session.get(key),
      chrome.storage.local.get(['token', 'model', 'auto']),
    ]).then(([saved, config]) => {
      if (version !== generation.current) return
      const last = saved[key] as Session | undefined
      if (last) {
        current.current = last
        setSession(last)
      }
      setAuto(last?.job?.auto ?? !!config.auto)
      if (typeof config.token === 'string' && config.token) {
        setToken(config.token)
        void connect(config.token, last?.job?.model || String(config.model || ''))
      } else setSettings(true)
    })
    return () => {
      generation.current++
    }
  }, [key])

  async function run(next: Session, start: boolean) {
    const version = ++generation.current
    const alive = () => version === generation.current
    setError('')
    setRunning(true)
    try {
      await save(next)
      if (start && alive()) {
        const task = next.job!
        await api(token, '/start', {
          id: task.id,
          model: task.model,
          questions: task.indexes.map((i) => next.rows[i].question),
        })
      }
      while (next.job && alive()) {
        next = await poll(tabId, next, token, alive)
        if (!alive()) return
        await save(next)
        if (next.job) await new Promise((resolve) => setTimeout(resolve, 550))
      }
    } catch (e) {
      if (alive()) setError(message(e))
    } finally {
      if (alive()) setRunning(false)
    }
  }

  function begin(retry: boolean) {
    const indexes = rows.flatMap((r, i) =>
      (retry ? r.error : !r.skip && !r.outcome && !r.error) ? [i] : [],
    )
    if (!ready || !indexes.length || current.current.job) return
    const updated = rows.map((r, i) =>
      indexes.includes(i)
        ? { ...r, error: undefined, answer: undefined, ms: undefined, tokens: undefined, cached: false }
        : r,
    )
    void run({ ...session, rows: updated, job: { id: crypto.randomUUID(), model, auto, indexes } }, true)
  }

  async function stop() {
    generation.current++
    setRunning(false)
    setBusy(true)
    const last = current.current
    const task = last.job!
    try {
      await api(token, '/stop', { id: task.id })
    } catch (e) {
      setError(message(e))
    }
    const updated = last.rows.map((row, i) =>
      task.indexes.includes(i) && !row.outcome && !row.error ? { ...row, error: '已停止' } : row,
    )
    await save({ ...last, rows: updated, job: undefined })
    setBusy(false)
  }

  async function rescan() {
    const version = generation.current
    setBusy(true)
    setError('')
    try {
      const found = await scan(tabId)
      if (version === generation.current) await save(found)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <header>
        <div className="brand">
          <span className="logo">✓</span>知练
        </div>
        <button className="text" disabled={running} onClick={() => setSettings(!settings)}>
          <i className={models.length ? 'online' : ''} />
          {models.length ? '服务已连接' : '连接服务'}　⚙
        </button>
      </header>
      <main>
        {settings && (
          <section className="pair">
            <h3>连接本地服务</h3>
            <p>
              {startService}，粘贴终端显示的配对码。首次使用在线模型，请{configureModel}，保存后重启服务。
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void connect(token.trim(), model)
              }}
            >
              <input
                type="password"
                autoComplete="off"
                placeholder="粘贴配对码"
                aria-label="配对码"
                required
                value={token}
                onChange={(e) => {
                  setToken(e.target.value)
                  setModels([])
                }}
              />
              <button className="primary">连接</button>
            </form>
            {!!rows.length && (
              <button className="text" onClick={() => chrome.tabs.create({ url: base + '/practice' })}>
                打开本地练习 ↗
              </button>
            )}
          </section>
        )}
        <div className="line heading">
          <h2>练习与作业</h2>
          <button className="outline" disabled={locked} onClick={rescan}>
            {busy ? '处理中…' : diagnostics.length ? '重新扫描' : '扫描本页'}
          </button>
        </div>
        <section className="config">
          <label>
            答题模型
            <select
              aria-label="答题模型"
              disabled={!models.length || locked}
              value={job?.model || model}
              onChange={(e) => {
                setModel(e.target.value)
                chrome.storage.local.set({ model: e.target.value })
              }}
            >
              {!models.length && <option>请先连接服务</option>}
              {models.map((m) => (
                <option value={m.id} disabled={!m.enabled} key={m.id}>
                  {m.name} · {m.model}
                  {!m.enabled ? '（未配置）' : ''}
                </option>
              ))}
            </select>
          </label>
          <div className="switch">
            {[false, true].map((flag) => (
              <button
                key={String(flag)}
                disabled={locked}
                aria-pressed={auto === flag}
                onClick={() => {
                  setAuto(flag)
                  chrome.storage.local.set({ auto: flag })
                }}
              >
                {flag ? '自动勾选' : '仅生成建议'}
              </button>
            ))}
          </div>
          {auto && <p>页面可能自动保存选项，请核对后手动提交。</p>}
          {demoBlocked && diagnostics.length > 0 && (
            <p className="warn">离线演示仅用于本地练习，请配置并选择在线模型。</p>
          )}
          {job ? (
            <div className="buttons">
              {!running && (
                <button
                  className="primary"
                  disabled={!models.length || busy}
                  onClick={() => run(session, false)}
                >
                  恢复任务
                </button>
              )}
              <button className="outline" disabled={busy} onClick={stop}>
                停止
              </button>
            </div>
          ) : (
            <div className="buttons">
              <button
                className="primary"
                disabled={!ready || !pending.length || busy}
                onClick={() => begin(false)}
              >
                {available.length && !pending.length
                  ? '本批已处理'
                  : '开始答题' + (pending.length ? ' · ' + pending.length + ' 题' : '')}
              </button>
              {!!failures.length && (
                <button className="outline" disabled={!ready || busy} onClick={() => begin(true)}>
                  重试失败题
                </button>
              )}
            </div>
          )}
        </section>
        {error && (
          <div role="alert" className="alert">
            {error}
          </div>
        )}
        {!!rows.length && (
          <div className="progress" aria-live="polite">
            <div className="line">
              <b>
                {running ? '答题中' : job ? '已暂停' : done ? '已处理' : '可处理'}　
                {running || done ? done + ' / ' : ''}
                {available.length} 题
              </b>
              <small>
                跳过 {rows.length - available.length} · 失败 {failures.length}
              </small>
            </div>
            <progress max={available.length || 1} value={done} />
          </div>
        )}
        {!rows.length && (
          <div className="empty">
            <strong>{diagnostics.length ? '未找到可识别的题目' : '等待扫描'}</strong>
            <p>
              {diagnostics.length
                ? '确认题目已加载，检查下方页面诊断。'
                : '打开超星章节练习或作业作答页后点击「扫描本页」。'}
            </p>
            <button className="text" onClick={() => chrome.tabs.create({ url: base + '/practice' })}>
              打开本地练习 ↗
            </button>
          </div>
        )}
        {rows.map((r, index) => (
          <QuestionCard
            key={r.localId}
            row={r}
            index={index}
            locate={async () => {
              const status = await send(tabId, r, 'locate')
              setError(status === 'ok' ? '' : status)
            }}
          />
        ))}
        {!!diagnostics.length && (
          <details>
            <summary>页面诊断 · {rows.length} 题</summary>
            {diagnostics.map((d, i) => (
              <p key={i}>{d}</p>
            ))}
          </details>
        )}
      </main>
    </>
  )
}

function App() {
  const [target, setTarget] = useState({ id: 0, version: 0 })
  useEffect(() => {
    const refresh = () =>
      activeTab().then((tab) => setTarget((prev) => ({ id: tab?.id || 0, version: prev.version + 1 })))
    const updated = (id: number, info: { status?: string }) => {
      if (info.status === 'loading')
        setTarget((prev) => (prev.id === id ? { id, version: prev.version + 1 } : prev))
    }
    void refresh()
    chrome.tabs.onActivated.addListener(refresh)
    chrome.tabs.onUpdated.addListener(updated)
    return () => {
      chrome.tabs.onActivated.removeListener(refresh)
      chrome.tabs.onUpdated.removeListener(updated)
    }
  }, [])
  return target.id ? <Workspace key={target.version} tabId={target.id} /> : null
}
createRoot(document.getElementById('root')!).render(<App />)
