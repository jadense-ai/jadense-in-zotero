/** 平面 profile 缓存的保留与显式清理；不跟随链接，不递归删除，也不接收外部路径。 */
export type CachePlatform = {
  IOUtils?: {
    getChildren?(directory: string): Promise<string[]>
    stat?(path: string, options: { followSymlinks: boolean }): Promise<{ type: string; size: number; lastModified: number }>
    remove?(path: string, options?: { ignoreAbsent: boolean }): Promise<unknown>
  }
  PathUtils?: { profileDir: string; join(...parts: string[]): string; filename?(path: string): string }
}
export const CACHE_RETENTION = { ageMs: 30 * 86400_000, files: 5000, bytes: 512 * 1024 ** 2 } as const
const patterns = {
  'jadense-cloud-ocr': /^[a-f\d]{64}(?:-\d+)?\.json$/u,
  'jadense-pdf-outlines': /^[1-9]\d*-[a-z\d]{8}-[a-f\d]{64}\.json$/iu,
}
export type CacheDirectory = keyof typeof patterns
const queues = new Map<CacheDirectory, Promise<void>>()
const lastPruned = new Map<CacheDirectory, number>()

export function cleanLocalCache(directory: CacheDirectory, platform = globalThis as CachePlatform, clear = false) {
  const operation = (queues.get(directory) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const io = platform.IOUtils, paths = platform.PathUtils
    if (!io?.getChildren || !io.stat || !io.remove || !paths?.profileDir) return
    if (!clear && Date.now() - (lastPruned.get(directory) ?? 0) < 3600_000) return
    const root = paths.join(paths.profileDir, directory)
    const entries: Array<{ path: string; modified: number; bytes: number }> = []
    let children: string[]
    try {
      if ((await io.stat(root, { followSymlinks: false })).type !== 'directory') throw new Error('Invalid cache directory')
      children = await io.getChildren(root)
    }
    catch (error) {
      if (['NotFoundError', 'ENOENT'].includes((error as { name?: string; code?: string }).name ?? '') || (error as { code?: string }).code === 'ENOENT') return
      throw error
    }
    for (const child of children) {
      const name = paths.filename?.(child) ?? child.split(/[\\/]/u).at(-1)!
      if (!patterns[directory].test(name) || paths.join(root, name) !== child) continue
      const info = await io.stat(child, { followSymlinks: false })
      if (info.type !== 'regular' || !Number.isFinite(info.lastModified) || !Number.isFinite(info.size)) continue
      entries.push({ path: child, modified: info.lastModified, bytes: info.size })
    }
    entries.sort((a, b) => b.modified - a.modified)
    let count = 0, bytes = 0
    for (const entry of entries) {
      count++; bytes += entry.bytes
      if (clear || entry.modified < Date.now() - CACHE_RETENTION.ageMs || count > CACHE_RETENTION.files || bytes > CACHE_RETENTION.bytes) await io.remove(entry.path, { ignoreAbsent: true })
    }
    lastPruned.set(directory, Date.now())
  })
  queues.set(directory, operation)
  return operation
}
