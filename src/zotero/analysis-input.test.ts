/** 真实解析入口的模型预算、定长章节分块、容错并发与检查点恢复，生成只使用合成响应。 */
import { describe, expect, it, vi } from 'vitest'
import { runIndependentPaperAnalysis } from './paper-analysis-runner'
import { newAnalysisTask } from './analysis-task-store'
import { textTokenCost } from './model-budget'
import { responseFormatInstructions } from '@/chat/response-format'
import type { PdfAnalysisSnapshot } from './reader-tools'
import type { ZoteroLike } from './runtime'
import { ANALYSIS_ANNOTATION_SUGGESTION_PREF } from './analysis-settings'
import { LEGACY_PAPER_ANALYSIS_RESPONSE_FORMAT } from '@/chat/paper-analysis'
import { MAX_ANALYSIS_CHUNK_INPUT_TOKENS, buildAnalysisChunkPrompt, planAnalysisInput } from './analysis-input'
import { RequestExecutionError } from '@/chat/request-feedback'

function fixture(context: number, pageCount = 192) {
  const selection = { route: 'byok', modelId: 'm' }
  const prefs = new Map<string, unknown>([
    ['extensions.jadenseInZotero.aiModelSettings', JSON.stringify({ version: 1, followChatModel: false, models: { chat: selection, translation: selection, analysis: selection, figure: selection } })],
    ['extensions.jadenseInZotero.byokConfig', JSON.stringify({ version: 2, providers: [{ id: 'p', protocol: 'openai', baseUrl: 'https://synthetic.invalid/v1', apiKey: 'synthetic' }], models: [{ id: 'm', providerId: 'p', model: 'synthetic', contextWindow: context, maxOutputTokens: 96000 }] })],
  ])
  const host = { Prefs: { get: (key: string) => prefs.get(key), set: (key: string, value: unknown) => prefs.set(key, value) } } as unknown as ZoteroLike
  const snapshot: PdfAnalysisSnapshot = {
    itemID: 42,
    libraryID: 1,
    itemKey: 'SYNTHETIC',
    title: 'Synthetic',
    metadata: { title: 'Synthetic', authors: [] },
    passages: Array.from({ length: pageCount }, (_, i) => ({
      id: `p${i}-s0`,
      text: `PAGE-${i + 1} unique evidence. ` + 'Long paper passage. '.repeat(30),
      pageIndex: i,
      pageLabel: String(i + 1),
      position: { pageIndex: i, rects: [[0, 0, 20, 20]] },
      sortIndex: String(i).padStart(5, '0'),
    })),
    coverage: { pagesRead: pageCount, totalPages: pageCount, limited: false, pageNumbers: Array.from({ length: pageCount }, (_, i) => i + 1), warnings: [] },
  }
  return { host, snapshot }
}

describe('model-aware independent analysis', () => {
  it.each([8192, 1048576])('caps per-chunk input at <=12k tokens even on a %i-token model while covering all passages and writing once', async context => {
    const { host, snapshot } = fixture(context), seen = new Set<string>()
    const saveAnnotations = vi.fn(async () => ({ created: 1, skipped: 0, failed: 0, unprocessed: 0, warnings: [] }))
    const send = vi.fn(async input => {
      const prompt = input.messages[0].text as string
      const estimate = textTokenCost(JSON.stringify(input.messages)) + textTokenCost(responseFormatInstructions(input.responseFormat))
      expect(estimate + input.maxOutputTokens + Math.max(256, Math.ceil(context * .02))).toBeLessThan(context)
      if (!prompt.startsWith('Combine ALL')) {
        expect(textTokenCost(prompt)).toBeLessThanOrEqual(MAX_ANALYSIS_CHUNK_INPUT_TOKENS + 256)
      }
      for (const match of prompt.matchAll(/"id":"(p\d+-s0)"/g)) seen.add(match[1])
      expect(saveAnnotations).not.toHaveBeenCalled()
      return JSON.stringify({ summary: 'Combined evidence', sections: [], annotations: [{ passageId: 'p0-s0', category: 'claim', comment: 'Supported observation' }] })
    })
    await runIndependentPaperAnalysis({ zotero: host, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      services: { readPdf: async () => snapshot, send, saveAnnotations, validateSource: async () => {} } })
    expect(seen.size).toBe(192)
    expect(saveAnnotations).toHaveBeenCalledOnce()
    expect(send.mock.calls.length).toBeGreaterThan(2)
  })

  it('sends a single request without extra Reduce overhead for short papers under the 12k chunk cap', async () => {
    const { host, snapshot } = fixture(1048576, 12)
    const send = vi.fn(async () => JSON.stringify({ summary: 'Short paper summary', sections: [], annotations: [{ passageId: 'p0-s0', category: 'claim', comment: 'Short note' }] }))
    const saveAnnotations = vi.fn(async () => ({ created: 1, skipped: 0, failed: 0, unprocessed: 0, warnings: [] }))
    await runIndependentPaperAnalysis({ zotero: host, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal,
      services: { readPdf: async () => snapshot, send, saveAnnotations, validateSource: async () => {} } })
    expect(send).toHaveBeenCalledOnce()
    expect(saveAnnotations).toHaveBeenCalledOnce()
  })

  it('plans 100 pages (4,000 passages) in O(1) incremental time, splits on headings, skips trailing References, and keeps Appendix', () => {
    const passages: PdfAnalysisSnapshot['passages'] = []
    for (let page = 0; page < 100; page++) {
      for (let s = 0; s < 40; s++) {
        const isSectionStart = s === 0 && page % 10 === 0 && page < 80
        const isReferencesStart = page === 85 && s === 0
        const isAppendixStart = page === 94 && s === 0
        const text = isReferencesStart
          ? 'References'
          : isAppendixStart
          ? 'Appendix A Supplementary Proofs'
          : isSectionStart
          ? `${page / 10 + 1}. Section Heading on Page ${page + 1}`
          : `Page ${page + 1} sentence ${s + 1} provides empirical observations and quantitative measurements.`
        passages.push({
          id: `p${page}-s${s}`,
          text,
          pageIndex: page,
          pageLabel: String(page + 1),
          ...(isSectionStart || isReferencesStart || isAppendixStart ? { heading: true, sectionTitle: text } : {}),
          position: { pageIndex: page, rects: [[10, 10, 200, 22]] },
          sortIndex: `${String(page).padStart(5, '0')}|${String(s).padStart(6, '0')}|00000`,
        })
      }
    }
    const snapshot: PdfAnalysisSnapshot = {
      itemID: 99,
      libraryID: 1,
      itemKey: 'LONG100',
      title: 'Hundred Page Monograph',
      metadata: { title: 'Hundred Page Monograph', authors: ['Ada'] },
      passages,
      coverage: { pagesRead: 100, totalPages: 100, limited: false, pageNumbers: Array.from({ length: 100 }, (_, i) => i + 1), warnings: [] },
    }
    const start = performance.now()
    const plan = planAnalysisInput(snapshot, 500_000, 16_000, undefined, 40, '10000000-0000-4000-8000-000000000001')
    const elapsedMs = performance.now() - start

    expect(elapsedMs).toBeLessThan(250)
    expect(plan.version).toBe(3)
    expect(plan.prompts).toEqual([])
    expect(JSON.stringify(plan).length).toBeLessThan(8_000)
    expect(plan.chunks!.length).toBeGreaterThanOrEqual(8)
    expect(plan.chunks!.length).toBeLessThanOrEqual(26)
    for (let idx = 0; idx < plan.chunks!.length; idx++) {
      expect(textTokenCost(buildAnalysisChunkPrompt(snapshot, plan, idx))).toBeLessThanOrEqual(MAX_ANALYSIS_CHUNK_INPUT_TOKENS + 256)
    }
    expect(plan.skippedReferencesCount).toBe(9 * 40) // pages 86..94 (indices 85..93) skipped

    const allPromptText = plan.chunks!.map((_, idx) => buildAnalysisChunkPrompt(snapshot, plan, idx)).join('\n')
    expect(allPromptText).toContain('p0-s1')
    expect(allPromptText).toContain('p84-s39')
    expect(allPromptText).not.toContain('"id":"p85-s1"')
    expect(allPromptText).not.toContain('"id":"p93-s39"')
    expect(allPromptText).toContain('"id":"p94-s1"')
    expect(allPromptText).toContain('"id":"p99-s39"')
  })

  it('isolates a single failed chunk during 2-way concurrent Map and still delivers remaining pages and annotations', async () => {
    const { host, snapshot } = fixture(1048576), task = newAnalysisTask(42)
    let activeNow = 0
    let maxConcurrent = 0
    const send = vi.fn(async input => {
      activeNow++
      maxConcurrent = Math.max(maxConcurrent, activeNow)
      await new Promise(resolve => setTimeout(resolve, 5))
      activeNow--
      const prompt = input.messages[0].text as string
      if (prompt.startsWith('Combine ALL')) {
        return JSON.stringify({ summary: 'Synthesized paper summary across healthy sections', sections: [{ category: 'conclusion', summary: 'Overall conclusion' }], annotations: [] })
      }
      if (prompt.includes('"id":"p60-s0"')) {
        throw new Error('Upstream chunk timeout on middle section')
      }
      const material = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1)) as { passages: Array<{ id: string }> }
      return JSON.stringify({
        summary: `Section summary for ${material.passages[0].id}`,
        sections: [{ category: 'evidence', summary: `Evidence from ${material.passages[0].id}` }],
        annotations: [{ passageId: material.passages[0].id, category: 'evidence', comment: `Verified note for ${material.passages[0].id}` }],
      })
    })
    const saveAnnotations = vi.fn(async (_host, _snapshot, annotations) => ({ created: annotations.length, skipped: 0, failed: 0, unprocessed: 0, warnings: [] }))
    const partials: string[] = []
    const result = await runIndependentPaperAnalysis({
      zotero: host,
      itemID: 42,
      fetchImpl: vi.fn(),
      signal: new AbortController().signal,
      task,
      checkpoint: async () => true,
      onPartialRecord: record => partials.push(record.summary),
      services: { readPdf: async () => snapshot, send, saveAnnotations, validateSource: async () => {} },
    })

    expect(maxConcurrent).toBe(2)
    expect(partials.length).toBeGreaterThanOrEqual(4)
    expect(result.continuation).toBeUndefined()
    expect(result.record.summary).toBe('Synthesized paper summary across healthy sections')
    expect(result.record.warnings?.some(w => w.includes('页分段解析未能完整提取'))).toBe(true)
    expect(result.annotations.created).toBeGreaterThanOrEqual(5)
    expect(saveAnnotations).toHaveBeenCalledOnce()
    expect(task.stage).toBe('complete')
  })

  it('resumes after a local checkpoint failure without regenerating completed input batches', async () => {
    const { host, snapshot } = fixture(8192), task = newAnalysisTask(42), prompts: string[] = []
    host.Prefs!.set(ANALYSIS_ANNOTATION_SUGGESTION_PREF, '5', true)
    const readPdf = vi.fn(async () => snapshot)
    const send = vi.fn(async input => { prompts.push(input.messages[0].text); return '{"summary":"Evidence retained","sections":[],"annotations":[]}' })
    let rejectCheckpoint = true
    const options = { zotero: host, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal, task,
      checkpoint: async () => !(rejectCheckpoint && (task.inputPlan?.chunks?.filter(c => c.generation === 'complete').length === 1 || task.inputPlan?.results.length === 1)),
      services: { readPdf, send, validateSource: async () => {} } }
    await expect(runIndependentPaperAnalysis(options)).rejects.toMatchObject({ code: 'ANALYSIS_STORAGE' })
    const completedChunkPrompt = prompts[0]
    task.inputPlan = JSON.parse(JSON.stringify(task.inputPlan))
    host.Prefs!.set(ANALYSIS_ANNOTATION_SUGGESTION_PREF, '80', true)
    rejectCheckpoint = false
    await runIndependentPaperAnalysis(options)
    expect(prompts.filter(value => value === completedChunkPrompt)).toHaveLength(1)
    expect(readPdf).toHaveBeenCalledOnce()
    expect(task.generation).toBe('complete')
    expect(task.inputPlan?.suggestedMaxAnnotations).toBe(5)
    expect(prompts.every(prompt => prompt.includes('最大建议数为 5 条') && !prompt.includes('最大建议数为 80 条'))).toBe(true)
  })

  it('keeps over 32 distinct annotations through real batch planning, aggregation and delivery without fault status', async () => {
    const { host, snapshot } = fixture(8192), task = newAnalysisTask(42)
    host.Prefs!.set(ANALYSIS_ANNOTATION_SUGGESTION_PREF, '12', true)
    let combined = false
    const send = vi.fn(async input => {
      const prompt = input.messages[0].text as string
      expect(prompt).not.toContain('at most 32')
      expect(prompt).not.toContain('至多 32')
      expect(prompt).toContain('最大建议数为 12 条')
      const material = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1))
      const annotations = Array.isArray(material)
        ? (combined = true, [])
        : material.passages.map((row: { id: string }) => ({ passageId: row.id, category: 'evidence', comment: `Evidence for ${row.id}` }))
      return JSON.stringify({ summary: 'All independent evidence', sections: [], annotations })
    })
    const saveAnnotations = vi.fn(async (_host, _snapshot, annotations) => ({ created: annotations.length, skipped: 0, failed: 0, unprocessed: 0, warnings: [] }))
    const result = await runIndependentPaperAnalysis({ zotero: host, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal, task, checkpoint: async () => true,
      services: { readPdf: async () => snapshot, send, saveAnnotations, validateSource: async () => {} } })
    expect(combined).toBe(true)
    expect(result.record.warnings).toEqual([])
    expect(saveAnnotations.mock.calls[0][2]).toHaveLength(192)
    expect(result.annotations.created).toBe(192)
    expect(result.continuation).toBeUndefined()
    expect(task.generation).toBe('complete')
    expect(task.stage).toBe('complete')
  })

  it('locally recovers an interrupted summary and delivers all completed source notes and annotations', async () => {
    const { host, snapshot } = fixture(8192), task = newAnalysisTask(42)
    const send = vi.fn(async input => {
      const prompt = input.messages[0].text as string, material = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1))
      if (Array.isArray(material)) throw new RequestExecutionError('Synthetic summary interrupted', 'partial', '{"summary":"Partial combined summary","annotations":[]}')
      return JSON.stringify({ summary: 'Batch evidence', annotations: material.passages.map((row: { id: string }) => ({ passageId: row.id, category: 'evidence', comment: `Unique evidence ${row.id}` })) })
    })
    const saveAnnotations = vi.fn(async (_host, _snapshot, annotations) => ({ created: annotations.length, skipped: 0, failed: 0, unprocessed: 0, warnings: [] }))
    const result = await runIndependentPaperAnalysis({ zotero: host, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal, task, checkpoint: async () => true,
      services: { readPdf: async () => snapshot, send, saveAnnotations, validateSource: async () => {} } })
    expect(saveAnnotations).toHaveBeenCalledOnce()
    expect(result.record.notes).toContain('关键句与批注（192 条）')
    expect(task.inputPlan?.annotationCandidates).toHaveLength(192)
    expect(task.inputPlan?.annotationCandidates?.at(-1)?.comment).toBe('Unique evidence p191-s0')
    expect(result.record.warnings).toEqual([])
    expect(result.continuation).toBeUndefined()
    expect(result.annotations.created).toBe(192)
    expect(task.generation).toBe('complete')
    expect(task.inputPlan?.summaryExecution?.state).toBe('partial')
  })

  it('preserves an already dispatched legacy batch prompt and response schema on resume', async () => {
    const { host, snapshot } = fixture(1048576), task = newAnalysisTask(42)
    task.snapshot = snapshot; task.generation = 'pending'
    task.inputPlan = { ...planAnalysisInput(snapshot, 1000000, 1000), version: 1, prompts: ['Frozen legacy prompt'], results: [], level: 0 }
    host.Prefs!.set('extensions.jadenseInZotero.aiModelSettings', JSON.stringify({ version: 1, followChatModel: false, models: { analysis: { route: 'jadense', selection: { kind: 'default' } } } }), true)
    host.Prefs!.set('extensions.jadenseInZotero.token', 'synthetic-token', true)
    const send = vi.fn(async input => {
      expect(input.messages[0].text).toBe('Frozen legacy prompt')
      expect(input.responseFormat).toEqual(LEGACY_PAPER_ANALYSIS_RESPONSE_FORMAT)
      return '{"summary":"Legacy result","annotations":[]}'
    })
    await runIndependentPaperAnalysis({ zotero: host, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal, task,
      services: { send, validateSource: async () => {} } })
    expect(send).toHaveBeenCalledOnce()
  })

  it('continues an old non-converging aggregate with all saved batch annotations and a fresh summary identity', async () => {
    const { host, snapshot } = fixture(8192), task = newAnalysisTask(42), oldRequestID = task.requestID
    const batch = (start: number, end: number) => JSON.stringify({ summary: `Saved batch ${start}`, sections: [], annotations: snapshot.passages.slice(start, end).map(row => ({ passageId: row.id, category: 'evidence', comment: 'Important independent evidence '.repeat(10) })) })
    task.snapshot = snapshot; task.generation = 'terminal'; task.resumeRequested = true
    task.inputPlan = { version: 1, inputTokens: 5000, outputTokens: 2000, prompts: ['Old batch 1', 'Old batch 2'], results: [batch(0, 96), batch(96, 192)], level: 0, incomplete: true }
    task.response = batch(0, 32)
    const send = vi.fn(async input => {
      expect(input.clientRequestId).not.toBe(oldRequestID)
      expect(input.previousRequestId).toBe(oldRequestID)
      expect(input.messages[0].text).toContain('Saved batch 96')
      expect(input.messages[0].text).not.toContain('Important independent evidence')
      return '{"summary":"Recovered combined analysis","sections":[],"annotations":[]}'
    })
    const saveAnnotations = vi.fn(async (_host, _snapshot, annotations) => ({ created: annotations.length, skipped: 0, failed: 0, unprocessed: 0, warnings: [] }))
    const result = await runIndependentPaperAnalysis({ zotero: host, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal, task, checkpoint: async () => true,
      services: { readPdf: vi.fn(() => { throw new Error('Do not reread the PDF') }), send, saveAnnotations, validateSource: async () => {} } })
    expect(send).toHaveBeenCalledOnce()
    expect(result.annotations.created).toBe(192)
    expect(result.record.warnings).toEqual([])
    expect(result.continuation).toBeUndefined()
    expect(task.stage).toBe('complete')
  })

  it('restores separately retained annotations from a serialized checkpoint without regenerating source batches', async () => {
    const { host, snapshot } = fixture(8192), task = newAnalysisTask(42)
    let failCheckpoint = true, summaryRequests = 0, sourceRequests = 0
    const send = vi.fn(async input => {
      const prompt = input.messages[0].text as string, material = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1))
      if (Array.isArray(material)) { summaryRequests++; return '{"summary":"All evidence","annotations":[]}' }
      sourceRequests++
      return JSON.stringify({ summary: 'Batch evidence', annotations: material.passages.map((row: { id: string }) => ({ passageId: row.id, category: 'evidence', comment: 'Evidence' })) })
    })
    const saveAnnotations = vi.fn(async (_host, _snapshot, annotations) => ({ created: annotations.length, skipped: 0, failed: 0, unprocessed: 0, warnings: [] }))
    const options = { zotero: host, itemID: 42, fetchImpl: vi.fn(), signal: new AbortController().signal, task,
      checkpoint: async () => !(failCheckpoint && task.inputPlan?.level === 1),
      services: { readPdf: async () => snapshot, send, saveAnnotations, validateSource: async () => {} } }
    await expect(runIndependentPaperAnalysis(options)).rejects.toMatchObject({ code: 'ANALYSIS_STORAGE' })
    expect(summaryRequests).toBe(0)
    const batches = sourceRequests
    task.inputPlan = JSON.parse(JSON.stringify(task.inputPlan)); failCheckpoint = false
    const result = await runIndependentPaperAnalysis(options)
    expect(sourceRequests).toBe(batches)
    expect(summaryRequests).toBe(1)
    expect(result.annotations.created).toBe(192)
    expect(result.continuation).toBeUndefined()
  })
})
