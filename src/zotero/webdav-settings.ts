import { cloudRuntime } from '@/cloud/runtime'
import { isDataCapsule } from '@/cloud/capsule'
import type { CloudProblem } from '@/cloud/vault'
import { uiText as t } from './ui-preferences'
import { element, action } from './ui/controls'
import { createChevron } from './ui/chevron'
import type { ZoteroLike } from './runtime'

function explain(code: CloudProblem) {
  const messages: Record<CloudProblem, [string, string]> = {
    account: ['请在两端登录同一 Zotero 个人账号。', 'Sign in to the same personal Zotero account on both computers.'],
    changed: ['账号、目录或远端版本已变更。请核实后重新连接。', 'Account, folder or remote history changed. Check before reconnecting.'],
    locked: ['请解锁本机密码库。也可使用网盘应用密码单独连接。', 'Unlock the local credential store or use a dedicated app password.'],
    address: ['请填写不含密码和查询参数的 HTTPS 网盘基址，避开 Zotero 附件目录。', 'Use an HTTPS WebDAV base URL outside the Zotero attachment folder, without credentials or a query.'],
    auth: ['请检查网盘用户名和应用密码。', 'Check your WebDAV username and app password.'],
    denied: ['网盘拒绝访问 jadense/。请检查目录权限和应用授权。', 'Access to jadense/ was denied. Check folder permissions and app authorization.'],
    client: ['数据胶囊拒绝了当前客户端。请检查该 WebDAV 账号是否已授权 Zotero。', 'Data Capsule rejected this client. Check the WebDAV account’s Zotero authorization.'],
    filetype: ['网盘不接受此同步文件格式。请检查允许上传的文件类型。', 'This server rejected the sync file format. Check which file types are allowed.'],
    upload: ['数据胶囊拒绝上传（HTTP 403）。请检查目录写入权限和允许上传的文件类型。', 'Data Capsule rejected the upload (HTTP 403). Check write permissions and permitted file types.'],
    listing: ['无法列出同步文件。请检查 jadense/ 的目录读取权限。', 'Cannot list sync files. Check read access to jadense/.'],
    delete: ['无法删除同步文件。请检查 jadense/ 的删除权限。', 'Cannot delete sync files. Check delete permissions for jadense/.'],
    space: ['无法访问同步空间。请检查网盘目录。', 'Cannot access the sync space. Check the folder.'],
    busy: ['请稍后再试。清理前须先完成待上传记录。', 'Try again later. Finish pending uploads before erasing cloud data.'],
    offline: ['暂时无法连接。联网后将自动重试。', 'Connection unavailable. Sync will retry automatically.'],
    quota: ['空间不足或单次上传过大，请检查网盘限制。', 'Check the server storage quota and upload limit.'],
    invalid: ['云端文件校验失败。已停止写入，请检查网盘备份。', 'Cloud data failed verification. Writes have stopped. Check your backup.'],
    missing: ['云端记录缺失或空间已停用。请检查网盘目录。', 'Cloud records are missing or the space was retired. Check the WebDAV folder.'],
    limit: ['记录超出容量，请检查长对话或精简快捷指令再试。', 'Check oversized conversations or reduce the number of prompts and retry.'],
    local: ['本地记录暂不可用，请稍后重试。', 'Local records are unavailable. Retry later.'],
    unsupported: ['此网盘或同步格式暂不兼容。', 'Unsupported WebDAV server or sync format.'],
  }
  return t(...messages[code])
}

export function wireWebDAV(host: ZoteroLike, container: HTMLElement | null) {
  const runtime = cloudRuntime(host)
  if (!runtime || !container) return () => {}
  const doc = container.ownerDocument, win = doc.defaultView!
  const row = element(doc, 'div', 'jdx-feature-model-row')
  row.dataset.webdavSync = ''
  const note = (text: string) => element(doc, 'p', 'jdx-manager-settings-note jdx-pref-card-note', text)
  const group = () => element(doc, 'div', 'jdx-settings-controls jdx-pref-field')
  const actions = (...buttons: HTMLButtonElement[]) => {
    const bar = element(doc, 'div', 'jdx-manager-actions jdx-pref-inline-actions')
    bar.append(...buttons)
    return bar
  }
  function disclosure(trigger: HTMLButtonElement, panel: HTMLElement) {
    panel.id = 'jadense-webdav-' + trigger.dataset.cloudAction
    trigger.setAttribute('aria-controls', panel.id)
    trigger.append(createChevron(doc))
    const setOpen = (open: boolean) => {
      panel.hidden = !open
      trigger.setAttribute('aria-expanded', String(open))
    }
    setOpen(false)
    return setOpen
  }
  function input(parent: HTMLElement, label: string, name: string, type = 'text') {
    const wrap = element(doc, 'label', type === 'checkbox'
      ? 'jdx-manager-checkbox jdx-pref-checkbox'
      : 'jdx-settings-controls jdx-manager-field jdx-pref-field')
    const field = element(doc, 'input')
    field.type = type
    field.dataset.cloudField = name
    field.autocomplete = 'off'
    field.spellcheck = false
    const text = element(doc, 'span', '', label)
    if (type === 'checkbox') wrap.append(field, text)
    else wrap.append(text, field)
    parent.append(wrap)
    return field
  }
  let disposed = false
  const status = element(doc, 'div', 'jdx-manager-inline-status jdx-pref-status')
  status.setAttribute('role', 'status')
  const showStatus = (issue?: CloudProblem, busy = false) => {
    status.dataset.kind = issue ? 'error' : 'info'
    status.textContent = issue ? explain(issue) : busy ? t('webdav-settings.working') : ''
  }
  const run = (work: () => Promise<unknown>) => {
    void work().catch(() => { if (!disposed && !runtime.status.issue) showStatus('local') })
  }
  const button = (name: string, text: string, work: () => Promise<unknown>, kind: 'primary' | 'ghost' | 'danger' = 'ghost') => {
    const node = action(doc, text, () => run(work), kind === 'primary' ? 'primary' : 'ghost')
    if (kind === 'danger') node.classList.add('jdx-manager-danger', 'jdx-pref-danger')
    node.dataset.cloudAction = name
    return node
  }
  const heading = element(doc, 'div')
  heading.append(element(doc, 'h3', '', t('webdav-settings.webdav-sync')),
    note(t('webdav-settings.sync-completed-conversations-and-references-across-your')))
  const setup = group()
  const begin = group()
  const clearValidation = () => {
    if (!runtime.status.issue && !runtime.status.busy) showStatus()
  }
  begin.addEventListener('input', clearValidation)
  const expand = action(doc, t('webdav-settings.set-up-sync'), () => {
    setSetupOpen(begin.hidden)
    if (!begin.hidden) configureMode()
    else {
      secret.value = ''
      clearValidation()
    }
  })
  expand.dataset.cloudAction = 'setup'
  const setSetupOpen = disclosure(expand, begin)
  setup.append(actions(expand), begin)
  const authorization = element(doc, 'div')
  const separate = input(authorization, t('webdav-settings.use-a-separate-webdav-app-password'), 'manual', 'checkbox')
  const destination = note('')
  authorization.append(destination)
  const manual = group()
  const base = input(manual, t('webdav-settings.https-base-url-without-zotero-s-automatic'), 'base', 'url')
  const username = input(manual, t('webdav-settings.webdav-username'), 'username')
  const secret = input(manual, t('webdav-settings.webdav-app-password'), 'secret', 'password')
  begin.append(authorization, manual)
  let suggested = runtime.suggested()
  let choseMode = false
  function updateDestination() {
    const address = separate.checked ? base.value : suggested?.base
    const capsule = address && isDataCapsule(address)
    const target = separate.checked ? t('webdav-settings.creates-jadense-under-the-specified-folder')
      : suggested ? t('webdav-settings.using-zotero-s-verified-webdav-connection-at') + new URL(suggested.base).host + '/…/jadense/'
        : t('webdav-settings.no-verified-https-webdav-connection-use-a')
    destination.textContent = capsule ? t('webdav-settings.cstcloud-data-capsule-new-spaces-use-zip') + ' ' + target : target
  }
  base.addEventListener('input', updateDestination)
  function configureMode() {
    suggested = runtime!.suggested()
    if (!choseMode) separate.checked = !suggested
    manual.hidden = !separate.checked
    if (separate.checked && suggested && !base.value) { base.value = suggested.base; username.value = suggested.username }
    if (!separate.checked) secret.value = ''
    updateDestination()
  }
  separate.addEventListener('change', () => { choseMode = true; configureMode() })
  begin.append(note(t('webdav-settings.use-the-same-personal-zotero-account-and')),
    note(t('webdav-settings.sync-uses-https-the-provider-and-anyone')))
  const enable = button('pair', t('webdav-settings.verify-and-enable-sync'), async () => {
    if (separate.checked && !secret.value) { showStatus('auth'); secret.focus(); return }
    const connection = separate.checked ? { base: base.value, username: username.value, appSecret: secret.value } : runtime.suggested()
    if (!separate.checked && (connection?.base !== suggested?.base || connection?.username !== suggested?.username)) {
      configureMode()
      showStatus('changed')
      return
    }
    if (!connection) { configureMode(); showStatus('address'); return }
    await runtime.pair({ ...connection, commands: false })
    if (disposed) return
    secret.value = ''
    await runtime.sync()
  }, 'primary')
  begin.append(actions(enable))
  const connected = group()
  const info = note('')
  const legacy = note(t('webdav-settings.this-computer-still-uses-a-legacy-encrypted'))
  connected.append(info, legacy)
  const include = input(connected, t('webdav-settings.also-sync-custom-prompts'), 'commands', 'checkbox')
  include.addEventListener('change', () => run(() => runtime.configure({ commands: include.checked })))
  const sync = button('sync', t('webdav-settings.sync-now'), () => runtime.sync(), 'primary')
  const pause = button('pause', '', () => runtime.configure({ paused: !runtime.status.paused }))
  const list = group()
  let refreshSelection: (() => void) | undefined
  function closeList() {
    setListOpen(false)
    list.replaceChildren()
    refreshSelection = undefined
  }
  const history = button('preview', t('webdav-settings.choose-existing-chats'), async () => {
    if (!list.hidden) { closeList(); return }
    const report = await runtime.preview()
    if (disposed) return
    setListOpen(true)
    const { eligible, skipped, reasons } = report
    const totals = t('webdav-settings.available', { count: eligible.length, skipped })
    const details = [
      [t('webdav-settings.group-sources'), reasons.group], [t('webdav-settings.incomplete'), reasons.incomplete],
      [t('webdav-settings.missing-text'), reasons.missing], [t('webdav-settings.format-or-size-limit'), reasons.unsupported],
    ].filter(([, count]) => count).map(([name, count]) => name + ' ' + count)
    list.replaceChildren(note([totals, ...details].join(' · ')))
    if (!eligible.length) return
    const all = input(list, t('classification-ui.select-all'), 'all', 'checkbox')
    const scroll = element(doc, 'div', 'jdx-cloud-chats')
    const checks = eligible.map(item => ({ ...item, box: input(scroll, item.title, 'chat', 'checkbox') }))
    const apply = button('include', t('webdav-settings.sync-selected-chats'), async () => {
      const ids = checks.filter(i => i.box.checked).map(i => i.id)
      if (!ids.length) return
      await runtime.include(ids)
      closeList()
    })
    const update = () => {
      const any = checks.some(item => item.box.checked)
      all.checked = checks.every(item => item.box.checked)
      all.indeterminate = any && !all.checked
      apply.disabled = !any || runtime.status.busy
    }
    all.onchange = () => {
      for (const item of checks) item.box.checked = all.checked
      update()
    }
    scroll.onchange = update
    refreshSelection = update
    update()
    list.append(scroll, actions(apply))
  })
  const setListOpen = disclosure(history, list)
  const more = element(doc, 'details')
  more.append(element(doc, 'summary', '', t('webdav-settings.disconnect-and-erase')))
  const disconnect = button('disconnect', t('webdav-settings.disconnect'), async () => {
    const message = runtime.status.legacy
      ? t('webdav-settings.disconnecting-removes-the-saved-key-for-the')
      : t('webdav-settings.disconnect-and-remove-the-saved-connection-on')
    if (win.confirm(message)) await runtime.disconnect()
  }, 'danger')
  const retire = button('retire', t('webdav-settings.erase-this-cloud-space'), async () => {
    if (win.confirm(t('webdav-settings.permanently-retire-this-space-and-erase-its'))) await runtime.disconnect(true)
  }, 'danger')
  const cleanup = group()
  cleanup.append(note(t('webdav-settings.deleting-a-chat-archives-copies-on-other')), actions(disconnect, retire))
  more.append(cleanup)
  connected.append(actions(sync, pause, history), list, more)
  row.append(heading, setup, connected, status)
  container.append(row)
  const render = () => {
    const s = runtime.status
    row.dataset.cloudState = s.busy ? 'busy' : s.issue || (s.paused ? 'paused' : s.configured ? 'active' : 'off')
    setup.hidden = s.configured
    connected.hidden = !s.configured
    legacy.hidden = !s.legacy
    if (!s.configured) closeList()
    else {
      choseMode = false
      secret.value = base.value = username.value = ''
      setSetupOpen(false)
    }
    info.textContent = [s.domain, s.paused ? t('document-results.paused') : t('jadense-mode-ui.enabled'),
      s.last ? t('webdav-settings.last-synced') + new Date(s.last).toLocaleString() : t('webdav-settings.not-yet-synced'),
      t('webdav-settings.pending') + s.pending, s.skipped ? t('webdav-settings.skipped') + s.skipped : ''].filter(Boolean).join(' · ')
    for (const control of Array.from(row.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input'))) {
      control.disabled = s.busy && control !== pause && control.dataset.cloudAction !== 'disconnect'
    }
    refreshSelection?.()
    include.checked = s.commands
    pause.textContent = s.paused ? t('webdav-settings.resume') : t('reference-workspace.pause')
    sync.disabled = s.busy || s.paused
    showStatus(s.issue, s.busy)
  }
  render()
  const stop = runtime.subscribe(render)
  return () => { disposed = true; stop(); secret.value = ''; row.remove() }
}
