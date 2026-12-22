#!/usr/bin/env node
// No dependencies, stdout is reserved for UTF-8 JSON-RPC.
import { request } from 'node:http'
import { StringDecoder } from 'node:string_decoder'

const token = process.env.JADENSE_MCP_TOKEN
const port = Number(process.env.JADENSE_MCP_PORT || 28767)
if (!/^[0-9a-f]{64}$/.test(token ?? '') || !Number.isInteger(port) || port < 1024 || port > 65535) {
  process.stderr.write('Jadense: set JADENSE_MCP_TOKEN and check JADENSE_MCP_PORT.\n')
  process.exit(1)
}
const active = new Set()
const write = value => process.stdout.write(JSON.stringify(value) + '\n')
function error(id, code, message) {
  if (id !== undefined) write({jsonrpc:'2.0', id, error:{code,message}})
}
function dispatch(line) {
  let rpc
  try { rpc = JSON.parse(line) } catch { error(null,-32700,'Invalid JSON'); return }
  if (!rpc || rpc.jsonrpc !== '2.0' || !/^[\w/.-]+$/.test(rpc.method) || typeof rpc.method !== 'string') {
    error(null,-32600,'Invalid request'); return
  }
  if (active.size >= 12) { error(rpc.id,-31000,'Too many outstanding requests'); return }
  const version = rpc.params?._meta?.['io.modelcontextprotocol/protocolVersion']
  const headers = {
    'Content-Type':'application/json', 'Content-Length':Buffer.byteLength(line),
    Accept:'application/json, text/event-stream', Authorization:'Bearer ' + token,
  }
  if (version !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(version)) { error(rpc.id,-32602,'Invalid version'); return }
    headers['MCP-Protocol-Version']=version
    headers['Mcp-Method']=rpc.method
    if (rpc.method==='tools/call' && /^[A-Za-z0-9_.-]{1,128}$/.test(rpc.params.name)) headers['Mcp-Name']=rpc.params.name
  }
  const req = request({host:'127.0.0.1',path:'/mcp',port,method:'POST',headers,agent:false}, res=>{
    const chunks=[]
    let size=0
    res.on('data',chunk=>{
      if ((size+=chunk.length)>20*1024*1024) req.destroy(new Error('Limit'))
      else chunks.push(chunk)
    })
    res.on('error', failed)
    res.on('end',()=>{
      if (!active.delete(req) || rpc.id===undefined) return
      try {
        const reply=JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (reply.id!==rpc.id || reply.jsonrpc!=='2.0') throw new Error('Invalid reply')
        write(reply)
      } catch {
        error(rpc.id,-31001,[401,403].includes(res.statusCode)?'Check the Jadense connection grant and token.':'Jadense HTTP '+res.statusCode)
      }
    })
  })
  active.add(req)
  function failed() {
    if (active.delete(req)) error(rpc.id,-31002,'Open Zotero and check the Jadense MCP listener and port. Check receipts before retrying.')
  }
  req.on('error',failed)
  req.setTimeout(123000,()=>req.destroy(new Error('Timeout')))
  req.end(line)
}
const decoder=new StringDecoder('utf8')
let pending=''
process.stdin.on('data',chunk=>{
  pending+=decoder.write(chunk)
  let index
  while ((index=pending.indexOf('\n'))>=0) {
    const line=pending.slice(0,index).trim()
    pending=pending.slice(index+1)
    if (line && Buffer.byteLength(line)<=2*1024*1024) dispatch(line)
    else if (line) error(null,-32600,'Request too large')
  }
  if (pending.length>2*1024*1024) process.exit(1)
})
function stop() {
  for (const req of active) req.destroy()
  active.clear()
}
process.stdin.on('end',stop)
process.on('SIGTERM',()=>{stop();process.exit(0)})
process.stdout.on('error',()=>process.exit(1))
