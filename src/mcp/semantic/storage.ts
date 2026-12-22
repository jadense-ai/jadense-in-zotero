import { McpError, type Context } from '../types'
import { reserveDisk, sha256 } from './model'
import type { Fragment, Sheet } from './ranking'

type StoredRow = Omit<Fragment,'vector'> & { vector?: string }
type Stored = Omit<Sheet,'rows'> & { rows: StoredRow[] }
type RecordData = { checksum:string; value:Stored }
const MB = 1024 * 1024
const overhead = JSON.stringify({checksum:'0'.repeat(64),value:null}).length - 'null'.length
const sizeOf = (encoded:string) => overhead + new TextEncoder().encode(encoded).length

/** One atomic SQLite record per item or attachment. Broken records are rebuilt from the local source. */
export class Shards {
  private total = 0
  private untilCheck = 0
  constructor(private ctx: Context, readonly prefix: string, private dimensions: number, private limitMB: number,
    private bytes = new Map<string,number>()) {
    // Old models and revoked groups also occupy disk. Only read their lengths, never their contents.
    for (const size of bytes.values()) this.total += size
  }

  private update(key:string, bytes:number) {
    this.total += bytes - (this.bytes.get(key) ?? 0)
    this.bytes.set(key,bytes)
  }
  get usedMB() { return Math.ceil(this.total / MB) }

  async read(libraryID:number, suffix:string): Promise<Sheet | undefined> {
    const key = this.prefix + suffix
    this.ctx.check(libraryID)
    try {
      const record = await this.ctx.store.get<RecordData>(key)
      if (!record) return
      const {checksum,value} = record
      const encoded = JSON.stringify(value)
      if (checksum !== await sha256(this.ctx.zotero, key+'\n'+encoded)) return
      const rows = value.rows.map(({vector,...fields}) => {
        if (!vector) return fields
        const raw = (this.ctx.zotero.getMainWindow?.() ?? globalThis).atob(vector)
        if (raw.length !== this.dimensions) throw new Error('MODEL_CHANGED')
        return {...fields,vector:Int8Array.from(raw, v => v.charCodeAt(0))}
      })
      if (!this.bytes.has(key)) this.update(key, sizeOf(encoded))
      return {...value,rows}
    } catch { return undefined }
    finally { this.ctx.check(libraryID) }
  }

  async write(libraryID:number, suffix:string, sheet:Sheet) {
    const key = this.prefix + suffix
    this.ctx.check(libraryID)
    const realm = this.ctx.zotero.getMainWindow?.() ?? globalThis
    const rows = sheet.rows.map(({vector,...fields}) => ({
      ...fields, vector:vector && realm.btoa(String.fromCharCode(...new Uint8Array(vector.buffer,vector.byteOffset,vector.length))),
    }))
    const value = {...sheet,rows}
    const encoded = JSON.stringify(value)
    const bytes = sizeOf(encoded)
    if (this.total + bytes - (this.bytes.get(key) ?? 0) > this.limitMB * MB) throw new McpError('INDEX_LIMIT')
    this.untilCheck -= bytes
    if (this.untilCheck <= 0) {
      reserveDisk(Math.max(8*MB,bytes*3))
      this.untilCheck = 2*MB
    }
    const checksum = await sha256(this.ctx.zotero, key+'\n'+encoded)
    this.ctx.check(libraryID)
    try { await this.ctx.store.set<RecordData>(key,{checksum,value}) }
    catch { throw new McpError('INDEX_STORAGE') }
    this.update(key,bytes)
    this.ctx.check(libraryID)
  }
}
