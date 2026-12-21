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
  const title=element(doc,'h2','',t('dialog.discover-frontiers-quick-start'));title.id='lt-guide-title';dialog.setAttribute('aria-labelledby',title.id)
  const intro=element(doc,'p','',t('dialog.discover-frontiers-searches-for-new-papers-on'))
  const heading=element(doc,'h3','',t('dialog.quick-start'))
  const steps=element(doc,'ol','lt-guide-steps')
  for(const step of [
    'dialog.first-edit-your-interests-add-at-least',
    'dialog.choose-the-literature-sources-and-recent-days',
    'dialog.select-start-tracking-to-see-selected-papers',
  ] as const)steps.append(element(doc,'li','',t(step)))
  const optionsHeading=element(doc,'h3','',t('dialog.interest-profile-settings'))
  const options=element(doc,'div','lt-guide-options')
  for(const [labelId,descriptionId] of [
    ['dialog.keywords-2','dialog.each-tag-is-a-separate-search-phrase'],
    ['dialog.literature-sources-2','dialog.you-can-choose-multiple-sources-their-fields'],
    ['dialog.date-range-2','dialog.recent-days-goes-back-that-many-24'],
    ['dialog.maximum-candidates-per-run-2','dialog.limits-how-many-unique-papers-the-model'],
    ['dialog.ai-review-2','dialog.the-text-model-screens-papers-and-scores'],
    ['dialog.track-automatically-each-day-2','dialog.when-enabled-discover-frontiers-runs-once-a'],
    ['dialog.time-local-timezone-2','dialog.shown-only-when-daily-tracking-is-enabled'],
  ] as const) {
    // 配置说明默认折叠、按需展开，避免长段落把首屏顶出视口；复用结果卡片的原生 details 交互。
    const row=element(doc,'details','lt-guide-option lt-collapsible')
    const summary=element(doc,'summary')
    const chevron=doc.createElementNS('http://www.w3.org/2000/svg','svg')
    chevron.setAttribute('class','lt-chevron');chevron.setAttribute('viewBox','0 0 24 24');chevron.setAttribute('focusable','false');chevron.setAttribute('aria-hidden','true')
    const path=doc.createElementNS(chevron.namespaceURI,'path');path.setAttribute('d','M6 9 12 15 18 9');chevron.append(path)
    summary.append(element(doc,'span','',t(labelId)),chevron)
    row.append(summary,element(doc,'p','lt-collapsible-body',t(descriptionId)))
    options.append(row)
  }
  const setup=element(doc,'div','lt-guide-note')
  setup.append(element(doc,'strong','',t('dialog.before-your-first-run')),element(doc,'p','',t('dialog.under-settings-feature-settings-discover-frontiers-choose')))
  const requirements=element(doc,'div','lt-guide-note')
  requirements.append(element(doc,'strong','',t('dialog.example')),element(doc,'p','',t('dialog.for-retrieval-augmented-generation-add-retrieval-augmented')))
  const footer=element(doc,'div','lt-dialog-footer')
  footer.append(button(doc,t('dialog.close'),()=>dialog.close()),button(doc,t('dialog.edit-interests'),()=>{dialog.close();onEdit()},true))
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
  const title = element(doc,'h2','',t('dialog.research-interests')); title.id='lt-profile-title'; dialog.setAttribute('aria-labelledby',title.id)
  const close=actionIcon(button(doc,'',()=>dialog.close()),'close',t('dialog.close-research-interests'));close.classList.add('lt-profile-close')
  header.append(title,element(doc,'p','lt-profile-description lt-muted',t('dialog.save-your-research-interests-to-discover-new')),close);dialog.append(header,body)
  const field = (label: string, type: string, value: string) => { const wrapper = element(doc,'label','lt-field'), input = element(doc,'input'); input.type=type; input.value=value; input.setAttribute('aria-label',label); wrapper.append(element(doc,'span','',label),input); body.append(wrapper); return { wrapper,input } }
  const keywords = field(t('dialog.keywords-2'),'text',''); keywords.input.placeholder=t('dialog.enter-a-keyword-or-phrase-then-press')
  const tags = element(doc,'div','lt-tags'); keywords.wrapper.append(tags)
  const renderTags = () => { tags.replaceChildren(...profile.keywords.map(word => { const remove=button(doc,`${word} ×`,()=>{profile.keywords=profile.keywords.filter(v=>v!==word);renderTags()}); remove.setAttribute('aria-label',t('dialog.remove', { word })); return remove })) }
  const add = () => { const word=keywords.input.value.trim(); if(word && !profile.keywords.includes(word)) profile.keywords.push(word);keywords.input.value='';renderTags() }
  keywords.input.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();add()}})
  const addButton=button(doc,'+',add);addButton.setAttribute('aria-label',t('dialog.add-keyword'));addButton.classList.add('lt-keyword-add')
  const keywordEntry=element(doc,'div','lt-keyword-entry');keywordEntry.append(keywords.input,addButton);keywords.wrapper.insertBefore(keywordEntry,tags)
  const languageNote=element(doc,'p','lt-muted lt-keyword-help',t('dialog.english-keywords-are-recommended-chinese-keywords-are'));keywords.wrapper.insertBefore(languageNote,keywordEntry);renderTags()
  const modeHelp=createModeHelp(doc,dialog)
  const modes=element(doc,'fieldset','lt-search-modes');modes.append(element(doc,'legend','',t('dialog.search-mode')))
  for(const [value,modeId,helpId] of [
    ['all','dialog.all-keyword-mode','dialog.the-title-or-abstract-must-match-every'],
    ['any','dialog.any-keyword-mode','dialog.a-match-for-any-keyword-or-complete'],
  ] as const){
    const row=element(doc,'div','lt-search-mode'),label=element(doc,'label'),radio=element(doc,'input');radio.type='radio';radio.name='lt-search-mode';radio.value=value;radio.checked=value===(profile.searchMode??'any');radio.addEventListener('change',()=>{if(radio.checked)profile.searchMode=value});label.append(radio,element(doc,'span','',t(modeId)))
    const help=modeHelp.create(t('dialog.info', { label: t(modeId) }),t(modeId),t(helpId));row.append(label,help);modes.append(row)
  }
  body.append(modes)
  const sourcePicker=createSourcePicker(doc,dialog,profileSources(profile),sources=>{profile.sources=sources})
  body.append(sourcePicker.element)
  const toggle = (label:string,checked:boolean,changed:(value:boolean)=>void) => { const wrapper=element(doc,'label','lt-switch'), input=element(doc,'input');input.type='checkbox';input.checked=checked;input.setAttribute('role','switch');input.setAttribute('aria-checked',String(checked));input.addEventListener('change',()=>{input.setAttribute('aria-checked',String(input.checked));changed(input.checked)});wrapper.append(element(doc,'span','',label),input);body.append(wrapper);return input }
  const custom=toggle(t('dialog.use-a-date-range'),profile.customDates,value=>{profile.customDates=value;dates()})
  const recent=field(t('dialog.recent-days'),'number',String(profile.days));recent.input.min='1';recent.input.step='1'
  let closeDatePicker=()=>{}
  const datePickerOpened=(close:()=>void)=>{closeDatePicker();closeDatePicker=close}
  const from=createDatePicker(doc,dialog,t('dialog.start-date'),profile.from,datePickerOpened),to=createDatePicker(doc,dialog,t('dialog.end-date'),profile.to,datePickerOpened)
  const dateFields=element(doc,'div','lt-date-fields');dateFields.append(from.element,to.element);body.append(dateFields)
  const dates=()=>{recent.wrapper.hidden=custom.checked;dateFields.hidden=!custom.checked};dates()
  toggle(t('dialog.ai-review-2'),profile.review,value=>{profile.review=value})
  body.append(element(doc,'p','lt-muted',t('dialog.screening-keyword-translation-and-ai-review-use')))
  let disposed=false
  const feedback=element(doc,'p','lt-status');feedback.setAttribute('role','status')
  const automatic=toggle(t('dialog.track-automatically-each-day-2'),profile.automatic,value=>{profile.automatic=value;time.wrapper.hidden=!value})
  const time=field(t('dialog.time-local-timezone-3'),'time',profile.time);time.wrapper.hidden=!automatic.checked
  const timezone=field(t('dialog.timezone-local'),'text',Intl.DateTimeFormat().resolvedOptions().timeZone);timezone.input.readOnly=true
  const limit=field(t('dialog.maximum-candidates-per-run-2'),'number',String(profile.limit));limit.input.min='1';limit.input.step='1'
  body.append(element(doc,'p','lt-muted',t('dialog.live-tracking-uses-model-credits-automatic-tracking')),feedback)
  const cleanup=()=>{disposed=true;modeHelp.destroy();sourcePicker.destroy();from.destroy();to.destroy();dialog.remove()}
  dialog.addEventListener('close',cleanup,{once:true})
  const footer=element(doc,'div','lt-dialog-footer');footer.append(button(doc,t('dialog.cancel'),()=>dialog.close()),button(doc,t('dialog.save-interests'),()=>{void(async()=>{
    add();if(disposed)return
    profile.days=Number(recent.input.value);profile.from=from.getValue();profile.to=to.getValue();profile.time=time.input.value;profile.limit=Number(limit.input.value)
    if(!profile.keywords.length||!Number.isSafeInteger(profile.days)||profile.days<1||!Number.isSafeInteger(profile.limit)||profile.limit<1||!/^([01]\d|2[0-3]):[0-5]\d$/.test(profile.time)){feedback.textContent=t('dialog.enter-keywords-valid-days-time-and-candidate');return}
    try{range(profile,new Date())}catch(error){feedback.textContent=(error as Error).message;return}
    if(await runtime.saveProfile(profile))dialog.close();else feedback.textContent=t('dialog.saved-for-this-session-only-disk-write')
  })()},true));dialog.append(footer);doc.body.append(dialog);dialog.showModal();keywords.input.focus()
  return ()=>{if(!disposed){dialog.close();cleanup()}}
}
