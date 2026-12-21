/** 文献解析列表与单篇详情：只管理阅读状态，执行/持久化由 Manager 和独立任务层负责。 */
import { updateChatMarkdown } from "@/chat/markdown"
import { translationLanguageDisplayLabel } from '@/chat/translation-languages'
import { UI_LANGUAGES } from '@/i18n/locale'
import { formatMessage } from '@/i18n/messages'
import { analysisHeading, parseResearchPresentation } from "@/chat/research-presentation"
import type { PaperAnalysisRecord, PaperAnalysisSource } from "@/chat/paper-analysis-history"
import { analysisWarningsForDisplay } from "@/chat/paper-analysis-warnings"
import { requestActivityPresentation, type RequestProgress } from "@/chat/request-feedback"
import { analysisPapers, paperKey, type AnalysisPaper } from "./analysis-workspace-model"
import { documentJobs } from "./document-jobs"
import type { DocumentTask } from "./document-store"
import { mountReferenceDetails, type ReferencePreparation } from "./reference-workspace"
import type { ZoteroLike } from "./runtime"
import { getUiLocale, uiText } from "./ui-preferences"
import { actionIcon, action, badge, bindTabs, element, notice } from "./ui/controls"
import { analysisHistoryStore } from './analysis-history-store'
import { analysisRuntime } from './analysis-runtime'
import { readAnalysisNoteOrigins } from './analysis-note-origins'

export type AnalysisDetailTab = "summary" | "notes" | "references"
export type AnalysisRunView = { source: PaperAnalysisSource; message: string; busy: boolean; resumable?: boolean; error?: boolean; retrying?: boolean; references?: ReferencePreparation; referenceTaskID?: string; activity?: RequestProgress; createdAt: string }
const timeText = (value: string) => new Date(value).toLocaleString(getUiLocale(), { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
const metadataText = (source: PaperAnalysisSource) => [source.authors.join(uiText('common.separator')), source.date || source.year, source.publicationTitle].filter(Boolean).join(" · ")

let workspaceSequence = 0
const retainedHeading = /^保留笔记（(\d+) 条，未写入 PDF 批注）$/u

/** 历史只保存文本。仅识别插件生成的完整通知，未知警告继续逐字显示。 */
function skippedAnnotations(warning: string) {
  const skipped = warning.match(/\d+/u)?.[0]
  if (!skipped) return undefined
  return UI_LANGUAGES.some(({ value }) =>
    warning === formatMessage(value, 'paper-analysis-runner.entries-were-not-used-as-pdf-annotations', { skipped }))
    ? skipped : undefined
}

export function mountAnalysisWorkspace(root: HTMLElement, host: ZoteroLike, options: {
  embedded?: boolean
  hideTabs?: boolean
  onOpenNotes?(): void
  referenceTaskID?: string
  records(): PaperAnalysisRecord[]
  unsaved(id: string): boolean
  openSource(source: PaperAnalysisSource): Promise<boolean>
  stop(source: PaperAnalysisSource): void
  onReferenceTask(source: PaperAnalysisSource, task: DocumentTask): void
}) {
  const workspaceID = ++workspaceSequence
  const doc = root.ownerDocument, jobs = documentJobs(host), section = options.embedded ? root : root.closest<HTMLElement>(".jdx-analysis-section") || root
  const workbench = Boolean(root.closest('.jdx-literature-detail'))
  root.classList.add('jdx-analysis-workspace')
  const list = element(doc, "div", "jdx-analysis-list"), empty = element(doc, "div", "jdx-result-empty")
  empty.append(element(doc, "span", "jdx-empty-mark", "≡"), element(doc, "h3", "", uiText('analysis-workspace.start-with-a-paper')), element(doc, "p", "", uiText('analysis-workspace.click-analyze-in-the-pdf-reader-to')))
  root.replaceChildren(list, empty)
  const runs = new Map<string, AnalysisRunView>(), papers = new Map<string, AnalysisPaper>()
  const openedSources = new Map<string, PaperAnalysisSource>()
  const rows = new Map<string, { root: HTMLElement; title: HTMLButtonElement; meta: HTMLElement; preview: HTMLElement; state: HTMLElement; date: HTMLElement }>()
  type Detail = { root: HTMLElement; title: HTMLElement; meta: HTMLElement; date: HTMLElement; warning: HTMLElement; status: HTMLElement; statusTitle: HTMLElement; statusDescription: HTMLElement; statusTiming: HTMLElement; actions: HTMLElement; stop: HTMLButtonElement; resume: HTMLButtonElement; restart: HTMLButtonElement; readingTools: HTMLElement; retained: HTMLElement; retainedText: HTMLElement; summary: HTMLElement; notes: HTMLElement; loadNotes?(): void; tabs: HTMLButtonElement[]; panels: HTMLElement[]; active: AnalysisDetailTab; scrolls: number[]; signature: string; reference: ReturnType<typeof mountReferenceDetails>; cleanup(): void }
  const details = new Map<string, Detail>()
  let selected: string | undefined, savedScroll = 0, disposed = false, detailSequence = 0
  const labels: Record<AnalysisDetailTab, string> = { summary: uiText('analysis-workspace.summary'), notes: uiText('analysis-workspace.analysis-notes'), references: uiText('analysis-settings.references') }
  const tabNames = Object.keys(labels) as AnalysisDetailTab[]
  const message = notice(doc)
  const activityStatus = (run: AnalysisRunView | undefined, referencesRunning: boolean) => {
    const presentation = run?.activity && (run.busy || run.retrying) ? requestActivityPresentation(run.activity) : undefined
    return {
      text: presentation?.text || run?.message
        || (referencesRunning
          ? uiText('analysis-workspace.you-can-read-the-saved-analysis-while')
          : uiText('analysis-workspace.existing-content-is-retained-and-remains-readable')),
      timing: presentation?.timing ?? '',
    }
  }
  root.append(message)
  async function openSource(source: PaperAnalysisSource, target = message) {
    try { target.textContent = await options.openSource(source) ? "" : uiText('analysis-workspace.the-original-pdf-is-unavailable-saved-analysis') }
    catch { target.textContent = uiText('analysis-workspace.cannot-open-the-original-pdf-check-the') }
    target.dataset.kind = "error"
  }
  function back() {
    if (!selected) return
    const key = selected, detail = details.get(key)!
    detail.scrolls[tabNames.indexOf(detail.active)] = section.scrollTop; detail.reference.suspend(); detail.root.hidden = true
    selected = undefined; delete section.dataset.detail; list.hidden = false; refresh(); section.scrollTop = savedScroll
    rows.get(key)?.title.focus({ preventScroll: true })
  }
  function selectTab(detail: Detail, tab: AnalysisDetailTab, restore = true) {
    if (restore) detail.scrolls[tabNames.indexOf(detail.active)] = section.scrollTop
    detail.reference.suspend(); detail.active = tab
    detail.root.dataset.tab = tab
    detail.tabs.forEach((button, index) => { const active = tabNames[index] === tab; button.setAttribute("aria-selected", String(active)); button.tabIndex = active ? 0 : -1; detail.panels[index].hidden = !active })
    if (tab === 'notes') detail.loadNotes?.()
    section.scrollTop = detail.scrolls[tabNames.indexOf(tab)]
  }
  function renderNotes(detail: Detail, record?: PaperAnalysisRecord) {
    const target = detail.notes
    target.replaceChildren()
    if (!record?.notes) {
      if (record?.hasNotes) {
        target.append(element(doc, "p", "jdx-result-empty", uiText('analysis-workspace.loading-analysis-notes')))
        void analysisHistoryStore(host).ensureNotes(record.id)
        return
      }
      target.append(element(doc, "p", "jdx-result-empty", uiText('analysis-workspace.this-record-has-no-analysis-notes'))); return
    }
    const anchors: { note: { pageLabel: string; category: string; quote: string }; meta: HTMLElement }[] = []
    for (const block of parseResearchPresentation(record.notes)) {
      if (block.type === "heading") { if (block.level !== 1) target.append(element(doc, "h3", "jdx-note-heading", analysisHeading(block.text))); continue }
      const retained = block.type === 'paragraph' && retainedHeading.exec(block.text)
      if (retained) {
        const heading = element(doc, 'h3', 'jdx-note-heading', uiText('analysis.retained', { count: retained[1] }))
        heading.dataset.jdxRetainedNotes = retained[1]; heading.tabIndex = -1; target.append(heading); continue
      }
      if (block.type === "annotation") {
        const note = element(doc, "article", "jdx-note-entry"), meta = element(doc, "div", "jdx-note-meta")
        meta.append(badge(doc, analysisHeading(block.category)), element(doc, "span", "", uiText('analysis-workspace.page', { pageLabel: block.pageLabel })))
        anchors.push({ note: block, meta })
        const comment = element(doc, "div", "jdx-markdown"); updateChatMarkdown(comment, block.comment)
        note.append(meta, element(doc, "blockquote", "", block.quote), comment); target.append(note)
      } else { const text = element(doc, "div", "jdx-markdown jdx-note-paragraph"); updateChatMarkdown(text, block.text); target.append(text) }
    }
    if (!workbench || !anchors.length) return
    void readAnalysisNoteOrigins(host, record.source).then(resolve => {
      for (const { note, meta } of anchors) {
        const open = resolve(note)
        if (!open || !target.contains(meta)) continue
        const link = action(doc, uiText('analysis-workspace.view-source'), () => {
          void open().catch(() => false).then(opened => {
            if (!opened) {
              const status = notice(doc)
              status.textContent = uiText('analysis-workspace.the-source-location-is-unavailable-check-the')
              link.replaceWith(status)
            }
          })
        })
        link.classList.add('jdx-analysis-text-action')
        meta.append(link)
      }
    }).catch(() => { /* 批注定位是补充信息，缺少权限或宿主能力时保留页码。 */ })
  }
  function createDetail(paper: AnalysisPaper): Detail {
    const key = paper.key, prefix = `jdx-analysis-detail-${workspaceID}-${++detailSequence}`
    const container = element(doc, "article", "jdx-analysis-detail"), nav = element(doc, "div", "jdx-detail-navigation")
    const feedback = notice(doc), backButton = action(doc, uiText('analysis-workspace.analysis-history'), back)
    nav.append(backButton, action(doc, uiText('analysis-workspace.open-pdf'), () => { void openSource(papers.get(key)!.source, feedback) }))
    const hero = element(doc, "header", "jdx-analysis-hero"), eyebrow = element(doc, "div", "jdx-analysis-eyebrow", uiText('analysis-workspace.literature-analysis'))
    const title = element(doc, "h2"), meta = element(doc, "p", "jdx-detail-metadata"), date = element(doc, "p", "jdx-detail-date")
    hero.append(eyebrow, title, meta, date)
    const run = element(doc, "div", "jdx-detail-run"), status = notice(doc), stop = action(doc, uiText('analysis-workspace.stop-analysis'), () => { reference.pause(); options.stop(papers.get(key)!.source) })
    const statusTitle = element(doc, 'strong', 'jdx-analysis-status-title')
    const statusDescription = element(doc, 'span', 'jdx-analysis-status-description')
    const statusTiming = element(doc, 'span', 'jdx-analysis-status-timing')
    statusTiming.setAttribute('aria-hidden', 'true')
    status.setAttribute('aria-atomic', 'true'); status.append(statusTitle, statusDescription, statusTiming)
    actionIcon(backButton, "back"); actionIcon(nav.lastElementChild as HTMLButtonElement, "open"); actionIcon(stop, "stop")
    const resume = action(doc, uiText('analysis-workspace.continue-analysis'), () => { void analysisRuntime(host).start(papers.get(key)!.source.itemID) })
    actionIcon(resume, 'play'); resume.classList.add('jdx-button-primary')
    const restart = action(doc, uiText('analysis-workspace.reanalyze'), () => {
      const runtime = analysisRuntime(host), source = papers.get(key)!.source
      if (runtime.get(source.itemID)?.busy) return
      const confirmed = doc.defaultView?.confirm(uiText('analysis-workspace.reanalyze-with-the-current-model-instead-of'))
      if (confirmed) { reference.pause(); void runtime.restart(source.itemID) }
    })
    actionIcon(restart, 'refresh')
    const actions = element(doc, 'div', 'jdx-analysis-run-actions')
    actions.setAttribute('role', 'group'); actions.setAttribute('aria-label', uiText('analysis-workspace.analysis-actions'))
    actions.append(resume, restart, stop); run.append(status, actions)
    const readingTools = element(doc, 'div', 'jdx-analysis-reading-tools')
    const retained = element(doc, 'div', 'jdx-analysis-retained'), retainedText = element(doc, 'span')
    retainedText.setAttribute('role', 'status')
    const openNotes = action(doc, uiText('analysis-workspace.view-notes'), () => {
      if (options.onOpenNotes) { options.onOpenNotes(); return }
      selectTab(detail, 'notes')
      const target = detail.notes.querySelector<HTMLElement>('[data-jdx-retained-notes]') ?? detail.notes
      target.focus(); target.scrollIntoView?.({ block: 'nearest' })
    })
    openNotes.classList.add('jdx-analysis-text-action')
    retained.append(retainedText, openNotes); readingTools.append(retained); readingTools.hidden = true
    const warning = notice(doc), tablist = element(doc, "div", "jdx-tabs jdx-detail-tabs")
    warning.classList.add('jdx-analysis-warning')
    tablist.setAttribute("role", "tablist"); tablist.setAttribute("aria-label", uiText('analysis-workspace.analysis-results'))
    const panels = tabNames.map(name => { const panel = element(doc, "section", "jdx-detail-panel"); panel.id = `${prefix}-${name}`; panel.setAttribute("role", "tabpanel"); panel.setAttribute("aria-labelledby", `${prefix}-tab-${name}`); return panel })
    const tabs = tabNames.map((name, i) => { const button = action(doc, labels[name], () => {}); button.id = `${prefix}-tab-${name}`; button.setAttribute("role", "tab"); button.setAttribute("aria-controls", panels[i].id); tablist.append(button); return button })
    const summary = element(doc, "div", "jdx-markdown jdx-analysis-summary jdx-reading-body"), notes = element(doc, "div", "jdx-analysis-notes-text jdx-reading-body")
    notes.tabIndex = -1
    panels[0].append(summary); panels[1].append(notes)
    container.append(nav, hero, run, warning, feedback, tablist, readingTools, ...panels)
    if (options.embedded) { nav.hidden = true; hero.hidden = true }
    if (options.hideTabs) { tablist.hidden = true; panels.forEach(panel => { panel.removeAttribute("role"); panel.removeAttribute("aria-labelledby") }) }
    const reference = mountReferenceDetails(panels[2], host, paper.source, task => { options.onReferenceTask(paper.source, task); refresh() })
    const detail: Detail = { root: container, title, meta, date, warning, status, statusTitle, statusDescription, statusTiming, actions, stop, resume, restart, readingTools, retained, retainedText, summary, notes, tabs, panels, active: "summary", scrolls: [0, 0, 0], signature: "", reference, cleanup: () => {} }
    const cleanup = bindTabs(tabs, i => selectTab(detail, tabNames[i]))
    detail.cleanup = () => { cleanup(); reference.remove() }
    details.set(key, detail); root.append(container); container.hidden = true; selectTab(detail, "summary", false)
    return detail
  }
  function updateDetail(paper: AnalysisPaper, detail: Detail) {
    const run = runs.get(paper.key), record = paper.record
    detail.title.textContent = paper.source.title; detail.meta.textContent = [metadataText(paper.source), paper.source.doi ? `DOI ${paper.source.doi}` : ""].filter(Boolean).join(" · ")
    detail.meta.hidden = !detail.meta.textContent
    detail.date.textContent = [record ? uiText('analysis-workspace.analyzed', { value: timeText(record.createdAt) }) : uiText('analysis-workspace.no-analysis-summary-yet'),
      record?.outputLanguage && translationLanguageDisplayLabel(record.outputLanguage), uiText('analysis-workspace.stored-locally')].filter(Boolean).join(" · ")
    if (!record) detail.date.textContent = run?.busy ? uiText('analysis-workspace.analyzing-keep-reading') : ''
    const referencesRunning = Boolean(run?.references?.running || paper.references?.status === 'running')
    const working = Boolean(run?.busy || run?.retrying || referencesRunning)
    const showStatus = working || Boolean(run?.error || run?.resumable)
    detail.statusTitle.textContent = run?.busy ? uiText('analysis-workspace.analysis-in-progress')
      : run?.retrying ? uiText('analysis-workspace.waiting-to-retry')
      : referencesRunning ? uiText('analysis-workspace.preparing-references') : run?.error ? uiText('analysis-workspace.analysis-incomplete') : run?.resumable ? uiText('analysis-workspace.analysis-paused') : ''
    const status = activityStatus(run, referencesRunning)
    detail.statusDescription.textContent = showStatus ? status.text : ''
    detail.statusTiming.textContent = showStatus ? status.timing : ''
    detail.status.dataset.kind = run?.error ? 'error' : working ? 'running' : 'neutral'
    detail.status.parentElement!.dataset.kind = detail.status.dataset.kind
    detail.stop.hidden = !working
    detail.resume.hidden = !run?.resumable || run.busy || Boolean(run.retrying)
    detail.restart.hidden = Boolean(run?.busy) || (!run && !record)
    const quietRestart = workbench && !showStatus && !detail.restart.hidden
    const restartParent = quietRestart ? detail.readingTools : detail.actions
    if (detail.restart.parentElement !== restartParent) restartParent.insertBefore(detail.restart, quietRestart ? null : detail.stop)
    detail.actions.hidden = detail.stop.hidden && detail.resume.hidden && (detail.restart.hidden || quietRestart)
    detail.status.hidden = !showStatus
    detail.status.parentElement!.hidden = !showStatus && detail.actions.hidden
    const warnings = analysisWarningsForDisplay(record).filter(text => text !== detail.statusDescription.textContent)
    const retainedWarning = workbench && (record?.hasNotes || record?.notes?.trim()) ? warnings.find(text => skippedAnnotations(text)) : undefined
    const unsaved = record && options.unsaved(record.id)
    detail.warning.textContent = [unsaved ? uiText('analysis-workspace.the-latest-result-is-not-fully-saved') : "", ...warnings.filter(text => text !== retainedWarning)].filter(Boolean).join("\n")
    detail.warning.dataset.kind = unsaved ? "error" : "neutral"
    detail.retained.hidden = !retainedWarning
    detail.readingTools.hidden = !quietRestart && !retainedWarning
    if (retainedWarning) {
      const skipped = skippedAnnotations(retainedWarning)!
      const saved = /(?:^|\n)保留笔记（(\d+) 条，未写入 PDF 批注）(?:\n|$)/u.exec(record?.notes ?? '')?.[1]
      const text = saved === skipped
        ? uiText('analysis-workspace.retained-in-notes-not-written-to-the', { saved })
        : uiText('analysis-workspace.entries-not-written-to-the-pdf', { skipped })
      if (detail.retainedText.textContent !== text) detail.retainedText.textContent = text
    }
    const signature = JSON.stringify(record ? [record.id, record.summary, record.hasNotes, record.notes] : [null, Boolean(run?.busy), Boolean(run?.error)])
    if (signature !== detail.signature) {
      detail.signature = signature
      detail.loadNotes = undefined
      updateChatMarkdown(detail.summary, record?.summary || uiText('analysis-workspace.no-analysis-summary-yet-click-analyze-in'))
      if (!record && run?.busy) {
        updateChatMarkdown(detail.summary, uiText('analysis-workspace.analysis-is-running-keep-reading-your-pdf'))
        detail.notes.replaceChildren(element(doc, 'p', 'jdx-result-empty', uiText('analysis-workspace.analysis-notes-will-appear-when-ready')))
      } else if (!record && run?.error) {
        updateChatMarkdown(detail.summary, uiText('analysis-workspace.no-summary-is-available-from-this-run'))
        detail.notes.replaceChildren()
      } else if (detail.active === 'notes') renderNotes(detail, record)
      else {
        // 分段预览会多次替换结果。只在打开笔记时读取、渲染最新一版，避免在总结页排版整篇批注。
        detail.loadNotes = () => { detail.loadNotes = undefined; renderNotes(detail, record) }
      }
    }
    const reference = options.referenceTaskID ? jobs.get(options.referenceTaskID) : paper.references
    detail.reference.update(reference && paperKey(reference.source) === paperKey(paper.source) ? reference : paper.references, run?.references)
  }
  /** 每秒只刷新选中详情的计时片段；语义文案仅在阶段或正文状态变化时更新。 */
  function refreshStatusClock() {
    if (disposed || !selected) return
    const run = runs.get(selected), paper = papers.get(selected), detail = details.get(selected)
    if (!run || !paper || !detail) return
    const referencesRunning = Boolean(run.references?.running || paper.references?.status === 'running')
    if (!(run.busy || run.retrying || referencesRunning)) return
    const status = activityStatus(run, referencesRunning)
    if (detail.statusDescription.textContent !== status.text) detail.statusDescription.textContent = status.text
    if (detail.statusTiming.textContent !== status.timing) detail.statusTiming.textContent = status.timing
  }
  function refresh() {
    if (disposed) return
    const projection = analysisPapers(options.records(), jobs.list("references"))
    papers.clear(); projection.forEach(paper => papers.set(paper.key, paper))
    for (const [key, source] of openedSources) if (!papers.has(key)) papers.set(key, { key, source, date: new Date().toISOString() })
    for (const [key, run] of runs) {
      if (!papers.has(key)) papers.set(key, { key, source: run.source, date: run.createdAt })
      const paper = papers.get(key)!
      if (run.referenceTaskID) { const task = jobs.get(run.referenceTaskID); if (task && paperKey(task.source) === key) paper.references = task }
    }
    const ordered = [...papers.values()].sort((a, b) => b.date.localeCompare(a.date))
    for (const paper of ordered) {
      let row = rows.get(paper.key)
      if (!row) {
        const container = element(doc, "article", "jdx-analysis-record"), body = element(doc, "div", "jdx-analysis-row-body"), top = element(doc, "div", "jdx-analysis-row-top")
        const title = action(doc, paper.source.title, () => open(paper.source)); title.className = "jdx-analysis-title"
        const meta = element(doc, "p", "jdx-analysis-meta"), preview = element(doc, "div", "jdx-markdown jdx-analysis-preview")
        const state = badge(doc, ""), date = element(doc, "time", "jdx-analysis-date")
        top.append(state, date); body.append(top, title, meta, preview)
        const go = action(doc, "↗", () => { void openSource(papers.get(paper.key)!.source) }); go.title = uiText('analysis-workspace.open-original'); go.setAttribute("aria-label", go.title)
        container.append(body, go); container.dataset.paperKey = paper.key
        row = { root: container, title, meta, preview, state, date }; rows.set(paper.key, row)
      }
      const run = runs.get(paper.key), running = run?.busy || run?.references?.running || paper.references?.status === "running"
      row.title.textContent = paper.source.title; row.meta.textContent = metadataText(paper.source); row.meta.hidden = !row.meta.textContent
      row.date.textContent = timeText(paper.date)
      updateChatMarkdown(row.preview, paper.record?.summary || (running ? uiText('analysis-workspace.preparing-analysis-results') : paper.references ? uiText('analysis-workspace.open-the-details-to-view-references') : uiText('analysis-workspace.no-analysis-results-yet')))
      const warnings = analysisWarningsForDisplay(paper.record)
      row.state.textContent = running ? uiText('analysis-workspace.in-progress') : run?.error ? uiText('analysis-workspace.incomplete') : warnings.length || (paper.record && options.unsaved(paper.record.id)) ? uiText('analysis-workspace.review-needed') : paper.record ? uiText('analysis-workspace.analyzed-2') : uiText('analysis-settings.references')
      row.state.dataset.state = running ? "busy" : paper.record && !warnings.length ? "success" : "neutral"
      if (details.has(paper.key)) updateDetail(paper, details.get(paper.key)!)
    }
    let cursor = list.firstElementChild
    for (const paper of ordered) { const node = rows.get(paper.key)!.root; if (node !== cursor) list.insertBefore(node, cursor); cursor = node.nextElementSibling }
    for (const [key, row] of rows) if (!papers.has(key)) { row.root.remove(); rows.delete(key); if (key !== selected) { details.get(key)?.cleanup(); details.get(key)?.root.remove(); details.delete(key) } }
    empty.hidden = Boolean(ordered.length) || Boolean(selected)
  }
  function open(source: PaperAnalysisSource, tab?: AnalysisDetailTab) {
    const key = paperKey(source)
    openedSources.set(key, source)
    refresh()
    let paper = papers.get(key)
    if (!paper) { paper = { key, source, date: new Date().toISOString() }; papers.set(key, paper) }
    if (selected) { const current = details.get(selected)!; current.scrolls[tabNames.indexOf(current.active)] = section.scrollTop; current.reference.suspend(); current.root.hidden = true }
    else savedScroll = section.scrollTop
    selected = key; section.dataset.detail = "true"; list.hidden = true; empty.hidden = true; message.textContent = ""
    const detail = details.get(key) || createDetail(paper)
    updateDetail(paper, detail); detail.root.hidden = false
    selectTab(detail, tab || detail.active, false)
    if (!options.hideTabs) detail.tabs[tabNames.indexOf(detail.active)].focus({ preventScroll: true })
  }
  const history = analysisHistoryStore(host)
  const stop = jobs.subscribe(refresh)
  const stopHistory = history.subscribe(refresh)
  const statusClock = doc.defaultView?.setInterval(refreshStatusClock, 1000)
  void jobs.ready.then(refresh)
  void history.ready.then(refresh)
  return {
    refresh, open, back,
    setRun(run: AnalysisRunView) { runs.set(paperKey(run.source), run); refresh() },
    remove() {
      disposed = true
      if (statusClock !== undefined) doc.defaultView?.clearInterval(statusClock)
      stop(); stopHistory()
      for (const detail of details.values()) detail.cleanup()
    },
  }
}
