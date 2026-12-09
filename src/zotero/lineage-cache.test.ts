import { expect, it, vi } from "vitest"
import { createLineageProfileCache } from "./lineage-cache"

const file = "/synthetic-profile/jadense-lineage/cache/openalex-v1.json"
function fixture() {
  const disk = new Map<string, Uint8Array>()
  const io = {
    read: vi.fn(async (path: string, options: { offset: number; maxBytes: number }) => {
      const data = disk.get(path)
      if (!data) throw new Error("missing")
      return data.slice(options.offset, options.offset + options.maxBytes)
    }),
    makeDirectory: vi.fn(async () => {}),
    writeUTF8: vi.fn(async (path: string, contents: string, _options: { tmpPath: string }) => {
      disk.set(path, new TextEncoder().encode(contents))
    }),
    remove: vi.fn(async (path: string) => { disk.delete(path) }),
  }
  return { disk, io, platform: { IOUtils: io, PathUtils: { profileDir: "/synthetic-profile", join: (...parts: string[]) => parts.join("/") } } }
}

it("performs no lookup or directory creation until explicit consent", async () => {
  let allowed = false
  const { io, platform } = fixture()
  const cache = createLineageProfileCache({}, () => allowed, platform)
  expect(await cache.read(50)).toBeUndefined()
  await cache.writeAtomic("[]")
  expect(io.read).not.toHaveBeenCalled()
  expect(io.makeDirectory).not.toHaveBeenCalled()
  expect(io.writeUTF8).not.toHaveBeenCalled()
  allowed = true
  await cache.writeAtomic("[]")
  expect(io.writeUTF8).toHaveBeenCalledWith(file, "[]", { tmpPath: file + ".tmp" })
  expect(await cache.read(50)).toBe("[]")
})

it("reads at most one extra byte to detect oversized or corrupt UTF-8 caches", async () => {
  const { io, disk, platform } = fixture()
  const cache = createLineageProfileCache({}, () => true, platform)
  disk.set(file, new TextEncoder().encode("中文"))
  expect(await cache.read(5)).toBeUndefined()
  expect(io.read).toHaveBeenCalledWith(file, { offset: 0, maxBytes: 6 })
  expect(await cache.read(6)).toBe("中文")
  disk.set(file, Uint8Array.from([0xff]))
  expect(await cache.read(5)).toBeUndefined()
})

it("stops writes if consent is withdrawn while disk I/O was pending", async () => {
  let allowed = true
  const { io, platform } = fixture()
  io.makeDirectory.mockImplementationOnce(async () => { allowed = false })
  const cache = createLineageProfileCache({}, () => allowed, platform)
  await cache.writeAtomic("[]")
  expect(io.writeUTF8).not.toHaveBeenCalled()
})

it("serializes clear behind writes and removes only its two fixed files even while offline", async () => {
  let allowed = true
  const host = {}
  const { disk, io, platform } = fixture()
  const unrelated = "/synthetic-profile/jadense-lineage/keep.txt"
  disk.set(unrelated, new Uint8Array([1]))
  const first = createLineageProfileCache(host, () => allowed, platform)
  const second = createLineageProfileCache(host, () => allowed, platform)
  await first.writeAtomic("[]")
  disk.set(file + ".tmp", new Uint8Array([1]))
  allowed = false
  await second.clear()
  expect(io.remove.mock.calls).toEqual([[file, { ignoreAbsent: true }], [file + ".tmp", { ignoreAbsent: true }]])
  expect([...disk.keys()]).toEqual([unrelated])
})
