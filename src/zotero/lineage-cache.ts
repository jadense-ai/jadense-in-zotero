import type { OpenAlexProfileCache } from "../lineage/openalex"
import type { ZoteroLike } from "./runtime"

const rootName = "jadense-lineage"
const cacheDir = "cache"
const fileName = "openalex-v1.json"
const maximumBytes = 50 * 1024 * 1024

type CacheIO = {
  read(path: string, options: { offset: number; maxBytes: number }): Promise<Uint8Array>
  writeUTF8(path: string, text: string, options: { tmpPath: string }): Promise<unknown>
  makeDirectory(path: string, options: { ignoreExisting: boolean }): Promise<unknown>
  remove(path: string, options: { ignoreAbsent: boolean }): Promise<unknown>
}
type PathUtils = { profileDir: string; join(...parts: string[]): string }
type Platform = { IOUtils?: CacheIO; PathUtils?: PathUtils }
type Host = Pick<ZoteroLike, "getMainWindow">

const pending = new WeakMap<Host, Promise<unknown>>()
function queue<T>(host: Host, action: () => Promise<T>): Promise<T> {
  const result = (pending.get(host) ?? Promise.resolve()).then(action)
  pending.set(host, result.catch(() => undefined))
  return result
}

function platform(host: Host, injected?: Platform) {
  const global = (injected ?? globalThis) as Platform
  const win = injected ? undefined : host.getMainWindow?.() as Platform | undefined
  const io = global.IOUtils ?? win?.IOUtils
  const paths = global.PathUtils ?? win?.PathUtils
  if (!io || !paths?.profileDir) return undefined
  const root = paths.join(paths.profileDir, rootName)
  const dir = paths.join(root, cacheDir)
  const file = paths.join(dir, fileName)
  return { io, root, dir, file, tmpPath: file + ".tmp" }
}

/** The cache only touches fixed, local profile paths. No I/O until an authorized lookup actually uses it. */
export function createLineageProfileCache(host: Host, isAllowed: () => boolean,
  injected?: Platform): OpenAlexProfileCache & { clear(): Promise<void> } {
  return {
    read(maxBytes) {
      return queue(host, async () => {
        if (!isAllowed() || !Number.isFinite(maxBytes) || maxBytes <= 0) return undefined
        const target = platform(host, injected)
        if (!target) return undefined
        const limit = Math.min(Math.floor(maxBytes), maximumBytes)
        try {
          const bytes = await target.io.read(target.file, { offset: 0, maxBytes: limit + 1 })
          if (!isAllowed() || bytes.byteLength > limit) return undefined
          return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
        } catch { return undefined }
      })
    },
    writeAtomic(contents) {
      return queue(host, async () => {
        if (!isAllowed() || contents.length > maximumBytes || new TextEncoder().encode(contents).byteLength > maximumBytes) return
        const target = platform(host, injected)
        if (!target) return
        await target.io.makeDirectory(target.root, { ignoreExisting: true })
        if (!isAllowed()) return
        await target.io.makeDirectory(target.dir, { ignoreExisting: true })
        if (!isAllowed()) return
        await target.io.writeUTF8(target.file, contents, { tmpPath: target.tmpPath })
      })
    },
    clear() {
      return queue(host, async () => {
        const target = platform(host, injected)
        if (!target) throw new Error("LINEAGE_CACHE_UNAVAILABLE")
        try {
          await target.io.remove(target.file, { ignoreAbsent: true })
          await target.io.remove(target.tmpPath, { ignoreAbsent: true })
        } catch {
          throw new Error("LINEAGE_CACHE_CLEAR_FAILED")
        }
      })
    },
  }
}
