/** 在同一个隔离 profile 两次启动真实 XPI，从工作台运行离线演示并回读历史。 */
import { spawn } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import JSZip from 'jszip'

/* global Zotero, Services, IOUtils, Components */
async function inspect(config) {
  let manager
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
let firstRun
for (const phase of ['demo','restart']) {
  const report=path.join(root,phase+'.json')
  await writeFile(configFile,JSON.stringify({phase,profile,report}))
  const child=spawn(zotero,['-no-remote','-profile',profile,'-datadir',data],{windowsHide:true,stdio:'ignore'})
  // On Windows the launcher can exit before the Gecko process. The report comes from the isolated host.
  let result, launchError
  child.on('error', error => { launchError=error })
  const deadline=Date.now()+120000
  while (!result && Date.now()<deadline) {
    result=await readFile(report,'utf8').then(JSON.parse).catch(()=>undefined)
    if (launchError) throw launchError
    if (!result) await delay(250)
  }
  if (!result) { child.kill(); throw new Error('Timed out waiting for '+report) }
  while (Date.now()<deadline) {
    try { process.kill(result.pid,0) } catch { break }
    await delay(250)
  }
  if (result.error) throw new Error(result.error+' '+result.stack)
  if (phase==='restart' && result.run!==firstRun) throw new Error('Different discovery after restart')
  firstRun=result.run
  console.log(JSON.stringify(result))
}
