/** 解析历史里的简阅版本：纯本地读取，打开与浏览不发起翻译。 */
import type { DocumentIdentity } from './pdf-document'
import type { ZoteroLike } from './runtime'
import { simpleReadingJobs } from './simple-reading-jobs'
import { openSavedSimpleReading } from './simple-reading'
import { action, element } from './ui/controls'
import { uiText } from './ui-preferences'
import { translationLanguageDisplayLabel } from '@/chat/translation-languages'

export function mountSimpleReadingHistory(root: HTMLElement, host: ZoteroLike, source: DocumentIdentity) {
  const jobs = simpleReadingJobs(host), doc = root.ownerDocument, status = element(doc, 'p'), list = element(doc, 'div')
  status.setAttribute('role', 'status')
  const open = (id: string) => { void openSavedSimpleReading(host, source, id).catch(error => { status.textContent = error instanceof Error ? error.message : uiText('simple-reading-history.could-not-open-reading-mode') }) }
  root.append(element(doc, 'p', 'jdx-literature-meta', uiText('simple-reading-history.the-latest-translation-for-each-paper-and')), status, list)
  let disposed = false
  const refresh = () => {
    if (disposed) return
    list.replaceChildren()
    const tasks = jobs.list().filter(task => task.source.itemID === source.itemID && task.source.libraryID === source.libraryID && task.source.itemKey === source.itemKey)
    if (!tasks.length) list.append(element(doc, 'p', 'jdx-result-empty', uiText('simple-reading-history.no-reading-translations-yet-open-reading-mode')))
    for (const task of tasks) {
      const row = element(doc, 'article', 'jdx-literature-event')
      const heading = element(doc, 'div', 'jdx-literature-event-heading'), count = Object.keys(task.outputs).length
      const version = action(doc, translationLanguageDisplayLabel(task.languages.targetLanguage), () => open(task.id))
      version.classList.add('jdx-literature-event-title')
      const date = new Date(task.createdAt).toLocaleString()
      version.setAttribute('aria-label', uiText('simple-reading-history.open-reading-translation', { textContent: version.textContent, date }))
      heading.append(version, element(doc, 'time', '', date))
      const remove = action(doc, uiText('pdf-translation-files.delete-version'), () => {
        if (!doc.defaultView?.confirm(uiText('simple-reading-history.delete-the-local-reading-translation-and-cache'))) return
        remove.disabled = true
        void jobs.delete(task.id).then(() => { if (!disposed) { refresh(); list.querySelector<HTMLButtonElement>('button')?.focus() } }, error => {
          if (!disposed) { status.textContent = error instanceof Error ? error.message : String(error); refresh() }
        })
      })
      remove.disabled = !jobs.canDelete(task.id)
      if (remove.disabled) remove.title = uiText('simple-reading-history.stop-translation-and-close-readers-of-this')
      heading.append(remove)
      row.append(heading, element(doc, 'p', 'jdx-literature-meta', uiText('simple-reading-history.blocks-translated', { count, total: task.total })))
      list.append(row)
    }
  }
  const unsubscribe = jobs.subscribe(refresh)
  async function load() {
    status.replaceChildren()
    try { await jobs.load(); await jobs.prune() } catch {
      if (disposed) return
      if (!list.querySelector('article')) list.replaceChildren()
      status.append(doc.createTextNode(uiText('literature-workspace.reading-translations-could-not-be-loaded')), action(doc, uiText('literature-workspace.retry-loading'), () => { void load() }))
    }
  }
  refresh(); void load()
  return { refresh, remove() { disposed = true; unsubscribe() } }
}
