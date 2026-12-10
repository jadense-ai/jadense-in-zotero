/** 在两个独立启动的真实 Zotero 中验证旧 XPI 原位升级、历史查找和冷重启。 */
import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import JSZip from 'jszip'

/* global Zotero, Services, Components, ChromeUtils, IOUtils, PathUtils */
function legacyFixture(version) {
  const now = '2026-11-01T08:00:00.000Z'
  const sessions = Array.from({ length: 16 }, (_, i) => ({
    id: 'legacy-' + i,
    title: '研究讨论 ' + i,
    createdAt: now,
    updatedAt: now,
    sources: [],
    messages: Array.from({ length: 5 }, (_, j) => ({
      id: 'm-' + i + '-' + j,
      role: j % 2 ? 'assistant' : 'user',
      createdAt: now,
      status: 'complete',
      text:
        '记录 ' +
        i +
        '/' +
        j +
        ' ' +
        '测'.repeat(version === '0.6.21' ? 3800 : 2100) +
        (i === 7 && j === 1 ? ' 海马体积差异' : ''),
    })),
  }))
  sessions[2].messages[0].image = { id: '11111111-1111-4111-a111-111111111111', name: 'fixture.png', origin: 'upload' }
  sessions[4].messages[0].file = {
    id: '22222222-2222-4222-a222-222222222222',
    name: 'fixture.txt',
    mimeType: 'text/plain',
    size: 4,
  }
  if (version === '0.6.24')
    Object.assign(sessions[6].messages[0], {
      text: '长'.repeat(20000),
      textRef: '33333333-3333-4333-a333-333333333333',
    })
  return { version: 1, activeSessionId: 'legacy-11', sessions }
}

async function verifyHistory(config) {
  const assert = (v, message) => {
    if (!v) throw new Error(message)
  }
  const wait = async (fn, label) => {
    const start = Date.now()
    while (Date.now() - start < 35000) {
      const result = await fn()
      if (result) return result
      await Zotero.Promise.delay(75)
    }
    throw new Error(label)
  }
  const report = { phase: config.phase, pid: Services.appinfo.processID, host: Services.appinfo.version }
  let manager, popup
  try {
    await Zotero.initializationPromise
    await Zotero.uiReadyPromise
    assert(
      Zotero.Profile.dir.replace(/\\/g, '/').toLowerCase() === config.profile.replace(/\\/g, '/').toLowerCase(),
      'Isolated profile required',
    )
    const main = Zotero.getMainWindow()
    const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs')
    const fixture = legacyFixture(config.oldVersion),
      raw = JSON.stringify(fixture)
    const prefKey = 'extensions.jadenseInZotero.localChatState'
    const fromSQLite = Number(config.oldVersion.split('.')[1]) >= 7
    if (config.phase === 'upgrade') {
      assert((await AddonManager.getAddonByID(config.id)).version === config.oldVersion, 'Expected previous release')
      const previous = await wait(() => Zotero.__jadenseChatRuntime, 'Previous chat runtime unavailable')
      if (fromSQLite) {
        await previous.history.ready()
        for (const session of fixture.sessions) {
          previous.history.create({ ...session, messages: [] }, session.id === fixture.activeSessionId)
          for (const message of session.messages) previous.history.append(session.id, message)
        }
        await previous.history.flush()
      } else Zotero.Prefs.set(prefKey, raw)
      const file = async (dir, name, body) => {
        const root = PathUtils.join(config.profile, dir)
        await IOUtils.makeDirectory(root, { ignoreExisting: true })
        await IOUtils.writeUTF8(PathUtils.join(root, name), body)
      }
      await file(
        'jadense-chat-images',
        fixture.sessions[2].messages[0].image.id + '.txt',
        'data:image/png;base64,iVBORw0KGgo=',
      )
      await file('jadense-chat-files', fixture.sessions[4].messages[0].file.id + '.json', '{"text":"test"}')
      if (config.oldVersion === '0.6.24')
        await file(
          'jadense-chat-message-bodies',
          fixture.sessions[6].messages[0].textRef + '.txt',
          '长'.repeat(20000) + '正文末端验证',
        )
      Services.prefs.savePrefFile(null)
      const xpi = Components.classes['@mozilla.org/file/local;1'].createInstance(Components.interfaces.nsIFile)
      xpi.initWithPath(config.xpi)
      const installer = await AddonManager.getInstallForFile(xpi)
      assert((await installer.install()).id === config.id, 'Unexpected add-on ID')
    }
    const history = await wait(() => Zotero.__jadenseChatRuntime?.history, 'Candidate history unavailable')
    await history.ready()
    assert((await AddonManager.getAddonByID(config.id)).version === config.version, 'Candidate version mismatch')
    if (!fromSQLite) {
      // A complete import clears the old preference only after verifying its digest.
      const { Sqlite } = ChromeUtils.importESModule('resource://gre/modules/Sqlite.sys.mjs')
      const db = await Sqlite.openConnection({ path: PathUtils.join(config.profile, 'jadense-chat-history.sqlite') })
      try {
        const [digest] = await db.execute("SELECT value FROM metadata WHERE name='v1-import-digest'")
        const expected = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)))]
          .map(byte => byte.toString(16).padStart(2, '0')).join('')
        assert(digest?.getResultByName('value') === expected, 'Legacy import digest did not match the original preference')
        assert(!Zotero.Prefs.prefHasUserValue(prefKey), 'Verified legacy preference was not cleared')
      } finally { await db.close() }
    }
    for (const session of fixture.sessions) {
      const saved = await history.load(session.id)
      assert(saved?.messages.length === 5 && saved.title === session.title, 'Missing legacy session ' + session.id)
      for (const [i, old] of session.messages.entries()) {
        const m = saved.messages[i]
        assert(
          m.id === old.id && m.text === old.text + (old.textRef ? '正文末端验证' : ''),
          'Message content mismatch ' + old.id,
        )
        assert(m.image?.id === old.image?.id && m.file?.id === old.file?.id, 'Attachment reference mismatch ' + old.id)
      }
    }
    assert(
      await IOUtils.exists(
        PathUtils.join(config.profile, 'jadense-chat-images', fixture.sessions[2].messages[0].image.id + '.txt'),
      ),
      'Missing image file',
    )
    assert(
      await IOUtils.exists(
        PathUtils.join(config.profile, 'jadense-chat-files', fixture.sessions[4].messages[0].file.id + '.json'),
      ),
      'Missing file',
    )
    report.verified = { sessions: 16, messages: 80, attachmentReferences: 2 }
    const assistant = (await history.load('legacy-0')).messages.find(message => message.id === 'm-0-1')
    if (config.phase === 'upgrade') {
      history.update('legacy-0', { ...assistant, parts: [
        { type: 'reasoning', id: 'qa-reasoning', status: 'complete', text: 'QA_REASONING_NOT_SEARCHABLE' },
        { type: 'text', id: 'qa-answer', text: assistant.text },
      ] })
      await history.flush()
    } else {
      assert(assistant.parts?.length === 2 && assistant.parts[0].status === 'complete', 'Ordered parts lost on restart')
      assert(!(await history.list({ scope: 'all', query: 'QA_REASONING_NOT_SEARCHABLE' })).items.length, 'Reasoning entered history search')
    }
    report.structuredParts = config.phase === 'restart' ? 'persisted-and-not-indexed' : 'written'
    if (config.dataOnly) return
    if (config.scale && config.phase === 'upgrade') {
      // 大数据集只用于测量查询与渲染；升级保留性已用真实 v1 输入逐条验证。
      const { Sqlite } = ChromeUtils.importESModule('resource://gre/modules/Sqlite.sys.mjs')
      const options = { path: PathUtils.join(config.profile, 'jadense-chat-history.sqlite') }
      let db
      try {
        db = await Sqlite.openConnection({ ...options, extensions: ['fts5'] })
      } catch {
        db = await Sqlite.openConnection(options)
      }
      try {
        await db.executeTransaction(async () => {
          await db.execute(
            "WITH RECURSIVE n(i) AS(VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<10000) INSERT INTO sessions(id,title,createdAt,updatedAt) SELECT printf('scale-%05d',i),printf('论文讨论 %05d',i),'2026-12-01','2026-12-01' FROM n",
          )
          await db.execute(
            "WITH RECURSIVE n(i) AS(VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<10) INSERT INTO messages(session,id,body,data) SELECT s.id,s.id||'-'||i,'研究笔记 '||s.id||'-'||i,json_object('id',s.id||'-'||i,'role','user','createdAt','2026-12-01','status','complete') FROM sessions s CROSS JOIN n WHERE s.id GLOB :pattern",
            { pattern: 'scale-*' },
          )
        })
      } finally {
        await db.close()
      }
    }
    const expected = config.scale ? 50 : 16
    const chinese = config.phase === 'upgrade'
    const settings = Zotero.__jadenseSettingsStore
    const theme = chinese ? 'light' : 'dark'
    if (settings?.managed('extensions.jadenseInZotero.theme')) await settings.setMany([{ key: 'extensions.jadenseInZotero.theme', value: theme }])
    else Zotero.Prefs.set('extensions.jadenseInZotero.theme', theme, true)
    const started = Date.now()
    manager = main.openDialog(
      'chrome://jadense-in-zotero/content/manager.xhtml?section=chat',
      'history-test-manager',
      'chrome,dialog=no,titlebar,resizable,width=1100,height=760',
      { zotero: Zotero, section: 'chat', pluginID: config.id },
    )
    const doc = await wait(
      () => manager.document.querySelector('.jdx-chat-session-button') && manager.document,
      'Sidebar failed to load',
    )
    const sidebarRows = doc.querySelectorAll('.jdx-chat-session-button').length
    assert(sidebarRows === (config.scale ? 20 : 16), 'Sidebar row limit ' + sidebarRows)
    doc.getElementById('jadense-quick-start-close')?.click()
    doc.getElementById('jadense-chat-manage').click()
    popup = await wait(() => Zotero.__jadenseChatHistoryWindow, 'History window unavailable')
    const page = await wait(
      () => popup.document.querySelectorAll('#jdx-history-list li').length === expected && popup.document,
      'First page row limit',
    )
    const heading = page.querySelector('h1')?.textContent?.trim() ?? ''
    assert(Boolean(heading) && (chinese ? /[\u4e00-\u9fff]/.test(heading) : !/[\u4e00-\u9fff]/.test(heading)), 'Window language')
    report.openMilliseconds = Date.now() - started
    const rows = () => [...page.querySelectorAll('#jdx-history-list li')]
    const query = async (value, test) => {
      const input = page.getElementById('jdx-history-search')
      input.value = value
      input.dispatchEvent(new popup.Event('input', { bubbles: true }))
      await wait(test, 'Search ' + value)
    }
    if (config.scale && config.phase === 'upgrade') {
      const firstID = rows()[0].dataset.sessionId
      rows()[0].querySelector('input').click()
      page.getElementById('jdx-history-next').click()
      await wait(() => rows()[0]?.dataset.sessionId !== firstID && rows().length === 50, 'Second page')
      const secondID = rows()[0].dataset.sessionId
      rows()[0].querySelector('input').click()
      page.getElementById('jdx-history-bulk-archive').click()
      await wait(async () => {
        const r = await history.list({ scope: 'archived' })
        return r.items.some((x) => x.id === firstID) && r.items.some((x) => x.id === secondID)
      }, 'Cross-page archive')
      page.querySelector('[data-scope="archived"]').click()
      await wait(() => rows().length === 2, 'Archive filter')
      page.getElementById('jdx-history-select-page').click()
      page.getElementById('jdx-history-bulk-restore').click()
      await wait(async () => !(await history.list({ scope: 'archived' })).items.length, 'Bulk restore')
      page.querySelector('[data-scope="all"]').click()
      await wait(() => rows().length === 50, 'Back to all')
    }
    const searchStart = Date.now()
    await query(
      '海马体积',
      () => rows().length === 1 && rows()[0].querySelector('.jdx-history-snippet')?.textContent.includes('海马体积'),
    )
    report.bodySearchMilliseconds = Date.now() - searchStart
    const short = await history.list({ scope: 'all', query: '海马' })
    assert(short.items[0]?.matchedMessageId === 'm-7-1', 'Two-character search did not locate the message')
    if (config.phase === 'upgrade') {
      rows()[0].querySelector('[data-action="pin"]').click()
      await wait(
        () => page.getElementById('jdx-history-list').getAttribute('aria-busy') === 'false'
          && rows()[0]?.querySelector('[data-action="pin"]')?.getAttribute('aria-pressed') === 'true',
        'Save pin',
      )
    } else
      assert(
        (await history.list({ scope: 'pinned' })).items.some((s) => s.id === 'legacy-7'),
        'Pin lost on restart',
      )
    if (config.capture) {
      await query('', () => rows().length === expected)
      await Zotero.Promise.delay(220)
      const { capture } = ChromeUtils.importESModule('chrome://remote/content/shared/Capture.sys.mjs')
      const win = Components.utils.unwaiveXrays(popup)
      const canvas = await capture.canvas(win, win.browsingContext, 0, 0, win.innerWidth, win.innerHeight, {})
      const png = win.atob(capture.toBase64(canvas, 'image/png'))
      await IOUtils.write(
        config.capture,
        Uint8Array.from(png, (c) => c.charCodeAt(0)),
      )
      await query('海马体积', () => rows().length === 1)
    }
    rows()[0].querySelector('[data-action="open"]').click()
    await wait(
      () => doc.querySelector('[data-message-id="m-7-1"]') && (popup.closed || manager.document.hasFocus()),
      'Return to matched conversation',
    )
    report.sidebarRows = sidebarRows
    report.dialogRows = expected
    report.library = config.scale ? { sessions: 10016, messages: 100080 } : report.verified
    await history.flush()
    // Language applies on restart and is SQLite-backed once migrated.
    if (chinese && settings?.managed('extensions.jadenseInZotero.displayLanguage')) {
      await settings.setMany([{ key: 'extensions.jadenseInZotero.displayLanguage', value: 'en-US' }])
    }
  } catch (error) {
    report.error = String(error)
    report.stack = String(error.stack)
  } finally {
    await IOUtils.writeJSON(config.result, report)
    if (popup && !popup.closed) popup.close()
    manager?.close()
    const startup = Components.classes['@mozilla.org/toolkit/app-startup;1'].getService(
      Components.interfaces.nsIAppStartup,
    )
    Zotero.getMainWindow().setTimeout(() => startup.quit(Components.interfaces.nsIAppStartup.eForceQuit), 250)
  }
}

const [exe, oldXpi, newXpi, ...args] = process.argv.slice(2)
if (!exe || !oldXpi || !newXpi)
  throw new Error('Pass Zotero executable, previous XPI, candidate XPI and optionally --scale')
const root = await mkdtemp(path.join(tmpdir(), 'jadense-chat-upgrade-'))
const profile = path.join(root, 'profile'),
  data = path.join(root, 'data'),
  ext = path.join(profile, 'extensions')
const configPath = path.join(root, 'phase.json')
await mkdir(ext, { recursive: true })
await mkdir(data)
const manifest = async (file) =>
  JSON.parse(await (await JSZip.loadAsync(await readFile(file))).file('manifest.json').async('string'))
const old = await manifest(oldXpi),
  candidate = await manifest(newXpi),
  id = candidate.applications.zotero.id
if (old.applications.zotero.id !== id) throw new Error('Expected an in-place upgrade')
await copyFile(oldXpi, path.join(ext, id + '.xpi'))
const helper = new JSZip(),
  helperID = 'chat-history-smoke@jadense.invalid'
helper.file(
  'manifest.json',
  JSON.stringify({
    manifest_version: 2,
    name: 'Local chat history check',
    version: '1.0',
    applications: {
      zotero: {
        id: helperID,
        strict_min_version: '8.0',
        strict_max_version: '10.0.*',
        update_url: 'https://example.invalid/test.json',
      },
    },
  }),
)
helper.file(
  'bootstrap.js',
  [
    legacyFixture.toString(),
    verifyHistory.toString(),
    'function startup(){void IOUtils.readJSON(' +
      JSON.stringify(configPath) +
      ').then(verifyHistory)} function shutdown(){} function install(){} function uninstall(){}',
  ].join('\n'),
)
await writeFile(path.join(ext, helperID + '.xpi'), await helper.generateAsync({ type: 'nodebuffer' }))
console.log(root)
for (const phase of ['upgrade', 'restart']) {
  await writeFile(path.join(profile, 'user.js'), [
    'user_pref("extensions.autoDisableScopes",0);',
    'user_pref("extensions.enabledScopes",15);',
    'user_pref("extensions.update.enabled",false);',
    'user_pref("extensions.jadenseInZotero.quickStartShown",true);',
    'user_pref("extensions.jadenseInZotero.displayLanguage","' + (phase === 'upgrade' ? 'zh-CN' : 'en-US') + '");',
  ].join('\n'))
  const result = path.join(root, phase + '.json'),
    capture = path.join(root, phase + '.png')
  await writeFile(
    configPath,
    JSON.stringify({
      phase,
      result,
      profile,
      capture: args.includes('--screenshots') ? capture : undefined,
      dataOnly: args.includes('--data-only'),
      scale: args.includes('--scale'),
      id,
      oldVersion: old.version,
      version: candidate.version,
      xpi: path.resolve(newXpi),
    }),
  )
  const child = spawn(exe, ['-no-remote', '-profile', profile, '-datadir', data], {
    windowsHide: true,
    stdio: 'ignore',
  })
  let report, launchError
  child.on('error', (e) => {
    launchError = e
  })
  const limit = Date.now() + 125000
  while (!report && Date.now() < limit) {
    if (launchError) throw launchError
    report = await readFile(result, 'utf8')
      .then(JSON.parse)
      .catch(() => null)
    if (!report) await delay(200)
  }
  if (!report) {
    child.kill()
    throw new Error('Timed out waiting for ' + result)
  }
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(report.pid, 0)
    } catch {
      break
    }
    await delay(150)
  }
  if (report.error) throw new Error(report.error + ' ' + report.stack)
  console.log(JSON.stringify(report))
}
