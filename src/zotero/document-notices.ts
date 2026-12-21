import { requestIssue, requestIssueSummary, type RequestIssue } from '@/chat/request-feedback'
/** 文档执行错误的安全用户投影；单一任务入口通知，窗口只展示持久错误。 */
import type { ZoteroLike } from './runtime'
import { openManagerWindow, type ZoteroManagerWindow } from './manager-window'
import { copyTextToClipboard } from './connection-display'
import { uiText } from './ui-preferences'
import { show, type ToastAction } from './ui/toast'
import { TranslationRateLimitError } from '@/chat/translation-queue'

export type DocumentIssue = RequestIssue & { id: string; code: string; message: string; stage: string; action?: 'ocr' | 'connection'; retryAt?: number }
export function documentIssue(error: unknown, stage: string, kind = 'translation'): DocumentIssue {
  const value = error as { code?: string; status?: number }
  const fields = requestIssue(error)
  const code = (typeof value?.code === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,79}$/u.test(value.code) ? value.code : undefined) || (error instanceof TranslationRateLimitError ? 'RATE_LIMITED' : 'DOCUMENT_FAILED')
  const issue: DocumentIssue = { ...fields, id: fields.diagnosticId ?? fields.localDiagnosticId ?? crypto.randomUUID(), code, stage: fields.stage ?? stage, message: '' }
  const retained = uiText('document-notices.completed-content-is-retained')
  if (code.startsWith('OCR_')) { issue.action = 'ocr'; issue.message = uiText('document-notices.ocr-dependencies-or-models-are-not-ready') }
  if (code === 'OCR_PREPARING') issue.message = uiText('document-notices.ocr-preparation-is-in-progress-start-again')
  else if (code === 'OCR_DEPENDENCIES_MISSING') issue.message = uiText('document-notices.ocr-dependencies-are-incomplete-choose-enable-local')
  else if (code === 'OCR_MODELS_MISSING') issue.message = uiText('document-notices.ocr-models-are-not-ready-choose-continue')
  else if (code === 'POINTS_INSUFFICIENT' || value?.status === 402) { issue.action = 'connection'; issue.message = uiText(kind === 'translation' ? 'document-notices.translation-insufficient' : 'document-notices.insufficient-points') + retained }
  else if ([401, 403].includes(value?.status ?? 0) || code === 'AI_NOT_CONFIGURED') { issue.action = 'connection'; issue.message = uiText('document-notices.ai-configuration-is-missing-expired-or-lacks') + retained }
  else if (error instanceof TranslationRateLimitError || value?.status === 429) { issue.retryAt = error instanceof TranslationRateLimitError ? error.retryAt : undefined; issue.message = uiText('document-notices.the-service-is-rate-limited-retry-later') + (issue.retryAt ? new Date(issue.retryAt).toLocaleTimeString() : '') + retained }
  else if (code === 'OUTPUT_RESOURCES_CHANGED') issue.message = uiText('document-notices.this-chunk-has-missing-or-changed-image') + retained
  else if (code === 'OUTPUT_EMPTY') issue.message = uiText('document-notices.this-chunk-returned-no-translation-retry-it') + retained
  else if (code === 'STREAM_EARLY_EOF') issue.message = uiText('document-notices.the-translation-connection-was-interrupted-before-a') + retained
  else if (code === 'STREAM_INCOMPLETE') issue.message = uiText('document-notices.this-chunk-ended-incomplete-possibly-at-the') + retained
  else if (code === 'CONFIG_CHANGED') issue.message = uiText('document-notices.the-active-ai-configuration-changed-the-task') + retained
  else if (code === 'STORAGE_UNAVAILABLE') issue.message = uiText('document-notices.not-fully-saved-copy-the-content-now')
  else if (!issue.message) issue.message = requestIssueSummary(issue) + '。' + retained
  return issue
}

export function openDocumentSettings(host: ZoteroLike, action: 'ocr' | 'connection') {
  return openManagerWindow({ zotero: host, win: host.getMainWindow?.() as ZoteroManagerWindow | null,
    context: { pluginID: 'jadense-in-zotero@jadense.cn', rootURI: '' }, section: action === 'ocr' ? 'settings-ocr' : 'settings-connection' })
}

/** 单个任务管理器调用一次；失败的展示不得干扰任务落盘。 */
export function notifyDocumentIssue(host: ZoteroLike, issue: DocumentIssue, retry?: () => void, copy?: () => Promise<string>) {
  try {
    const recent = (globalThis as unknown as { Services?: { wm?: { getMostRecentWindow(type: null): Window | null } } }).Services?.wm?.getMostRecentWindow(null)
    const win = recent && !recent.closed && String(recent.location?.href).includes('jadense-in-zotero') ? recent : host.getMainWindow?.(); if (!win || win.closed) return
    const doc = win.document
    const actions: ToastAction[] = []
    if (issue.action) actions.push({ label: issue.action === 'ocr' ? uiText('document-notices.open-ocr-configuration') : uiText('document-notices.account-check-in'), onClick: () => { openDocumentSettings(host, issue.action!) } })
    if (retry) actions.push({ label: uiText('connection-display.retry'), onClick: retry })
    if (copy) actions.push({ label: uiText('document-notices.copy-content'), onClick: async () => { const text = await copy(); await copyTextToClipboard(host, text) }, closeOnClick: false })
    actions.push({ label: uiText('document-notices.copy-diagnostic-id'), onClick: () => { void copyTextToClipboard(host, issue.id) }, closeOnClick: false })
    show({ document: doc, themeRoot: doc.getElementById('jadense-manager-shell') ?? doc.documentElement, type: 'error', message: issue.message, duration: 0, actions, diagnosticId: issue.id })
  } catch { /* 展示不阻止执行或错误保存。 */ }
}


/** 历史页操作入口不触发 toast；同一错误在多个视图可读、可处理。 */
export function renderDocumentIssueActions(root: HTMLElement, host: ZoteroLike, issue?: DocumentIssue) {
  root.hidden = !issue
  if (root.dataset.issue === issue?.id) return
  root.dataset.issue = issue?.id ?? ''; root.replaceChildren()
  if (!issue) return
  const button = (text: string, run: () => void) => { const node = root.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml', 'button'); node.textContent = text; node.className = 'jdx-button'; node.addEventListener('click', run); root.append(node) }
  if (issue.action) button(issue.action === 'ocr' ? uiText('document-notices.open-ocr-configuration') : uiText('document-notices.account-connection'), () => { openDocumentSettings(host, issue.action!) })
  button(uiText('document-notices.copy-diagnostic-id'), () => { void copyTextToClipboard(host, issue.id) })
}
