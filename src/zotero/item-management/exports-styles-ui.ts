import type { MessageId } from '@/i18n/messages'
import { uiText } from '../ui-preferences'
import { createChevron } from '../ui/chevron'
import { action, element } from '../ui/controls'
import { createJdxSelect } from '../ui/select'
import type { ItemStyleLibrary, StyleErrorCode, StyleInfo, StyleReview } from './exports-styles'

const labels: Record<StyleErrorCode, MessageId> = {
  invalid: 'exports-styles-ui.choose-a-valid-csl-style-file',
  dependency: 'exports-styles-ui.install-the-parent-style-from-a-local',
  existing: 'exports-styles-ui.zotero-already-has-a-style-with-that',
  unavailable: 'exports-styles-ui.the-installed-csl-styles-are-unavailable',
  changed: 'exports-styles-ui.the-style-changed-refresh-the-list-and',
}

export function mountExportStyles(root: HTMLElement, library: ItemStyleLibrary) {
  const doc = root.ownerDocument
  if (!doc.defaultView) return () => {}
  const win: Window = doc.defaultView
  const settings = element(doc, 'details', 'jdx-im-batch')
  const summary = element(doc, 'summary')
  summary.append(createChevron(doc, 'jdx-im-chevron', 'right'), element(doc, 'strong', '', uiText('exports-styles-ui.csl-citation-styles')))
  const body = element(doc, 'div', 'jdx-im-batch-body')
  const menu = element(doc, 'div')
  menu.id = 'item-management-style-select'
  const select = createJdxSelect(menu, { ariaLabel: uiText('exports-styles-ui.installed-csl-styles'), compact: true, searchPlaceholder: uiText('exports-styles-ui.search-styles') })
  const status = element(doc, 'p', 'jdx-manager-inline-status')
  status.setAttribute('role', 'status')
  const confirmation = element(doc, 'div', 'jdx-im-confirm')
  confirmation.hidden = true
  const actions = element(doc, 'div', 'jdx-manager-actions')
  let styles: StyleInfo[] = []
  let busy = false, disposed = false, loaded = false

  const show = (text = '', kind?: 'success' | 'error') => {
    status.textContent = text
    if (kind) status.dataset.kind = kind
    else delete status.dataset.kind
  }
  const result = (error: unknown) => {
    const code = (error as {styleCode?: StyleErrorCode})?.styleCode
    show(code && Object.hasOwn(labels, code) ? uiText(labels[code]) :
      uiText('exports-styles-ui.the-style-action-failed-check-file-permissions'), 'error')
  }
  const run = (work: () => Promise<void>) => {
    if (busy || disposed) return
    busy = true
    status.dataset.busy = 'true'
    show(uiText('webdav-settings.working'))
    render()
    void work().catch(error => { if (!disposed) result(error) }).finally(() => {
      if (disposed) return
      busy = false
      delete status.dataset.busy
      render()
    })
  }

  const add = action(doc, uiText('exports-styles-ui.add-local-style'), () => run(async () => {
    const review = await library.review(win)
    if (disposed) return
    show()
    if (review) confirmInstall(review)
  }))
  add.id = 'item-management-style-add'
  const save = action(doc, uiText('exports-styles-ui.export-style-file'), () => run(async () => {
    show(await library.exportStyle(win, select.getValue()) ? uiText('exports-styles-ui.style-exported') : '')
  }))
  const remove = action(doc, uiText('exports-styles-ui.remove-style'), () => {
    const selected = styles.find(style => style.id === select.getValue())
    if (!selected) return
    confirm(
      uiText('exports-styles-ui.remove-this-csl-style'), selected.title,
      uiText('exports-styles-ui.remove'), remove, () => run(async () => {
        await library.remove(win, selected.id)
        clearConfirmation(remove)
        await refresh()
        show(uiText('exports-styles-ui.style-removed'), 'success')
      }),
    )
  })

  function render() {
    const selected = select.getValue()
    select.setDisabled(busy || !styles.length)
    add.disabled = busy
    save.disabled = remove.disabled = busy || !selected
  }

  async function refresh(requested = select.getValue()) {
    if (disposed) return
    try {
      styles = await library.list()
      if (disposed) return
      const placeholder = { value: '', label: uiText('exports-styles-ui.select-a-csl-style') }
      select.setOptions([placeholder, ...styles.map(style => ({ value: style.id, label: style.title }))],
        styles.some(style => style.id === requested) ? requested : '')
    } catch (error) { if (!disposed) result(error) }
    if (!disposed) render()
  }

  function clearConfirmation(origin: HTMLElement) {
    confirmation.hidden = true
    confirmation.replaceChildren()
    if (origin.tagName === 'BUTTON' && (origin as HTMLButtonElement).disabled) summary.focus()
    else origin.focus()
  }

  function confirm(title: string, note: string, label: string | undefined, origin: HTMLElement, commit?: () => void) {
    confirmation.hidden = false
    const controls = element(doc, 'div', 'jdx-manager-actions')
    if (label && commit) {
      const button = action(doc, label, commit, 'primary')
      button.classList.add('jdx-manager-primary')
      controls.append(button)
    }
    controls.append(action(doc, label ? uiText('dialog.cancel') : uiText('dialog.close'), () => clearConfirmation(origin)))
    const headline = element(doc, 'strong', '', title)
    headline.tabIndex = -1
    confirmation.replaceChildren(headline, element(doc, 'p', 'jdx-im-note', note), controls)
    headline.focus()
  }

  function confirmInstall(review: StyleReview) {
    const identity = [review.title, review.id, review.parentID].filter(Boolean).join(' · ')
    if (review.installed || review.requiresParent) {
      const [zh, en] = labels[review.installed ? 'existing' : 'dependency']
      confirm(uiText(zh, en), identity, undefined, add)
      return
    }
    confirm(uiText('exports-styles-ui.install-this-csl-style'), identity, uiText('exports-styles-ui.install'), add,
      () => run(async () => {
        const installed = await library.install(win, review)
        await refresh(installed.id)
        clearConfirmation(add)
        show(uiText('exports-styles-ui.style-installed'), 'success')
      }))
  }

  settings.addEventListener('toggle', () => {
    if (!settings.open || loaded) return
    loaded = true
    void refresh()
  })
  select.onChange(render)
  confirmation.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    clearConfirmation(add)
  })
  actions.append(menu, add, save, remove)
  body.append(actions, confirmation, status)
  settings.append(summary, body)
  root.append(settings)
  render()
  const cleanup = library.subscribe(() => { if (loaded) void refresh() })
  return () => {
    disposed = true
    select.destroy()
    cleanup()
    settings.remove()
  }
}
