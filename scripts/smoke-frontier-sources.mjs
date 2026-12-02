/** 前沿雷达多源安装验收：全新 Zotero profile，合成模型/arXiv 与本机 PDF；不读取用户资料库或凭据。--xpi= 指定本地包，--current-manager 仅替换临时 XPI 的 Manager bundle。 */
/* global RadarTest, Zotero, IOUtils, PathUtils, ChromeUtils, Components, Services */
import { mkdtemp, mkdir, copyFile, writeFile, readFile, open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn, execFileSync } from 'node:child_process'
import JSZip from 'jszip'
import { build } from 'esbuild'
import { seedBrowserAccountFixture } from './smoke-browser-account.mjs'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),temp=await mkdtemp(path.join(tmpdir(),'jadense-tracking-smoke-'))
const language=process.argv.includes('--en')?'en-US':'zh-CN'
const helper=await build({stdin:{contents:"export {makeDemo,demoPapers} from './src/literature-tracking/demo'; export {demoReviews} from './src/literature-tracking/demo-reviews'; export {createSourcePicker} from './src/literature-tracking/source-picker'; export {sources} from './src/literature-tracking/sources'; export {parsePubmed,fetchSourcePage} from './src/literature-tracking/source-search'; export {initializeUiLocale} from './src/zotero/ui-preferences'; export {importPaper} from './src/literature-tracking/import';",resolveDir:root,loader:'ts'},bundle:true,write:false,format:'iife',globalName:'RadarTest',target:'firefox128'})
const profile=path.join(temp,'profile'),data=path.join(temp,'data'),extensions=path.join(profile,'extensions'),reportPath=path.join(temp,'report.json')
const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'))
const packageArgument=process.argv.find(value=>value.startsWith('--xpi='))?.slice('--xpi='.length)
const packagePath=packageArgument?path.resolve(packageArgument):path.join(root,`release/zotero/v${pkg.version}/jadense-in-zotero-v${pkg.version}.xpi`),installedPath=path.join(extensions,'jadense-in-zotero@jadense.cn.xpi')
await mkdir(extensions,{recursive:true});await mkdir(data)
if(process.argv.includes('--current-manager')){
  const manager=await build({entryPoints:[path.join(root,'src/zotero/manager-page.ts')],bundle:true,write:false,format:'iife',target:'firefox140',minify:true,legalComments:'none'})
  const installed=await JSZip.loadAsync(await readFile(packagePath));installed.file('content/manager.js',manager.outputFiles[0].contents)
  await writeFile(installedPath,await installed.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:9}}))
}else await copyFile(packagePath,installedPath)
await writeFile(path.join(profile,'user.js'),[
  'user_pref("extensions.autoDisableScopes",0);','user_pref("extensions.enabledScopes",15);','user_pref("extensions.update.enabled",false);',
  'user_pref("extensions.jadenseInZotero.smokeOpenManager",true);','user_pref("extensions.zotero.extensions.jadenseInZotero.quickStartShown",true);',
  `user_pref("extensions.jadenseInZotero.displayLanguage","${language}");`,
  'user_pref("extensions.jadenseInZotero.theme","light");',
].join('\n'))
// 最小有效 PDF，下载适配测试只导入本文件，不访问 arXiv PDF。
const pdfPath=path.join(temp,'fixture.pdf');let pdf='%PDF-1.4\n',offsets=[0]
for(const body of ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>','<< /Length 0 >>\nstream\n\nendstream']){offsets.push(Buffer.byteLength(pdf));pdf+=`${offsets.length-1} 0 obj\n${body}\nendobj\n`}
const xref=Buffer.byteLength(pdf);pdf+=`xref\n0 5\n0000000000 65535 f \n${offsets.slice(1).map(v=>`${String(v).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;await writeFile(pdfPath,pdf)
await writeFile(path.join(profile,'user.js'),(await readFile(path.join(profile,'user.js'),'utf8'))+`\nuser_pref("extensions.jadenseInZotero.displayLanguage","${language}");\n`)
async function harness(config) {
  const report={state:'running',stage:'startup',checks:[],screenshots:[]};const persist=()=>IOUtils.writeUTF8(config.reportPath,JSON.stringify(report,null,2))
  const assert=(value,message)=>{if(!value)throw new Error(message);report.checks.push(message)}
  const wait=async(fn,label)=>{const end=Date.now()+45000;while(Date.now()<end){const value=await fn();if(value)return value;await Zotero.Promise.delay(100)}throw new Error(`Timeout: ${label}`)}
  try{
    await Zotero.initializationPromise;await Zotero.uiReadyPromise
    const manager=await wait(()=>{const windows=Services.wm.getEnumerator(null);while(windows.hasMoreElements()){const w=windows.getNext();if(String(w.location?.href).includes('/manager.xhtml')&&w.document.querySelector('[data-feature="literature-tracking"]'))return w}},'manager')
    manager.addEventListener('error',event=>{report.uiError=String(event.message)+' '+event.filename+':'+event.lineno;void persist()});Object.assign(globalThis,{AbortController:manager.AbortController,URL:manager.URL,TextDecoder:manager.TextDecoder,crypto:manager.crypto,setTimeout:manager.setTimeout.bind(manager),clearTimeout:manager.clearTimeout.bind(manager)});const doc=manager.document,runtime=Zotero.__jadenseTracking;await runtime.ready
    const page=doc.querySelector('[data-feature="literature-tracking"]');doc.getElementById('jadense-manager-nav-literature-tracking').click()
    const shot=async name=>{const {capture}=ChromeUtils.importESModule('chrome://remote/content/shared/Capture.sys.mjs');const win=Components.utils.unwaiveXrays(manager);const canvas=await capture.canvas(win,win.browsingContext||win.docShell.browsingContext,0,0,manager.innerWidth,manager.innerHeight,{});const file=PathUtils.join(config.temp,`${name}.png`);await IOUtils.write(file,Uint8Array.from(manager.atob(capture.toBase64(canvas,'image/png')),c=>c.charCodeAt(0)));report.screenshots.push(file);await persist()}
    assert(doc.getElementById('jadense-manager-nav-literature-tracking').textContent.includes(config.language==='en-US'?'Discover frontiers':'发现前沿'),'visible navigation renamed, stable internal id')
    assert(page.querySelector('.discovery-home')&&!page.querySelector('.discovery-home').hidden,'unconfigured profile shows discovery home')
    assert(!page.querySelector('.lt-radar')&&!page.querySelector('.lt-rail'),'legacy radar and demo toolbar removed')
    await shot(`discovery-home-${config.language}-light`)
    const edit=()=>[...page.querySelectorAll('button')].find(b=>['编辑兴趣档案','Edit interests'].includes(b.textContent)&&b.getBoundingClientRect().height>0).click()
    edit();const genericDialog=await wait(()=>doc.querySelector('dialog.lt-profile-dialog[open]'),'generic mode profile')
    genericDialog.querySelector('.lt-source-trigger').click()
    assert(genericDialog.querySelectorAll('.lt-source-option').length===13,'generic mode can choose every public literature source')
    const checkedSources=()=>[...genericDialog.querySelectorAll('.lt-source-option[aria-checked="true"]')].map(option=>option.dataset.sourceId)
    assert(checkedSources().join(',')==='arxiv','generic profile starts from its prior arXiv scope')
    genericDialog.querySelector('[data-source-id="crossref"]').click()
    assert(checkedSources().includes('crossref'),'generic source picker lets users add Crossref')
    genericDialog.close();await wait(()=>!genericDialog.isConnected,'generic mode profile closed')
    assert(!runtime.store.state.profile.sourceSelectionConfirmed,'cancelling source edits leaves the prior scope')
    Zotero.Prefs.set('extensions.jadenseInZotero.jadenseMode',true,true)
    await seedBrowserAccountFixture(Zotero, 'https://jadense.cn', 'isolated-fixture-token')
    await Zotero.Promise.delay(150)
    edit();let dialog=await wait(()=>doc.querySelector('dialog.lt-dialog[open]'),'dialog')
    assert(dialog.querySelector('.lt-keyword-help').textContent.includes(config.language==='en-US'?'English keywords are recommended':'建议使用英文关键词'),'keyword help localized')
    assert(dialog.querySelectorAll('[name="lt-search-mode"]').length===2,'profile provides both Web search modes')
    const closeStyle=manager.getComputedStyle(dialog.querySelector('.lt-profile-close'))
    assert(['flex','inline-flex','grid'].includes(closeStyle.display)&&closeStyle.alignItems==='center'&&['center','normal'].includes(closeStyle.justifyContent),'profile close icon is centered on both axes')
    assert(runtime.store.state.profile.sources.join(',')==='arxiv,crossref,openalex,hal','four default sources')
    const localeIndex=config.language==='en-US'?1:0
    for(const width of [1100,720])for(const theme of ['light','dark']){
      manager.resizeTo(width,900);Zotero.Prefs.set('extensions.jadenseInZotero.theme',theme,true);Zotero.Prefs.set('extensions.jadenseInZotero.fontScale',width===720?'150':'100',true);await Zotero.Promise.delay(180)
      const profileScroll=dialog.querySelector('.lt-profile-body');profileScroll.scrollTop=0;manager.focus();await Zotero.Promise.delay(80)
      const closeButton=dialog.querySelector('.lt-profile-close'),closeBounds=closeButton.getBoundingClientRect(),iconStyle=manager.getComputedStyle(closeButton,'::before'),buttonStyle=manager.getComputedStyle(closeButton)
      assert(closeBounds.width===32&&closeBounds.height===32&&buttonStyle.alignItems==='center'&&buttonStyle.justifyContent==='center'&&iconStyle.width==='18px'&&iconStyle.height==='18px'&&iconStyle.marginLeft==='0px',`${width}/${theme}: 18px close mask centered in 32px button`)
      const helps=[...dialog.querySelectorAll('.lt-mode-help')],modeCard=dialog.querySelector('.lt-mode-card')
      assert(helps.length===2&&helps.every(help=>help.tagName.toLowerCase()==='button'&&help.querySelector('svg')&&!help.textContent),`${width}/${theme}: mode information uses named icon buttons`)
      helps[0].scrollIntoView({block:'center'});await Zotero.Promise.delay(80)
      const formHeight=profileScroll.scrollHeight,sourceTop=dialog.querySelector('.lt-source-trigger').getBoundingClientRect().top
      const helpTriggerBounds=helps[0].getBoundingClientRect();manager.windowUtils.sendMouseEvent('mousemove',helpTriggerBounds.x+helpTriggerBounds.width/2,helpTriggerBounds.y+helpTriggerBounds.height/2,0,0,0);await Zotero.Promise.delay(350)
      assert(!modeCard.hidden&&modeCard.parentElement===dialog&&manager.getComputedStyle(modeCard).position==='fixed',`${width}/${theme}: hover opens help in dialog top layer`)
      assert(profileScroll.scrollHeight===formHeight&&dialog.querySelector('.lt-source-trigger').getBoundingClientRect().top===sourceTop,`${width}/${theme}: help does not move form fields`)
      const helpBounds=modeCard.getBoundingClientRect();assert(helpBounds.left>=0&&helpBounds.right<=manager.innerWidth&&helpBounds.top>=0&&helpBounds.bottom<=manager.innerHeight&&modeCard.scrollWidth<=modeCard.clientWidth+1,`${width}/${theme}: help card fits viewport and scaled text`)
      manager.windowUtils.sendMouseEvent('mousemove',helpBounds.x+helpBounds.width/2,helpBounds.y+helpBounds.height/2,0,0,0);await Zotero.Promise.delay(220)
      assert(!modeCard.hidden,`${width}/${theme}: pointer can enter help card`)
      await shot(`profile-mode-help-${config.language}-${width}-${theme}`)
      helps[0].focus();helps[0].click();assert(!modeCard.hidden,`${width}/${theme}: first click keeps focused help open`)
      helps[0].click();assert(modeCard.hidden,`${width}/${theme}: second click dismisses help`)
      helps[1].focus();assert(!modeCard.hidden&&modeCard.textContent.includes(config.language==='en-US'?'Any-keyword mode':'并集模式'),`${width}/${theme}: keyboard focus shows the other mode`)
      helps[1].dispatchEvent(new manager.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));assert(modeCard.hidden&&dialog.open&&doc.activeElement===helps[1],`${width}/${theme}: Escape dismisses only help and retains focus`)
      helps[1].click();dialog.querySelector('input').dispatchEvent(new manager.Event('pointerdown',{bubbles:true}));assert(modeCard.hidden,`${width}/${theme}: outside pointer dismisses help`)
      const trigger=dialog.querySelector('.lt-source-trigger');trigger.scrollIntoView({block:'center'});if(trigger.getAttribute('aria-expanded')!=='true')trigger.click();await Zotero.Promise.delay(80)
      const popup=dialog.querySelector('.lt-source-popup');assert(popup.querySelectorAll('.lt-source-option').length===13,`${width}/${theme}: thirteen source options`)
      if(width===1100&&theme==='light'){
        const loaded=await wait(()=>{const images=[...popup.querySelectorAll('.lt-source-option .lt-source-icon img')];return images.length===13&&images.every(image=>image.complete&&image.naturalWidth>0)},'all bundled literature source icons')
        assert(loaded,'all thirteen bundled source icons loaded')
        assert([...popup.querySelectorAll('.lt-source-group')].some(group=>group.textContent===(localeIndex?'Life sciences & medicine':'生命科学与医学')),'life sciences and medicine group localized')
        manager.focus();await Zotero.Promise.delay(100)
        for(const source of RadarTest.sources){
          const row=popup.querySelector(`[data-source-id="${source.id}"]`)
          assert(row.querySelector('.lt-source-hint').textContent===source.fields[localeIndex],`${source.id}: row shows discipline`)
          row.focus();const paragraphs=[...dialog.querySelector('.lt-source-card').querySelectorAll('p')]
          assert(paragraphs.length===2&&paragraphs[0].textContent===source.description[localeIndex]&&paragraphs[1].textContent===source.availability[localeIndex],`${source.id}: card shows source-specific search and availability`)
        }
      }
      if(width===720&&theme==='light'){
        manager.focus()
        for(const source of RadarTest.sources){
          const row=popup.querySelector(`[data-source-id="${source.id}"]`);row.focus()
          const card=dialog.querySelector('.lt-source-card')
          assert(row.scrollWidth<=row.clientWidth+1&&card.scrollWidth<=card.clientWidth+1,`${source.id}: row and card text fit at 150%`)
        }
        popup.querySelector('[data-source-id="hal"]').focus();await shot(`sources-${config.language}-720-long-fields`)
      }
      const option=popup.querySelector('[data-source-id="crossref"]');manager.focus();await Zotero.Promise.delay(100);option.focus();await Zotero.Promise.delay(320)
      const card=dialog.querySelector('.lt-source-card');assert(!card.hidden&&card.textContent.includes('Crossref'),`${width}/${theme}: focus shows source card`)
      for(const [name,node] of [['popup',popup],['card',card]]){const r=node.getBoundingClientRect();assert(r.left>=0&&r.right<=manager.innerWidth+1&&r.top>=0&&r.bottom<=manager.innerHeight+1,`${width}/${theme}: ${name} within viewport`)}
      assert(dialog.scrollWidth<=dialog.clientWidth+1,`${width}/${theme}: no dialog horizontal overflow`)
      await shot(`sources-${config.language}-${width}-${theme}`)
      // 真实 Gecko 滚轮经过悬停介绍层，必须滚动来源列表，不能滚动档案正文。
      const sourceList=popup.querySelector('.lt-source-list'),profileBody=dialog.querySelector('.lt-profile-body')
      sourceList.scrollTop=0;const bodyBefore=profileBody.scrollTop,listBounds=sourceList.getBoundingClientRect()
      manager.windowUtils.sendMouseEvent('mousemove',listBounds.x+60,listBounds.y+60,0,0,0)
      await Zotero.Promise.delay(350)
      manager.windowUtils.sendWheelEvent(listBounds.x+60,listBounds.y+60,0,160,0,0,0,0,0,manager.windowUtils.WHEEL_EVENT_CAUSED_BY_NO_LINE_OR_PAGE_DELTA_DEVICE)
      await Zotero.Promise.delay(250)
      assert(sourceList.scrollTop>0,`${width}/${theme}: hovered source accepts native wheel scrolling`)
      assert(profileBody.scrollTop===bodyBefore,`${width}/${theme}: source wheel does not move profile body`)
      const pixelScroll=sourceList.scrollTop
      manager.windowUtils.sendWheelEvent(listBounds.x+60,listBounds.y+60,0,2,0,1,0,0,2,0)
      assert(sourceList.scrollTop>pixelScroll,`${width}/${theme}: line-mode wheel also scrolls source list`)
      dialog.dispatchEvent(new manager.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));assert(card.hidden&&!popup.hidden,`${width}/${theme}: Escape dismisses card first`)
      dialog.dispatchEvent(new manager.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));assert(popup.hidden&&doc.activeElement===trigger,`${width}/${theme}: Escape returns to trigger`)
      const header=dialog.querySelector('.lt-profile-header'),close=dialog.querySelector('.lt-profile-close'),headerTop=header.getBoundingClientRect().top
      profileBody.scrollTop=profileBody.scrollHeight;await Zotero.Promise.delay(80)
      assert(profileBody.scrollTop>0&&dialog.scrollTop===0,`${width}/${theme}: only profile body scrolls`)
      assert(Math.abs(header.getBoundingClientRect().top-headerTop)<1&&close.getBoundingClientRect().top>=0,`${width}/${theme}: title and close remain visible at bottom`)
      assert(dialog.querySelector('.lt-dialog-footer').getBoundingClientRect().bottom<=manager.innerHeight,`${width}/${theme}: save and cancel stay visible`)
      await shot(`profile-bottom-${config.language}-${width}-${theme}`)
    }
    dialog.querySelector('.lt-keyword-entry input').value='unsaved scroll draft';dialog.querySelector('.lt-keyword-add').click()
    dialog.querySelector('.lt-profile-close').click();await wait(()=>!doc.querySelector('dialog.lt-profile-dialog[open]'),'close scrolled profile')
    assert(runtime.store.state.profile.keywords.length===0,'header close discards unsaved profile')
    edit();dialog=await wait(()=>doc.querySelector('dialog.lt-profile-dialog[open]'),'reopen profile')
    dialog.querySelector('.lt-source-trigger').click();const hoverOption=dialog.querySelector('[data-source-id="crossref"]');dialog.querySelector('.lt-source-search').focus();hoverOption.dispatchEvent(new manager.MouseEvent('mouseenter'));await Zotero.Promise.delay(350);assert(!dialog.querySelector('.lt-source-card').hidden,'hover opens introduction after delay');hoverOption.dispatchEvent(new manager.MouseEvent('mouseleave'));dialog.querySelector('.lt-source-card').dispatchEvent(new manager.MouseEvent('mouseenter'));await Zotero.Promise.delay(250);assert(!dialog.querySelector('.lt-source-card').hidden,'pointer can enter introduction card');dialog.dispatchEvent(new manager.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));dialog.dispatchEvent(new manager.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    report.stage='selection';await persist()
    const trigger=dialog.querySelector('.lt-source-trigger');trigger.click();let popup=dialog.querySelector('.lt-source-popup'),search=popup.querySelector('input');search.value='医学';search.dispatchEvent(new manager.Event('input',{bubbles:true}));assert(popup.querySelectorAll('.lt-source-option').length>=3,'field search matches Chinese aliases in either UI language')
    search.value='PubMed';search.dispatchEvent(new manager.Event('input',{bubbles:true}));popup.querySelector('.lt-source-option').click();assert(!popup.hidden,'selecting a source keeps popup open');search.value='';search.dispatchEvent(new manager.Event('input',{bubbles:true}));assert(popup.querySelector('[data-source-id="pubmed"]').getAttribute('aria-checked')==='true','selection persists across search')
    popup.querySelector('.lt-source-done').click();dialog.querySelector('input[type=text]').value='machine learning';[...dialog.querySelectorAll('button')].find(b=>['保存档案','Save interests'].includes(b.textContent)).click();await wait(()=>!doc.querySelector('dialog.lt-dialog[open]'),'save')
    assert(runtime.store.state.profile.sources.includes('pubmed'),'saved source preference');edit();dialog=doc.querySelector('dialog.lt-dialog');assert(dialog.querySelector('.lt-source-count').textContent.includes('5'),'source selection restored')
    dialog.querySelector('.lt-source-trigger').click();dialog.querySelector('[data-source-id="pubmed"]').click();[...dialog.querySelectorAll('button')].find(b=>['取消','Cancel'].includes(b.textContent)).click();assert(runtime.store.state.profile.sources.includes('pubmed'),'cancel preserves saved source preference')
    // 同一组件注入大量合成目录；无需在产品代码留下调试入口。
    RadarTest.initializeUiLocale({__jadenseInZoteroUiLocale:config.language});edit();dialog=doc.querySelector('dialog.lt-dialog');const catalog=Array.from({length:100},(_,i)=>({...RadarTest.sources[i%13],id:`fixture-${i}`,name:`Fixture ${i}`}));let values=[]
    const large=RadarTest.createSourcePicker(doc,dialog,[],ids=>{values=ids},catalog);dialog.append(large.element);large.element.scrollIntoView();large.element.querySelector('button').click();popup=dialog.querySelectorAll('.lt-source-popup')[1];assert(popup.querySelectorAll('.lt-source-option').length===100,'100-source catalog renders');assert(popup.querySelector('.lt-source-list').scrollHeight>popup.querySelector('.lt-source-list').clientHeight,'large catalog scrolls internally')
    search=popup.querySelector('input');search.value='Fixture 99';search.dispatchEvent(new manager.Event('input',{bubbles:true}));popup.querySelector('.lt-source-option').click();assert(values[0]==='fixture-99','100-source search and selection');await shot(`sources-${config.language}-100-items`);large.destroy();dialog.close()
    const parser=new manager.DOMParser();const xml='<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>12345</PMID><Article><ArticleTitle>Machine learning</ArticleTitle><Journal><Title>Example journal</Title><JournalIssue><PubDate><Year>2026</Year><Month>Sep</Month></PubDate></JournalIssue></Journal><Abstract><AbstractText>Evidence.</AbstractText></Abstract><AuthorList><Author><LastName>Doe</LastName><ForeName>Jane</ForeName></Author></AuthorList></Article></MedlineCitation><PubmedData><ArticleIdList><ArticleId IdType="doi">10.1234/example</ArticleId></ArticleIdList></PubmedData></PubmedArticle></PubmedArticleSet>'
    const papers=RadarTest.parsePubmed(xml,parser);assert(papers[0].pmid==='12345'&&papers[0].published==='2026-09'&&papers[0].authors[0]==='Jane Doe','Gecko PubMed XML metadata parsing')
    const atom='<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opensearch="http://a9.com/-/spec/opensearch/1.1/"><opensearch:totalResults>1</opensearch:totalResults><entry><id>http://arxiv.org/abs/2609.12345v1</id><title>Machine learning</title><summary>Evidence.</summary><published>2026-09-20T00:00:00Z</published></entry></feed>'
    const arxiv=await RadarTest.fetchSourcePage('arxiv',{keywords:['machine'],from:'2026-09-01',to:'2026-09-27',signal:new manager.AbortController().signal,parser,fetcher:async()=>new manager.Response(atom)},'machine',{offset:0,token:'',done:false});assert(arxiv.papers[0].origins[0].source==='arxiv','Gecko arXiv adapter')
    for(const kind of ['journalArticle','conferencePaper','preprint','report','thesis']){const receipt={libraryID:Zotero.Libraries.userLibraryID},paper={...papers[0],pmid:undefined,id:`fixture:${kind}`,doi:`10.1234/${kind}`,url:`https://example.org/${kind}`,itemType:kind,origins:[{source:'crossref',id:kind,url:`https://example.org/${kind}`}],fullTexts:[]};await RadarTest.importPaper(Zotero,paper,receipt,undefined,async()=>true,false);const item=Zotero.Items.get(receipt.itemID);assert(Zotero.ItemTypes.getName(item.itemTypeID)===kind,`native ${kind} item type`)}
    await runtime.store.save();const restored=new runtime.store.constructor();await restored.load();assert(restored.state.profile.sources.includes('pubmed'),'source selection persisted to disk')
    report.stage='discovery-layout';await persist()
    manager.resizeTo(1100,900);Zotero.Prefs.set('extensions.jadenseInZotero.fontScale','100',true);await Zotero.Promise.delay(180)
    const paper={...RadarTest.demoPapers[0],title:'Protein design through machine learning',authors:['Synthetic Author'],published:'2026-10',datePrecision:'month',abstract:'Synthetic evidence.'}
    const run={...RadarTest.makeDemo(),id:'native-discovery-fixture',started:new Date().toISOString(),source:'manual',profile:{...runtime.store.state.profile,review:true},current:paper.id,status:'running',stage:'Screening',candidates:[{paper,decision:'pending',review:'off',imports:[]}]}
    const entry=doc.getElementById('jadense-manager-nav-literature-tracking')
    const clickLabel=(zh,en)=>[...page.querySelectorAll('button')].find(button=>[zh,en].includes(button.textContent)||[zh,en].includes(button.getAttribute('aria-label'))).click()
    manager.focus();runtime.store.state.runs=[run];runtime.emit()
    assert(!!page.querySelector('.discovery-home')&&!page.querySelector('.lt-grid'),'automatic arrival does not leave home')
    clickLabel('继续查看进度','Continue viewing progress')
    assert(!!page.querySelector('.lt-grid')&&!page.querySelector('.discovery-home'),'explicit continue opens running')
    run.candidates[0].decision='accepted';run.candidates[0].review='failed';runtime.emit()
    for(const width of [1100,760])for(const theme of ['light','dark']){
      manager.resizeTo(width,900);Zotero.Prefs.set('extensions.jadenseInZotero.theme',theme,true);Zotero.Prefs.set('extensions.jadenseInZotero.fontScale',width===760?'150':'100',true);await Zotero.Promise.delay(250)
      assert(!page.querySelector('.lt-list')&&!page.querySelector('.discovery-history')&&!page.querySelector('[data-paper-id]'),`${width}/${theme}: running excludes results and history even with accepted papers`)
      assert(page.querySelectorAll('.lt-grid .discovery-welcome-paper').length===2,`${width}/${theme}: running reuses complete home illustration`)
      assert(page.querySelector('.lt-grid [role=progressbar]'),`${width}/${theme}: running has accessible progress`)
      assert(page.scrollWidth<=page.clientWidth+1,`${width}/${theme}: running fits native viewport`)
      await shot(`discovery-running-${config.language}-${width}-${theme}`)
      run.status='stopped';runtime.emit();await Zotero.Promise.delay(80)
      assert(!page.querySelector('.lt-grid')&&!page.querySelector('.discovery-history'),`${width}/${theme}: result replaces the entire running view`)
      assert(page.querySelectorAll('.lt-item').length===1,`${width}/${theme}: partial accepted paper remains available`)
      assert(!page.querySelector('.lt-item input[type=checkbox]')&&!page.querySelector('.lt-batch-actions')&&!page.querySelector('.lt-list-head'),`${width}/${theme}: results contain no selection UI`)
      assert(!page.querySelector('.discovery-status'),`${width}/${theme}: run summary is removed`)
      const back=page.querySelector('.lt-discovery-header .discovery-back')
      assert(back&&!back.hidden&&!back.textContent&&back.title,`${width}/${theme}: icon-only return lives in header`)
      const headerBounds=page.querySelector('.lt-discovery-header').getBoundingClientRect(),listBounds=page.querySelector('.lt-list').getBoundingClientRect()
      assert(back.getBoundingClientRect().bottom<=headerBounds.bottom+1&&listBounds.top>headerBounds.bottom,`${width}/${theme}: return and content occupy separate structural layers`)
      clickLabel('阅读','Read')
      assert(page.querySelector('.lt-item details').open,`${width}/${theme}: reading reveals details`)
      await shot(`discovery-results-${config.language}-${width}-${theme}`)
      const detail=page.querySelector('.lt-item details');detail.querySelector('summary').focus();detail.open=false;await Zotero.Promise.delay(30)
      assert(detail.hidden&&['阅读','Read'].includes(doc.activeElement?.textContent),`${width}/${theme}: collapsing details hides extra row and returns focus to reading`)
      // 完成态使用与 Web 开发页相同的四篇题录和预评，避免用单篇空评价掩盖布局差异。
      const partialCandidates=run.candidates
      run.status='complete';run.candidates=RadarTest.demoPapers.filter(paper=>RadarTest.demoReviews[paper.id]).slice(0,4).map(paper=>({paper,decision:'accepted',review:'complete',imports:[],...RadarTest.demoReviews[paper.id]}));runtime.emit()
      page.querySelectorAll('.lt-item details').forEach(detail=>{detail.open=false})
      await Zotero.Promise.delay(80)
      assert(page.querySelector('.discovery-result-notice').hidden,`${width}/${theme}: complete results have no summary or notice`)
      const contentTop=page.querySelector('.lt-scroll').getBoundingClientRect().top,firstPaper=page.querySelector('.lt-item').getBoundingClientRect()
      assert(Math.abs(firstPaper.top-contentTop-16)<=1,`${width}/${theme}: first paper starts 16px below toolbar`)
      assert(page.querySelector('.lt-scroll').scrollWidth<=page.querySelector('.lt-scroll').clientWidth+1,`${width}/${theme}: results fit viewport at current font scale`)
      const card=page.querySelector('.lt-item'),cardStyle=manager.getComputedStyle(card),cardBounds=card.getBoundingClientRect(),source=card.querySelector('.lt-item-source'),title=card.querySelector('.lt-item-title'),meta=card.querySelector('.lt-item-meta'),actions=card.querySelector('.lt-actions'),scale=width===760?1.5:1
      assert(cardStyle.paddingLeft==='24px'&&cardStyle.paddingTop==='24px'&&cardStyle.borderBottomWidth==='0px'&&cardStyle.borderRadius==='16px',`${width}/${theme}: card uses Web 24px padding and 16px corners without separators`)
      assert(cardStyle.backgroundColor!==manager.getComputedStyle(page).backgroundColor,`${width}/${theme}: muted card surface is visible against page`)
      assert(Math.abs(cardBounds.left-listBounds.left)<=1,`${width}/${theme}: cards have no extra list indentation`)
      assert(Math.abs(title.getBoundingClientRect().top-source.getBoundingClientRect().bottom-12)<=1&&Math.abs(meta.getBoundingClientRect().top-title.getBoundingClientRect().bottom-8)<=1,`${width}/${theme}: title and author gaps match Web 12/8px`)
      assert(parseFloat(manager.getComputedStyle(title.querySelector('h3')).fontSize)===17*scale&&parseFloat(manager.getComputedStyle(source).fontSize)===12*scale,`${width}/${theme}: title and metadata type scale matches Web`)
      assert(source.contains(card.querySelector('.lt-score'))&&card.querySelector('[data-section=detail]').hidden,`${width}/${theme}: score belongs to metadata row and collapsed details occupy no row`)
      const second=page.querySelectorAll('.lt-item')[1].getBoundingClientRect()
      assert(Math.abs(second.top-cardBounds.bottom-16)<=1,`${width}/${theme}: cards have 16px separation`)
      const iconButtons=[...actions.querySelectorAll('.jdx-icon-action')]
      assert(iconButtons.length===4&&iconButtons.every(button=>{const style=manager.getComputedStyle(button,'::before');return style.maskImage!=='none'&&parseFloat(style.width)===16&&parseFloat(style.height)===16}),`${width}/${theme}: reading, bookmark, original and PDF have rendered 16px SVG icons`)
      const more=card.querySelector('[aria-haspopup=menu]');more.focus();more.click()
      const menu=card.querySelector('[role=menu]'),menuButtons=[...menu.querySelectorAll('button')]
      assert(!menu.hidden&&doc.activeElement===menuButtons[0]&&more.getAttribute('aria-label').includes(card.querySelector('h3').textContent),`${width}/${theme}: paper-specific menu label and initial focus`)
      more.dispatchEvent(new manager.KeyboardEvent('keydown',{key:'End',bubbles:true}));assert(doc.activeElement===menuButtons[1],`${width}/${theme}: menu keyboard navigation reaches PDF`)
      await shot(`discovery-results-menu-${config.language}-${width}-${theme}`)
      more.dispatchEvent(new manager.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert(menu.hidden&&doc.activeElement===more,`${width}/${theme}: Escape closes menu and restores focus`)
      for(const trigger of [card.querySelector('.lt-paper-save'),menuButtons[1]]){
        if(trigger===menuButtons[1])more.click()
        trigger.focus();trigger.click();await Zotero.Promise.delay(50)
        const favorite=doc.querySelector('.lt-favorite-dialog')
        assert(favorite?.open&&favorite.querySelector('[role=tree]'),`${width}/${theme}: ${trigger===menuButtons[1]?'PDF':'save'} opens native library destination`)
        ;[...favorite.querySelectorAll('button')].find(button=>['取消','Cancel'].includes(button.textContent)).click()
        await Zotero.Promise.delay(30)
        assert(doc.activeElement===(trigger===menuButtons[1]?more:trigger),`${width}/${theme}: cancelling destination returns focus to visible action`)
      }
      more.blur()
      await shot(`discovery-results-complete-${config.language}-${width}-${theme}`)
      entry.click();assert(!!page.querySelector('.discovery-home'),`${width}/${theme}: module entry always returns home`)
      run.candidates=partialCandidates;run.status='running';runtime.emit();clickLabel('继续查看进度','Continue viewing progress')
    }
    run.status='stopped';delete run.current;runtime.emit();assert(!page.querySelector('.lt-grid'),'terminal run removes running stage')
    entry.click()
    run.candidates=[]
    runtime.store.state.runs=[run,{...run,id:'history-partial',started:new Date(Date.now()-3600000).toISOString(),source:'automatic',status:'partial'},{...run,id:'history-failed',started:new Date(Date.now()-7200000).toISOString(),status:'failed'}];runtime.emit()
    const checkHome=label=>{
      // 在真实 Gecko 布局中核对段落框与标题中心，防止通用 p margin 重置覆盖 auto。
      const description=page.querySelector('.discovery-empty-description'),descriptionBounds=description.getBoundingClientRect(),titleBounds=page.querySelector('.discovery-empty h1').getBoundingClientRect()
      assert(Math.abs((descriptionBounds.left+descriptionBounds.right)-(titleBounds.left+titleBounds.right))<=2,`${label}: welcome description block stays centered under title`)
      assert(manager.getComputedStyle(description).textAlign==='center',`${label}: wrapped welcome description lines stay centered`)
      const viewport=page.querySelector('.lt-scroll').getBoundingClientRect(),hero=page.querySelector('.discovery-home-hero').getBoundingClientRect(),heading=page.querySelector('.discovery-history-heading').getBoundingClientRect(),panel=page.getBoundingClientRect(),firstRow=page.querySelector('.discovery-history li button'),rowStyle=manager.getComputedStyle(firstRow)
      report.homeLayout??={};report.homeLayout[label]={viewport:viewport.toJSON(),panel:panel.toJSON(),hero:hero.toJSON(),heading:heading.toJSON(),rowBorder:rowStyle.borderTopWidth,rowBackground:rowStyle.backgroundColor};void persist()
      assert(Math.abs(viewport.right-panel.right)<=1,`${label}: scrollbar viewport reaches panel right edge`)
      assert(!page.querySelector('.discovery-home').hidden&&!page.querySelector('.discovery-status'),`${label}: today's zero-selection home hides terminal status`)
      assert(heading.top>=viewport.top&&heading.bottom<=viewport.bottom+1,`${label}: history heading is fully visible in first viewport`)
      assert(parseFloat(manager.getComputedStyle(page.querySelector('.discovery-history')).opacity)>.99,`${label}: history heading remains visible before scrolling`)
      assert(firstRow.getBoundingClientRect().top>=viewport.bottom-1,`${label}: history entries start below first viewport`)
      assert(parseFloat(rowStyle.borderTopWidth)===0&&parseFloat(rowStyle.borderBottomWidth)===0&&rowStyle.backgroundColor==='rgba(0, 0, 0, 0)',`${label}: history rows use borderless transparent buttons`)
      assert(firstRow.querySelector('svg path').getAttribute('transform')==='rotate(-90 8 8)',`${label}: history arrow opens a record instead of collapsing a row`)
      assert(page.querySelector('.lt-scroll').scrollWidth<=page.querySelector('.lt-scroll').clientWidth+1,`${label}: localized history fits the viewport without horizontal overflow`)
      const main=page.querySelector('.lt-scroll');main.scrollTop=hero.height;main.dispatchEvent(new manager.Event('scroll'))
      assert(parseFloat(manager.getComputedStyle(firstRow.parentElement.parentElement).opacity)>.99,`${label}: history entries appear on scroll`)
      main.scrollTop=0;main.dispatchEvent(new manager.Event('scroll'))
    }
    for(const width of [1360,1100,760])for(const theme of ['light','dark']){
      manager.resizeTo(width,width===760?620:900);Zotero.Prefs.set('extensions.jadenseInZotero.theme',theme,true);Zotero.Prefs.set('extensions.jadenseInZotero.fontScale',width===760?'150':'100',true);await Zotero.Promise.delay(180)
      runtime.emit();checkHome(`${width}/${theme}`);await shot(`discovery-today-home-${config.language}-${width}-${theme}`)
      const main=page.querySelector('.lt-scroll');main.scrollTop=page.querySelector('.discovery-home-hero').offsetHeight;main.dispatchEvent(new manager.Event('scroll'));await Zotero.Promise.delay(50)
      assert(page.querySelectorAll('.discovery-history li').length===3,`${width}/${theme}: stopped, partial and failed history entries remain readable`)
      await shot(`discovery-history-list-${config.language}-${width}-${theme}`);main.scrollTop=0;main.dispatchEvent(new manager.Event('scroll'))
    }
    run.started='2026-01-01T00:00:00Z';runtime.emit();assert(!page.querySelector('.discovery-home').hidden,'past results return to today home')
    page.querySelector('.discovery-history button').click();assert(!page.querySelector('.discovery-home')&&!page.querySelector('.lt-list').hidden,'explicit history opens results')
    assert(!page.querySelector('.discovery-status'),'explicit history excludes summary')
    assert(!page.querySelector('.discovery-result-notice').hidden,'stopped history retains necessary feedback')
    ;clickLabel('返回发现首页','Back to discovery home');await Zotero.Promise.delay(50);checkHome('return to today')
    page.querySelector('.discovery-history button').click()
    runtime.store.state.runs.unshift({...run,id:'background-fixture',started:new Date().toISOString()});runtime.emit()
    assert(!page.querySelector('.discovery-home')&&!page.querySelector('.discovery-history')&&page.querySelector('.lt-list'),'background arrival preserves explicit history view')
    await shot(`discovery-history-${config.language}`)
    report.state='passed';report.stage='complete';await persist()
  }catch(error){report.state='failed';report.error=`${String(error)}\n${error.stack||''}`;await persist()}
}
const zip=new JSZip();zip.file('manifest.json',JSON.stringify({manifest_version:2,name:'Private tracking smoke',version:'1.0',applications:{zotero:{id:'tracking-smoke@jadense.invalid',update_url:'https://example.invalid/updates.json',strict_min_version:'9.0',strict_max_version:'*'}}}))
zip.file('bootstrap.js',`${helper.outputFiles[0].text}\n${seedBrowserAccountFixture.toString()}\n${harness.toString()}\nfunction startup(){void harness(${JSON.stringify({reportPath,pdfPath,temp,language})})}\nfunction shutdown(){}\nfunction install(){}\nfunction uninstall(){}`)
await writeFile(path.join(extensions,'tracking-smoke@jadense.invalid.xpi'),await zip.generateAsync({type:'nodebuffer'}))
const stdout=await open(path.join(temp,'stdout.log'),'w'),stderr=await open(path.join(temp,'stderr.log'),'w')
const child=spawn(process.argv[2]||'D:/Program Files/Zotero/zotero.exe',['-no-remote','-profile',profile,'-datadir',data,'-ZoteroDebugText'],{windowsHide:true,stdio:['ignore',stdout.fd,stderr.fd]})
try{
  const deadline=Date.now()+120000;let report
  while(Date.now()<deadline){report=await readFile(reportPath,'utf8').then(JSON.parse).catch(()=>undefined);if(report?.state==='passed'||report?.state==='failed')break;await new Promise(resolve=>setTimeout(resolve,300))}
  console.log(JSON.stringify({directory:temp,...report},null,2));if(report?.state!=='passed')process.exitCode=1
}finally{
  if(process.platform==='win32')execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"Get-CimInstance Win32_Process -Filter \"Name='zotero.exe'\" | Where-Object { $_.CommandLine -like ('*' + $env:JADENSE_TRACKING_SMOKE_PROFILE + '*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"],{env:{...process.env,JADENSE_TRACKING_SMOKE_PROFILE:profile},windowsHide:true})
  else child.kill()
  await stdout.close();await stderr.close()
}
