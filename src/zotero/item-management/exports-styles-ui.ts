import { uiText } from '../ui-preferences'
import { createChevron } from '../ui/chevron'
import { action, element } from '../ui/controls'
import { createJdxSelect } from '../ui/select'
import type { ItemStyleLibrary, StyleErrorCode, StyleInfo, StyleReview } from './exports-styles'

const labels: Record<StyleErrorCode, [string, string]> = {
  invalid: ['样式文件无效。请选择有效的 CSL 文件。', 'Choose a valid CSL style file.'],
  dependency: ['需要先安装父样式。可以从本地文件添加。', 'Install the parent style from a local file first.'],
  existing: ['Zotero 中已有相同 ID、名称或文件名的样式。', 'Zotero already has a style with that ID, name, or file name.'],
  unavailable: ['无法加载当前文库的 CSL 样式。', 'The installed CSL styles are unavailable.'],
  changed: ['样式已变化。刷新列表后重试。', 'The style changed. Refresh the list and try again.'],
}

export function mountExportStyles(root: HTMLElement, library: ItemStyleLibrary) {
  const doc = root.ownerDocument
  if (!doc.defaultView) return () => {}
  const win: Window = doc.defaultView
  const settings = element(doc, 'details', 'jdx-im-batch')
  const summary = element(doc, 'summary')
  summary.append(createChevron(doc, 'jdx-im-chevron', 'right'), element(doc, 'strong', '', uiText('CSL 引文样式', 'CSL citation styles')))
  const body = element(doc, 'div', 'jdx-im-batch-body')
  const menu = element(doc, 'div')
  menu.id = 'item-management-style-select'
  const select = createJdxSelect(menu, { ariaLabel: uiText('已安装的 CSL 样式', 'Installed CSL styles'), compact: true, searchPlaceholder: uiText('搜索样式', 'Search styles') })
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
    show(code && Object.hasOwn(labels, code) ? uiText(...labels[code]) :
      uiText('样式操作失败。检查文件权限后重试。', 'The style action failed. Check file permissions and try again.'), 'error')
  }
  const run = (work: () => Promise<void>) => {
    if (busy || disposed) return
    busy = true
    status.dataset.busy = 'true'
    show(uiText('正在处理…', 'Working…'))
    render()
    void work().catch(error => { if (!disposed) result(error) }).finally(() => {
      if (disposed) return
      busy = false
      delete status.dataset.busy
      render()
    })
  }

  const add = action(doc, uiText('添加本地样式…', 'Add local style…'), () => run(async () => {
    const review = await library.review(win)
    if (disposed) return
    show()
    if (review) confirmInstall(review)
  }))
  add.id = 'item-management-style-add'
  const save = action(doc, uiText('导出样式文件…', 'Export style file…'), () => run(async () => {
    show(await library.exportStyle(win, select.getValue()) ? uiText('样式已导出。', 'Style exported.') : '')
  }))
  const remove = action(doc, uiText('移除样式…', 'Remove style…'), () => {
    const selected = styles.find(style => style.id === select.getValue())
    if (!selected) return
    confirm(
      uiText('移除此 CSL 样式？', 'Remove this CSL style?'), selected.title,
      uiText('移除', 'Remove'), remove, () => run(async () => {
        await library.remove(win, selected.id)
        clearConfirmation(remove)
        await refresh()
        show(uiText('样式已移除。', 'Style removed.'), 'success')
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
      const placeholder = { value: '', label: uiText('选择 CSL 样式', 'Select a CSL style') }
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
    controls.append(action(doc, label ? uiText('取消', 'Cancel') : uiText('关闭', 'Close'), () => clearConfirmation(origin)))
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
    confirm(uiText('安装此 CSL 样式？', 'Install this CSL style?'), identity, uiText('安装', 'Install'), add,
      () => run(async () => {
        const installed = await library.install(win, review)
        await refresh(installed.id)
        clearConfirmation(add)
        show(uiText('样式已安装。', 'Style installed.'), 'success')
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
