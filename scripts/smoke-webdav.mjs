/* global IOUtils */
import JSZip from 'jszip'

// The same loopback drive survives the profile change and the cold restart.
export function webdavStub(capsule) {
  const folders = new Set(), objects = new Map()
  const serve = async (req, res) => {
    const path = req.url
    const reply = (status, body) => { res.writeHead(status); res.end(body) }
    if (!/^\/dav\/jadense\/[a-z0-9_./-]*$/.test(path)) throw new Error('Unexpected WebDAV path')
    if (!req.headers.authorization || req.headers.cookie) throw new Error('Unexpected WebDAV credentials')
    if (capsule && !/Zotero\//i.test(req.headers['user-agent'])) return reply(403, 'Client type mismatch')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    switch (req.method) {
      case 'MKCOL':
        if (folders.has(path)) return reply(405)
        folders.add(path)
        return reply(201)
      case 'PUT': {
        if (req.headers['if-none-match'] !== '*') throw new Error('Missing WebDAV write precondition')
        if (objects.has(path)) return reply(412)
        const bytes = Buffer.concat(chunks)
        if (capsule) {
          if (!path.startsWith('/dav/jadense/v3/') || !path.endsWith('.zip')) return reply(403, 'File type not allowed')
          if (req.headers['content-type'] !== 'application/zip') return reply(415)
          await JSZip.loadAsync(bytes, { checkCRC32: true })
        }
        objects.set(path, bytes)
        return reply(201)
      }
      case 'DELETE':
        return reply(objects.delete(path) ? 204 : 404)
      case 'GET':
        return objects.has(path) ? reply(200, objects.get(path)) : reply(404)
      case 'PROPFIND': {
        if (req.headers.depth !== '1') throw new Error('Unexpected WebDAV listing depth')
        if (!folders.has(path)) return reply(404)
        const rows = [...folders, ...objects.keys()]
          .filter(p => p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'))
          .map(p => '<d:response><d:href>' + p + '</d:href><d:propstat><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>')
        return reply(207, '<d:multistatus xmlns:d="DAV:">' + rows.join('') + '</d:multistatus>')
      }
      default: throw new Error('Unexpected WebDAV method')
    }
  }
  return { capsule, serve, objects }
}

/** Only run inside the disposable smoke profile. No real sync account or external requests. */
export async function verifyWebDAV({ Zotero, assert, waitFor, screenshot, report, findManager, findWindowContaining, config }) {
  const win = Zotero.getMainWindow()
  const runtime = await waitFor(() => Zotero.__jadenseCloud, 'cloud runtime')
  const user = Zotero.Users.getCurrentUserID, fetch = win.fetch, get = Zotero.Prefs.get
  const controller = Zotero.Sync.Runner.getStorageController('webdav')
  const originalAccess = controller.getPassword
  const request = Zotero.HTTP.request
  const settings = Zotero.__jadenseSettingsStore
  const prefix = 'extensions.jadenseInZotero.'
  const commands = prefix + 'chatQuickCommands'
  const root = config.webdavCapsule ? 'https://data.cstcloud.cn/dav/' : 'https://drive.invalid/dav/'
  const fake = { enabled: true, verified: true, scheme: 'https', url: root.slice(8), protocol: 'webdav', username: 'demo' }
  let appAccess = config.webdavPeer ? 'peer-access' : 'demo-access'
  let reads = 0, requests = 0, manager, preferences
  try {
    Zotero.Users.getCurrentUserID = () => 888001
    Zotero.Prefs.get = function (key, ...args) {
      if (key.startsWith('sync.storage.') && key.slice(13) in fake) return fake[key.slice(13)]
      return get.call(this, key, ...args)
    }
    controller.getPassword = async () => { reads++; return appAccess }
    const local = (url, options) => {
      requests++
      const path = String(url).slice(root.length)
      assert(path.startsWith('jadense/'), 'WebDAV request escaped its namespace')
      assert(new win.Headers(options.headers).get('Authorization') === 'Basic ' + win.btoa('demo:' + appAccess), 'Unexpected WebDAV authorization')
      return config.origin + '/dav/' + path
    }
    win.fetch = function(url, options) {
      if (!String(url).startsWith(root)) return fetch.call(win, url, options)
      assert(!config.webdavCapsule && options.redirect === 'error' && options.credentials === 'omit', 'Unexpected fetch transport')
      return fetch.call(win, local(url, options), options)
    }
    Zotero.HTTP.request = function(method, url, options) {
      if (!String(url).startsWith(root)) return request.call(this, method, url, options)
      assert(config.webdavCapsule && options.anon && !options.followRedirects, 'Unexpected native HTTP transport')
      return request.call(this, method, local(url, options), options)
    }
    const history = Zotero.__jadenseChatHistoryV2, stamp = new Date().toISOString()
    const id = 'smoke-webdav'
    const save = async source => IOUtils.writeUTF8(config.webdavFixture, JSON.stringify({ source }))
    const paper = async key => {
      const item = new Zotero.Item('book')
      item.libraryID = Zotero.Libraries.userLibraryID
      if (key) {
        item.key = key
        await item.loadPrimaryData()
      }
      item.setField('title', 'WebDAV sample')
      await item.saveTx()
      return item
    }
    if (config.webdavPeer || config.webdavResume) {
      const data = JSON.parse(await IOUtils.readUTF8(config.webdavFixture))
      if (config.webdavPeer) {
        await paper()
        const item = await paper(data.source.itemKey)
        assert(item.id !== data.source.itemID, 'Fixture needs distinct local IDs')
        await runtime.pair({ ...runtime.suggested(), commands: true })
        await runtime.sync()
        const rows = (await history.list({ scope: 'all', query: 'demo-assistant' })).items
        assert(reads > 0 && rows.length === 1 && rows[0].messageCount === 2, 'Second profile did not retrieve the chat')
        const chat = await history.load(rows[0].id)
        assert(chat.sources[0]?.itemID === item.id, 'Local Zotero item remapping failed')
        assert(JSON.parse(settings.read(commands)).commands.some(c => c.id === 'peer-prompt'), 'Optional prompt did not transfer')
        for (const role of ['user', 'assistant']) {
          history.append(chat.id, { id: 'peer-' + role, role, text: 'peer-' + role, status: 'complete', createdAt: stamp })
        }
        appAccess = 'peer-rotated'
        await runtime.sync()
        const count = requests
        Zotero.Users.getCurrentUserID = () => 888002
        try { await runtime.sync() } catch { /* expect the account guard */ }
        assert(runtime.status.issue === 'account' && requests === count, 'Account switch sent WebDAV traffic')
        Zotero.Users.getCurrentUserID = () => 888001
        await runtime.disconnect()
        const beforeManual = reads
        appAccess = 'manual-access'
        await runtime.pair({ base: root, username: 'demo', appSecret: appAccess, commands: true })
        await runtime.sync()
        const resumed = (await history.list({ scope: 'all', query: 'demo-assistant' })).items
        assert(reads === beforeManual && resumed.length === 1 && resumed[0].messageCount === 4, 'Manual reconnect duplicated or lost the chat')
        await runtime.disconnect()
        report.checks.push('webdav-discovery-on-second-profile', 'webdav-credential-change', 'webdav-manual-reconnect', 'webdav-remap-paper', 'webdav-continue-offline', 'webdav-custom-prompts', 'webdav-account-switch')
      } else {
        await waitFor(() => !runtime.status.busy, 'restored runtime')
        assert(runtime.status.configured && runtime.status.paused && !requests, 'Cold restart lost the paused connection')
        await runtime.configure({ paused: false })
        await runtime.sync()
        const chat = await history.load(id)
        assert(chat.messages.length === 4 && chat.messages.at(-1).text === 'peer-assistant', 'Remote reply missing after cold start')
        await runtime.disconnect(true)
        assert(!runtime.status.configured && await history.load(id), 'Space retirement failed')
        await IOUtils.remove(config.webdavFixture)
        report.checks.push('webdav-restart-credential', 'webdav-two-profile-roundtrip', 'webdav-retire')
      }
      return
    }
    await settings.setMany([
      { key: prefix + 'quickStartShown', value: true },
      { key: prefix + 'theme', value: config.appearanceLanguage === 'en-US' ? 'dark' : 'light' },
      { key: prefix + 'fontScale', value: config.appearanceLanguage === 'en-US' ? '150' : '100' },
    ])
    win.openDialog('chrome://jadense-in-zotero/content/manager.xhtml?section=settings-features', 'jadense-sync-smoke',
      'chrome,dialog=no,titlebar,resizable', { zotero: Zotero, section: 'settings-features', pluginID: 'jadense-in-zotero@jadense.cn' })
    manager = await waitFor(findManager, 'settings manager')
    const row = await waitFor(() => manager.document.querySelector('[data-webdav-sync]'), 'WebDAV settings')
    manager.document.getElementById('jadense-settings-tab-features').click()
    manager.document.querySelector('[data-settings-target="chat"]').click()
    const setup = row.querySelector('[data-cloud-action="setup"]')
    setup.focus()
    assert(manager.document.activeElement === setup, 'Sync setup cannot receive keyboard focus')
    const action = name => row.querySelector('[data-cloud-action="' + name + '"]').click()
    const field = (panel, name) => panel.querySelector('[data-cloud-field="' + name + '"]')
    const capture = async (panel, name) => {
      if (!config.screenshots) return
      const host = panel.ownerDocument.defaultView
      host.focus()
      panel.scrollIntoView({ block: 'start' })
      await Zotero.Promise.delay(250)
      await screenshot('webdav-' + name, host)
    }
    const exerciseSetup = async (name, panel) => {
      if (config.screenshots) panel.ownerDocument.defaultView.resizeTo(config.appearanceLanguage === 'en-US' ? 720 : 1100, 900)
      const toggle = panel.querySelector('[data-cloud-action="setup"]')
      toggle.click()
      assert(toggle.getAttribute('aria-expanded') === 'true', name + ' setup did not expand')
      const manual = field(panel, 'manual'), secret = field(panel, 'secret')
      assert(!manual.checked, name + ' did not default to the verified Zotero connection')
      await capture(panel, name + '-setup')
      const caption = manual.labels[0].querySelector('span')
      caption.scrollIntoView({ block: 'center' })
      const rect = caption.getBoundingClientRect()
      const hit = panel.ownerDocument.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      assert(hit?.closest('label')?.control === manual, name + ' cannot reach manual connection')
      hit.click()
      await capture(panel, name + '-manual')
      const pair = panel.querySelector('[data-cloud-action="pair"]')
      pair.focus()
      pair.click()
      assert(panel.ownerDocument.activeElement === secret && panel.querySelector('[role="status"]').dataset.kind === 'error',
        name + ' did not direct focus to the missing app credential')
      secret.value = 'discard-me'
      manual.click()
      assert(!secret.value && !manual.checked, name + ' retained hidden credentials')
      assert(panel.querySelector('[role="status"]').dataset.kind !== 'error', name + ' retained a validation error after returning to Zotero')
    }
    await exerciseSetup('manager', row)
    if (config.screenshots) {
      await settings.setMany([{ key: prefix + 'theme', value: config.appearanceLanguage === 'en-US' ? 'light' : 'dark' }])
      await capture(row, 'manager-theme')
    }
    await Promise.resolve(Zotero.Utilities.Internal.openPreferences('jadense-in-zotero-preferences'))
    preferences = await waitFor(() => findWindowContaining('jadense-in-zotero-preferences-pane'), 'native preferences')
    const peer = await waitFor(() => preferences.document.querySelector('[data-webdav-sync]'), 'native WebDAV settings')
    preferences.document.getElementById('jadense-in-zotero-settings-tab-features').click()
    await exerciseSetup('native', peer)
    report.checks.push('webdav-setup-labels-focus-and-clear')
    assert(!runtime.status.configured && reads === 0 && requests === 0, 'Opening settings triggered WebDAV access')
    assert(runtime.suggested()?.base === root, 'Verified host WebDAV unavailable')
    fake.username = 'changed-user'
    action('pair')
    assert(!runtime.status.busy && !reads && !requests && row.querySelector('[role="status"]').dataset.kind === 'error',
      'A changed WebDAV destination was used without review')
    fake.username = 'demo'
    action('setup')
    action('setup')
    report.checks.push('webdav-destination-change-before-setup')
    for (const [chatID, title] of [['older', 'Sample notes ' + 'ABCD'.repeat(16)], ['another', 'Reading notes']]) {
      history.create({ id: chatID, title, createdAt: stamp, updatedAt: stamp, sources: [], messages: [] }, false)
      for (const role of ['user', 'assistant']) {
        history.append(chatID, { id: chatID + '-' + role, role, text: chatID + '-' + role, status: 'complete', createdAt: stamp })
      }
    }
    await history.flush()
    action('pair')
    await waitFor(() => !runtime.status.busy && (runtime.status.issue || runtime.status.last), 'WebDAV pair and first sync')
    assert(!runtime.status.issue && runtime.status.configured && reads > 0, 'Pair failed at ' + runtime.status.issue + ' after ' + requests + ' mock requests')
    assert(peer.dataset.cloudState === 'active', 'Preferences did not observe pairing')
    action('preview')
    const chat = await waitFor(() => field(row, 'chat'), 'selectable chat')
    const all = field(row, 'all'), apply = row.querySelector('[data-cloud-action="include"]')
    assert(!chat.checked && apply.disabled, 'Older chats require an explicit selection')
    all.labels[0].click()
    assert(chat.checked && !apply.disabled, 'Select all did not include the old chat')
    chat.labels[0].click()
    assert(!all.checked && all.indeterminate && !apply.disabled, 'Partial selection lost its mixed state')
    await capture(row, 'manager-chats')
    action('preview')
    assert(!runtime.status.pending, 'Closing the preview enrolled a chat without confirmation')
    peer.querySelector('summary').click()
    await capture(peer, 'native-active')
    report.checks.push('webdav-preview-without-enrollment')
    assert(!runtime.status.commands, 'Prompt sync was enabled implicitly')
    peer.querySelector('[data-cloud-field="commands"]').click()
    await waitFor(() => !runtime.status.busy && row.querySelector('[data-cloud-field="commands"]').checked, 'shared prompt sync opt-in')
    await settings.setMany([{ key: commands, value: JSON.stringify({ version: 1, commands: [
      { id: 'peer-prompt', name: 'test', content: 'sample', createdAt: stamp, updatedAt: stamp },
    ] }) }])
    const item = await paper()
    const source = { id: 'paper', libraryID: item.libraryID, itemID: item.id, itemKey: item.key, kind: 'item', title: 'demo', text: '', citation: '' }
    history.create({ id, title: 'demo', createdAt: stamp, updatedAt: stamp, messages: [], sources: [] }, false)
    history.updateSources(id, [source], false)
    for (const role of ['user', 'assistant']) {
      history.append(id, { id: role, role, text: 'demo-' + role, status: 'complete', createdAt: stamp })
    }
    await history.flush()
    await waitFor(() => !row.querySelector('[data-cloud-action="sync"]').disabled, 'manual sync after automatic sync')
    action('sync')
    await waitFor(() => !runtime.status.busy, 'manual WebDAV sync')
    assert(!runtime.status.issue && !runtime.status.pending, 'Chat did not reach the mock drive')
    action('pause')
    await waitFor(() => peer.dataset.cloudState === 'paused', 'cross-window pause')
    await save(source)
    // The harness forcibly stops the isolated process. Allow Gecko's deferred login save first.
    await Zotero.Promise.delay(3000)
    report.checks.push('webdav-two-settings-hosts', 'webdav-authorization-opt-in', 'webdav-upload-pause')
  } finally {
    Zotero.HTTP.request = request
    win.fetch = fetch
    Zotero.Users.getCurrentUserID = user
    Zotero.Prefs.get = get
    controller.getPassword = originalAccess
    preferences?.close()
    manager?.close()
  }
}
