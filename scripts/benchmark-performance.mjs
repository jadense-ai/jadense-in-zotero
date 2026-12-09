/** Local CPU benchmarks using synthetic material; no Zotero profile or network access. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const args = process.argv.slice(2)
function option(name) {
  const index = args.indexOf(name)
  if (index < 0) return undefined
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`${name} requires a value`)
  return args[index + 1]
}
const samples = Number(option('--samples') ?? 5)
assert(Number.isSafeInteger(samples) && samples >= 3 && samples <= 30, '--samples must be between 3 and 30')
const baselinePath = option('--baseline'), outputPath = option('--output'), selectedCase = option('--case'), sourceRef = option('--ref')
const revision = sourceRef ? execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${sourceRef}^{commit}`], { cwd: root, encoding: 'utf8' }).trim() : undefined
const directory = path.join(root, 'build', 'performance')
await mkdir(directory, { recursive: true })
const runtimePath = path.join(directory, 'benchmark-runtime.mjs')
await build({
  absWorkingDir: root,
  stdin: { contents: [
    "export { fitTextContext, textTokenCost } from './src/chat/token-budget.ts'",
    "export { buildLongDocumentContext, documentChunks } from './src/chat/long-document-context.ts'",
    "export { chunkTranslationDocument } from './src/zotero/translation-chunks.ts'",
    "export { translationReadingRows } from './src/zotero/translation-reading.ts'",
    "export { mergeCandidates, matchCandidates } from './src/item-management/matching.ts'",
    ...(selectedCase === 'lineage-graph-build' ? ["export { addWork, addEdge, addSimilarity, shortestChain, annotateBranches } from './src/lineage/model.ts'", "export { layoutLineage } from './src/lineage/layout.ts'"] : []),
  ].join('\n'), resolveDir: root },
  bundle: true, platform: 'node', target: 'node24', format: 'esm', outfile: runtimePath,
  plugins: revision ? [{ name: 'benchmark-reference-source', setup(builder) {
    builder.onLoad({ filter: /\.ts$/ }, input => {
      const relative = path.relative(root, input.path)
      if (!relative.startsWith(`src${path.sep}`)) return
      return { contents: execFileSync('git', ['show', `${revision}:${relative.split(path.sep).join('/')}`], { cwd: root, encoding: 'utf8' }), loader: 'ts', resolveDir: path.dirname(input.path) }
    })
  } }] : [],
})
const runtime = await import(pathToFileURL(runtimePath).href)

function documentFixture(pageCount, paragraphCount) {
  const source = { itemID: 1, libraryID: 1, itemKey: 'SYNTHETIC', title: 'Synthetic performance document', modificationTime: 1 }
  return {
    source: { ...source, id: 'synthetic', kind: 'file', citation: '', text: '' },
    state: { version: 1, id: '00000000-0000-4000-8000-000000000001', source, extractionVersion: 1,
      totalPages: pageCount, pageIndexes: Array.from({ length: pageCount }, (_, i) => i), complete: true, summaries: {} },
    pages: Array.from({ length: pageCount }, (_, pageIndex) => ({ pageIndex, pageLabel: String(pageIndex + 1), lines: [],
      paragraphs: Array.from({ length: paragraphCount }, (_, index) => ({ id: `p${pageIndex}-${index}`, pageIndex,
        pageLabel: String(pageIndex + 1), rects: [[1, 2, 3, 4]], lineIDs: [],
        text: `Observation ${pageIndex}-${index}: ` + 'Synthetic methods, measurements and scientific evidence. '.repeat(3)
          + (pageIndex === pageCount - 1 ? 'TAIL_UNIQUE_FACT = 7391. 科学证据。' : '') })),
    })),
  }
}

function readingFixture() {
  return documentFixture(1000, 20).pages.map(page => ({ ...page,
    pieces: page.paragraphs.flatMap(paragraph => [0, 1].map(index => ({ id: `${paragraph.id}-${index}`, paragraphID: paragraph.id, text: 'Synthetic source' }))),
    translations: Object.fromEntries(page.paragraphs.flatMap(paragraph => [0, 1].map(index => [`${paragraph.id}-${index}`, '合成译文。']))),
  }))
}

function candidateFixture(count) {
  return Array.from({ length: count }, (_, index) => ({ id: `candidate-${index}`, provider: 'crossref', recordID: `record-${index}`,
    doi: `10.1234/synthetic.${index}`, title: `Synthetic research ${index}`, firstAuthor: 'Example Author', year: '2026',
    itemType: 'journalArticle', fields: { DOI: `10.1234/synthetic.${index}`, date: '2026' },
    origins: [{ provider: 'crossref', recordID: `record-${index}` }], retrievedAt: 1,
  }))
}

const longDocument = documentFixture(300, 20)
const chunkDocument = documentFixture(500, 20)
const readingPages = readingFixture()
const candidates = candidateFixture(3000)
const snapshot = { libraryID: 1, itemKey: 'SYNTHETIC', itemType: 'journalArticle', editable: true, supportedFields: ['DOI', 'date'],
  fields: { DOI: candidates[0].doi }, title: candidates[0].title, firstAuthor: 'Example Author', year: '2026', extra: '' }
const attachmentText = ('Synthetic background evidence. '.repeat(20) + '科学证据与实验方法。\n').repeat(3000)
const contextInput = { documents: [longDocument], sourceNumbers: [1], question: '第 300 页的 TAIL_UNIQUE_FACT 和科学证据是什么？', recent: '',
  budget: 32768, modelKey: 'synthetic', evidenceEnabled: true, signal: new AbortController().signal,
  progress() {}, async save() { throw new Error('Benchmark must not write document state') },
  async generate() { throw new Error('Benchmark must not dispatch a model request') } }
function lineageGraphFixture() {
  const maximum = 1500
  const graph = { nodes: [], edges: [] }
  for (let i = 0; i < maximum; i++) {
    runtime.addWork(graph, { id: 'bench:' + i, title: 'Synthetic citation work ' + i,
      authors: ['Fixture Author'], year: 1980 + (i % 46), citedBy: (i * 71) % 1000, seed: i % 60 === 0 })
  }
  for (let i = 0; i < maximum; i++) for (const offset of [1, 3, 7, 11]) {
    runtime.addEdge(graph, 'bench:' + i, 'bench:' + ((i + maximum - offset) % maximum))
  }
  assert.equal(graph.nodes.length, 1500); assert.equal(graph.edges.length, 6000)
  const path = runtime.shortestChain(graph, 'bench:50', 'bench:1000')
  assert(path.length > 1)
  // Exercise similarity below the final edge cap rather than letting citations consume the entire edge budget.
  const neighborhood = { nodes: graph.nodes, edges: graph.edges.filter((_, index) => index % 4 !== 3) }
  runtime.addSimilarity(neighborhood)
  runtime.annotateBranches(graph, 'Branch')
  const points = runtime.layoutLineage(graph.nodes, graph.edges, 'star', 1280, 820)
  const timeline = runtime.layoutLineage(graph.nodes, graph.edges, 'timeline', 1280, 820)
  assert.equal(points.size, 1500); assert.equal(timeline.size, 1500)
  assert([...points.values(), ...timeline.values()].every(p => Number.isFinite(p.x) && Number.isFinite(p.y)))
  return { nodes: graph.nodes.length, citations: graph.edges.length, path, similarity: neighborhood.edges.slice(4500), points: [...points], timeline: [...timeline] }
}

const cases = [
  ...(selectedCase === 'lineage-graph-build' ? [{ id: 'lineage-graph-build',
    workload: '1,500 works; 6,000 citations; bounded similarity, shortest chain, branch detection, star/timeline layout (not renderer)',
    run: lineageGraphFixture }] : []),
  { id: 'attachment-context', workload: `${attachmentText.length} UTF-16 units; 4096-token budget`,
    run: () => runtime.fitTextContext(attachmentText, 4096, '科学证据 实验方法 background measurements') },
  { id: 'document-chunks', workload: '500 pages; 10,000 paragraphs; 7000-token summary batches',
    run: () => runtime.documentChunks([chunkDocument], [1], 7000, false) },
  { id: 'long-document-context', workload: '300 pages; 6000 passages; evidence enabled; 32768-token budget',
    run: () => runtime.buildLongDocumentContext(contextInput) },
  { id: 'translation-chunks', workload: '500 pages; 10,000 paragraphs; 128-token chunks',
    run: () => runtime.chunkTranslationDocument(chunkDocument, 128) },
  { id: 'translation-reading', workload: '1000 pages; 20,000 paragraphs; 40,000 completed pieces',
    run: () => runtime.translationReadingRows(readingPages) },
  { id: 'metadata-merge', workload: '3000 distinct DOI candidates', run: () => runtime.mergeCandidates(candidates) },
  { id: 'metadata-match', workload: '3000 distinct DOI candidates matched against one item', run: () => runtime.matchCandidates(snapshot, candidates) },
].filter(row => !selectedCase || row.id === selectedCase)
assert(cases.length, `Unknown --case: ${selectedCase}`)
const baseline = baselinePath ? JSON.parse(await readFile(path.resolve(root, baselinePath), 'utf8')) : undefined
if (baseline) {
  assert.equal(baseline.fixtureVersion, 1, 'Baseline uses different fixtures')
  assert.equal(baseline.measurementVersion, 2, 'Baseline uses a different measurement method')
  assert.equal(baseline.explicitGC, typeof globalThis.gc === 'function', 'Compare using the same garbage collection settings')
  assert.equal(baseline.node, process.version, 'Compare using the same Node version')
  assert.equal(baseline.platform, `${process.platform}/${process.arch}`, 'Compare using the same platform')
}
const report = { fixtureVersion: 1, measurementVersion: 2, explicitGC: typeof globalThis.gc === 'function',
  source: revision ?? 'working-tree', node: process.version, platform: `${process.platform}/${process.arch}`,
  timestamp: new Date().toISOString(), samples, results: [] }

/** Hash the full object graph once; shared source/page objects are encoded by reference instead of copied thousands of times. */
function outputChecksum(value) {
  const seen = new Map()
  return createHash('sha256').update(JSON.stringify(value, (_key, entry) => {
    if (entry && typeof entry === 'object') {
      if (seen.has(entry)) return { $benchmarkReference: seen.get(entry) }
      seen.set(entry, seen.size)
    }
    return entry
  })).digest('hex')
}

for (const benchmark of cases) {
  const checksum = outputChecksum(await benchmark.run())
  const previous = baseline?.results.find(row => row.id === benchmark.id)
  if (baseline) {
    assert(previous, `Baseline is missing ${benchmark.id}`)
    assert.equal(previous.workload, benchmark.workload, `${benchmark.id}: workload changed`)
    assert.equal(checksum, previous.checksum, `${benchmark.id}: output differs from baseline`)
  }
  // Warm the compiled path after checksum allocation; collect outside every timed sample.
  await benchmark.run()
  globalThis.gc?.()
  const warmStart = performance.now()
  await benchmark.run()
  const elapsed = performance.now() - warmStart
  const iterations = Math.max(1, Math.min(100, Math.ceil(50 / Math.max(0.01, elapsed))))
  const timings = [], cpuTimings = []
  for (let sample = 0; sample < samples; sample++) {
    globalThis.gc?.()
    const cpuBefore = process.cpuUsage()
    const before = performance.now()
    for (let iteration = 0; iteration < iterations; iteration++) await benchmark.run()
    timings.push((performance.now() - before) / iterations)
    const cpu = process.cpuUsage(cpuBefore)
    cpuTimings.push((cpu.user + cpu.system) / 1000 / iterations)
  }
  timings.sort((a, b) => a - b)
  cpuTimings.sort((a, b) => a - b)
  const medianMs = timings[Math.floor(timings.length / 2)]
  const cpuMedianMs = cpuTimings[Math.floor(cpuTimings.length / 2)]
  const result = { id: benchmark.id, workload: benchmark.workload, checksum, iterations, medianMs, cpuMedianMs,
    minMs: timings[0], maxMs: timings.at(-1), cpuMinMs: cpuTimings[0], cpuMaxMs: cpuTimings.at(-1),
    ...(previous ? { baselineMs: previous.medianMs, speedup: previous.medianMs / medianMs } : {}),
    ...(previous?.cpuMedianMs ? { baselineCpuMs: previous.cpuMedianMs, cpuSpeedup: previous.cpuMedianMs / cpuMedianMs } : {}) }
  report.results.push(result)
  console.log(`${result.id}: ${medianMs.toFixed(2)} ms; CPU ${cpuMedianMs.toFixed(2)} ms${previous ? `; ${result.speedup.toFixed(2)}x elapsed speedup; identical output` : ''}${result.cpuSpeedup ? `; ${result.cpuSpeedup.toFixed(2)}x CPU speedup` : ''}`)
}
if (outputPath) {
  const output = path.resolve(root, outputPath)
  await mkdir(path.dirname(output), { recursive: true })
  await writeFile(output, JSON.stringify(report, null, 2) + '\n')
  console.log(`Saved ${path.relative(root, output)}`)
}
