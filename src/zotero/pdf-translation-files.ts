import { pdfCoverageText, pdfModeLabel } from './pdf-translation-policy'
/** 翻译文件历史：只展示已有本地产物，打开指定版本或调用现有 PDF 导出，不启动翻译。 */
import type { DocumentIdentity } from './pdf-document'
import type { ZoteroLike } from './runtime'
import { pdfTranslationJobs, type PDFTranslationTask } from './pdf-translation-jobs'
import { openOriginalPDF, openSavedPDFTranslation } from './pdf-translation-reader'
import { sameAttachment } from './document-results'
import { translationLanguageDisplayLabel } from '@/chat/translation-languages'
import { action, badge, element, notice } from './ui/controls'
import { createChevron } from './ui/chevron'
import { uiText } from './ui-preferences'
import { cleanLocalCache } from './cache-retention'

export function pdfFileStatus(task: PDFTranslationTask) {
  if (task.status === 'waiting') return uiText('等待自动恢复', 'Waiting to resume')
  return task.status === 'partial' ? uiText('部分完成', 'Partially translated') : task.status === 'complete' ? uiText('已保存', 'Saved')
    : task.status === 'queued' || task.status === 'running' ? uiText('进行中', 'Running') : uiText('未完成', 'Incomplete')
}

/** 以完整附件身份过滤；异步动作失败仅在本页显示。 */
export function mountPDFTranslationFiles(root: HTMLElement, host: ZoteroLike, source: DocumentIdentity, selectedID?: string) {
  const doc = root.ownerDocument, jobs = pdfTranslationJobs(host), status = notice(doc), list = element(doc, 'div')
  root.append(element(doc, 'p', 'jdx-literature-meta', uiText('每篇最新成果和未完成任务保留；其他已结束版本最多保留 180 天、200 条。删除版本会移除其本地 PDF 和缓存。', 'The latest result for each paper and unfinished tasks are retained. Other finished versions are kept for up to 180 days or 200 records. Deleting a version removes its local PDFs and cache.')), status, list)
  const clearCaches = action(doc, uiText('清理云 OCR 和大纲缓存', 'Clear cloud OCR and outline caches'), () => {
    if (!doc.defaultView?.confirm(uiText('清理所有文献的本地云 OCR 和大纲缓存？之后使用时可能需要重新识别或翻译。', 'Clear local cloud OCR and outline caches for all papers? Later use may require recognition or translation again.'))) return
    void perform(clearCaches, async () => {
      await cleanLocalCache('jadense-cloud-ocr', undefined, true)
      await cleanLocalCache('jadense-pdf-outlines', undefined, true)
      const cacheHost = host as ZoteroLike & { __jadenseCloudCache?: Map<string, unknown> }
      cacheHost.__jadenseCloudCache?.clear()
      status.textContent = uiText('本地缓存已清理。', 'Local caches cleared.')
    })
  })
  root.append(clearCaches)
  let disposed = false, signature = '', busy = false, selectedVisible = false
  const perform = async (button: HTMLButtonElement, work: () => Promise<unknown>) => {
    if (busy) return
    const enabled = Array.from(list.querySelectorAll<HTMLButtonElement>('button')).filter(control => !control.disabled)
    busy = true; button.disabled = true; enabled.forEach(control => { control.disabled = true }); status.textContent = ''
    try { await work() } catch (error) { if (!disposed) status.textContent = error instanceof Error ? error.message : String(error) }
    finally {
      busy = false
      if (!disposed) {
        button.disabled = false; enabled.forEach(control => { control.disabled = false }); refresh()
        if (!button.isConnected) (list.querySelector<HTMLButtonElement>('button') ?? clearCaches).focus()
      }
    }
  }
  function refresh() {
    if (disposed || busy) return
    const tasks = jobs.list().filter(task => sameAttachment(task.source, source))
    const next = JSON.stringify(tasks.map(task => [task.id, task.status, task.error, task.pages, task.createdAt, task.artifact?.revision, jobs.canDelete(task.id)]))
    if (next === signature) return
    signature = next; list.replaceChildren()
    for (const task of tasks) {
      const row = element(doc, 'article', 'jdx-literature-event'), heading = element(doc, 'div', 'jdx-literature-event-heading')
      row.dataset.pdfTaskId = task.id
      if (task.id === selectedID) row.setAttribute('aria-current', 'true')
      heading.append(element(doc, 'strong', '', `${translationLanguageDisplayLabel(task.languages.sourceLanguage)} → ${translationLanguageDisplayLabel(task.languages.targetLanguage)}`), badge(doc, pdfFileStatus(task), task.status === 'complete' ? 'complete' : 'neutral'))
      if (task.status === 'waiting') heading.append(action(doc, uiText('取消', 'Cancel'), () => jobs.cancel(task.id)))
      else if (task.status !== 'complete') {
        const retry = action(doc, uiText('补译未完成部分', 'Translate remaining passages'), () => jobs.retry(task.id))
        retry.disabled = jobs.isActive(task.id); heading.append(retry)
      }
      const date = task.createdAt && Number.isFinite(Date.parse(task.createdAt)) ? new Date(task.createdAt).toLocaleString() : uiText('历史记录（时间未知）', 'Historical record (date unknown)')
      row.append(heading, element(doc, 'p', 'jdx-literature-meta', `${date} · ${task.pages} ${uiText('页', 'pages')}`))
      row.append(element(doc, 'p', 'jdx-literature-meta', `${pdfModeLabel(task.mode ?? 'full')} · ${pdfCoverageText(task.artifact?.coverage ?? task.coverage)}`))
      if (task.error) row.append(element(doc, 'p', 'jdx-notice', task.error))
      const controls = element(doc, 'div', 'jdx-actions')
      const original = action(doc, uiText('打开原文 PDF', 'Open original PDF'), () => { void perform(original, () => openOriginalPDF(host, task.source)) })
      const open = action(doc, uiText('打开双语对照阅读', 'Open bilingual PDF'), () => { void perform(open, () => openSavedPDFTranslation(host, task.id)) }, 'primary')
      original.dataset.pdfFileAction = 'original'; open.dataset.pdfFileAction = 'open'
      controls.append(open, original)
      const remove = action(doc, uiText('删除此版本', 'Delete version'), () => {
        if (!doc.defaultView?.confirm(uiText('删除此版本的本地 PDF 和翻译缓存？已导出的文件将保留。', 'Delete the local PDFs and translation cache for this version? Exported copies will be retained.'))) return
        void perform(remove, async () => { await jobs.delete(task.id); signature = ''; refresh(); list.querySelector<HTMLButtonElement>('button')?.focus() })
      })
      remove.disabled = !jobs.canDelete(task.id)
      remove.dataset.pdfFileAction = 'delete'
      if (remove.disabled) remove.title = uiText('请先暂停任务并关闭此版本的阅读窗口。', 'Pause the task and close readers of this version first.')
      controls.append(remove)
      const exports = element(doc, 'details', 'jdx-pdf-exports'), trigger = element(doc, 'summary', '', uiText('导出 PDF', 'Export PDF'))
      trigger.append(createChevron(doc, 'jdx-export-chevron', 'down', 14))
      const exportOptions = element(doc, 'div', 'jdx-pdf-export-options')
      exports.append(trigger, exportOptions)
      for (const [kind, label] of [['mono', uiText('导出译文 PDF', 'Export translated PDF')], ['dual', uiText('导出双语 PDF', 'Export bilingual PDF')]] as const) {
        const save = action(doc, label, () => { exports.open = false; trigger.focus(); void perform(save, () => jobs.export(task.id, kind, doc.defaultView!)) })
        save.dataset.pdfFileAction = 'export-' + kind
        save.disabled = !jobs.hasOutput(task); exportOptions.append(save)
      }
      exports.addEventListener('keydown', event => {
        if (event.key === 'Escape' && exports.open) { event.preventDefault(); exports.open = false; trigger.focus() }
      })
      exports.addEventListener('focusout', event => { if (!exports.contains(event.relatedTarget as Node | null)) exports.open = false })
      if (jobs.hasOutput(task)) controls.append(exports)
      open.disabled = !jobs.hasOutput(task); row.append(controls); list.append(row)
    }
    if (!tasks.length) list.append(element(doc, 'p', 'jdx-result-empty', uiText('暂无对照翻译。请在 PDF 阅读器工具条中使用“对照翻译”，完成后会自动显示在这里。', 'No bilingual PDFs yet. Use Bilingual PDF in the PDF reader toolbar. Completed files appear here automatically.')))
    const current = selectedID && list.querySelector<HTMLElement>('[aria-current=true]')
    if (current && !selectedVisible) { current.scrollIntoView?.({ block: 'nearest' }); selectedVisible = true }
  }
  refresh()
  const unsubscribe = jobs.subscribe(refresh)
  return { refresh, remove() { disposed = true; unsubscribe() } }
}
