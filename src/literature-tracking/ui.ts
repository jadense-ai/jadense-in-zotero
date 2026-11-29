/** 发现前沿对齐 Web 的欢迎页、历史及小玉进度界面；执行与收藏仍由宿主运行时负责。 */
import type { OptionalPageContext } from '@/zotero/optional-features'
import { modeEnabled } from '@/zotero/jadense-mode-state'
import { createActionMenu, actionMenuStyles } from './action-menu'
import { createChevron } from '@/zotero/ui/chevron'
import { actionIcon } from '@/zotero/ui/controls'
import { uiText as t } from '@/zotero/ui-preferences'
import { tracking } from './runtime'
import { selectedPapers } from './model'
import { createPaperCard } from './paper-card'
import { paperCardStyles } from './paper-card-styles'
import { importPaper, type ImportHost } from './import'
import { element as el, button, editProfile, showGuide } from './dialog'
import { publicURL } from './papers'
import { styles } from './styles'
import { discoveryStyles } from './discovery-styles'
import { discoveryOverrides } from './discovery-overrides'
import { runDate, statusLabel } from './presentation'
import { createWelcome, observeMotion } from './visuals'
import { createProgress, progressStyles } from './progress'
import { chooseFavoriteDestination } from './favorite-dialog'
import { mountRadarSettings, radarSetupIssue } from './settings'

export function mountTracking({host,document:doc,registerPage}: OptionalPageContext) {
  const runtime=tracking(host);runtime.startScheduler()
  const {section:root,button:entry}=registerPage('literature-tracking',t('发现前沿','Discover frontiers'),'radar');root.classList.add('lt-page');root.dataset.feature='literature-tracking'
  const style=el(doc,'style');style.textContent=styles+discoveryStyles+discoveryOverrides+progressStyles+actionMenuStyles+paperCardStyles;doc.head.append(style)
  let disposed=false,ready=false,viewID='',importing=false,lastMode=modeEnabled(host),historyExpanded=false,homeVisible=false,starting=false,stopping='',navigation=0,renderedView=''
  let closeDialog:(()=>void)|undefined,closeFavorite:(()=>void)|undefined
  const cards=new Map<string,ReturnType<typeof createPaperCard>>(),native=host as unknown as ImportHost
  const current=()=>viewID?runtime.store.state.runs.find(run=>run.id===viewID):undefined
  const choose=(id:string)=>{navigation++;feedback.textContent="";viewID=id;main.scrollTop=0;render()}
  const original=(url:string)=>{if(publicURL(url))native.launchURL?.(url)}
  const feedback=el(doc,'div','lt-status');feedback.setAttribute('role','status')
  // 专属折角文书资产，保持共享按钮机制与 currentColor 主题。
  const settingsIcon=(control:HTMLButtonElement)=>{actionIcon(control,'list');const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5H14L18.5 8V19.5Q18.5 20.5 17.5 20.5H6.5Q5.5 20.5 5.5 19.5V4.5Q5.5 3.5 6.5 3.5Z"/><path d="M14 3.5V8H18.5M9 12H15M9 15.5H13"/></svg>';control.style.setProperty('--jdx-action-icon',`url("data:image/svg+xml,${encodeURIComponent(svg)}")`)}
  const openProfile=()=>{closeDialog?.();closeDialog=editProfile(doc,runtime)}
  const startRun=(source: 'manual' | 'demo' = 'manual')=>{
    const active=runtime.store.state.runs.find(row=>row.status==='running')
    if(active){choose(active.id);return}
    if(starting)return
    if(source==='manual'&&!runtime.store.state.profile.keywords.length){openProfile();return}
    starting=true;const origin=navigation;feedback.textContent='';render()
    void runtime.start(source,id=>{starting=false;if(!disposed&&navigation===origin)choose(id)}).catch(error=>{feedback.textContent=(error as Error).message}).finally(()=>{starting=false;render()})
  }
  const header=el(doc,'header','lt-discovery-header'),actions=el(doc,'div','discovery-actions')
  const edit=button(doc,t('编辑兴趣档案','Edit interests'),openProfile),stop=button(doc,t('停止','Stop'),()=>{const run=current();if(!run||run.status!=='running'||stopping===run.id)return;stopping=run.id;runtime.stop();render()})
  settingsIcon(edit);actionIcon(stop,'stop')
  const demo=button(doc,t('运行离线演示','Run offline demo'),()=>startRun('demo'))
  const helpMenu=createActionMenu(doc,[demo,button(doc,t('查看教学','View tutorial'),()=>{closeDialog?.();closeDialog=showGuide(doc,openProfile)})])
  actions.append(edit,helpMenu.root);header.append(actions)
  const main=el(doc,'main','lt-scroll'),loading=el(doc,'p','lt-muted',t('正在读取档案与历史…','Loading interests and history…'));loading.setAttribute('role','status')
  const gate=el(doc,'div','lt-gate'),gateText=el(doc,'span');gate.append(gateText,button(doc,t('前往功能配置','Open feature settings'),()=>{doc.getElementById('jadense-manager-nav-settings')?.click();doc.getElementById('jadense-settings-tab-features')?.click();doc.querySelector<HTMLElement>('[data-settings-target="literature-radar"]')?.click()}))
  const warnings=el(doc,'p','discovery-result-notice');warnings.setAttribute('role','status')
  const back=button(doc,t('返回发现首页','Back to discovery home'),()=>choose(''))
  actionIcon(back,'back');back.classList.add('discovery-back');back.title=t('返回发现首页','Back to discovery home');back.setAttribute('aria-label',back.title);back.textContent=''
  // 返回本模块首页的折返箭头，复用宿主按钮及 currentColor 遮罩。
  const backSvg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 14-5-5 5-5M4 9h10a6 6 0 0 1 6 6v5"/></svg>'
  back.style.setProperty('--jdx-action-icon',`url("data:image/svg+xml,${encodeURIComponent(backSvg)}")`);header.prepend(back)
  const home=el(doc,'div','discovery-home'),hero=el(doc,'div','discovery-home-hero'),welcome=el(doc,'section','discovery-empty'),art=el(doc,'div','discovery-welcome-art'),welcomeSvg=createWelcome(doc);art.setAttribute('aria-hidden','true');art.append(welcomeSvg)
  const welcomeTitle=el(doc,'h1'),description=el(doc,'p','discovery-empty-description'),interests=el(doc,'div','discovery-interest-summary');interests.setAttribute('aria-label',t('已保存的研究兴趣','Saved research interests'))
  const homeActions=el(doc,'div','discovery-empty-actions'),homeStart=button(doc,t('开始发现','Start discovery'),()=>startRun(),true),homeEdit=button(doc,t('编辑兴趣档案','Edit interests'),openProfile),note=el(doc,'p','discovery-empty-note',t('从一个关键词开始，保存后再开始发现。','Start with a keyword. Save your interests, then discover.'))
  actionIcon(homeStart,'back');settingsIcon(homeEdit)
  homeActions.append(homeStart,homeEdit);welcome.append(art,welcomeTitle,description,interests,homeActions,note);hero.append(welcome)
  const past=el(doc,'section','discovery-history'),pastHeading=el(doc,'div','discovery-history-heading'),pastRows=el(doc,'ul'),pastEmpty=el(doc,'p','discovery-history-placeholder',t('还没有发现记录，开始后会保存在这里。','No discoveries yet. New runs will be saved here.'));past.setAttribute('aria-label',t('发现历史','Discovery history'))
  pastHeading.append(el(doc,'h2','',t('发现历史','Discovery history')),el(doc,'span','',t('回看每一次发现','Revisit each discovery')))
  const more=button(doc,t('查看全部记录','View all history'),()=>{historyExpanded=true;render()});past.append(pastHeading,pastRows,pastEmpty,more);home.append(hero,past)
  const progress=createProgress(doc),grid=progress.root;grid.append(stop)
  const list=el(doc,'section','lt-panel lt-list'),rows=el(doc,'div');list.setAttribute('aria-label',t('发现结果','Discovery results'));list.append(rows)
  const favorite=(download:boolean,paperID:string)=>{
    const run=current();if(!run||importing)return
    const targets=run.candidates.filter(row=>row.decision==='accepted'&&row.paper.id===paperID);if(!targets.length)return
    closeFavorite?.();closeFavorite=chooseFavoriteDestination(doc,native,targets.length,download,async destination=>{
      if(disposed)return
      importing=true;feedback.textContent=t('正在收藏…','Saving…');render();let failures=0,processed=0
      try{for(const row of targets){
        if(disposed)break
        const key=`${destination.libraryID}:${row.paper.id}`,receipt=runtime.store.state.imports[key]??={libraryID:destination.libraryID};if(!row.imports.includes(receipt))row.imports.push(receipt)
        try{await importPaper(host,row.paper,receipt,destination.collectionID,()=>runtime.store.save(),download);if(receipt.error)failures++}catch(error){failures++;receipt.error=(error as Error).message;await runtime.store.save()}
        processed++
      }}finally{importing=false;feedback.textContent=t(`收藏处理完成：${processed} 篇，${failures} 篇需要检查。`,`Saved: ${processed} papers, ${failures} need attention.`);render()}
    })
  }
  // 滚动视窗占满面板；阅读宽度只限制内层，避免原生滚动条跟着正文向中间收缩。
  const content=el(doc,'div','lt-discovery-content');content.append(loading,gate,feedback,home);main.append(content);root.append(header,main)
  const syncHero=()=>{
    if(!homeVisible)return
    const offset=home.getBoundingClientRect().top-main.getBoundingClientRect().top+main.scrollTop-main.clientTop,height=Math.max(0,main.clientHeight-offset)
    home.style.setProperty('--discovery-viewport-height',`${height}px`)
    // 标题可随字号/语言换行，连同历史分隔线一起测量；条目恰好从首屏下方开始。
    home.style.setProperty('--discovery-history-heading-height',`${pastHeading.getBoundingClientRect().bottom-past.getBoundingClientRect().top}px`)
    const progress=Math.min(1,Math.max(0,(main.scrollTop-offset)/Math.max(1,Math.min(height,hero.offsetHeight)*.6))),eased=progress*progress*(3-2*progress)
    home.style.setProperty('--discovery-hero-opacity',String(1-eased));home.style.setProperty('--discovery-hero-offset',`${-32*eased}px`);home.style.setProperty('--discovery-hero-scale',String(1-.035*eased));home.style.setProperty('--discovery-history-opacity',String(Math.min(1,progress*3)))
    hero.inert=progress===1&&!doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  }
  main.addEventListener('scroll',syncHero,{passive:true});const resize=doc.defaultView?.ResizeObserver?new doc.defaultView.ResizeObserver(syncHero):undefined;resize?.observe(main);resize?.observe(pastHeading)
  const stopMotion=observeMotion(doc,[welcomeSvg,progress.orb])
  function render(){
    if(disposed)return
    const enabled=modeEnabled(host);if(enabled!==lastMode){closeDialog?.();closeDialog=undefined;lastMode=enabled}
    const profile=runtime.store.state.profile,run=current(),accepted=selectedPapers(run?.candidates??[],run?.profile.review??false),active=runtime.store.state.runs.find(row=>row.status==='running'),issue=radarSetupIssue(host,profile.keywords,profile.review,profile.model)
    demo.disabled=starting||!!active||importing;loading.hidden=ready;gate.hidden=!ready||!issue||run?.source==='demo';gateText.textContent=issue
    const showHome=!viewID, running=run?.status==='running', showResults=!!run&&!running
    const view=!ready?'loading':showHome?'home':running?'running':'results'
    if(renderedView!==view){helpMenu.close();content.replaceChildren(loading,gate,feedback,...(showHome?[home]:[...(running?[grid]:[warnings,list])]));renderedView=view}
    if(showHome!==homeVisible){main.scrollTop=0;homeVisible=showHome}
    home.hidden=!showHome;list.hidden=!ready||!showResults;header.hidden=!ready;back.hidden=showHome;grid.hidden=!running
    edit.disabled=homeEdit.disabled=importing;homeStart.disabled=starting||importing||(!active&&(!!issue||!profile.keywords.length));stop.hidden=!running;stop.disabled=stopping===run?.id
    stop.textContent=stopping===run?.id?t('正在停止…','Stopping…'):t('停止','Stop')
    homeStart.textContent=active?t('继续查看进度','Continue viewing progress'):starting?t('正在开始…','Starting…'):t('开始发现','Start discovery')
    homeEdit.classList.toggle('lt-primary',!profile.keywords.length);settingsIcon(homeEdit);homeStart.hidden=!profile.keywords.length&&!active;note.hidden=!!profile.keywords.length
    welcomeTitle.textContent=!profile.keywords.length?t('你的研究兴趣，是发现的起点','Your research interests are the starting point'):t('小玉准备好了，发现新的研究','Xiaoyu is ready. Discover new research')
    description.textContent=!profile.keywords.length?t('我是小玉。告诉我你关注的方向，一起找到值得读的新研究。','I’m Xiaoyu. Tell me what interests you, and let’s find new research worth reading.'):runtime.store.state.runs.length?t('让小玉沿着你的研究兴趣，继续寻找值得读的新研究。也可以在下方回看之前的发现。','Let Xiaoyu keep looking for research that matches your interests. Revisit earlier discoveries below.'):t('小玉准备好了。为你寻找近期文献，把值得读的研究带回来。','Xiaoyu is ready to find recent papers and bring back research worth reading.')
    interests.replaceChildren(...profile.keywords.map(word=>el(doc,'span','',word)));interests.hidden=!profile.keywords.length
    warnings.hidden=!showResults||run?.status==='complete'
    warnings.textContent=!showResults||run?.status==='complete'?'':run?.status==='stopped'?t('本次发现已停止，已入选的文献保留在这里。','Discovery stopped. Selected papers are preserved.'):t('本次发现未全部完成，已有文献仍可阅读和收藏。','Discovery was not fully completed. Existing papers remain available.')
    progress.update(run)
    const focusID=(doc.activeElement as HTMLElement)?.dataset?.runId
    pastRows.replaceChildren(...(historyExpanded?runtime.store.state.runs:runtime.store.state.runs.slice(0,5)).map(row=>{
      const li=el(doc,'li'),control=button(doc,'',()=>choose(row.id)),entry=el(doc,'span','discovery-history-entry'),time=el(doc,'time','',runDate(row.started));time.dateTime=row.started;control.dataset.runId=row.id
      entry.append(time,el(doc,'span','',row.source==='automatic'?t('每日追踪','Daily tracking'):row.source==='demo'?t('演示发现','Demo discovery'):t('手动发现','Manual discovery')));control.append(el(doc,'span',row.status==='running'?'discovery-live-dot':'discovery-still-dot'),entry,el(doc,'span','discovery-history-status',statusLabel(row.status)),createChevron(doc,'discovery-history-open','right'));li.append(control);return li
    }))
    if(focusID)Array.from(pastRows.querySelectorAll<HTMLButtonElement>('button')).find(node=>node.dataset.runId===focusID)?.focus({preventScroll:true})
    pastEmpty.hidden=!!runtime.store.state.runs.length;more.hidden=historyExpanded||runtime.store.state.runs.length<=5
    const activeCards=new Set<HTMLElement>(),focused=doc.activeElement as HTMLElement|null
    for(const row of showResults?accepted:[]){const key=`${run!.id}:${row.paper.id}`;let card=cards.get(key)
      if(!card){card=createPaperCard(doc,row.paper.id,{original(){original(row.paper.url)},save(download){favorite(download,row.paper.id)}});cards.set(key,card)}
      card.update(row,run!,importing);activeCards.add(card.root)
    }
    for(const child of Array.from(rows.children))if(!activeCards.has(child as HTMLElement))child.remove()
    let position=0;for(const card of activeCards){if(rows.children[position]!==card)rows.insertBefore(card,rows.children[position]??null);position++}
    if(showResults&&!accepted.length)rows.append(el(doc,'div','lt-empty',t('暂无入选文献。可以调整兴趣关键词或日期范围，再开始一次发现。','No selected papers. Try adjusting your interests or date range.')))
    if(ready&&viewID&&!run){feedback.textContent=t('这次发现暂不可用，请返回首页选择记录。','This discovery is unavailable. Return home to choose a record.')}
    if(focused&&rows.contains(focused)&&doc.activeElement!==focused)focused.focus({preventScroll:true});syncHero()
  }
  const onEntry=()=>choose('');entry?.addEventListener('click',onEntry)
  const stopSettings=mountRadarSettings(doc,host,runtime.store.state.profile.model),unsubscribe=runtime.subscribe(render),clock=setInterval(render,60000),onFocus=()=>render();doc.defaultView?.addEventListener('focus',onFocus)
  void runtime.ready.then(()=>{if(!disposed){ready=true;render()}});render()
  return()=>{disposed=true;closeDialog?.();closeFavorite?.();stopSettings?.();unsubscribe();entry?.removeEventListener('click',onEntry);helpMenu.destroy();for(const card of cards.values())card.destroy();stopMotion();resize?.disconnect();clearInterval(clock);doc.defaultView?.removeEventListener('focus',onFocus);main.removeEventListener('scroll',syncHero);style.remove()}
}
