import { describe, expect, it, vi } from 'vitest'
import {
  PAPER_ANALYSIS_HISTORY_PREF_KEY,
  MAX_ANALYSIS_NOTES_LENGTH,
  type PaperAnalysisRecord,
} from '@/chat/paper-analysis-history'
import {
  AnalysisHistoryStore,
  analysisRecordFileKey,
  type AnalysisHistoryIO,
  type AnalysisHistoryPaths,
} from './analysis-history-store'

function memoryDisk() {
  const files = new Map<string, string>()
  const writes: string[] = []
  let failWrite = false
  const paths: AnalysisHistoryPaths = {
    profileDir: '/profile',
    join: (...parts: string[]) => parts.join('/').replace(/\/+/gu, '/'),
    filename: (path: string) => path.split('/').at(-1) ?? '',
  }
  const io: AnalysisHistoryIO = {
    makeDirectory: async () => undefined,
    writeUTF8: async (path, text) => {
      if (failWrite) throw new Error('Synthetic disk write error')
      writes.push(path)
      files.set(path, text)
    },
    readUTF8: async (path) => {
      const content = files.get(path)
      if (content === undefined) throw new Error(`Missing file: ${path}`)
      return content
    },
    getChildren: async (dir) => {
      const prefix = `${dir}/`
      return [...files.keys()].filter(path => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
    },
    remove: async (path) => {
      files.delete(path)
    },
  }
  return {
    files,
    writes,
    io,
    paths,
    setFailWrite: (value: boolean) => { failWrite = value },
  }
}

function makePrefs(initial: Record<string, unknown> = {}) {
  const values = new Map<string, unknown>(Object.entries(initial))
  const observers = new Map<number, { key: string; fn: () => void }>()
  let seq = 0
  return {
    values,
    Prefs: {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => {
        values.set(key, value)
        for (const obs of observers.values()) if (obs.key === key) obs.fn()
      },
      clear: (key: string) => {
        values.delete(key)
        for (const obs of observers.values()) if (obs.key === key) obs.fn()
      },
      registerObserver: (key: string, fn: () => void) => {
        const id = ++seq
        observers.set(id, { key, fn })
        return id
      },
      unregisterObserver: (id: unknown) => {
        observers.delete(id as number)
      },
    },
  }
}

function makeRecord(index: number, overrides: Partial<PaperAnalysisRecord> = {}): PaperAnalysisRecord {
  return {
    id: `analysis-${index}`,
    createdAt: new Date(Date.UTC(2026, 10, 1, 0, index)).toISOString(),
    source: {
      itemID: index + 1,
      libraryID: 1,
      itemKey: `PDF${String(index).padStart(5, '0')}`,
      title: `长文献解析测试 ${index}`,
      authors: ['张衡', 'Ada Lovelace'],
      year: '2026',
    },
    summary: `这是第 ${index} 篇文献的核心总结。`,
    notes: `总体概述\n第 ${index} 篇完整解析笔记正文。`,
    ...overrides,
  }
}

describe('AnalysisHistoryStore', () => {
  it('also bounds bulk replacement by UTF-8 bytes when file storage is unavailable', async () => {
    const prefs = makePrefs(), store = new AnalysisHistoryStore({ Prefs: prefs.Prefs })
    expect(store.hasFileStorage()).toBe(false)
    await store.replaceAll(Array.from({ length: 200 }, (_, i) => makeRecord(i, { notes: '中'.repeat(96_000) })))
    expect(new TextEncoder().encode(String(prefs.values.get(PAPER_ANALYSIS_HISTORY_PREF_KEY))).byteLength).toBeLessThanOrEqual(768_000)
    await store.dispose()
  })
  it('generates collision-free, path-traversal-safe file keys for arbitrary legacy IDs', async () => {
    const traversal = await analysisRecordFileKey('../../etc/passwd')
    const slash = await analysisRecordFileKey('paper/1')
    const underscore = await analysisRecordFileKey('paper_1')
    expect(traversal).toMatch(/^[a-zA-Z0-9_-]{1,64}$/u)
    expect(traversal).not.toContain('..')
    expect(traversal).not.toContain('/')
    expect(slash).not.toBe(underscore)
  })

  it('persists multi-megabyte Chinese notes across separate files without hitting Prefs limits and loads notes on demand', async () => {
    const disk = memoryDisk()
    const { Prefs, values } = makePrefs()
    const store = new AnalysisHistoryStore({ Prefs }, { io: disk.io, paths: disk.paths })
    await store.ready

    // 写入 25 篇 90,000 字中文长笔记（总计约 6.75 MB UTF-8，远超 Zotero.Prefs 1 MiB 硬限制）
    const hugeChineseBody = '深'.repeat(90_000)
    for (let i = 0; i < 25; i++) {
      await store.append(makeRecord(i, { notes: `第${i}篇\n${hugeChineseBody}` }))
    }
    expect(values.has(PAPER_ANALYSIS_HISTORY_PREF_KEY)).toBe(false)

    const indexText = disk.files.get('/profile/jadense-analysis-history/index.json')!
    expect(new TextEncoder().encode(indexText).byteLength).toBeLessThan(30_000)
    expect(indexText).not.toContain(hugeChineseBody)

    await store.dispose()

    // 冷启动新实例：同步列表立即返回全部 25 条轻量索引，不加载长笔记正文
    const cold = new AnalysisHistoryStore({ Prefs }, { io: disk.io, paths: disk.paths })
    await cold.ready
    const initialList = cold.records()
    expect(initialList).toHaveLength(25)
    expect(initialList[0]).toMatchObject({ id: 'analysis-24', hasNotes: true })
    expect(initialList[0].notes).toBeUndefined()

    const listener = vi.fn()
    cold.subscribe(listener)
    const loaded = await cold.ensureNotes('analysis-0')
    expect(loaded).toContain('第0篇')
    expect(loaded?.length).toBeGreaterThan(90_000)
    expect(listener).toHaveBeenCalled()
    expect(cold.records().find(r => r.id === 'analysis-0')?.notes).toBe(loaded)
    await cold.dispose()
  })

  it('atomically migrates legacy Zotero.Prefs history into files and clears Prefs only after disk writes succeed', async () => {
    const disk = memoryDisk()
    const legacyRecords = [
      makeRecord(1, { notes: '旧版解析笔记一' }),
      makeRecord(2, { notes: '旧版解析笔记二' }),
    ]
    const { Prefs, values } = makePrefs({
      [PAPER_ANALYSIS_HISTORY_PREF_KEY]: JSON.stringify({ version: 1, records: legacyRecords }),
    })

    // 若磁盘写入失败，旧 Prefs 数据必须保留，绝不丢失
    disk.setFailWrite(true)
    const failedStore = new AnalysisHistoryStore({ Prefs }, { io: disk.io, paths: disk.paths })
    await failedStore.ready
    expect(values.has(PAPER_ANALYSIS_HISTORY_PREF_KEY)).toBe(true)
    expect(failedStore.records()).toHaveLength(2)
    await failedStore.dispose()

    // 磁盘恢复正常后自动完成迁移并清理旧 Prefs 大字符串
    disk.setFailWrite(false)
    const migratedStore = new AnalysisHistoryStore({ Prefs }, { io: disk.io, paths: disk.paths })
    await migratedStore.ready
    expect(values.has(PAPER_ANALYSIS_HISTORY_PREF_KEY)).toBe(false)
    expect(migratedStore.records()).toHaveLength(2)
    expect(await migratedStore.ensureNotes('analysis-1')).toBe('旧版解析笔记一')
    expect(await migratedStore.ensureNotes('analysis-2')).toBe('旧版解析笔记二')
    await migratedStore.dispose()
  })

  it('evicts records beyond 200 and cleans up their orphaned note files while preserving unhydrated notes on metadata updates', async () => {
    const disk = memoryDisk()
    const { Prefs } = makePrefs()
    const store = new AnalysisHistoryStore({ Prefs }, { io: disk.io, paths: disk.paths })
    await store.ready

    for (let i = 0; i < 205; i++) {
      await store.append(makeRecord(i, { notes: `笔记-${i}-${'文'.repeat(100)}` }))
    }
    expect(store.records()).toHaveLength(200)
    expect(store.records().some(r => r.id === 'analysis-0')).toBe(false)
    const oldestKey = await analysisRecordFileKey('analysis-0')
    expect(disk.files.has(`/profile/jadense-analysis-history/records/${oldestKey}.json`)).toBe(false)

    await store.dispose()

    // 冷启动状态下直接关联参考文献任务 ID，不应抹掉磁盘上未加载到内存的解析笔记
    const cold = new AnalysisHistoryStore({ Prefs }, { io: disk.io, paths: disk.paths })
    await cold.ready
    const unhydrated = cold.records().find(r => r.id === 'analysis-204')!
    expect(unhydrated.notes).toBeUndefined()
    expect(unhydrated.hasNotes).toBe(true)
    const refTaskID = '10000000-0000-4000-8000-000000000099'
    await cold.append({ ...unhydrated, referenceTaskID: refTaskID })
    expect(cold.records().find(r => r.id === 'analysis-204')?.referenceTaskID).toBe(refTaskID)
    expect(await cold.ensureNotes('analysis-204')).toContain('笔记-204-')
    await cold.dispose()
  })

  it('truncates notes exceeding MAX_ANALYSIS_NOTES_LENGTH cleanly', async () => {
    const disk = memoryDisk()
    const store = new AnalysisHistoryStore({}, { io: disk.io, paths: disk.paths })
    await store.ready
    await store.append(makeRecord(1, { notes: '引'.repeat(MAX_ANALYSIS_NOTES_LENGTH + 500) }))
    const saved = store.records()[0]
    expect(saved.notes!.length).toBeLessThanOrEqual(MAX_ANALYSIS_NOTES_LENGTH)
    expect(saved.notes).toContain('笔记过长，后续已截断')
    await store.dispose()
  })
})
