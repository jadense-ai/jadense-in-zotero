/** 兴趣档案编辑器：草稿显式保存，模型控件复用攻玉对话目录和自绘选择器。 */
import type { TrackingRuntime } from './runtime'
import { profileSources, range, type Profile } from './model'
import { uiText as t } from '@/zotero/ui-preferences'
import { createSourcePicker } from './source-picker'
import { createDatePicker } from './date-picker'
import { actionIcon } from '@/zotero/ui/controls'
import { createModeHelp } from './mode-help'
export function element<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className = '', text = '') { const node = doc.createElementNS('http://www.w3.org/1999/xhtml',tag) as HTMLElementTagNameMap[K]; node.className = className; node.textContent = text; return node }
export function button(doc: Document, text: string, action: () => void, primary = false) { const node = element(doc,'button',`lt-button${primary ? ' lt-primary' : ''}`,text); node.type='button'; node.addEventListener('click', action); return node }
/** 上手指南概述检索流程、解释档案配置，并允许直接进入档案编辑。 */
export function showGuide(doc: Document, onEdit: () => void) {
  const dialog=element(doc,'dialog','lt-dialog lt-guide')
  const title=element(doc,'h2','',t('发现前沿上手指南','Discover frontiers quick start'));title.id='lt-guide-title';dialog.setAttribute('aria-labelledby',title.id)
  const intro=element(doc,'p','',t('发现前沿根据你的研究兴趣，按需或每日检索新文献，初筛相关研究，并把值得阅读的结果集中展示。','Discover frontiers searches for new papers on demand or daily based on your research interests, screens them for relevance, and brings promising results together.'))
  const heading=element(doc,'h3','',t('快速开始','Quick start'))
  const steps=element(doc,'ol','lt-guide-steps')
  for(const [zh,en] of [
    ['先编辑兴趣档案：添加至少一个兴趣关键词，按 Enter 或点击“添加”确认每个词或短语。','First edit your interests: add at least one keyword. Press Enter or select Add to confirm each word or phrase.'],
    ['选择文献源、最近天数或指定日期范围，再保存档案。','Choose the literature sources and recent days or a date range, then save your profile.'],
    ['点击“开始追踪”查看入选文献；需要每日更新时，在档案中开启“每日自动追踪”。','Select Start tracking to see selected papers. For daily updates, enable Track automatically each day in your interests.'],
  ])steps.append(element(doc,'li','',t(zh,en)))
  const optionsHeading=element(doc,'h3','',t('兴趣档案各项配置','Interest profile settings'))
  const options=element(doc,'div','lt-guide-options')
  for(const [labelZh,descriptionZh,labelEn,descriptionEn] of [
    ['兴趣关键词','每个标签是一条独立检索短语；添加多个短语表示匹配任一兴趣。尽量使用具体的研究主题、方法或领域术语。中文词会先翻译成英文再检索，建议优先填写英文；中文及其他语种文献覆盖不完整。','Keywords','Each tag is a separate search phrase; multiple phrases match any interest. Use specific research topics, methods, or field terms. Chinese keywords are translated into English first, so English is recommended. Coverage of Chinese and other languages is incomplete.'],
    ['文献来源','可选择多个文献源。不同来源覆盖的学科、文献类型、摘要和全文资料各不相同，可在来源旁的介绍中查看。','Literature sources','You can choose multiple sources. Their fields, document types, abstracts, and full-text availability vary. Open a source’s information card for details.'],
    ['检索时间范围','“最近几天”按当前时刻向前回溯相应的 24 小时，默认 3 天；开启“指定日期范围”后，按本机时区选择起止日期，首尾日期都包含在内。','Date range','Recent days goes back that many 24-hour periods from now; the default is 3 days. Turn on Use a date range to choose start and end dates in your local timezone; both dates are included.'],
    ['每轮最多候选篇数','限制每轮检索并交由模型初筛的去重文献数。调高上限可能增加检索时间和模型用量。','Maximum candidates per run','Limits how many unique papers the model screens in one run. Raising the limit can increase search time and model usage.'],
    ['AI 评价','文本模型按研究兴趣初筛文献并给出相关性分数。开启 AI 评价后，模型还会为有摘要的入选文献撰写约 250–450 字的研究概述、兴趣关联理由和阅读亮点。','AI review','The text model screens papers and scores their relevance to your interests. AI review adds a Chinese preview of about 250–450 characters for selected papers with abstracts, covering the research, its relevance, and reading highlights.'],
    ['每日自动追踪','开启后，Zotero 运行且所需配置就绪时，发现前沿每天自动执行一轮；关闭后只会在你点击“开始追踪”时运行。','Track automatically each day','When enabled, Discover frontiers runs once a day while Zotero is running and the required settings are ready. When disabled, it runs only when you select Start tracking.'],
    ['执行时间','仅在开启每日自动追踪后显示。按本机时区设置启动时间。','Time (local timezone)','Shown only when daily tracking is enabled. Sets the start time in your local timezone.'],
  ] as const) {
    // 配置说明默认折叠、按需展开，避免长段落把首屏顶出视口；复用结果卡片的原生 details 交互。
    const row=element(doc,'details','lt-guide-option lt-collapsible')
    const summary=element(doc,'summary')
    const chevron=doc.createElementNS('http://www.w3.org/2000/svg','svg')
    chevron.setAttribute('class','lt-chevron');chevron.setAttribute('viewBox','0 0 24 24');chevron.setAttribute('focusable','false');chevron.setAttribute('aria-hidden','true')
    const path=doc.createElementNS(chevron.namespaceURI,'path');path.setAttribute('d','M6 9 12 15 18 9');chevron.append(path)
    summary.append(element(doc,'span','',t(labelZh,labelEn)),chevron)
    row.append(summary,element(doc,'p','lt-collapsible-body',t(descriptionZh,descriptionEn)))
    options.append(row)
  }
  const setup=element(doc,'div','lt-guide-note')
  setup.append(element(doc,'strong','',t('开始追踪前需要的配置','Before your first run')),element(doc,'p','',t('在“设置 → 功能配置 → 发现前沿”选择攻玉文本模型或自备 BYOK 模型。相关性初筛、中文关键词翻译和 AI 评价都使用这个模型的额度。','Under Settings → Feature settings → Discover frontiers, choose a Jadense or BYOK text model. Relevance screening, Chinese keyword translation, and AI review use its credits.')))
  const requirements=element(doc,'div','lt-guide-note')
  requirements.append(element(doc,'strong','',t('填写示例','Example')),element(doc,'p','',t('如果你关注检索增强生成，可以把“retrieval-augmented generation”和“RAG evaluation”分别添加为关键词；系统会分别检索，命中任一词组都可能进入初筛。','For retrieval-augmented generation, add “retrieval-augmented generation” and “RAG evaluation” as separate keywords. Each is searched independently, and matching either phrase may be sent to screening.')))
  const footer=element(doc,'div','lt-dialog-footer')
  footer.append(button(doc,t('关闭','Close'),()=>dialog.close()),button(doc,t('编辑兴趣档案','Edit interests'),()=>{dialog.close();onEdit()},true))
  dialog.append(title,intro,heading,steps,optionsHeading,options,setup,requirements,footer)
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});doc.body.append(dialog);dialog.showModal()
  // showModal 会把焦点交给首个可聚焦元素（底部的页脚按钮）并将其滚动进视野，导致指南一打开就停在中段；焦点交还对话框本身并回到顶部。
  dialog.tabIndex=-1;dialog.focus({preventScroll:true});dialog.scrollTop=0
  return ()=>{if(dialog.open)dialog.close()}
}
export function editProfile(doc: Document, runtime: TrackingRuntime) {
  const profile: Profile = structuredClone(runtime.store.state.profile), dialog = element(doc,'dialog','lt-dialog lt-profile-dialog')
  // 标题和保存区留在滚动正文外；来源与日期浮层仍挂在 dialog，保留原生 top layer 和定位边界。
  const header=element(doc,'div','lt-profile-header'),body=element(doc,'div','lt-profile-body')
  const title = element(doc,'h2','',t('兴趣档案','Research interests')); title.id='lt-profile-title'; dialog.setAttribute('aria-labelledby',title.id)
  const close=actionIcon(button(doc,'',()=>dialog.close()),'close',t('关闭兴趣档案','Close research interests'));close.classList.add('lt-profile-close')
  header.append(title,element(doc,'p','lt-profile-description lt-muted',t('保存研究兴趣，发现值得阅读的新文献。','Save your research interests to discover new papers worth reading.')),close);dialog.append(header,body)
  const field = (label: string, type: string, value: string) => { const wrapper = element(doc,'label','lt-field'), input = element(doc,'input'); input.type=type; input.value=value; input.setAttribute('aria-label',label); wrapper.append(element(doc,'span','',label),input); body.append(wrapper); return { wrapper,input } }
  const keywords = field(t('兴趣关键词','Keywords'),'text',''); keywords.input.placeholder=t('输入关键词或短语，按 Enter 添加','Enter a keyword or phrase, then press Enter')
  const tags = element(doc,'div','lt-tags'); keywords.wrapper.append(tags)
  const renderTags = () => { tags.replaceChildren(...profile.keywords.map(word => { const remove=button(doc,`${word} ×`,()=>{profile.keywords=profile.keywords.filter(v=>v!==word);renderTags()}); remove.setAttribute('aria-label',t(`移除 ${word}`,`Remove ${word}`)); return remove })) }
  const add = () => { const word=keywords.input.value.trim(); if(word && !profile.keywords.includes(word)) profile.keywords.push(word);keywords.input.value='';renderTags() }
  keywords.input.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();add()}})
  const addButton=button(doc,'+',add);addButton.setAttribute('aria-label',t('添加关键词','Add keyword'));addButton.classList.add('lt-keyword-add')
  const keywordEntry=element(doc,'div','lt-keyword-entry');keywordEntry.append(keywords.input,addButton);keywords.wrapper.insertBefore(keywordEntry,tags)
  const languageNote=element(doc,'p','lt-muted lt-keyword-help',t('建议使用英文关键词；中文词将先翻译为英文再检索。多个关键词按下方检索模式匹配。','English keywords are recommended; Chinese keywords are translated into English before searching. Multiple keywords follow the search mode below.'));keywords.wrapper.insertBefore(languageNote,keywordEntry);renderTags()
  const modeHelp=createModeHelp(doc,dialog)
  const modes=element(doc,'fieldset','lt-search-modes');modes.append(element(doc,'legend','',t('检索模式','Search mode')))
  for(const [value,zh,en,helpZh,helpEn] of [
    ['all','交集模式','All-keyword mode','文献的标题或摘要需要命中每一个关键词或完整短语，再由 AI 初筛判断是否入选。例如 protein design 和 machine learning 必须同时命中。','The title or abstract must match every keyword or complete phrase before AI screening. For example, both protein design and machine learning must match.'],
    ['any','并集模式','Any-keyword mode','文献的标题或摘要命中任意一个关键词或完整短语，即可进入 AI 初筛。例如 protein design 和 machine learning 命中其中一项或两项都可以。','A match for any keyword or complete phrase enters AI screening. Either protein design or machine learning, or both, can match.'],
  ] as const){
    const row=element(doc,'div','lt-search-mode'),label=element(doc,'label'),radio=element(doc,'input');radio.type='radio';radio.name='lt-search-mode';radio.value=value;radio.checked=value===(profile.searchMode??'any');radio.addEventListener('change',()=>{if(radio.checked)profile.searchMode=value});label.append(radio,element(doc,'span','',t(zh,en)))
    const help=modeHelp.create(t(`${zh}说明`,`${en} information`),t(zh,en),t(helpZh,helpEn));row.append(label,help);modes.append(row)
  }
  body.append(modes)
  const sourcePicker=createSourcePicker(doc,dialog,profileSources(profile),sources=>{profile.sources=sources})
  body.append(sourcePicker.element)
  const toggle = (label:string,checked:boolean,changed:(value:boolean)=>void) => { const wrapper=element(doc,'label','lt-switch'), input=element(doc,'input');input.type='checkbox';input.checked=checked;input.setAttribute('role','switch');input.setAttribute('aria-checked',String(checked));input.addEventListener('change',()=>{input.setAttribute('aria-checked',String(input.checked));changed(input.checked)});wrapper.append(element(doc,'span','',label),input);body.append(wrapper);return input }
  const custom=toggle(t('指定日期范围','Use a date range'),profile.customDates,value=>{profile.customDates=value;dates()})
  const recent=field(t('最近几天','Recent days'),'number',String(profile.days));recent.input.min='1';recent.input.step='1'
  let closeDatePicker=()=>{}
  const datePickerOpened=(close:()=>void)=>{closeDatePicker();closeDatePicker=close}
  const from=createDatePicker(doc,dialog,t('开始日期','Start date'),profile.from,datePickerOpened),to=createDatePicker(doc,dialog,t('结束日期','End date'),profile.to,datePickerOpened)
  const dateFields=element(doc,'div','lt-date-fields');dateFields.append(from.element,to.element);body.append(dateFields)
  const dates=()=>{recent.wrapper.hidden=custom.checked;dateFields.hidden=!custom.checked};dates()
  toggle(t('AI 评价','AI review'),profile.review,value=>{profile.review=value})
  body.append(element(doc,'p','lt-muted',t('初筛、关键词翻译与 AI 评价使用“设置 → 功能配置 → 发现前沿”所选的文本模型。','Screening, keyword translation, and AI review use the model selected under Settings → Feature settings → Discover frontiers.')))
  let disposed=false
  const feedback=element(doc,'p','lt-status');feedback.setAttribute('role','status')
  const automatic=toggle(t('每日自动追踪','Track automatically each day'),profile.automatic,value=>{profile.automatic=value;time.wrapper.hidden=!value})
  const time=field(t('执行时间（本机时区）','Time (local timezone)'),'time',profile.time);time.wrapper.hidden=!automatic.checked
  const timezone=field(t('时区（本机）','Timezone (local)'),'text',Intl.DateTimeFormat().resolvedOptions().timeZone);timezone.input.readOnly=true
  const limit=field(t('每轮最多候选篇数','Maximum candidates per run'),'number',String(profile.limit));limit.input.min='1';limit.input.step='1'
  body.append(element(doc,'p','lt-muted',t('实时追踪会使用模型额度。自动追踪在 Zotero 运行且模型配置就绪时执行。','Live tracking uses model credits. Automatic tracking runs while Zotero is open and the model is ready.')),feedback)
  const cleanup=()=>{disposed=true;modeHelp.destroy();sourcePicker.destroy();from.destroy();to.destroy();dialog.remove()}
  dialog.addEventListener('close',cleanup,{once:true})
  const footer=element(doc,'div','lt-dialog-footer');footer.append(button(doc,t('取消','Cancel'),()=>dialog.close()),button(doc,t('保存档案','Save interests'),()=>{void(async()=>{
    add();if(disposed)return
    profile.days=Number(recent.input.value);profile.from=from.getValue();profile.to=to.getValue();profile.time=time.input.value;profile.limit=Number(limit.input.value)
    if(!profile.keywords.length||!Number.isSafeInteger(profile.days)||profile.days<1||!Number.isSafeInteger(profile.limit)||profile.limit<1||!/^([01]\d|2[0-3]):[0-5]\d$/.test(profile.time)){feedback.textContent=t('请填写关键词、有效天数、执行时间和候选上限。','Enter keywords, valid days, time, and candidate limit.');return}
    try{range(profile,new Date())}catch(error){feedback.textContent=(error as Error).message;return}
    if(await runtime.saveProfile(profile))dialog.close();else feedback.textContent=t('档案暂存于本次会话，磁盘保存失败，自动追踪已暂停。','Saved for this session only; disk write failed and automatic runs are paused.')
  })()},true));dialog.append(footer);doc.body.append(dialog);dialog.showModal();keywords.input.focus()
  return ()=>{if(!disposed){dialog.close();cleanup()}}
}
