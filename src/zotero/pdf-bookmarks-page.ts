import { localizeManagerStaticContent } from './manager-localization'
import type { PDFBookmark, PDFBookmarksErrorCode } from './pdf-bookmarks-model'
import type { PDFBookmarkEditorContext, PDFBookmarkEditorWindow } from './reader-pdf-bookmarks'
import { initializeUiLocale, observeTheme, uiText } from './ui-preferences'

const pageSize = 80
const html = 'http://www.w3.org/1999/xhtml'

type BookmarkLocation = { row: PDFBookmark; group: PDFBookmark[]; index: number; parent?: BookmarkLocation; depth: number }
type Confirmation = 'write' | 'restore' | 'reload'

function describeError(error: unknown) {
  const labels: Record<PDFBookmarksErrorCode, [string, string]> = {
    unavailable: ['无法读取此 PDF 附件。', 'This PDF attachment could not be opened.'],
    'not-pdf': ['无法解析此 PDF。', 'This PDF could not be parsed.'],
    'file-size': ['此 PDF 超过 256 MB，无法处理。', 'This PDF exceeds the 256 MB processing limit.'],
    encrypted: ['此 PDF 已加密，无法编辑大纲。', 'This PDF is encrypted and its bookmarks cannot be edited.'],
    signed: ['此 PDF 包含数字签名，只能查看大纲。', 'This PDF is digitally signed. Its bookmarks are read-only.'],
    'outline-invalid': ['此 PDF 的大纲结构不完整。', 'The bookmarks in this PDF have an invalid structure.'],
    'draft-invalid': ['请检查书签标题和目标页码。', 'Check the bookmark titles and destination page numbers.'],
    'stale-file': ['原 PDF 已变更。请重新读取后再试。', 'The source PDF changed. Reload it before trying again.'],
    'read-only': ['原 PDF 不可写，仍可保存副本。', 'The source PDF is read-only. You can save a copy.'],
    'reader-open': ['请先关闭正在查看此 PDF 的所有 Zotero 阅读器，再重试。', 'Close all Zotero readers showing this PDF, then try again.'],
    'destination-exists': ['请选择尚不存在的文件名。', 'Choose a filename that does not already exist.'],
    'backup-unavailable': ['无法确认备份，原 PDF 未替换。', 'The backup could not be verified. The source PDF was not replaced.'],
    'write-failed': ['无法写入 PDF 文件。请检查文件权限和可用空间。', 'The PDF file could not be written. Check file permissions and free space.'],
  }
  const code = (error as { code?: PDFBookmarksErrorCode } | undefined)?.code
  return uiText(...labels[code && Object.hasOwn(labels, code) ? code : 'unavailable'])
}

function mount(doc: Document, win: Window, files: PDFBookmarkEditorContext['files']) {
  const byID = <T extends HTMLElement = HTMLElement>(key: string) => doc.getElementById('pdf-bookmarks-' + key) as T
  const title = byID('title'), file = byID('file'), workspace = byID('workspace'), list = byID('index')
  const status = byID('status'), details = byID('details'), destination = byID('destination')
  const heading = byID<HTMLInputElement>('heading'), page = byID<HTMLInputElement>('page')
  const reload = byID<HTMLButtonElement>('reload'), add = byID<HTMLButtonElement>('add')
  const up = byID<HTMLButtonElement>('up'), down = byID<HTMLButtonElement>('down'), indent = byID<HTMLButtonElement>('indent')
  const outdent = byID<HTMLButtonElement>('outdent'), remove = byID<HTMLButtonElement>('remove')
  const copy = byID<HTMLButtonElement>('copy'), write = byID<HTMLButtonElement>('write'), restore = byID<HTMLButtonElement>('restore')
  const previous = byID<HTMLButtonElement>('previous'), next = byID<HTMLButtonElement>('next')
  const confirm = byID('confirm'), confirmAction = byID<HTMLButtonElement>('confirm-action')
  let loaded: Awaited<ReturnType<typeof files.load>> | undefined
  let rows: PDFBookmark[] = [], index = 0, sequence = 0
  let baseline = ''
  let selected: string | undefined
  let busy = false, dirty = false
  let confirmation: Confirmation | undefined
  let confirmOrigin: HTMLElement | undefined

  function positions() {
    const entries: BookmarkLocation[] = []
    const visit = (group: PDFBookmark[], parent?: BookmarkLocation) => group.forEach((row, index) => {
      const entry = { row, group, index, parent, depth: (parent?.depth ?? -1) + 1 }
      entries.push(entry)
      visit(row.children, entry)
    })
    visit(rows)
    return entries
  }
  const picked = () => positions().find(entry => entry.row.id === selected)
  const text = (row: PDFBookmark) => row.title || uiText('未命名书签', 'Untitled bookmark')

  function announce(value = '', error = false) {
    status.textContent = value
    status.dataset.kind = error ? 'error' : ''
  }

  function updateControls(entry = picked()) {
    const locked = busy || Boolean(confirmation)
    const mayEdit = !locked && Boolean(loaded && !loaded.signed)
    const valid = positions().every(({ row }) => row.title.trim() &&
      (row.destination === 'original' || Number.isSafeInteger(row.destination) && row.destination > 0 && row.destination <= (loaded?.pageCount ?? 0)))
    reload.disabled = locked
    add.disabled = !mayEdit
    heading.disabled = !mayEdit
    page.disabled = !mayEdit
    up.disabled = !mayEdit || !entry || entry.index === 0
    down.disabled = !mayEdit || !entry || entry.index + 1 >= entry.group.length
    indent.disabled = up.disabled
    outdent.disabled = !mayEdit || !entry?.parent
    remove.disabled = !mayEdit || !entry
    copy.disabled = !mayEdit || !dirty || !valid
    write.hidden = !loaded?.editable || loaded.signed
    write.disabled = copy.disabled
    restore.hidden = !loaded?.canRestore
    restore.disabled = locked
    confirm.hidden = !confirmation
  }

  function renderList(entries: BookmarkLocation[]) {
    const max = Math.max(0, Math.ceil(entries.length / pageSize) - 1)
    index = Math.max(0, Math.min(index, max))
    const first = index * pageSize
    list.replaceChildren()
    for (const { row, depth } of entries.slice(first, first + pageSize)) {
      const item = doc.createElementNS(html, 'li')
      const control = doc.createElementNS(html, 'button') as HTMLButtonElement
      control.type = 'button'
      control.dataset.bookmarkId = row.id
      control.textContent = text(row)
      control.setAttribute('aria-current', String(selected === row.id))
      control.style.setProperty('--jdx-bookmark-indent', Math.min(6, depth) * 11 + 'px')
      control.addEventListener('click', () => choose(row.id, true))
      item.append(control)
      list.append(item)
    }
    byID('empty').hidden = entries.length > 0
    byID('paging').hidden = max === 0
    byID('range').textContent = `${first + 1}–${Math.min(first + pageSize, entries.length)} / ${entries.length}`
    previous.disabled = index === 0
    next.disabled = index >= max
  }

  function render() {
    const entries = positions(), entry = entries.find(current => current.row.id === selected)
    workspace.hidden = !loaded
    details.hidden = !entry
    if (entry) {
      heading.value = entry.row.title
      page.max = String(loaded?.pageCount ?? 1)
      page.value = entry.row.destination === 'original' ? '' : String(entry.row.destination)
      page.placeholder = entry.row.originalPage ? String(entry.row.originalPage) : ''
      destination.textContent = entry.row.id.startsWith('new-') ? uiText('输入 PDF 的实际页码。', 'Enter the physical PDF page number.')
        : uiText('留空可保留原目标。', 'Leave blank to keep the original destination.')
    }
    renderList(entries)
    updateControls(entry)
  }

  function choose(id: string, focus = false) {
    selected = id
    const offset = positions().findIndex(entry => entry.row.id === id)
    if (offset >= 0) index = Math.floor(offset / pageSize)
    render()
    if (focus) list.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus()
  }

  function change() {
    dirty = JSON.stringify(rows) !== baseline
    announce()
    updateControls()
  }

  function install(next: Awaited<ReturnType<typeof files.load>>) {
    loaded = next
    rows = next.rows
    baseline = JSON.stringify(rows)
    file.textContent = next.title
    dirty = false
    selected = rows[0]?.id
    index = 0
    reload.hidden = false
  }

  async function perform(work: () => Promise<string | void>, success = '') {
    if (busy) return
    busy = true
    confirmation = undefined
    announce(uiText('正在处理 PDF…', 'Processing PDF…'))
    updateControls()
    try {
      const message = await work()
      announce(message ?? success)
    } catch (error) {
      announce(describeError(error), true)
      reload.hidden = false
    } finally {
      busy = false
      render()
    }
  }

  const read = () => perform(async () => {
    const next = await files.load()
    install(next)
    if (next.signed) return describeError({ code: 'signed' })
    if (!next.backupAvailable) return describeError({ code: 'backup-unavailable' })
  })
  const beginConfirm = (kind: Confirmation, from: HTMLElement) => {
    confirmation = kind
    confirmOrigin = from
    const copy = {
      write: [uiText('将写回当前 PDF，并在本机保存原文件的备份。请先关闭正在查看此文件的 Zotero 阅读器。', 'Replace the source PDF and retain a local backup. Close any Zotero reader showing it first.'),
        uiText('确认写回', 'Replace PDF')],
      restore: [uiText('将恢复上次写回前的版本。请先关闭正在查看此文件的 Zotero 阅读器。', 'Restore the PDF saved before the previous replacement. Close any Zotero reader showing it first.'),
        uiText('确认恢复', 'Restore PDF')],
      reload: [uiText('重新读取会清空此窗口中的大纲草稿。', 'Reloading will discard the draft changes in this window.'),
        uiText('确认重新读取', 'Reload PDF')],
    }
    byID('confirm-message').textContent = copy[kind][0]
    confirmAction.textContent = copy[kind][1]
    updateControls()
    byID('cancel').focus()
  }
  const cancelConfirm = () => {
    confirmation = undefined
    updateControls()
    confirmOrigin?.focus()
  }
  reload.addEventListener('click', () => { if (dirty) beginConfirm('reload', reload); else void read() })
  write.addEventListener('click', () => beginConfirm('write', write))
  restore.addEventListener('click', () => beginConfirm('restore', restore))
  byID('cancel').addEventListener('click', cancelConfirm)
  confirmAction.addEventListener('click', () => {
    if (confirmation === 'reload') void read()
    else if (confirmation === 'write') void perform(async () => install(await files.writeBack(rows)), uiText('已写回 PDF，并保存原文件备份。', 'The PDF was replaced and the original backed up.'))
    else if (confirmation === 'restore') void perform(async () => install(await files.restoreBackup()), uiText('已恢复原 PDF。', 'The original PDF was restored.'))
  })
  copy.addEventListener('click', () => void perform(async () => {
    if (await files.saveCopy(win, rows)) return uiText('已保存 PDF 副本。', 'The PDF copy was saved.')
  }))
  add.addEventListener('click', () => {
    const row: PDFBookmark = { id: 'new-' + ++sequence, title: '', destination: 1, children: [] }
    rows.push(row)
    change()
    choose(row.id)
    heading.focus()
  })
  heading.addEventListener('input', () => {
    const entry = picked()
    if (!entry) return
    entry.row.title = heading.value
    const button = list.querySelector<HTMLButtonElement>('[aria-current="true"]')
    if (button) button.textContent = text(entry.row)
    change()
  })
  page.addEventListener('input', () => {
    const entry = picked()
    if (!entry) return
    entry.row.destination = page.value === '' && !entry.row.id.startsWith('new-') ? 'original' : page.valueAsNumber
    change()
  })
  const move = (delta: number) => {
    const entry = picked()
    if (!entry || !entry.group[entry.index + delta]) return
    const [row] = entry.group.splice(entry.index, 1)
    entry.group.splice(entry.index + delta, 0, row)
    change()
    choose(row.id, true)
  }
  up.addEventListener('click', () => move(-1))
  down.addEventListener('click', () => move(1))
  indent.addEventListener('click', () => {
    const entry = picked()
    const previous = entry?.group[entry.index - 1]
    if (!entry || !previous) return
    previous.children.push(...entry.group.splice(entry.index, 1))
    change()
    choose(entry.row.id, true)
  })
  outdent.addEventListener('click', () => {
    const entry = picked(), parent = entry?.parent
    if (!entry || !parent) return
    parent.group.splice(parent.index + 1, 0, ...entry.group.splice(entry.index, 1))
    change()
    choose(entry.row.id, true)
  })
  remove.addEventListener('click', () => {
    const entry = picked()
    if (!entry) return
    entry.group.splice(entry.index, 1)
    selected = entry.group[Math.min(entry.index, entry.group.length - 1)]?.id ?? entry.parent?.row.id ?? rows[0]?.id
    change()
    if (selected) choose(selected, true)
    else { render(); add.focus() }
  })
  previous.addEventListener('click', () => { index--; renderList(positions()) })
  next.addEventListener('click', () => { index++; renderList(positions()) })
  doc.addEventListener('keydown', event => {
    if (event.key === 'Escape' && confirmation) { event.preventDefault(); cancelConfirm() }
  })
  title.focus()
  void read()
}

function initialize() {
  const win = window as PDFBookmarkEditorWindow
  const context = win.JadensePDFBookmarks ?? win.arguments?.[0]
  if (!context) return
  initializeUiLocale(context.zotero)
  localizeManagerStaticContent(document)
  const stopTheme = observeTheme(context.zotero, document.documentElement)
  window.addEventListener('unload', stopTheme, { once: true })
  mount(document, win, context.files)
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true })
else initialize()
