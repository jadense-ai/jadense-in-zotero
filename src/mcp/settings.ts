import { uiText as t } from '@/i18n/messages'
import type { ZoteroLike } from '@/zotero/runtime'
import { createJdxSelect } from '@/zotero/custom-select'
import { createChevron } from '@/zotero/ui/chevron'
import type { Runtime } from './runtime'
import type { Limits,Service } from './services/access'
import {clients,configuration,endpoint} from './config'

type Picker = {init(win:Window,title:string,mode:number):void;modeGetFolder:number;returnCancel:number;show():Promise<number>;file:string}
type UiHost = ZoteroLike & {__jadenseMcp?:Runtime;Utilities?:{Internal?:{copyTextToClipboard?(s:string):void}}}
type State=ReturnType<Runtime['status']>
type Grant=State['grants'][number]

export function mountMcpSettings(host:UiHost,root:HTMLElement|null) {
  if(!root) return ()=>{}
  const doc=root.ownerDocument, win=doc.defaultView!
  if(!host.__jadenseMcp) {root.textContent=t('mcp.failed');return ()=>root.replaceChildren()}
  const api=host.__jadenseMcp
  const make=<K extends keyof HTMLElementTagNameMap>(tag:K,text='',className='')=>{
    const el=doc.createElementNS('http://www.w3.org/1999/xhtml',tag) as HTMLElementTagNameMap[K]
    if(text) el.textContent=text
    if(className) el.className=className
    return el
  }
  const note=(s='')=>make('p',s,'jdx-manager-settings-note jdx-pref-card-note')
  const actions=()=>make('div','','jdx-manager-actions jdx-pref-actions')
  const row=(title:string,help='')=>{
    const el=make('div','','jdx-feature-model-row')
    const heading=make('div'),controls=make('div','','jdx-settings-controls jdx-manager-field jdx-pref-field')
    heading.append(make('h3',title))
    if(help) heading.append(note(help))
    el.append(heading,controls)
    root.append(el)
    return {el,controls,heading}
  }
  const message=make('p','','jdx-manager-inline-status jdx-pref-status')
  message.setAttribute('role','status')
  let disposed=false
  const button=(label:string,run:()=>unknown,kind='')=>{
    const b=make('button',label,kind?'jdx-manager-'+kind+' jdx-pref-'+kind:'')
    b.type='button'
    b.addEventListener('click',async()=>{
      if(b.disabled) return
      message.textContent=''
      b.disabled=true
      try { await run() }
      catch(error) {
        const e=error as {code?:string;hint?:string}
        message.textContent=[t('mcp.failed'),e.code,e.hint].filter(Boolean).join(' · ')
        if(b.isConnected) b.parentElement?.after(message)
      } finally { b.disabled=false }
    })
    return b
  }
  const input=(name:string,value:string,type='number')=>{
    const el=make('input')
    el.type=type;el.value=value;el.setAttribute('aria-label',name)
    if(type==='number') {el.min='1';el.max='100000'}
    return el
  }
  const checkbox=(name:string,checked=false)=>{
    const label=make('label','','jdx-mcp-check')
    const box=input(name,'','checkbox')
    box.checked=checked
    label.append(box,make('span',name))
    return {label,box}
  }
  const selectors:ReturnType<typeof createJdxSelect>[]=[]
  const select=(parent:HTMLElement,title:string,options:string[],selected=options[0],labels=options)=>{
    const slot=make('div')
    parent.append(slot)
    const control=createJdxSelect(slot,{ariaLabel:title})
    control.setOptions(options.map((value,i)=>({value,label:labels[i]})),selected)
    selectors.push(control)
    return control
  }
  const initial=api.status()
  const listener=row(t('mcp.listener'))
  const port=input(t('mcp.port'),String(initial.port))
  port.min='1024';port.max='65535'
  const listenText=note()
  const toolbar=actions()
  const toggle=button('',async()=>{
    const s=api.status()
    await api.enable(!s.listening,Number(port.value))
    hideSecret();refresh(true)
  })
  toolbar.append(make('span',t('mcp.port')),port,toggle)
  listener.controls.append(listenText,toolbar)
  const connections=row(t('mcp.connections'))
  const clientRow=row(t('mcp.client'),t('mcp.privacy'))
  const client=select(clientRow.controls,t('mcp.client'),clients)
  const shared=note(t('mcp.shared'))
  clientRow.controls.append(shared)
  client.onChange(()=>{shared.hidden=client.getValue()!==clients[0]})
  const access=row(t('mcp.access'))
  const level=select(access.controls,t('mcp.access'),['full','read'],'full',[t('mcp.full'),t('mcp.read')])
  const writeHelp=note(t('mcp.write'))
  const groupArea=make('div','','jdx-mcp-stack')
  const groups=new Map<number,HTMLInputElement>()
  access.controls.append(writeHelp,groupArea)
  const services=row(t('mcp.services'))
  const servicePanel=make('div','','jdx-mcp-stack')
  servicePanel.hidden=true
  servicePanel.append(note(t('mcp.terms')))
  const disclosure=button('',()=>{
    servicePanel.hidden=!servicePanel.hidden
    drawServices()
  })
  services.heading.replaceChildren(disclosure)
  services.controls.append(servicePanel)
  const serviceRows=new Map<Service,{box:HTMLInputElement;limit:HTMLInputElement}>()
  function drawServices() {
    const count=[...serviceRows.values()].filter(v=>v.box.checked).length
    disclosure.replaceChildren(createChevron(doc,'jdx-mcp-chevron',servicePanel.hidden?'right':'down'),make('span',t('mcp.services')+' · '+count))
    disclosure.setAttribute('aria-expanded',String(!servicePanel.hidden))
  }
  for(const service of ['crossref','openlibrary','frontier','lineage','download','translation','analysis','review','ocr'] as const) {
    const {box,label}=checkbox(t(`mcp.${service}`))
    const limit=input(t(`mcp.${service}`),'100')
    const field=make('div','','jdx-mcp-limit')
    limit.disabled=true
    box.onchange=()=>{limit.disabled=!box.checked;drawServices()}
    serviceRows.set(service,{box,limit})
    field.append(label,limit);servicePanel.append(field)
  }
  drawServices()
  const setLevel=()=>{writeHelp.hidden=services.el.hidden=level.getValue()==='read'}
  level.onChange(setLevel)
  const formActions=actions()
  const output=make('div','','jdx-mcp-stack')
  const details=make('div','','jdx-mcp-stack')
  const forms=make('div','','jdx-mcp-stack')
  forms.append(formActions,message,output)
  services.el.after(forms)
  let editing:Grant|undefined
  let expiry=0
  let issued:{id:string;revision:string;port:number}|undefined
  const hideSecret=()=>{
    win.clearTimeout(expiry)
    issued=undefined
    output.replaceChildren()
  }
  const reveal=(id:string,name:string,token:string)=>{
    hideSecret()
    const state=api.status()
    const grant=state.grants.find(g=>g.id===id)
    if(!grant||!state.listening) {
      message.textContent=t('mcp.portError')
      port.focus()
      return
    }
    issued={id,revision:grant.revision,port:state.port}
    const url=endpoint(state.port)
    const copy=(text:string,label=t('mcp.copy'))=>button(label,async()=>{
      const native=host.Utilities?.Internal
      if(native?.copyTextToClipboard) native.copyTextToClipboard(text)
      else await win.navigator.clipboard.writeText(text)
      message.textContent=t('mcp.copied')
    })
    const config=make('textarea')
    config.readOnly=true;config.rows=5;config.spellcheck=false
    config.setAttribute('aria-label',name)
    config.value=configuration(name,api.status().port)
    const password=input(t('mcp.token'),token,'password')
    password.readOnly=true;password.autocomplete='off'
    const address=actions(),secret=actions(),buttons=actions()
    address.append(make('code',url),copy(url))
    secret.append(password,copy(token),copy('Bearer '+token,'Authorization'))
    const test=button(t('mcp.test'),async()=>{
      const current=api.status()
      if(!issued || !current.listening || issued.port!==current.port || !current.grants.some(g=>g.id===id && g.revision===grant.revision && !g.paused)) throw new Error()
      const res=await win.fetch(url,{method:'POST',credentials:'omit',redirect:'error',
        headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:'Bearer '+token,'X-Jadense-Probe':'1'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'connection_status',arguments:{}}})})
      if(!res.ok || !(await res.json()).result?.structuredContent?.connected) throw new Error()
      message.textContent=t('mcp.verified')
      test.dataset.verified='true'
    })
    test.dataset.mcpAction='test'
    buttons.append(copy(config.value),test,button(t('mcp.done'),()=>{hideSecret();submit.focus()}))
    output.append(make('h3',name),address,note(t('mcp.secret')),make('span',t('mcp.token')),secret,config,buttons)
    expiry=win.setTimeout(hideSecret,300000)
    output.scrollIntoView({block:'nearest'})
    test.focus({preventScroll:true})
  }
  const edit=(g?:Grant)=>{
    hideSecret()
    editing=g
    level.setValue(g&&!g.full?'read':'full')
    setLevel()
    if(g) client.setValue(g.client)
    client.setDisabled(Boolean(g))
    for(const [id,box] of groups) box.checked=g?.groups.includes(id)??false
    for(const [service,{box,limit}] of serviceRows) {
      const count=g?.limits[service]
      box.checked=!!count
      limit.disabled=!count
      limit.value=String(count??100)
    }
    submit.textContent=g?t('mcp.apply'):t('mcp.authorize')
    servicePanel.hidden=!g
    drawServices()
    cancel.hidden=!g
    if(g) level.element.querySelector('button')?.focus()
  }
  const submit=button(t('mcp.authorize'),async()=>{
    const limits:Limits={}
    for(const [key,{box,limit}] of serviceRows) if(box.checked) limits[key]=Number(limit.value)
    const access={client:client.getValue(),port:Number(port.value),groups:[...groups].filter(([,b])=>b.checked).map(([id])=>id),
      full:level.getValue()==='full',limits}
    if(editing) {
      await api.change(editing.id,'edit',{...access,expectedRevision:editing.revision})
      edit()
    } else {
      const result=await api.grant(access)
      edit()
      reveal(result.id,access.client,result.token)
    }
    refresh(true)
  },'primary')
  const cancel=button(t('mcp.cancel'),()=>edit())
  submit.dataset.mcpAction='grant'
  port.dataset.mcpPort=''
  cancel.hidden=true
  formActions.append(submit,cancel)
  const index=row(t('mcp.index'),t('mcp.indexHelp'))
  const progress=note()
  index.controls.append(progress)
  const provider=select(index.controls,t('mcp.model'),['minilm','ollama','openai'],initial.semantic.provider,['MiniLM','Ollama','OpenAI API · 127.0.0.1'])
  const localModel=input(t('mcp.model'),initial.semantic.provider==='minilm'?'':initial.semantic.model,'text')
  localModel.placeholder=t('mcp.model')
  const localPort=input(t('mcp.port'),String(initial.semantic.port))
  const local=actions(),storage=actions(),controls=actions()
  const limit=input(t('mcp.limit'),String(initial.semantic.limitMB))
  local.append(localModel,localPort)
  storage.append(make('span',t('mcp.limit')),limit)
  const install=button(t('mcp.install'),()=>api.controlSemantic('install',{limitMB:Number(limit.value)}))
  const offline=button(t('mcp.import'),async()=>{
    const chrome=(win as unknown as {ChromeUtils:{importESModule(path:string):{FilePicker:new()=>Picker}}}).ChromeUtils
    const picker=new (chrome.importESModule('chrome://zotero/content/modules/filePicker.mjs').FilePicker)()
    picker.init(host.getMainWindow?.()??win,t('mcp.import'),picker.modeGetFolder)
    if(await picker.show()!==picker.returnCancel && picker.file && !disposed)
      await api.controlSemantic('import',{directory:picker.file,limitMB:Number(limit.value)})
  })
  function setProvider() {local.hidden=provider.getValue()==='minilm';install.hidden=offline.hidden=!local.hidden}
  provider.onChange(()=>{localPort.value=provider.getValue()==='ollama'?'11434':'1234';setProvider()})
  setProvider()
  const pause=button('',()=>api.controlSemantic(api.status().semantic.paused?'resume':'pause'))
  const apply=button(t('mcp.apply'),()=>api.controlSemantic('configure',{provider:provider.getValue() as 'minilm'|'ollama'|'openai',
    model:localModel.value,port:Number(localPort.value),limitMB:Number(limit.value)}))
  controls.append(install,offline,apply,pause,button(t('mcp.clear'),()=>api.controlSemantic('clear')),button(t('mcp.uninstall'),()=>api.controlSemantic('uninstall')))
  index.controls.append(local,storage,controls)
  const history=row(t('mcp.history'))
  history.controls.append(details)
  async function showHistory(g:Grant) {
    const usage=await api.usage(g.id)
    if(disposed || !api.status().grants.some(v=>v.id===g.id && v.revision===g.revision)) return
    const events=api.status().log.filter(e=>e.connectionID===g.id).slice(0,20)
    details.replaceChildren(make('h3',g.client+' · '+g.id.slice(0,6)))
    for(const [name,used] of Object.entries(usage)) details.append(note(name+' '+used+' / '+g.limits[name]))
    for(const event of events) details.append(note(new Date(event.time).toLocaleString()+' · '+event.name+' · '+event.status))
    if(g.full && !g.paused) {
      const result=await api.history(g.id,undefined,g.revision) as {batches?:{batchID:string;results:{index:number;kind:string;status:string;canUndo:boolean}[]}[]}
      for(const batch of result.batches??[]) {
        const group=actions()
        const counts=new Map<string,number>()
        for(const r of batch.results) {
          const label=r.kind+' '+r.status
          counts.set(label,(counts.get(label)??0)+1)
        }
        group.append(make('span',batch.batchID.slice(0,10)+' · '+[...counts].map(([k,n])=>k+' × '+n).join(', ')))
        if(batch.results.some(r=>r.canUndo)) group.append(button(t('mcp.undo'),async()=>{
          await api.history(g.id,batch.batchID,g.revision)
          await showHistory(g)
        }))
        details.append(group)
      }
    }
    details.scrollIntoView({block:'nearest'})
  }
  let rendered=''
  function refresh(force=false) {
    if(disposed) return
    const s=api.status()
    if(issued && (!s.listening || s.port!==issued.port || !s.grants.some(g=>g.id===issued?.id && g.revision===issued.revision && !g.paused))) hideSecret()
    const sem=s.semantic
    const status=[sem.phase,sem.indexed+'/'+sem.total,sem.fulltext+' PDF',sem.usedMB+' / '+sem.limitMB+' MB',
      sem.estimatedMB?'≈ '+sem.estimatedMB+' MB':undefined,sem.error].filter(Boolean).join(' · ')
    if(progress.textContent!==status) progress.textContent=status
    pause.hidden=!sem.enabled && sem.phase!=='installing'
    pause.textContent=sem.paused?t('mcp.resume'):t('mcp.pause')
    const fingerprint=JSON.stringify([s.enabled,s.listening,s.port,s.error,s.grants,s.groups])
    if(!force && fingerprint===rendered) return
    rendered=fingerprint
    connections.el.hidden=history.el.hidden=!s.grants.length
    index.el.hidden=!s.enabled
    listener.el.hidden=!s.grants.length && !s.enabled && !s.error
    port.disabled=s.listening
    if(s.port!==Number(port.value) && doc.activeElement!==port) port.value=String(s.port)
    listenText.textContent=s.error==='PORT_UNAVAILABLE'?t('mcp.portError'):s.listening?t('mcp.online')+' · '+endpoint(s.port):t('mcp.off')
    toggle.textContent=s.listening?t('mcp.stop'):s.enabled?t('mcp.retry'):t('mcp.start')
    const previous=[...groups].filter(([,box])=>box.checked).map(([id])=>id)
    groupArea.replaceChildren();groups.clear()
    if(s.groups.length) groupArea.append(make('span',t('mcp.groups')))
    for(const g of s.groups) {
      const {box,label}=checkbox(g.name,previous.includes(g.libraryID))
      groups.set(g.libraryID,box);groupArea.append(label)
    }
    connections.controls.replaceChildren()
    for(const g of s.grants) {
      const name=make('strong',g.client+' · '+g.id.slice(0,6))
      const stage=note((['authenticated','discovered','called'] as const).map(k=>t(`mcp.${k}`)+' '+(g.stages[k]?new Date(g.stages[k]).toLocaleTimeString():t('mcp.pending'))).join(' · '))
      const bar=actions()
      const change=async(action:'pause'|'resume'|'rotate'|'revoke')=>{
        const token=await api.change(g.id,action)
        edit()
        if(token) reveal(g.id,g.client,token)
        details.replaceChildren()
        refresh(true)
      }
      bar.dataset.mcpConnection=g.id
      const revoke=button(t('mcp.revoke'),()=>change('revoke'),'danger')
      revoke.dataset.mcpAction='revoke'
      bar.append(button(t('mcp.edit'),()=>edit(g)),button(t(g.paused?'mcp.resume':'mcp.pause'),()=>change(g.paused?'resume':'pause')),
        button(t('mcp.rotate'),()=>change('rotate')),button(t('mcp.history'),()=>showHistory(g)),
        revoke)
      connections.controls.append(name,note(t(g.full?'mcp.full':'mcp.read')+' · '+t('mcp.groups')+' '+g.groups.length),stage,bar)
    }
  }
  refresh(true)
  const unsubscribe=api.subscribe(()=>{
    details.replaceChildren()
    refresh(true)
  })
  const timer=win.setInterval(()=>{if(root.getClientRects().length) refresh()},1500)
  return ()=>{disposed=true;unsubscribe();win.clearInterval(timer);hideSecret();selectors.forEach(s=>s.destroy());root.replaceChildren()}
}
