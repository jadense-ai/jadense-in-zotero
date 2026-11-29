// @vitest-environment jsdom
/** 真实页面状态回归：活动任务结束保留详情，初次进入的零入选记录仍使用今日首页。 */
import { afterEach, expect, it, vi } from 'vitest'
import { defaultProfile } from './model'
import { makeDemo } from './demo'
const mocks = vi.hoisted(() => ({ runtime: {} as Record<string, unknown> }))
vi.mock('./runtime', () => ({ tracking: () => mocks.runtime }))
vi.mock('./settings', () => ({ mountRadarSettings: () => undefined, radarSetupIssue: () => '' }))
vi.mock('@/zotero/jadense-mode-state', () => ({ modeEnabled: () => true }))
vi.mock('@/zotero/ui-preferences', () => ({ uiText: (text: string) => text, getUiLocale: () => 'zh-CN' }))
import { mountTracking } from './ui'

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks() })
it('记录不可用时保留顶栏返回，后台更新不夺回首页', async () => {
  const run = { ...makeDemo(), status: 'running' as const }
  const state = { profile: { ...defaultProfile(), keywords: ['research'] }, runs: [run], imports: {} }
  let render!: () => void
  const stop = vi.fn()
  Object.assign(mocks.runtime, { stop, store: { state }, ready: Promise.resolve(), startScheduler: vi.fn(), subscribe: (callback: () => void) => { render = callback; return () => undefined } })
  const section = document.createElement('section'); document.body.append(section)
  const dispose = mountTracking({ host: {}, document, registerPage: () => ({ section }) } as never)
  try {
    await Promise.resolve()
    section.querySelector<HTMLButtonElement>('.discovery-history button')!.click()
    state.runs = []; render()
    expect(section.querySelector('.lt-status')!.textContent).toContain('这次发现暂不可用')
    section.querySelector<HTMLButtonElement>('.lt-discovery-header [aria-label="返回发现首页"]')!.click()
    state.runs = [run]; render()
    expect(section.querySelector('.discovery-home')).toBeTruthy()
    expect(section.querySelector('.lt-grid')).toBeNull()
    expect(stop).not.toHaveBeenCalled()
  } finally { dispose() }
})
it('不在今日零入选首页残留已结束运行条；历史及返回今日正常', async () => {
  const run = { ...makeDemo(), started: new Date().toISOString(), status: 'complete' as const, candidates: [] }
  const state = { profile: { ...defaultProfile(), keywords: ['research'] }, runs: [run], imports: {} }
  let render!: () => void
  Object.assign(mocks.runtime, { store: { state }, ready: Promise.resolve(), startScheduler: vi.fn(), subscribe: (callback: () => void) => { render = callback; return () => undefined } })
  const section = document.createElement('section'); document.body.append(section)
  const dispose = mountTracking({ host: {}, document, registerPage: () => ({ section }) } as never)
  try {
    await Promise.resolve()
    expect(section.querySelector<HTMLElement>('.discovery-home')!.hidden).toBe(false)
    expect(section.querySelector('.discovery-status')).toBeNull()
    const viewport=section.querySelector('.lt-scroll')!,content=section.querySelector('.lt-discovery-content')!
    expect(viewport.firstElementChild).toBe(content)
    expect(content.contains(section.querySelector('.discovery-home'))).toBe(true)
    expect(section.querySelector('.discovery-history button svg path')!.getAttribute('transform')).toBe('rotate(-90 8 8)')
    section.querySelector<HTMLButtonElement>('.discovery-history button')!.click()
    expect(section.querySelector('.discovery-status')).toBeNull()
    expect(section.querySelector('.lt-list')).toBeTruthy()
    const back = section.querySelector<HTMLButtonElement>('.lt-discovery-header [aria-label="返回发现首页"]')!
    expect(back.textContent).toBe('')
    expect(back.title).toBe('返回发现首页')
    expect(section.querySelector('.lt-list-head')).toBeNull()
    expect(section.querySelector('.lt-batch-actions')).toBeNull()
    expect(section.querySelector('.lt-list input[type=checkbox]')).toBeNull()
    back.click(); render()
    expect(back.hidden).toBe(true)
    expect(section.querySelector('.discovery-status')).toBeNull()
  } finally { dispose() }
})

it.each(['complete', 'partial', 'failed', 'stopped'] as const)('跨日运行以 %s 结束后保留任务详情，主动返回才显示首页', async status => {
  const run = { ...makeDemo(), started: '2020-01-01T00:00:00Z', status: 'running' as const, candidates: [] }
  const state = { profile: { ...defaultProfile(), keywords: ['research'] }, runs: [run as ReturnType<typeof makeDemo>], imports: {} }
  let render!: () => void
  Object.assign(mocks.runtime, { store: { state }, ready: Promise.resolve(), startScheduler: vi.fn(), subscribe: (callback: () => void) => { render = callback; return () => undefined } })
  const section = document.createElement('section'); document.body.append(section)
  const dispose = mountTracking({ host: {}, document, registerPage: () => ({ section }) } as never)
  try {
    await Promise.resolve()
    expect(section.querySelector('.discovery-home')).toBeTruthy()
    Array.from(section.querySelectorAll('button')).find(button => button.textContent === '继续查看进度')!.click()
    expect(section.querySelector('.discovery-home')).toBeNull()
    state.runs[0] = { ...run, status }
    render()
    expect(section.querySelector('.discovery-home')).toBeNull()
    expect(section.querySelector('.discovery-status')).toBeNull()
    expect(section.querySelector('.lt-list')).toBeTruthy()
    expect(section.querySelector('.lt-grid')).toBeNull()
    expect(section.querySelector('.lt-empty')!.textContent).toContain('暂无入选文献')
    const back = section.querySelector<HTMLButtonElement>('.lt-discovery-header [aria-label="返回发现首页"]')!
    expect(back.hidden).toBe(false)
    back.click()
    expect(section.querySelector<HTMLElement>('.discovery-home')!.hidden).toBe(false)
  } finally { dispose() }
})

it('从首页开始后零入选仍保留详情，后台新任务不夺回主动打开的历史', async () => {
  const run = { ...makeDemo(), id: 'new', started: new Date().toISOString(), status: 'running' as const, candidates: [] }
  const past = { ...run, id: 'past', started: '2020-01-01T00:00:00Z', status: 'complete' as const }
  const state = { profile: { ...defaultProfile(), keywords: ['research'] }, runs: [past as ReturnType<typeof makeDemo>], imports: {} }
  let render!: () => void
  const start = vi.fn(async (_source, onCreated) => { state.runs.unshift(run); onCreated(run.id); render() })
  Object.assign(mocks.runtime, { start, store: { state }, ready: Promise.resolve(), startScheduler: vi.fn(), subscribe: (callback: () => void) => { render = callback; return () => undefined } })
  const section = document.createElement('section'); document.body.append(section)
  const dispose = mountTracking({ host: {}, document, registerPage: () => ({ section }) } as never)
  try {
    await Promise.resolve()
    Array.from(section.querySelectorAll('button')).find(button => button.textContent === '开始发现')!.click()
    expect(start).toHaveBeenCalledOnce()
    state.runs[0] = { ...run, status: 'complete' }
    render()
    expect(section.querySelector('.discovery-home')).toBeNull()
    expect(section.querySelector('.discovery-status')).toBeNull()
    expect(section.querySelector('.lt-list')).toBeTruthy()
    section.querySelector<HTMLButtonElement>('.lt-discovery-header [aria-label="返回发现首页"]')!.click()
    section.querySelector<HTMLButtonElement>('[data-run-id="past"]')!.click()
    state.runs.unshift({ ...run, id: 'background' }); render()
    expect(section.querySelector('.lt-grid')).toBeNull()
    expect(section.querySelector('.discovery-status')).toBeNull()
    expect(section.querySelector<HTMLElement>('.discovery-result-notice')!.hidden).toBe(true)
    section.querySelector<HTMLButtonElement>('.lt-discovery-header [aria-label="返回发现首页"]')!.click()
    Array.from(section.querySelectorAll('button')).find(button => button.textContent === '继续查看进度')!.click()
    expect(section.querySelector<HTMLElement>('.lt-grid')!.hidden).toBe(false)
    expect(section.querySelector('.discovery-history')).toBeNull()
    expect(section.querySelector('.lt-list')).toBeNull()
  } finally { dispose() }
})
