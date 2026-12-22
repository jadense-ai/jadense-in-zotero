import type { ZoteroLike } from '@/zotero/runtime'

export type Request = { headers: Record<string, string>; body: string }
export type Reply = { status: number; json?: unknown; valid?: () => boolean }
export type Handler = (request: Request) => Promise<Reply>
const maxBody = 2 * 1024 * 1024
const maxHeaders = 16 * 1024

// One bounded request at a time. Gecko's general-purpose httpd buffers the
// entire body before calling path handlers, so bound it at the socket instead.
export class HttpReader {
  private bytes = ''
  private headers?: Record<string, string>
  private length = 0
  private chunks?: string[]
  private chunkSize?: number
  private chunkBytes=0
  constructor(private port: number) {}
  feed(part: string): Request | Reply | undefined {
    this.bytes += part
    if (!this.headers) {
      const stop = this.bytes.indexOf('\r\n\r\n')
      if ((stop < 0 ? this.bytes.length : stop) > maxHeaders) return { status: 431 }
      if (stop < 0) return
      const [line, ...fields] = this.bytes.slice(0, stop).split('\r\n')
      const headers: Record<string, string> = Object.create(null)
      for (const field of fields) {
        const match = /^([a-zA-Z0-9!#$%&'*+.^_\x60|~-]+):[ \t]*([\t\x20-\x7e]*)$/.exec(field)
        if (!match || match[1].toLowerCase() in headers) return { status: 400 }
        headers[match[1].toLowerCase()] = match[2].trim()
      }
      if (headers.host !== '127.0.0.1:' + this.port || ('origin' in headers && headers.origin !== 'http://' + headers.host)) return { status: 403 }
      if (!/^[A-Z]+ \/mcp HTTP\/1\.[01]$/.test(line)) return { status: 404 }
      if (!line.startsWith('POST ')) return { status: 405 }
      if (!/^Bearer [a-f0-9]{64}$/i.test(headers.authorization ?? '')) return { status: 401 }
      if (headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return { status: 415 }
      if ('content-encoding' in headers) return { status:400 }
      if ('transfer-encoding' in headers) {
        if(headers['transfer-encoding'].toLowerCase()!=='chunked' || 'content-length' in headers) return {status:400}
        this.chunks=[]
      } else {
        if (!/^\d+$/.test(headers['content-length'])) return {status:400}
        this.length = Number(headers['content-length'])
      }
      if (this.length > maxBody) return { status: 413 }
      this.headers = headers
      this.bytes = this.bytes.slice(stop + 4)
    }
    if(this.chunks) {
      while(true) {
        if(this.chunkSize===undefined) {
          const end=this.bytes.indexOf('\r\n')
          if(end<0) return this.bytes.length>10?{status:400}:undefined
          const size=this.bytes.slice(0,end)
          if(!/^[a-f0-9]{1,8}$/i.test(size)) return {status:400}
          this.chunkSize=Number.parseInt(size,16)
          this.bytes=this.bytes.slice(end+2)
          this.chunkBytes+=this.chunkSize
          if(this.chunkBytes>maxBody || this.chunks.length>8192) return {status:413}
        }
        if(this.bytes.length<this.chunkSize+2) return
        if(this.bytes.slice(this.chunkSize,this.chunkSize+2)!=='\r\n') return {status:400}
        if(!this.chunkSize) {
          if(this.bytes.length!==2) return {status:400}
          this.bytes=this.chunks.join('')
          this.length=this.chunkBytes
          break
        }
        this.chunks.push(this.bytes.slice(0,this.chunkSize))
        this.bytes=this.bytes.slice(this.chunkSize+2)
        this.chunkSize=undefined
      }
    }
    if (this.bytes.length > this.length) return { status: 400 }
    if (this.bytes.length < this.length) return
    try {
      const body = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(this.bytes, c => c.charCodeAt(0)))
      return { headers: this.headers, body }
    } catch { return { status: 400 } }
  }
}

interface Input {
  available(): number
  asyncWait(callback: {onInputStreamReady(): void}, flags: number, count: number, thread: unknown): void
}
interface Output {
  streamStatus():void
  asyncWait(callback: {onOutputStreamReady(): void}, flags: number, count: number, thread: unknown): void
  write(raw: string, n: number): number
  close(): void
}
type Transport = {
  openInputStream(flags: number, size: number, count: number): { QueryInterface(type: unknown): Input }
  openOutputStream(flags: number, size: number, count: number): { QueryInterface(type: unknown): Output }
  close(reason: number): void
}
type Socket = {
  initSpecialConnection(port: number, flags: number, backlog: number): void
  asyncListen(callback: { onSocketAccepted(socket: Socket, transport: Transport): void; onStopListening(): void }): void
  close(): void
}
type Platform = {
  Components: { classes: Record<string, {createInstance(type: unknown): unknown}>; interfaces: Record<string, unknown>; results:Record<string,number> }
  Services: {tm: {mainThread: unknown}}
}
// On Windows nsIServerSocket enables address reuse, so a second bind can
// succeed while another process still owns the port. Probe without sending
// an HTTP request, a credential, or any bytes to that process.
export async function portOccupied(host:ZoteroLike,port:number) {
  const win=host.getMainWindow?.() as unknown as Platform
  const root=globalThis as unknown as Platform
  const {classes,interfaces,results}=root.Components??win.Components
  const service=classes['@mozilla.org/network/socket-transport-service;1'] as unknown as {
    getService(type:unknown):{createTransport(types:string[],host:string,port:number,proxy:null,dns:null):Transport}
  }
  const probe=service.getService(interfaces.nsISocketTransportService).createTransport([],'127.0.0.1',port,null,null)
  try {
    const output=probe.openOutputStream(2,0,0).QueryInterface(interfaces.nsIAsyncOutputStream)
    return await new Promise<boolean>(resolve=>{
      const timeout=setTimeout(()=>resolve(true),5000)
      output.asyncWait({onOutputStreamReady(){
        clearTimeout(timeout)
        try {
          output.streamStatus()
          resolve(true)
        } catch(error) {
          const status=(error as {result?:number}).result
          resolve(typeof status!=='number' || status!==results.NS_ERROR_CONNECTION_REFUSED)
        }
      }},0,0,(root.Services??win.Services).tm.mainThread)
    })
  } finally { probe.close(0) }
}
function serialize({status, json}: Reply,keep=false): string {
  const data = json === undefined ? '' : JSON.stringify(json)
  if (data.length > 16 * 1024 * 1024) return serialize({status: 413},keep)
  const bytes = new TextEncoder().encode(data)
  if(bytes.length>16*1024*1024) return serialize({status:413},keep)
  const extra = status === 401 ? 'WWW-Authenticate: Bearer realm="Jadense"\r\n' : status === 405 ? 'Allow: POST\r\n' : ''
  let raw = 'HTTP/1.1 ' + status + (status < 300 ? ' OK' : ' Error') + '\r\nConnection: '+(keep?'keep-alive':'close')+'\r\nCache-Control: no-store\r\nContent-Type: application/json\r\nX-Content-Type-Options: nosniff\r\n' + extra + 'Content-Length: ' + bytes.length + '\r\n\r\n'
  for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return raw
}
export function listen(host: ZoteroLike, port: number, handle: Handler) {
  const win = host.getMainWindow?.() as unknown as Platform
  const root = globalThis as unknown as Platform
  const { classes, interfaces } = root.Components ?? win.Components
  const thread = (root.Services ?? win.Services).tm.mainThread
  const create = <T>(contract: string, type: string) => classes['@mozilla.org/' + contract + ';1'].createInstance(interfaces[type]) as T
  const server = create<Socket>('network/server-socket', 'nsIServerSocket')
  const pending = new Set<() => void>()
  let closed = false
  server.initSpecialConnection(port, 1 | 2, 24) // LoopbackOnly | KeepWhenOffline
  server.asyncListen({
    onStopListening() {},
    onSocketAccepted(_, transport) {
      if (closed || pending.size >= 24) { transport.close(0); return }
      let reader = new HttpReader(port)
      let count=0
      let timer = setTimeout(drop, 8000)
      function drop() {
        clearTimeout(timer)
        if (pending.delete(drop)) transport.close(0)
      }
      pending.add(drop)
      try {
        const input = transport.openInputStream(0, 0, 0).QueryInterface(interfaces.nsIAsyncInputStream)
        const output = transport.openOutputStream(0, 0, 0).QueryInterface(interfaces.nsIAsyncOutputStream)
        const binary = create<{setInputStream(stream: Input): void; readBytes(n: number): string}>('binaryinputstream', 'nsIBinaryInputStream')
        binary.setInputStream(input)
        function send(reply: Reply,keep=false) {
          if (!pending.has(drop)) return
          const raw = serialize(reply,keep)
          let offset = 0
          const writer = { onOutputStreamReady() {
            try {
              if (!pending.has(drop) || reply.valid?.() === false) { drop(); return }
              const chunk = raw.slice(offset, offset + 16384)
              offset += output.write(chunk, chunk.length)
              if (offset < raw.length) output.asyncWait(writer, 0, 0, thread)
              else if(keep) {
                clearTimeout(timer)
                timer=setTimeout(drop,8000)
                reader=new HttpReader(port)
                input.asyncWait(receiver,0,0,thread)
              } else { output.close(); clearTimeout(timer); pending.delete(drop) }
            } catch { drop() }
          } }
          output.asyncWait(writer, 0, 0, thread)
        }
        const receiver = { onInputStreamReady() {
          try {
            if (!pending.has(drop)) return
            const n = Math.min(input.available(), 65536)
            if (!n) { drop(); return }
            const request = reader.feed(binary.readBytes(n))
            if (!request) { input.asyncWait(receiver, 0, 0, thread); return }
            clearTimeout(timer)
            timer = setTimeout(drop, 125000)
            if ('status' in request) send(request)
            else {
              const keep=request.headers.connection?.toLowerCase()==='keep-alive' && ++count<32 && pending.size<16
              void handle(request).then(reply=>send(reply,keep && reply.status<400), () => send({ status: 500 })).catch(drop)
            }
          } catch { drop() }
        } }
        input.asyncWait(receiver, 0, 0, thread)
      } catch { drop() }
    },
  })
  return () => {
    closed = true
    server.close()
    for (const close of pending) close()
  }
}
