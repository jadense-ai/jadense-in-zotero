// @vitest-environment jsdom
/** 今日选择、真实扫描和档案模式回归；不依赖模型、网络或用户 profile。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeDemo } from './demo'
import { defaultProfile, normalizeProfile } from './model'
import { todayRun, paperDate } from './presentation'
import { createScene, createWelcome } from './visuals'
import { renderCurrentPaper } from './current-paper'
import { createPaperCard } from './paper-card'
import { matchesKeywords } from './source-search'
import { decisionQuestions, jevQuestions } from './evaluation'
import { editProfile } from './dialog'
import type { TrackingRuntime } from './runtime'

HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')) }
afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); vi.useRealTimers() })
describe('discovery presentation', () => {
  it('settles the visible paper even if Gecko suspends the CSS timeline, and clears stale entries', () => {
    vi.useFakeTimers()
    const scene=createScene(document);scene.update('first',true,true);scene.update('second',true,true)
    vi.advanceTimersByTime(360)
    const sheet=scene.root.querySelector<SVGElement>('[data-paper-id]')!
    expect(sheet.dataset.paperId).toBe('second');expect(sheet.style.transform).toBe('translateY(0)')
    scene.update('third',true,true);scene.destroy();expect(vi.getTimerCount()).toBe(0)
  })
  it('restores active and today runs, keeps older runs in history and preserves year/month precision', () => {
    const old = { ...makeDemo(), status: 'complete' as const, started: '2026-10-13T09:00:00' }, today = { ...old, id: 'today', started: '2026-10-14T10:00:00' }
    expect(todayRun([old], new Date('2026-10-14T12:00:00'))).toBeUndefined()
    expect(todayRun([today, old], new Date('2026-10-14T12:00:00'))?.id).toBe('today')
    expect(todayRun([{ ...old, status: 'running' }, today], new Date('2026-10-14T12:00:00'))?.id).toBe(old.id)
    expect(paperDate({ ...makeDemo().candidates[0]?.paper, published: '2026-10-01', datePrecision: 'month', origins: [], dateKind: 'indexed' } as Parameters<typeof paperDate>[0])).toEqual({ label: '收录时间', value: '2026-10' })
  })
  it('only renders a paper for real current, changes it once and isolates welcome gradient ids', () => {
    const scene = createScene(document)
    expect(scene.root.querySelector('[data-paper-id]')).toBeNull()
    scene.update('first', true, true)
    const first = scene.root.querySelector('[data-paper-id]')
    scene.update('first', true, false)
    expect(scene.root.querySelector('[data-paper-id]')).toBe(first)
    scene.update('next', true, true)
    expect(scene.root.querySelectorAll('[data-paper-id]')).toHaveLength(1)
    expect(scene.root.querySelector('[data-entry="replace"]')).toBeTruthy()
    scene.update(undefined, false, false)
    expect(scene.root.querySelector('[data-paper-id]')).toBeNull()
    expect(createWelcome(document).querySelector('radialGradient')?.id).not.toBe(createWelcome(document).querySelector('radialGradient')?.id)
  })
  it('uses candidate decision and keeps optional reviews from reversing selection; preserves explicitly opened result details', async () => {
    const run = makeDemo(), root = document.createElement('section')
    const paper = { ...run.candidates[0]?.paper, id: 'paper', title: 'Example', authors: [], published: '2026-10' } as NonNullable<typeof run.candidates[0]>['paper']
    run.current = paper.id; run.profile.review = true; run.candidates = [{ paper, decision: 'accepted', review: 'failed', imports: [] }]
    renderCurrentPaper(document, root, run, () => {})
    expect(root.textContent).toContain('已入选'); expect(root.textContent).toContain('AI 评价未完成'); expect(root.querySelector('[data-section="abstract"]')).toBeNull()
    run.candidates[0].decision = 'pending'; run.status = 'stopped'; renderCurrentPaper(document, root, run, () => {})
    expect(root.textContent).toContain('未完成判断'); expect(root.textContent).not.toContain('未入选')
    const card = createPaperCard(document, paper.id, { original: () => {}, save: () => {} })
    document.body.append(card.root)
    card.update(run.candidates[0], run, false)
    expect(Array.from(card.root.querySelectorAll('details')).every(detail => !detail.open)).toBe(true)
    const detail=card.root.querySelector('details')!,read=card.root.querySelector<HTMLButtonElement>('[aria-label="阅读"]')!
    expect(detail.hidden).toBe(true);expect(card.root.querySelector<HTMLElement>('.lt-score')!.hidden).toBe(true)
    read.focus();read.click();card.update(run.candidates[0],run,false)
    expect(detail.open).toBe(true);expect(detail.hidden).toBe(false);expect(document.activeElement).toBe(read)
    expect(read.getAttribute('aria-expanded')).toBe('true');expect(card.root.textContent).toContain('AI 预评未完成')
    detail.querySelector('summary')!.focus();detail.open=false
    await vi.waitFor(()=>expect(detail.hidden).toBe(true))
    expect(read.getAttribute('aria-expanded')).toBe('false');expect(document.activeElement).toBe(read)
    card.destroy()
  })
  it('keeps single-paper save and PDF actions distinct, restores menu focus and reflects unavailable PDF/importing state', () => {
    const run=makeDemo(),paper={id:'paper',title:'A very long paper title',authors:[],published:'2026',abstract:'Evidence',origins:[],fullTexts:[]} as unknown as NonNullable<typeof run.candidates[0]>['paper']
    run.candidates=[{paper,decision:'accepted',review:'off',score:{value:8,source:'jev'},imports:[]}]
    const save=vi.fn(),original=vi.fn(),card=createPaperCard(document,paper.id,{save,original})
    document.body.append(card.root);card.update(run.candidates[0],run,false)
    const favorite=card.root.querySelector<HTMLButtonElement>('.lt-paper-save')!,toggle=card.root.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!
    const items=Array.from(card.root.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    expect(card.root.querySelector('.lt-item-source .lt-score')?.textContent).toBe('8/10')
    favorite.click();expect(save).toHaveBeenCalledWith(false)
    toggle.click();expect(document.activeElement).toBe(items[0]);expect(items[1].disabled).toBe(true)
    items[0].click();expect(original).toHaveBeenCalledOnce();expect(document.activeElement).toBe(toggle)
    paper.fullTexts=[{url:'https://example.org/paper.pdf',kind:'pdf',source:'arxiv'}]
    card.update(run.candidates[0],run,false);toggle.click()
    toggle.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));expect(document.activeElement).toBe(items[1])
    items[1].click();expect(save).toHaveBeenLastCalledWith(true)
    card.update(run.candidates[0],run,true);expect(favorite.disabled).toBe(true);expect(items[1].disabled).toBe(true)
    toggle.click();toggle.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))
    expect(toggle.getAttribute('aria-expanded')).toBe('false');expect(document.activeElement).toBe(toggle)
    expect(toggle.getAttribute('aria-label')).toContain(paper.title);card.destroy()
  })
})
describe('discovery profile modes', () => {
  it('shows mode help above the form, supports hover/focus/click and dismisses without changing the draft', () => {
    vi.useFakeTimers()
    const profile={...defaultProfile(),keywords:['science']},saveProfile=vi.fn()
    const runtime={host:{Prefs:{get:()=>false}},store:{state:{profile}},saveProfile} as unknown as TrackingRuntime
    const dispose=editProfile(document,runtime),dialog=document.querySelector('dialog')!
    const help=dialog.querySelector<HTMLButtonElement>('button[aria-label="交集模式说明"]')!
    expect(help).toBeTruthy()
    help.dispatchEvent(new MouseEvent('mouseenter'))
    vi.advanceTimersByTime(300)
    const card=dialog.querySelector<HTMLElement>('[role="tooltip"]')!
    expect(card.hidden).toBe(false);expect(card.parentElement).toBe(dialog)
    expect(card.textContent).toContain('每一个关键词');expect(help.getAttribute('aria-describedby')).toBe(card.id)
    help.dispatchEvent(new MouseEvent('mouseleave'));card.dispatchEvent(new MouseEvent('mouseenter'))
    vi.advanceTimersByTime(200);expect(card.hidden).toBe(false)
    card.dispatchEvent(new MouseEvent('mouseleave'));vi.advanceTimersByTime(200);expect(card.hidden).toBe(true)
    help.focus();expect(card.hidden).toBe(false)
    help.click();expect(card.hidden).toBe(false)
    help.click();expect(card.hidden).toBe(true)
    help.click();expect(card.hidden).toBe(false)
    const escape=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})
    help.dispatchEvent(escape);expect(escape.defaultPrevented).toBe(true);expect(card.hidden).toBe(true)
    expect(dialog.open).toBe(true);expect(document.activeElement).toBe(help)
    const any=dialog.querySelector<HTMLButtonElement>('button[aria-label="并集模式说明"]')!
    any.focus();expect(card.textContent).toContain('任意一个关键词')
    dialog.querySelector('input')!.dispatchEvent(new Event('pointerdown',{bubbles:true}))
    expect(card.hidden).toBe(true);expect(any.hasAttribute('aria-describedby')).toBe(false)
    help.dispatchEvent(new MouseEvent('mouseenter'));dispose();vi.runAllTimers()
    expect(vi.getTimerCount()).toBe(0);expect(document.querySelector('[role="tooltip"]')).toBeNull()
    expect(profile.searchMode).toBe('any');expect(saveProfile).not.toHaveBeenCalled()
  })
  it('ignores additive data and defaults legacy mode, matching phrases across title and abstract', () => {
    expect(defaultProfile().searchMode).toBe('any')
    for (const searchMode of [undefined, null, 'future', {}, 1, 'any']) {
      expect(normalizeProfile({ ...defaultProfile(), searchMode, extra: true }).searchMode).toBe('any')
    }
    expect(matchesKeywords({ title: 'Protein design', abstract: 'MACHINE   learning evidence' }, ['protein design', 'machine learning'], 'all')).toBe(true)
    expect(matchesKeywords({ title: 'Protein design', abstract: '' }, ['protein design', 'machine learning'], 'all')).toBe(false)
    expect(matchesKeywords({ title: 'Protein design', abstract: '' }, ['protein design', 'machine learning'], 'any')).toBe(true)
    expect(decisionQuestions('all').relevance.instructions).toContain('EVERY interest')
    expect(decisionQuestions('any')).toBe(jevQuestions)
  })
  it('keeps mode in the draft until real save and leaves the original untouched on cancel', async () => {
    const profile = { ...defaultProfile(), keywords: ['science'] }, saveProfile = vi.fn(async () => true)
    const runtime = { host: { Prefs: { get: () => false } }, store: { state: { profile } }, saveProfile } as unknown as TrackingRuntime
    editProfile(document, runtime)
    let dialog = document.querySelector('dialog')!
    const all = dialog.querySelector<HTMLInputElement>('[value="all"]')!
    expect(all.closest('label')?.textContent).toContain('交集模式')
    expect(dialog.querySelector('[value="any"]')?.closest('label')?.textContent).toContain('并集模式')
    expect(dialog.querySelector<HTMLInputElement>('[value="any"]')!.checked).toBe(true)
    all.checked = true; all.dispatchEvent(new Event('change'))
    Array.from(dialog.querySelectorAll('button')).find(node => node.textContent === '取消')!.click()
    expect(saveProfile).not.toHaveBeenCalled(); expect(profile.searchMode).toBe('any')
    editProfile(document, runtime); dialog = document.querySelector('dialog')!
    const mode = dialog.querySelector<HTMLInputElement>('[value="all"]')!; mode.checked = true; mode.dispatchEvent(new Event('change'))
    Array.from(dialog.querySelectorAll('button')).find(node => node.textContent === '保存档案')!.click()
    await vi.waitFor(() => expect(saveProfile).toHaveBeenCalledWith(expect.objectContaining({ searchMode: 'all', keywords: ['science'] })))
  })
})
