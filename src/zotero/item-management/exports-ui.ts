import type { ZoteroLike } from '../runtime'
import { uiText } from '../ui-preferences'
import { action, element } from '../ui/controls'
import { createChevron } from '../ui/chevron'
import { createJdxSelect } from '../ui/select'
import { itemExports, type ExportJob, type ExportSchedule, type ExportScope } from './exports'
import type { ExportErrorCode } from './exports-files'
import { mountExportStyles } from './exports-styles-ui'
import type { ConverterReview } from './exports-translators'

const messages: Record<ExportErrorCode, [string, string]> = {
  platform: ['当前 Zotero 无法导出到本地文件。', 'Local export is unavailable in this Zotero installation.'],
  scope: ['选区已变化。刷新检查范围后重试。', 'The scope changed. Refresh the item check and try again.'],
  empty: ['没有可导出的文献。', 'There are no items to export.'],
  dirty: ['有文献尚未保存。保存 Zotero 中的编辑后重试。', 'Some items have unsaved edits. Save them in Zotero and try again.'],
  translator: ['所选转换器无法导出。检查安装情况后重试。', 'The selected translator could not export. Check its installation and try again.'],
  'translator-changed': ['转换器已更新。请确认后重新启用任务。', 'The translator changed. Confirm it before resuming this export.'],
  'output-changed': ['目标文件已修改或移走。请重新选择文件。', 'The output file changed or was moved. Choose the file again.'],
  'output-in-use': ['另一个持续导出任务已使用该目标文件。', 'Another recurring export already uses this file.'],
  'output-invalid': ['无法使用这个位置。请选择有效的本地文件。', 'This location is unavailable. Choose a valid local file.'],
  write: ['导出写入失败。检查文件权限和可用空间。', 'Export could not write the file. Check permissions and free space.'],
  storage: ['无法保存持续导出设置。手动导出仍可使用。', 'Recurring export settings could not be saved. One-time export is still available.'],
  limit: ['导出任务达到上限（100 个任务、每任务 50,000 条范围记录或 4 MiB）。请缩小范围或移除旧任务。', 'Export limit reached (100 jobs, 50,000 scope references or 4 MiB per job). Reduce the scope or remove old jobs.'],
  interrupted: ['上次写入中断。请确认目标文件后恢复任务。', 'The last write was interrupted. Review the output file before resuming.'],
  'install-invalid': ['请选择有效的 Zotero 导出转换器。', 'Choose a valid Zotero export translator.'],
  'install-replaced': ['Zotero 中已有相同 ID 或文件名的转换器。', 'Zotero already has a translator with that ID or filename.'],
}
const showError = (code: unknown) => typeof code === 'string' && Object.hasOwn(messages, code)
  ? uiText(...messages[code as ExportErrorCode])
  : uiText('操作失败。请检查转换器和文件位置后重试。', 'The operation failed. Check the translator and file location and try again.')

function describeScope(scope: ExportScope | undefined) {
  if (!scope?.refs.length) return uiText('请先选择要导出的文献。', 'Select items to export.')
  if (scope.kind === 'collections') {
    const count = scope.refs.length
    const label = uiText(`${count} 个收藏夹`, `${count} ${count === 1 ? 'collection' : 'collections'}`)
    return scope.includeChildren ? uiText(`${label}及其子收藏夹`, `${label} and their subcollections`) : label
  }
  const count = scope.refs.length
  return uiText(`${count} 条文献`, `${count} ${count === 1 ? 'item' : 'items'}`)
}

function describeSchedule(schedule: ExportSchedule) {
  return schedule.kind === 'daily' ? uiText(`每天 ${schedule.time}`, `Daily at ${schedule.time}`) : uiText('文献变动时', 'When items change')
}

/** Uses the window’s frozen P2 scope for manual export. Recurring exports review their own persisted scope. */
export function mountItemExportControls(root: HTMLElement, zotero: ZoteroLike, getScope: () => ExportScope | undefined,
  subscribeScope?: (listener: () => void) => () => void) {
  const doc = root.ownerDocument
  if (!doc.defaultView) return () => {}
  const win: Window = doc.defaultView
  const service = itemExports(zotero)
  const heading = element(doc, 'h2', '', uiText('导出文献', 'Export items'))
  const scopeStatus = element(doc, 'p', 'jdx-im-note')
  const options = element(doc, 'div', 'jdx-manager-actions')
  const formatRoot = element(doc, 'div')
  const format = createJdxSelect(formatRoot, { ariaLabel: uiText('导出转换器', 'Export translator'), compact: true })
  formatRoot.id = 'item-management-export-format'
  const status = element(doc, 'p', 'jdx-manager-inline-status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  const recurring = element(doc, 'details', 'jdx-im-batch')
  const recurringHeader = element(doc, 'summary')
  recurringHeader.append(createChevron(doc, 'jdx-im-chevron', 'right'), element(doc, 'strong', '', uiText('持续导出', 'Recurring export')))
  const recurringBody = element(doc, 'div', 'jdx-im-batch-body')
  const scheduleLine = element(doc, 'div', 'jdx-manager-actions')
  const scheduleRoot = element(doc, 'div')
  const schedule = createJdxSelect(scheduleRoot, { ariaLabel: uiText('导出频率', 'Export frequency'), compact: true })
  schedule.setOptions([
    { value: 'changes', label: uiText('文献变动时', 'When items change') },
    { value: 'daily', label: uiText('每天定时', 'Daily') },
  ], 'changes')
  const timeLabel = element(doc, 'label', 'jdx-im-inline')
  const time = element(doc, 'input')
  time.type = 'time'
  time.value = '09:00'
  timeLabel.append(element(doc, 'span', '', uiText('本地时间', 'Local time')), time)
  timeLabel.hidden = true
  schedule.onChange(value => { timeLabel.hidden = value !== 'daily' })
  const jobs = element(doc, 'div')
  jobs.id = 'item-management-export-jobs'
  const recoveryNotice = element(doc, 'p', 'jdx-im-note')
  recoveryNotice.setAttribute('role', 'status')
  const converterReview = element(doc, 'div', 'jdx-im-confirm')
  converterReview.hidden = true
  const converterTools = element(doc, 'details', 'jdx-im-batch')
  const converterHeader = element(doc, 'summary')
  converterHeader.append(createChevron(doc, 'jdx-im-chevron', 'right'), element(doc, 'strong', '', uiText('Zotero 导出转换器', 'Zotero export translators')))
  const converterActions = element(doc, 'div', 'jdx-manager-actions')
  let disposed = false, busy = false, formatsAvailable = false
  let review: ConverterReview | undefined
  let refreshGeneration = 0

  const displayStatus = (text: string, kind?: 'error' | 'success') => {
    status.textContent = text
    if (kind) status.dataset.kind = kind
    else delete status.dataset.kind
  }

  const execute = (work: () => Promise<void>) => {
    if (busy || disposed) return
    busy = true
    status.dataset.busy = 'true'
    displayStatus(uiText('正在处理…', 'Working…'))
    controls()
    void work().catch(error => {
      if (!disposed) displayStatus(showError((error as { code?: string })?.code), 'error')
    }).finally(() => {
      busy = false
      delete status.dataset.busy
      if (!disposed) { controls(); renderJobs() }
    })
  }

  const exportButton = action(doc, uiText('导出到文件…', 'Export to file…'), () => execute(async () => {
    const scope = getScope()
    if (!scope?.refs.length) { displayStatus(describeScope(scope), 'error'); return }
    const exported = await service.exportOnce(win, scope, format.getValue())
    displayStatus(exported ? uiText('文献已导出。', 'Items exported.') : '', exported ? 'success' : undefined)
  }), 'primary')
  exportButton.classList.add('jdx-manager-primary')
  exportButton.id = 'item-management-export-once'
  const addJob = action(doc, uiText('选择文件并启用…', 'Choose file and enable…'), () => execute(async () => {
    const scope = getScope()
    if (!scope?.refs.length) { displayStatus(describeScope(scope), 'error'); return }
    const frequency: ExportSchedule = schedule.getValue() === 'daily' ? { kind: 'daily', time: time.value } : { kind: 'changes' }
    const job = await service.register(win, scope, format.getValue(), frequency)
    displayStatus(job?.error ? showError(job.error) : job ? uiText('持续导出已启用。', 'Recurring export is enabled.') : '',
      job?.error ? 'error' : job ? 'success' : undefined)
  }))
  addJob.id = 'item-management-export-schedule'
  const install = action(doc, uiText('添加本地转换器…', 'Add a local translator…'), () => execute(async () => {
    const next = await service.reviewConverter(win)
    if (disposed) return
    review = next
    renderReview()
    displayStatus('')
    if (next) converterReview.querySelector('button')?.focus()
  }))
  const saveConverter = action(doc, uiText('导出所选转换器…', 'Export selected translator…'), () => execute(async () => {
    const saved = await service.exportConverter(win, format.getValue())
    displayStatus(saved ? uiText('转换器文件已导出。', 'Translator file exported.') : '', saved ? 'success' : undefined)
  }))

  function controls() {
    const selected = getScope()
    const canWrite = formatsAvailable && Boolean(format.getValue()) && Boolean(selected?.refs.length) && !busy
    scopeStatus.textContent = describeScope(selected) + ' · ' + uiText('仅书目数据', 'Bibliographic data only')
    exportButton.disabled = !canWrite
    addJob.disabled = !canWrite || !service.canSchedule
    format.setDisabled(!formatsAvailable || busy)
    install.disabled = busy
    saveConverter.disabled = busy || !formatsAvailable || !format.getValue()
  }

  function renderReview() {
    converterReview.hidden = !review
    if (!review) { converterReview.replaceChildren(); return }
    const source = review
    const confirmation = element(doc, 'strong', '', uiText('确认安装此转换器', 'Confirm translator installation'))
    const identity = element(doc, 'p', 'jdx-im-note', `${source.label} · ${source.creator} · ${source.id}`)
    const trust = element(doc, 'p', 'jdx-im-note', uiText('Zotero 运行转换器中的代码。请仅安装你信任的来源。', 'Zotero runs the translator’s code. Install translators from sources you trust.'))
    const actions = element(doc, 'div', 'jdx-manager-actions')
    const confirm = action(doc, uiText('安装', 'Install'), () => execute(async () => {
      const added = await service.installConverter(win, source)
      if (disposed) return
      review = undefined
      renderReview()
      await refresh(added.id)
      install.focus()
      displayStatus(uiText('转换器已安装。', 'Translator installed.'), 'success')
    }), 'primary')
    confirm.classList.add('jdx-manager-primary')
    actions.append(confirm, action(doc, uiText('取消', 'Cancel'), () => {
      review = undefined
      renderReview()
      install.focus()
    }))
    converterReview.replaceChildren(confirmation, identity, trust, actions)
  }

  function jobsAction(job: ExportJob, key: string, text: string, callback: () => void) {
    const button = action(doc, text, callback)
    button.dataset.exportAction = `${job.id}-${key}`
    return button
  }

  function renderJobs() {
    recoveryNotice.textContent = service.recoveryIssues ? uiText(`有 ${service.recoveryIssues} 条导出记录无法恢复。其他任务仍可使用；原始坏记录已保留供诊断。`, `${service.recoveryIssues} export records could not be restored. Other jobs remain available; damaged records are retained for diagnosis.`) : ''
    recoveryNotice.hidden = !service.recoveryIssues
    const focus = (doc.activeElement as HTMLElement | null)?.dataset.exportAction
    const list = service.jobs().map(job => {
      const row = element(doc, 'section', 'jdx-im-batch')
      row.append(element(doc, 'h3', '', job.translatorLabel), element(doc, 'p', 'jdx-im-note', job.outputPath))
      const info = [describeScope(job.scope), describeSchedule(job.schedule),
        service.isRunning(job.id) ? uiText('导出中', 'Exporting') : job.enabled ? uiText('已启用', 'Enabled') : uiText('已暂停', 'Paused')]
      if (job.lastRun !== undefined) info.push(uiText('最近导出', 'Last export') + ' ' + new Date(job.lastRun).toLocaleString())
      row.append(element(doc, 'p', 'jdx-im-note', info.join(' · ')))
      if (job.error) row.append(element(doc, 'p', 'jdx-im-note', showError(job.error)))
      const actions = element(doc, 'div', 'jdx-manager-actions')
      const run = jobsAction(job, 'run', uiText('立即导出', 'Export now'), () => execute(async () => {
        await service.runJob(job.id)
        const current = service.jobs().find(value => value.id === job.id)
        displayStatus(current?.error ? showError(current.error) : uiText('文献已导出。', 'Items exported.'), current?.error ? 'error' : 'success')
      }))
      run.disabled = busy || service.isRunning(job.id) || !service.canSchedule
      const toggle = job.enabled
        ? jobsAction(job, 'toggle', uiText('暂停', 'Pause'), () => execute(() => service.pauseJob(job.id)))
        : jobsAction(job, 'toggle', uiText('重新选择文件并恢复…', 'Choose file and resume…'), () => execute(async () => {
          await service.resumeJob(win, job.id)
          const current = service.jobs().find(value => value.id === job.id)
          displayStatus(current?.error ? showError(current.error) : '', current?.error ? 'error' : undefined)
        }))
      toggle.disabled = !service.canSchedule || (!job.enabled && (busy || service.isRunning(job.id)))
      const remove = jobsAction(job, 'remove', uiText('移除任务', 'Remove task'), () => execute(async () => { await service.removeJob(job.id); addJob.focus() }))
      remove.disabled = !service.canSchedule
      actions.append(run, toggle, remove)
      row.append(actions)
      return row
    })
    jobs.replaceChildren(recoveryNotice, ...list)
    if (focus) Array.from(jobs.querySelectorAll('button')).find(button => button.dataset.exportAction === focus)?.focus()
  }

  async function refresh(requested = format.getValue()) {
    const generation = ++refreshGeneration
    formatsAvailable = false
    controls()
    try {
      const available = await service.listTranslators()
      if (disposed || generation !== refreshGeneration) return
      formatsAvailable = available.length > 0
      const placeholder = uiText('选择导出转换器', 'Select export translator')
      format.setOptions([{ value: '', label: placeholder }, ...available.map(row => ({
        value: row.id, label: row.label, description: row.extension ? '.' + row.extension : '',
      }))], available.some(row => row.id === requested) ? requested : '')
      if (!formatsAvailable) displayStatus(uiText('Zotero 未找到可用的导出转换器。', 'Zotero found no export translators.'), 'error')
    } catch (error) {
      if (!disposed && generation === refreshGeneration) displayStatus(showError((error as { code?: string })?.code), 'error')
    } finally {
      if (!disposed && generation === refreshGeneration) controls()
    }
  }

  scheduleLine.append(scheduleRoot, timeLabel, addJob)
  recurringBody.append(element(doc, 'p', 'jdx-im-note',
    uiText('Zotero 运行时更新你选择的文件。发现文件已被改动时会暂停任务。', 'Zotero updates the chosen file while open and pauses the task if the file changes externally.')), scheduleLine, jobs)
  recurring.append(recurringHeader, recurringBody)
  options.append(formatRoot, exportButton)
  converterActions.append(install, saveConverter)
  converterTools.append(converterHeader, converterActions, converterReview)
  root.append(heading, scopeStatus, options, recurring, converterTools, status)
  const detachStyles = mountExportStyles(root, service.styles)
  format.onChange(controls)
  const detach = service.subscribe(() => { if (!disposed) { controls(); renderJobs() } })
  const detachScope = subscribeScope?.(controls)
  renderJobs()
  void refresh()
  return () => {
    disposed = true
    detach()
    detachStyles()
    detachScope?.()
    format.destroy()
    schedule.destroy()
    root.replaceChildren()
  }
}
