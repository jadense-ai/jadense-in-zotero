/** 两处配置宿主共享文献解析偏好；覆盖默认值、保存、跨窗口同步与读写故障。 */
import { JSDOM } from 'jsdom'
import { afterEach, expect, it, vi } from 'vitest'
import {
  ANALYSIS_ANNOTATION_SUGGESTION_PREF as KEY,
  ANALYSIS_MODE_PREF,
  ANALYSIS_REFERENCES_PREF,
  DEFAULT_ANALYSIS_ANNOTATION_SUGGESTION,
  readAnalysisAnnotationSuggestion,
  readAnalysisMode,
  readAnalysisReferencesEnabled,
  saveAnalysisMode,
  wireAnalysisSettings,
} from './analysis-settings'
import { initializeUiLocale } from './ui-preferences'

afterEach(() => initializeUiLocale(null))

function fixture() {
  const values = new Map<string, unknown>(), observers = new Set<() => void>()
  const host = { Prefs: {
    get: (key: string) => values.get(key),
    set: vi.fn((key: string, value: unknown) => { values.set(key, value); observers.forEach(fn => fn()) }),
    registerObserver: (_key: string, fn: () => void) => { observers.add(fn); return fn },
    unregisterObserver: (fn: unknown) => observers.delete(fn as () => void),
  } }
  return { host, values, observers }
}

it('syncs annotation suggestion, analysis mode, and reference extraction across hosts and cleans up observers', () => {
  initializeUiLocale({ locale: 'zh-CN' })
  const { host, values, observers } = fixture(), dom = new JSDOM('<div id="manager"></div><div id="native"></div>')
  const roots = [...dom.window.document.querySelectorAll<HTMLElement>('div')], stops = roots.map(root => wireAnalysisSettings(host, root))
  const inputs = roots.map(root => root.querySelector<HTMLInputElement>('[data-analysis-annotation-suggestion]')!)
  expect(readAnalysisAnnotationSuggestion(host)).toBe(DEFAULT_ANALYSIS_ANNOTATION_SUGGESTION)
  inputs[0].value = '85'; inputs[0].dispatchEvent(new dom.window.Event('change'))
  expect(readAnalysisAnnotationSuggestion(host)).toBe(85); expect(inputs[1].value).toBe('85')
  inputs[1].value = ''; inputs[1].dispatchEvent(new dom.window.Event('change'))
  expect(readAnalysisAnnotationSuggestion(host)).toBeUndefined()
  inputs[0].value = '-5'; inputs[0].dispatchEvent(new dom.window.Event('change'))
  expect(readAnalysisAnnotationSuggestion(host)).toBe(30); expect(inputs[1].value).toBe('30')

  expect(readAnalysisMode(host)).toBe('chunked')
  saveAnalysisMode(host, 'sampled')
  expect(values.get(ANALYSIS_MODE_PREF)).toBe('sampled')
  expect(readAnalysisMode(host)).toBe('sampled')
  values.set(ANALYSIS_MODE_PREF, 'unknown-future-mode')
  expect(readAnalysisMode(host)).toBe('chunked')

  const boxes = roots.map(root => root.querySelector<HTMLInputElement>('[data-analysis-references-enabled]')!)
  expect(boxes.every(box => !box.checked)).toBe(true)
  boxes[0].click()
  expect(values.get(ANALYSIS_REFERENCES_PREF)).toBe(true); expect(boxes[1].checked).toBe(true)
  boxes[1].click()
  expect(values.get(ANALYSIS_REFERENCES_PREF)).toBe(false); expect(boxes[0].checked).toBe(false)

  stops.forEach(stop => stop()); expect(observers.size).toBe(0)
  dom.window.close()
})

it('normalizes malformed suggestions to default 30 and treats blank strings as automatic', () => {
  const { host, values } = fixture()
  for (const value of [undefined, null, 'bad', -1, 0, 2.5, Infinity, {}, Number.MAX_SAFE_INTEGER + 1]) {
    values.set(KEY, value)
    expect(readAnalysisAnnotationSuggestion(host)).toBe(DEFAULT_ANALYSIS_ANNOTATION_SUGGESTION)
  }
  for (const blank of ['', '   ']) {
    values.set(KEY, blank)
    expect(readAnalysisAnnotationSuggestion(host)).toBeUndefined()
  }
})

it('contains unavailable preference reads and failed writes within the setting', () => {
  initializeUiLocale({ locale: 'zh-CN' })
  const { host } = fixture(); host.Prefs.get = () => { throw new Error('Unavailable') }
  expect(readAnalysisAnnotationSuggestion(host)).toBe(DEFAULT_ANALYSIS_ANNOTATION_SUGGESTION)
  expect(readAnalysisMode(host)).toBe('chunked')
  expect(readAnalysisReferencesEnabled(host)).toBe(false)
  const dom = new JSDOM('<div></div>'), root = dom.window.document.querySelector('div')!
  const stop = wireAnalysisSettings(host, root)
  host.Prefs.set.mockImplementation(() => { throw new Error('Unavailable') })
  const input = root.querySelector<HTMLInputElement>('[data-analysis-annotation-suggestion]')!
  input.value = '70'; input.dispatchEvent(new dom.window.Event('change'))
  expect(input.closest('.jdx-feature-model-row')?.querySelector('[role=status]')?.textContent?.trim()).toBeTruthy()
  const checkbox = root.querySelector<HTMLInputElement>('input[type=checkbox]')!
  checkbox.click()
  expect(checkbox.checked).toBe(false)
  expect(checkbox.closest('.jdx-feature-model-row')?.querySelector('[role=status]')?.textContent?.trim()).toBeTruthy()
  stop(); dom.window.close()
})
