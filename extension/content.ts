import { validAnswer, validQuestion } from '../shared/validate.mjs'
import type { Item, Question, Command } from './types'
import { prepareFont, questionText } from './font'

const demo = location.origin === 'http://127.0.0.1:17863' && location.pathname.startsWith('/practice')
const chaoxing = /(^|\.)chaoxing\.com$/.test(location.hostname) && !/exam/i.test(location.pathname)
const homework = /\/mooc2\/work\/dowork\/?$/i.test(location.pathname)
const selector = '.TiMu, .questionLi'
const ids = new WeakMap<Element, string>()
const visible = (node: HTMLElement) =>
  node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden'
const roots = () =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter(
    (r) => !r.querySelector(selector) && visible(r),
  )

function kindOf(root: HTMLElement, stem: string): Question['kind'] {
  const fields = [...root.querySelectorAll<HTMLInputElement>(
    'input[id^="answertype"],input[name^="answertype"],input[name^="type"]',
  )]
  const code = (fields.find(field => /^type\d+$/.test(field.name)) ||
    fields.find(field => field.id.startsWith('answertype') || field.name.startsWith('answertype')))?.value
  if (code)
    return (
      ({ 0: 'single', 1: 'multiple', 3: 'boolean' } as Record<string, Question['kind']>)[code] ||
      'unknown'
    )
  if (/多选题|多项选择/.test(stem)) return 'multiple'
  if (/判断题/.test(stem)) return 'boolean'
  if (/单选题|单项选择/.test(stem)) return 'single'
  if (homework && root.querySelector('[role=checkbox]')) return 'multiple'
  if (homework && root.querySelector('[role=radio]')) return 'single'
  return 'unknown'
}

// Chaoxing renders the option text as a no-op link inside a checkable row.
// Its accessible name can contain a shuffled letter, so keep the visible row order.
function optionTarget(row: HTMLElement, label: HTMLElement, input: HTMLInputElement | null, aria: HTMLElement | null) {
  if (row.closest('[aria-disabled=true],[inert]') || label.closest('button,[aria-disabled=true]') ||
      input?.matches(':disabled') || aria?.matches('[aria-disabled=true]')) return null
  const link = label.closest('a')
  if (link) {
    const href = link.getAttribute('href')?.trim() ?? ''
    if (!row.contains(link) || link.hasAttribute('download') || link.hasAttribute('target') ||
        !/^javascript:\s*void\s*\(\s*0\s*\)\s*;?$/i.test(href)) return null
    if (aria && aria.matches('[aria-checked="true"],[aria-checked="false"]') &&
        (aria.contains(link) || link.contains(aria)) && (row.matches('[role=radio],[role=checkbox]') ||
          link.matches('.after,.answer_p'))) return link
    return input
  }
  if (homework && label.matches('.answer_p') && row.matches('.answerBg,[role=radio],[role=checkbox]'))
    return label
  return aria ? label : input
}

function optionRows(root: HTMLElement) {
  if (homework) {
    // A homework answer groups the option marker and its text under .answerBg.
    const labels = [...root.querySelectorAll<HTMLElement>('.answerBg .answer_p')].filter(visible)
    if (labels.length) {
      const rows = labels.map(label => label.closest<HTMLElement>('[role=radio],[role=checkbox]') ||
        label.closest<HTMLElement>('.answerBg')!)
      if (new Set(rows).size === labels.length) return rows
    }
  }
  const candidates = 'ul li,ol li,.answerBg .answer_p,[role=radio],[role=checkbox]'
  return [...root.querySelectorAll<HTMLElement>(candidates)].filter((row) => {
    const outer = row.parentElement?.closest(candidates)
    return visible(row) && !(outer && root.contains(outer))
  })
}

function parse(root: HTMLElement) {
  const reader = questionText()
  if (!ids.has(root)) ids.set(root, crypto.randomUUID())
  const title = (homework && root.querySelector<HTMLElement>('.splitS-left .mark_name')) ||
    root.querySelector<HTMLElement>('.Zy_TItle .clearfix,.mark_name,.questionTitle,.title_mark') ||
    root.querySelector<HTMLElement>('.Zy_TItle')
  const stem = reader.read(title)
  const kind = kindOf(root, stem)
  const rows = optionRows(root)
  const controls = rows.map((row, i) => {
    const input = row.querySelector<HTMLInputElement>('input[type=radio],input[type=checkbox]')
    const aria = row.matches('[aria-checked]') ? row : row.querySelector<HTMLElement>('[aria-checked]')
    const label =
      row.querySelector<HTMLElement>('.after,.answer_p') ||
      row.querySelector<HTMLElement>('label:not(.before)') ||
      row
    const text =
      reader.read(label)
        .replace(/^[A-Z][.、．:：]\s*/, '')
        .trim() ||
      label.getAttribute('aria-label') ||
      ''
    const checked = !!input?.checked || aria?.getAttribute('aria-checked') === 'true' ||
      (homework && !!row.querySelector('[class^="check_answer"],[class*=" check_answer"]'))
    const target = optionTarget(row, label, input, aria)
    const disabled =
      !target ||
      row.querySelectorAll('input[type=radio],input[type=checkbox]').length > 1 ||
      (input && (kind === 'multiple') !== (input.type === 'checkbox'))
    return { option: { id: String.fromCharCode(65 + i), text }, checked, disabled, target }
  })
  const question = { kind, stem, options: controls.map((c) => c.option) }
  const selected = controls.filter((c) => c.checked).map((c) => c.option.id)
  let skip: string | undefined
  if (root.querySelector('img,svg,canvas,math,video,audio,iframe,.MathJax,.katex'))
    skip = '含图片、公式或媒体'
  else if (kind === 'unknown') skip = '暂不支持此题型'
  else if (reader.incomplete) skip = '字体未完整识别，请刷新后重扫'
  else if (selected.length) skip = '已有作答'
  else if (!validQuestion(question)) skip = '题干或选项不完整'
  else if (controls.some((c) => c.disabled)) skip = '选项不可操作'
  const item: Item = { localId: ids.get(root)!, question, selected, skip }
  return { item, controls }
}

function waitForLayout() {
  return new Promise<void>((resolve) => {
    let quiet: number
    const finish = () => {
      observer.disconnect()
      clearTimeout(quiet)
      clearTimeout(limit)
      resolve()
    }
    const limit = window.setTimeout(finish, 1500)
    const observer = new MutationObserver(() => {
      clearTimeout(quiet)
      quiet = window.setTimeout(finish, 220)
    })
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true })
    quiet = window.setTimeout(finish, 300)
  })
}

async function handle({ type, item, answer }: Command) {
  const root = roots().find((r) => ids.get(r) === item.localId)
  if (!root) return '页面已变化，请重新扫描'
  if (type === 'locate') {
    root.scrollIntoView({ behavior: 'smooth', block: 'center' })
    root.animate([{ outline: '3px solid #128578' }, { outline: '3px solid transparent' }], 1400)
    return 'ok'
  }
  if (!answer || answer.status !== 'answered' || !validAnswer(item.question, answer))
    return '答案格式异常'
  prepareFont()
  const expected: string[] = []
  const sameQuestion = (current: Item) =>
    root.isConnected &&
    visible(root) &&
    current.question.kind === item.question.kind &&
    current.question.stem === item.question.stem &&
    current.question.options.length === item.question.options.length &&
    current.question.options.every(
      (o, i) => o.id === item.question.options[i].id && o.text === item.question.options[i].text,
    )
  for (const id of [...answer.selectedIds].sort()) {
    const { item: current, controls } = parse(root)
    if (
      document.hidden ||
      !sameQuestion(current) ||
      current.selected.join() !== expected.join() ||
      (current.skip && current.skip !== '已有作答')
    )
      return '页面或作答已变化，请核对'
    const control = controls.find((c) => c.option.id === id)
    if (!control?.target || control.disabled) return '选项不可用'
    control.target.click()
    expected.push(id)
    await new Promise((resolve) => setTimeout(resolve, 120))
    const after = parse(root).item
    if (!sameQuestion(after) || after.selected.join() !== expected.join())
      return '勾选结果不符，请手动核对'
  }
  return 'ok'
}

if ((chaoxing || demo) && window.practiceVersion !== chrome.runtime.getManifest().version) {
  window.practiceVersion = chrome.runtime.getManifest().version
  window.scanPractice = async () => {
    await waitForLayout()
    prepareFont()
    const frames = [...document.querySelectorAll<HTMLIFrameElement>('iframe[src]')].flatMap((frame) => {
      try {
        return [new URL(frame.src).origin]
      } catch {
        return []
      }
    })
    return {
      path: location.origin + location.pathname,
      frames,
      items: roots().map((root) => parse(root).item),
    }
  }
  chrome.runtime.onMessage.addListener((msg: Command, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !['apply', 'locate'].includes(msg.type)) return
    handle(msg).then(reply, () => reply('页面操作失败，请核对'))
    return true
  })
}
