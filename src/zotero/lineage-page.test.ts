import { JSDOM } from 'jsdom'
import { describe, expect, it, vi } from 'vitest'

const openManagerWindowMock = vi.fn(() => true)
vi.mock('./manager-window', () => ({
  openManagerWindow: (...args: unknown[]) => openManagerWindowMock(...args),
}))

import { initializeLineagePage } from './lineage-page'
import type { LineageWindow } from './lineage-window'
import type { ZoteroLike } from './runtime'

function setupLineageDom(hasSavedKey = false, options?: {
  winntTitlebar?: boolean
  initialPrefs?: Record<string, unknown>
  mockCanvas?: boolean
}) {
  openManagerWindowMock.mockClear()
  const dom = new JSDOM('<!doctype html><html><head><title>沿波讨源</title></head><body class="jdx-lineage"></body></html>', {
    url: 'https://lineage.test/',
  })
  const win = dom.window as unknown as LineageWindow & Record<string, unknown>
  const nativeControls = {
    minimize: vi.fn(),
    maximize: vi.fn(),
    restore: vi.fn(),
    close: vi.fn(),
  }
  if (options?.winntTitlebar) {
    win.Services = { appinfo: { OS: 'WINNT', version: '10.0.2' }, sysinfo: { getProperty: () => '26200' } }
    win.minimize = nativeControls.minimize
    win.maximize = nativeControls.maximize
    win.restore = nativeControls.restore
    win.close = nativeControls.close
    win.windowState = 3
    win.STATE_MAXIMIZED = 1
  }
  const drawnTexts: string[] = []
  if (options?.mockCanvas) {
    const mockCtx = {
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      setLineDash: vi.fn(),
      measureText: vi.fn((t: string) => ({ width: t.length * 6.5 })),
      fillText: vi.fn((text: string) => { drawnTexts.push(text) }),
    }
    if (typeof (globalThis as Record<string, unknown>).Path2D === 'undefined') {
      ;(globalThis as Record<string, unknown>).Path2D = class {
        moveTo() {}
        lineTo() {}
        bezierCurveTo() {}
      }
    }
    vi.spyOn(dom.window.HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D)
    vi.spyOn(dom.window.HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 900, bottom: 560, width: 900, height: 560, toJSON: () => ({}),
    } as DOMRect)
  }
  let keyCount = hasSavedKey ? 1 : 0
  const prefStore = new Map<string, unknown>(Object.entries(options?.initialPrefs ?? {}))
  const logins = {
    countLogins: vi.fn(() => keyCount),
    findLogins: vi.fn(() => []),
  }
  const host = {
    Prefs: {
      get: vi.fn((key: string) => prefStore.get(key)),
      set: vi.fn((key: string, value: unknown) => { prefStore.set(key, value) }),
    },
    getMainWindow: () => ({ Services: { logins } }),
  } as unknown as ZoteroLike
  win.JadenseLineage = { zotero: host, itemIDs: [] }
  const cleanup = initializeLineagePage(win)
  return {
    dom,
    win,
    doc: dom.window.document,
    logins,
    prefStore,
    nativeControls,
    drawnTexts,
    setKeyCount: (next: number) => { keyCount = next },
    cleanup,
  }
}

describe('Citation Lineage modern filters and OpenAlex settings handoff', () => {
  it('replaces inline <details> OpenAlex form with a Settings deep-link and count-only key indicator', () => {
    const { dom, win, doc, logins, setKeyCount, cleanup } = setupLineageDom(false)
    expect(doc.querySelector('details')).toBeNull()
    expect(doc.querySelector('input[type="password"]')).toBeNull()
    expect(logins.findLogins).not.toHaveBeenCalled()

    const settingsBtn = doc.querySelector<HTMLButtonElement>('[data-lineage-settings]')!
    expect(settingsBtn).not.toBeNull()
    expect(settingsBtn.dataset.keyConfigured).toBe('false')

    setKeyCount(1)
    win.dispatchEvent(new dom.window.Event('focus'))
    expect(settingsBtn.dataset.keyConfigured).toBe('true')
    expect(logins.findLogins).not.toHaveBeenCalled()

    settingsBtn.click()
    expect(openManagerWindowMock).toHaveBeenCalledWith(expect.objectContaining({
      section: 'settings-features',
      featureGroup: 'lineage',
    }))

    cleanup?.()
    dom.window.close()
  })

  it('opens modern filter popover, updates active chips and counts, and closes cleanly on Escape', () => {
    const { dom, doc, cleanup } = setupLineageDom(false)
    const demoBtn = doc.querySelector<HTMLButtonElement>('[data-lineage-demo]')!
    const trigger = doc.querySelector<HTMLButtonElement>('[data-lineage-filter-trigger]')!
    const popover = doc.querySelector<HTMLElement>('[data-lineage-filter-popover]')!
    const activeBar = doc.querySelector<HTMLElement>('[data-lineage-active-filters]')!
    const count = doc.querySelector<HTMLElement>('[data-lineage-count]')!

    demoBtn.click()
    expect(count.textContent).toMatch(/^120\b/)
    expect(activeBar.hidden).toBe(true)
    expect(popover.hidden).toBe(true)

    // Open filter popover
    trigger.click()
    expect(popover.hidden).toBe(false)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    // Apply citation preset >= 100 and year preset 3y
    popover.querySelector<HTMLButtonElement>('[data-lineage-citation-preset="100"]')!.click()
    popover.querySelector<HTMLButtonElement>('[data-lineage-year-preset="3y"]')!.click()
    popover.querySelector<HTMLButtonElement>('[data-lineage-similar]')!.click()

    expect(activeBar.hidden).toBe(false)
    const chips = Array.from(activeBar.querySelectorAll<HTMLButtonElement>('[data-lineage-filter-chip]'))
    expect(chips.map(c => c.dataset.lineageFilterChip)).toEqual(['year', 'citationFloor', 'similar'])
    expect(trigger.dataset.active).toBe('true')
    expect(trigger.querySelector('.jdx-lineage-filter-badge')?.textContent).toBe('3')

    const filteredTotal = Number(count.textContent?.match(/^(\d+)/)?.[1] ?? -1)
    expect(filteredTotal).toBeGreaterThan(0)
    expect(filteredTotal).toBeLessThan(120)

    // Remove only the year chip
    activeBar.querySelector<HTMLButtonElement>('[data-lineage-filter-chip="year"]')!.click()
    expect(Array.from(activeBar.querySelectorAll<HTMLButtonElement>('[data-lineage-filter-chip]')).map(c => c.dataset.lineageFilterChip))
      .toEqual(['citationFloor', 'similar'])

    // Switch library status to In library -> 0 matches in demo -> clear all restores 120
    popover.querySelector<HTMLButtonElement>('[data-lineage-library-choice="in"]')!.click()
    expect(count.textContent).toMatch(/^0\b/)
    activeBar.querySelector<HTMLButtonElement>('[data-lineage-clear-filters]')!.click()
    expect(count.textContent).toMatch(/^120\b/)
    expect(activeBar.hidden).toBe(true)

    // Escape closes popover and restores focus to trigger
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(popover.hidden).toBe(true)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(doc.activeElement).toBe(trigger)

    cleanup?.()
    dom.window.close()
  })

  it('merges integrated customtitlebar controls on Windows and hides them on unsupported hosts', () => {
    const plain = setupLineageDom(false)
    expect(plain.doc.documentElement.getAttribute('customtitlebar')).toBeNull()
    expect(plain.doc.getElementById('jadense-window-controls')?.hidden).toBe(true)
    plain.cleanup?.()
    plain.dom.window.close()

    const winHost = setupLineageDom(false, { winntTitlebar: true })
    expect(winHost.doc.documentElement.getAttribute('customtitlebar')).toBe('true')
    const controls = winHost.doc.getElementById('jadense-window-controls')!
    expect(controls.hidden).toBe(false)
    winHost.doc.getElementById('jadense-window-minimize')!.click()
    winHost.doc.getElementById('jadense-window-maximize')!.click()
    winHost.doc.getElementById('jadense-window-close')!.click()
    expect(winHost.nativeControls.minimize).toHaveBeenCalledOnce()
    expect(winHost.nativeControls.maximize).toHaveBeenCalledOnce()
    expect(winHost.nativeControls.close).toHaveBeenCalledOnce()
    winHost.cleanup?.()
    winHost.dom.window.close()
  })

  it('supports collapsing, resizing, and persisting the inspector sidebar width', () => {
    const first = setupLineageDom(false)
    const main = first.doc.querySelector<HTMLElement>('main.jdx-lineage-workspace')!
    const inspector = first.doc.getElementById('lineage-inspector')!
    const splitter = first.doc.querySelector<HTMLElement>('[data-lineage-splitter]')!
    const toggle = first.doc.querySelector<HTMLButtonElement>('[data-lineage-inspector-toggle]')!

    expect(inspector.hidden).toBe(false)
    expect(splitter.hidden).toBe(false)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(main.style.getPropertyValue('--jdx-lineage-inspector-width')).toBe('300px')

    // Keyboard resize widens and narrows sidebar and persists width
    splitter.dispatchEvent(new first.dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    expect(main.style.getPropertyValue('--jdx-lineage-inspector-width')).toBe('320px')
    expect(first.prefStore.get('extensions.jadense-in-zotero.lineage.inspectorWidth')).toBe('320')

    // Collapse hides both inspector and splitter and persists preference
    toggle.click()
    expect(inspector.hidden).toBe(true)
    expect(splitter.hidden).toBe(true)
    expect(main.dataset.inspectorCollapsed).toBe('true')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(first.prefStore.get('extensions.jadense-in-zotero.lineage.inspectorCollapsed')).toBe('true')

    const savedPrefs = Object.fromEntries(first.prefStore)
    first.cleanup?.()
    first.dom.window.close()

    // Reopening restores saved width and collapsed state
    const restored = setupLineageDom(false, { initialPrefs: savedPrefs })
    expect(restored.doc.getElementById('lineage-inspector')!.hidden).toBe(true)
    expect(restored.doc.querySelector<HTMLElement>('main.jdx-lineage-workspace')!.style.getPropertyValue('--jdx-lineage-inspector-width')).toBe('320px')
    restored.cleanup?.()
    restored.dom.window.close()
  })

  it('uses responsive Gecko line-mode wheel zoom and renders hover-only paper titles in Time River', async () => {
    const { dom, doc, drawnTexts, cleanup } = setupLineageDom(false, { mockCanvas: true })
    const demoBtn = doc.querySelector<HTMLButtonElement>('[data-lineage-demo]')!
    const timelineTab = doc.querySelector<HTMLButtonElement>('[data-lineage-view="timeline"]')!
    const canvas = doc.querySelector<HTMLCanvasElement>('[data-lineage-canvas]')!
    const zoomFitBtn = doc.querySelector<HTMLButtonElement>('.jdx-lineage-zoom-dock button:nth-child(2)')!
    const hoverCard = doc.querySelector<HTMLElement>('.jdx-lineage-hover-card')!

    demoBtn.click()
    timelineTab.click()
    await new Promise(resolve => setTimeout(resolve, 60))

    // No persistent paper title boxes should be painted onto the canvas
    expect(drawnTexts.some(text => text.includes('· 16'))).toBe(false)
    expect(hoverCard.hidden).toBe(true)

    const beforePct = Number(zoomFitBtn.textContent?.replace('%', '') || '0')
    expect(beforePct).toBeGreaterThan(0)

    // Single Gecko mouse wheel notch (DOM_DELTA_LINE = 1, deltaY = -3) must zoom responsively (>= +25%)
    canvas.dispatchEvent(new dom.window.WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaMode: 1,
      deltaY: -3,
      clientX: 450,
      clientY: 280,
    }))
    const afterPct = Number(zoomFitBtn.textContent?.replace('%', '') || '0')
    expect(afterPct).toBeGreaterThanOrEqual(Math.round(beforePct * 1.25))

    // Keyboard arrow focus surfaces the hover title card cleanly without persistent clutter
    canvas.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(hoverCard.hidden).toBe(false)
    expect(hoverCard.querySelector('.jdx-lineage-hover-title')?.textContent?.trim().length).toBeGreaterThan(0)

    cleanup?.()
    vi.restoreAllMocks()
    dom.window.close()
  })
})
