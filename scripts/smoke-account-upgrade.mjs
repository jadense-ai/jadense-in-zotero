/** 用隔离 Zotero profile、旧版 XPI、真实登录管理器和系统浏览器验证升级后的授权连续性。 */
/* global Zotero, IOUtils, ChromeUtils, Services, Components */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'

const args = process.argv.slice(2)
const arg = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const source = 'jadense-in-zotero'
const pluginId = 'jadense-in-zotero@jadense.cn'
const helperId = 'account-upgrade-smoke@jadense.invalid'
const legacy = 'jdx_ext_synthetic_legacy_upgrade_only'
const official = 'jdx_ext_synthetic_official_upgrade_only'

/** 此函数被序列化到新建临时 profile 的验收伴随插件，所有个人数据都由本脚本生成。 */
async function nativeCheck(config) {
  let phase, stage = 'start', manager, doc, oldLaunch, error
  const normalize = value => String(value).replace(/\\/g, '/').replace(/\/$/,'').toLowerCase()
  const check = (value, message) => { if (!value) throw new Error(message) }
  const report = details => IOUtils.writeUTF8(config.report, JSON.stringify({ phase, stage, pid:Services.appinfo.processID, ...details }))
  const until = async (fn, label) => {
    stage = label
    await report({})
    const deadline = Date.now() + 60000
    while (Date.now() < deadline) {
      const value = await fn()
      if (value) return value
      await Zotero.Promise.delay(100)
    }
    const status = doc?.getElementById('jadense-manager-settings-status')
    throw new Error('Timed out at ' + label + (status?.textContent ? ': ' + status.textContent.slice(0,180) : ''))
  }
  try {
    const step = await IOUtils.readJSON(config.phaseFile)
    phase = step.phase
    await Zotero.initializationPromise
    await Zotero.uiReadyPromise
    check(normalize(Zotero.Profile.dir) === normalize(config.profile), 'Unexpected profile')
    check(normalize(Zotero.DataDirectory.dir) === normalize(config.data), 'Unexpected data directory')
    const win = Zotero.getMainWindow()
    oldLaunch = Zotero.launchURL
    // 让系统浏览器请求使用专用的临时 Edge 资料目录；回环请求仍来自真实浏览器。
    Zotero.launchURL = url => {
      if (!url.startsWith(config.origin + '/account/link?')) return
      void win.fetch(config.origin + '/fixture/browser', {method:'POST', body:url})
    }
    await until(() => Zotero.Reader._registeredListeners.some(item => item.pluginID === config.pluginId), 'release initialized')
    const setting = key => Zotero.__jadenseSettingsStore?.managed(key)
      ? Zotero.__jadenseSettingsStore.read(key) : Zotero.Prefs.get(key)
    const baseKey = 'extensions.jadenseInZotero.baseUrl'
    if (phase === 'legacy-save' || phase === 'authorize') {
      const store = Zotero.__jadenseSettingsStore
      if (store?.managed(baseKey)) await store.setMany([{ key: baseKey, value: config.origin }])
      else Zotero.Prefs.set(baseKey, config.origin)
    }
    check(setting(baseKey) === config.origin, 'Lost fixture origin on upgrade')
    const openManager = async () => {
      manager = win.openDialog('chrome://jadense-in-zotero/content/manager.xhtml?section=settings-connection','jadense-upgrade-smoke',
        'chrome,dialog=no,titlebar,resizable,width=1000,height=800', {zotero:Zotero,section:'settings-connection',pluginID:config.pluginId})
      await until(() => manager.document.readyState === 'complete' && (manager.document.getElementById('jadense-conn-refresh') || manager.document.getElementById('jadense-manager-account-refresh')), 'manager opened')
      doc = manager.document
    }
    await openManager()
    const control = id => doc.getElementById('jadense-manager-' + id)
    const pref = () => setting('extensions.jadenseInZotero.token')
    const checkRetiredLogin = async () => {
      await until(() => control('authorize')?.dataset.authState === 'legacy', 'browser migration action')
      check(pref() !== config.legacy, 'Manual credential remained in preferences')
      check(doc.getElementById('jadense-conn-refresh')?.hidden, 'Manual credential enabled the account panel')
    }
    if (phase === 'legacy-save') {
      control('token-edit')?.click()
      control('token-input').value = config.legacy
      control('token-input').dispatchEvent(new manager.Event('input', {bubbles:true}))
      control('token-save').click()
      await until(() => pref() === config.legacy, 'legacy saved in old settings')
    }
    if (phase === 'authorize' || phase === 'upgrade') {
      if (phase === 'upgrade') await checkRetiredLogin()
      else check(!pref(), 'Fresh profile unexpectedly contains a token')
      const authorize = control('authorize')
      check(authorize && !authorize.disabled, 'Missing enabled browser authorization button')
      authorize.click()
    }
    if (['authorize','upgrade','official-restart'].includes(phase)) {
      await until(() => String(pref()).startsWith('jadense-login:v1:browser:'), 'credential pointer browser')
      const services = win.Services ?? Services
      const matches = await services.logins.searchLoginsAsync({ origin: 'chrome://jadense-in-zotero', httpRealm: 'jadense-account-v1' })
      const item = matches.find(row => row.username === pref())
      check(item && JSON.parse(item.password).token === config.official, 'Native login manager did not preserve the fixture credential')
    }
    const kind = ['authorize','upgrade','official-restart'].includes(phase) ? 'official' : 'legacy'
    const checkBusiness = async () => {
      const counts = async () => (await win.fetch(config.origin + '/fixture/count?kind=' + kind)).json()
      const refreshBtn = doc.getElementById('jadense-conn-refresh') || control('account-refresh')
      const foldersBtn = control('migrate-load-folders')
      await until(() => !refreshBtn.hidden && !refreshBtn.disabled && !foldersBtn.disabled, 'account commands ready')
      const before = await counts()
      refreshBtn.click()
      await until(() => !foldersBtn.disabled, 'folder refresh ready')
      foldersBtn.click()
      await until(async () => {
        const after = await counts()
        return after.account > before.account && after.folders > before.folders
      }, 'account and favorite folder APIs confirmed')
    }
    await checkBusiness()
    const fixtureId = 'open-client-upgrade'
    const fixtureNotes = 'Synthetic analysis notes kept across the client upgrade.'
    const checkCandidate = async () => {
      if (!config.browserUpgrade) return
      const store = await until(() => Zotero.__jadenseAnalysisHistoryStore, 'analysis history store')
      await store.ready
      check(await store.ensureNotes(fixtureId) === fixtureNotes, 'Migrated analysis notes differ')
      check(doc.getElementById('jadense-connection-panel-sync'), 'Missing client sync workspace')
    }
    if (config.browserUpgrade && phase === 'authorize') {
      Zotero.Prefs.set('extensions.jadenseInZotero.paperAnalysisHistory', JSON.stringify({version:1,records:[{
        id:fixtureId, createdAt:'2026-11-25T08:00:00.000Z', source:{itemID:1, libraryID:1, itemKey:'DEMO0001',title:'Upgrade fixture',authors:[],year:'2026'},
        summary:'Synthetic summary', notes:fixtureNotes,
      }]}))
    }
    if (phase === 'official-restart') await checkCandidate()
    const {AddonManager} = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs')
    const addon = await AddonManager.getAddonByID(config.pluginId)
    check(addon?.isActive, 'Target add-on is inactive')
    const version = addon.version
    if (step.install) {
      stage = 'install XPI through AddonManager'
      await report({})
      const file = Components.classes['@mozilla.org/file/local;1'].createInstance(Components.interfaces.nsIFile)
      file.initWithPath(step.install)
      const install = await AddonManager.getInstallForFile(file)
      const previousListener = Zotero.Reader._registeredListeners.find(item => item.pluginID === config.pluginId && item.type === 'renderToolbar')
      const installed = await install.install()
      check(installed?.id === config.pluginId && installed.version === step.installVersion, 'Unexpected installed add-on')
      await until(() => Zotero.Reader._registeredListeners.some(item => item.pluginID === config.pluginId && item.type === 'renderToolbar' && item !== previousListener), 'runtime reloaded without restart')
      manager?.close()
      await openManager()
      if (phase === 'legacy-save') await checkRetiredLogin()
      else await checkBusiness()
      await checkCandidate()
    }
    Services.prefs.savePrefFile(null)
    await report({state:'passed', version, installed:step.installVersion, hotBusiness:!!step.install && phase !== 'legacy-save', manualBlockedAfterUpgrade:!!step.install && phase === 'legacy-save'})
  } catch (failure) {
    error = String(failure)
    await report({state:'failed', error})
  } finally {
    if (oldLaunch) Zotero.launchURL = oldLaunch
    manager?.close()
    // 正常退出，等待 Gecko 写入 prefs.js、key4.db 和 logins.json。
    Zotero.getMainWindow().setTimeout(() => {
      const startup = Components.classes['@mozilla.org/toolkit/app-startup;1'].getService(Components.interfaces.nsIAppStartup)
      startup.quit(Components.interfaces.nsIAppStartup.eForceQuit)
    }, 200)
  }
}

async function main() {
  const zotero = arg('--zotero'), browser = arg('--browser'), previousXpi = arg('--old-xpi'), nextXpi = arg('--xpi')
  const legacyOnly = args.includes('--legacy-only')
  if (!zotero || !previousXpi || (!legacyOnly && (!browser || !nextXpi))) {
    throw new Error('Provide --zotero, --old-xpi, --browser, --xpi (or --legacy-only) and optionally --output.')
  }
  const root = await mkdtemp(path.join(tmpdir(),'jadense-zotero-account-upgrade-'))
  const frozenPrevious = path.join(root,'previous.xpi'), frozenNext = path.join(root,'next.xpi')
  await copyFile(previousXpi, frozenPrevious)
  if (nextXpi) await copyFile(nextXpi, frozenNext)
  const output = path.resolve(arg('--output') ?? path.join(root,'reports'))
  await mkdir(output, {recursive:true})
  const summaries = [], browserJobs = [], fixtureErrors = []
  let browserLaunches = 0, visited = 0, exchanged = 0, callbackResult, challenge, redirect, issuedCode, seen = []
  const counts = {legacy:{account:0,folders:0},official:{account:0,folders:0}}
  const server = createServer(async (req,res) => {
    try {
      const route = new URL(req.url, 'http://127.0.0.1').pathname
      const send = (status,data) => { res.writeHead(status, {'content-type':'application/json'}); res.end(JSON.stringify(data)) }
      if (route === '/fixture/count') return send(200,counts[new URL(req.url,origin).searchParams.get('kind')])
      if (route === '/fixture/browser') {
        const parts = []; for await (const part of req) parts.push(part)
        const url = Buffer.concat(parts).toString()
        assert.equal(new URL(url).origin, origin)
        browserLaunches++
        const child = spawn(browser, ['--headless','--disable-gpu','--disable-background-networking','--no-first-run',
          '--user-data-dir=' + path.join(root,'browser'), '--dump-dom',url], {windowsHide:true,stdio:['ignore','pipe','ignore']})
        browserJobs.push(child)
        child.stdout.on('data', data => {
          const html = data.toString()
          for (const message of ['Authorization received','Invalid authorization callback','Missing authorization code','ERR_CONNECTION_REFUSED','ERR_UNSAFE_PORT']) {
            if (html.includes(message)) callbackResult = message
          }
        })
        child.on('error', e => fixtureErrors.push(e.message))
        return send(200,{})
      }
      if (route === '/account/link') {
        visited++
        const params = new URL(req.url,origin).searchParams
        assert.equal(params.get('source'),source)
        assert.equal(params.get('code_challenge_method'),'S256')
        assert.ok(params.get('install_id'))
        challenge = params.get('code_challenge')
        redirect = params.get('redirect_uri')
        const back = new URL(redirect)
        assert.equal(back.origin, 'http://127.0.0.1:' + back.port)
        assert.equal(back.pathname, '/jadense/zotero/callback')
        issuedCode = randomUUID()
        back.searchParams.set('state',params.get('state'))
        back.searchParams.set('code',issuedCode)
        res.writeHead(302, {location:back.href,'cache-control':'no-store'})
        return res.end()
      }
      if (route === '/api/extension/link/token' && req.method === 'POST') {
        const parts = []; for await (const part of req) parts.push(part)
        const body = JSON.parse(Buffer.concat(parts).toString())
        assert.equal(body.source,source)
        assert.equal(body.redirectUri,redirect)
        assert.ok(issuedCode && body.code === issuedCode)
        assert.equal(createHash('sha256').update(body.codeVerifier).digest('base64url'),challenge)
        issuedCode = undefined; exchanged++
        return send(200,{accessToken:official,linkId:'fixture-official',scopes:['profile:read'],tokenType:'Bearer'})
      }
      const bearer = req.headers.authorization
      const kind = bearer === 'Bearer ' + legacy ? 'legacy' : bearer === 'Bearer ' + official ? 'official' : null
      if (route === '/api/account-links/identity') return kind ? send(200,{sub:'fixture-owner',source,site:origin,link_id:'fixture-' + kind}) : send(401,{})
      if (route === '/api/extension/profile/me' && kind) {
        seen.push(kind)
        counts[kind].account++
        return send(200,{userId:'fixture-owner', displayName:kind === 'legacy' ? 'Synthetic Legacy' : 'Synthetic Official', subscription:{label:'PRO',code:'pro'}})
      }
      if (route === '/api/extension/points/status' && kind) return send(200,{billing:{sourceKind:'personal',balancePoints:20},checkIn:{signedToday:false,currentStreakDays:0,todayReward:{grantedPoints:1}}})
      if (route === '/api/extension/favorite/folders' && kind) {
        counts[kind].folders++
        return send(200,{folders:[{id:'folder-one',name:'Test folder',isDefault:true,itemCount:0}],defaultFolderId:'folder-one'})
      }
      if (route.startsWith('/api/') && !kind) return send(401,{})
      return send(404,{})
    } catch (failure) {
      fixtureErrors.push(failure.message)
      res.writeHead(400); res.end()
    }
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  async function prepare(name) {
    const profile = path.join(root,name,'profile'), data = path.join(root,name,'data')
    const exts = path.join(profile,'extensions')
    await mkdir(exts,{recursive:true}); await mkdir(data,{recursive:true})
    const report = path.join(output,name + '-native.json'), phaseFile = path.join(root,name,'phase.json')
    const config = {profile,data,report,phaseFile,origin,legacy,official,pluginId,browserUpgrade:args.includes('--browser-upgrade')}
    const helper = new JSZip()
    helper.file('manifest.json',JSON.stringify({manifest_version:2,name:'Isolated connection smoke',version:'1.0',
      applications:{zotero:{id:helperId,update_url:'https://example.invalid/updates',strict_min_version:'8.0',strict_max_version:'11.*'}}}))
    helper.file('bootstrap.js','const config=' + JSON.stringify(config) + ';\n' + nativeCheck.toString() +
      '\nfunction startup(){void nativeCheck(config).catch(e=>Zotero.logError(e))} function shutdown(){} function install(){} function uninstall(){}')
    await writeFile(path.join(exts,helperId + '.xpi'),await helper.generateAsync({type:'nodebuffer'}))
    await writeFile(path.join(profile,'user.js'), ['user_pref("extensions.autoDisableScopes", 0);','user_pref("extensions.enabledScopes", 15);',
      'user_pref("extensions.update.enabled", false);','user_pref("intl.locale.requested", "en-US");'].join('\n'))
    return {exts,...config}
  }
  async function stopRemaining(config) {
    if (process.platform !== 'win32') return
    // Windows 启动器可能派生 Zotero 后立即退出。仅清理命令行明确包含本次隔离 profile 的进程。
    if (!path.resolve(config.profile).startsWith(root + path.sep)) throw new Error('Invalid smoke profile')
    const script = [
      '$targetProfile = $env:JADENSE_ACCOUNT_SMOKE_PROFILE',
      "Get-CimInstance Win32_Process -Filter \"Name='zotero.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($targetProfile) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
    ].join('\n')
    const proc = spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
      {windowsHide:true,env:{...process.env,JADENSE_ACCOUNT_SMOKE_PROFILE:config.profile},stdio:'ignore'})
    assert.equal((await once(proc,'exit'))[0],0)
    await wait(800)
  }
  async function run(config,phase,xpi,install) {
    const bytes = await readFile(xpi)
    const versionOf = async contents => JSON.parse(await (await JSZip.loadAsync(contents)).file('manifest.json').async('string')).version
    const version = await versionOf(bytes), sha256 = createHash('sha256').update(bytes).digest('hex')
    if (['legacy-save','authorize'].includes(phase)) await writeFile(path.join(config.exts,pluginId + '.xpi'),bytes)
    let installVersion
    if (install) {
      installVersion = await versionOf(await readFile(install))
    }
    await writeFile(config.phaseFile, JSON.stringify({phase,install,installVersion}))
    await writeFile(config.report,'{}')
    seen = []
    const launchesBefore = browserLaunches
    const stdout = await open(path.join(output,phase + '-stdout.log'),'w'), stderr = await open(path.join(output,phase + '-stderr.log'),'w')
    const child = spawn(zotero,['-no-remote','-profile',config.profile,'-datadir',config.data,'-ZoteroDebugText'], {windowsHide:true,stdio:['ignore',stdout.fd,stderr.fd]})
    let launchError
    child.on('error', e => { launchError = e })
    const deadline = Date.now() + 150000
    let result
    try {
      while (Date.now() < deadline) {
        result = await readFile(config.report,'utf8').then(JSON.parse).catch(() => ({}))
        if (result.state === 'failed') throw new Error(phase + ': ' + result.error)
        if (result.state === 'passed') break
        if (launchError) throw launchError
        await wait(200)
      }
      assert.equal(result.state,'passed',phase + ' timeout at ' + result.stage)
      assert.equal(result.version,version)
      assert.ok(seen.includes(['authorize','upgrade','official-restart'].includes(phase) ? 'official' : 'legacy'))
      if (phase === 'upgrade') assert.ok(!seen.includes('legacy'))
      assert.equal(browserLaunches - launchesBefore, ['authorize','upgrade'].includes(phase) ? 1 : 0)
      assert.deepEqual(fixtureErrors,[])
      summaries.push({phase,version,sha256,installed:result.installed,hotBusiness:result.hotBusiness,manualBlockedAfterUpgrade:result.manualBlockedAfterUpgrade,accountAndFolders:true,browserLaunches,exchanged})
      console.log(phase + ' passed (' + version + ')')
    } finally {
      if (result?.pid) {
        const end = Date.now() + 15000
        while (Date.now() < end) {
          try { process.kill(result.pid,0) } catch { break }
          await wait(150)
        }
      }
      if (child.exitCode === null && child.signalCode === null) child.kill()
      await stopRemaining(config)
      await stdout.close(); await stderr.close()
    }
  }
  let passed = false
  try {
    if (!args.includes('--official-only') && !args.includes('--browser-upgrade')) {
      const existing = await prepare('existing')
      await run(existing,'legacy-save',frozenPrevious,legacyOnly ? undefined : frozenNext)
      await run(existing,legacyOnly ? 'legacy-baseline' : 'upgrade',legacyOnly ? frozenPrevious : frozenNext)
    }
    if (!legacyOnly) {
      const fresh = await prepare('fresh')
      const browserUpgrade = args.includes('--browser-upgrade')
      await run(fresh,'authorize',browserUpgrade ? frozenPrevious : frozenNext,browserUpgrade ? frozenNext : undefined)
      if (args.includes('--restart')) await run(fresh,'official-restart',frozenNext)
      assert.equal(exchanged, args.includes('--official-only') || args.includes('--browser-upgrade') ? 1 : 2)
    }
    passed = true
  } finally {
    for (const child of browserJobs) if (child.exitCode === null && child.signalCode === null) child.kill()
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve))
    await writeFile(path.join(output,'verification.json'), JSON.stringify({passed,isolated:true,summaries,browserLaunches,visited,exchanged,callbackResult,fixtureErrors},null,2))
    if (!passed) console.log('Reports: ' + output)
  }
  if (arg('--output') && !args.includes('--keep-temp')) {
    const target = await realpath(root), temp = await realpath(tmpdir())
    if (path.dirname(target) !== temp || !path.basename(target).startsWith('jadense-zotero-account-upgrade-')) throw new Error('Unexpected test root')
    if (output !== target && !output.startsWith(target + path.sep)) await rm(target,{recursive:true,force:true,maxRetries:3,retryDelay:200})
  }
  console.log('Reports: ' + output)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
