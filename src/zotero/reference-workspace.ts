import { renderDocumentIssueActions } from './document-notices'
/** 单篇参考文献视图：订阅指定任务，保留阅读/筛选/勾选；模型与原生写入只经过 DocumentJobs。 */
import type { ReferenceEntry, ReferenceMetadata } from "@/chat/reference-list"
import { referenceAIEnabled } from './reference-ai-settings'
import { documentJobs } from "./document-jobs"
import type { DocumentTask } from "./document-store"
import { navigateDocument, type DocumentHost, type DocumentIdentity } from "./pdf-document"
import type { ReferenceHost } from "./reference-verification"
import type { ZoteroLike } from "./runtime"
import { uiText } from "./ui-preferences"
import { actionIcon, element, action, notice, badge } from "./ui/controls"
import { createJdxSelect } from "./ui/select"

export type ReferencePreparation = { running: boolean; message?: string; error?: string }
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
/** 只裁剪展示投影：最多三位作者、80 个 Unicode 字符；绝不修改用于保存/导入的完整元数据。 */
export function referenceMetadataText(metadata: ReferenceMetadata) {
  const names = Array.from(metadata.authors.slice(0, 3).join("; "))
  const authors = names.slice(0, 80).join("") + (names.length > 80 || metadata.authors.length > 3 ? "…" : "")
  return [metadata.title, authors, metadata.year, metadata.publicationTitle, metadata.doi].filter(Boolean).join(" · ")
}

/** 原文与检索候选用显式标签区分；两种引用视图共用，避免后续再次混成同级无标签正文。 */
function referenceContent(doc: Document) {
  const body = element(doc, "div", "jdx-reference-body")
  const raw = element(doc, "p", "jdx-reference-raw")
  const result = element(doc, "div", "jdx-reference-result")
  const metadata = element(doc, "p", "jdx-reference-result-text")
  result.append(element(doc, "span", "jdx-reference-label", uiText('reference-workspace.search-result')), metadata)
  body.append(element(doc, "span", "jdx-reference-label", uiText('reference-workspace.original-citation')), raw, result)
  return { body, raw, result, metadata }
}
export const canImportReference = (entry: ReferenceEntry) => entry.verification === "verified" && Boolean(entry.verified?.title) && !entry.imported && !entry.importUncertain
/** 只使用原文规则字段或本机查询结果构造链接；AI 不提供 URL 或交互权限。 */
export function referenceURL(entry: ReferenceEntry) {
  const fields = entry.verified || entry.fields
  const url = fields.url || (fields.doi ? `https://doi.org/${fields.doi}` : "")
  return /^https?:\/\//iu.test(url) ? url : ""
}
export function referenceSearchURL(entry: ReferenceEntry) { return `https://search.crossref.org/?q=${encodeURIComponent(entry.fields.title || entry.raw)}` }
export function filterReferences(entries: ReferenceEntry[], query: string, filter: string) {
  const text = query.trim().toLocaleLowerCase()
  return entries.filter(entry => (!text || [entry.raw, entry.fields.title, entry.fields.doi, ...entry.fields.authors, entry.verified?.title, entry.verified?.doi, ...(entry.verified?.authors || [])].join(" ").toLocaleLowerCase().includes(text))
    && (filter === "all" || (filter === "imported" ? Boolean(entry.imported) : !entry.imported && entry.verification === filter)))
}
function entryState(entry: ReferenceEntry) {
  return entry.imported ? uiText('reference-workspace.imported-in-library') : entry.importUncertain ? uiText('reference-workspace.write-unconfirmed')
    : entry.verification === "verified" ? entry.selectionMethod === "first-result" ? uiText('reference-workspace.first-result-selected') : uiText('reference-workspace.verified') : entry.verification === "pending" ? uiText('reference-workspace.pending') : uiText('reference-verification.unverified')
}

/** 原文定位和主动搜索独立于解析；核验结果或明确的首条候选均支持用户主动导入。 */
export function referenceRow(doc: Document, entry: ReferenceEntry, onImport: () => unknown, onLocate: () => unknown, onURL: (url: string) => unknown, onSelect: (checked: boolean) => void) {
  const row = element(doc, "article", "jdx-reference-row"); row.dataset.verification = entry.verification; row.dataset.referenceId = entry.id
  const { body, raw, result, metadata } = referenceContent(doc)
  raw.textContent = entry.raw; result.hidden = !entry.verified
  metadata.textContent = entry.verified ? referenceMetadataText(entry.verified) : ""
  metadata.title = metadata.textContent
  const selection = element(doc, "label", "jdx-reference-select")
  const number = element(doc, "span", "jdx-reference-number", entry.label || String(entry.order + 1))
  selection.append(number); row.append(selection, body)
  body.append(element(doc, "p", "jdx-reference-state", [entryState(entry), entry.reason].filter(Boolean).join(" · ")))
  body.append(action(doc, uiText('reference-workspace.locate-original'), () => { void onLocate() }), action(doc, uiText('reference-workspace.search-publication'), () => { void onURL(referenceSearchURL(entry)) }))
  if (referenceURL(entry)) body.append(action(doc, uiText('reference-workspace.publication-link'), () => { void onURL(referenceURL(entry)) }))
  if (entry.verification !== "verified" || !entry.verified?.title) return row
  const checkbox = element(doc, "input"); checkbox.type = "checkbox"; checkbox.disabled = !canImportReference(entry)
  checkbox.setAttribute("aria-label", uiText('reference-workspace.select-reference', { value: entry.label || entry.order + 1 }))
  checkbox.addEventListener("change", () => onSelect(checkbox.checked))
  const save = action(doc, uiText('reference-workspace.import-to-zotero'), () => { void onImport() }); save.disabled = !canImportReference(entry)
  selection.insertBefore(checkbox, number); body.append(save)
  return row
}

let sequence = 0
/** 兼容旧的显式附件入口；Manager 使用单篇详情，不再挂载跨论文工具栏。 */
export function mountReferenceWorkspace(root: HTMLElement, host: ZoteroLike, itemID?: number) {
  if (!itemID) return
  void documentJobs(host).start("references", itemID).then(task => {
    root.replaceChildren()
    const view = mountReferenceDetails(root, host, task.source, value => view.update(value))
    view.update(task)
    root.ownerDocument.defaultView?.addEventListener("unload", () => view.remove(), { once: true })
  }).catch(error => { root.textContent = errorText(error) })
}
export function mountReferenceDetails(root: HTMLElement, host: ZoteroLike, source: DocumentIdentity, onTask: (task: DocumentTask) => void) {
  const doc = root.ownerDocument, jobs = documentJobs(host), native = host as unknown as ReferenceHost, prefix = `jdx-references-${++sequence}`
  root.classList.add("jdx-reference-details")
  const head = element(doc, "div", "jdx-reference-heading"), title = element(doc, "h3", "", uiText('analysis-settings.references'))
  const count = element(doc, "span", "jdx-reference-count"), tools = element(doc, "div", "jdx-reference-tools")
  const status = notice(doc), feedback = notice(doc)
  const search = element(doc, "input", "jdx-search"); search.type = "search"; search.placeholder = uiText('reference-workspace.search-title-author-or-doi'); search.setAttribute("aria-label", search.placeholder)
  const filters = element(doc, "div"); filters.id = `${prefix}-filter`
  const filter = createJdxSelect(filters, { ariaLabel: uiText('reference-workspace.verification-status') })
  filter.setOptions([['all', uiText('reference-workspace.all-references')], ['verified', uiText('reference-workspace.verified-first-result-selected')], ['unverified', uiText('reference-verification.unverified')], ['pending', uiText('reference-workspace.pending')], ['imported', uiText('reference-workspace.imported-in-library')]].map(([value, label]) => ({ value, label })), "all")
  const list = element(doc, "div", "jdx-reference-list"), empty = element(doc, "div", "jdx-result-empty")
  const importBar = element(doc, "div", "jdx-reference-import")
  const allLabel = element(doc, "label", "jdx-check"), all = element(doc, "input"), selectionText = element(doc, "span")
  all.type = "checkbox"; all.setAttribute("aria-label", uiText('reference-workspace.select-all-importable-results')); allLabel.append(all, selectionText)
  const libraryRoot = element(doc, "div"), collectionRoot = element(doc, "div"); libraryRoot.id = `${prefix}-library`; collectionRoot.id = `${prefix}-collection`
  const library = createJdxSelect(libraryRoot, { ariaLabel: uiText('reference-workspace.destination-library') })
  const collection = createJdxSelect(collectionRoot, { ariaLabel: uiText('reference-workspace.destination-collection'), searchPlaceholder: uiText('reference-workspace.search-collections') })
  const libraries = (native.Libraries?.getAll?.() || []).filter(item => item.editable)
  const libraryOptions = libraries.map(item => ({ value: String(item.libraryID), label: item.name }))
  library.setOptions(libraryOptions, String(libraries.find(item => item.libraryID === source.libraryID)?.libraryID ?? libraries[0]?.libraryID ?? ""))
  const collections = () => collection.setOptions([{ value: "", label: uiText('reference-workspace.no-collection') }, ...(native.Collections?.getByLibrary?.(Number(library.getValue()), true) || []).map(item => ({ value: String(item.id), label: item.name }))], "")
  library.onChange(collections); collections()
  let task: DocumentTask | undefined, preparation: ReferencePreparation | undefined, entries: ReferenceEntry[] = [], importing = false, mutating = false, disposed = false, generation = 0
  let extracting: AbortController | undefined
  const selected = new Set<string>()
  type Row = { root: HTMLElement; raw: HTMLElement; result: HTMLElement; metadata: HTMLElement; state: HTMLElement; reason: HTMLElement; number: HTMLElement; controls: HTMLElement; publication?: HTMLButtonElement; checkbox?: HTMLInputElement; save?: HTMLButtonElement; edit?: HTMLButtonElement; remove?: HTMLButtonElement; entry: ReferenceEntry }
  const rows = new Map<string, Row>()
  const operate = (callback: (id: string) => void) => { if (task && !importing) { feedback.textContent = ""; callback(task.id) } }
  const extract = action(doc, uiText('reference-workspace.extract-references'), () => {
    if (extracting || preparation?.running) return
    extracting = new AbortController(); preparation = { running: true, message: uiText('reference-workspace.reading-pdf') }; render()
    void jobs.start("references", source.itemID, Boolean(task), { signal: extracting.signal, onProgress: message => { preparation = { running: true, message }; render() } }).then(value => {
      if (disposed) return
      task = value; onTask(value)
    }).catch(error => { if (!disposed && !extracting?.signal.aborted) feedback.textContent = errorText(error) }).finally(() => { extracting = undefined; preparation = undefined; if (!disposed) void refresh() })
  }, "primary")
  const pause = action(doc, uiText('reference-workspace.pause'), () => {
    if (extracting) extracting.abort()
    else operate(id => jobs.pause(id))
  })
  const issueActions = element(doc, 'div', 'jdx-actions'); issueActions.hidden = true; root.append(issueActions)
  const resume = action(doc, uiText('reference-workspace.continue-verification'), () => operate(id => jobs.resume(id)))
  const identify = action(doc, uiText('reference-workspace.identify-uncertain-fragments'), () => operate(id => jobs.resume(id, true)))
  const skip = action(doc, uiText('reference-workspace.skip-ai-and-verify'), () => operate(id => jobs.skipReferenceAI(id)))
  const verify = action(doc, uiText('reference-workspace.verify-again'), () => operate(id => jobs.resume(id)))
  const importSelected = async (ids: string[]) => {
    if (!task || importing || !library.getValue() || !ids.length) return
    const taskID = task.id, destination = Number(library.getValue()), folder = collection.getValue()
    const restoreFocus = root.contains(doc.activeElement)
    importing = true; feedback.textContent = uiText('reference-workspace.importing-to-zotero'); render()
    try {
      const report = await jobs.import(taskID, ids, destination, folder ? Number(folder) : undefined)
      if (disposed || task?.id !== taskID) return
      feedback.textContent = report ? uiText('reference-workspace.imported-or-existing-failed-unconfirmed', { imported: report.imported, failed: report.failed, uncertain: report.uncertain }) : uiText('reference-workspace.reference-task-unavailable')
      feedback.dataset.kind = report && !report.failed && !report.uncertain ? "success" : "error"
    } catch (error) { if (!disposed) { feedback.textContent = errorText(error); feedback.dataset.kind = "error" } }
    finally { importing = false; if (!disposed) { await refresh(); if (restoreFocus && !root.closest("[hidden]")) { feedback.tabIndex = -1; feedback.focus({ preventScroll: true }) } } }
  }
  const importButton = action(doc, uiText('reference-workspace.import-to-zotero'), () => { void importSelected([...selected]) }, "primary")
  const showSource = async (entry: ReferenceEntry) => {
    if (!task || !entry.lines[0]) return
    try { await navigateDocument(host as unknown as DocumentHost, task.source, { pageIndex: entry.lines[0].pageIndex, rects: entry.lines[0].rects }) }
    catch (error) { feedback.textContent = errorText(error); feedback.dataset.kind = "error" }
  }
  const editReference = async (view: Row) => {
    if (!task || task.status === "running" || importing || mutating || jobs.referencePhase(task.id)) return
    const value = doc.defaultView?.prompt(uiText('reference-workspace.edit-reference-content'), view.entry.raw)
    if (value === null || value === undefined || value === view.entry.raw) return
    if (!value.trim()) { feedback.textContent = uiText('reference-workspace.reference-content-cannot-be-empty'); feedback.dataset.kind = "error"; return }
    const taskID = task.id; mutating = true; feedback.textContent = uiText('reference-workspace.saving-reference'); feedback.dataset.kind = "neutral"; render()
    try {
      const saved = await jobs.updateReference(taskID, view.entry.id, value)
      if (!saved) { feedback.textContent = uiText('reference-workspace.could-not-save-the-reference'); feedback.dataset.kind = "error"; return }
      selected.delete(view.entry.id); feedback.textContent = uiText('reference-workspace.reference-updated-verify-it-again'); feedback.dataset.kind = "success"
      await refresh()
    } catch (error) { feedback.textContent = errorText(error); feedback.dataset.kind = "error" }
    finally { mutating = false; if (!disposed) render() }
  }
  const deleteReference = async (view: Row) => {
    if (!task || task.status === "running" || importing || mutating || jobs.referencePhase(task.id)) return
    if (!doc.defaultView?.confirm(uiText('reference-workspace.delete-this-reference-record-only-the-analysis'))) return
    const taskID = task.id, referenceID = view.entry.id, restoreFocus = doc.activeElement === view.remove; mutating = true; feedback.textContent = uiText('reference-workspace.deleting-reference'); feedback.dataset.kind = "neutral"; render()
    try {
      const deleted = await jobs.deleteReference(taskID, referenceID)
      if (!deleted) { feedback.textContent = uiText('reference-workspace.could-not-delete-the-reference'); feedback.dataset.kind = "error"; return }
      selected.delete(referenceID); feedback.textContent = uiText('reference-workspace.reference-deleted'); feedback.dataset.kind = "success"
      await refresh()
      if (restoreFocus && !disposed) [...rows.values()].find(row => !row.root.hidden)?.edit?.focus()
    } catch (error) { feedback.textContent = errorText(error); feedback.dataset.kind = "error" }
    finally { mutating = false; if (!disposed) render() }
  }
  function render() {
    if (disposed) return
    const phase = task ? jobs.referencePhase(task.id) : undefined, running = task?.status === "running", preparing = Boolean(preparation?.running || extracting)
    const busy = importing || mutating || phase === "importing"
    const blocksImport = running && phase !== "identifying"
    const label = phase === "stopping" ? uiText('ui.stopping') : phase === "queued" ? uiText('reference-workspace.queued') : phase === "identifying" ? uiText('reference-workspace.identifying-fragments') : phase === "verifying" ? uiText('reference-workspace.verifying') : phase === "importing" ? uiText('reference-workspace.importing')
      : task?.status === "paused" ? uiText('document-results.paused') : task?.status === "error" ? uiText('reference-workspace.verification-failed') : task ? uiText('reference-workspace.extraction-finished') : ""
    status.textContent = [preparing ? preparation?.message : label && `${label} · ${task?.completed ?? 0} / ${task?.total ?? 0}`, preparation?.error, task?.error, ...(task?.warnings || []), task?.storageWarning ? uiText('reference-workspace.results-are-not-fully-saved-keep-needed') : ""].filter(Boolean).join("\n")
    renderDocumentIssueActions(issueActions, host, task?.issue)
    status.dataset.kind = task?.error || preparation?.error || task?.storageWarning ? "error" : "neutral"
    extract.hidden = preparing || running; extract.disabled = busy
    extract.textContent = task ? uiText('reference-workspace.extract-references-again') : uiText('reference-workspace.extract-references')
    pause.hidden = !running && !extracting; pause.disabled = busy
    resume.hidden = !task || running || !["paused", "error"].includes(task.status); resume.disabled = busy || phase === "stopping"
    verify.hidden = !task || running || task.status === "paused"; verify.disabled = busy
    identify.hidden = !referenceAIEnabled(host) || !task || running || !entries.some(entry => entry.uncertain); identify.disabled = busy
    if (task?.referenceAI?.pausedReason) status.textContent += ` · ${task.referenceAI.pausedReason}`
    skip.hidden = phase !== "identifying"; skip.disabled = busy
    actionIcon(extract, task ? "refresh" : "extract"); actionIcon(pause, "pause"); actionIcon(resume, "play"); actionIcon(identify, "search"); actionIcon(skip, "skip"); actionIcon(verify, "verify")
    library.setDisabled(busy || !libraryOptions.length); collection.setDisabled(busy || !libraryOptions.length)
    const visible = filterReferences(entries, search.value, filter.getValue())
    const visibleIDs = new Set(visible.map(entry => entry.id)), importable = visible.filter(canImportReference)
    const validIDs = new Set(entries.filter(canImportReference).map(entry => entry.id))
    for (const id of selected) if (!validIDs.has(id)) selected.delete(id)
    const verified = entries.filter(entry => entry.verification === "verified" && entry.selectionMethod !== "first-result").length
    const firstResults = entries.filter(entry => entry.verification === "verified" && entry.selectionMethod === "first-result").length
    count.textContent = uiText('reference-workspace.references-verified', { entries: entries.length, verified, value: firstResults ? uiText('reference-workspace.first-result-selected-2', { firstResults }) : "" })
    selectionText.textContent = selected.size ? uiText('reference-workspace.selected', { size: selected.size }) : uiText('reference-workspace.select-importable')
    all.checked = importable.length > 0 && importable.every(entry => selected.has(entry.id)); all.indeterminate = !all.checked && importable.some(entry => selected.has(entry.id)); all.disabled = !importable.length || busy || blocksImport
    importButton.disabled = !selected.size || !library.getValue() || busy || blocksImport
    importButton.textContent = busy ? uiText('reference-workspace.importing-2') : selected.size ? uiText('reference-workspace.import', { size: selected.size }) : uiText('reference-workspace.import-to-zotero')
    actionIcon(importButton, "import")
    importBar.hidden = !entries.length
    for (const entry of entries) {
      let row = rows.get(entry.id)
      if (!row) {
        const container = element(doc, "article", "jdx-reference-row"), number = element(doc, "span", "jdx-reference-number")
        const selection = element(doc, "label", "jdx-reference-select")
        const { body, raw, result, metadata } = referenceContent(doc), meta = element(doc, "div", "jdx-reference-meta")
        const state = badge(doc, ""), reason = element(doc, "span", "jdx-reference-reason"), controls = element(doc, "div", "jdx-reference-actions")
        meta.append(state, reason); body.append(meta, controls); selection.append(number); container.append(selection, body); container.dataset.referenceId = entry.id
        const view = { root: container, raw, result, metadata, state, reason, number, controls, entry } as Row
        const edit = action(doc, uiText('reference-workspace.edit-reference'), () => { void editReference(view) })
        const remove = action(doc, uiText('reference-workspace.delete-reference'), () => { void deleteReference(view) })
        actionIcon(edit, "edit"); actionIcon(remove, "delete")
        controls.append(edit, remove); view.edit = edit; view.remove = remove; row = view; rows.set(entry.id, row)
      }
      row.entry = entry; row.root.hidden = !visibleIDs.has(entry.id); row.root.dataset.verification = entry.verification
      if (row.raw.textContent !== entry.raw) row.raw.textContent = entry.raw
      row.metadata.textContent = entry.verified ? referenceMetadataText(entry.verified) : ""
      row.metadata.title = row.metadata.textContent
      row.result.hidden = !entry.verified
      row.number.textContent = entry.label || String(entry.order + 1); row.state.textContent = entryState(entry); row.state.dataset.state = entry.verification === "verified" ? "success" : "neutral"
      row.reason.textContent = [entry.edited ? uiText('reference-workspace.manually-edited-verify-again') : "", entry.uncertain ? uiText('reference-workspace.uncertain-extraction-original-retained') : "", entry.reason].filter(Boolean).join(" · ")
      if (!row.checkbox) {
        const view = row, checkbox = element(doc, "input"); checkbox.type = "checkbox"
        checkbox.setAttribute("aria-label", uiText('reference-workspace.select-reference', { value: entry.label || entry.order + 1 }))
        checkbox.addEventListener("change", () => { if (checkbox.checked) selected.add(view.entry.id); else selected.delete(view.entry.id); render() })
        const locate = action(doc, uiText('reference-workspace.locate-original'), () => { void showSource(view.entry) })
        const publication = action(doc, uiText('reference-workspace.publication'), () => {
          const url = referenceURL(view.entry)
          if (/^https?:\/\//iu.test(url)) { try { (host as ZoteroLike & { launchURL?(url: string): void }).launchURL?.(url) } catch (error) { feedback.textContent = errorText(error) } }
        })
        const search = action(doc, uiText('reference-workspace.search-publication'), () => {
          try { (host as ZoteroLike & { launchURL?(url: string): void }).launchURL?.(referenceSearchURL(view.entry)) } catch (error) { feedback.textContent = errorText(error) }
        })
        const save = action(doc, uiText('reference-workspace.import-2'), () => { void importSelected([view.entry.id]) })
        actionIcon(locate, "locate"); actionIcon(search, "search"); actionIcon(publication, "open")
        // 选择框属于行首序号区域，不能再次混入操作栏；点击序号同样可以勾选该引用。
        view.number.parentElement!.insertBefore(checkbox, view.number)
        view.controls.append(locate, search, publication, save); view.checkbox = checkbox; view.save = save; view.publication = publication
      }
      if (row.checkbox) {
        row.save!.hidden = entry.verification !== "verified"
        row.publication!.hidden = !referenceURL(entry)
        row.checkbox.checked = selected.has(entry.id); row.checkbox.disabled = busy || blocksImport || !canImportReference(entry)
        // 未确认写入仅允许显式核对文库；执行层先查 DOI，找不到时仍禁止再次写入。
        row.save!.textContent = entry.importUncertain ? uiText('reference-workspace.check-library') : uiText('reference-workspace.import-2')
        actionIcon(row.save!, entry.importUncertain ? "search" : "import")
        row.save!.disabled = busy || blocksImport || Boolean(entry.imported) || entry.verification !== "verified"
      }
      row.edit!.disabled = busy || preparing || running || Boolean(phase)
      row.remove!.disabled = busy || preparing || running || Boolean(phase)
    }
    // 只插入新增/位置变化的节点；普通核验进度不移动已有节点、选择或焦点。
    let cursor = list.firstElementChild
    for (const entry of entries) { const node = rows.get(entry.id)!.root; if (node !== cursor) list.insertBefore(node, cursor); cursor = node.nextElementSibling }
    for (const [id, row] of rows) if (!entries.some(entry => entry.id === id)) { row.root.remove(); rows.delete(id) }
    empty.hidden = Boolean(visible.length)
    empty.textContent = preparing || running ? uiText('reference-workspace.preparing-references-extracted-entries-will-appear-here') : entries.length ? uiText('reference-workspace.no-references-match-these-filters') : task ? uiText('reference-workspace.no-reference-region-was-identified-the-paper') : uiText('reference-workspace.references-have-not-been-extracted-for-this')
  }
  async function refresh() {
    const current = ++generation, id = task?.id
    const result = id ? await jobs.store.references(id) : []
    if (disposed || current !== generation || id !== task?.id) return
    entries = result; render()
  }
  all.addEventListener("change", () => { for (const entry of filterReferences(entries, search.value, filter.getValue()).filter(canImportReference)) { if (all.checked) selected.add(entry.id); else selected.delete(entry.id) } render() })
  search.addEventListener("input", render); filter.onChange(render)
  head.append(title, count); tools.append(extract, pause, resume, verify, identify, skip)
  const searchBar = element(doc, "div", "jdx-reference-search"); searchBar.append(tools, search, filters)
  const destination = element(doc, "div", "jdx-reference-destination"); destination.append(libraryRoot, collectionRoot)
  importBar.append(allLabel, destination, importButton)
  root.append(head, status, searchBar, feedback, list, empty, importBar)
  const stop = jobs.subscribe(() => { void refresh() }); render()
  return {
    update(value?: DocumentTask, preparing?: ReferencePreparation) { const changed = value?.id !== task?.id; task = value; preparation = preparing; if (changed) { selected.clear(); entries = [] } void refresh() },
    pause() { extracting?.abort(); if (task) jobs.pause(task.id) },
    suspend() { filter.close(); library.close(); collection.close() },
    remove() { disposed = true; ++generation; stop(); extracting?.abort(); filter.close(); library.close(); collection.close() },
  }
}
