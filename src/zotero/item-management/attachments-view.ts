import type { AttachmentMatchEvidence } from '@/item-management/attachments'
import { refKey, type ItemRef } from '@/item-management/model'
import type { ItemMetadataProvider } from '@/item-management/providers'
import type { ZoteroLike } from '../runtime'
import { bindTabs, element } from '../ui/controls'
import { uiText } from '../ui-preferences'
import { attachmentManagement, choosePDFFolder, type AttachmentManagement, type AttachmentPreview, type RecognitionLookup } from './attachments'
import type { AttachmentReceipt } from './attachments-receipts'
import { evidenceText, lookupText, providerText, stageText, typeText } from './copy'
import { ItemManagementHost } from './host'

type MountOptions = {
  zotero: ZoteroLike
  sourceWindow: Window
  standalonePDFs?: readonly ItemRef[]
  items: () => readonly ItemRef[]
  provider?: Pick<ItemMetadataProvider, 'lookup'>
  service?: AttachmentManagement
}
type Tab = 'standalone' | 'folder' | 'receipts'
type Choice = { kind: 'parent'; ref: ItemRef } | { kind: 'new'; candidateID?: string }
type Confirmation = { kind: 'lookup'; row: AttachmentPreview; alternative?: boolean } | { kind: 'apply'; row: AttachmentPreview; choice: Choice }

const matchText = (evidence: AttachmentMatchEvidence) => ({
  doi: 'DOI', title: uiText('题名', 'Title'), filename: uiText('文件名', 'Filename'), 'similar-title': uiText('近似题名', 'Similar title'),
})[evidence]
const receiptStatusText = (status: AttachmentReceipt['status']) => ({
  pending: uiText('处理待核对', 'Write needs review'), applied: uiText('已应用', 'Applied'),
  'undo-pending': uiText('撤销待核对', 'Undo needs review'), undone: uiText('已撤销', 'Undone'),
  verify: uiText('待核对', 'Needs review'), reviewed: uiText('已核对', 'Reviewed'), failed: uiText('未应用', 'Not applied'),
})[status]
const failureText = (error: unknown) => (error as { code?: string })?.code === 'ZOTERO_SYNC_LIMIT' && error instanceof Error ? error.message : ({
  'attachment-preview-expired': uiText('条目、权限或预览已变化。请重新预览。', 'The item, permissions, or preview changed. Preview the files again.'),
  'attachment-parent-exists': uiText('同库已有同一条目。请重新预览并选择已有父条目。', 'This item already exists in the library. Preview again and select the existing item.'),
  'attachment-file-changed': uiText('PDF 已变化。请重新预览文件。', 'The PDF changed. Preview the file again.'),
  'attachment-copy-exists': uiText('目标条目已经附有同一文件。', 'The target already has an identical attachment.'),
  'attachment-receipts-unavailable': uiText('附件回执无法保存。仍可预览文件。', 'Attachment receipts are unavailable. You can still preview files.'),
  'attachment-review-required': uiText('相关操作有待核对的回执。请先查看附件回执。', 'A related operation needs review. Check attachment receipts first.'),
  'attachment-undo-conflict': uiText('附件或父条目已变化，无法安全撤销。', 'The attachment or parent changed. This operation cannot be safely undone.'),
  'attachment-file-picker-unavailable': uiText('无法打开 Zotero 文件夹选择器。', 'Could not open the Zotero folder picker.'),
  'interrupted-write': uiText('写入结果待核对。请打开 Zotero 查看附件和父条目。', 'Check the attachment and parent in Zotero to verify the result.'),
  'interrupted-undo': uiText('撤销结果待核对。请检查 Zotero 中的条目。', 'Check the items in Zotero to verify the undo result.'),
  cancelled: uiText('操作已停止。', 'The operation was stopped.'),
})[error instanceof Error ? error.message : typeof error === 'string' ? error : ''] ??
  uiText('附件操作未能完成。请查看回执或重新预览。', 'The attachment operation could not finish. Check receipts or preview again.')

export function mountAttachmentManagement(root: HTMLElement, options: MountOptions) {
  const doc = root.ownerDocument
  const title = element(doc, 'h2', '', uiText('PDF 与附件', 'PDFs and attachments'))
  const tabs = element(doc, 'div', 'jdx-att-tabs')
  const panel = element(doc, 'section', 'jdx-att-panel')
  const bar = element(doc, 'div', 'jdx-manager-actions jdx-att-actions')
  const message = element(doc, 'p', 'jdx-im-note jdx-att-status')
  message.setAttribute('role', 'status')
  message.setAttribute('aria-live', 'polite')
  const service = options.service ?? attachmentManagement(options.zotero, options.provider)
  const host = new ItemManagementHost(options.zotero)
  const refs = options.standalonePDFs ?? []
  const previews = { standalone: [] as AttachmentPreview[], folder: [] as AttachmentPreview[] }
  const lookups = new Map<AttachmentPreview, RecognitionLookup>()
  const choices = new Map<AttachmentPreview, Choice>()
  const results = new Map<AttachmentPreview, AttachmentReceipt>()
  const viewed = new Set<AttachmentPreview>()
  let folder: string | undefined
  let tab: Tab = refs.length ? 'standalone' : 'folder'
  let controller: AbortController | undefined
  let confirmation: Confirmation | undefined
  let disposed = false
  let status = ''
  let hasPreviewedStandalone = false
  let hasPreviewedFolder = false
  let limit = 24

  function button(label: string, activate: () => void, options: { key: string; primary?: boolean; disabled?: boolean }) {
    const control = element(doc, 'button', options.primary ? 'jdx-manager-primary' : '', label)
    control.type = 'button'
    control.dataset.attControl = options.key
    control.disabled = Boolean(options.disabled)
    control.addEventListener('click', activate)
    return control
  }

  const tabKeys: Tab[] = ['standalone', 'folder', 'receipts']
  const tabButtons = [
    element(doc, 'button', '', uiText('独立 PDF', 'Standalone PDFs')),
    element(doc, 'button', '', uiText('本地文件夹', 'Local folder')),
    element(doc, 'button', '', uiText('附件回执', 'Attachment receipts')),
  ]
  const panelID = `${root.id || 'item-management-attachments'}-content`
  panel.id = panelID
  panel.setAttribute('role', 'tabpanel')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', title.textContent ?? '')
  for (const [index, control] of tabButtons.entries()) {
    control.type = 'button'
    control.setAttribute('role', 'tab')
    control.setAttribute('aria-controls', panelID)
    control.id = `${panelID}-${tabKeys[index]}`
  }
  function selectTab(index: number) {
    tab = tabKeys[index]
    confirmation = undefined
    status = ''
    limit = 24
    render()
  }
  const unbindTabs = bindTabs(tabButtons, selectTab)
  root.classList.add('jdx-att-root')
  tabs.append(...tabButtons)
  root.append(title, tabs, bar, message, panel)

  function run(work: (signal: AbortSignal) => Promise<unknown>, pending: string) {
    if (controller || disposed) return
    const current = controller = new AbortController()
    status = pending
    render()
    void work(current.signal).catch(error => {
      status = current.signal.aborted ? failureText('cancelled') : failureText(error)
    }).finally(() => {
      controller = undefined
      if (!disposed) render()
    })
  }

  function resetRows(rows: AttachmentPreview[]) {
    for (const row of rows) {
      choices.delete(row)
      lookups.delete(row)
      results.delete(row)
      viewed.delete(row)
    }
    limit = 24
  }

  function previewStandalone() {
    selectTab(0)
    run(async signal => {
      const rows = await service.previewRecognition(options.sourceWindow, refs, signal)
      resetRows(previews.standalone)
      previews.standalone = rows
      hasPreviewedStandalone = true
      if (rows[0]) viewed.add(rows[0])
      status = uiText(`已预览 ${rows.length} 个 PDF。`, `${rows.length} PDFs checked.`)
    }, uiText('正在读取 PDF 首页…', 'Reading the first pages…'))
  }

  function previewFolder() {
    selectTab(1)
    run(async signal => {
      const frozen = options.items().map(ref => ({ ...ref }))
      if (!frozen.length) {
        status = uiText('请先选中文献，并刷新文献条目选区。', 'Select bibliographic items and refresh the item selection first.')
        return
      }
      const selected = await choosePDFFolder(doc.defaultView ?? options.sourceWindow)
      if (!selected || signal.aborted) { status = ''; return }
      const rows = await service.previewFolder(options.sourceWindow, selected, frozen, signal)
      resetRows(previews.folder)
      previews.folder = rows
      folder = selected
      hasPreviewedFolder = true
      if (rows[0]) viewed.add(rows[0])
      status = rows.length ? uiText(`已预览 ${rows.length} 个本地 PDF。`, `${rows.length} local PDFs checked.`) : ''
    }, uiText('正在匹配 PDF…', 'Matching PDFs…'))
  }

  function confirm(action: Confirmation) {
    confirmation = action
    render('pdf-confirm')
  }

  function complete(action: Confirmation) {
    if (controller) return
    confirmation = undefined
    run(async signal => {
      const { row } = action
      if (action.kind === 'lookup') {
        choices.delete(row)
        const result = await service.lookupRecognition(row, { alternative: action.alternative }, signal)
        lookups.set(row, result)
        status = uiText(`找到 ${result.candidates.length} 条书目候选。`, `${result.candidates.length} bibliographic candidates found.`)
        return
      }
      const { choice } = action
      const result = row.ref
        ? await service.applyRecognition(row, choice.kind === 'parent' ? { parent: choice.ref } : { candidateID: choice.candidateID }, signal)
        : choice.kind === 'parent' && await service.applyFolder(row, choice.ref, signal)
      if (result) {
        if (result.status === 'applied' || result.status === 'verify') results.set(row, result)
        status = result.status === 'applied' ? uiText('附件操作已记录。', 'The attachment operation was recorded.') : failureText(result.reason)
      }
    }, action.kind === 'lookup' ? uiText('正在查找书目…', 'Finding metadata…') : uiText('正在应用附件操作…', 'Applying the attachment operation…'))
  }

  function choiceControl(row: AttachmentPreview, choice: Choice, text: string, detail: string, disabled = false) {
    const label = element(doc, 'label', 'jdx-att-option')
    const radio = element(doc, 'input')
    const key = choice.kind === 'parent' ? refKey(choice.ref) : choice.candidateID ?? 'local'
    radio.type = 'radio'
    radio.dataset.attControl = `choose:${row.id}:${key}`
    radio.name = `jdx-att-choice-${tab}-${row.id}`
    radio.disabled = Boolean(controller || disabled)
    const selected = choices.get(row)
    radio.checked = choice.kind === 'parent' && selected?.kind === 'parent' && refKey(choice.ref) === refKey(selected.ref) ||
      choice.kind === 'new' && selected?.kind === 'new' && choice.candidateID === selected.candidateID
    radio.addEventListener('change', () => {
      if (radio.checked) {
        choices.set(row, choice)
        confirmation = undefined
        render(radio.dataset.attControl)
      }
    })
    const copy = element(doc, 'span', 'jdx-att-option-label')
    copy.append(element(doc, 'strong', '', text), element(doc, 'span', 'jdx-im-note', detail))
    label.append(radio, copy)
    return label
  }

  function displayConfirmation(row: AttachmentPreview) {
    const action = confirmation
    if (!action || action.row !== row) return
    const section = element(doc, 'section', 'jdx-att-confirm')
    let detail: string
    if (action.kind === 'lookup') {
      const query = service.describeRecognition(row, { alternative: action.alternative })
      if (!query) return
      const sent = query.kind === 'doi' ? query.doi : [query.title, query.firstAuthor, query.year].filter(Boolean).join(' · ')
      detail = uiText(`将使用 ${query.providers.map(providerText).join('、')} 查找 ${sent}。PDF 内容和路径留在本机。`,
        `Look up ${sent} using ${query.providers.map(providerText).join(', ')}. The PDF and its path stay on this device.`)
    } else detail = !row.ref
      ? uiText('将 PDF 复制为所选条目的本地附件。原文件保留；其他设备可用性由 Zotero 文件同步和账号配额决定。', 'Copy the PDF as a local attachment to the selected item. The original file is kept; availability on other devices depends on Zotero file sync and account quota.')
      : action.choice.kind === 'new'
        ? uiText('将新建父条目并挂接现有 PDF。附件所在收藏夹会保留到父条目。', 'Create a parent item and attach this PDF. The parent inherits the attachment’s collections.')
        : uiText('将独立 PDF 挂到所选条目。附件所在收藏夹也会添加到父条目。', 'Attach the standalone PDF to the selected item. Its collections will also be added to the parent.')
    section.append(element(doc, 'p', '', detail))
    const actions = element(doc, 'div', 'jdx-manager-actions')
    actions.append(button(action.kind === 'lookup' ? uiText('确认查找', 'Confirm lookup') : uiText('确认应用', 'Confirm change'),
      () => complete(action), { key: 'pdf-confirm', primary: true }),
    button(uiText('取消', 'Cancel'), () => { confirmation = undefined; render(`apply:${row.id}`) }, { key: 'cancel-confirm' }))
    section.append(actions)
    return section
  }

  function renderPreview(row: AttachmentPreview) {
    const item = element(doc, 'details', 'jdx-att-row')
    item.open = viewed.has(row)
    item.addEventListener('toggle', () => { if (item.open) viewed.add(row); else viewed.delete(row) })
    const heading = element(doc, 'summary', '', row.name)
    heading.dataset.attControl = `file:${row.id}`
    const result = results.get(row)
    heading.append(element(doc, 'span', 'jdx-im-note', result ? receiptStatusText(result.status) :
      row.matches.length ? uiText(`${row.matches.length} 个本地候选`, `${row.matches.length} local matches`) : ''))
    item.append(heading)
    const body = element(doc, 'div', 'jdx-att-row-body')
    item.append(body)
    if (!row.evidence) {
      body.append(element(doc, 'p', 'jdx-im-note', uiText('此 PDF 无法读取、已挂接或已不可用。', 'This PDF is unreadable, already attached, or unavailable.')))
      return item
    }
    const evidence = row.evidence
    const sources = { metadata: uiText('PDF 元数据', 'PDF metadata'), 'first-page': uiText('首页', 'First page'), filename: uiText('文件名', 'Filename') }
    const details = [evidence.title, evidence.firstAuthor, evidence.year, ...evidence.dois].filter(Boolean)
    const origin = element(doc, 'p', 'jdx-im-note', [sources[evidence.titleSource], ...details].join(' · '))
    origin.dataset.attEvidenceSource = evidence.titleSource
    body.append(origin)
    if (evidence.firstPageTitle && evidence.firstPageTitle !== evidence.title) {
      body.append(element(doc, 'p', 'jdx-im-note', [sources['first-page'], evidence.firstPageTitle].join(' · ')))
    }
    if (row.problem === 'read-error') body.append(element(doc, 'p', 'jdx-im-note', uiText('首页文字不可用，当前证据仅来自文件名。', 'First-page text is unavailable. This preview uses the filename.')))
    if (result) {
      if (result.operation === 'copy' && result.status === 'applied') body.append(element(doc, 'p', 'jdx-im-note', uiText('本地附件已保存。云端上传状态请查看 Zotero 同步；配额不足不会撤销本地文件。', 'The local attachment is saved. Check Zotero sync for cloud upload status; quota errors do not remove the local file.')))
      body.append(button(uiText('查看回执', 'View receipt'), () => selectTab(2), { key: `receipt:${row.id}` }))
      return item
    }
    const locked = !row.canWrite || !service.storageAvailable
    if (row.matches.length) {
      body.append(element(doc, 'h3', '', uiText('已有条目', 'Existing items')))
      const matchGroup = element(doc, 'div', 'jdx-att-choices')
      for (const match of row.matches) {
        const reasons = [...match.evidence.map(matchText), match.conflict ? uiText('证据有冲突', 'Conflicting evidence') : '',
          match.editable ? '' : uiText('只读', 'Read-only')].filter(Boolean).join(' · ')
        matchGroup.append(choiceControl(row, { kind: 'parent', ref: match.ref }, match.title, reasons, locked || !match.editable))
      }
      body.append(matchGroup)
    }
    if (row.ref) {
      const finder = element(doc, 'div', 'jdx-manager-actions')
      finder.append(button(uiText('查找书目', 'Find metadata'), () => confirm({ kind: 'lookup', row }),
        { key: `lookup:${row.id}`, disabled: Boolean(controller || !service.describeRecognition(row)) }))
      if (evidence.dois.length === 1 && evidence.title) finder.append(button(uiText('按题名查找', 'Search by title'),
        () => confirm({ kind: 'lookup', row, alternative: true }), { key: `title-lookup:${row.id}`, disabled: Boolean(controller) }))
      body.append(finder)
      const remote = lookups.get(row)
      if (remote?.statuses.length) {
        body.append(element(doc, 'p', 'jdx-im-note', remote.statuses.map(entry =>
          [providerText(entry.provider), stageText(entry.stage), lookupText(entry.status, entry.stage)].join(' · ')).join(' | ')))
      }
      if (remote?.candidates.length) body.append(element(doc, 'h3', '', uiText('书目候选', 'Bibliographic candidates')))
      const remoteGroup = element(doc, 'div', 'jdx-att-choices')
      for (const match of remote?.candidates ?? []) {
        const record = match.candidate
        const authors = record.authors?.map(author => 'literal' in author ? author.literal : [author.given, author.family].filter(Boolean).join(' ')).join(' · ')
        const reasons = [providerText(record.provider), typeText(record.itemType), authors || record.firstAuthor, record.year, record.doi,
          ...match.conflicts.map(evidenceText)].filter(Boolean).join(' · ')
        remoteGroup.append(choiceControl(row, { kind: 'new', candidateID: record.id }, record.title, reasons, locked))
      }
      if (evidence.title) remoteGroup.append(choiceControl(row, { kind: 'new' },
        uiText('使用本地题名新建条目', 'Create an item from the local title'), evidence.title, locked))
      body.append(remoteGroup)
    }
    const selected = choices.get(row)
    if (row.ref || row.matches.length) {
      const actions = element(doc, 'div', 'jdx-manager-actions')
      actions.append(button(row.ref ? uiText('应用所选操作', 'Apply selected action') : uiText('复制到所选条目', 'Copy to selected item'),
        () => { if (selected) confirm({ kind: 'apply', row, choice: selected }) },
        { key: `apply:${row.id}`, disabled: Boolean(controller || locked || !selected), primary: true }))
      body.append(actions)
    } else body.append(element(doc, 'p', 'jdx-im-note', uiText('选区中没有匹配的条目。', 'No item in the selection matched this file.')))
    const confirmSection = displayConfirmation(row)
    if (confirmSection) body.append(confirmSection)
    return item
  }

  function renderReceipt(receipt: AttachmentReceipt) {
    const entry = element(doc, 'article', 'jdx-att-receipt')
    const description = element(doc, 'div')
    const operation = receipt.operation === 'copy' ? uiText('复制附件', 'Attachment copy') : receipt.operation === 'reparent'
      ? uiText('挂接已有条目', 'Attach to existing item') : uiText('创建父条目', 'Parent created')
    description.append(element(doc, 'h3', '', receipt.fileName), element(doc, 'p', 'jdx-im-note',
      [operation, receiptStatusText(receipt.status), new Date(receipt.createdAt).toLocaleString()].join(' · ')))
    if (receipt.reason) description.append(element(doc, 'p', 'jdx-im-note', failureText(receipt.reason)))
    const actions = element(doc, 'div', 'jdx-manager-actions')
    if (receipt.parent) actions.append(button(uiText('打开父条目', 'Open parent item'), () => {
      run(() => host.openItem(receipt.parent!, options.sourceWindow), '')
    }, { key: `parent:${receipt.id}`, disabled: Boolean(controller) }))
    if (receipt.status === 'verify' && receipt.attachment) {
      actions.append(button(uiText('定位附件', 'Locate attachment'), () => {
        run(() => service.openAttachment(receipt.attachment!, options.sourceWindow), '')
      }, { key: `attachment:${receipt.id}`, disabled: Boolean(controller) }))
    }
    if (receipt.status === 'applied') actions.append(button(uiText('撤销', 'Undo'), () => {
      run(async signal => { await service.undo(receipt.id, signal); status = uiText('已撤销附件操作。', 'Attachment operation undone.') }, '')
    }, { key: `undo:${receipt.id}`, disabled: Boolean(controller || !service.storageAvailable) }))
    if (receipt.status === 'verify') actions.append(button(uiText('标记已核对', 'Mark reviewed'), () => {
      run(async () => { await service.acknowledge(receipt.id); status = uiText('已标记为核对完成。', 'Receipt marked reviewed.') }, '')
    }, { key: `review:${receipt.id}`, disabled: Boolean(controller || !service.storageAvailable) }))
    entry.append(description, actions)
    return entry
  }

  function render(focusKey?: string) {
    if (disposed) return
    const previous = (doc.activeElement as HTMLElement | null)?.dataset.attControl
    for (const [index, node] of tabButtons.entries()) {
      const active = tab === tabKeys[index]
      node.setAttribute('aria-selected', String(active))
      node.tabIndex = active ? 0 : -1
      if (active) panel.setAttribute('aria-labelledby', node.id)
    }
    bar.replaceChildren()
    if (tab !== 'receipts') bar.append(tab === 'standalone'
      ? button(uiText('预览独立 PDF', 'Preview standalone PDFs'), previewStandalone, { key: 'preview', disabled: Boolean(controller || !refs.length) })
      : button(uiText('选择文件夹并预览', 'Choose folder and preview'), previewFolder, { key: 'folder', disabled: Boolean(controller) }))
    if (controller) bar.append(button(uiText('停止', 'Stop'), () => controller?.abort(), { key: 'stop' }))
    message.textContent = status || (!service.storageAvailable ? uiText('附件回执加载中或不可用。', 'Attachment receipts are loading or unavailable.') : '')
    panel.setAttribute('aria-busy', String(Boolean(controller)))
    panel.replaceChildren()
    if (tab === 'receipts') {
      const receipts = service.listReceipts()
      panel.append(...receipts.slice(0, limit).map(renderReceipt))
      if (!receipts.length) panel.append(element(doc, 'p', 'jdx-im-note', uiText('暂无附件回执。', 'No attachment receipts yet.')))
      if (receipts.length > limit) panel.append(button(uiText('显示更多', 'Show more'), () => { limit += 24; render() }, { key: 'more' }))
    } else {
      const rows = previews[tab]
      if (tab === 'folder' && folder) panel.append(element(doc, 'p', 'jdx-im-note jdx-att-path', folder))
      panel.append(...rows.slice(0, limit).map(renderPreview))
      if (rows.length > limit) panel.append(button(uiText('显示更多', 'Show more'), () => { limit += 24; render() }, { key: 'more' }))
      if (!rows.length) {
        const empty = tab === 'standalone' ? refs.length
          ? hasPreviewedStandalone ? uiText('没有可预览的 PDF。', 'There are no PDFs to preview.') : uiText('预览会在本机读取 PDF 首页和文件名。', 'The preview reads PDF first pages and filenames locally.')
          : uiText('请在 Zotero 中选择未挂接的 PDF，再打开附件整理。', 'In Zotero, select a standalone PDF and open attachment management again.')
          : hasPreviewedFolder ? uiText('所选文件夹中没有 PDF。', 'The selected folder contains no PDFs.')
            : uiText('使用文件名与首页证据匹配已选文献。复制时保留目录中的原文件。', 'Match selected items by filename and first-page evidence. Copies leave the source files in place.')
        panel.append(element(doc, 'p', 'jdx-im-note', empty))
      }
    }
    const focus = focusKey ?? previous
    if (focus) Array.from(root.querySelectorAll<HTMLElement>('[data-att-control]'))
      .find(node => node.dataset.attControl === focus)?.focus({ preventScroll: true })
  }

  render()
  void service.ready.then(() => render())
  return {
    refresh() { render() },
    dispose() {
      disposed = true
      controller?.abort()
      unbindTabs()
      root.replaceChildren()
    },
  }
}
