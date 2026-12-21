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
  if (task.status === 'waiting') return uiText('pdf-translation-files.waiting-to-resume')
  return task.status === 'partial' ? uiText('pdf-translation-files.partially-translated') : task.status === 'complete' ? uiText('literature-workspace.saved')
    : task.status === 'queued' || task.status === 'running' ? uiText('diagnostics-panel.running') : uiText('pdf-translation-files.incomplete')
}

/** 以完整附件身份过滤；异步动作失败仅在本页显示。 */
export function mountPDFTranslationFiles(root: HTMLElement, host: ZoteroLike, source: DocumentIdentity, selectedID?: string) {
  const doc = root.ownerDocument, jobs = pdfTranslationJobs(host), status = notice(doc), list = element(doc, 'div')
  root.append(element(doc, 'p', 'jdx-literature-meta', uiText('pdf-translation-files.the-latest-result-for-each-paper-and')), status, list)
  const clearCaches = action(doc, uiText('pdf-translation-files.clear-cloud-ocr-and-outline-caches'), () => {
    if (!doc.defaultView?.confirm(uiText('pdf-translation-files.clear-local-cloud-ocr-and-outline-caches'))) return
    void perform(clearCaches, async () => {
      await cleanLocalCache('jadense-cloud-ocr', undefined, true)
      await cleanLocalCache('jadense-pdf-outlines', undefined, true)
      const cacheHost = host as ZoteroLike & { __jadenseCloudCache?: Map<string, unknown> }
      cacheHost.__jadenseCloudCache?.clear()
      status.textContent = uiText('pdf-translation-files.local-caches-cleared')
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
      if (task.status === 'waiting') heading.append(action(doc, uiText('dialog.cancel'), () => jobs.cancel(task.id)))
      else if (task.status !== 'complete') {
        const retry = action(doc, uiText('pdf-translation-files.translate-remaining-passages'), () => jobs.retry(task.id))
        retry.disabled = jobs.isActive(task.id); heading.append(retry)
      }
      const date = task.createdAt && Number.isFinite(Date.parse(task.createdAt)) ? new Date(task.createdAt).toLocaleString() : uiText('pdf-translation-files.historical-record-date-unknown')
      row.append(heading, element(doc, 'p', 'jdx-literature-meta', `${date} · ${task.pages} ${uiText('pdf-translation-files.pages')}`))
      row.append(element(doc, 'p', 'jdx-literature-meta', `${pdfModeLabel(task.mode ?? 'full')} · ${pdfCoverageText(task.artifact?.coverage ?? task.coverage)}`))
      if (task.error) row.append(element(doc, 'p', 'jdx-notice', task.error))
      const controls = element(doc, 'div', 'jdx-actions')
      const original = action(doc, uiText('pdf-translation-files.open-original-pdf'), () => { void perform(original, () => openOriginalPDF(host, task.source)) })
      const open = action(doc, uiText('pdf-translation-files.open-bilingual-pdf'), () => { void perform(open, () => openSavedPDFTranslation(host, task.id)) }, 'primary')
      original.dataset.pdfFileAction = 'original'; open.dataset.pdfFileAction = 'open'
      controls.append(open, original)
      const remove = action(doc, uiText('pdf-translation-files.delete-version'), () => {
        if (!doc.defaultView?.confirm(uiText('pdf-translation-files.delete-the-local-pdfs-and-translation-cache'))) return
        void perform(remove, async () => { await jobs.delete(task.id); signature = ''; refresh(); list.querySelector<HTMLButtonElement>('button')?.focus() })
      })
      remove.disabled = !jobs.canDelete(task.id)
      remove.dataset.pdfFileAction = 'delete'
      if (remove.disabled) remove.title = uiText('pdf-translation-files.pause-the-task-and-close-readers-of')
      controls.append(remove)
      const exports = element(doc, 'details', 'jdx-pdf-exports'), trigger = element(doc, 'summary', '', uiText('pdf-translation-files.export-pdf'))
      trigger.append(createChevron(doc, 'jdx-export-chevron', 'down', 14))
      const exportOptions = element(doc, 'div', 'jdx-pdf-export-options')
      exports.append(trigger, exportOptions)
      for (const [kind, label] of [['mono', uiText('pdf-translation-files.export-translated-pdf')], ['dual', uiText('pdf-translation-files.export-bilingual-pdf')]] as const) {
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
    if (!tasks.length) list.append(element(doc, 'p', 'jdx-result-empty', uiText('pdf-translation-files.no-bilingual-pdfs-yet-use-bilingual-pdf')))
    const current = selectedID && list.querySelector<HTMLElement>('[aria-current=true]')
    if (current && !selectedVisible) { current.scrollIntoView?.({ block: 'nearest' }); selectedVisible = true }
  }
  refresh()
  const unsubscribe = jobs.subscribe(refresh)
  return { refresh, remove() { disposed = true; unsubscribe() } }
}
