import { assertZoteroAttachmentSize } from '@/zotero/sync-limits'
import { ItemManagementHost } from '@/zotero/item-management/host'
import type { Context, Ref } from '../types'
import { downloadPDF } from '../services/download'
import { canonicalDOI } from './metadata'
import { canWrite, native, readItem, type Item } from './native'
import { requireWrite, same } from './schema'

type Stat = {size:number;type:string;lastModified:number;creationTime?:number}
type Platform = {
  IOUtils: {
    computeHexDigest(path:string, method:'sha256'):Promise<string>
    stat(path:string):Promise<Stat>
    exists(path:string):Promise<boolean>
    getChildren(path:string):Promise<string[]>
    remove(path:string,options:{recursive:false;ignoreAbsent:false}):Promise<void>
    read(path:string, options:{maxBytes:number}):Promise<Uint8Array>
    makeDirectory(path:string, options:{ignoreExisting:false}):Promise<void>
    copy(from:string,to:string,options:{noOverwrite:true}):Promise<void>
  }
  PathUtils:{join(...parts:string[]):string}
}
function platform(ctx:Context) {
  const global = globalThis as unknown as Platform
  const win = ctx.zotero.getMainWindow?.() as unknown as Platform | undefined
  const io = global.IOUtils ?? win?.IOUtils, paths = global.PathUtils ?? win?.PathUtils
  requireWrite(io && paths, 'FILE_UNAVAILABLE')
  return {io, paths}
}
async function digest(ctx: Context, path: string, forImport = false) {
  ctx.check()
  const {io} = platform(ctx)
  const info = await io.stat(path)
  requireWrite(info.type === 'regular' && info.size > 4 && !native(ctx).File.pathToFile(path).isSymlink(), 'FILE_UNAVAILABLE')
  assertZoteroAttachmentSize(info.size)
  if (forImport) {
    const bytes = await io.read(path, {maxBytes:5})
    requireWrite(String.fromCharCode(...bytes) === '%PDF-', 'NOT_PDF')
  }
  const value = await io.computeHexDigest(path,'sha256')
  ctx.check()
  requireWrite(/^[a-f0-9]{64}$/i.test(value), 'FILE_UNAVAILABLE')
  return value
}
export async function checkPDF(ctx: Context, file: Item, expected: string) {
  ctx.check(file.libraryID)
  const path = await file.getFilePathAsync()
  requireWrite(path && file.isPDFAttachment() && await digest(ctx,path) === expected, 'PDF_VERSION_CHANGED')
}
export type Copy = { parent: Ref; source?: Ref; doi?: string; hash: string; owned?:{file?:Stat} }

export async function acquirePDF(ctx: Context, parent: Item, source: Ref | undefined, operationID: string) {
  canWrite(ctx, parent.libraryID, true)
  requireWrite(parent.isRegularItem(), 'EXPECTED_DOCUMENT')
  if (source) {
    requireWrite(source.libraryID === parent.libraryID, 'CROSS_LIBRARY')
    const file = await readItem(ctx, source, true)
    requireWrite(file.isPDFAttachment() && file.isStoredFileAttachment(), 'EXPECTED_STORED_PDF')
    const path = await file.getFilePathAsync()
    requireWrite(path, 'FILE_UNAVAILABLE')
    return {path, doi:undefined, cleanup:async () => {}}
  }
  const doi = canonicalDOI(String(parent.getField('DOI') || ''))
  ctx.check(parent.libraryID)
  return { ...await downloadPDF(ctx, doi, operationID), doi }
}

export async function planCopy(ctx:Context, parent:Ref, source:Ref|undefined, path:string, doi?:string): Promise<Copy> {
  canWrite(ctx,parent.libraryID,true)
  return {parent,source,doi,hash:await digest(ctx,path,true)}
}
export async function duplicateFile(ctx: Context, parent:Item, hash:string) {
  for (const id of parent.getAttachments()) {
    ctx.check(parent.libraryID)
    const child = native(ctx).Items.get(id)
    if (!child || child.deleted || child.libraryID !== parent.libraryID || !child.isPDFAttachment()) continue
    const path = await child.getFilePathAsync()
    if (path && await digest(ctx,path) === hash) return {libraryID:child.libraryID,key:child.key}
  }
}

/** Recompute the only legal destination from the native storage key. No paths in the journal. */
function location(ctx:Context,ref:Ref) {
  const {io,paths} = platform(ctx)
  const directory = native(ctx).Attachments.getStorageDirectoryByLibraryAndKey(ref.libraryID,ref.key).path
  const destination = paths.join(directory,'document.pdf')
  return {io,directory,destination}
}
function stamp({size,type,lastModified,creationTime}:Stat):Stat {
  requireWrite(type==='regular' && Number.isFinite(lastModified) && size>4,'FILE_UNAVAILABLE')
  return {size,type,lastModified,creationTime}
}

/** Do not use createDirectoryForItem(): it can remove a pre-existing directory. */
export async function copyFile(ctx: Context, ref: Ref, spec: Copy, path: string, record:()=>Promise<void>) {
  canWrite(ctx,ref.libraryID,true)
  const {io,directory,destination}=location(ctx,ref)
  ctx.check(ref.libraryID)
  await io.makeDirectory(directory,{ignoreExisting:false})
  spec.owned={}
  ctx.check(ref.libraryID)
  await io.copy(path,destination,{noOverwrite:true})
  spec.owned.file=stamp(await io.stat(destination))
  await record()
  ctx.check(ref.libraryID)
  requireWrite(await digest(ctx,destination,true) === spec.hash, 'PDF_VERSION_CHANGED')
  return destination
}

/** On failure release only our own uncommitted copy, never an existing or replaced file.
 * The native transaction excludes a concurrent registration of this key during cleanup.
 * A cancelled context can release its own temporary copy but cannot read other items. */
export async function releaseCopy(ctx:Context,ref:Ref,spec:Copy):Promise<'released'|'registered'|'review'> {
  try {
    const {io,directory,destination}=location(ctx,ref)
    return await new ItemManagementHost(ctx.zotero).transaction(async()=>{
      const host=native(ctx)
      const count=await host.DB.valueQueryAsync('SELECT COUNT(*) FROM items WHERE libraryID=? AND key=?',[ref.libraryID,ref.key])
      if (count===1) return 'registered'
      if (count!==0) return 'review'
      if (!await io.exists(directory)) return 'released'
      if (!spec.owned || host.File.pathToFile(directory).isSymlink()) return 'review'
      const children=await io.getChildren(directory)
      if (children.length) {
        if (children.length!==1 || children[0]!==destination || !spec.owned.file) return 'review'
        const unchanged=async()=>!host.File.pathToFile(directory).isSymlink() && !host.File.pathToFile(destination).isSymlink() &&
          same(stamp(await io.stat(destination)),spec.owned?.file)
        if (!await unchanged() || await io.computeHexDigest(destination,'sha256')!==spec.hash || !await unchanged()) return 'review'
        await io.remove(destination,{recursive:false,ignoreAbsent:false})
      }
      if (host.File.pathToFile(directory).isSymlink() || (await io.getChildren(directory)).length) return 'review'
      await io.remove(directory,{recursive:false,ignoreAbsent:false})
      return 'released'
    })
  } catch {
    return 'review'
  }
}
