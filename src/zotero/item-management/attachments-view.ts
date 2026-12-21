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
  doi: 'DOI', title: uiText('lineage.title'), filename: uiText('attachments-view.filename'), 'similar-title': uiText('attachments-view.similar-title'),
})[evidence]
const receiptStatusText = (status: AttachmentReceipt['status']) => ({
  pending: uiText('attachments-view.write-needs-review'), applied: uiText('classification-ui.applied'),
  'undo-pending': uiText('attachments-view.undo-needs-review'), undone: uiText('item-management.undone'),
  verify: uiText('onboarding-research-examples.needs-review'), reviewed: uiText('attachments-view.reviewed'), failed: uiText('attachments-view.not-applied'),
})[status]
const failureText = (error: unknown) => (error as { code?: string })?.code === 'ZOTERO_SYNC_LIMIT' && error instanceof Error ? error.message : ({
  'attachment-preview-expired': uiText('attachments-view.the-item-permissions-or-preview-changed-preview'),
  'attachment-parent-exists': uiText('attachments-view.this-item-already-exists-in-the-library'),
  'attachment-file-changed': uiText('attachments-view.the-pdf-changed-preview-the-file-again'),
  'attachment-copy-exists': uiText('attachments-view.the-target-already-has-an-identical-attachment'),
  'attachment-receipts-unavailable': uiText('attachments-view.attachment-receipts-are-unavailable-you-can-still'),
  'attachment-review-required': uiText('attachments-view.a-related-operation-needs-review-check-attachment'),
  'attachment-undo-conflict': uiText('attachments-view.the-attachment-or-parent-changed-this-operation'),
  'attachment-file-picker-unavailable': uiText('attachments-view.could-not-open-the-zotero-folder-picker'),
  'interrupted-write': uiText('attachments-view.check-the-attachment-and-parent-in-zotero'),
  'interrupted-undo': uiText('attachments-view.check-the-items-in-zotero-to-verify'),
  cancelled: uiText('attachments-view.the-operation-was-stopped'),
})[error instanceof Error ? error.message : typeof error === 'string' ? error : ''] ??
  uiText('attachments-view.the-attachment-operation-could-not-finish-check')

export function mountAttachmentManagement(root: HTMLElement, options: MountOptions) {
  const doc = root.ownerDocument
  const title = element(doc, 'h2', '', uiText('attachments-view.pdfs-and-attachments'))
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
    element(doc, 'button', '', uiText('attachments-view.standalone-pdfs')),
    element(doc, 'button', '', uiText('attachments-view.local-folder')),
    element(doc, 'button', '', uiText('attachments-view.attachment-receipts')),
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
      status = uiText('attachments-view.pdfs-checked', { length: rows.length })
    }, uiText('attachments-view.reading-the-first-pages'))
  }

  function previewFolder() {
    selectTab(1)
    run(async signal => {
      const frozen = options.items().map(ref => ({ ...ref }))
      if (!frozen.length) {
        status = uiText('attachments-view.select-bibliographic-items-and-refresh-the-item')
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
      status = rows.length ? uiText('attachments-view.local-pdfs-checked', { length: rows.length }) : ''
    }, uiText('attachments-view.matching-pdfs'))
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
        status = uiText('attachments-view.bibliographic-candidates-found', { length: result.candidates.length })
        return
      }
      const { choice } = action
      const result = row.ref
        ? await service.applyRecognition(row, choice.kind === 'parent' ? { parent: choice.ref } : { candidateID: choice.candidateID }, signal)
        : choice.kind === 'parent' && await service.applyFolder(row, choice.ref, signal)
      if (result) {
        if (result.status === 'applied' || result.status === 'verify') results.set(row, result)
        status = result.status === 'applied' ? uiText('attachments-view.the-attachment-operation-was-recorded') : failureText(result.reason)
      }
    }, action.kind === 'lookup' ? uiText('attachments-view.finding-metadata') : uiText('attachments-view.applying-the-attachment-operation'))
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
      detail = uiText('attachments-view.look-up-using-the-pdf-and', { value: query.providers.map(providerText).join(uiText('common.separator')), sent })
    } else detail = !row.ref
      ? uiText('attachments-view.copy-the-pdf-as-a-local-attachment')
      : action.choice.kind === 'new'
        ? uiText('attachments-view.create-a-parent-item-and-attach-this')
        : uiText('attachments-view.attach-the-standalone-pdf-to-the-selected')
    section.append(element(doc, 'p', '', detail))
    const actions = element(doc, 'div', 'jdx-manager-actions')
    actions.append(button(action.kind === 'lookup' ? uiText('attachments-view.confirm-lookup') : uiText('attachments-view.confirm-change'),
      () => complete(action), { key: 'pdf-confirm', primary: true }),
    button(uiText('dialog.cancel'), () => { confirmation = undefined; render(`apply:${row.id}`) }, { key: 'cancel-confirm' }))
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
      row.matches.length ? uiText('attachments-view.local-matches', { length: row.matches.length }) : ''))
    item.append(heading)
    const body = element(doc, 'div', 'jdx-att-row-body')
    item.append(body)
    if (!row.evidence) {
      body.append(element(doc, 'p', 'jdx-im-note', uiText('attachments-view.this-pdf-is-unreadable-already-attached-or')))
      return item
    }
    const evidence = row.evidence
    const sources = { metadata: uiText('attachments-view.pdf-metadata'), 'first-page': uiText('attachments-view.first-page'), filename: uiText('attachments-view.filename') }
    const details = [evidence.title, evidence.firstAuthor, evidence.year, ...evidence.dois].filter(Boolean)
    const origin = element(doc, 'p', 'jdx-im-note', [sources[evidence.titleSource], ...details].join(' · '))
    origin.dataset.attEvidenceSource = evidence.titleSource
    body.append(origin)
    if (evidence.firstPageTitle && evidence.firstPageTitle !== evidence.title) {
      body.append(element(doc, 'p', 'jdx-im-note', [sources['first-page'], evidence.firstPageTitle].join(' · ')))
    }
    if (row.problem === 'read-error') body.append(element(doc, 'p', 'jdx-im-note', uiText('attachments-view.first-page-text-is-unavailable-this-preview')))
    if (result) {
      if (result.operation === 'copy' && result.status === 'applied') body.append(element(doc, 'p', 'jdx-im-note', uiText('attachments-view.the-local-attachment-is-saved-check-zotero')))
      body.append(button(uiText('attachments-view.view-receipt'), () => selectTab(2), { key: `receipt:${row.id}` }))
      return item
    }
    const locked = !row.canWrite || !service.storageAvailable
    if (row.matches.length) {
      body.append(element(doc, 'h3', '', uiText('attachments-view.existing-items')))
      const matchGroup = element(doc, 'div', 'jdx-att-choices')
      for (const match of row.matches) {
        const reasons = [...match.evidence.map(matchText), match.conflict ? uiText('attachments-view.conflicting-evidence') : '',
          match.editable ? '' : uiText('favorite-dialog.read-only')].filter(Boolean).join(' · ')
        matchGroup.append(choiceControl(row, { kind: 'parent', ref: match.ref }, match.title, reasons, locked || !match.editable))
      }
      body.append(matchGroup)
    }
    if (row.ref) {
      const finder = element(doc, 'div', 'jdx-manager-actions')
      finder.append(button(uiText('attachments-view.find-metadata'), () => confirm({ kind: 'lookup', row }),
        { key: `lookup:${row.id}`, disabled: Boolean(controller || !service.describeRecognition(row)) }))
      if (evidence.dois.length === 1 && evidence.title) finder.append(button(uiText('attachments-view.search-by-title'),
        () => confirm({ kind: 'lookup', row, alternative: true }), { key: `title-lookup:${row.id}`, disabled: Boolean(controller) }))
      body.append(finder)
      const remote = lookups.get(row)
      if (remote?.statuses.length) {
        body.append(element(doc, 'p', 'jdx-im-note', remote.statuses.map(entry =>
          [providerText(entry.provider), stageText(entry.stage), lookupText(entry.status, entry.stage)].join(' · ')).join(' | ')))
      }
      if (remote?.candidates.length) body.append(element(doc, 'h3', '', uiText('attachments-view.bibliographic-candidates')))
      const remoteGroup = element(doc, 'div', 'jdx-att-choices')
      for (const match of remote?.candidates ?? []) {
        const record = match.candidate
        const authors = record.authors?.map(author => 'literal' in author ? author.literal : [author.given, author.family].filter(Boolean).join(' ')).join(' · ')
        const reasons = [providerText(record.provider), typeText(record.itemType), authors || record.firstAuthor, record.year, record.doi,
          ...match.conflicts.map(evidenceText)].filter(Boolean).join(' · ')
        remoteGroup.append(choiceControl(row, { kind: 'new', candidateID: record.id }, record.title, reasons, locked))
      }
      if (evidence.title) remoteGroup.append(choiceControl(row, { kind: 'new' },
        uiText('attachments-view.create-an-item-from-the-local-title'), evidence.title, locked))
      body.append(remoteGroup)
    }
    const selected = choices.get(row)
    if (row.ref || row.matches.length) {
      const actions = element(doc, 'div', 'jdx-manager-actions')
      actions.append(button(row.ref ? uiText('attachments-view.apply-selected-action') : uiText('attachments-view.copy-to-selected-item'),
        () => { if (selected) confirm({ kind: 'apply', row, choice: selected }) },
        { key: `apply:${row.id}`, disabled: Boolean(controller || locked || !selected), primary: true }))
      body.append(actions)
    } else body.append(element(doc, 'p', 'jdx-im-note', uiText('attachments-view.no-item-in-the-selection-matched-this')))
    const confirmSection = displayConfirmation(row)
    if (confirmSection) body.append(confirmSection)
    return item
  }

  function renderReceipt(receipt: AttachmentReceipt) {
    const entry = element(doc, 'article', 'jdx-att-receipt')
    const description = element(doc, 'div')
    const operation = receipt.operation === 'copy' ? uiText('attachments-view.attachment-copy') : receipt.operation === 'reparent'
      ? uiText('attachments-view.attach-to-existing-item') : uiText('attachments-view.parent-created')
    description.append(element(doc, 'h3', '', receipt.fileName), element(doc, 'p', 'jdx-im-note',
      [operation, receiptStatusText(receipt.status), new Date(receipt.createdAt).toLocaleString()].join(' · ')))
    if (receipt.reason) description.append(element(doc, 'p', 'jdx-im-note', failureText(receipt.reason)))
    const actions = element(doc, 'div', 'jdx-manager-actions')
    if (receipt.parent) actions.append(button(uiText('attachments-view.open-parent-item'), () => {
      run(() => host.openItem(receipt.parent!, options.sourceWindow), '')
    }, { key: `parent:${receipt.id}`, disabled: Boolean(controller) }))
    if (receipt.status === 'verify' && receipt.attachment) {
      actions.append(button(uiText('attachments-view.locate-attachment'), () => {
        run(() => service.openAttachment(receipt.attachment!, options.sourceWindow), '')
      }, { key: `attachment:${receipt.id}`, disabled: Boolean(controller) }))
    }
    if (receipt.status === 'applied') actions.append(button(uiText('attachments-view.undo'), () => {
      run(async signal => { await service.undo(receipt.id, signal); status = uiText('attachments-view.attachment-operation-undone') }, '')
    }, { key: `undo:${receipt.id}`, disabled: Boolean(controller || !service.storageAvailable) }))
    if (receipt.status === 'verify') actions.append(button(uiText('attachments-view.mark-reviewed'), () => {
      run(async () => { await service.acknowledge(receipt.id); status = uiText('attachments-view.receipt-marked-reviewed') }, '')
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
      ? button(uiText('attachments-view.preview-standalone-pdfs'), previewStandalone, { key: 'preview', disabled: Boolean(controller || !refs.length) })
      : button(uiText('attachments-view.choose-folder-and-preview'), previewFolder, { key: 'folder', disabled: Boolean(controller) }))
    if (controller) bar.append(button(uiText('ui.stop'), () => controller?.abort(), { key: 'stop' }))
    message.textContent = status || (!service.storageAvailable ? uiText('attachments-view.attachment-receipts-are-loading-or-unavailable') : '')
    panel.setAttribute('aria-busy', String(Boolean(controller)))
    panel.replaceChildren()
    if (tab === 'receipts') {
      const receipts = service.listReceipts()
      panel.append(...receipts.slice(0, limit).map(renderReceipt))
      if (!receipts.length) panel.append(element(doc, 'p', 'jdx-im-note', uiText('attachments-view.no-attachment-receipts-yet')))
      if (receipts.length > limit) panel.append(button(uiText('attachments-view.show-more'), () => { limit += 24; render() }, { key: 'more' }))
    } else {
      const rows = previews[tab]
      if (tab === 'folder' && folder) panel.append(element(doc, 'p', 'jdx-im-note jdx-att-path', folder))
      panel.append(...rows.slice(0, limit).map(renderPreview))
      if (rows.length > limit) panel.append(button(uiText('attachments-view.show-more'), () => { limit += 24; render() }, { key: 'more' }))
      if (!rows.length) {
        const empty = tab === 'standalone' ? refs.length
          ? hasPreviewedStandalone ? uiText('attachments-view.there-are-no-pdfs-to-preview') : uiText('attachments-view.the-preview-reads-pdf-first-pages-and')
          : uiText('attachments-view.in-zotero-select-a-standalone-pdf-and')
          : hasPreviewedFolder ? uiText('attachments-view.the-selected-folder-contains-no-pdfs')
            : uiText('attachments-view.match-selected-items-by-filename-and-first')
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
