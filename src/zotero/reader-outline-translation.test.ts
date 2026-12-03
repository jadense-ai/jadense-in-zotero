import { JSDOM } from 'jsdom'
import { afterEach, expect, test, vi } from 'vitest'
import { OutlineTranslationEditError, type OutlineTranslationRuntime, type OutlineTranslations } from './pdf-outline-translation'
import { registerReaderOutlineTranslation } from './reader-outline-translation'
import type { ZoteroLike } from './runtime'

const cleanups: Array<() => void> = []
afterEach(() => cleanups.splice(0).reverse().forEach(dispose => dispose()))
const cached = { key: 'outline-key', titles: ['绪论', '结果'] }

function reader() {
  const dom = new JSDOM(`
    <button id="readingMode"></button>
    <div id="sidebarContainer">
      <div class="sidebar-toolbar">
        <div role="tablist"><button id="viewOutline" aria-selected="true"></button></div>
        <div class="end"><input aria-label="Search"></div>
      </div>
      <div id="outlineView" role="listbox"></div>
    </div>
  `)
  cleanups.push(() => dom.window.close())
  // JSDOM has no top layer; native modality and Firefox keyboard behavior run in the Zotero smoke.
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  dom.window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  const doc = dom.window.document
  const outline = [{
    title: 'Introduction', expanded: true, location: { pageIndex: 2 }, active: true,
    items: [{ title: 'Results', location: { pageIndex: 3 }, items: [] }],
  }]
  const state = { outline, outlineQuery: '', sidebarOpen: true, primaryReadingModeEnabled: false }
  const update = vi.fn((change: Partial<typeof state>) => Object.assign(state, change))
  const native = { type: 'pdf', itemID: 1, _internalReader: { _state: state, _updateState: update, _baseViewOutline: outline } }
  return { doc, outline, state, update, native,
    button: () => doc.querySelector<HTMLButtonElement>('[data-jadense-outline-translate]')!,
    edit: () => doc.querySelector<HTMLButtonElement>('[data-jadense-outline-edit]')!,
    editor: () => doc.querySelector<HTMLDialogElement>('[data-jadense-outline-editor]')!,
    fields: () => Array.from(doc.querySelectorAll<HTMLInputElement>('[data-jadense-outline-editor] input')),
    save: () => doc.querySelector<HTMLButtonElement>('[data-jadense-outline-save]')!,
  }
}

function registration() {
  const register = vi.fn()
  const unregister = vi.fn()
  const listeners = new Set<() => void>()
  const lookup = vi.fn<() => Promise<OutlineTranslations | null>>(async () => null)
  const translate = vi.fn<() => Promise<OutlineTranslations>>(async () => cached)
  const save = vi.fn<OutlineTranslationRuntime['save']>(async (_id, _outline, previous, titles) => {
    const edited = { key: previous.key, titles }
    lookup.mockResolvedValue(edited)
    for (const listener of listeners) listener()
    return edited
  })
  const subscribe = vi.fn((_id: number, listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  })
  const host = { locale: 'en-US', Reader: { registerEventListener: register, unregisterEventListener: unregister } }
  const dispose = registerReaderOutlineTranslation(host as ZoteroLike, 'outline@test', { lookup, translate, save, subscribe })
  cleanups.push(dispose)
  const mount = register.mock.calls[0][1] as (event: { reader: ReturnType<typeof reader>['native']; doc: Document }) => void
  return { lookup, translate, save, listeners, unregister, dispose, mount: (window: ReturnType<typeof reader>) => mount({ reader: window.native, doc: window.doc }) }
}

test('updates native labels, preserves destinations and refreshes an active search when switching languages', async () => {
  const window = reader()
  const plugin = registration()
  plugin.mount(window)
  plugin.mount(window)
  await vi.waitFor(() => expect(window.button().title).toBe('Translate outline'))
  expect(window.doc.querySelectorAll('[data-jadense-outline-translate]')).toHaveLength(1)
  expect(window.button().closest('[role=tablist]')).toBeNull()
  expect(window.button().getAttribute('data-tabstop')).toBe('1')
  expect(window.edit().hidden).toBe(true)
  window.state.outlineQuery = 'results'
  const heading = window.outline[0]
  const destination = heading.items[0].location
  const { promise, resolve } = Promise.withResolvers<OutlineTranslations>()
  plugin.translate.mockReturnValueOnce(promise)
  window.button().focus()
  window.button().click()
  window.button().click()
  expect(window.button().getAttribute('aria-busy')).toBe('true')
  expect(window.doc.activeElement).toBe(window.button())
  expect(plugin.translate).toHaveBeenCalledTimes(1)
  expect(plugin.translate).toHaveBeenCalledWith(1, [{
    title: 'Introduction', items: [{ title: 'Results', items: [] }],
  }])
  resolve(cached)
  await vi.waitFor(() => expect(window.button().title).toBe('Show original outline'))
  expect(window.state.outline).not.toBe(window.outline)
  expect(window.state.outline[0]).toBe(heading)
  expect(heading).toMatchObject({ title: '绪论', childMatched: false, active: true })
  expect(heading.items[0].location).toBe(destination)
  window.button().click()
  expect(heading).toMatchObject({ title: 'Introduction', childMatched: true, expanded: true })
  expect(heading.items[0]).toMatchObject({ title: 'Results', matched: true })
  expect(window.state.outlineQuery).toBe('results')
  expect(window.button().title).toBe('Show translated outline')
})

test('shows background translations on return to the outline and keeps each window choice separate', async () => {
  const first = reader()
  const second = reader()
  const plugin = registration()
  plugin.mount(first)
  plugin.mount(second)
  await vi.waitFor(() => expect(first.button().title).toBe('Translate outline'))
  first.doc.querySelector('#viewOutline')!.setAttribute('aria-selected', 'false')
  await vi.waitFor(() => expect(first.button().hidden).toBe(true))
  expect(first.button().hasAttribute('data-tabstop')).toBe(false)

  plugin.lookup.mockResolvedValue(cached)
  for (const listener of plugin.listeners) listener()
  await vi.waitFor(() => expect(second.outline[0].title).toBe('绪论'))
  expect(first.outline[0].title).toBe('Introduction')
  first.doc.querySelector('#viewOutline')!.setAttribute('aria-selected', 'true')
  await vi.waitFor(() => expect(first.outline[0].title).toBe('绪论'))
  first.button().click()
  expect(first.outline[0].title).toBe('Introduction')
  expect(second.outline[0].title).toBe('绪论')
  expect(plugin.translate).not.toHaveBeenCalled()

  plugin.dispose()
  expect(second.outline[0].title).toBe('Introduction')
  expect(first.button()).toBeNull()
  expect(second.button()).toBeNull()
  expect(plugin.listeners.size).toBe(0)
})

test('exposes a local retry after failure and leaves empty native outlines alone', async () => {
  const window = reader()
  const empty = reader()
  empty.state.outline = []
  const plugin = registration()
  plugin.mount(window)
  plugin.mount(empty)
  await vi.waitFor(() => expect(empty.button().title).toBe('This PDF has no outline'))
  empty.button().click()
  expect(plugin.lookup).toHaveBeenCalledTimes(1)
  expect(plugin.translate).not.toHaveBeenCalled()
  plugin.translate.mockRejectedValueOnce(new Error('synthetic error'))
  window.button().click()
  await vi.waitFor(() => expect(window.button().title).toBe('Outline translation failed. Try again.'))
  expect(window.outline[0].title).toBe('Introduction')
  window.button().click()
  await vi.waitFor(() => expect(window.outline[0].title).toBe('绪论'))
  expect(plugin.translate).toHaveBeenCalledTimes(2)
})

test('keeps the Reading Mode tree separate and restores the background PDF tree when unloading', async () => {
  const window = reader()
  const plugin = registration()
  plugin.lookup.mockResolvedValue(cached)
  window.state.outlineQuery = 'results'
  plugin.mount(window)
  await vi.waitFor(() => expect(window.outline[0]).toMatchObject({ title: '绪论', childMatched: false }))
  const sdtOutline = [{ title: 'SDT heading', expanded: true, location: { pageIndex: 5 }, active: false, items: [] }]
  window.state.outline = sdtOutline
  window.state.primaryReadingModeEnabled = true
  window.doc.querySelector('#readingMode')!.classList.add('active')
  await vi.waitFor(() => expect(window.button().hidden).toBe(true))
  expect(window.button().hasAttribute('data-tabstop')).toBe(false)

  plugin.dispose()
  expect(window.state.outline).toBe(sdtOutline)
  expect(window.outline[0]).toMatchObject({ title: 'Introduction', childMatched: true })
  expect(window.outline[0].items[0]).toMatchObject({ title: 'Results', matched: true })
})

test('edits cached outline headings from either display mode and restores focus after saving', async () => {
  const first = reader()
  const second = reader()
  const plugin = registration()
  plugin.lookup.mockResolvedValue(cached)
  plugin.mount(first)
  plugin.mount(second)
  await vi.waitFor(() => expect(first.edit().hidden).toBe(false))
  expect(first.edit().title).toBe('Edit outline translation')
  expect(first.edit().getAttribute('aria-label')).toBe(first.edit().title)
  expect(first.edit().textContent).toBe('')
  expect(first.edit().querySelector('svg')).not.toBeNull()
  first.button().click()
  expect(first.outline[0].title).toBe('Introduction')
  first.edit().click()
  const [main, child] = first.fields()
  expect(first.doc.activeElement).toBe(main)
  expect(main.parentElement?.textContent).toBe('Introduction')
  expect(child.value).toBe('结果')
  expect(first.save().disabled).toBe(true)
  child.value = '  实验结果  '
  child.dispatchEvent(new first.doc.defaultView!.Event('input', { bubbles: true }))
  first.save().click()
  await vi.waitFor(() => expect(first.editor()).toBeNull())
  expect(first.doc.activeElement).toBe(first.edit())
  expect(plugin.save).toHaveBeenCalledWith(1, [{ title: 'Introduction', items: [{ title: 'Results', items: [] }] }], cached, ['绪论', '实验结果'])
  expect(first.outline[0].items[0].title).toBe('Results')
  await vi.waitFor(() => expect(second.outline[0].items[0].title).toBe('实验结果'))
  first.button().click()
  expect(first.outline[0].items[0].title).toBe('实验结果')
  expect(plugin.translate).not.toHaveBeenCalled()
})

test('keeps a draft after a storage error and discards it on cancel', async () => {
  const window = reader()
  const plugin = registration()
  plugin.lookup.mockResolvedValue(cached)
  plugin.save.mockRejectedValueOnce(new OutlineTranslationEditError('storage'))
  plugin.mount(window)
  await vi.waitFor(() => expect(window.edit().hidden).toBe(false))
  window.edit().click()
  const [main] = window.fields()
  main.value = '修订绪论'
  main.dispatchEvent(new window.doc.defaultView!.Event('input', { bubbles: true }))
  window.save().click()
  await vi.waitFor(() => expect(window.editor().querySelector('[role=alert]')?.textContent).toContain('Could not save'))
  expect(window.save().disabled).toBe(false)
  expect(main.value).toBe('修订绪论')
  window.doc.querySelector<HTMLButtonElement>('[data-jadense-outline-cancel]')!.click()
  expect(window.doc.activeElement).toBe(window.edit())
  window.edit().click()
  expect(window.fields()[0].value).toBe('绪论')
  plugin.dispose()
  expect(window.editor()).toBeNull()
  expect(window.edit()).toBeNull()
})
