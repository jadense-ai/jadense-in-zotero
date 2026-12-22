// Real CLI transports, isolated configuration and a synthetic loopback-only model.
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'

// Windows helpers can outlive a CLI and inherit one of its pipes. A finished
// synthetic client must not hold the smoke runner open through those handles.
function disposeClient(child) {
  if(child.exitCode===null && child.signalCode===null) child.kill()
  child.stdin.destroy()
  child.stdout.destroy()
  child.stderr.destroy()
}

const workflows=['citation-audit','evidence','latex','organize','reading','review'].map(s=>'jadense-'+s)
const stem=async()=>{
  const {version}=JSON.parse(await readFile('package.json','utf8'))
  return path.resolve('release/zotero/v'+version+'/jadense-mcp-v'+version)
}
async function installSkills(root) {
  const zip=await JSZip.loadAsync(await readFile(await stem()+'-skills.zip'))
  for(const name of workflows) {
    await mkdir(path.join(root,name),{recursive:true})
    await writeFile(path.join(root,name,'SKILL.md'),await zip.file(name+'/SKILL.md').async('nodebuffer'))
  }
}

async function bridge(dir,port,auth,ref,mode) {
  const extension=mode==='mcpb'
  let file=await stem()+'-stdio.mjs'
  if(extension) {
    const zip=await JSZip.loadAsync(await readFile(await stem()+'.mcpb'))
    const manifest=JSON.parse(await zip.file('manifest.json').async('text'))
    assert(manifest.user_config.token.sensitive)
    file=path.join(dir,'bridge.mjs')
    await writeFile(file,await zip.file(manifest.server.entry_point).async('nodebuffer'))
  }
  const opts=options(dir,mode==='bad-token'?'0'.repeat(64):auth.token)
  opts.env.JADENSE_MCP_PORT=String(port)
  const child=spawn(process.execPath,[file],opts)
  const closed=once(child,'close')
  let diagnostics=''
  child.stderr.on('data',s=>diagnostics+=s)
  const lines=createInterface({input:child.stdout})
  const ask=(id,method,params)=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')
  const replies=new Map()
  try {
    ask(1,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'fixture',version:'1'}})
    const unavailable=mode==='bad-token'||mode==='offline'
    if(!unavailable) {
      ask(undefined,'notifications/initialized',{})
      ask(2,'tools/list',{})
      ask(3,'tools/call',{name:'read_source',arguments:{ref,page:1}})
    }
    for await(const line of lines) {
      const reply=JSON.parse(line)
      replies.set(reply.id,reply)
      if(replies.size===(unavailable?1:3)) break
    }
    if(unavailable) assert.equal(replies.get(1)?.error?.code,mode==='offline'?-31002:-31001)
    else {
      assert(replies.get(1)?.result?.protocolVersion)
      assert(replies.get(2)?.result?.tools.some(t=>t.name==='read_source'))
      assert(replies.get(3)?.result?.structuredContent?.pages[0].paragraphs[0].evidenceId)
    }
    child.stdin.end()
    assert.equal((await closed)[0],0)
    assert(!diagnostics.includes(auth.token))
    console.log(mode+' transport and stdin shutdown passed')
  } finally {lines.close();disposeClient(child)}
}

function options(dir,token) {
  const env={HOME:dir,USERPROFILE:dir,CODEX_HOME:dir,CLAUDE_CONFIG_DIR:dir,JADENSE_MCP_TOKEN:token,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_TELEMETRY:'1',DISABLE_ERROR_REPORTING:'1',NO_PROXY:'127.0.0.1,localhost'}
  for(const key of ['PATH','SystemRoot','ComSpec','TEMP','TMP','PATHEXT','WINDIR','ProgramFiles']) if(process.env[key]) env[key]=process.env[key]
  return {env,cwd:dir,windowsHide:true,timeout:65000}
}

async function codex(dir,port,auth,ref) {
  const started=Date.now()
  await mkdir(dir,{recursive:true})
  await installSkills(path.join(dir,'.agents','skills'))
  await writeFile(path.join(dir,'config.toml'),'[mcp_servers.jadense]\nurl = "http://127.0.0.1:'+port+'/mcp"\nbearer_token_env_var = "JADENSE_MCP_TOKEN"\n')
  const child=spawn('codex',['app-server','--stdio'],options(dir,auth.token))
  child.stderr.resume()
  const waiting=new Map()
  let sequence=0
  const lines=createInterface({input:child.stdout}).on('line',line=>{
    const msg=JSON.parse(line)
    waiting.get(msg.id)?.(msg)
  })
  const send=msg=>child.stdin.write(JSON.stringify(msg)+'\n')
  const run=(method,params)=>new Promise((resolve,reject)=>{
    const id=++sequence
    const t=setTimeout(()=>reject(new Error('Codex timeout '+method)),25000)
    waiting.set(id,msg=>{
      clearTimeout(t)
      waiting.delete(id)
      if(msg.error) reject(new Error('Codex '+method+' '+msg.error.code+' '+String(msg.error.message).replaceAll(auth.token,'***').slice(0,150)))
      else resolve(msg.result)
    })
    send({id,method,params})
  })
  try {
    await run('initialize',{clientInfo:{name:'synthetic',version:'1'},capabilities:{experimentalApi:true}})
    send({method:'initialized'})
    const {thread}=await run('thread/start',{cwd:dir,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'})
    const found=await run('skills/list',{cwds:[dir],forceReload:true})
    assert(workflows.every(name=>found.data[0].skills.some(s=>s.name===name && s.enabled!==false)),'Codex skills')
    const {data}=await run('mcpServerStatus/list',{})
    assert(data.some(s=>s.name==='jadense' && s.tools.read_source),'Codex discovery')
    const invoke=(tool,args)=>run('mcpServer/tool/call',{threadId:thread.id,server:'jadense',tool,arguments:args})
    const call=async(tool,args)=>(await invoke(tool,args)).structuredContent
    assert((await call('get_context',{})).refs.some(r=>r.key===ref.key),'Codex selection')
    assert((await call('search_library',{query:'Synthetic randomized intervention'})).items.some(r=>r.ref.key===ref.key),'Codex search')
    console.log('Codex time to search (ms)',Date.now()-started)
    assert((await call('read_source',{ref,page:1}))?.pages?.[0]?.paragraphs?.[0]?.evidenceId,'Codex read')
    const {taskID}=await call('start_task',{name:'render_pdf_page',input:{ref,page:1}})
    let result
    do {
      await new Promise(resolve=>setTimeout(resolve,120))
      result=await invoke('get_task',{taskID})
    } while(result.structuredContent.state==='running' && Date.now()-started<45000)
    assert(result.content.some(c=>c.type==='image' && c.data.length>0),'Codex asynchronous image')
    const written=await call('create_note',{rows:[{parent:ref,text:'Codex fixture'}],idempotencyKey:'codex-note'})
    assert.equal(written.results[0].status,'applied')
    assert.equal((await call('undo_changes',{batchID:written.batchID,idempotencyKey:'codex-undo'})).batches[0].results[0].status,'undone')
    console.log('Codex app-server authenticated, discovered all skills, read, wrote and undid')
  } finally {lines.close();disposeClient(child)}
}
async function claude(dir,port,auth,ref) {
  const started=Date.now()
  await mkdir(dir,{recursive:true})
  await installSkills(path.join(dir,'skills'))
  let success=false, skills=false, sequence=0, searched=false
  const failures=new Set()
  const steps=[
    ['get_context',{},'contextId'],
    ['search_library',{query:'Synthetic randomized intervention'},'incompleteLibraries'],
    ['read_source',{ref,page:1},'evidenceId'],
    ['create_note',{rows:[{parent:ref,text:'Claude fixture'}],idempotencyKey:'claude-note',taskID:'claude-trial'},'applied'],
    ['undo_changes',{taskID:'claude-trial',idempotencyKey:'claude-undo'},'undone'],
  ].map(([name,input,marker])=>({name:'mcp__jadense__'+name,input,marker}))
  const server=createServer(async(req,res)=>{
    const chunks=[]
    for await(const part of req) chunks.push(part)
    if(!req.url.startsWith('/v1/messages')) {res.writeHead(404);res.end();return}
    const body=JSON.parse(Buffer.concat(chunks))
    const text=JSON.stringify(body)
    skills ||= workflows.every(n=>text.includes(n))
    const results=body.messages?.flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(c=>c.type==='tool_result'&&!c.is_error)??[]
    const next=steps.find(s=>!results.some(c=>JSON.stringify(c.content).includes(s.marker)))
    const last=body.messages.at(-1)?.content
    const latest=Array.isArray(last)?last.filter(c=>c.type==='tool_result').at(-1):undefined
    if(latest?.is_error) failures.add(latest.tool_use_id)
    if(next===steps[2] && !searched) {
      searched=true
      console.log('Claude Code time to search (ms)',Date.now()-started)
    }
    const seen=!next
    success ||= seen
    const ready=seen||body.tools?.some(t=>t.name===next.name)
    const wait=!ready && body.tools?.some(t=>t.name==='WaitForMcpServers')
    if(!ready&&!wait) await new Promise(resolve=>setTimeout(resolve,1500))
    const block=seen?{type:'text',text:'verified'}:{type:'tool_use',id:'toolu_'+(++sequence),name:wait?'WaitForMcpServers':next.name,input:wait?{}:next.input}
    const base={id:'msg_test',type:'message',role:'assistant',model:body.model,content:[],stop_reason:null,stop_sequence:null,usage:{input_tokens:100,output_tokens:1}}
    const stop_reason=seen?'end_turn':'tool_use'
    if(!body.stream){res.setHeader('content-type','application/json');res.end(JSON.stringify({...base,content:[block],stop_reason}));return}
    res.setHeader('content-type','text/event-stream')
    const event=(type,payload)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...payload})+'\n\n')
    event('message_start',{message:base})
    event('content_block_start',{index:0,content_block:seen?{type:'text',text:''}:{...block,input:{}}})
    event('content_block_delta',{index:0,delta:seen?{type:'text_delta',text:block.text}:{type:'input_json_delta',partial_json:JSON.stringify(block.input)}})
    event('content_block_stop',{index:0})
    event('message_delta',{delta:{stop_reason,stop_sequence:null},usage:{output_tokens:25}})
    event('message_stop',{})
    res.end()
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const file=path.join(dir,'fixture.json')
  await writeFile(file,JSON.stringify({mcpServers:{jadense:{type:'http',url:'http://127.0.0.1:'+port+'/mcp',headers:{Authorization:'Bearer $'+'{JADENSE_MCP_TOKEN}'}}}}))
  const opts=options(dir,auth.token)
  Object.assign(opts.env,{ANTHROPIC_API_KEY:'synthetic',ANTHROPIC_BASE_URL:'http://127.0.0.1:'+server.address().port,ENABLE_TOOL_SEARCH:'false'})
  const child=spawn('claude',['--setting-sources','user','--no-session-persistence','--strict-mcp-config','--mcp-config',file,'--allowedTools',...steps.map(s=>s.name),'WaitForMcpServers','--max-turns','10','--output-format','json','-p','Read the synthetic paper, create a fixture note and undo it.'],opts)
  child.stdin.end()
  child.stderr.resume()
  let out=''
  child.stdout.on('data',chunk=>out+=chunk)
  try {
    const [status]=await once(child,'exit')
    if(!success) throw new Error('Claude Code did not complete ('+status+') '+out.replaceAll(auth.token,'***').slice(0,200))
    assert(skills,'Claude Code skill discovery')
    console.log('Claude Code discovered all skills, read, wrote and undid with a synthetic model. Retried tool errors',failures.size)
  } finally {disposeClient(child);server.close();server.closeAllConnections()}
}
export async function verifyClients(profile,port) {
  const {auth,ref,claude:second}=JSON.parse(await readFile(path.join(profile,'mcp-test.json'),'utf8'))
  for(const mode of ['mcpb','stdio','bad-token']) await bridge(profile,port,auth,ref,mode)
  const closed=createServer()
  closed.listen(0,'127.0.0.1')
  await once(closed,'listening')
  const free=closed.address().port
  closed.close()
  await once(closed,'close')
  await bridge(profile,free,{token:'0'.repeat(64)},ref,'offline')
  const checks=await Promise.allSettled([codex(path.join(profile,'codex'),port,auth,ref),claude(path.join(profile,'claude'),port,second,ref)])
  for(const c of checks) if(c.status==='rejected') console.error(c.reason.message)
  assert(checks.every(c=>c.status==='fulfilled'),'MCP client test failed')
  await writeFile(path.join(profile,'clients-done'),'ok')
}
