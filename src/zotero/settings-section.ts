import { byokStorageNeedsMigration } from './ai-settings'
import { diagnostics } from './diagnostics'
import { observeSettingsStorageStatus, retrySettingsStore, settingsStorageStatus } from './settings-store'
import type { ZoteroLike } from './runtime'
import { uiText } from './ui-preferences'

const html = 'http://www.w3.org/1999/xhtml'

function settingsError(root: HTMLElement) {
  const doc = root.ownerDocument
  const row = doc.createElementNS(html, 'div')
  const status = doc.createElementNS(html, 'p')
  status.className = 'jdx-pref-status jdx-manager-inline-status'
  status.dataset.kind = 'error'
  status.setAttribute('role', 'status')
  const retry = doc.createElementNS(html, 'button') as HTMLButtonElement
  retry.type = 'button'
  retry.className = 'jdx-button'
  retry.textContent = uiText('重试', 'Retry')
  row.append(status, retry)
  return { row, status, retry }
}

/** A failing optional section can retry without remounting the rest of settings. */
export function mountSettingsSection(
  root: HTMLElement | null,
  stage: 'ocr_settings_mount' | 'subscription_settings_mount',
  mount: (root: HTMLElement, own: (stop: () => void) => void) => () => void,
) {
  if (!root) return () => {}
  const original = Array.from(root.childNodes)
  const failure = settingsError(root)
  let stop: (() => void) | undefined
  const start = (event?: Event) => {
    failure.row.remove()
    const rollback: (() => void)[] = []
    try { stop = mount(root, dispose => rollback.push(dispose)) }
    catch (error) {
      for (const dispose of rollback.reverse()) {
        try { dispose() } catch { /* Another section can still be used. */ }
      }
      root.replaceChildren(...original)
      diagnostics()?.record('preferences', stage, error)
      failure.status.textContent = uiText('此设置分区暂时无法载入。', 'This settings section could not load.')
      root.append(failure.row)
      if (event) failure.retry.focus()
    }
  }
  failure.retry.addEventListener('click', start)
  start()
  return () => { failure.retry.removeEventListener('click', start); failure.row.remove(); stop?.() }
}

export function mountSettingsStorageStatus(host: ZoteroLike, root: HTMLElement) {
  const message = settingsError(root)
  root.prepend(message.row)
  const render = () => {
    const state = settingsStorageStatus(host)
    message.row.hidden = state === 'ready' || state === 'uninitialized'
    message.retry.disabled = state === 'loading'
    message.status.textContent = state === 'loading'
      ? uiText('正在读取配置库…', 'Reading settings…')
      : state === 'read-only'
        ? uiText('配置库当前为只读。请检查插件版本和文件权限后重试。', 'Settings are read-only. Check the plugin version and file permissions, then retry.')
        : uiText('暂时无法访问配置库。请检查配置目录后重试。', 'Settings storage is unavailable. Check the profile folder and try again.')
  }
  const retry = () => { void retrySettingsStore(host).then(render, render) }
  const stop = observeSettingsStorageStatus(host, render)
  message.retry.addEventListener('click', retry)
  render()
  return () => { stop(); message.retry.removeEventListener('click', retry); message.row.remove() }
}

export function mountByokMigrationStatus(host: ZoteroLike, root: HTMLElement | null) {
  if (!root) return () => {}
  const message = settingsError(root)
  message.status.textContent = uiText('BYOK 密钥迁移未完成。解锁本机登录管理器后重试。', 'BYOK migration is pending. Unlock the local password manager and retry.')
  root.prepend(message.row)
  const render = () => { message.row.hidden = !byokStorageNeedsMigration(host) }
  const retry = async () => {
    message.retry.disabled = true
    try { await retrySettingsStore(host) }
    finally { message.retry.disabled = false; render() }
  }
  const stop = observeSettingsStorageStatus(host, render)
  message.retry.addEventListener('click', retry)
  render()
  return () => { stop(); message.retry.removeEventListener('click', retry); message.row.remove() }
}
