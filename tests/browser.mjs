import assert from 'node:assert/strict'
import path from 'node:path'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createGateway } from '../gateway/server.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.resolve('.playwright')
const { chromium } = await import('playwright')
import { solve } from '../gateway/providers.mjs'
let calls = 0
const server = createGateway({ DEEPSEEK_API_KEY: 'mock' }, 'demo-token', async (provider, q, signal) => {
  if (provider.demo) return solve(provider, q, signal)
  calls++
  assert.deepEqual(Object.keys(q).sort(), ['kind', 'options', 'stem'])
  return solve(provider, q, signal, async () =>
    Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({ status: 'answered', selectedIds: ['B'], explanation: '测试解析' }),
          },
        },
      ],
    }),
  )
})
server.listen(17863, '127.0.0.1')
await once(server, 'listening')
const dir = path.resolve('dist')
let context
try {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
  })
  context.setDefaultTimeout(7000)
  const tab = context.pages()[0]
  await tab.goto('http://127.0.0.1:17863/practice')
  const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
  const id = new URL(worker.url()).host
  assert.equal(id, 'pgmcmbnojabhcohkgjdkmndhobbmadoj')
  async function openPanel() {
    const page = await context.newPage()
    page.on('pageerror', (e) => console.error(e))
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error(msg.text())
    })
    await tab.bringToFront()
    await page.setViewportSize({ width: 380, height: 860 })
    await page.goto('chrome-extension://' + id + '/panel.html')
    return page
  }
  let panel = await openPanel()
  const click = async (name) => panel.getByRole('button', { name, exact: true }).click()
  const wait = async (text) => panel.getByText(text, { exact: true }).first().waitFor()
  const frame = tab.frameLocator('iframe')
  const checked = () =>
    frame.locator('input:checked').evaluateAll((nodes) => nodes.map((n) => n.parentElement.innerText))
  await panel.getByPlaceholder('粘贴配对码').fill('demo-token')
  await click('连接')
  await wait('服务已连接　⚙')
  await panel.getByLabel('答题模型').selectOption('demo')
  await click('扫描本页')
  await wait('已有作答')
  await wait('含图片、公式或媒体')
  assert.equal(await panel.locator('article').count(), 5)
  await click('开始答题 · 3 题')
  await wait('本批已处理')
  assert.deepEqual(await checked(), ['正确'])
  assert.equal(await panel.getByText('已建议', { exact: true }).count(), 3)
  console.log('扫描、跳过、仅建议通过')
  await click('重新扫描')
  await click('自动勾选')
  await click('开始答题 · 3 题')
  await wait('本批已处理')
  assert.deepEqual(await checked(), ['北京', '2', '5', '正确', '正确'])
  assert.equal(await panel.getByText('已勾选', { exact: true }).count(), 3)
  if (process.env.SCREENSHOT) await panel.screenshot({ path: process.env.SCREENSHOT })
  console.log('跨文档回填与读回通过')
  await tab.reload()
  await click('扫描本页')
  await wait('已有作答')
  await click('开始答题 · 3 题')
  await click('停止')
  await wait('重试失败题')
  assert.deepEqual(await checked(), ['正确'])
  await click('重试失败题')
  await wait('停止')
  await panel.close()
  panel = await openPanel()
  await wait('恢复任务')
  await frame
    .locator('.TiMu')
    .nth(0)
    .locator('ul')
    .evaluate((ul) => ul.append(ul.firstElementChild))
  await frame.locator('input[type=checkbox]').nth(1).check()
  await click('恢复任务')
  await wait('本批已处理')
  assert.deepEqual(await checked(), ['4', '正确', '正确'])
  assert.equal(await panel.getByText('需检查', { exact: true }).count(), 2)
  console.log('停止、重试、关闭后恢复、重排与手动修改保护通过')
  await context.route('https://**/*', (route) => {
    const host = new URL(route.request().url()).hostname
    const pages = {
      'i.chaoxing.com': '<iframe src="https://mooc1.chaoxing.com/mycourse/studentstudy"></iframe>',
      'mooc1.chaoxing.com':
        '<iframe src="https://mooc2-ans.chaoxing.com/work/doHomeWorkNew?private=hidden"></iframe>',
      'mooc2-ans.chaoxing.com': `<div class="TiMu"><input type="hidden" id="answertype9" value="0">
        <div class="Zy_TItle"><div class="clearfix">1 + 1 = ?</div></div>
        <ul><li aria-checked="false"><label class="before">A</label><span class="after">1</span></li>
        <li aria-checked="false"><label class="before">B</label><span class="after">2</span></li></ul></div>
        <script>document.querySelectorAll('li').forEach(el=>el.onclick=()=>el.setAttribute('aria-checked','true'))</script>`,
    }
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: pages[host] || '' })
  })
  await tab.goto('https://i.chaoxing.com/base')
  await click('扫描本页')
  await wait('1 + 1 = ?')
  await panel.getByLabel('答题模型').selectOption('deepseek')
  await click('开始答题 · 1 题')
  await wait('已勾选')
  const inner = tab.frameLocator('iframe').frameLocator('iframe')
  assert.equal(await inner.locator('li').nth(1).getAttribute('aria-checked'), 'true')
  assert.ok(!(await panel.locator('details').textContent()).includes('private'))
  await inner
    .locator('li')
    .nth(1)
    .evaluate((el) => el.setAttribute('aria-checked', 'false'))
  await click('重新扫描')
  await click('开始答题 · 1 题')
  await wait('已勾选')
  assert.equal(calls, 1)
  console.log('模拟超星跨子域双层 iframe、ARIA 控件与结果复用通过')
  const font = await readFile(new URL('./number-glyphs.ttf', import.meta.url), 'base64')
  await inner.locator('body').evaluate((body, data) => {
    const style = document.createElement('style')
    style.id = 'cxSecretStyle'
    style.textContent = `@font-face{font-family:font-cxsecret;src:url("data:application/font-ttf;base64,${data}")} .font-cxsecret{font-family:font-cxsecret!important}`
    document.head.append(style)
    body.innerHTML = `<div class="TiMu"><div class="Zy_TItle"><div class="clearfix">【单选题】幌字旁边的<span class="font-cxsecret">幌加帧</span>等于几？</div></div>
      <ul><li aria-checked="false"><span class="after font-cxsecret">帧</span></li>
      <li aria-checked="false" class="font-cxsecret"><span class="after">幔</span></li></ul></div>`
    body
      .querySelectorAll('li')
      .forEach((el) => (el.onclick = () => el.setAttribute('aria-checked', 'true')))
  }, font)
  await click('重新扫描')
  await wait('【单选题】幌字旁边的一加二等于几？')
  await wait('二')
  await wait('三')
  await click('开始答题 · 1 题')
  await wait('已勾选')
  assert.equal(await inner.locator('.after').last().textContent(), '幔')
  assert.equal(await inner.locator('li').nth(1).getAttribute('aria-checked'), 'true')
  await inner
    .locator('.after')
    .first()
    .evaluate((el) => (el.textContent = '噢'))
  await click('重新扫描')
  await wait('字体未完整识别，请刷新后重扫')
  assert.equal(await panel.getByRole('button', { name: '开始答题' }).isDisabled(), true)
  console.log('自定义字体、明文混排、选项还原、回填复核及未知字形拦截通过')
  await inner.locator('body').evaluate((body) => {
    const markup = (number, href, extra = '') => `
      <div class="TiMu"><div class="Zy_TItle">【单选题】第${number}题</div><ul>
      <li role="radio" aria-label="B 第一项选择" aria-checked="false"><label class="before">A</label>
        <a href="javascript:void(0);" class="after">第一项</a></li>
      <li role="radio" aria-label="A 第二项选择" aria-checked="false" ${extra}><label class="before">B</label>
        <a href="${href}" class="after"><span>第二项</span></a></li></ul></div>`
    body.innerHTML = markup(1, 'javascript:void(0);') + markup(2, '/elsewhere') +
      markup(3, 'javascript:void(0);', 'aria-disabled="true"') + markup(4, 'javascript:alert(1)')
    for (const link of body.querySelectorAll('a')) {
      link.onclick = (event) => {
        event.preventDefault()
        link.parentElement.setAttribute('aria-checked', 'true')
      }
    }
  })
  await click('重新扫描')
  await wait('选项不可操作')
  assert.equal(await panel.getByText('选项不可操作',{exact:true}).count(),3)
  await click('开始答题 · 1 题')
  await wait('已勾选')
  assert.deepEqual(await inner.locator('[aria-checked=true]').allTextContents().then(items=>items.map(t=>t.replace(/\s/g,''))), ['B第二项'])
  console.log('超星链接式选项、乱序标签、禁用选项、跳转与脚本链接保护通过')
  await context.route('https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork*', route => {
    const questions = Array.from({length: 50}, (_, i) => {
      const multiple = i >= 41
      const role = multiple ? 'checkbox' : 'radio'
      const options = ['第一项','第二项','第三项'].map((text, n) =>
        `<div class="answerBg" role="${role}" aria-checked="false">
          <span class="${i===0 && n===0 ? 'check_answer_dx' : ''}">${'ABC'[n]}</span>
          <div class="answer_p">${text}</div>
        </div>`).join('')
      return `<div class="questionLi">
        <input type="hidden" id="answertypeFake${i}" value="2">
        <input type="hidden" id="answertype${i}" name="type${i}" value="${multiple?1:0}">
        <div class="splitS-left"><h3 class="mark_name">样题 ${i+1}</h3></div>
        ${options}</div>`
    })
    return route.fulfill({contentType:'text/html; charset=utf-8', body:questions.join('') +
      `<script>document.querySelectorAll('.answer_p').forEach(el=>el.onclick=()=>el.parentElement.setAttribute('aria-checked','true'))</script>`})
  })
  await tab.goto('https://mooc1.chaoxing.com/mooc-ans/mooc2/work/dowork?test=1')
  await click('扫描本页')
  await wait('开始答题 · 49 题')
  assert.equal(await panel.locator('article small').filter({hasText:'单选'}).count(),41)
  assert.equal(await panel.locator('article small').filter({hasText:'多选'}).count(),9)
  await wait('已有作答')
  await tab.locator('.questionLi').evaluateAll(nodes=>nodes.slice(2,49).forEach(n=>n.remove()))
  await click('重新扫描')
  await click('开始答题 · 2 题')
  await wait('本批已处理')
  assert.deepEqual(await tab.locator('[aria-checked=true] .answer_p').allTextContents(),['第二项','第二项'])
  console.log('独立作业识别 41 单选、9 多选，保护已有答案并核对两种控件回填通过')
} catch (error) {
  for (const p of context?.pages() || [])
    if (p.url().startsWith('chrome-extension:'))
      console.log((await p.locator('body').innerText()).slice(0, 800))
  throw error
} finally {
  await context?.close()
  server.close()
}
