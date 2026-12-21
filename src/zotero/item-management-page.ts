import { managedFields, refKey, type FieldChange, type ItemPlan, type MatchedCandidate } from '@/item-management/model'
import { copyTextToClipboard } from './connection-display'
import type { ItemManagementWindow } from './item-management-window'
import type { ItemManagementController, LookupOptions } from './item-management/controller'
import {
  changeFieldText, changeSource, evidenceText, fieldText, findingText, lookupFailed, lookupText, precisionText,
  providerText, rawText, resultText, selectFilters, stageText, typeText, writeReasonText,
} from './item-management/copy'
import type { BatchReceipt, ItemWriteResult } from './item-management/receipts'
import { mountItemExportControls } from './item-management/exports-ui'
import { mountAttachmentManagement } from './item-management/attachments-view'
import { localizeManagerStaticContent } from './manager-localization'
import type { ZoteroLike } from './runtime'
import { getUiLocale, initializeUiLocale, observeTheme, uiText } from './ui-preferences'
import { createChevron } from './ui/chevron'
import { createJdxSelect } from './ui/select'

type Confirmation = { kind: 'lookup'; options: LookupOptions; version: number }
  | { kind: 'apply'; ids: string[]; version: number }

const namespace = 'http://www.w3.org/1999/xhtml'
const pageSize = 24
const separator = ' · '
const untitled = () => uiText('item-management.untitled-item')
const changeKey = (change: FieldChange) => JSON.stringify([change.id, change.before, change.after])
const unsuccessful = (entry: ItemWriteResult) => !['applied', 'unchanged', 'reviewed'].includes(entry.status)

export function mountItemManagement(doc: Document, zotero: ZoteroLike, controller: ItemManagementController) {
  const byId = <T extends HTMLElement = HTMLElement>(name: string) => doc.getElementById(`item-management-${name}`) as T
  const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = '') => {
    const element = doc.createElementNS(namespace, tag) as HTMLElementTagNameMap[K]
    if (text) element.textContent = text
    if (className) element.className = className
    return element
  }
  const button = (label: string, perform: () => void, focusKey?: string) => {
    const element = node('button', label)
    element.type = 'button'
    element.addEventListener('click', perform)
    if (focusKey) element.dataset.focusKey = focusKey
    return element
  }
  const actionGroup = (...buttons: HTMLButtonElement[]) => {
    const group = node('div', '', 'jdx-manager-actions')
    group.append(...buttons)
    return group
  }
  const title = byId('title')
  const list = byId('items')
  const detail = byId('detail')
  const history = byId('history')
  const receiptSection = byId('receipts')
  const receiptList = byId('batches')
  const scope = byId('scope')
  const selection = byId('selection')
  const confirmation = byId('confirm')
  const status = byId('status')
  const progress = byId<HTMLProgressElement>('progress')
  const refresh = byId<HTMLButtonElement>('refresh')
  const duplicates = byId<HTMLButtonElement>('duplicates')
  const children = byId<HTMLInputElement>('children')
  const attachmentButton = byId<HTMLButtonElement>('attachments-button')
  const attachments = byId('attachments')
  const exportButton = byId<HTMLButtonElement>('export-button')
  const exportPanel = byId('export-panel')
  const citationButton = byId<HTMLButtonElement>('citation-button')
  const citationPanel = byId('citation-panel')
  const repreview = byId<HTMLButtonElement>('repreview')
  const lookup = byId<HTMLButtonElement>('lookup')
  const apply = byId<HTMLButtonElement>('apply')
  const stop = byId<HTMLButtonElement>('stop')
  const previous = byId<HTMLButtonElement>('previous')
  const next = byId<HTMLButtonElement>('next')
  const filter = createJdxSelect(byId('filter'), { ariaLabel: uiText('item-management.filter-check-results') })
  filter.setOptions(selectFilters(), 'all')

  let state = controller.getState()
  let activeKey: string | undefined
  let page = 0
  let showHistory = false
  let panel: 'attachments' | 'exports' | 'citation' | undefined
  const excludedCitationKeys = new Set<string>()
  let disposeExports: (() => void) | undefined
  let attachmentView: ReturnType<typeof mountAttachmentManagement> | undefined
  let confirm: Confirmation | undefined
  let confirmOrigin: HTMLElement | null = null
  let lastOperation: BatchReceipt | undefined
  let operationFocus = false
  let notice: { text: string; failed?: boolean } | undefined
  const overrides = new Map<string, boolean>()
  const lookupOptionsByItem = new Map<string, LookupOptions>()
  const expandedBatches = new Set<string>()
  const selected = (change: FieldChange) => overrides.get(changeKey(change)) ?? change.selected
  const busy = () => state.phase !== 'ready'

  function clearTransient() {
    confirm = undefined
    confirmOrigin = null
    notice = undefined
  }

  function cancelConfirmation() {
    const previousFocus = confirmOrigin
    confirm = undefined
    confirmOrigin = null
    render()
    if (previousFocus?.isConnected) previousFocus.focus()
    else if (previousFocus?.dataset.focusKey) focusByKey(previousFocus.dataset.focusKey)
  }

  function focusByKey(key: string) {
    for (const element of Array.from(doc.querySelectorAll<HTMLElement>('[data-focus-key]'))) {
      if (element.dataset.focusKey === key && !element.matches(':disabled')) { element.focus({ preventScroll: true }); return true }
    }
    return false
  }

  function startLookup(options: LookupOptions = {}) {
    if (busy() || !controller.describeLookup(options).length) return
    confirmOrigin = doc.activeElement as HTMLElement | null
    confirm = { kind: 'lookup', options, version: state.plan.version }
    notice = undefined
    render()
    byId('confirm-heading').focus()
  }

  function lookupStatus(item: ItemPlan) { return item.lookup?.statuses.some(entry => lookupFailed(entry.status)) ?? false }
  function needsReview(item: ItemPlan) {
    return (item.candidates.length > 0 && !item.selectedCandidateID) || item.findings.some(finding => finding.kind === 'conflict')
  }
  function recentResult(item: ItemPlan) {
    return state.lastReceipt?.results.find(entry => refKey(entry.ref) === refKey(item.snapshot))
  }
  function filteredItems() {
    const rows = state.plan.items
    switch (filter.getValue()) {
      case 'changes': return rows.filter(item => item.changes.length)
      case 'review': return rows.filter(needsReview)
      case 'failed': return rows.filter(item => {
        const result = recentResult(item)
        return lookupStatus(item) || Boolean(result && unsuccessful(result))
      })
      default: return rows
    }
  }

  function renderItems() {
    const items = filteredItems()
    const activeIndex = items.findIndex(item => refKey(item.snapshot) === activeKey)
    if (activeIndex >= 0) page = Math.floor(activeIndex / pageSize)
    const pages = Math.ceil(items.length / pageSize)
    page = Math.max(0, Math.min(page, pages - 1))
    const visible = items.slice(page * pageSize, (page + 1) * pageSize)
    if (activeIndex < 0) activeKey = visible[0] ? refKey(visible[0].snapshot) : undefined
    const rows = visible.map(item => {
      const key = refKey(item.snapshot)
      const row = node('li')
      const control = button('', () => {
        if (activeKey === key) return
        activeKey = key
        render()
      }, `item-${key}`)
      control.dataset.itemKey = key
      control.tabIndex = key === activeKey ? 0 : -1
      if (key === activeKey) control.setAttribute('aria-current', 'true')
      const content = node('span')
      const description = []
      const result = recentResult(item)
      if (result) description.push(resultText(result.status))
      if (item.findings.length) description.push(uiText('item-management.findings', { count: item.findings.length }))
      if (item.changes.length) description.push(uiText('item-management.suggestions', { count: item.changes.length }))
      if (needsReview(item)) description.push(uiText('item-management.needs-review'))
      if (lookupStatus(item)) description.push(uiText('item-management.lookup-can-be-retried'))
      if (!item.snapshot.editable) description.push(uiText('favorite-dialog.read-only'))
      content.append(node('span', item.snapshot.title || untitled(), 'jdx-im-row-title'),
        node('span', description.join(separator) || uiText('item-management.no-findings'), 'jdx-im-note jdx-im-row-note'))
      control.append(content, createChevron(doc, 'jdx-im-row-chevron', 'right'))
      row.append(control)
      return row
    })
    const scroll = list.scrollTop
    list.replaceChildren(...rows)
    list.hidden = !rows.length
    list.scrollTop = scroll
    byId('pages').hidden = pages <= 1
    byId('page-number').textContent = uiText('item-management.page-of', { value: page + 1, pages })
    previous.disabled = page <= 0
    next.disabled = page >= pages - 1
    const empty = byId('empty')
    empty.hidden = Boolean(rows.length) || state.phase === 'scanning'
    empty.textContent = state.plan.items.length ? uiText('item-management.no-items-match-this-filter')
      : uiText('item-management.select-bibliographic-items-in-zotero-then-refresh')
    return visible.find(item => refKey(item.snapshot) === activeKey)
  }

  function compare(before: string, after: string, actual?: string) {
    const values = node('dl', '', 'jdx-im-change-values')
    for (const [label, value] of [[uiText('item-management.current'), before], [uiText('item-management.proposed'), after], [uiText('item-management.actual'), actual]] as const) {
      if (value === undefined) continue
      const column = node('div')
      column.append(node('dt', label, 'jdx-im-note'), node('dd', rawText(value), label === uiText('item-management.proposed') ? 'jdx-im-effective' : ''))
      values.append(column)
    }
    return values
  }

  function copyValue(value: string, kind: 'citation' | 'doi') {
    void copyTextToClipboard(zotero, value).then(copied => {
      notice = copied ? { text: kind === 'doi' ? uiText('item-management.doi-copied') : uiText('item-management.citation-key-copied') }
        : { text: uiText('item-management.could-not-access-the-clipboard-select-the'), failed: true }
      renderControls()
    })
  }

  function candidateOption(item: ItemPlan, matched: MatchedCandidate) {
    const { candidate, confidence, hits, conflicts } = matched
    const key = refKey(item.snapshot)
    const row = node('label', '', 'jdx-im-choice')
    const input = node('input')
    input.type = 'radio'
    input.name = 'item-management-candidate'
    input.checked = item.selectedCandidateID === candidate.id
    input.disabled = busy() || Boolean(confirm)
    input.dataset.focusKey = `candidate-${candidate.id}`
    input.addEventListener('change', () => {
      clearTransient()
      controller.chooseCandidate(key, candidate.id)
    })
    const text = node('span')
    const sources = [...new Set(candidate.origins.map(origin => providerText(origin.provider)))].join(' / ') || providerText(candidate.provider)
    const publication = candidate.publication || candidate.fields.publicationTitle || candidate.fields.proceedingsTitle
    text.append(node('span', candidate.title || untitled(), 'jdx-im-change-label'))
    text.append(node('span', [sources, typeText(candidate.itemType), publication, candidate.firstAuthor, candidate.fields.date || candidate.year,
      candidate.datePrecision ? precisionText(candidate.datePrecision) : undefined].filter(Boolean).join(separator), 'jdx-im-note'))
    if (candidate.doi) text.append(node('span', candidate.doi, 'jdx-im-note'))
    const assessment = confidence === 'high' ? uiText('item-management.high-confidence-match') : uiText('item-management.review-required')
    text.append(node('span', assessment, 'jdx-im-note'))
    if (hits.length) text.append(node('span', uiText('item-management.matches', { hits: hits.map(evidenceText).join(uiText('common.separator')) }), 'jdx-im-note'))
    if (conflicts.length) text.append(node('span', uiText('item-management.review', { conflicts: conflicts.map(evidenceText).join(uiText('common.separator')) }), 'jdx-im-note'))
    row.append(input, text)
    return row
  }

  function candidates(item: ItemPlan) {
    const section = node('section')
    section.append(node('h3', uiText('item-management.metadata-candidates')))
    if (!item.selectedCandidateID) section.append(node('p', uiText('item-management.select-a-candidate-to-compare-fields'), 'jdx-im-note'))
    const group = node('div')
    group.setAttribute('role', 'radiogroup')
    group.setAttribute('aria-label', uiText('item-management.choose-candidate-record'))
    group.append(...item.candidates.map(candidate => candidateOption(item, candidate)))
    section.append(group)
    if (item.selectedCandidateID && (item.candidates.length > 1 || item.candidates[0].confidence !== 'high')) {
      const automatic = button(uiText('item-management.reset-to-automatic-matching'), () => {
        clearTransient()
        controller.chooseCandidate(refKey(item.snapshot), null)
      }, 'auto-candidate')
      automatic.disabled = busy() || Boolean(confirm)
      section.append(actionGroup(automatic))
    }
    const candidate = item.candidates.find(entry => entry.candidate.id === item.selectedCandidateID)?.candidate
    if (!candidate) return { choices: section }
    const differences = node('section')
    differences.append(node('h3', uiText('item-management.read-only-comparison')))
    const fields = [
      { label: fieldText('title'), before: item.snapshot.title, after: candidate.title },
      { label: uiText('item-management.first-author'), before: item.snapshot.firstAuthor, after: candidate.firstAuthor },
      ...(candidate.publication && candidate.publication !== candidate.fields.publicationTitle && candidate.publication !== candidate.fields.proceedingsTitle
        ? [{ label: fieldText('publicationTitle'), before: item.snapshot.fields.publicationTitle || item.snapshot.fields.proceedingsTitle || '', after: candidate.publication }] : []),
      ...managedFields.flatMap(field => {
        const after = candidate.fields[field]
        if (!after || item.changes.some(change => change.field === field && change.after === after)) return []
        return [{ label: fieldText(field), before: item.snapshot.fields[field] ?? '', after }]
      }),
    ]
    for (const field of fields) {
      const row = node('div')
      row.append(node('strong', field.label), compare(field.before, field.after))
      differences.append(row)
    }
    if (candidate.doi) differences.append(actionGroup(button(uiText('item-management.copy-candidate-doi'), () => copyValue(candidate.doi!, 'doi'), 'copy-doi')))
    return { choices: section, differences }
  }

  function renderChanges(item: ItemPlan) {
    const section = node('section')
    section.append(node('h3', uiText('item-management.field-suggestions')))
    if (!item.changes.length) {
      section.append(node('p', uiText('item-management.no-changes-to-apply'), 'jdx-im-note'))
      return section
    }
    const allowed = item.snapshot.editable && state.storageAvailable && !busy() && !confirm
    if (allowed) {
      const fills = button(uiText('item-management.select-empty-fields'), () => {
        for (const change of item.changes) {
          if (change.before || item.changes.some(other => other.field === change.field && other.id !== change.id)) continue
          overrides.set(changeKey(change), true)
        }
        render()
      }, 'select-fills')
      fills.disabled = !item.changes.some(change => !change.before && !selected(change) && item.changes.filter(other => other.field === change.field).length === 1)
      const clear = button(uiText('item-management.clear-field-choices'), () => {
        for (const change of item.changes) overrides.set(changeKey(change), false)
        render()
      }, 'clear-fields')
      clear.disabled = !item.changes.some(selected)
      section.append(actionGroup(fills, clear))
    }
    const rows = node('div')
    for (const [index, change] of item.changes.entries()) {
      const row = node('div', '', 'jdx-im-choice')
      const checkbox = node('input')
      checkbox.type = 'checkbox'
      checkbox.id = `item-management-change-${index}`
      checkbox.checked = item.snapshot.editable && selected(change)
      checkbox.disabled = !allowed
      checkbox.dataset.changeId = change.id
      checkbox.dataset.focusKey = `change-${change.id}`
      checkbox.setAttribute('aria-label', `${changeFieldText(change.field, change.before)}${separator}${change.after}`)
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) {
          for (const other of item.changes.filter(other => other.field === change.field && other.id !== change.id)) overrides.set(changeKey(other), false)
        }
        overrides.set(changeKey(change), checkbox.checked)
        render()
      })
      const value = node('div')
      const label = node('label', changeFieldText(change.field, change.before), 'jdx-im-change-label')
      label.htmlFor = checkbox.id
      value.append(label, compare(change.before, change.after),
        node('span', changeSource(change.ruleOrSource), 'jdx-im-note'))
      row.append(checkbox, value)
      rows.append(row)
    }
    section.append(rows)
    return section
  }

  function formatTime(value: string | number) {
    const date = new Date(value)
    return Number.isFinite(date.valueOf()) ? new Intl.DateTimeFormat(getUiLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(date) : ''
  }

  function renderDetail(item: ItemPlan | undefined) {
    const scroll = detail.scrollTop
    const sameItem = item && detail.dataset.itemKey === refKey(item.snapshot)
    if (!item) { detail.replaceChildren(); delete detail.dataset.itemKey; return }
    const { snapshot, findings } = item
    const key = refKey(snapshot)
    detail.dataset.itemKey = key
    const head = node('div', '', 'jdx-im-detail-header')
    const heading = node('h2', snapshot.title || untitled())
    head.append(heading, node('p', [typeText(snapshot.itemType), snapshot.firstAuthor, snapshot.year].filter(Boolean).join(separator), 'jdx-im-note'))
    if (!snapshot.editable) head.append(node('p', uiText('item-management.this-library-or-item-is-read-only'), 'jdx-im-note'))
    const keyLine = node('p', '', 'jdx-im-note jdx-im-inline')
    keyLine.append(node('span', uiText('item-management.citation-key')), node('strong', snapshot.citationKey || uiText('item-management.not-set')))
    head.append(keyLine)
    const actions = [button(uiText('item-management.open-in-zotero'), () => { void controller.openItem(snapshot) }, 'open-item')]
    if (snapshot.citationKey) actions.push(button(uiText('item-management.copy-citation-key'), () => copyValue(snapshot.citationKey!, 'citation'), 'copy-key'))
    const exact = controller.describeLookup({ itemKey: key })[0]
    const alternative = controller.describeLookup({ itemKey: key, alternative: true })[0]
    if (exact?.kind === 'doi' && alternative) {
      actions.push(button(uiText('item-management.find-alternative-records'), () => startLookup({ itemKey: key, alternative: true }), 'alternative-lookup'))
    }
    if (exact && lookupStatus(item)) {
      actions.push(button(uiText('item-management.retry-lookup'), () => startLookup({ ...lookupOptionsByItem.get(key), itemKey: key }), 'retry-lookup'))
    }
    actions.forEach((action, index) => { action.disabled = index > 0 && (busy() || Boolean(confirm)) })
    head.append(actionGroup(...actions))
    const local = node('section')
    local.append(node('h3', uiText('item-management.local-checks')))
    if (findings.length) {
      const findingsList = node('ul', '', 'jdx-im-list-text')
      findingsList.append(...findings.map(finding => node('li', [findingText(finding), finding.suggestion].filter(Boolean).join(separator))))
      local.append(findingsList)
    } else local.append(node('p', uiText('item-management.no-fields-flagged-for-review'), 'jdx-im-note'))
    const candidate = item.candidates.length ? candidates(item) : undefined
    detail.replaceChildren(head, ...(candidate ? [candidate.choices] : []), renderChanges(item), local)
    if (item.lookup) {
      const online = node('section')
      online.append(node('h3', uiText('item-management.lookup-results')))
      const states = node('ul', '', 'jdx-im-list-text')
      for (const entry of item.lookup.statuses) {
        states.append(node('li', [providerText(entry.provider), stageText(entry.stage), lookupText(entry.status, entry.stage),
          entry.agency, entry.code, formatTime(entry.checkedAt)].filter(Boolean).join(separator)))
      }
      if (states.children.length) online.append(states)
      if (item.lookup.resolvedDOI) online.append(node('p', `${uiText('item-management.resolved-doi')}${separator}${item.lookup.resolvedDOI}`))
      if (!item.candidates.length) online.append(node('p', uiText('item-management.no-candidate-records-to-compare'), 'jdx-im-note'))
      detail.append(online)
    }
    if (candidate?.differences) detail.append(candidate.differences)
    if (state.duplicates) {
      const section = node('section')
      section.append(node('h3', uiText('item-management.potential-duplicates-in-this-library')))
      const matches = state.duplicates.get(key) ?? []
      const reason = {
        doi: 'DOI', isbn: 'ISBN', bibliographic: uiText('item-management.title-author-and-year'),
        'title-author': uiText('item-management.title-and-author'), 'title-year': uiText('item-management.title-and-year'),
        'preprint-version': uiText('item-management.possible-preprint-and-published-version'),
        'different-edition': uiText('item-management.different-editions'),
        'different-type': uiText('item-management.different-item-types'),
        'conflicting-identifiers': uiText('item-management.conflicting-identifiers'),
        'weak-evidence': uiText('item-management.review-limited-evidence'),
      }
      for (const entry of matches) {
        const row = node('p', '', 'jdx-im-inline')
        row.dataset.duplicateKey = refKey(entry.ref)
        row.append(button(entry.title || untitled(), () => { void controller.openItem(entry.ref) }, `duplicate-${refKey(entry.ref)}`),
          node('span', [typeText(entry.itemType), entry.firstAuthor, entry.year, entry.edition,
            ...entry.evidence.map(evidence => reason[evidence]), ...entry.cautions.map(caution => reason[caution])].filter(Boolean).join(separator), 'jdx-im-note'))
        section.append(row)
      }
      if (!matches.length) section.append(node('p', uiText('item-management.no-candidates-found-in-this-library'), 'jdx-im-note'))
      const nativeView = button(uiText('item-management.open-zotero-duplicate-items'), () => {
        void controller.openDuplicates(snapshot.libraryID)
      }, 'native-duplicates')
      nativeView.dataset.itemManagementOpenDuplicates = ''
      section.append(actionGroup(nativeView))
      detail.append(section)
    }
    detail.scrollTop = sameItem ? scroll : 0
  }

  function resultSummary(batch: BatchReceipt) {
    const counts = new Map<string, number>()
    for (const entry of batch.results) {
      const label = entry.status === 'applied' && batch.operation === 'undo' ? uiText('item-management.undone') : resultText(entry.status)
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    return [...counts.entries()].map(([label, count]) => uiText('item-management.symbol', { label, count })).join(separator)
  }

  function receiptDetails(batch: BatchReceipt) {
    const body = node('div', '', 'jdx-im-batch-body')
    if (batch.results.some(entry => entry.canUndo)) {
      const undo = button(uiText('item-management.undo-this-batch'), () => {
        clearTransient()
        void controller.undo(batch.id)
        stop.focus()
      }, `undo-${batch.id}`)
      undo.dataset.undoBatchId = batch.id
      undo.disabled = busy() || !state.storageAvailable
      body.append(actionGroup(undo))
    }
    const titles = new Map(state.plan.items.map(item => [refKey(item.snapshot), item.snapshot.title]))
    for (const entry of batch.results) {
      const key = refKey(entry.ref)
      const row = node('div', '', 'jdx-im-batch-result')
      const label = entry.status === 'applied' && batch.operation === 'undo' ? uiText('item-management.undone') : resultText(entry.status)
      row.append(node('strong', titles.get(key) || uiText('item-management.item', { itemKey: entry.ref.itemKey })),
        node('p', [label, entry.reason ? writeReasonText(entry.reason) : undefined].filter(Boolean).join(separator), 'jdx-im-note'))
      for (const change of entry.changes) {
        const values = compare(change.before, change.after, change.actual)
        values.setAttribute('aria-label', fieldText(change.field))
        const lines = node('div')
        lines.append(node('span', fieldText(change.field), 'jdx-im-note'), values)
        row.append(lines)
      }
      const actions = [button(uiText('item-management.open-in-zotero'), () => { void controller.openItem(entry.ref) }, `open-${batch.id}-${key}`)]
      if (entry.status === 'review') {
        const acknowledge = button(uiText('item-management.mark-as-reviewed'), () => { void controller.acknowledge(batch.id, entry.ref) }, `review-${batch.id}-${key}`)
        acknowledge.disabled = busy() || !state.storageAvailable
        actions.push(acknowledge)
      }
      row.append(actionGroup(...actions))
      body.append(row)
    }
    return body
  }

  function renderHistory() {
    if (!showHistory) return
    const batches = state.lastReceipt && !state.batches.some(batch => batch.id === state.lastReceipt?.id)
      ? [state.lastReceipt, ...state.batches] : state.batches
    if (!batches.length) {
      receiptList.replaceChildren(node('p', uiText('item-management.there-are-no-batch-receipts-for-the'), 'jdx-im-note'))
      return
    }
    const scroll = receiptSection.scrollTop
    receiptList.replaceChildren(...batches.map(batch => {
      const receipt = node('details', '', 'jdx-im-batch')
      receipt.dataset.batchId = batch.id
      receipt.open = expandedBatches.has(batch.id)
      let body: HTMLElement | undefined
      receipt.addEventListener('toggle', () => {
        if (!receipt.isConnected) return
        if (receipt.open) {
          expandedBatches.add(batch.id)
          if (!body) { body = receiptDetails(batch); receipt.append(body) }
        } else {
          expandedBatches.delete(batch.id)
          body?.remove()
          body = undefined
        }
      })
      const summary = node('summary')
      summary.dataset.focusKey = `receipt-${batch.id}`
      const text = node('div')
      text.append(node('strong', [batch.operation === 'apply' ? uiText('item-management.applied-batch') : uiText('item-management.undo-batch'), formatTime(batch.createdAt)].join(separator)),
        node('p', resultSummary(batch), 'jdx-im-note'))
      summary.append(createChevron(doc, 'jdx-im-receipt-chevron', 'right'), text)
      receipt.append(summary)
      if (receipt.open) { body = receiptDetails(batch); receipt.append(body) }
      return receipt
    }))
    receiptSection.scrollTop = scroll
  }

  function renderConfirm() {
    confirmation.hidden = !confirm
    if (!confirm) { confirmation.replaceChildren(); return }
    const pending = confirm
    const cancel = button(uiText('item-management.back'), cancelConfirmation, 'cancel-confirm')
    const heading = node('h3', pending.kind === 'apply'
      ? uiText('item-management.review-selected-changes')
      : uiText('item-management.query-data-sent-to-bibliographic-services'))
    heading.tabIndex = -1
    heading.id = 'item-management-confirm-heading'
    if (pending.kind === 'apply') {
      const rows = selectedEntries()
      const count = rows.reduce((total, row) => total + row.changes.length, 0)
      const replacements = rows.flatMap(({ item, changes }) => changes.filter(change => change.before).map(change => ({ item, change })))
      const execute = button(uiText('item-management.confirm-apply'), () => {
        clearTransient()
        void controller.apply(pending.version, pending.ids)
        stop.focus()
      }, 'confirm-apply')
      execute.id = 'item-management-confirm-apply'
      execute.className = 'jdx-manager-primary'
      confirmation.replaceChildren(heading,
        node('p', uiText('item-management.apply', { items: rows.length, count, replaced: replacements.length })))
      if (replacements.length) {
        const impacts = node('ul', '', 'jdx-im-list-text jdx-im-query-list')
        impacts.tabIndex = 0
        for (const { item, change } of replacements) {
          const impact = node('li')
          impact.append(node('strong', [item.snapshot.title || untitled(), fieldText(change.field)].join(separator)), compare(change.before, change.after))
          impacts.append(impact)
        }
        confirmation.append(impacts)
      }
      confirmation.append(actionGroup(cancel, execute))
      return
    }
    const descriptions = controller.describeLookup(pending.options)
    const data = node('ul', '', 'jdx-im-list-text jdx-im-query-list')
    data.tabIndex = 0
    for (const entry of descriptions) {
      const input = entry.kind === 'doi' ? [entry.doi] : [entry.title, entry.firstAuthor, entry.year]
      const providers = entry.providers.filter(provider => provider !== 'doaj').map(providerText).join(' / ')
      data.append(node('li', [providers, ...input].filter(Boolean).join(separator)))
      if (entry.kind === 'bibliographic' && entry.providers.includes('doaj')) data.append(node('li', ['DOAJ', entry.title].join(separator)))
    }
    const execute = button(uiText('item-management.start-lookup'), () => {
      for (const entry of descriptions) lookupOptionsByItem.set(refKey(entry.ref), pending.options)
      clearTransient()
      void controller.lookup(pending.options)
      stop.focus()
    }, 'confirm-lookup')
    execute.id = 'item-management-confirm-lookup'
    execute.className = 'jdx-manager-primary'
    confirmation.replaceChildren(heading, data)
    if (descriptions.some(entry => entry.kind === 'doi')) {
      const label = node('label', '', 'jdx-im-inline')
      const translator = node('input')
      translator.type = 'checkbox'
      translator.checked = pending.options.useTranslator ?? false
      translator.dataset.focusKey = 'lookup-translator'
      translator.addEventListener('change', () => {
        pending.options = { ...pending.options, useTranslator: translator.checked }
        render()
      })
      label.append(translator, doc.createTextNode(uiText('item-management.also-use-the-zotero-search-translator-for')))
      confirmation.append(label)
    }
    if (controller.describeLookup({ ...pending.options, chineseSource: true }).some(entry => entry.providers.includes('doaj'))) {
      const label = node('label', '', 'jdx-im-inline')
      const enabled = node('input')
      enabled.type = 'checkbox'
      enabled.checked = pending.options.chineseSource ?? false
      enabled.dataset.focusKey = 'lookup-chinese-source'
      enabled.addEventListener('change', () => {
        pending.options = { ...pending.options, chineseSource: enabled.checked }
        render()
      })
      label.append(enabled, doc.createTextNode(uiText('item-management.also-search-doaj-for-chinese-journal-articles')))
      confirmation.append(label)
    }
    confirmation.append(actionGroup(cancel, execute))
  }

  function selectedEntries() {
    return state.plan.items.flatMap(item => {
      if (!item.snapshot.editable) return []
      const changes = item.changes.filter(selected)
      return changes.length ? [{ item, changes }] : []
    })
  }

  function renderControls() {
    const changes = selectedEntries()
    const count = changes.reduce((total, row) => total + row.changes.length, 0)
    const locked = busy() || Boolean(confirm)
    refresh.disabled = locked
    duplicates.disabled = locked || !state.plan.items.length
    duplicates.hidden = Boolean(panel) || showHistory
    attachmentButton.disabled = locked
    exportButton.disabled = locked
    citationButton.disabled = locked
    children.disabled = locked
    children.checked = state.collections?.includeChildren ?? false
    byId('children-label').hidden = !state.collections || Boolean(panel)
    filter.setDisabled(Boolean(confirm))
    lookup.hidden = showHistory || busy() || Boolean(confirm)
    lookup.disabled = !controller.describeLookup().length
    apply.hidden = showHistory || busy() || Boolean(confirm)
    apply.disabled = !count || !state.storageAvailable
    lookup.classList.toggle('jdx-manager-primary', apply.disabled && !lookup.disabled)
    apply.classList.toggle('jdx-manager-primary', !apply.disabled)
    stop.hidden = !busy()
    repreview.hidden = locked || !(state.error === 'stale' || state.error === 'scan' || state.lastReceipt?.results.some(unsuccessful))
    selection.textContent = showHistory || busy() || confirm ? '' : uiText('item-management.selected', { items: changes.length, count })
    const readOnly = state.plan.items.filter(item => !item.snapshot.editable).length
    const libraries = state.libraries.map(library => library.name).filter(Boolean)
    const pdfCount = panel === 'attachments' ? controller.standalonePDFs?.length ?? 0 : 0
    const scopeParts = [state.scopeCount || !pdfCount ? uiText('item-management.scope', { count: state.scopeCount }) : '',
      pdfCount ? uiText('item-management.pdf-count', { count: pdfCount }) : '', ...libraries,
      ...(state.collections?.refs.map(ref => ref.name).filter(Boolean) ?? [])]
    if (readOnly) scopeParts.push(uiText('item-management.read-only', { readOnly }))
    if (state.phase === 'ready' && state.scopeCount > state.plan.items.length) {
      const skipped = state.scopeCount - state.plan.items.length
      scopeParts.push(uiText('item-management.unchecked', { skipped }))
    }
    scope.textContent = scopeParts.filter(Boolean).join(separator)
    progress.hidden = !busy()
    if (state.progress?.total) {
      progress.max = state.progress.total
      progress.value = state.progress.done
    } else progress.removeAttribute('value')
    const busyText = { scanning: uiText('item-management.checking-items'), 'looking-up': uiText('item-management.looking-up-metadata'),
      'checking-duplicates': uiText('item-management.checking-for-duplicates-in-the-same-library'),
      applying: uiText('item-management.applying-field-changes'), undoing: uiText('item-management.undoing-batch'), ready: '' }
    const errorText = {
      storage: uiText('item-management.batch-receipts-are-unavailable-you-can-check'),
      scan: uiText('item-management.some-items-could-not-be-read-generate'),
      lookup: uiText('item-management.the-lookup-did-not-finish-you-can'),
      apply: uiText('item-management.the-changes-could-not-be-applied-check'),
      undo: uiText('item-management.undo-could-not-finish-check-the-batch'),
      stale: uiText('item-management.the-preview-changed-review-the-current-selection'),
      'open-item': uiText('item-management.could-not-open-the-item-in-zotero'),
      duplicates: uiText('item-management.the-duplicate-check-or-view-could-not'),
    }
    const error = state.error ?? (!state.storageAvailable && state.phase === 'ready' ? 'storage' : undefined)
    const unresolved = state.batches.flatMap(batch => batch.results).filter(entry => entry.status === 'review' || entry.status === 'pending').length
    const receiptNotice = unresolved ? uiText('item-management.write-outcomes-need-review-check-the-batch', { unresolved }) : ''
    const text = busy() ? [busyText[state.phase], state.progress?.total ? `${state.progress.done} / ${state.progress.total}` : ''].filter(Boolean).join(' ')
      : error ? errorText[error] : notice?.text ?? (state.lastReceipt ? resultSummary(state.lastReceipt) : receiptNotice)
    if (status.textContent !== text) status.textContent = text
    status.dataset.kind = busy() ? 'pending' : error || notice?.failed ? 'error'
      : notice || state.lastReceipt?.results.every(entry => entry.status === 'applied') ? 'success' : 'info'
  }

  function renderCitationKeys() {
    const preview = state.citationKeys
    const title = node('h2', uiText('item-management.fill-empty-citation-keys'))
    const note = node('p', uiText('item-management.keys-are-generated-within-each-library-existing'), 'jdx-im-note')
    const prepare = button(uiText('item-management.preview-citation-keys'), () => {
      excludedCitationKeys.clear()
      void controller.previewCitationKeys()
    }, 'preview-citation-keys')
    prepare.dataset.itemManagementCitationPreview = ''
    prepare.disabled = busy() || !state.plan.items.length
    const list = node('ul', '', 'jdx-im-list-text')
    const applyKeys = button(uiText('item-management.apply-selected-citation-keys'), () => {
      if (!preview) return
      const ids = preview.proposals.map(({ snapshot }) => refKey(snapshot)).filter(key => !excludedCitationKeys.has(key))
      if (ids.length) void controller.applyCitationKeys(preview.version, ids)
    }, 'apply-citation-keys')
    applyKeys.dataset.itemManagementCitationApply = ''
    const update = () => { applyKeys.disabled = busy() || !state.storageAvailable || !preview?.proposals.some(({ snapshot }) => !excludedCitationKeys.has(refKey(snapshot))) }
    for (const { snapshot, key } of preview?.proposals ?? []) {
      const entry = node('li')
      const label = node('label', '', 'jdx-im-inline')
      const input = node('input'); input.type = 'checkbox'
      const id = refKey(snapshot)
      input.checked = !excludedCitationKeys.has(id)
      input.disabled = busy() || !state.storageAvailable
      input.addEventListener('change', () => {
        if (input.checked) excludedCitationKeys.delete(id)
        else excludedCitationKeys.add(id)
        update()
      })
      label.append(input, node('span', snapshot.title || untitled()), node('strong', key))
      entry.append(label)
      list.append(entry)
    }
    const actions = actionGroup(prepare)
    if (preview?.proposals.length) actions.append(applyKeys)
    if (busy()) actions.append(button(uiText('item-management.cancel-remaining'), () => controller.cancel()))
    const result = busy() ? uiText('item-management.processing-citation-keys')
      : preview?.status === 'better-bibtex' ? uiText('item-management.better-bibtex-manages-citation-keys-use-better')
      : preview?.status === 'unavailable' ? uiText('item-management.native-citation-key-writing-is-unavailable-in')
      : preview && !preview.proposals.length ? uiText('item-management.no-empty-citation-keys-can-be-filled')
      : state.error ? status.textContent || '' : ''
    const feedback = node('p', result, 'jdx-im-note')
    feedback.setAttribute('role', 'status')
    citationPanel.replaceChildren(title, note, actions, feedback, list)
    update()
  }

  function render(structural = true) {
    const active = doc.activeElement as HTMLElement | null
    const activeReceipt = active?.closest<HTMLElement>('[data-batch-id]')?.dataset.batchId
    const staleConfirmation = confirm && confirm.version !== state.plan.version ? confirmOrigin : null
    if (confirm && confirm.version !== state.plan.version) clearTransient()
    if (state.lastReceipt && state.lastReceipt !== lastOperation) {
      lastOperation = state.lastReceipt
      showHistory = true
      panel = undefined
      expandedBatches.add(lastOperation.id)
      operationFocus = true
      structural = true
    }
    byId('review').hidden = showHistory || Boolean(panel)
    history.setAttribute('aria-pressed', String(showHistory && !panel))
    receiptSection.hidden = !showHistory || Boolean(panel)
    byId('footer').hidden = Boolean(panel)
    attachments.hidden = panel !== 'attachments'
    exportPanel.hidden = panel !== 'exports'
    citationPanel.hidden = panel !== 'citation'
    attachmentButton.setAttribute('aria-pressed', String(panel === 'attachments'))
    exportButton.setAttribute('aria-pressed', String(panel === 'exports'))
    citationButton.setAttribute('aria-pressed', String(panel === 'citation'))
    if (structural) {
      if (showHistory) renderHistory()
      else renderDetail(renderItems())
      renderConfirm()
    }
    renderControls()
    if (panel === 'citation' && structural) renderCitationKeys()
    if (operationFocus && !busy()) {
      operationFocus = false
      byId('receipts-heading').focus()
    } else if (staleConfirmation?.isConnected) staleConfirmation.focus()
    else if (active?.dataset.focusKey && !active.isConnected && !focusByKey(active.dataset.focusKey)) {
      if (activeReceipt) focusByKey(`receipt-${activeReceipt}`)
      else detail.focus({ preventScroll: true })
    }
  }

  function changePage(offset: number) {
    activeKey = undefined
    page += offset
    list.scrollTop = 0
    render()
    if (activeKey) focusByKey(`item-${activeKey}`)
  }
  previous.addEventListener('click', () => changePage(-1))
  next.addEventListener('click', () => changePage(1))
  list.addEventListener('keydown', event => {
    const controls = Array.from(list.querySelectorAll<HTMLButtonElement>('button'))
    const index = controls.indexOf(event.target as HTMLButtonElement)
    if (index < 0) return
    const nextIndex = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: controls.length - 1 }[event.key]
    if (nextIndex === undefined) return
    event.preventDefault()
    const target = controls[nextIndex]
    if (!target) return
    target.focus()
    target.click()
  })
  filter.onChange(() => { activeKey = undefined; page = 0; list.scrollTop = 0; render() })
  refresh.addEventListener('click', () => {
    clearTransient()
    panel = undefined
    showHistory = false
    activeKey = undefined
    page = 0
    overrides.clear()
    lookupOptionsByItem.clear()
    void controller.refresh()
  })
  children.addEventListener('change', () => {
    overrides.clear()
    void controller.includeChildren(children.checked)
  })
  duplicates.addEventListener('click', () => { void controller.checkDuplicates(); stop.focus() })
  const togglePanel = (target: typeof panel, focus = true) => {
    if (focus && (busy() || confirm)) return
    panel = panel === target ? undefined : target
    showHistory = false
    if (panel === 'attachments') {
      attachmentView ??= mountAttachmentManagement(attachments, {
        zotero, sourceWindow: controller.getSourceWindow(), standalonePDFs: controller.standalonePDFs,
        items: () => controller.getItemRefs(), provider: controller.getMetadataProvider(), service: controller.getAttachmentService(),
      })
      attachmentView.refresh()
    } else if (panel === 'exports') {
      disposeExports ??= mountItemExportControls(exportPanel, zotero, () => controller.exportScope(), listener => controller.subscribe(listener))
    }
    render()
    if (focus) (panel === 'attachments' ? attachments : panel === 'exports' ? exportPanel : panel === 'citation' ? citationPanel : title).focus()
  }
  attachmentButton.addEventListener('click', () => togglePanel('attachments'))
  exportButton.addEventListener('click', () => togglePanel('exports'))
  citationButton.addEventListener('click', () => togglePanel('citation'))
  repreview.addEventListener('click', () => {
    clearTransient()
    showHistory = false
    overrides.clear()
    lookupOptionsByItem.clear()
    void controller.repreview()
  })
  lookup.addEventListener('click', () => startLookup())
  apply.addEventListener('click', () => {
    const ids = selectedEntries().flatMap(row => row.changes.map(change => change.id))
    if (!ids.length) return
    confirmOrigin = apply
    confirm = { kind: 'apply', ids, version: state.plan.version }
    notice = undefined
    render()
    byId('confirm-heading').focus()
  })
  stop.addEventListener('click', () => controller.cancel())
  history.addEventListener('click', () => { clearTransient(); showHistory = panel ? true : !showHistory; panel = undefined; render() })
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && confirm && !event.defaultPrevented) {
      event.preventDefault()
      cancelConfirmation()
    }
  }
  doc.addEventListener('keydown', onKeydown)
  const unsubscribe = controller.subscribe(() => {
    const previousState = state
    state = controller.getState()
    if (state.plan !== previousState.plan) {
      const available = new Set(state.plan.items.flatMap(item => item.changes.map(changeKey)))
      for (const key of overrides.keys()) { if (!available.has(key)) overrides.delete(key) }
    }
    render(state.phase !== previousState.phase || state.plan !== previousState.plan || state.batches !== previousState.batches
      || state.storageAvailable !== previousState.storageAvailable || state.duplicates !== previousState.duplicates || state.citationKeys !== previousState.citationKeys)
    if (previousState.phase !== 'ready' && !busy() && doc.activeElement === stop) {
      if (showHistory) byId('receipts-heading').focus()
      else if (!apply.disabled) apply.focus()
      else if (!lookup.disabled) lookup.focus()
      else refresh.focus()
    }
  })
  render()
  if (controller.standalonePDFs?.length) togglePanel('attachments', false)
  title.focus()
  return () => { unsubscribe(); disposeExports?.(); attachmentView?.dispose(); filter.destroy(); doc.removeEventListener('keydown', onKeydown) }
}

function initialize() {
  const page = window as ItemManagementWindow
  const context = page.JadenseItemManagement ?? page.arguments?.[0]
  if (!context) return
  initializeUiLocale(context.zotero)
  localizeManagerStaticContent(document)
  const disposeTheme = observeTheme(context.zotero, document.documentElement)
  const disposeView = mountItemManagement(document, context.zotero, context.controller)
  window.addEventListener('unload', () => { disposeView(); disposeTheme() }, { once: true })
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true })
else initialize()
