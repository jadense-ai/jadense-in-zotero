/** 在隔离 profile 中验证离线演示、重启回读，以及使用合成 arXiv 和文本模型响应的实时追踪。 */
import { spawn, execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import JSZip from 'jszip'

/* global Zotero, Services, IOUtils, Components */
async function inspect(config) {
  let manager, restoreFetch
  try {
    await Zotero.initializationPromise
    await Zotero.uiReadyPromise
    const until = async (read, label) => {
      const limit = Date.now() + 65000
      while (Date.now() < limit) {
        const value = await read()
        if (value) return value
        await Zotero.Promise.delay(100)
      }
      throw new Error(label)
    }
    if (Zotero.Profile.dir.replace(/\\/g,'/').toLowerCase() !== config.profile.replace(/\\/g,'/').toLowerCase()) throw new Error('Unexpected profile')
    const win = Zotero.getMainWindow()
    manager = win.openDialog('chrome://jadense-in-zotero/content/manager.xhtml','jadense-radar-check',
      'chrome,dialog=no,resizable,width=1100,height=800',{Zotero,section:'literature-tracking'})
    const doc = await until(() => manager.document.querySelector('.lt-page') && manager.document, 'Radar did not mount')
    doc.getElementById('jadense-manager-nav-literature-tracking').click()
    const runtime = Zotero.__jadenseTracking
    await runtime.ready
    if (Zotero.Prefs.get('extensions.jadenseInZotero.token')) throw new Error('Expected a disconnected profile')
    if (config.phase === 'live') {
      const fixtureKey = 'synthetic-smoke-key'
      Zotero.Prefs.set('extensions.jadenseInZotero.byokConfig', JSON.stringify({
        version:2, activeProviderId:'smoke-provider', activeModelId:'smoke-model',
        providers:[{id:'smoke-provider',name:'Smoke provider',protocol:'openai-chat-completions',baseUrl:'https://model.invalid/v1',apiKey:fixtureKey}],
        models:[{id:'smoke-model',providerId:'smoke-provider',name:'Smoke model',model:'smoke-text'}],
      }))
      Zotero.Prefs.set('extensions.jadenseInZotero.radarModel', JSON.stringify({route:'byok',modelId:'smoke-model'}))
      const before = win.fetch, searches = [], screens = []
      restoreFetch = () => { win.fetch = before }
      win.fetch = async (url, options) => {
        const address = String(url)
        if (address.startsWith('https://export.arxiv.org/api/query?')) {
          if (options.credentials !== 'omit') throw new Error('Public request included credentials')
          searches.push(address)
          const publication = new Date(Date.now()-60_000).toISOString()
          const papers = ['Accepted fixture screening', 'Rejected fixture screening'].map((title, index) =>
            '<entry><id>http://arxiv.org/abs/2612.1234' + index + 'v1</id><title>' + title + '</title><summary>Synthetic abstract.</summary><published>' + publication + '</published></entry>')
          return new win.Response('<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>2</opensearch:totalResults>' + papers.join('') + '</feed>')
        }
        if (address === 'https://model.invalid/v1/chat/completions') {
          const body = JSON.parse(options.body)
          const prompt = body.messages.find(message => message.role === 'user').content
          if (body.model !== 'smoke-text' || body.response_format?.json_schema?.name !== 'literature_radar_screening_v1' || options.headers.authorization !== 'Bearer ' + fixtureKey) throw new Error('Unexpected text model request')
          if (prompt.includes('arxiv.org') || prompt.includes(fixtureKey)) throw new Error('Unexpected data in screening prompt')
          screens.push(prompt)
          const content = JSON.stringify({accepted:prompt.includes('Accepted fixture screening'),score:8})
          return new win.Response('data: ' + JSON.stringify({choices:[{delta:{content},finish_reason:'stop'}]}) + '\n\ndata: [DONE]\n\n', {headers:{'content-type':'text/event-stream'}})
        }
        throw new Error('Unexpected fixture request: ' + address)
      }
      if (!await runtime.saveProfile({...runtime.store.state.profile,sources:['arxiv'],keywords:['fixture screening'],review:false,automatic:false})) throw new Error('Could not save live fixture profile')
      const button = await until(() => Array.from(doc.querySelectorAll('.discovery-empty-actions button')).find(value => /开始发现|start discovery/i.test(value.textContent) && !value.disabled), 'Live tracking unavailable')
      button.click()
      const run = await until(() => {
        const latest = runtime.store.state.runs[0]
        return latest?.source === 'manual' && latest.status !== 'running' ? latest : undefined
      }, 'Live tracking did not reach a terminal state')
      const [accepted,rejected] = run.candidates
      if (run.status !== 'complete' || searches.length !== 1 || screens.length !== 2 || accepted?.decision !== 'accepted' || rejected?.decision !== 'rejected' || accepted.score?.source !== 'ai-screening' || accepted.score?.value !== 8 || accepted.review !== 'off') {
        throw new Error('Unexpected live run ' + JSON.stringify({status:run.status,candidates:run.candidates.map(row=>({decision:row.decision,error:row.error})),warnings:run.warnings,searches:searches.length,screens:screens.length}))
      }
      await until(() => doc.querySelector('.lt-item .lt-score')?.textContent?.includes('8/10'), 'Screening score not rendered with AI review disabled')
      await IOUtils.writeJSON(config.report,{phase:config.phase,pid:Services.appinfo.processID,version:Services.appinfo.version,run:run.id,papers:2,selected:1,modelRequests:screens.length})
      return
    }
    if (config.phase === 'demo') {
      const menu = await until(() => doc.querySelector('.lt-page header:not([hidden]) .lt-menu-anchor > button'), 'More menu')
      menu.click()
      const demo = Array.from(doc.querySelectorAll('.lt-page [role="menuitem"]')).find(item => /离线演示|offline demo/i.test(item.textContent))
      if (!demo || demo.disabled) throw new Error('Offline demo action unavailable')
      demo.click()
      await until(() => runtime.store.state.runs[0]?.status === 'complete', 'Offline replay did not finish')
    } else {
      const history = await until(() => doc.querySelector('.lt-page [data-run-id]'), 'Saved discovery history')
      history.click()
    }
    await until(() => doc.querySelectorAll('.lt-page article.lt-item').length === 16, 'Expected 16 selected paper cards')
    const run = runtime.store.state.runs[0]
    if (run.source !== 'demo' || run.candidates.length !== 36) throw new Error('Unexpected discovery history')
    await IOUtils.writeJSON(config.report,{phase:config.phase,pid:Services.appinfo.processID,version:Services.appinfo.version,run:run.id,papers:36,selected:16})
  } catch (error) {
    await IOUtils.writeJSON(config.report,{error:String(error),stack:error.stack,pid:Services.appinfo.processID})
  } finally {
    restoreFetch?.()
    manager?.close()
    const startup = Components.classes['@mozilla.org/toolkit/app-startup;1'].getService(Components.interfaces.nsIAppStartup)
    Zotero.getMainWindow().setTimeout(() => startup.quit(Components.interfaces.nsIAppStartup.eForceQuit),200)
  }
}

const [zotero,xpi]=process.argv.slice(2)
if (!zotero || !xpi) throw new Error('Pass the Zotero executable and candidate XPI')
const root=await mkdtemp(path.join(tmpdir(),'jadense-offline-radar-'))
const profile=path.join(root,'profile'), data=path.join(root,'data'), extensions=path.join(profile,'extensions')
await mkdir(extensions,{recursive:true})
await mkdir(data)
await copyFile(xpi,path.join(extensions,'jadense-in-zotero@jadense.cn.xpi'))
await writeFile(path.join(profile,'user.js'), 'user_pref("extensions.autoDisableScopes",0);\nuser_pref("extensions.enabledScopes",15);\nuser_pref("extensions.update.enabled",false);\n')
const helper=new JSZip(), id='offline-radar-check@jadense.invalid'
helper.file('manifest.json',JSON.stringify({manifest_version:2,name:'Offline radar check',version:'1.0',applications:{zotero:{id,strict_min_version:'8.0',strict_max_version:'10.0.*',update_url:'https://example.invalid/updates'}}}))
const configFile=path.join(root,'phase.json')
helper.file('bootstrap.js',inspect.toString()+'\nfunction startup(){void IOUtils.readJSON('+JSON.stringify(configFile)+').then(inspect)} function shutdown(){} function install(){} function uninstall(){}')
await writeFile(path.join(extensions,id+'.xpi'),await helper.generateAsync({type:'nodebuffer'}))
let firstRun, child
try {
for (const phase of ['demo','restart','live']) {
  const report=path.join(root,phase+'.json')
  await writeFile(configFile,JSON.stringify({phase,profile,report}))
  child=spawn(zotero,['-no-remote','-profile',profile,'-datadir',data],{windowsHide:true,stdio:'ignore'})
  // On Windows the launcher can exit before the Gecko process. The report comes from the isolated host.
  let result, launchError
  child.on('error', error => { launchError=error })
  const deadline=Date.now()+120000
  while (!result && Date.now()<deadline) {
    result=await readFile(report,'utf8').then(JSON.parse).catch(()=>undefined)
    if (launchError) throw launchError
    if (!result) await delay(250)
  }
  if (!result) throw new Error('Timed out waiting for '+report)
  while (Date.now()<deadline) {
    try { process.kill(result.pid,0) } catch { break }
    await delay(250)
  }
  if (result.error) throw new Error(result.error+' '+result.stack)
  if (phase==='restart' && result.run!==firstRun) throw new Error('Different discovery after restart')
  if (phase==='demo') firstRun=result.run
  console.log(JSON.stringify(result))
}
} finally {
  if (process.platform === 'win32') {
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"Get-CimInstance Win32_Process -Filter \"Name='zotero.exe'\" | Where-Object { $_.CommandLine -like ('*' + $env:JADENSE_RADAR_SMOKE_PROFILE + '*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"],{env:{...process.env,JADENSE_RADAR_SMOKE_PROFILE:profile},windowsHide:true})
  } else {
    child?.kill()
  }
}
