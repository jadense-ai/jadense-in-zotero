export type OpenAlexProfileCache = {
  /** Private profile only. Read at most maxBytes; return undefined for missing/oversized files. */
  read(maxBytes: number): Promise<string | undefined>
  /** Atomically replace a cache file owned by this profile. */
  writeAtomic(contents: string): Promise<void>
}

const maxBytes = 50 * 1024 * 1024
const recordTTL = 14 * 24 * 60 * 60 * 1000
const citationsTTL = 3 * 24 * 60 * 60 * 1000

type Entry = { expires: number; json: string }
const cacheKey = /^(?:work:W[1-9]\d{0,19}|doi:10\.\d{4,9}\/[^\s]{1,450}|citing:W[1-9]\d{0,19}:(?:[1-9]\d{0,2}))$/u

/** Bounded provider metadata only. Never accepts auth values, user titles, or local item identifiers as keys. */
export class OpenAlexCache {
  private readonly entries = new Map<string, Entry>()
  private bytes = 0
  private loading?: Promise<void>
  private tail = Promise.resolve()

  constructor(private readonly profile?: OpenAlexProfileCache, private readonly now = Date.now) {}

  async get(key: string): Promise<unknown> {
    await this.load()
    const entry = this.entries.get(key)
    if (!entry) return undefined
    this.remove(key)
    if (entry.expires <= this.now()) return undefined
    this.remember(key, entry)
    return JSON.parse(entry.json) as unknown
  }

  async set(entries: Array<[string, unknown]>): Promise<void> {
    if (!entries.length) return
    await this.load()
    for (const [key, value] of entries) {
      if (!cacheKey.test(key)) continue
      const json = JSON.stringify(value)
      if (json === undefined) continue
      this.remove(key)
      this.remember(key, {
        expires: this.now() + (key.startsWith("citing:") ? citationsTTL : recordTTL),
        json,
      })
    }
    if (!this.profile) return
    const profile = this.profile
    const save = async () => {
      const now = this.now()
      for (const [key, entry] of this.entries) if (entry.expires <= now) this.remove(key)
      // Accounting uses four bytes/code point plus envelope overhead; serialization stays below the cap.
      await profile.writeAtomic(JSON.stringify([...this.entries]))
    }
    this.tail = this.tail.then(save).catch(() => { /* cache I/O is best-effort */ })
    await this.tail
  }

  private load(): Promise<void> {
    const profile = this.profile
    if (!profile) return Promise.resolve()
    return this.loading ??= (async () => {
      const raw = await profile.read(maxBytes)
      if (!raw || raw.length > maxBytes) return
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return
      const now = this.now()
      for (const item of parsed) {
        if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || !cacheKey.test(item[0])) continue
        const entry: unknown = item[1]
        if (typeof entry !== "object" || entry === null || !("expires" in entry) || !("json" in entry)
          || typeof entry.expires !== "number" || !Number.isFinite(entry.expires) || entry.expires <= now
          || typeof entry.json !== "string") continue
        try { JSON.parse(entry.json) } catch { continue }
        this.remove(item[0])
        this.remember(item[0], { expires: entry.expires, json: entry.json })
      }
    })().catch(() => { /* corrupted or unavailable cache is safely ignored */ })
  }

  private weight(key: string, entry: Entry) { return (key.length + entry.json.length) * 6 + 100 }
  private remove(key: string) {
    const old = this.entries.get(key)
    if (old) this.bytes -= this.weight(key, old)
    this.entries.delete(key)
  }
  private remember(key: string, entry: Entry) {
    const bytes = this.weight(key, entry)
    if (bytes > maxBytes) return
    this.entries.set(key, entry)
    this.bytes += bytes
    while (this.bytes > maxBytes) {
      const oldest = this.entries.keys().next().value
      if (!oldest) break
      this.remove(oldest)
    }
  }
}
