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
    status.textContent = issue ? explain(issue) : busy ? t('正在处理…', 'Working…') : ''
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
  heading.append(element(doc, 'h3', '', t('WebDAV 云同步', 'WebDAV sync')),
    note(t('在自己的电脑间同步已完成的对话和文献关联。PDF 仍由 Zotero 管理，上传文件、图片和模型密钥留在本机。',
      'Sync completed conversations and references across your computers. Zotero manages PDFs. Uploads, images and model keys stay on this device.')))
  const setup = group()
  const begin = group()
  const clearValidation = () => {
    if (!runtime.status.issue && !runtime.status.busy) showStatus()
  }
  begin.addEventListener('input', clearValidation)
  const expand = action(doc, t('设置云同步', 'Set up sync'), () => {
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
  const separate = input(authorization, t('使用独立 WebDAV 应用密码', 'Use a separate WebDAV app password'), 'manual', 'checkbox')
  const destination = note('')
  authorization.append(destination)
  const manual = group()
  const base = input(manual, t('HTTPS 网盘基址（不含自动追加的 zotero/）', 'HTTPS base URL without Zotero’s automatic zotero/ suffix'), 'base', 'url')
  const username = input(manual, t('网盘用户名', 'WebDAV username'), 'username')
  const secret = input(manual, t('网盘应用密码', 'WebDAV app password'), 'secret', 'password')
  begin.append(authorization, manual)
  let suggested = runtime.suggested()
  let choseMode = false
  function updateDestination() {
    const address = separate.checked ? base.value : suggested?.base
    const capsule = address && isDataCapsule(address)
    const target = separate.checked ? t('在所填目录内创建 jadense/。', 'Creates jadense/ under the specified folder.')
      : suggested ? t('使用 Zotero 已验证的 WebDAV 连接，目标为 ', 'Using Zotero’s verified WebDAV connection at ') + new URL(suggested.base).host + '/…/jadense/'
        : t('未检测到已验证的 HTTPS WebDAV。请使用独立连接或先在 Zotero 中验证。', 'No verified HTTPS WebDAV connection. Use a separate connection or verify in Zotero first.')
    destination.textContent = capsule ? t('中国科技云数据胶囊 · 新空间使用 ZIP 格式。', 'CSTCloud Data Capsule · New spaces use ZIP files.') + ' ' + target : target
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
  begin.append(note(t('各台电脑登录同一 Zotero 个人账号，连接同一网盘目录即可同步新对话。已有对话可稍后选择。',
    'Use the same personal Zotero account and WebDAV folder on each computer. New chats sync automatically. Choose older chats later.')),
    note(t('同步使用 HTTPS 传输。网盘服务商和有目录读取权限的人可以查看对话与指令正文，请使用可信的私人目录。',
      'Sync uses HTTPS. The provider and anyone with read access to this folder can read your chats and prompts. Use a trusted private folder.')))
  const enable = button('pair', t('验证并开启同步', 'Verify and enable sync'), async () => {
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
  const legacy = note(t('本机仍在使用旧版加密空间。断开后无法在此版本重新连接旧空间，请先备份本机对话。',
    'This computer still uses a legacy encrypted space. Back up local chats before disconnecting. This version cannot reconnect to the old space.'))
  connected.append(info, legacy)
  const include = input(connected, t('同时同步自定义快捷指令', 'Also sync custom prompts'), 'commands', 'checkbox')
  include.addEventListener('change', () => run(() => runtime.configure({ commands: include.checked })))
  const sync = button('sync', t('立即同步', 'Sync now'), () => runtime.sync(), 'primary')
  const pause = button('pause', '', () => runtime.configure({ paused: !runtime.status.paused }))
  const list = group()
  let refreshSelection: (() => void) | undefined
  function closeList() {
    setListOpen(false)
    list.replaceChildren()
    refreshSelection = undefined
  }
  const history = button('preview', t('选择已有对话', 'Choose existing chats'), async () => {
    if (!list.hidden) { closeList(); return }
    const report = await runtime.preview()
    if (disposed) return
    setListOpen(true)
    const { eligible, skipped, reasons } = report
    const totals = t('可选 ' + eligible.length + ' 条，跳过 ' + skipped + ' 条。', eligible.length + ' available, ' + skipped + ' skipped.')
    const details = [
      [t('群组来源', 'Group sources'), reasons.group], [t('尚未完成', 'Incomplete'), reasons.incomplete],
      [t('正文缺失', 'Missing text'), reasons.missing], [t('格式或容量限制', 'Format or size limit'), reasons.unsupported],
    ].filter(([, count]) => count).map(([name, count]) => name + ' ' + count)
    list.replaceChildren(note([totals, ...details].join(' · ')))
    if (!eligible.length) return
    const all = input(list, t('全选', 'Select all'), 'all', 'checkbox')
    const scroll = element(doc, 'div', 'jdx-cloud-chats')
    const checks = eligible.map(item => ({ ...item, box: input(scroll, item.title, 'chat', 'checkbox') }))
    const apply = button('include', t('纳入所选对话', 'Sync selected chats'), async () => {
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
  more.append(element(doc, 'summary', '', t('断开与清理', 'Disconnect and erase')))
  const disconnect = button('disconnect', t('断开本机', 'Disconnect'), async () => {
    const message = runtime.status.legacy
      ? t('断开后将移除本机保存的旧空间密钥，无法在此版本重新连接旧空间。本机对话和网盘文件均保留。确认断开？',
        'Disconnecting removes the saved key for the old space. This version cannot reconnect to it. Local chats and cloud files will remain. Disconnect?')
      : t('断开本机并移除插件保存的连接信息？本机记录与网盘内容均保留。',
        'Disconnect and remove the saved connection on this computer? Local chats and cloud files will remain.')
    if (win.confirm(message)) await runtime.disconnect()
  }, 'danger')
  const retire = button('retire', t('清除此空间的云端数据', 'Erase this cloud space'), async () => {
    if (win.confirm(t('将永久停用这个同步空间，并删除网盘上的同步记录，其他设备也会停止同步。本机内容保留。确认继续？',
      'Permanently retire this space and erase its cloud records for all devices? Local content will remain.'))) await runtime.disconnect(true)
  }, 'danger')
  const cleanup = group()
  cleanup.append(note(t('删除会话会同步删除标记，其他电脑的副本移入归档。清理前，网盘上仍保留历史版本。请先备份。', 'Deleting a chat archives copies on other computers. Previous versions remain on the server until erased. Back up first.')), actions(disconnect, retire))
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
    info.textContent = [s.domain, s.paused ? t('已暂停', 'Paused') : t('已开启', 'Enabled'),
      s.last ? t('上次同步 ', 'Last synced ') + new Date(s.last).toLocaleString() : t('尚未同步', 'Not yet synced'),
      t('待上传 ', 'Pending ') + s.pending, s.skipped ? t('已跳过 ', 'Skipped ') + s.skipped : ''].filter(Boolean).join(' · ')
    for (const control of Array.from(row.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input'))) {
      control.disabled = s.busy && control !== pause && control.dataset.cloudAction !== 'disconnect'
    }
    refreshSelection?.()
    include.checked = s.commands
    pause.textContent = s.paused ? t('恢复同步', 'Resume') : t('暂停', 'Pause')
    sync.disabled = s.busy || s.paused
    showStatus(s.issue, s.busy)
  }
  render()
  const stop = runtime.subscribe(render)
  return () => { disposed = true; stop(); secret.value = ''; row.remove() }
}
