/* global configureSmokeByok */
/** Exercise production chunking, persistence and reading through the installed XPI, without the retired translation toolbar. */
export async function verifyDocumentPerformance({ Zotero, reader, config, assert, report }) {
  const prefs = await configureSmokeByok(Zotero, config, 'synthetic-document-performance')
  await prefs.set('extensions.jadenseInZotero.fullTranslationInterface', JSON.stringify({ kind: 'ai', service: 'bing' }), true)
  await prefs.set('extensions.jadenseInZotero.documentOCR', false, true)
  const jobs = Zotero.__jadenseDocumentJobs
  await jobs.ready
  const task = await jobs.start('translation', reader.itemID, true, { useOCR: false, languages: { sourceLanguage: 'en', targetLanguage: 'zh-CN' } })
  await jobs.idle()
  assert(task.status === 'complete' && task.completed === task.total && task.total > 0, `Native translation failed: ${task.status} ${task.error ?? ''}`)
  const original = await jobs.store.extraction(task.extractionID)
  const pages = await Promise.all(Array.from({ length: task.totalPages }, (_, index) => jobs.store.page(task.id, index)))
  const chunks = pages.filter(Boolean).flatMap(page => page.paragraphs).sort((a, b) => a.sourceRange.start - b.sourceRange.start)
  assert(chunks.map(chunk => chunk.text).join('') === original.markdown, 'Native chunks lost or reordered source text')
  assert(chunks.every((chunk, index) => chunk.sourceRange.start === (chunks[index - 1]?.sourceRange.end ?? 0)
    && chunk.sourceRange.end - chunk.sourceRange.start === chunk.text.length), 'Native source ranges are not continuous')
  assert(chunks.every(chunk => chunk.locations.length && chunk.locations.every(location => location.pageIndex >= 0 && location.pageIndex < task.totalPages && location.rects.length)), 'Native source page geometry was lost')
  const rows = await jobs.reading(task.id)
  assert(rows.length === chunks.length && rows.every(row => row.text?.includes('SYNTHETIC_TRANSLATION_OUTPUT') && !row.missing && !row.draft), 'Native reading projection lost completed translations')
  const position = { blockID: rows[0].block.id, offset: .25 }
  assert(await jobs.store.saveReadingPosition(task.id, position), 'Native reading position was not persisted')
  const restored = await jobs.store.readingPosition(task.id)
  assert(restored.blockID === position.blockID && restored.offset === position.offset, 'Native reading position changed')
  assert((await jobs.reading(task.id)).map(row => row.text).join('') === rows.map(row => row.text).join(''), 'Reopening native results changed translation content')
  report.checks.push('native-contiguous-translation-chunks', 'native-cross-page-source-geometry', 'native-complete-reading-projection', 'native-reading-position-persistence')
  return task
}
