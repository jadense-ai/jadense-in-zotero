/** 文献解析列表与单篇详情：只管理阅读状态，执行/持久化由 Manager 和独立任务层负责。 */
import { updateChatMarkdown } from "@/chat/markdown"
import { parseResearchPresentation } from "@/chat/research-presentation"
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
const metadataText = (source: PaperAnalysisSource) => [source.authors.join("、"), source.date || source.year, source.publicationTitle].filter(Boolean).join(" · ")
/** 翻译固定展示标题，不改写已保存的模型正文或笔记备份。 */
function noteLabel(text: string) {
  const labels: Record<string, string> = { 总体概述: "Overview", 研究问题: "Research question", 核心论点: "Central claim", 创新点: "Novelty", 研究方法: "Methods", 关键证据: "Key evidence", 研究结论: "Conclusions", 局限性: "Limitations", 未来工作: "Future work", 补充要点: "Additional findings" }
  const count = /^关键句与批注（(\d+) 条）$/.exec(text)
  return uiText(text, count ? `Source passages and notes (${count[1]})` : labels[text] || text)
}

let workspaceSequence = 0
const retainedHeading = /^保留笔记（(\d+) 条，未写入 PDF 批注）$/u

/** 历史只保存文本。仅识别插件生成的完整通知，未知警告继续逐字显示。 */
function skippedAnnotations(warning: string) {
  return /^(?:有 (\d+) 条内容未作为 PDF 批注采用；可恢复的笔记已保留供阅读。|(\d+) entries were not used as PDF annotations\. Recoverable notes were retained for review\.)$/u.exec(warning)?.slice(1).find(Boolean)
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
  empty.append(element(doc, "span", "jdx-empty-mark", "≡"), element(doc, "h3", "", uiText("从一篇文献开始", "Start with a paper")), element(doc, "p", "", uiText("在 PDF 阅读器中点击「解析」，即可在这里查看总结和解析笔记。", "Click Analyze in the PDF reader to see the summary and analysis notes here.")))
  root.replaceChildren(list, empty)
  const runs = new Map<string, AnalysisRunView>(), papers = new Map<string, AnalysisPaper>()
  const openedSources = new Map<string, PaperAnalysisSource>()
  const rows = new Map<string, { root: HTMLElement; title: HTMLButtonElement; meta: HTMLElement; preview: HTMLElement; state: HTMLElement; date: HTMLElement }>()
  type Detail = { root: HTMLElement; title: HTMLElement; meta: HTMLElement; date: HTMLElement; warning: HTMLElement; status: HTMLElement; statusTitle: HTMLElement; statusDescription: HTMLElement; statusTiming: HTMLElement; actions: HTMLElement; stop: HTMLButtonElement; resume: HTMLButtonElement; restart: HTMLButtonElement; readingTools: HTMLElement; retained: HTMLElement; retainedText: HTMLElement; summary: HTMLElement; notes: HTMLElement; loadNotes?(): void; tabs: HTMLButtonElement[]; panels: HTMLElement[]; active: AnalysisDetailTab; scrolls: number[]; signature: string; reference: ReturnType<typeof mountReferenceDetails>; cleanup(): void }
  const details = new Map<string, Detail>()
  let selected: string | undefined, savedScroll = 0, disposed = false, detailSequence = 0
  const labels: Record<AnalysisDetailTab, string> = { summary: uiText("解析总结", "Summary"), notes: uiText("解析笔记", "Analysis notes"), references: uiText("参考文献", "References") }
  const tabNames = Object.keys(labels) as AnalysisDetailTab[]
  const message = notice(doc)
  const activityStatus = (run: AnalysisRunView | undefined, referencesRunning: boolean) => {
    const presentation = run?.activity && (run.busy || run.retrying) ? requestActivityPresentation(run.activity) : undefined
    return {
      text: presentation?.text || run?.message
        || (referencesRunning
          ? uiText('已有解析结果可继续阅读，参考文献正在后台整理。', 'You can read the saved analysis while references are prepared in the background.')
          : uiText('已有内容会保留，可继续阅读。', 'Existing content is retained and remains readable.')),
      timing: presentation?.timing ?? '',
    }
  }
  root.append(message)
  async function openSource(source: PaperAnalysisSource, target = message) {
    try { target.textContent = await options.openSource(source) ? "" : uiText("原 PDF 不可用；已保存的解析仍可阅读。", "The original PDF is unavailable. Saved analysis remains readable.") }
    catch { target.textContent = uiText("无法打开原 PDF，请确认附件仍在文库中。", "Cannot open the original PDF. Check the attachment in your library.") }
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
        target.append(element(doc, "p", "jdx-result-empty", uiText("正在加载解析笔记…", "Loading analysis notes…")))
        void analysisHistoryStore(host).ensureNotes(record.id)
        return
      }
      target.append(element(doc, "p", "jdx-result-empty", uiText("这条记录没有解析笔记。", "This record has no analysis notes."))); return
    }
    const anchors: { note: { pageLabel: string; category: string; quote: string }; meta: HTMLElement }[] = []
    for (const block of parseResearchPresentation(record.notes)) {
      if (block.type === "heading") { if (block.level !== 1) target.append(element(doc, "h3", "jdx-note-heading", noteLabel(block.text))); continue }
      const retained = block.type === 'paragraph' && retainedHeading.exec(block.text)
      if (retained) {
        const heading = element(doc, 'h3', 'jdx-note-heading', uiText(block.text, `Retained notes (${retained[1]} not written to PDF)`))
        heading.dataset.jdxRetainedNotes = retained[1]; heading.tabIndex = -1; target.append(heading); continue
      }
      if (block.type === "annotation") {
        const note = element(doc, "article", "jdx-note-entry"), meta = element(doc, "div", "jdx-note-meta")
        meta.append(badge(doc, noteLabel(block.category)), element(doc, "span", "", uiText(`第 ${block.pageLabel} 页`, `Page ${block.pageLabel}`)))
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
        const link = action(doc, uiText('查看原文', 'View source'), () => {
          void open().catch(() => false).then(opened => {
            if (!opened) {
              const status = notice(doc)
              status.textContent = uiText('原文位置已不可用，请按页码核对。', 'The source location is unavailable. Check the displayed page.')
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
    const feedback = notice(doc), backButton = action(doc, uiText("← 解析历史", "← Analysis history"), back)
    nav.append(backButton, action(doc, uiText("打开原文 ↗", "Open PDF ↗"), () => { void openSource(papers.get(key)!.source, feedback) }))
    const hero = element(doc, "header", "jdx-analysis-hero"), eyebrow = element(doc, "div", "jdx-analysis-eyebrow", uiText("文献解析", "LITERATURE ANALYSIS"))
    const title = element(doc, "h2"), meta = element(doc, "p", "jdx-detail-metadata"), date = element(doc, "p", "jdx-detail-date")
    hero.append(eyebrow, title, meta, date)
    const run = element(doc, "div", "jdx-detail-run"), status = notice(doc), stop = action(doc, uiText("停止本次解析", "Stop analysis"), () => { reference.pause(); options.stop(papers.get(key)!.source) })
    const statusTitle = element(doc, 'strong', 'jdx-analysis-status-title')
    const statusDescription = element(doc, 'span', 'jdx-analysis-status-description')
    const statusTiming = element(doc, 'span', 'jdx-analysis-status-timing')
    statusTiming.setAttribute('aria-hidden', 'true')
    status.setAttribute('aria-atomic', 'true'); status.append(statusTitle, statusDescription, statusTiming)
    actionIcon(backButton, "back"); actionIcon(nav.lastElementChild as HTMLButtonElement, "open"); actionIcon(stop, "stop")
    const resume = action(doc, uiText('继续解析', 'Continue analysis'), () => { void analysisRuntime(host).start(papers.get(key)!.source.itemID) })
    actionIcon(resume, 'play'); resume.classList.add('jdx-button-primary')
    const restart = action(doc, uiText('重新解析', 'Reanalyze'), () => {
      const runtime = analysisRuntime(host), source = papers.get(key)!.source
      if (runtime.get(source.itemID)?.busy) return
      const confirmed = doc.defaultView?.confirm(uiText(
        '重新解析将放弃继续旧任务，使用当前模型重新生成，可能再次消耗积分。已有解析笔记和批注会保留；原请求的执行与计费状态不会因此重置。是否重新解析？',
        'Reanalyze with the current model instead of continuing the old task? This may incur new charges. Saved notes and annotations are retained; the original request’s execution and billing status are unchanged.',
      ))
      if (confirmed) { reference.pause(); void runtime.restart(source.itemID) }
    })
    actionIcon(restart, 'refresh')
    const actions = element(doc, 'div', 'jdx-analysis-run-actions')
    actions.setAttribute('role', 'group'); actions.setAttribute('aria-label', uiText('解析操作', 'Analysis actions'))
    actions.append(resume, restart, stop); run.append(status, actions)
    const readingTools = element(doc, 'div', 'jdx-analysis-reading-tools')
    const retained = element(doc, 'div', 'jdx-analysis-retained'), retainedText = element(doc, 'span')
    retainedText.setAttribute('role', 'status')
    const openNotes = action(doc, uiText('查看笔记', 'View notes'), () => {
      if (options.onOpenNotes) { options.onOpenNotes(); return }
      selectTab(detail, 'notes')
      const target = detail.notes.querySelector<HTMLElement>('[data-jdx-retained-notes]') ?? detail.notes
      target.focus(); target.scrollIntoView?.({ block: 'nearest' })
    })
    openNotes.classList.add('jdx-analysis-text-action')
    retained.append(retainedText, openNotes); readingTools.append(retained); readingTools.hidden = true
    const warning = notice(doc), tablist = element(doc, "div", "jdx-tabs jdx-detail-tabs")
    warning.classList.add('jdx-analysis-warning')
    tablist.setAttribute("role", "tablist"); tablist.setAttribute("aria-label", uiText("解析结果", "Analysis results"))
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
    detail.date.textContent = [record ? uiText(`解析于 ${timeText(record.createdAt)}`, `Analyzed ${timeText(record.createdAt)}`) : uiText("尚未生成解析总结", "No analysis summary yet"), uiText("本地保存", "Stored locally")].join(" · ")
    if (!record) detail.date.textContent = run?.busy ? uiText('正在解析 · 可继续阅读', 'Analyzing · Keep reading') : ''
    const referencesRunning = Boolean(run?.references?.running || paper.references?.status === 'running')
    const working = Boolean(run?.busy || run?.retrying || referencesRunning)
    const showStatus = working || Boolean(run?.error || run?.resumable)
    detail.statusTitle.textContent = run?.busy ? uiText('正在解析', 'Analysis in progress')
      : run?.retrying ? uiText('等待自动重试', 'Waiting to retry')
      : referencesRunning ? uiText('正在整理参考文献', 'Preparing references') : run?.error ? uiText('解析未完成', 'Analysis incomplete') : run?.resumable ? uiText('解析已暂停', 'Analysis paused') : ''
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
    detail.warning.textContent = [unsaved ? uiText("最新结果尚未完整保存，关闭窗口前请选中需要保留的内容并复制。", "The latest result is not fully saved. Select and copy anything you need before closing.") : "", ...warnings.filter(text => text !== retainedWarning)].filter(Boolean).join("\n")
    detail.warning.dataset.kind = unsaved ? "error" : "neutral"
    detail.retained.hidden = !retainedWarning
    detail.readingTools.hidden = !quietRestart && !retainedWarning
    if (retainedWarning) {
      const skipped = skippedAnnotations(retainedWarning)!
      const saved = /(?:^|\n)保留笔记（(\d+) 条，未写入 PDF 批注）(?:\n|$)/u.exec(record?.notes ?? '')?.[1]
      const text = saved === skipped
        ? uiText(`${saved} 条笔记已保留，未写入 PDF 批注`, `${saved} retained in notes, not written to the PDF`)
        : uiText(`${skipped} 条内容未写入 PDF 批注`, `${skipped} entries not written to the PDF`)
      if (detail.retainedText.textContent !== text) detail.retainedText.textContent = text
    }
    const signature = JSON.stringify(record ? [record.id, record.summary, record.hasNotes, record.notes] : [null, Boolean(run?.busy), Boolean(run?.error)])
    if (signature !== detail.signature) {
      detail.signature = signature
      detail.loadNotes = undefined
      updateChatMarkdown(detail.summary, record?.summary || uiText("尚无解析总结。请在 PDF 阅读器中点击「解析」。", "No analysis summary yet. Click Analyze in the PDF reader."))
      if (!record && run?.busy) {
        updateChatMarkdown(detail.summary, uiText('正在解析这篇文献，可继续阅读 PDF。结果准备好后会显示在这里。', 'Analysis is running. Keep reading your PDF; results will appear here when ready.'))
        detail.notes.replaceChildren(element(doc, 'p', 'jdx-result-empty', uiText('解析笔记将在生成完成后呈现。', 'Analysis notes will appear when ready.')))
      } else if (!record && run?.error) {
        updateChatMarkdown(detail.summary, uiText('本次解析未生成可展示的总结，可从阅读器工具条重试。', 'No summary is available from this run. Retry from the reader toolbar.'))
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
        const go = action(doc, "↗", () => { void openSource(papers.get(paper.key)!.source) }); go.title = uiText("打开原文", "Open original"); go.setAttribute("aria-label", go.title)
        container.append(body, go); container.dataset.paperKey = paper.key
        row = { root: container, title, meta, preview, state, date }; rows.set(paper.key, row)
      }
      const run = runs.get(paper.key), running = run?.busy || run?.references?.running || paper.references?.status === "running"
      row.title.textContent = paper.source.title; row.meta.textContent = metadataText(paper.source); row.meta.hidden = !row.meta.textContent
      row.date.textContent = timeText(paper.date)
      updateChatMarkdown(row.preview, paper.record?.summary || (running ? uiText("正在整理解析结果…", "Preparing analysis results…") : paper.references ? uiText("可进入详情查看参考文献。", "Open the details to view references.") : uiText("尚未生成解析结果。", "No analysis results yet.")))
      const warnings = analysisWarningsForDisplay(paper.record)
      row.state.textContent = running ? uiText("解析中", "In progress") : run?.error ? uiText("解析未完成", "Incomplete") : warnings.length || (paper.record && options.unsaved(paper.record.id)) ? uiText("结果待核对", "Review needed") : paper.record ? uiText("已解析", "Analyzed") : uiText("参考文献", "References")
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
