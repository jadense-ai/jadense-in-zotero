/** 真实 bundle + 合成 host 的状态 UI 回归；不代表原生 Zotero 或真实 OCR 验收。
 * 先 build 并运行 preview:research；参数：预览 URL、Playwright 模块文件、Chromium 可执行文件。
 * 依赖使用本机验收工具，不增加插件运行时依赖；截图输出 build/status-ui/。
 */
/* global window, getComputedStyle */
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
const origin = process.argv[2] || 'http://127.0.0.1:18750'
const { chromium } = await import(process.argv[3] ? pathToFileURL(process.argv[3]).href : 'playwright')
const browser = await chromium.launch({ headless: true, ...(process.argv[4] ? { executablePath: process.argv[4] } : {}) })
const output = new URL('../build/status-ui/', import.meta.url)
await mkdir(output, { recursive: true })
const page = await browser.newPage({ viewport: { width: 1060, height: 900 } })
const failures = []
page.on('pageerror', error => failures.push(error.message))
const state = kind => page.locator(`.jdx-runtime-status[data-state="${kind}"]`)
async function open(fixture, language = 'zh-CN') {
  await page.goto(`${origin}/manager.xhtml?section=settings-ocr&ocr-fixture=${fixture}&ui-language=${language}`)
  const dismiss = page.getByRole('button', { name: /稍后再说|Not now/ })
  if (await dismiss.count()) await dismiss.click()
}
async function capture(name) {
  await page.screenshot({ path: new URL(`${name}.png`, output).pathname.replace(/^\/(\w:)/, '$1') })
}
try {
  await open('ready')
  await state('ready').waitFor()
  assert.equal(await page.locator('.jdx-ocr-settings [role="status"]').count(), 2)
  assert.equal(await page.locator('[data-ocr-action="install"]').isVisible(), false)
  assert.equal(await page.locator('[data-ocr-action="check"]').isVisible(), true)
  assert.equal(await page.locator('[data-ocr-action="repair"]').isVisible(), true)
  assert.equal(await page.locator('.jdx-ocr-settings details').getAttribute('open'), null)
  await page.locator('[data-ocr-action="check"]').click()
  await state('ready').waitFor()
  assert.equal(await page.locator('.jdx-runtime-status progress').isVisible(), false)
  assert.doesNotMatch(await page.locator('.jdx-ocr-settings').innerText(), /自动准备：|无需再次验证/)
  assert.equal(await page.locator('.jdx-runtime-status [role="status"]').getAttribute('aria-atomic'), 'true')
  await capture('ready-light')
  const source = page.locator('[data-ocr-setting="model-source"]')
  await source.getByRole('button').click()
  await page.getByRole('option', { name: /HF-Mirror/ }).click()
  assert.match(await page.locator('.jdx-ocr-section').nth(1).innerText(), /下载源已保存/)
  assert.equal(await state('ready').count(), 1)
  await page.evaluate(() => { const original = window.Zotero.Prefs.set; window.Zotero.Prefs.set = (key, ...args) => { if (key.endsWith('ocrModelSource')) throw new Error('Synthetic save failure'); return original(key, ...args) } })
  await source.getByRole('button').click()
  await page.getByRole('option', { name: /ModelScope/ }).click()
  assert.match(await page.locator('.jdx-ocr-section').nth(1).innerText(), /下载源保存失败/)
  assert.equal(await state('ready').count(), 1)
  await page.evaluate(() => window.Zotero.Prefs.set('extensions.jadenseInZotero.theme', 'dark', true))
  // 合成 Prefs 不派发原生 observer；重新打开验证已保存主题。
  await open('ready')
  await state('ready').waitFor()
  await page.waitForSelector('html[data-theme="dark"]')
  await page.setViewportSize({ width: 760, height: 620 })
  await capture('ready-dark-narrow')
  assert.equal(await page.locator('.jdx-ocr-settings').evaluate(e => e.scrollWidth <= e.clientWidth + 1), true)
  await page.locator('[data-ocr-action="repair"]').click()
  await state('working').waitFor()
  assert.equal(await state('ready').count(), 0)
  assert.equal(await page.locator('[data-ocr-action="repair"]').isDisabled(), true)
  await state('ready').waitFor({ timeout: 15000 })

  await open('missing')
  await state('missing').waitFor()
  await page.locator('[data-ocr-action="install"]').click()
  await state('working').waitFor()
  assert.equal(await page.locator('.jdx-runtime-status progress').isVisible(), true)
  assert.equal(await page.locator('[data-ocr-action="install"]').isDisabled(), true)
  await capture('working')
  await state('ready').waitFor({ timeout: 15000 })

  await open('failure', 'en-US')
  await state('missing').waitFor()
  await page.locator('[data-ocr-action="install"]').click()
  await state('error').waitFor()
  assert.equal(await page.locator('[data-ocr-action="install"]').isEnabled(), true)
  assert.equal(await page.locator('.jdx-runtime-status progress').isVisible(), false)
  await capture('failure-english')
  await page.locator('[data-ocr-action="install"]').click()
  await state('working').waitFor()
  await state('error').waitFor()

  await open('read-failure')
  await state('error').waitFor()
  assert.equal(await page.locator('[data-ocr-action="install"]').innerText(), '重新读取状态')
  await page.evaluate(() => { window.__setupCalls = 0; const original = window.ChromeUtils.importESModule; window.ChromeUtils.importESModule = (...args) => { const module = original(...args), call = module.Subprocess.call; module.Subprocess.call = options => { if (!options.arguments.includes('-CheckOnly') && !options.arguments.includes('--check')) window.__setupCalls++; return call(options) }; return module } })
  await page.locator('[data-ocr-action="install"]').click()
  await state('error').waitFor()
  assert.equal(await page.evaluate(() => window.__setupCalls), 0)

  // 原生 Preferences 的实际 CSS 与同一 OCR DOM，限于浏览器样式兼容性验证。
  const markup = await page.locator('.jdx-ocr-settings').evaluate(e => e.outerHTML)
  const css = (await readFile(new URL('../content/preferences.css', import.meta.url), 'utf8')).replaceAll(/@import[^;]+;/g, '')
  const shared = await readFile(new URL('../content/status.css', import.meta.url), 'utf8')
  await page.setContent(`<style>${shared}\n${css}</style><div id="jadense-in-zotero-preferences-pane" data-theme="dark">${markup}</div>`)
  assert.equal(await page.locator('.jdx-runtime-status').evaluate(e => getComputedStyle(e).borderLeftWidth), '3px')
  assert.equal(await page.locator('.jdx-ocr-settings').evaluate(e => e.scrollWidth <= e.clientWidth + 1), true)
  await capture('preferences-css-dark')
  assert.deepEqual(failures, [])
  console.log('PASS: ready, source feedback, setup, retry, read-only retry, light/dark, narrow, English, preferences CSS; screenshots in build/status-ui')
} finally { await browser.close() }
